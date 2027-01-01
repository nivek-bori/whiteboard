import { type Board } from '../shared/board';
import type { HistoryStep } from '../shared/board-history';
import { boardAtPath, sameStructure, setBoardAtPath, stripSubboards, subboardPaths } from '../shared/subboard';
import type { UntitledHistoryIdentity } from '../shared/workspace-session';
import { BoardHistory, DivergedHistory, type Traversal } from './board-history';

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
  private diverged = false;
  private board: Board;
  private readonly initial: Board;
  private readonly initialPath: string | null;
  private readonly scopes = new Map<string, { path: string[]; history: HistorySession }>();

  constructor(private readonly directory: string, private path: string | null, initial: Board,
    private readonly recovered?: UntitledHistoryIdentity, private readonly boardPath: readonly string[] = []) {
    this.board = initial;
    this.initialPath = path;
    this.initial = stripSubboards(initial);
    for (const { path } of recovered?.scopes ?? []) this.scope(path);
  }

  private get children() { return [...this.scopes.values()].map(({ history }) => history); }
  get error(): string | null { return this.failure ?? this.children.find(child => child.error)?.error ?? null; }

  scope(path: readonly string[], board = this.board): HistorySession {
    if (!path.length) return this;
    const key = path.join('/');
    let scope = this.scopes.get(key);
    if (!scope) {
      const recovered = this.recovered?.scopes?.find(entry => entry.path.join('/') === key);
      scope = { path: [...path], history: new HistorySession(this.directory,
        this.path, stripSubboards(boardAtPath(board, path)), recovered, path) };
      this.scopes.set(key, scope);
    }
    return scope.history;
  }

  flush(forCopy = false) {
    try {
      if (!this.store) {
        const first = this.pending[0];
        const incoming = first?.type === 'record' && first.external ? first.board : undefined;
        this.store = new BoardHistory(this.directory, this.initialPath, this.initial, undefined, this.recovered, this.boardPath, incoming);
      }
      while (this.pending.length) {
        const op = this.pending[0];
        try {
          if (op.type === 'record') this.store.record(op.board, op.external);
          else if (op.type === 'move') this.store.move(op.step);
          else if (op.type === 'move-path') this.store.movePath(op.destination);
          else this.store.bind(op.destination);
        } catch (error) {
          if (!(error instanceof DivergedHistory)) throw error;
          if (op.type === 'move') {
            this.pending[0] = { type: 'record', board: op.step.board, external: false };
            continue;
          }
          const boundary = this.pending.find(change => change.type !== 'record');
          if (boundary?.type === 'bind') {
            const original: BoardHistory = this.store;
            this.store = new BoardHistory(this.directory, null, original.currentBoard, undefined, undefined, this.boardPath);
            original.close();
            continue;
          }
          const next = this.pending[1];
          if (op.type !== 'record' || !op.external || next?.type !== 'record' || !next.external) throw error;
        }
        this.pending.shift();
      }
      this.failure = null;
      this.diverged = false;
    } catch (error) {
      this.diverged = error instanceof DivergedHistory && this.pending.every(change => change.type === 'record');
      if (forCopy && this.diverged && this.store) return this.store;
      this.failure = 'Couldn’t write board history. ' + (error instanceof Error ? error.message : String(error));
      throw new Error(this.failure);
    }
    for (const child of this.children) child.flush(forCopy);
    return this.store;
  }

  private queue(operation: Change) {
    this.pending.push(operation);
    try { this.flush(); } catch { /* Surface the error and retain every transaction for Retry. */ }
  }

  record(board: Board, source: boolean | 'use-disk') {
    const useDisk = source === 'use-disk';
    if (useDisk && this.diverged) this.pending = [];
    const previous = this.board;
    this.board = board;
    const paths = new Map([...subboardPaths(previous), ...subboardPaths(board)].map(path => [path.join('/'), path]));
    if (useDisk) {
      for (const [key, scope] of this.scopes) if (scope.history.diverged) paths.set(key, scope.path);
    }
    for (const [key, path] of paths) {
      const next = stripSubboards(boardAtPath(board, path));
      if ((useDisk && this.scopes.get(key)?.history.diverged) || !sameStructure(stripSubboards(boardAtPath(previous, path)), next)) {
        this.scope(path, previous).record(next, source);
      }
    }
    const step = this.plan;
    this.plan = undefined;
    if (!source && step && sameStructure(step.board, stripSubboards(board))) this.queue({ type: 'move', step });
    else this.queue({ type: 'record', board: stripSubboards(board), external: !!source });
  }

  get frame() { return this.store?.currentFrame; }

  get canUndo() {
    if (this.error) return false;
    try { return this.store?.canUndo ?? false; }
    catch { return false; }
  }

  prepare(direction: HistoryStep) {
    this.plan = this.flush().plan(direction) ?? undefined;
    return this.plan?.board;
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

  private relocate(type: 'bind' | 'move-path', destination: string) {
    if (!this.boardPath.length) {
      const storedPaths = this.path ? this.store?.scopedPaths(this.path) ?? [] : [];
      for (const path of [...subboardPaths(this.board), ...storedPaths]) this.scope(path);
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
