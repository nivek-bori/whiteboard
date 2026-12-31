import { chatProviderNames, isChatProvider, type ChatProvider } from '../shared/chat-provider';
import { cliChoice, type ModelChoice } from '../shared/model-choice';
import { assertAiEditAllowed } from '../shared/ai-protection';
import { boardAtPath, setBoardAtPath, stripSubboards } from '../shared/subboard';
import { dialog, ipcMain } from 'electron';
import type { BrowserWindow, IpcMainInvokeEvent } from 'electron';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { hasOwn, type Board } from '../shared/board';
import { isPaneId } from '../shared/ipc';
import { chatScopeKey, codexChatIpc, isChatBoardPath, globalDraftColor, maxCodexAnswerLength, maxCodexContextObjects, maxCodexMessageLength } from '../shared/codex-chat';
import type { CodexConnection, CodexDraft, CodexDraftResult, CodexExchange, CodexReply, CodexSendOptions,
  CodexWebProgress, CodexWebUpdate } from '../shared/codex-chat';
import { assertDraftProtectionAfterTurn, mergeDraft } from '../shared/draft-merge';
import { probeBlob, runBlobTurn, type BlobProbe } from './blob-chat-provider';
import { applyCodexProposal } from './codex-chat-edits';
import { readImage, sips } from './image-store';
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
  ipc?: Electron.IpcMain;
  provider?(): ChatProvider;
  modelChoice?(): ModelChoice;
  userData: string;
  window: () => BrowserWindow | null;
  trusted: (event: IpcMainInvokeEvent) => boolean;
  document: (token?: string) => (EditBase & { board: Board; blocked: boolean; path?: string | null }) | null;
  applyEdit: (base: EditBase, board: Board, signal: AbortSignal, path: string[]) => Promise<boolean>;
}

const draftFailure = (error: string): CodexDraftResult => ({ ok: false, error });
const maxChatPictures = 8;
const chatPictureSide = 2048;

function allowedPicture(board: Board | undefined, id: string) {
  return !!board && hasOwn(board.boxes, id) && !!board.boxes[id].image && !board.boxes[id].aiProtected;
}

export function chatPictureBoxes(base: Board, target: Board, context: readonly string[] = []): string[] {
  const ids = [...context.filter(id => hasOwn(target.boxes, id)), ...Object.keys(target.boxes)];
  return [...new Set(ids)].filter(id => allowedPicture(base, id) && allowedPicture(target, id) &&
    base.boxes[id].image!.id === target.boxes[id].image!.id);
}
const staleDraft = 'This Codex draft is no longer available on this board.';
const draftBusy = 'Wait for the current Codex action to finish.';

interface PendingDraft {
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

function validSendOptions(value: unknown): value is Omit<CodexSendOptions, 'context'> & { context?: unknown } {
  if (!isRecord(value)) return false;
  const { history, authoredText, requestId, boardPath, branch, provider } = value;
  return !Object.hasOwn(value, 'selection') &&
    (provider === undefined || isChatProvider(provider)) &&
    (branch === undefined || (typeof branch === 'number' && Number.isSafeInteger(branch) && branch >= 0)) &&
    (requestId === undefined || (typeof requestId === 'string' &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId))) &&
    (authoredText === undefined || (typeof authoredText === 'string' && authoredText.length <= maxCodexMessageLength)) &&
    (boardPath === undefined || isChatBoardPath(boardPath)) &&
    (history === undefined || (Array.isArray(history) && Array.from(history).every(validExchange)));
}

function validContext(value: unknown): value is string[] {
  return Array.isArray(value) && value.length <= maxCodexContextObjects &&
    Array.from(value).every(id => typeof id === 'string' && /^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(id)) &&
    new Set(value).size === value.length;
}

function sameDraftContext(draft: PendingDraft, history?: CodexExchange[]): boolean {
  if (!draft.history || !history) return draft.history === history;
  return draft.history.every((turn, i) => turn.question === history[i]?.question && turn.answer === history[i]?.answer);
}

