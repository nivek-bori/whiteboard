import type { ModelChoice } from '../shared/model-choice';
import type { TreeLayoutMode } from '../shared/tree-layout-mode';
import { dialog, ipcMain } from 'electron';
import type { BrowserWindow, IpcMainInvokeEvent } from 'electron';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { RegionStorage } from './region-storage';
import { existingRegion, validRegionAnchor, type RegionThread } from '../shared/region-chat';
import type { Board } from '../shared/board';
import { codexChatIpc, globalDraftColor, maxCodexMessageLength } from '../shared/codex-chat';
import type { CodexConnection, CodexDraft, CodexDraftResult, CodexReply } from '../shared/codex-chat';
import { mergeDraft } from '../shared/draft-merge';
import { enforceEditScope } from './codex-edit-scope';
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
  modelChoice?(): ModelChoice;
  layoutMode?(): TreeLayoutMode;
  userData: string;
  window: () => BrowserWindow | null;
  trusted: (event: IpcMainInvokeEvent) => boolean;
  document: () => (EditBase & { board: Board; blocked: boolean; path?: string | null }) | null;
  applyEdit: (base: EditBase, board: Board, signal: AbortSignal) => Promise<boolean>;
}

const draftFailure = (error: string): CodexDraftResult => ({ ok: false, error });
const staleDraft = 'This Codex draft is no longer available on this board.';
const draftBusy = 'Wait for the current Codex action to finish.';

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

  const regions = new RegionStorage(options.userData);
  let epoch = 0;
  let history: CodexExchange[] = [];
  let pending: { token: string; draft: CodexDraft } | null = null;
  let activeThreadId: string | undefined;
  let active: AbortController | null = null;
  let applying: AbortController | null = null;
  let probing: { controller: AbortController; promise: Promise<CodexConnection> } | null = null;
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
    probing?.controller.abort();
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

  function requireDocument(event: IpcMainInvokeEvent, token: unknown) {
    const source = sourceFor(event, token);
    if (!source) throw new Error('The board has changed.');
    return source;
  }

  ipcMain.handle(codexChatIpc.listRegions, (event, token) => regions.list(requireDocument(event, token)));
  ipcMain.handle(codexChatIpc.activateRegion, (event, token, id: unknown) => {
    const source = requireDocument(event, token);
    if (typeof id !== 'string') throw new Error('Invalid selection chat.');
    regions.activate(source, id);
  });
  ipcMain.handle(codexChatIpc.deleteRegion, (event, token, id: unknown) => {
    const source = requireDocument(event, token);
    if (typeof id !== 'string') throw new Error('Invalid selection chat.');
    if (applying && pending?.draft.threadId === id) throw new Error('Wait for Apply to finish.');
    regions.remove(source, id);
    if (pending?.draft.threadId === id) pending = null;
    if (active && activeThreadId === id) active.abort();
  });
  ipcMain.handle(codexChatIpc.openRegion, (event, token, anchor: unknown) => {
    const source = requireDocument(event, token);
    if (!validRegionAnchor(anchor) || !existingRegion(source.board, anchor)) {
      throw new Error('Select text or objects on the current board.');
    }
    return regions.open(source, anchor);
  });
  ipcMain.handle(codexChatIpc.updateRegionAnchor, (event, token, id, anchor: unknown) => {
    const source = requireDocument(event, token);
    if (!validRegionAnchor(anchor) || anchor.kind !== 'text') throw new Error('Invalid text anchor.');
    regions.update(source, id, (thread) => {
      if (thread.anchor.kind !== 'text' || anchor.boxId !== thread.anchor.boxId) throw new Error('Anchor mismatch.');
      return { ...thread, anchor };
    });
  });

  async function send(event: IpcMainInvokeEvent, token: unknown, message: unknown, thread?: RegionThread): Promise<CodexReply> {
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
    const prior = pending?.token === source.token && pending.draft.threadId === thread?.id ? pending.draft : undefined;
    if (prior) {
      const rebased = mergeDraft(prior.base, prior.candidate, base);
      if (rebased.ok) {
        working = rebased.board;
        draftContext = { kind: 'preview' };
      } else {
        draftContext = { kind: 'conflict', prior, error: rebased.error };
      }
    }
    let promptAnchor = thread?.anchor;
    if (promptAnchor?.kind === 'text' && draftContext?.kind === 'preview') {
      const { boxId, start, end, quote } = promptAnchor;
      const original = base.boxes[boxId]?.text;
      const edited = working.boxes[boxId]?.text;
      if (original !== undefined && edited !== undefined && original.slice(start, end) === quote) {
        // A previous revision may have changed the length of the proposed selection.
        const previewEnd = end + edited.length - original.length;
        promptAnchor = { ...promptAnchor, end: previewEnd, quote: edited.slice(start, previewEnd) };
      }
    }
    const prompt = makeCodexPrompt(working, thread?.history ?? history, question, draftContext, promptAnchor);
    if (!prompt) {
      return { kind: 'error', detail: 'This board is too large to send to Codex. Try a smaller board.' };
    }
    const controller = new AbortController();
    activeThreadId = thread?.id;
    active = controller;
    try {
      const reply = await runCodexTurn(installation, prompt, controller.signal, options.modelChoice?.());
      if (active !== controller || controller.signal.aborted || !sourceFor(event, token)) return { kind: 'stopped' };
      if (reply.kind !== 'proposal') return reply;
      const { proposal } = reply;
      let draft: CodexDraft | undefined;
      if (proposal.operations.length > 0) {
        if (pending && pending.draft.threadId !== thread?.id) {
          return { kind: 'error', detail: 'Apply or discard the pending draft in its original conversation before proposing another edit.' };
        }
        try {
          const candidate = applyCodexProposal(working, question, proposal, options.layoutMode?.());
          if (thread) enforceEditScope(base, candidate, thread.anchor);
          draft = { id: randomUUID(), color: thread?.color ?? globalDraftColor, base, candidate, ...(thread && { threadId: thread.id }) };
        } catch (error) {
          const detail = error instanceof Error ? error.message : 'Codex proposed an invalid board edit.';
          return { kind: 'error', detail };
        }
      }
      const exchange = { question, answer: proposal.answer };
      let updated: RegionThread | undefined;
      if (thread) {
        const current = sourceFor(event, token);
        if (!current) return { kind: 'stopped' };
        updated = regions.update(current, thread.id, latest => ({ ...latest, history: [...latest.history, exchange] }));
      } else {
        history.push(exchange);
        if (history.length > 100) history.shift();
      }
      if (draft) pending = { token: source.token, draft };
      return { kind: 'answer', text: proposal.answer, ...(draft && { draft }), ...(updated && { thread: updated }) };
    } finally {
      if (active === controller) active = null;
    }
  }

  ipcMain.handle(codexChatIpc.send, (event, token, message) => send(event, token, message));
  ipcMain.handle(codexChatIpc.sendRegion, (event, token, id, message) => {
    const source = requireDocument(event, token);
    const thread = regions.list(source).find(t => t.id === id);
    if (!thread) throw new Error('The selected conversation is unavailable.');
    return send(event, token, message, thread);
  });

  ipcMain.handle(codexChatIpc.applyDraft, async (event, token: unknown, id: unknown, threadId?: unknown): Promise<CodexDraftResult> => {
    const source = sourceFor(event, token);
    const proposal = pending;
    if (!source || !proposal || proposal.token !== source.token || proposal.draft.id !== id || proposal.draft.threadId !== threadId) return draftFailure(staleDraft);
    if (active || applying) return draftFailure(draftBusy);
    if (source.blocked) {
      return draftFailure('Finish the active board action or resolve the file conflict, then apply the draft again.');
    }
    const { base, candidate } = proposal.draft;
    const merged = mergeDraft(base, candidate, source.board);
    if (!merged.ok) return merged;
    if (proposal.draft.threadId) {
      const thread = regions.list(source).find(t => t.id === proposal.draft.threadId);
      if (!thread) return draftFailure(staleDraft);
      try { enforceEditScope(source.board, merged.board, thread.anchor); }
      catch (error) { return draftFailure(error instanceof Error ? error.message : 'Selection changed.'); }
    }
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

  ipcMain.handle(codexChatIpc.discardDraft, (event, token: unknown, id: unknown, threadId?: unknown): CodexDraftResult => {
    const source = sourceFor(event, token);
    if (!source || !pending || pending.token !== source.token || pending.draft.id !== id || pending.draft.threadId !== threadId) return draftFailure(staleDraft);
    if (active || applying) return draftFailure(draftBusy);
    pending = null;
    return { ok: true };
  });

  ipcMain.handle(codexChatIpc.stop, (event, token: unknown, id?: unknown) => {
    if (sourceFor(event, token) && activeThreadId === id) active?.abort();
  });

  return { reset, syncPath(token: string, path: string) { regions.sync({ token, path }); } };
}
