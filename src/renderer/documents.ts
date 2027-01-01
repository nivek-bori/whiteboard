import type { RefObject } from 'react';
import { emptyBoard, hasOwn, validateBoard, type Board } from '../shared/board';
import { chatScopeKey, type CodexDraft } from '../shared/codex-chat';
import type { ChatContextInsertion } from '../shared/chat-context';
import type { EditorRequest, EditorUpdate, WindowState } from '../shared/ipc';
import { closeLeaf, firstPane, leafIds, nextFocus, type Layout } from '../shared/pane-layout';
import { boardAtPath, ownerBox, sameBoard, setBoardAtPath } from '../shared/subboard';
import { normalizeWorkspaceTools, type PaneViewState, type WorkspaceChatState, type WorkspaceLayout, type WorkspaceStart } from '../shared/workspace-session';
import type { CanvasHandle } from './components/Canvas';

export interface Snapshot {
  token: string;
  id: number;
  name: string;
  frame: number;
  board: Board;
  ownerPath?: string[];
}

interface DocumentRecord {
  state: WindowState;
  local: EditorUpdate & { board: Board };
  editing: Set<string>;
  textEdit?: string;
  chats: Map<string, ChatRecord>;
}

interface ChatRecord {
  path: string[];
  source?: string;
  selection?: readonly string[];
  draft: CodexDraft | null;
  hidden: boolean;
  savedChat?: WorkspaceChatState;
  captureChat?: () => WorkspaceChatState | undefined;
  contextInsertions?: ChatContextInsertion[];
}

export type ToolKind = 'chat' | 'graph' | 'subwindow';
export type Binding = {
  token: string;
  snapshot?: Snapshot;
  tool?: ToolKind;
  source?: string;
  selection?: readonly string[];
  owner?: string;
  ownerPath?: string[];
  targetPath?: string[];
  viewState?: PaneViewState;
};

export interface Incoming { pane?: string; tool?: { token: string; source?: string } }

export function boardViewPath(view: Binding | undefined): string[] | undefined {
  if (!view || view.snapshot) return;
  if (!view.tool) return [];
  if (view.tool === 'subwindow') return view.ownerPath ?? (view.owner ? [view.owner] : undefined);
}

export function paneTitle(view: Binding, state: WindowState, board = state.board) {
  const file = state.filename?.replace(/\.whiteboard$/i, '') || 'Untitled';
  if (view.tool || view.snapshot?.ownerPath?.length) {
    const path = view.tool === 'chat' || view.tool === 'graph' ? view.targetPath ?? [] :
      view.snapshot?.ownerPath ?? boardViewPath(view) ?? [];
    const segments = path.map((id, depth) => {
      const parent = boardAtPath(board, path.slice(0, depth));
      const label = ownerBox(parent, id)?.text.split(/\r?\n/, 1)[0].trim();
      return JSON.stringify(label || id);
    });
    const title = [file, ...segments].join('/');
    if (view.tool === 'chat') return `Chat: ${title}`;
    if (view.tool === 'graph') return `Local graph · ${title}`;
    return view.snapshot ? title + ' · ' + view.snapshot.name : title;
  }
  return view.snapshot && view.snapshot.frame !== state.historyFrame ? file + ' · ' + view.snapshot.name : file;
}
type Port = RefObject<CanvasHandle | null>;
type ViewHandle = {
  focus(): void;
  getViewState?(): PaneViewState;
  restoreViewState?(state: PaneViewState): void;
};
const blankSubboard = emptyBoard();
const samePath = (left: readonly string[], right: readonly string[]) =>
  left.length === right.length && left.every((part, index) => part === right[index]);

/** Local generations advance synchronously, ahead of IPC acknowledgements.
 * Multiple cameras on one document share just one stream of those generations. */
export class Documents {
  root: Layout = firstPane;
  active = firstPane.id;
  bindings = new Map<string,Binding>();
  docs = new Map<string,DocumentRecord>();
  ports = new Map<string,Port>();
  private subwindowPorts = new Map<string, { port: Port; board: Board }>();
  private replacements = new Map<string, { previous: string; current: string }>();
  private contextInsertionKey = 0;
  constructor(readonly render: () => void) {}

