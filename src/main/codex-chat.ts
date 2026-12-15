import type { ModelChoice } from '../shared/model-choice';
import type { TreeLayoutMode } from '../shared/tree-layout-mode';
import { dialog, ipcMain } from 'electron';
import type { BrowserWindow, IpcMainInvokeEvent } from 'electron';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import type { Board } from '../shared/board';
import { codexChatIpc, globalDraftColor, maxCodexMessageLength } from '../shared/codex-chat';
import type { CodexConnection, CodexDraft, CodexDraftResult, CodexExchange, CodexReply, CodexSendOptions } from '../shared/codex-chat';
import { mergeDraft } from '../shared/draft-merge';
import { applyCodexProposal, maxCodexAnswerLength } from './codex-chat-edits';
import {
  isExecutable, makeCodexPrompt, probeCodex, runCodexTurn,
  type CodexDraftContext, type CodexProbe,
} from './codex-chat-provider';

interface EditBase {
  token: string;
  revision: number;
  generation: number;
}

interface CodexChatOptions {
  modelChoice?(): ModelChoice;
  layoutMode?(): TreeLayoutMode;
  userData: string;
  window: () => BrowserWindow | null;
  trusted: (event: IpcMainInvokeEvent) => boolean;
  document: (token?: string) => (EditBase & { board: Board; blocked: boolean; path?: string | null }) | null;
  applyEdit: (base: EditBase, board: Board, signal: AbortSignal) => Promise<boolean>;
}

const draftFailure = (error: string): CodexDraftResult => ({ ok: false, error });
const staleDraft = 'This Codex draft is no longer available on this board.';
const draftBusy = 'Wait for the current Codex action to finish.';

interface PendingDraft {
  token: string;
  draft: CodexDraft;
  history?: CodexExchange[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validExchange(value: unknown): value is CodexExchange {
  return isRecord(value) && typeof value.question === 'string' && value.question.trim().length > 0 &&
    value.question.length <= maxCodexMessageLength && typeof value.answer === 'string' &&
    value.answer.length <= maxCodexAnswerLength;
}

function validSendOptions(value: unknown): value is CodexSendOptions {
  if (!isRecord(value)) return false;
  const { history } = value;
  return !Object.hasOwn(value, 'selection') &&
    (history === undefined || (Array.isArray(history) && Array.from(history).every(validExchange)));
}

function sameDraftContext(draft: PendingDraft, history?: CodexExchange[]): boolean {
  if (!draft.history || !history) return draft.history === history;
  return draft.history.every((turn, i) => turn.question === history[i]?.question && turn.answer === history[i]?.answer);
}

export function initCodexChat(options: CodexChatOptions) {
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
  // A conversation lives as long as its last live document view.
  interface Thread {
    history: CodexExchange[];
    pending: PendingDraft | null;
    active: AbortController | null;
    applying: AbortController | null;
  }
  const threads = new Map<string, Thread>();
  function threadFor(token: string) {
    let thread = threads.get(token);
    if (!thread) {
      thread = { history: [], pending: null, active: null, applying: null };
      threads.set(token, thread);
    }
    return thread;
  }
  const busy = () => [...threads.values()].some(t => t.active || t.applying);
  let probing: { controller: AbortController; promise: Promise<CodexConnection> } | null = null;
  let connection: CodexProbe | null = null;
  let choosing = false;

  function reset(token?: string) {
    for (const [id, thread] of threads) {
      if (token !== undefined && id !== token) continue;
      thread.active?.abort();
      thread.applying?.abort();
      threads.delete(id);
    }
    if (token === undefined) {
      epoch++;
      probing?.controller.abort();
      probing = null;
    }
  }

  function sourceFor(event: IpcMainInvokeEvent, token: unknown) {
    if (typeof token !== 'string' || !options.trusted(event)) return null;
    const source = options.document(token);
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
      probing?.controller.abort();
      probing = null;
      connection = null;
      return true;
    } catch {
      try { rmSync(staged, { force: true }); } catch { /* Keep the previous preference. */ }
      return false;
    }
  }

  function connect(): Promise<CodexConnection> {
    if (probing) return probing.promise;
    connection = null;
    const controller = new AbortController();
    const promise = probeCodex(custom, controller.signal).then(response => {
      if (probing?.controller === controller) connection = response;
      return response.connection;
    }).finally(() => {
      if (probing?.controller === controller) probing = null;
    });
    probing = { controller, promise };
    return promise;
  }

  ipcMain.handle(codexChatIpc.connect, (event, token: unknown) => {
    if (!sourceFor(event, token)) throw new Error('The Whiteboard document has changed.');
    if (busy()) return connection?.connection ?? errorConnection('Wait for the current message or press Stop.');
    return connect();
  });

  ipcMain.handle(codexChatIpc.chooseBinary, async (event, token: unknown): Promise<CodexConnection | null> => {
    const target = options.window();
    if (!sourceFor(event, token) || !target || target.isDestroyed() || busy() || choosing) return null;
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
      if (!sourceFor(event, token) || expectedEpoch !== epoch || busy()) return null;
      if (!executable) return errorConnection('Choose an executable Codex CLI file, then retry.');
      if (!updatePreference(path)) return errorConnection('Whiteboard couldn’t save the Codex CLI selection.');
      return await connect();
    } catch {
      return errorConnection('Whiteboard couldn’t open the Codex CLI chooser.');
    } finally {
      choosing = false;
    }
  });

