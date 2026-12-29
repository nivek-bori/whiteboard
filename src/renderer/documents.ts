import type { RefObject } from 'react';
import { hasOwn, validateBoard, type Board, type ActiveBoard } from '../shared/board';
import { chatScopeKey, type CodexDraft } from '../shared/codex-chat';
import type { ChatContextInsertion } from '../shared/chat-context';
import type { EditorRequest, EditorUpdate, EditorTransactionRequest, DocumentState, LayoutBinding, PositionMap, TransactionRejection, WindowState } from '../shared/ipc';
import { closeLeaf, firstPane, leafIds, nextFocus, type Layout } from '../shared/pane-layout';
import { boardAtPath, ownerBox, sameBoard, sameStructure, setBoardAtPath } from '../shared/subboard';
import { normalizeWorkspaceTools, type PaneViewState, type WorkspaceChatState, type WorkspaceLayout, type WorkspaceStart } from '../shared/workspace-session';
import type { CanvasHandle } from './components/Canvas';
import { LayoutRuntime, type LayoutBarrierReason, type LayoutPersistencePort } from './editor/layout-runtime';
import { DocumentMutations, releaseGeometry, replaceScope, scopePose, scopeReducer, type ScopeIntent } from './editor/document-mutations';
import type { LayoutSize } from '../shared/layout-physics';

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
  managed?: ManagedDocument;
}

type ManagedScope = {
  runtime: LayoutRuntime;
  epoch: string;
  installed: ActiveBoard;
  release?: { binding: LayoutBinding; positions: PositionMap };
  intent?: ScopeIntent;
};