  restoreWorkspace({ layout: rawLayout, states, versions }: WorkspaceStart) {
    const layout = normalizeWorkspaceTools(rawLayout);
    const snapshots = new Map(versions.map(version => [version.pane, version]));
    const docs = new Map(states.map(state => [state.token, state]));
    this.root = layout.root;
    this.active = layout.active;
    for (const pane of layout.panes) {
      const state = docs.get(pane.document)!;
      this.bind(pane.id, state);
      const preview = snapshots.get(pane.id);
      const tool = pane.kind === 'chat' || pane.kind === 'graph' || pane.kind === 'subwindow' ? pane.kind : undefined;
      const ownerPath = pane.ownerPath ?? (pane.owner ? [pane.owner] : undefined);
      const selectionPath = tool === 'chat' || tool === 'graph' ? pane.targetPath ?? [] : ownerPath ?? [];
      const selectionBoard = boardAtPath(state.board, selectionPath);
      const selection = pane.selection?.filter(id =>
        selectionBoard && (hasOwn(selectionBoard.boxes, id) || hasOwn(selectionBoard.arrows, id)));
      this.bindings.set(pane.id, {
        token: state.token, tool, source: pane.source, owner: pane.owner, ownerPath, targetPath: tool === 'chat' ? pane.targetPath ?? [] : pane.targetPath, selection,
        viewState: { camera: pane.camera, selection },
        snapshot: preview && pane.version && { token: state.token, ...pane.version, ownerPath, name: preview.name, board: preview.board },
      });
      if (tool === 'chat') {
        const chat = this.ensureChat(state.token, pane.targetPath ?? []);
        chat.source = pane.source;
        chat.selection = selection;
      }
    }
    this.render();
  }

  captureWorkspace(views: ReadonlyMap<string, ViewHandle>): WorkspaceLayout {
    const panes = leafIds(this.root).flatMap(id => {
      const binding = this.bindings.get(id);
      if (!binding) return [];
      const { token, tool, source, owner, ownerPath, targetPath, snapshot, selection, viewState } = binding;
      const chat = tool === 'chat' ? this.chatRecord(token, targetPath ?? []) : undefined;
      const editor: ViewHandle | undefined = tool === 'subwindow' || (!tool && !snapshot) ? this.editor(id) ?? undefined : views.get(id);
      const current = editor?.getViewState?.() ?? viewState;
      return [{
        id, document: token, kind: tool ?? (snapshot ? 'version' as const : 'board' as const),
        camera: current?.camera, selection: current?.selection ?? chat?.selection ?? selection,
        source: chat ? this.chatSource(token, targetPath ?? []) : source, owner, ownerPath: snapshot?.ownerPath ?? ownerPath, targetPath, version: snapshot && { id: snapshot.id, frame: snapshot.frame },
      }];
    });
    return { root: this.root, active: this.active, panes };
  }

  finishActiveEdits() {
    for (const doc of this.docs.values()) {
      for (const id of doc.editing) this.editor(id)?.finish();
    }
  }

  restorePaneView(id: string, handle: ViewHandle | null) {
    const binding = this.bindings.get(id);
    if (!binding?.viewState || !handle?.restoreViewState) return;
    const state = binding.viewState;
    delete binding.viewState;
    handle.restoreViewState(state);
  }

  mountBoard(id: string, port: Port) {
    this.finishReplacement(id);
    const doc = this.forPane(id);
    if (!doc) return;
    this.ports.set(id, port);
    port.current?.load(doc.local.board, true);
    this.restorePaneView(id, port.current);
    return () => {
      if (this.ports.get(id) === port) this.ports.delete(id);
    };
  }