  async function send(event: IpcMainInvokeEvent, token: unknown, message: unknown, sendOptions: unknown): Promise<CodexReply> {
    const source = sourceFor(event, token);
    if (!source) return { kind: 'stopped' };
    if (typeof message !== 'string' || message.length > maxCodexMessageLength || !message.trim()) {
      return { kind: 'error', detail: 'Enter a message up to 8,000 characters.' };
    }
    if (sendOptions !== undefined && !validSendOptions(sendOptions)) {
      return { kind: 'error', detail: 'Invalid Codex conversation history.' };
    }
    const thread = threadFor(source.token);
    const { history: branchHistory } = sendOptions ?? {};
    const priorTurns = branchHistory?.map(({ question, answer }) => ({ question, answer })) ?? thread.history;
    if (thread.active) return { kind: 'error', detail: 'Wait for the current reply or press Stop.' };
    if (thread.applying) return { kind: 'error', detail: draftBusy };
    const installation = connection?.installation;
    if (!installation) return { kind: 'error', detail: 'Check the Codex connection and send the message again.', reconnect: true };

    const question = message.trim();
    const base = source.board;
    let working = base;
    let draftContext: CodexDraftContext | undefined;
    const prior = thread.pending?.token === source.token && sameDraftContext(thread.pending, branchHistory)
      ? thread.pending.draft : undefined;
    if (prior) {
      const rebased = mergeDraft(prior.base, prior.candidate, base);
      if (rebased.ok) {
        working = rebased.board;
        draftContext = { kind: 'preview' };
      } else {
        draftContext = { kind: 'conflict', prior, error: rebased.error };
      }
    }
    const prompt = makeCodexPrompt(working, priorTurns, question, draftContext);
    if (!prompt) {
      return { kind: 'error', detail: 'This board is too large to send to Codex. Try a smaller board.' };
    }
    const controller = new AbortController();
    thread.active = controller;
    try {
      const reply = await runCodexTurn(installation, prompt, controller.signal, options.modelChoice?.());
      const current = sourceFor(event, token);
      if (thread.active !== controller || controller.signal.aborted || !current) return { kind: 'stopped' };
      if (reply.kind !== 'proposal') return reply;
      const { proposal } = reply;
      let draft: CodexDraft | undefined;
      if (proposal.operations.length > 0) {
        if (thread.pending && !prior) {
          return { kind: 'error', detail: 'Apply or discard the pending draft in its original conversation before proposing another edit.' };
        }
        try {
          const candidate = applyCodexProposal(working, question, proposal, options.layoutMode?.());
          draft = { id: randomUUID(), color: globalDraftColor, base, candidate };
        } catch (error) {
          const detail = error instanceof Error ? error.message : 'Codex proposed an invalid board edit.';
          return { kind: 'error', detail };
        }
      }
      const exchange = { question, answer: proposal.answer };
      if (!branchHistory) {
        thread.history.push(exchange);
        if (thread.history.length > 100) thread.history.shift();
      }
      if (draft) {
        thread.pending = { token: source.token, draft, history: branchHistory && [...priorTurns, exchange] };
      }
      return { kind: 'answer', text: proposal.answer, ...(draft && { draft }) };
    } finally {
      if (thread.active === controller) thread.active = null;
    }
  }

  ipcMain.handle(codexChatIpc.send, send);

  ipcMain.handle(codexChatIpc.applyDraft, async (event, token: unknown, id: unknown): Promise<CodexDraftResult> => {
    const source = sourceFor(event, token);
    if (!source) return draftFailure(staleDraft);
    const thread = threadFor(source.token);
    const proposal = thread.pending;
    if (!proposal || proposal.token !== source.token || proposal.draft.id !== id) return draftFailure(staleDraft);
    if (thread.active || thread.applying) return draftFailure(draftBusy);
    if (source.blocked) {
      return draftFailure('Finish the active board action or resolve the file conflict, then apply the draft again.');
    }
    const { base, candidate } = proposal.draft;
    const merged = mergeDraft(base, candidate, source.board);
    if (!merged.ok) return merged;
    if (merged.board === source.board) {
      thread.pending = null;
      return { ok: true };
    }

    const controller = new AbortController();
    thread.applying = controller;
    const expected = { token: source.token, revision: source.revision, generation: source.generation };
    try {
      const applied = await options.applyEdit(expected, merged.board, controller.signal);
      if (controller.signal.aborted || thread.applying !== controller || !sourceFor(event, token)) return draftFailure(staleDraft);
      if (applied) {
        thread.pending = null;
        return { ok: true };
      }
    } catch {
      if (controller.signal.aborted || thread.applying !== controller || !sourceFor(event, token)) return draftFailure(staleDraft);
    } finally {
      if (thread.applying === controller) thread.applying = null;
    }
    return draftFailure('Whiteboard couldn’t apply the draft. Check the current board and try applying again.');
  });

  ipcMain.handle(codexChatIpc.discardDraft, (event, token: unknown, id: unknown): CodexDraftResult => {
    const source = sourceFor(event, token);
    if (!source) return draftFailure(staleDraft);
    const thread = threadFor(source.token);
    if (!thread.pending || thread.pending.token !== source.token || thread.pending.draft.id !== id) return draftFailure(staleDraft);
    if (thread.active || thread.applying) return draftFailure(draftBusy);
    thread.pending = null;
    return { ok: true };
  });

  ipcMain.handle(codexChatIpc.stop, (event, token: unknown) => {
    const source = sourceFor(event, token);
    if (source) threads.get(source.token)?.active?.abort();
  });

  return { reset };
}
