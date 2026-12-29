import { type Board } from '../shared/board';
import { migrateLegacyBoard } from '../shared/board-topology';
import type { ActionRequest, LayoutPoseRequest, LayoutSealRequest, ScopePath } from '../shared/ipc';
import type { HistoryStep } from '../shared/board-history';
import { boardAtPath, sameStructure, setBoardAtPath, stripSubboards, subboardPaths } from '../shared/subboard';
import type { UntitledHistoryIdentity } from '../shared/workspace-session';
import { BoardHistory, type Traversal } from './board-history';

type Change =
  | { type: 'record'; board: Board; external: boolean }
  | { type: 'move'; step: Traversal }
  | { type: 'move-path'; destination: string }
  | { type: 'bind'; destination: string };

/** Keep acknowledged editor transactions in order during a recoverable storage failure. */
export class HistorySession {
  private store?: BoardHistory;
  private pending: Change[] = [];
  private plan?: Traversal;
  private failure: string | null = null;
  private board: Board;
  private readonly initial: Board;
  private readonly initialPath: string | null;
  private readonly scopes = new Map<string, { path: string[]; history: HistorySession }>();

  constructor(private readonly directory: string, private path: string | null, initial: Board,
    private readonly recovered?: UntitledHistoryIdentity, private readonly boardPath: readonly string[] = [], private readonly legacyRecovery?: UntitledHistoryIdentity,
    private readonly preserveRecovery = false, private readonly parent?: HistorySession) {
    this.board = initial;
    this.initialPath = path;
    this.initial = stripSubboards(initial);
    for (const { path } of recovered?.scopes ?? legacyRecovery?.scopes ?? []) this.scope(path);
  }

  private get children() { return [...this.scopes.values()].map(({ history }) => history); }
  get error(): string | null { return this.failure ?? this.children.find(child => child.error)?.error ?? null; }

  scope(path: readonly string[], board = this.board): HistorySession {
    if (!path.length) return this;
    const key = path.join('/');
    let scope = this.scopes.get(key);
    if (!scope) {
      const recovered = this.recovered?.scopes?.find(entry => entry.path.join('/') === key);
      const legacy = this.legacyRecovery?.scopes?.find(entry => entry.path.join('/') === key);
      scope = { path: [...path], history: new HistorySession(this.directory,
        this.path, stripSubboards(boardAtPath(board, path)), recovered, path, legacy, this.preserveRecovery, this) };
      this.scopes.set(key, scope);
    }
    return scope.history;
  }

  private openStore(): BoardHistory {
    if (!this.store) {
      const parent = this.parent?.openStore();
      this.store = new BoardHistory(this.directory, this.initialPath, this.initial, undefined, this.recovered,
        this.boardPath, this.legacyRecovery, this.preserveRecovery, parent);
      parent?.onRollback(() => { this.store = undefined; });
    }
    return this.store;
  }

  flush() {
    try {
      const history = this.openStore();
      while (this.pending.length) {
        const op = this.pending[0];
        if (op.type === 'record') history.record(op.board, op.external);
        else if (op.type === 'move') history.move(op.step);
        else if (op.type === 'move-path') history.movePath(op.destination);
        else history.bind(op.destination);
        this.pending.shift();
      }
      this.failure = null;
    } catch (error) {
      this.failure = 'Couldn’t write board history. ' + (error instanceof Error ? error.message : String(error));
      throw new Error(this.failure);
    }
    for (const child of this.children) child.flush();
    return this.store!;
  }

  private queue(operation: Change) {
    this.pending.push(operation);
    try { this.flush(); } catch { /* Surface the error and retain every transaction for Retry. */ }
  }

  record(board: Board, external: boolean) {
    const previous = this.board;
    if (board.schemaVersion !== previous.schemaVersion) throw new Error('This revision uses a different whiteboard format.');
    this.board = board;
    const paths = new Map([...subboardPaths(previous), ...subboardPaths(board)].map(path => [path.join('/'), path]));
    for (const path of paths.values()) {
      const next = stripSubboards(boardAtPath(board, path));
      if (!sameStructure(stripSubboards(boardAtPath(previous, path)), next)) {
        this.scope(path, previous).record(next, external);
      }
    }
    const step = this.plan;
    this.plan = undefined;
    if (!external && step && sameStructure(step.board, stripSubboards(board))) this.queue({ type: 'move', step });
    else this.queue({ type: 'record', board: stripSubboards(board), external });
  }

  private installBoard(board: Board, store: BoardHistory) {
    const previous = this.board;
    this.board = board;
    store.onRollback(() => { this.board = previous; });
  }

  recordAction(request: ActionRequest, materializedDocument: Board) {
    const result = this.recordDocument(materializedDocument, false, request.path, !!request.restore);
    const root = this.openStore();
    const scope = this.scope(request.path).openStore();
    if (request.restore) root.sealScope(request.token);
    else {
      for (const path of result.paths) root.sealScope(request.token, path,
        sameStructure(path, request.path) ? request.layout : undefined);
      if (!result.paths.some(path => sameStructure(path, request.path))) root.sealScope(request.token, request.path, request.layout);
    }
    const binding = request.layout
      ? scope.releaseBinding(request.token, request.path, request.layout, result.scopedChanged) : undefined;
    return { changed: result.changed, track: scope.currentTrack, frame: scope.currentFrame, binding };
  }