  get live() { return this.forPane(this.active); }
  toolId(token: string, kind: Exclude<ToolKind, 'chat'>, path: readonly string[] = []) {
    return [...this.bindings].find(([, item]) => item.tool === kind && item.token === token &&
      (kind !== 'graph' || samePath(item.targetPath ?? [], path)))?.[0];
  }
  chatRecord(token: string, path: readonly string[]) {
    return this.docs.get(token)?.chats.get(chatScopeKey(token, path));
  }
  ensureChat(token: string, path: readonly string[]) {
    const doc = this.docs.get(token)!;
    const key = chatScopeKey(token, path);
    let record = doc.chats.get(key);
    if (!record) {
      record = { path: [...path], draft: null, hidden: false };
      doc.chats.set(key, record);
    }
    return record;
  }
  chatId(token: string, path: readonly string[]) {
    return [...this.bindings].find(([, view]) =>
      view.tool === 'chat' && view.token === token && samePath(view.targetPath ?? [], path))?.[0];
  }
  private bindingBoard(id: string) {
    const view = this.bindings.get(id);
    const path = boardViewPath(view);
    const doc = view && this.docs.get(view.token);
    return path && doc && boardAtPath(doc.local.board, path);
  }
  chatSource(token: string, path: readonly string[]) {
    const matches = (id: string) => {
      const view = this.bindings.get(id);
      const scope = boardViewPath(view);
      return view?.token === token && scope && samePath(scope, path);
    };
    if (matches(this.active)) return this.active;
    const source = this.chatRecord(token, path)?.source;
    if (source && matches(source)) return source;
    return leafIds(this.root).find(matches);
  }
  selectedChatContext() {
    const view = this.bindings.get(this.active);
    if (!view || view.snapshot || view.tool === 'graph') return;
    const path = view.tool === 'chat' ? view.targetPath ?? [] : boardViewPath(view);
    if (!path) return;
    const source = view.tool === 'chat' ? this.chatSource(view.token, path) : this.active;
    if (source && !this.editor(source)?.finish()) return;
    const sourceView = source && this.bindings.get(source);
    const root = this.docs.get(view.token)?.local.board;
    const board = root && boardAtPath(root, path);
    if (!board) return;
    const boxLabel = (id: string) => board.boxes[id]?.text.split(/\r?\n/, 1)[0].trim() || id;
    const mentions: ChatContextInsertion['mentions'] = [];
    const chat = view.tool === 'chat' ? this.chatRecord(view.token, path) : undefined;
    for (const id of new Set(chat?.selection ?? (sourceView ? sourceView.selection : undefined))) {
      const arrow = hasOwn(board.arrows, id) ? board.arrows[id] : undefined;
      if (!arrow && !hasOwn(board.boxes, id)) continue;
      const label = arrow ? `${boxLabel(arrow.from)} → ${boxLabel(arrow.to)}` : boxLabel(id);
      mentions.push({ id, label, token: crypto.randomUUID() });
    }
    if (mentions.length) return { source: source ?? this.active, token: view.token, mentions, boardPath: path };
  }
  insertChatContext(token: string, path: readonly string[], mentions: ChatContextInsertion['mentions']) {
    const chat = this.chatRecord(token, path);
    const root = this.docs.get(token)?.local.board;
    const board = root && boardAtPath(root, path);
    if (!chat || !board) return;
    const available = mentions.filter(({ id }) => hasOwn(board.boxes, id) || hasOwn(board.arrows, id));
    if (!available.length) return;
    (chat.contextInsertions ??= []).push({ key: ++this.contextInsertionKey, mentions: available });
    this.render();
  }
  acknowledgeChatContext(token: string, path: readonly string[], key: number) {
    const queue = this.chatRecord(token, path)?.contextInsertions;
    if (queue?.[0]?.key !== key) return;
    queue.shift();
    this.render();
  }
  select(id: string, selection: readonly string[]) {
    const view = this.bindings.get(id);
    if (!view || view.tool === 'chat' || view.tool === 'graph' || view.snapshot) return;
    view.selection = selection;
    const path = boardViewPath(view);
    const graph = this.toolId(view.token, 'graph', path);
    if (graph) {
      const binding = this.bindings.get(graph)!;
      binding.source = id;
      binding.targetPath = path;
      binding.selection = selection;
    }
    if (graph) this.render();
  }
  subwindowForSource(id: string) {
    const token = this.bindings.get(id)?.token;
    return [...this.bindings].find(([, view]) => view.tool === 'subwindow' && view.token === token && view.source === id)?.[0];
  }
  subwindowsForSource(id: string) {
    const token = this.bindings.get(id)?.token;
    return [...this.bindings].filter(([, view]) => view.tool === 'subwindow' && view.token === token && view.source === id).map(([pane]) => pane);
  }
  subwindowIds(token: string) {
    return [...this.bindings].filter(([, view]) => view.tool === 'subwindow' && view.token === token).map(([pane]) => pane);
  }
  bindSubwindow(id: string, source: string, requestedPath?: readonly string[]) {
    const view = this.bindings.get(id), origin = this.bindings.get(source);
    const ownerPath = requestedPath ?? (origin?.selection?.length === 1 ? [origin.selection[0]] : []);
    if (!view || !origin || origin.snapshot || origin.token !== view.token || !ownerPath.length) return false;
    const target = boardAtPath(this.docs.get(view.token)!.local.board, ownerPath.slice(0, -1));
    if (!target || !hasOwn(target.boxes, ownerPath.at(-1)!)) return false;
    this.bindings.set(id, { token: view.token, tool: 'subwindow', source, owner: ownerPath.at(-1), ownerPath: [...ownerPath] });
    this.syncSubwindow(view.token);
    return true;
  }
  mountSubwindow(id: string, requestedPath: readonly string[] | string, port: Port) {
    this.finishReplacement(id);
    const view = this.bindings.get(id);
    const doc = this.forPane(id);
    const ownerPath = typeof requestedPath === 'string' ? [requestedPath] : requestedPath;
    const path = view?.ownerPath ?? (view?.owner ? [view.owner] : []);
    if (view?.tool !== 'subwindow' || !samePath(path, ownerPath) || !doc) return;
    const board = boardAtPath(doc.local.board, ownerPath);
    this.ports.set(id, port);
    const mounted = { port, board };
    this.subwindowPorts.set(id, mounted);
    port.current?.load(board, true);
    this.restorePaneView(id, port.current);
    return () => {
      if (this.subwindowPorts.get(id) === mounted) this.clearPort(id);
    };
  }
  private syncSubwindow(token: string, reloaded = false) {
    const doc = this.docs.get(token);
    if (!doc) return;
    for (const [id, view] of this.bindings) {
      if (view.tool !== 'subwindow' || view.token !== token) continue;
      const path = view.ownerPath ?? (view.owner ? [view.owner] : []);
      const board = boardAtPath(doc.local.board, path) ?? blankSubboard;
      const mounted = this.subwindowPorts.get(id);
      if (mounted && mounted.board !== board && (reloaded || !sameBoard(mounted.board, board))) {
        mounted.board = board;
        mounted.port.current?.load(board, false);
      }
    }
  }
  private clearPort(id: string) {
    this.ports.delete(id);
    this.subwindowPorts.delete(id);
  }
  showBoard(id: string) {
    const view = this.bindings.get(id);
    if (!view) return;
    this.clearPort(id);
    const doc = this.forPane(id);
    if (doc) this.activity(id, view.token, false);
    const path = view.snapshot?.ownerPath;
    this.bindings.set(id, path?.length
      ? { token: view.token, tool: 'subwindow', source: view.source, owner: path.at(-1), ownerPath: path }
      : { token: view.token });
    this.focus(id,true);
  }
  forPane(id:string) {
    const pane = this.bindings.get(id);
    return pane ? this.docs.get(pane.token) : undefined;
  }
  editor(id = this.active) { return this.ports.get(id)?.current ?? null; }
  ids(token:string) {
    const placed = leafIds(this.root);
    return [...this.bindings].filter(([id,item]) => !item.snapshot && !item.tool && item.token === token && placed.includes(id)).map(([id])=>id);
  }
  private forget(token:string) {
    if (![...this.bindings.values()].some(view=>view.token === token)) this.docs.delete(token);
  }