export function initCodexChat(options: CodexChatOptions) {
  const ipc = options.ipc ?? ipcMain;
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
    token: string;
    history: CodexExchange[];
    pending: PendingDraft | null;
    active: AbortController | null;
    applying: AbortController | null;
  }
  const threads = new Map<string, Thread>();
  function threadFor(token: string, boardPath: string[]) {
    const key = chatScopeKey(token, boardPath);
    let thread = threads.get(key);
    if (!thread) {
      thread = { token, history: [], pending: null, active: null, applying: null };
      threads.set(key, thread);
    }
    return thread;
  }
  const busy = () => [...threads.values()].some(t => t.active || t.applying);
  let probing: { provider: ChatProvider; controller: AbortController; promise: Promise<CodexConnection> } | null = null;
  let connection: { provider: 'codex'; probe: CodexProbe } | { provider: 'blob'; probe: BlobProbe } | null = null;
  const selectedProvider = () => options.provider?.() ?? 'codex';
  let choosing = false;

  function reset(token?: string) {
    for (const [id, thread] of threads) {
      if (token !== undefined && thread.token !== token) continue;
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
    if (!isPaneId(token) || !options.trusted(event)) return null;
    const source = options.document(token);
    return source?.token === token ? source : null;
  }

  function errorConnection(detail: string): CodexConnection {
    return { state: 'unavailable', detail, custom: Boolean(custom), provider: selectedProvider() };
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
    const provider = selectedProvider();
    if (probing?.provider === provider) return probing.promise;
    probing?.controller.abort();
    connection = null;
    const controller = new AbortController();
    const probe = provider === 'blob' ? probeBlob().then(response => ({ provider, probe: response }))
      : probeCodex(custom, controller.signal).then(response => ({ provider, probe: response }));
    const promise = probe.then(response => {
      if (probing?.controller === controller) connection = response;
      return response.probe.connection;
    }).finally(() => {
      if (probing?.controller === controller) probing = null;
    });
    probing = { provider, controller, promise };
    return promise;
  }

  ipc.handle(codexChatIpc.connect, (event, token: unknown) => {
    if (!sourceFor(event, token)) throw new Error('The Whiteboard document has changed.');
    if (busy()) return connection?.probe.connection ?? errorConnection('Wait for the current message or press Stop.');
    return connect();
  });

  ipc.handle(codexChatIpc.chooseBinary, async (event, token: unknown): Promise<CodexConnection | null> => {
    const target = options.window();
    if (selectedProvider() !== 'codex' || !sourceFor(event, token) || !target || target.isDestroyed() || busy() || choosing) return null;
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
      if (selectedProvider() !== 'codex' || !sourceFor(event, token) || expectedEpoch !== epoch || busy()) return null;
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
    const provider = selectedProvider();
    const source = sourceFor(event, token);
    if (!source) return { kind: 'stopped' };
    if (typeof message !== 'string' || message.length > maxCodexMessageLength || !message.trim()) {
      return { kind: 'error', detail: 'Enter a message up to 8,000 characters.' };
    }
    if (sendOptions !== undefined && !validSendOptions(sendOptions)) {
      return { kind: 'error', detail: 'Invalid Codex conversation history.' };
    }
    const { history: branchHistory, context, authoredText, requestId, boardPath = [], branch } = sendOptions ?? {};
    if (sendOptions?.provider && sendOptions.provider !== provider) {
      return { kind: 'error', detail: 'The chat provider changed. Send the message again.', reconnect: true };
    }
    if (context !== undefined && !validContext(context)) {
      return { kind: 'error', detail: `Chat context must contain up to ${maxCodexContextObjects} distinct Whiteboard object IDs.` };
    }
    const base = stripSubboards(boardAtPath(source.board, boardPath));
    const thread = threadFor(source.token, boardPath);
    const priorTurns = branchHistory?.map(({ question, answer }) => ({ question, answer })) ?? thread.history;
    if (thread.active) return { kind: 'error', detail: 'Wait for the current reply or press Stop.' };
    if (thread.applying) return { kind: 'error', detail: draftBusy };
    if (!connection?.probe.installation || connection.provider !== provider) {
      return { kind: 'error', detail: `Check the ${chatProviderNames[provider]} connection and send the message again.`, reconnect: true };
    }
    const ready = connection;
    const choice = options.modelChoice?.();
    if (provider === 'blob' && !source.path) {
      return { kind: 'error', detail: 'Save this whiteboard to a file before chatting with Blob.' };
    }

    const question = message.trim();
    // Reference labels are quoted data, never evidence that the user requested edits.
    const editAuthorization = context?.length ? (authoredText ?? '').replaceAll('\uFFFC', '\n') : question;
    let working = base;
    let draftContext: CodexDraftContext | undefined;
    const prior = thread.pending && sameDraftContext(thread.pending, branchHistory)
      ? thread.pending.draft : undefined;
    if (prior) {
      const rebased = mergeDraft(prior.base, prior.candidate, base);
      if (rebased.ok) {
        working = rebased.board;
        draftContext = { kind: 'preview' };
      } else {
        draftContext = { kind: 'conflict', prior,
          error: 'The previous draft could not be merged with the live board.' };
      }
    }
    const target = working;
    const missing = context?.find(id => !hasOwn(target.boxes, id) && !hasOwn(target.arrows, id));
    if (missing !== undefined) {
      return { kind: 'error', detail: `Chat context object “${missing}” is missing from the current board snapshot. Remove or replace its reference and try again.` };
    }
    const controller = new AbortController();
    thread.active = controller;
    const frame = requestId ? event.senderFrame : null;
    const onWebProgress = requestId && frame ? (update: CodexWebUpdate) => {
      if (thread.active !== controller || controller.signal.aborted || frame.isDestroyed() ||
          event.senderFrame !== frame || !sourceFor(event, token)) return;
      const progress: CodexWebProgress = { token: source.token, requestId, ...update };
      frame.send(codexChatIpc.webProgress, progress);
    } : undefined;
    try {
      const pictures: { id: string; bytes: Buffer }[] = [];
      const leftOut: string[] = [];
      for (const id of chatPictureBoxes(base, target, context)) {
        const bytes = pictures.length < maxChatPictures ? await readImage(target.boxes[id].image!.id).catch(() => undefined) : undefined;
        const picture = bytes && await sips(bytes, chatPictureSide).catch(() => undefined);
        if (picture) pictures.push({ id, bytes: picture });
        else leftOut.push(id);
        if (thread.active !== controller || controller.signal.aborted) return { kind: 'stopped' };
      }
      const latest = sourceFor(event, token);
      if (!latest || selectedProvider() !== provider || latest.path !== source.path) return { kind: 'stopped' };
      const live = latest && stripSubboards(boardAtPath(latest.board, boardPath));
      const matches = (board: Board, id: string) => allowedPicture(board, id) &&
        board.boxes[id].image!.id === target.boxes[id].image!.id;
      const sent = pictures.filter(({ id }) => matches(live, id));
      const omitted = leftOut.filter(id => allowedPicture(live ?? undefined, id));
      const prompt = makeCodexPrompt(target, priorTurns, question, draftContext, undefined, context,
        context?.length ? editAuthorization : undefined, { attached: sent.map(({ id }) => id), leftOut: omitted }, provider);
      if (!prompt) {
        return { kind: 'error', detail: `This board is too large to send to ${chatProviderNames[provider]}. Try a smaller board.` };
      }
      const images = sent.map(({ bytes }) => bytes);
      const stillCurrent = () => {
        const now = sourceFor(event, token);
        if (!now || now.path !== source.path || selectedProvider() !== provider || controller.signal.aborted) return false;
        const board = boardAtPath(now.board, boardPath);
        return sent.every(({ id }) => matches(board, id));
      };
      const reply = ready.provider === 'blob'
        ? await runBlobTurn(ready.probe.installation!, { userData: options.userData, file: source.path!, boardPath, branch, question, prompt, stillCurrent,
          pictures: images, choice: choice ?? cliChoice }, controller.signal, answer => onWebProgress?.({ answer }))
        : await runCodexTurn(ready.probe.installation!, prompt, controller.signal, choice, onWebProgress, images);
      const current = sourceFor(event, token);
      if (thread.active !== controller || controller.signal.aborted || !current || current.path !== source.path) return { kind: 'stopped' };
      if (reply.kind !== 'proposal') return reply;
      const { proposal } = reply;
      let draft: CodexDraft | undefined;
      if (proposal.operations.length > 0) {
        if (thread.pending && !prior) {
          return { kind: 'error', detail: 'Apply or discard the pending draft in its original conversation before proposing another edit.' };
        }
        try {
          if (proposal.operations.some(operation => operation.boardPath?.length)) {
            throw new Error('Chat can only make edits on its assigned whiteboard.');
          }
          const candidate = applyCodexProposal(target, editAuthorization, proposal);
          const live = stripSubboards(boardAtPath(current.board, boardPath));
          assertAiEditAllowed(source.board, setBoardAtPath(source.board, boardPath, candidate));
          assertDraftProtectionAfterTurn(base, candidate, live);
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
        thread.pending = { draft, history: branchHistory && [...priorTurns, exchange] };
      }
      return { kind: 'answer', text: proposal.answer, ...(draft && { draft }) };
    } finally {
      if (thread.active === controller) thread.active = null;
    }
  }

  ipc.handle(codexChatIpc.send, send);

  ipc.handle(codexChatIpc.applyDraft, async (event, token: unknown, id: unknown, boardPath: unknown = []): Promise<CodexDraftResult> => {
    const source = sourceFor(event, token);
    if (!source || !isChatBoardPath(boardPath)) return draftFailure(staleDraft);
    const thread = threads.get(chatScopeKey(source.token, boardPath));
    const proposal = thread?.pending;
    if (!thread || !proposal || proposal.draft.id !== id) return draftFailure(staleDraft);
    if (thread.active || thread.applying) return draftFailure(draftBusy);
    if (source.blocked) {
      return draftFailure('Finish the active board action or resolve the file conflict, then apply the draft again.');
    }
    const { base, candidate } = proposal.draft;
    const live = stripSubboards(boardAtPath(source.board, boardPath));
    const merged = mergeDraft(base, candidate, live);
    if (!merged.ok) return draftFailure(merged.error);
    if (merged.board === live) {
      thread.pending = null;
      return { ok: true };
    }

    const controller = new AbortController();
    thread.applying = controller;
    const expected = { token: source.token, revision: source.revision, generation: source.generation };
    try {
      const updated = setBoardAtPath(source.board, boardPath, merged.board);
      assertAiEditAllowed(source.board, updated);
      const applied = await options.applyEdit(expected, boardAtPath(updated, boardPath), controller.signal, boardPath);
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

  ipc.handle(codexChatIpc.discardDraft, (event, token: unknown, id: unknown, boardPath: unknown = []): CodexDraftResult => {
    const source = sourceFor(event, token);
    if (!source || !isChatBoardPath(boardPath)) return draftFailure(staleDraft);
    const thread = threads.get(chatScopeKey(source.token, boardPath));
    if (!thread?.pending || thread.pending.draft.id !== id) return draftFailure(staleDraft);
    if (thread.active || thread.applying) return draftFailure(draftBusy);
    thread.pending = null;
    return { ok: true };
  });

  ipc.handle(codexChatIpc.stop, (event, token: unknown, boardPath: unknown = []) => {
    const source = sourceFor(event, token);
    if (source && isChatBoardPath(boardPath)) threads.get(chatScopeKey(source.token, boardPath))?.active?.abort();
  });

  return { reset };
}
