import type { TreeLayoutMode } from '../shared/tree-layout-mode';
import { dialog, ipcMain } from 'electron';
import type { BrowserWindow, IpcMainInvokeEvent } from 'electron';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import type { Board } from '../shared/board';
import { codexChatIpc, maxCodexMessageLength } from '../shared/codex-chat';
import type { CodexConnection, CodexReply } from '../shared/codex-chat';
import { applyCodexProposal } from './codex-chat-edits';
import {
  isExecutable, makeCodexPrompt, probeCodex, runCodexTurn,
  type CodexExchange, type CodexProbe,
} from './codex-chat-provider';

interface EditBase {
  token: string;
  revision: number;
  generation: number;
}

interface CodexChatOptions {
  layoutMode?(): TreeLayoutMode;
  userData: string;
  window: () => BrowserWindow | null;
  trusted: (event: IpcMainInvokeEvent) => boolean;
  document: () => (EditBase & { board: Board; blocked: boolean }) | null;
  applyEdit: (base: EditBase, board: Board, signal: AbortSignal) => Promise<boolean>;
}

export function initCodexChat(options: CodexChatOptions): { reset(): void } {
  const preference = join(options.userData, 'codex-chat.json');
  let custom: string | null = null;
  try {
    const value: unknown = JSON.parse(readFileSync(preference, 'utf8'));
    if (typeof value === 'object' && value !== null && 'binary' in value &&
        typeof value.binary === 'string' && isAbsolute(value.binary)) {
      custom = value.binary;
    }
  } catch {
    // An absent or malformed preference falls back to automatic discovery.
  }

  let epoch = 0;
  let history: CodexExchange[] = [];
  let active: AbortController | null = null;
  let probing: AbortController | null = null;
  let connection: CodexProbe | null = null;
  let choosing = false;

  function reset() {
    epoch++;
    history = [];
    active?.abort();
    active = null;
    probing?.abort();
    probing = null;
  }

  function sourceFor(event: IpcMainInvokeEvent, token: unknown) {
    if (typeof token !== 'string' || !options.trusted(event)) return null;
    const source = options.document();
    return source?.token === token ? source : null;
  }

  function errorConnection(detail: string): CodexConnection {
    return { state: 'unavailable', detail, custom: Boolean(custom) };
  }

  function updatePreference(path: string): boolean {
    const staged = join(options.userData, `codex-chat-${randomUUID()}.tmp`);
    try {
      mkdirSync(options.userData, { recursive: true });
      writeFileSync(staged, JSON.stringify({ binary: path }), { mode: 0o600, flag: 'wx' });
      renameSync(staged, preference);
      custom = path;
      connection = null;
      return true;
    } catch {
      try { rmSync(staged, { force: true }); } catch { /* Keep the previous preference. */ }
      return false;
    }
  }

  async function connect(): Promise<CodexConnection> {
    probing?.abort();
    connection = null;
    const controller = new AbortController();
    probing = controller;
    const response = await probeCodex(custom, controller.signal);
    if (probing === controller) {
      probing = null;
      connection = response;
    }
    return response.connection;
  }

  ipcMain.handle(codexChatIpc.connect, (event, token: unknown) => {
    if (!sourceFor(event, token)) throw new Error('The Whiteboard document has changed.');
    if (active) return connection?.connection ?? errorConnection('Wait for the current message or press Stop.');
    return connect();
  });

  ipcMain.handle(codexChatIpc.chooseBinary, async (event, token: unknown): Promise<CodexConnection | null> => {
    const target = options.window();
    if (!sourceFor(event, token) || !target || target.isDestroyed() || active || choosing) return null;
    const expectedEpoch = epoch;
    choosing = true;
    try {
      const choice = await dialog.showOpenDialog(target, {
        title: 'Choose the Codex Executable',
        buttonLabel: 'Choose Codex',
        properties: ['openFile', 'showHiddenFiles'],
      });
      const path = choice.filePaths[0];
      if (choice.canceled || !path || !sourceFor(event, token) || expectedEpoch !== epoch) return null;
      const executable = await isExecutable(path);
      if (!sourceFor(event, token) || expectedEpoch !== epoch || active) return null;
      if (!executable) return errorConnection('Choose an executable Codex CLI file, then retry.');
      if (!updatePreference(path)) return errorConnection('Whiteboard couldn’t save the Codex CLI selection.');
      return await connect();
    } catch {
      return errorConnection('Whiteboard couldn’t open the Codex CLI chooser.');
    } finally {
      choosing = false;
    }
  });

  ipcMain.handle(codexChatIpc.send, async (event, token: unknown, message: unknown): Promise<CodexReply> => {
    const source = sourceFor(event, token);
    if (!source) return { kind: 'stopped' };
    if (typeof message !== 'string' || message.length > maxCodexMessageLength || !message.trim()) {
      return { kind: 'error', detail: 'Enter a message up to 8,000 characters.' };
    }
    if (active) return { kind: 'error', detail: 'Wait for the current reply or press Stop.' };
    const installation = connection?.installation;
    if (!installation) return { kind: 'error', detail: 'Check the Codex connection and send the message again.', reconnect: true };

    const base = { token: source.token, revision: source.revision, generation: source.generation };
    const question = message.trim();
    const prompt = makeCodexPrompt(source.board, history, question);
    if (!prompt) {
      return { kind: 'error', detail: 'This board is too large to send to Codex. Try a smaller board.' };
    }
    const controller = new AbortController();
    active = controller;
    try {
      const reply = await runCodexTurn(installation, prompt, controller.signal);
      const current = sourceFor(event, token);
      if (active !== controller || controller.signal.aborted || !current) return { kind: 'stopped' };
      if (reply.kind !== 'proposal') return reply;
      const { proposal } = reply;
      if (proposal.operations.length > 0) {
        if (current.revision !== base.revision || current.generation !== base.generation) {
          return { kind: 'error', detail: 'The board changed while Codex was responding. Send the message again.' };
        }
        if (current.blocked) {
          return { kind: 'error', detail: 'Finish the active board action or resolve the file conflict, then send the edit again.' };
        }
        let updated: Board;
        try {
          updated = applyCodexProposal(source.board, question, proposal, options.layoutMode?.());
        } catch (error) {
          const detail = error instanceof Error ? error.message : 'Codex proposed an invalid board edit.';
          return { kind: 'error', detail };
        }
        let applied = false;
        try {
          applied = await options.applyEdit(base, updated, controller.signal);
        } catch {
          // The editor could not acknowledge the edit.
        }
        if (active !== controller || !sourceFor(event, token) || (!applied && controller.signal.aborted)) {
          return { kind: 'stopped' };
        }
        if (!applied) {
          return { kind: 'error', detail: 'Whiteboard couldn’t apply the Codex edit. Check the current board and send the edit again.' };
        }
      }
      history.push({ question, answer: proposal.answer });
      // Keep enough exchanges for prompt construction without retaining unbounded history.
      if (history.length > 100) history.shift();
      return { kind: 'answer', text: proposal.answer };
    } finally {
      if (active === controller) active = null;
    }
  });

  ipcMain.handle(codexChatIpc.stop, (event, token: unknown) => {
    if (sourceFor(event, token)) active?.abort();
  });

  return { reset };
}