  bind(id:string, state:WindowState) {
    const prior = this.bindings.get(id);
    if (prior && (prior.token !== state.token || prior.tool || prior.snapshot)) {
      this.activity(id, prior.token, false);
      this.clearPort(id);
    }
    this.bindings.set(id, {token:state.token});
    if (prior && prior.token !== state.token) {
      this.forget(prior.token);
    }
    if (!this.docs.has(state.token)) {
      const {token,revision,generation,activityVersion,board} = state;
      this.docs.set(token,{state,local:{token,revision,generation,activityVersion,board,active:false},
        editing:new Set(),chats:new Map()});
    } else this.receive(state);
    this.render();
  }

  receive(next:WindowState) {
    const doc = this.docs.get(next.token);
    if (!doc || next.sequence <= doc.state.sequence) return;
    const current = doc.local;
    if (next.revision > current.revision && next.revision > doc.state.revision) {
      const keep = next.loadKind === 'external' && (current.active || current.generation > next.generation ||
        current.activityVersion > next.activityVersion);
      if (!keep) this.loadSharedBoard(doc, next);
      if (next.loadKind === 'external') window.boards.acknowledgeReload({ ...current, revision: next.revision, accepted: !keep });
    } else this.receiveSharedBoard(doc, next);
    doc.state = next;
    this.render();
  }