type ManagedDocument = {
  lane: DocumentMutations;
  scopes: Map<string, ManagedScope>;
  views: Map<string, () => Promise<unknown>>;
  work: (() => Promise<void>)[];
  running?: Promise<void>;
  external?: DocumentState;
  resolution?: { revision: number; request: EditorTransactionRequest };
  error?: string;
};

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
  private contextInsertionKey = 0;
  constructor(readonly render: () => void, private readonly managedLayout = false) {}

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
    const doc = this.forPane(id);
    if (!doc) return;
    this.ports.set(id, port);
    port.current?.load(doc.local.board, true);
    this.restorePaneView(id, port.current);
    this.mountManaged(id, doc, [], port);
    return () => {
      if (this.ports.get(id) === port) this.clearPort(id);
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
    this.mountManaged(id, doc, path, port);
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
      const board = boardAtPath(doc.local.board, path);
      const mounted = this.subwindowPorts.get(id);
      if (mounted && mounted.board !== board && (reloaded || !sameBoard(mounted.board, board))) {
        mounted.board = board;
        if (!doc.managed || reloaded) mounted.port.current?.load(board, false);
        else mounted.port.current?.syncCommitted(board);
      }
    }
  }
  private mountManaged(id: string, doc: DocumentRecord, path: readonly string[], port: Port) {
    const managed = doc.managed;
    const board = managed && boardAtPath(managed.lane.board, path);
    if (!managed || board?.schemaVersion !== 2) return;
    const key = JSON.stringify(path);
    let scope = managed.scopes.get(key);
    if (!scope) {
      const runtime = new LayoutRuntime({ token: doc.local.token, path }, {
        now: () => performance.now(),
        requestFrame: callback => {
          const frame = requestAnimationFrame(callback);
          return () => cancelAnimationFrame(frame);
        },
      });
      scope = { runtime, epoch: '', installed: board };
      managed.scopes.set(key, scope);
      this.installManagedScope(doc, scope, board);
    }
    port.current?.attachLayout(scope.runtime);
    const unsubscribe = scope.runtime.subscribe({
      id, publish: frame => port.current?.publishPose(frame),
      endCapture: () => port.current?.endLayoutCapture(),
    });
    managed.views.set(id, unsubscribe);
  }

  private installManagedScope(doc: DocumentRecord, scope: ManagedScope, board: ActiveBoard, sizes: ReadonlyMap<string, LayoutSize> = new Map()) {
    scope.epoch = crypto.randomUUID();
    scope.installed = board;
    scope.release = undefined;
    scope.intent = undefined;
    scope.runtime.install(board, sizes, scope.epoch, this.layoutPort(doc, scope));
  }

  private transactionBase(doc: DocumentRecord, requestId: string = crypto.randomUUID()) {
    const { token, activityVersion, active } = doc.local;
    return { token, activityVersion, active, requestId, expected: doc.managed!.lane.head };
  }

  private layoutPort(doc: DocumentRecord, scope: ManagedScope): LayoutPersistencePort {
    const { lane } = doc.managed!;
    const { path } = scope.runtime.scope;
    const epoch = scope.epoch;
    const wires = new Map<string, EditorTransactionRequest>();
    const releaseIntents = new Map<string, ScopeIntent>();
    const invalid = (requestId: string): TransactionRejection => ({
      requestId, status: 'rejected', code: 'identity', message: 'The layout scope changed', retry: 'never',
    });
    const request = (id: string, build: () => EditorTransactionRequest) => {
      const wire = wires.get(id) ?? build();
      wires.set(id, wire);
      return wire;
    };
    return {
      release: input => {
        const baseline = scope.installed;
        const authored = scope.intent;
        const queued = releaseIntents.get(input.transactionId);
        const intent: ScopeIntent = queued ?? {
          path,
          apply: current => releaseGeometry(baseline, input.board, authored ? authored.apply(current) : current, !authored),
          keepOwners: authored?.keepOwners,
        };
        if (!queued) {
          releaseIntents.set(input.transactionId, intent);
          if (!authored) lane.pending.unshift(intent);
        }
        this.syncManaged(doc);
        return lane.serialize(async () => {
          await this.resolveExternal(doc);
          if (scope.epoch !== epoch) return invalid(input.requestId);
          const wire = request(input.requestId, () => ({
            ...this.transactionBase(doc, input.requestId), kind: 'action', path,
            board: lane.scope(lane.board, intent), textEdit: input.textEdit,
            layout: { epoch, transactionId: input.transactionId },
          }));
          if (wire.kind !== 'action') return invalid(input.requestId);
          const ack = await lane.send(wire);
          if (ack.status === 'rejected') {
            this.noteRejection(doc, ack);
            return ack;
          }
          if (ack.kind !== 'action' || scope.epoch !== epoch) return invalid(input.requestId);
          const board = wire.board as ActiveBoard;
          lane.board = replaceScope(lane.board, path, board);
          scope.installed = board;
          if (ack.binding) scope.release = {
            binding: ack.binding,
            positions: Object.fromEntries(Object.entries(board.boxes).map(([id, { x, y }]) => [id, { x, y }])),
          };
          releaseIntents.delete(input.transactionId);
          this.dropIntent(lane, authored ?? intent);
          if (scope.intent === authored) scope.intent = undefined;
          this.syncManaged(doc);
          return ack;
        });
      },
      pose: input => lane.serialize(async () => {
        await this.resolveExternal(doc);
        if (scope.epoch !== epoch || !sameStructure(scope.release?.binding, input.binding)) return invalid(input.requestId);
        const wire = request(input.requestId, () => ({ ...this.transactionBase(doc, input.requestId), kind: 'layoutPose', ...input }));
        const ack = await lane.send(wire);
        if (ack.status === 'rejected') { this.noteRejection(doc, ack); return ack; }
        if (ack.kind !== 'layoutPose' || scope.epoch !== epoch || !scope.release) return invalid(input.requestId);
        const board = scopePose(boardAtPath(lane.board, path), scope.release.positions, input.positions) as ActiveBoard;
        lane.board = replaceScope(lane.board, path, board);
        scope.installed = board;
        this.syncManaged(doc, true);
        return ack;
      }),
      seal: input => lane.serialize(async () => {
        await this.resolveExternal(doc);
        if (scope.epoch !== epoch) return invalid(input.requestId);
        const wire = request(input.requestId, () => ({
          ...this.transactionBase(doc, input.requestId), kind: 'layoutSeal', path,
          layout: { epoch, transactionId: input.transactionId }, binding: input.binding, sequence: input.sequence,
        }));
        const ack = await lane.send(wire);
        if (ack.status === 'rejected') { this.noteRejection(doc, ack); return ack; }
        if (ack.kind !== 'layoutSeal' || scope.epoch !== epoch) return invalid(input.requestId);
        scope.release = undefined;
        wires.clear();
        this.syncManaged(doc, true);
        return ack;
      }),
      durable: target => window.boards.awaitDurability({ requestId: crypto.randomUUID(), target }),
    };
  }

  private queueManagedAction(doc: DocumentRecord, intent: ScopeIntent, session?: string,
    sizes?: ReadonlyMap<string, LayoutSize>, restore?: true) {
    const managed = doc.managed!;
    const { lane } = managed;
    lane.pending.push(intent);
    this.syncManaged(doc);
    let wire: EditorTransactionRequest | undefined;
    managed.work.push(async () => {
      await this.finishManagedScopes(doc, 'next-action');
      const scope = managed.scopes.get(JSON.stringify(intent.path));
      const before = boardAtPath(lane.board, intent.path);
      const board = lane.scope(lane.board, intent);
      const textEdit = session ? { id: session, phase: 'update' as const } : undefined;
      if (!wire && scope && !restore && board.schemaVersion === 2 && before.schemaVersion === 2) {
        const affectedIds = new Set(Object.keys(board.boxes).filter(id => {
          const old = before.boxes[id], box = board.boxes[id];
          return !old || old.x !== box.x || old.y !== box.y || old.width !== box.width ||
            old.text !== box.text || old.font !== box.font || !sameStructure(old.formats, box.formats);
        }));
        const pinnedIds = textEdit ? [...affectedIds] : undefined;
        let topology = false;
        for (const id of new Set([...Object.keys(before.arrows), ...Object.keys(board.arrows)])) {
          const left = before.arrows[id], right = board.arrows[id];
          if (left?.from === right?.from && left?.to === right?.to) continue;
          topology = true;
          if (left) { affectedIds.add(left.from); affectedIds.add(left.to); }
          if (right) { affectedIds.add(right.from); affectedIds.add(right.to); }
        }
        for (const id of new Set([...Object.keys(before.trees ?? {}), ...Object.keys(board.trees ?? {})])) {
          const left = before.trees?.[id], right = board.trees?.[id];
          if (left?.layout === right?.layout && sameStructure(left?.order, right?.order)) continue;
          topology = true;
          for (const member of [...(left?.members ?? []), ...(right?.members ?? [])]) affectedIds.add(member);
        }
        topology ||= Object.keys(before.boxes).some(id => !hasOwn(board.boxes, id)) ||
          Object.keys(board.boxes).some(id => !hasOwn(before.boxes, id));
        if (topology || affectedIds.size) {
          scope.intent = intent;
          const ids = [...affectedIds];
          if (scope.runtime.edit(board, { cause: topology ? 'topology' : 'geometry', affectedIds: ids, sizes, textEdit, pinnedIds })) return;
          scope.intent = undefined;
        }
      }
      await lane.serialize(async () => {
        await this.resolveExternal(doc);
        if (!lane.pending.includes(intent)) return;
        const action = wire ??= {
          ...this.transactionBase(doc), kind: 'action', path: intent.path, board: lane.scope(lane.board, intent), textEdit, restore,
        };
        if (action.kind !== 'action') throw new Error('Invalid board action');
        const ack = await lane.send(action);
        if (ack.status === 'rejected') {
          this.noteRejection(doc, ack);
          if (ack.retry === 'resolve-head') wire = undefined;
          throw new Error(ack.message);
        }
        lane.board = replaceScope(lane.board, intent.path, action.board);
        this.dropIntent(lane, intent);
        if (restore) this.restoreManaged(doc);
        else {
          if (scope && action.board.schemaVersion === 2) this.installManagedScope(doc, scope, action.board, sizes);
          this.syncManaged(doc);
        }
      });
    });
    void this.drainManaged(doc);
  }

  private queueTextFinish(doc: DocumentRecord, path: readonly string[], session: string) {
    const managed = doc.managed!;
    let wire: EditorTransactionRequest | undefined;
    managed.work.push(async () => {
      await this.finishManagedScopes(doc, 'text-finish');
      await managed.lane.serialize(async () => {
        await this.resolveExternal(doc);
        const ack = await managed.lane.send(wire ??= { ...this.transactionBase(doc), kind: 'textFinish', path, session });
        if (ack.status === 'rejected') {
          this.noteRejection(doc, ack);
          if (ack.retry === 'resolve-head') wire = undefined;
          throw new Error(ack.message);
        }
        this.syncManaged(doc, true);
      });
    });
    void this.drainManaged(doc);
  }

  private dropIntent(lane: DocumentMutations, intent: ScopeIntent) {
    const index = lane.pending.indexOf(intent);
    if (index !== -1) lane.pending.splice(index, 1);
  }

  private drainManaged(doc: DocumentRecord): Promise<void> {
    const managed = doc.managed!;
    if (managed.running) return managed.running;
    return managed.running = Promise.resolve().then(async () => {
      try {
        while (managed.work.length) {
          await managed.lane.serialize(() => this.resolveExternal(doc));
          const work = managed.work[0];
          if (!work) break;
          await work();
          if (managed.work[0] === work) managed.work.shift();
        }
        managed.error = undefined;
      } catch (error) { this.markMutationError(doc, error); }
      finally {
        managed.running = undefined;
        this.render();
      }
    });
  }

  private async finishManagedScopes(doc: DocumentRecord, reason: LayoutBarrierReason) {
    const results = await Promise.all([...doc.managed!.scopes.values()].map(scope => scope.runtime.finish(reason)));
    const blocked = results.find(result => result.status === 'blocked');
    if (blocked?.status === 'blocked') throw new Error(blocked.message);
  }

  private async finishManaged(doc: DocumentRecord, reason: LayoutBarrierReason) {
    const managed = doc.managed!;
    const { lane } = managed;
    await this.drainManaged(doc);
    if (managed.work.length) throw new Error(managed.error ?? 'A board action is still pending');
    const durable = reason === 'save' || reason === 'close' || reason === 'background';
    await this.finishManagedScopes(doc, durable ? 'next-action' : reason);
    await lane.serialize(() => this.resolveExternal(doc));
    if (lane.pending.length) throw new Error(managed.error ?? 'A board action is still pending');
    if (lane.save && durable) {
      const ack = await window.boards.awaitDurability({ requestId: crypto.randomUUID(), target: lane.save });
      if (ack.status !== 'durable') throw new Error(ack.message);
    }
  }

  private markMutationError(doc: DocumentRecord, error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    doc.managed!.error = message;
    doc.state = { ...doc.state, dirty: true, saveError: message };
    this.render();
  }

  private noteRejection(doc: DocumentRecord, ack: TransactionRejection) {
    const managed = doc.managed!;
    if (ack.code === 'reload-pending' && ack.state) {
      if (!managed.external || ack.state.revision >= managed.external.revision) managed.external = ack.state;
      this.reconcileManaged(doc);
    }
    this.markMutationError(doc, ack.message);
  }

  private reconcileManaged(doc: DocumentRecord) {
    const managed = doc.managed!;
    void managed.lane.serialize(() => this.resolveExternal(doc)).then(async () => {
      await managed.running;
      if (managed.work.length && !managed.external) await this.drainManaged(doc);
    }).catch(error => this.markMutationError(doc, error));
  }

  private receiveManaged(doc: DocumentRecord, next: WindowState) {
    const managed = doc.managed!;
    doc.state = { ...next, dirty: next.dirty || managed.lane.pending.length > 0 || !!managed.error,
      saveError: managed.error ?? next.saveError };
    if (next.revision > managed.lane.head.revision && next.loadKind === 'external') {
      managed.external = next;
      this.reconcileManaged(doc);
    } else if (next.revision > managed.lane.head.revision && next.loadKind === 'use-disk') {
      void managed.lane.serialize(async () => {
        if (next.revision <= managed.lane.head.revision) return;
        if (next.board.schemaVersion !== 2) return;
        managed.lane.head = { revision: next.revision, generation: next.generation };
        managed.lane.board = next.board;
        managed.lane.save = undefined;
        managed.lane.pending.length = 0;
        managed.work.length = 0;
        managed.external = undefined;
        managed.error = undefined;
        this.restoreManaged(doc);
      }).catch(error => this.markMutationError(doc, error));
    }
    this.render();
  }

  private async resolveExternal(doc: DocumentRecord) {
    const managed = doc.managed!;
    const external = managed.external;
    if (!external) return;
    const { lane } = managed;
    const acceptExternal = external.board.schemaVersion === 2 && !doc.local.active && !lane.pending.length &&
      !managed.work.length && ![...managed.scopes.values()].some(scope => scope.runtime.status !== 'idle') &&
      lane.head.generation <= external.generation && doc.local.activityVersion <= external.activityVersion;
    const request = managed.resolution?.revision === external.revision ? managed.resolution.request : {
      ...this.transactionBase(doc), kind: 'reloadResolution', acceptExternal,
      expected: { revision: external.revision, generation: external.generation },
    } as const;
    managed.resolution = { revision: external.revision, request };
    const ack = await lane.send(request);
    if (ack.status === 'rejected') {
      if (ack.retry !== 'same-request') managed.resolution = undefined;
      throw new Error(ack.message);
    }
    managed.resolution = undefined;
    if (managed.external === external) managed.external = undefined;
    if (request.kind === 'reloadResolution' && request.acceptExternal) {
      lane.board = external.board;
      this.restoreManaged(doc);
    } else {
      queueMicrotask(() => {
        for (const scope of managed.scopes.values()) scope.runtime.retryAfterHeadResolution();
      });
      this.syncManaged(doc, true);
    }
  }

  private syncManaged(doc: DocumentRecord, poseOnly = false) {
    const { lane } = doc.managed!;
    const root = lane.optimistic;
    const previous = doc.local.board;
    doc.local = { ...doc.local, ...lane.head, board: root };
    for (const id of [...this.ids(doc.local.token), ...this.subwindowIds(doc.local.token)]) {
      const path = boardViewPath(this.bindings.get(id))!;
      const board = boardAtPath(root, path);
      const mounted = this.subwindowPorts.get(id);
      if (mounted) mounted.board = board;
      if (!sameBoard(boardAtPath(previous, path), board)) this.editor(id)?.syncCommitted(board, poseOnly);
    }
    this.render();
  }

  private restoreManaged(doc: DocumentRecord) {
    const managed = doc.managed!;
    const root = managed.lane.optimistic;
    doc.local = { ...doc.local, ...managed.lane.head, board: root };
    delete doc.textEdit;
    for (const id of [...this.ids(doc.local.token), ...this.subwindowIds(doc.local.token)]) {
      const path = boardViewPath(this.bindings.get(id))!;
      const board = boardAtPath(root, path);
      const mounted = this.subwindowPorts.get(id);
      if (mounted) mounted.board = board;
      this.editor(id)?.load(board, false);
    }
    for (const scope of managed.scopes.values()) {
      const board = boardAtPath(managed.lane.board, scope.runtime.scope.path);
      if (board.schemaVersion === 2) this.installManagedScope(doc, scope, board);
    }
    this.render();
  }

  canMeasureLayout(id: string) {
    const managed = this.forPane(id)?.managed;
    return !!managed && managed.lane.pending.length === 0;
  }

  prepareLayout(id: string, reason: 'next-action' | 'text-start'): Promise<void> | undefined {
    const doc = this.forPane(id);
    const managed = doc?.managed;
    if (!managed) return;
    if (!managed.work.length && !managed.external && [...managed.scopes.values()].every(scope => scope.runtime.status === 'idle')) return;
    return this.finishManaged(doc, reason);
  }

  async stepHistory(token: string, path: readonly string[], direction: 'undo' | 'redo', holdId?: string) {
    const doc = this.docs.get(token);
    if (doc?.managed) await this.finishManaged(doc, 'history');
    return window.boardHistory.step(token, direction, [...path], holdId);
  }

  async finishInBackground() {
    for (const doc of this.docs.values()) {
      if (!doc.managed) continue;
      try {
        for (const id of doc.editing) if (this.editor(id)?.finish('cancel') === false) throw new Error('Finish composing text to save the board');
        await this.finishManaged(doc, 'background');
      } catch (error) { this.markMutationError(doc, error); }
    }
  }

  private clearPort(id: string) {
    const doc = this.forPane(id);
    const unsubscribe = doc?.managed?.views.get(id);
    if (unsubscribe) {
      doc!.managed!.views.delete(id);
      void unsubscribe().catch(error => this.markMutationError(doc!, error));
    }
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
    if ([...this.bindings.values()].some(view=>view.token === token)) return;
    for (const scope of this.docs.get(token)?.managed?.scopes.values() ?? []) scope.runtime.dispose();
    this.docs.delete(token);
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
        editing:new Set(),chats:new Map(), ...((this.managedLayout || state.managedLayout === true) && board.schemaVersion === 2 && {
          managed: { lane: new DocumentMutations({ revision, generation }, board), scopes: new Map(), views: new Map(), work: [] },
        })});
    } else this.receive(state);
    this.render();
  }

  receive(next:WindowState) {
    const doc = this.docs.get(next.token);
    if (!doc || next.sequence <= doc.state.sequence) return;
    if (doc.managed) {
      this.receiveManaged(doc, next);
      return;
    }
    const current = doc.local;
    if (next.revision > current.revision) {
      const downgrade = current.board.schemaVersion === 2 && next.board.schemaVersion !== 2;
      const keep = downgrade || (next.loadKind === 'external' && (current.active || current.generation > next.generation ||
        current.activityVersion > next.activityVersion));
      current.revision = next.revision;
      if (!keep) {
        current.generation = next.generation;
        current.board = next.board;
        delete doc.textEdit;
        for (const id of this.ids(next.token)) this.editor(id)?.load(next.board,false);
        this.syncSubwindow(next.token, true);
      }
      if (next.loadKind === 'external') window.boards.acknowledgeReload({ ...current, accepted: !keep });
    }
    doc.state = current.board.schemaVersion === 2 && next.board.schemaVersion !== 2
      ? { ...next, board: current.board } : next;
    this.render();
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
    const old = this.bindings.get(id);
    if (!old) return;
    this.activity(id, old.token, false);
    this.clearPort(id);
    this.bindings.delete(id);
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
    const doc = this.docs.get(view.token);
    const managedDirty = doc?.managed && (doc.managed.lane.pending.length > 0 ||
      [...doc.managed.scopes.values()].some(scope => scope.runtime.status !== 'idle'));
    return views > 1 || this.subwindowsForSource(target).length > 0 || !(doc?.state.dirty || managedDirty);
  }

  commit(id:string,token:string,board:Board,textEdit?:string, before?: Board, sizes?: ReadonlyMap<string, LayoutSize>, restore?: true) {
    const doc = this.docs.get(token);
    const view = this.bindings.get(id);
    if (!doc || view?.token !== token || view.tool || view.snapshot) return;
    this.updateScope(doc, [], board, id, textEdit, before, sizes, restore);
  }

  subwindowActivity(id: string, token: string, port: Port, active: boolean) {
    if (this.subwindowPorts.get(id)?.port === port) this.activity(id, token, active);
  }

  commitSubwindow(id: string, token: string, requestedPath: readonly string[] | string, port: Port, subboard: Board, textEdit?: string, before?: Board, sizes?: ReadonlyMap<string, LayoutSize>, restore?: true) {
    const ownerPath = typeof requestedPath === 'string' ? [requestedPath] : requestedPath;
    const doc = this.docs.get(token);
    const view = this.bindings.get(id);
    const mounted = this.subwindowPorts.get(id);
    const path = view?.ownerPath ?? (view?.owner ? [view.owner] : []);
    if (!doc || view?.tool !== 'subwindow' || view.token !== token || !samePath(path, ownerPath) ||
        mounted?.port !== port || subboard.schemaVersion !== doc.local.board.schemaVersion) return false;
    this.updateScope(doc, ownerPath, subboard, id, textEdit, before, sizes, restore);
    return true;
  }

  private updateScope(doc: DocumentRecord, path: readonly string[], value: Board, origin?: string, textEdit?: string, before?: Board, sizes?: ReadonlyMap<string, LayoutSize>, restore?: true) {
    const previous = doc.local.board;
    if (value.schemaVersion !== previous.schemaVersion) return;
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
    if (doc.managed) {
      this.queueManagedAction(doc, { path, apply: scopeReducer(before ?? boardAtPath(previous, path), value), keepOwners }, textEdit, sizes, restore);
      return;
    }
    const board = setBoardAtPath(previous, path, value, keepOwners);
    if (board === previous) return;
    this.publish(doc, board, textEdit);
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
    const doc = this.docs.get(token);
    if (!doc || this.bindings.get(id)?.token !== token) return;
    if (doc.textEdit === session) delete doc.textEdit;
    if (doc.managed) {
      const path = boardViewPath(this.bindings.get(id));
      if (path) this.queueTextFinish(doc, path, session);
      return;
    }
    const { board: _board, ...update } = doc.local;
    window.boards.update({ ...update, textEdit: { id: session, phase: 'finish' } });
  }

  private publish(doc: DocumentRecord, board: Board, textEdit?: string) {
    doc.textEdit = textEdit;
    doc.local = {...doc.local, board, generation: doc.local.generation + 1};
    const update = textEdit ? { ...doc.local, textEdit: { id: textEdit, phase: 'update' as const } } : doc.local;
    window.boards.update(update);
  }

  activity(id:string,token:string,active:boolean) {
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
    doc.local.activityVersion++;
    const {board: _board,...update} = doc.local;
    window.boards.update(update);
  }

  async handleRequest(request:EditorRequest) {
    const {id,token,action} = request;
    const doc = this.docs.get(token);
    const ids = [...this.ids(token), ...this.subwindowIds(token)];
    let allowed = false;
    try {
      if (!doc || Date.now() >= request.expiresAt) return;
      if (action === 'finish') {
        const reason = request.reason ?? 'next-action';
        const completeHeld = reason === 'save' || reason === 'save-copy';
        const finishGesture = doc.managed ? completeHeld ? 'save' : 'cancel' : undefined;
        allowed = ids.every(key => this.editor(key)?.finish(finishGesture) ?? !this.bindingBoard(key));
        if (allowed && doc.managed) {
          if (completeHeld) for (const key of ids) await this.editor(key)?.waitForLayoutGesture();
          await this.finishManaged(doc, reason === 'save-copy' ? 'next-action' : reason);
        }
      } else if (action === 'allow-use-disk') {
        allowed = ids.every(key => !this.editor(key)?.isPointerActive());
      } else if (request.action === 'apply-history' || request.action === 'apply-codex') {
        if (doc.local.revision !== request.revision || doc.local.generation !== request.generation || doc.local.active) return;
        if (request.board.schemaVersion !== doc.local.board.schemaVersion) return;
        validateBoard(request.board);
        const path = request.path;
        const root = doc.managed && request.action === 'apply-codex'
          ? replaceScope(doc.local.board, path, request.board)
          : setBoardAtPath(doc.local.board, path, request.board);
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
          this.updateScope(doc, path, scoped, undefined, undefined, undefined, undefined,
            request.action === 'apply-history' ? true : undefined);
          allowed = true;
        }
        if (allowed && doc.managed) await this.finishManaged(doc, request.action === 'apply-history' ? 'history' : 'next-action');
      }
    } catch (error) {
      if (doc?.managed) this.markMutationError(doc, error);
      allowed = false;
    } finally {
      window.boards.editorResult({ id, token, allowed: allowed && this.docs.get(token) === doc && Date.now() < request.expiresAt });
    }
  }
}
