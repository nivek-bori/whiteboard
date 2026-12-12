import type { TreeLayoutMode } from '../shared/tree-layout-mode';
import { dialog, ipcMain } from 'electron';
import type { BrowserWindow, IpcMainInvokeEvent } from 'electron';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import type { Board } from '../shared/board';
import { codexChatIpc, maxCodexMessageLength } from '../shared/codex-chat';
import type { CodexConnection, CodexDraft, CodexDraftResult, CodexReply } from '../shared/codex-chat';
import { mergeDraft } from '../shared/draft-merge';
import { applyCodexProposal } from './codex-chat-edits';
import {
  isExecutable, makeCodexPrompt, probeCodex, runCodexTurn,
  type CodexDraftContext, type CodexExchange, type CodexProbe,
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

const draftFailure = (error: string): CodexDraftResult => ({ ok: false, error });
const staleDraft = 'This Codex draft is no longer available on this board.';
const draftBusy = 'Wait for the current Codex action to finish.';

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
  let pending: { token: string; draft: CodexDraft } | null = null;
  let active: AbortController | null = null;
  let applying: AbortController | null = null;
  let probing: AbortController | null = null;
  let connection: CodexProbe | null = null;
  let choosing = false;

  function reset() {
    epoch++;
    history = [];
    pending = null;
    active?.abort();
    active = null;
    applying?.abort();
    applying = null;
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
    if (applying) return { kind: 'error', detail: draftBusy };
    const installation = connection?.installation;
    if (!installation) return { kind: 'error', detail: 'Check the Codex connection and send the message again.', reconnect: true };

    const question = message.trim();
    const base = source.board;
    let working = base;
    let draftContext: CodexDraftContext | undefined;
    const prior = pending?.token === source.token ? pending.draft : undefined;
    if (prior) {
      const rebased = mergeDraft(prior.base, prior.candidate, base);
      if (rebased.ok) {
        working = rebased.board;
        draftContext = { kind: 'preview' };
      } else {
        draftContext = { kind: 'conflict', prior, error: rebased.error };
      }
    }
    const prompt = makeCodexPrompt(working, history, question, draftContext);
    if (!prompt) {
      return { kind: 'error', detail: 'This board is too large to send to Codex. Try a smaller board.' };
    }
    const controller = new AbortController();
    active = controller;
    try {
      const reply = await runCodexTurn(installation, prompt, controller.signal);
      if (active !== controller || controller.signal.aborted || !sourceFor(event, token)) return { kind: 'stopped' };
      if (reply.kind !== 'proposal') return reply;
      const { proposal } = reply;
      let draft: CodexDraft | undefined;
      if (proposal.operations.length > 0) {
        try {
          const candidate = applyCodexProposal(working, question, proposal, options.layoutMode?.());
          draft = { id: randomUUID(), base, candidate };
          pending = { token: source.token, draft };
        } catch (error) {
          const detail = error instanceof Error ? error.message : 'Codex proposed an invalid board edit.';
          return { kind: 'error', detail };
        }
      }
      history.push({ question, answer: proposal.answer });
      // Keep enough exchanges for prompt construction without retaining unbounded history.
      if (history.length > 100) history.shift();
      return { kind: 'answer', text: proposal.answer, ...(draft && { draft }) };
    } finally {
      if (active === controller) active = null;
    }
  });

  ipcMain.handle(codexChatIpc.applyDraft, async (event, token: unknown, id: unknown): Promise<CodexDraftResult> => {
    const source = sourceFor(event, token);
    const proposal = pending;
    if (!source || !proposal || proposal.token !== source.token || proposal.draft.id !== id) return draftFailure(staleDraft);
    if (active || applying) return draftFailure(draftBusy);
    if (source.blocked) {
      return draftFailure('Finish the active board action or resolve the file conflict, then apply the draft again.');
    }
    const { base, candidate } = proposal.draft;
    const merged = mergeDraft(base, candidate, source.board);
    if (!merged.ok) return merged;
    if (merged.board === source.board) {
      pending = null;
      return { ok: true };
    }

    const controller = new AbortController();
    applying = controller;
    const expected = { token: source.token, revision: source.revision, generation: source.generation };
    try {
      const applied = await options.applyEdit(expected, merged.board, controller.signal);
      if (applying !== controller || !sourceFor(event, token)) return draftFailure(staleDraft);
      if (applied) {
        pending = null;
        return { ok: true };
      }
    } catch {
      if (applying !== controller || !sourceFor(event, token)) return draftFailure(staleDraft);
    } finally {
      if (applying === controller) applying = null;
    }
    return draftFailure('Whiteboard couldn’t apply the draft. Check the current board and try applying again.');
  });

  ipcMain.handle(codexChatIpc.discardDraft, (event, token: unknown, id: unknown): CodexDraftResult => {
    const source = sourceFor(event, token);
    if (!source || !pending || pending.token !== source.token || pending.draft.id !== id) return draftFailure(staleDraft);
    if (active || applying) return draftFailure(draftBusy);
    pending = null;
    return { ok: true };
  });

  ipcMain.handle(codexChatIpc.stop, (event, token: unknown) => {
    if (sourceFor(event, token)) active?.abort();
  });

  return { reset };
}