  private receiveSharedBoard(doc: DocumentRecord, next: WindowState) {
    const current = doc.local;
    if (next.revision > current.revision && sameBoard(next.board, current.board)) current.revision = next.revision;
    if (current.active || next.revision < current.revision) return;
    if (next.revision === current.revision) {
      if (next.generation < current.generation) return;
      if (next.generation === current.generation &&
          (next.diskIssue?.kind !== 'conflict' || sameBoard(current.board, next.board))) return;
    }
    this.loadSharedBoard(doc, next);
  }

  private loadSharedBoard(doc: DocumentRecord, next: WindowState) {
    const current = doc.local;
    current.revision = next.revision;
    current.generation = next.generation;
    current.activityVersion = Math.max(current.activityVersion, next.activityVersion);
    current.board = next.board;
    delete doc.textEdit;
    for (const id of this.ids(next.token)) this.editor(id)?.load(next.board, false);
    this.syncSubwindow(next.token, true);
  }

  focus(id:string, force=false) {
    const binding = this.bindings.get(id);
    if (!binding || (id === this.active && !force)) return;
    if (id !== this.active) {
      const previous = this.bindings.get(this.active);
      const path = boardViewPath(previous);
      if (binding.tool === 'chat' && path && previous?.token === binding.token && samePath(path, binding.targetPath ?? [])) {
        const chat = this.ensureChat(binding.token, path);
        chat.source = this.active;
        chat.selection = [...(previous.selection ?? [])];
      }
      for (const [other, view] of this.bindings) {
        if (other === id) continue;
        this.editor(other)?.clearSelection?.();
        if (!view.tool || view.tool === 'subwindow') {
          view.selection = [];
          if (view.viewState) view.viewState = { ...view.viewState, selection: [] };
        }
      }
    }
    this.active = id;
    // Every leaf owns a reference to its document. A historical view can be
    // replaced by Open, but must never receive native board edit commands.
    window.boards.focusPane(id);
    if (binding.snapshot) window.boards.focusPane(null);
    this.render();
  }

  remove(id:string) {
    const old = this.bindings.get(id);
    if (!old) return;
    const sibling = nextFocus(this.root,id);
    if (!sibling) return;
    this.root = closeLeaf(this.root,id);
    this.release(id);
    this.focus(this.active === id ? sibling : this.active,true);
  }

  /** Forget a pane whose document binding main has already closed. Layout and focus stay with the caller. */
  release(id:string) {
    this.replacements.delete(id);
    const old = this.bindings.get(id);
    if (!old) return;
    this.activity(id, old.token, false);
    this.bindings.delete(id);
    this.clearPort(id);
    this.forget(old.token);
  }