  recordDocument(board: Board, external: boolean, editedPath: ScopePath = [], restore = false) {
    const root = this.openStore();
    const previous = this.board;
    const paths = new Map([[], editedPath, ...subboardPaths(previous), ...subboardPaths(board)].map(path => [path.join('/'), path]));
    const changedPaths: ScopePath[] = [];
    let scopedChanged = false;
    for (const path of paths.values()) {
      const before = stripSubboards(boardAtPath(previous, path));
      const next = stripSubboards(boardAtPath(board, path));
      const edited = sameStructure(path, editedPath);
      const traversing = edited && restore ? this.scope(path, previous).plan : undefined;
      if (!traversing && sameStructure(before, next)) continue;
      const history = this.scope(path, previous);
      const store = history.openStore();
      const step = traversing;
      if (step && !sameStructure(step.board, next)) throw new Error('The prepared traversal does not match the accepted board.');
      let changed: boolean;
      if (step) {
        store.move(step);
        changed = true;
      } else changed = store.record(next, external);
      if (step) {
        history.plan = undefined;
        store.onRollback(() => { history.plan = step; });
      }
      if (path.length) history.installBoard(next, store);
      if (changed && !sameStructure(before, next)) changedPaths.push(path);
      if (edited) scopedChanged = changed;
    }
    this.installBoard(board, root);
    return { changed: changedPaths.length > 0 || !sameStructure(previous, board), scopedChanged, paths: changedPaths };
  }

  amendLayout(request: LayoutPoseRequest) {
    const scope = this.scope(request.binding.path);
    const store = scope.openStore();
    const { board, changed } = store.amendBinding(request.token, request.binding, request.sequence, request.positions);
    if (request.binding.path.length) scope.installBoard(board, store);
    const materialized = setBoardAtPath(this.board, request.binding.path, board);
    this.installBoard(materialized, store);
    return { board: materialized, changed };
  }

  sealLayout(request: LayoutSealRequest) {
    this.scope(request.path).openStore().sealBinding(request.token, request.path, request.layout, request.sequence, request.binding);
  }

  preserveManagedRecovery() {
    this.openStore().preserveManagedRecovery();
    for (const { history } of this.scopes.values()) history.preserveManagedRecovery();
  }

  layoutCompletions() {
    const scopes = [...this.scopes.values()].map(({ path, history }) => history.openStore().completion(path));
    return [this.openStore().completion([]), ...scopes];
  }

  get bindingPath() { return this.path; }

  get frame() { return this.store?.currentFrame; }

  get canUndo() {
    if (this.error) return false;
    try { return this.store?.canUndo ?? false; }
    catch { return false; }
  }

  prepare(direction: HistoryStep, includeLayoutFrames = false) {
    this.plan = this.flush().plan(direction, includeLayoutFrames) ?? undefined;
    return this.plan?.board;
  }

  editableVersion(id: number) {
    const preview = this.flush().preview(id);
    return this.board.schemaVersion === 2 && preview.schemaVersion === 1
      ? migrateLegacyBoard(preview) : { board: preview, removedEdges: [] };
  }

  checkpointIfDue(): boolean {
    const due = this.flush().checkpointIfDue();
    return this.children.reduce((changed, child) => child.checkpointIfDue() || changed, due);
  }

  cancelPlan() {
    this.plan = undefined;
    for (const child of this.children) child.cancelPlan();
  }

  recoverBoard() {
    let board = setBoardAtPath(this.board, [], this.flush().currentBoard);
    const scopes = [...this.scopes.values()].sort((a, b) => a.path.length - b.path.length);
    for (const { path, history } of scopes) {
      board = setBoardAtPath(board, path, history.flush().currentBoard);
    }
    this.board = board;
    return board;
  }

  prepareRecovery(board: Board): UntitledHistoryIdentity {
    const identity = this.flush().prepareRecovery(stripSubboards(board));
    const scopes = [...this.scopes.values()].map(({ path, history }) => ({
      path, ...history.flush().prepareRecovery(stripSubboards(boardAtPath(board, path))),
    }));
    return { ...identity, ...(scopes.length && { scopes }) };
  }

  retainForWorkspace(identity: UntitledHistoryIdentity) {
    this.store?.retainForWorkspace(identity.document);
    for (const scope of identity.scopes ?? []) this.scope(scope.path).retainForWorkspace(scope);
  }

  prepareManagedTransfer(destination: string) {
    const root = this.openStore();
    const storedPaths = this.path ? root.scopedPaths(this.path) : [];
    for (const path of [...subboardPaths(this.board), ...storedPaths, ...root.scopedPaths(destination)]) this.scope(path);
    return this.layoutCompletions();
  }

  bindManaged(destination: string) {
    this.prepareManagedTransfer(destination);
    for (const scope of [...this.children, this]) {
      const history = scope.openStore();
      const oldPath = scope.path;
      history.bind(destination);
      scope.path = destination;
      history.onRollback(() => { scope.path = oldPath; });
    }
  }

  private relocate(type: 'bind' | 'move-path', destination: string) {
    if (!this.boardPath.length) {
      const mergingDestination = type === 'bind' && this.board.schemaVersion === 2;
      const store = this.store ?? (mergingDestination ? this.flush() : undefined);
      const storedPaths = this.path ? store?.scopedPaths(this.path) ?? [] : [];
      const destinationPaths = mergingDestination ? store?.scopedPaths(destination) ?? [] : [];
      for (const path of [...subboardPaths(this.board), ...storedPaths, ...destinationPaths]) this.scope(path);
    }
    this.path = destination;
    for (const child of this.children) child.relocate(type, destination);
    this.queue({ type, destination });
  }
  bind(destination: string) { this.relocate('bind', destination); }
  movePath(destination: string) { this.relocate('move-path', destination); }

  close() {
    try { for (const child of this.children) child.close(); }
    finally { this.store?.close(); }
  }
}