  /** Replacing closes the target as ⌘W does, so refuse what ⌘W could not close silently:
   * a tool pane's board, or the last view of a document with unsaved changes. */
  replaceable(target:string, incoming:Incoming = {}) {
    const view = this.bindings.get(target);
    if (!view) return false;
    const dragged = incoming.pane ? this.bindings.get(incoming.pane) : undefined;
    const tool = incoming.tool ?? (dragged?.tool ? dragged : undefined);
    if (tool && !view.tool && !view.snapshot && view.token === tool.token &&
        (target === tool.source || this.ids(view.token).length === 1)) return false;
    const subwindow = this.subwindowForSource(target);
    const views = [...this.bindings].filter(([id,item]) => id !== subwindow && item.token === view.token).length;
    return views > 1 || this.subwindowsForSource(target).length > 0 || !this.docs.get(view.token)?.state.dirty;
  }

  commit(id:string,token:string,board:Board,textEdit?:string) {
    token = this.currentToken(id, token);
    const doc = this.docs.get(token);
    const view = this.bindings.get(id);
    if (!doc || view?.token !== token || view.tool || view.snapshot) return;
    this.updateScope(doc, [], board, id, textEdit);
  }

  subwindowActivity(id: string, token: string, port: Port, active: boolean) {
    if (this.subwindowPorts.get(id)?.port === port) this.activity(id, token, active);
  }

  commitSubwindow(id: string, token: string, requestedPath: readonly string[] | string, port: Port, subboard: Board, textEdit?: string) {
    token = this.currentToken(id, token);
    const ownerPath = typeof requestedPath === 'string' ? [requestedPath] : requestedPath;
    const doc = this.docs.get(token);
    const view = this.bindings.get(id);
    const mounted = this.subwindowPorts.get(id);
    const path = view?.ownerPath ?? (view?.owner ? [view.owner] : []);
    if (!doc || view?.tool !== 'subwindow' || view.token !== token || !samePath(path, ownerPath) ||
        mounted?.port !== port) return false;
    this.updateScope(doc, ownerPath, subboard, id, textEdit);
    return true;
  }

  private updateScope(doc: DocumentRecord, path: readonly string[], value: Board, origin?: string, textEdit?: string) {
    const previous = doc.local.board;
    const { token } = doc.local;
    const keepOwners = new Set<string>();
    const keepChild = (scope: readonly string[] | undefined) => {
      if (scope && scope.length > path.length && path.every((part, index) => scope[index] === part)) {
        keepOwners.add(scope[path.length]);
      }
    };
    for (const binding of this.bindings.values()) {
      if (binding.token === token) keepChild(binding.snapshot?.ownerPath ?? boardViewPath(binding) ?? binding.targetPath);
    }
    for (const chat of doc.chats.values()) keepChild(chat.path);
    const board = setBoardAtPath(previous, path, value, keepOwners);
    if (board === previous) return;
    if (!this.publish(doc, board, textEdit, origin)) return;
    for (const id of [...this.ids(token), ...this.subwindowIds(token)]) {
      const scope = boardViewPath(this.bindings.get(id))!;
      const next = boardAtPath(board, scope);
      const mounted = this.subwindowPorts.get(id);
      if (mounted) mounted.board = next;
      if (id === origin || sameBoard(boardAtPath(previous, scope), next)) continue;
      const editor = this.editor(id);
      if (scope.length < path.length && scope.every((part, index) => path[index] === part)) {
        const owner = path[scope.length];
        editor?.syncSubboard(owner, ownerBox(next, owner)?.subboard, next);
      } else {
        editor?.load(next, false);
      }
    }
    this.render();
  }

  finishTextEdit(id: string, token: string, session: string) {
    token = this.currentToken(id, token);
    const doc = this.docs.get(token);
    if (!doc || this.bindings.get(id)?.token !== token) return;
    if (doc.textEdit === session) delete doc.textEdit;
    const { board: _board, ...update } = doc.local;
    window.boards.update({ ...update, textEdit: { id: session, phase: 'finish' } });
  }

  private currentToken(id: string, token: string) {
    const replacement = this.replacements.get(id);
    return replacement?.previous === token && this.bindings.get(id)?.token === replacement.current ? replacement.current : token;
  }

  private finishReplacement(id: string) {
    if (!this.replacements.delete(id)) return;
    const doc = this.forPane(id);
    if (doc) { doc.editing.delete(id); this.publishActivity(doc); }
  }

  private publish(doc: DocumentRecord, board: Board, textEdit?: string, origin?: string) {
    const previous = doc.local;
    doc.textEdit = textEdit;
    doc.local = {...doc.local, board, generation: doc.local.generation + 1};
    const update = textEdit ? { ...doc.local, textEdit: { id: textEdit, phase: 'update' as const } } : doc.local;
    const accepted = window.boards.update({ ...update, paneId: origin });
    if (accepted && accepted.token !== doc.local.token && accepted.replacedPane) {
      const id = accepted.replacedPane;
      const binding = this.bindings.get(id);
      if (binding?.token === doc.local.token) {
        const { token, revision, generation, activityVersion, board } = accepted;
        const active = doc.editing.has(id);
        doc.local = previous;
        this.replacements.set(id, { previous: binding.token, current: token });
        this.bindings.set(id, { ...binding, token });
        doc.editing.delete(id);
        this.publishActivity(doc);
        if (accepted.replacedState) this.receive(accepted.replacedState);
        this.docs.set(token, { state: accepted, local: { token, revision, generation, activityVersion, board, active },
          editing: new Set(active ? [id] : []), chats: new Map(), textEdit });
        this.forget(doc.local.token);
        this.render();
      }
      return false;
    }
    if (accepted?.token === doc.local.token) {
      doc.local.generation = accepted.generation;
      doc.local.activityVersion = accepted.activityVersion;
    }
    return true;
  }

  activity(id:string,token:string,active:boolean) {
    token = this.currentToken(id, token);
    const doc = this.docs.get(token);
    if (!doc || this.bindings.get(id)?.token !== token) return;
    if (active) doc.editing.add(id);
    else doc.editing.delete(id);
    this.publishActivity(doc);
    if (!active && this.bindings.get(id)?.tool === 'subwindow') {
      this.syncSubwindow(token);
      this.render();
    }
  }
  private publishActivity(doc: DocumentRecord) {
    if (doc.local.active === !!doc.editing.size) return;
    doc.local.active = !!doc.editing.size;
    if (!doc.local.active) this.receiveSharedBoard(doc, doc.state);
    doc.local.activityVersion++;
    const {board: _board,...update} = doc.local;
    const accepted = window.boards.update(update);
    if (accepted?.token === doc.local.token) doc.local.activityVersion = accepted.activityVersion;
  }

  handleRequest(request:EditorRequest) {
    const {id,token,action} = request;
    const doc = this.docs.get(token);
    const ids = [...this.ids(token), ...this.subwindowIds(token)];
    let allowed = false;
    try {
      if (!doc || Date.now() >= request.expiresAt) return;
      if (action === 'finish') {
        allowed = ids.every(key => this.editor(key)?.finish() ?? !this.bindingBoard(key));
      } else if (action === 'allow-use-disk') {
        allowed = ids.every(key => !this.editor(key)?.isPointerActive());
      } else if (request.action === 'apply-history' || request.action === 'apply-codex') {
        if (doc.local.revision !== request.revision || doc.local.generation !== request.generation || doc.local.active) return;
        const path = request.path;
        const root = setBoardAtPath(doc.local.board, path, request.board);
        const scoped = boardAtPath(root, path);
        const matching = ids.filter(key => samePath(boardViewPath(this.bindings.get(key))!, path));
        const preferred = this.chatSource(token, path);
        const editor = this.editor(preferred && matching.includes(preferred) ? preferred : matching[0]);
        if (request.action === 'apply-codex') {
          for (const key of ids) {
            const scope = boardViewPath(this.bindings.get(key))!;
            if (this.editor(key)?.canApplyCodexEdit?.(boardAtPath(root, scope)) === false) return;
          }
        }
        if (editor) {
          allowed = request.action === 'apply-history' ? editor.applyHistoryEdit(scoped) : editor.applyCodexEdit(scoped);
        } else {
          validateBoard(scoped);
          this.updateScope(doc, path, scoped);
          allowed = true;
        }
      }
    } catch { allowed = false; }
    finally { window.boards.editorResult({id,token,allowed}); }
  }
}
