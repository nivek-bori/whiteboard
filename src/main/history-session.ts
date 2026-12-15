import { isDeepStrictEqual } from 'node:util';
import type { Board } from '../shared/board';
import type { HistoryStep } from '../shared/board-history';
import { BoardHistory, type Traversal } from './board-history';

type Change =
  | { type: 'record'; board: Board; external: boolean }
  | { type: 'move'; step: Traversal }
  | { type: 'bind'; destination: string };

/** Keep acknowledged editor transactions in order during a recoverable storage failure. */
export class HistorySession {
  private store?: BoardHistory;
  private pending: Change[] = [];
  private plan?: Traversal;
  error: string | null = null;

  constructor(private readonly directory: string, private readonly path: string | null, private readonly initial: Board) {}

  flush() {
    try {
      this.store ??= new BoardHistory(this.directory, this.path, this.initial);
      while (this.pending.length) {
        const op = this.pending[0];
        if (op.type === 'record') this.store.record(op.board, op.external);
        else if (op.type === 'move') this.store.move(op.step);
        else this.store.bind(op.destination);
        this.pending.shift();
      }
      this.error = null;
      return this.store;
    } catch (error) {
      this.error = 'Couldn’t write board history. ' + (error instanceof Error ? error.message : String(error));
      throw new Error(this.error);
    }
  }

  private queue(operation: Change) {
    this.pending.push(operation);
    try { this.flush(); } catch { /* Surface the error and retain every transaction for Retry. */ }
  }

  record(board: Board, external: boolean) {
    const step = this.plan;
    this.plan = undefined;
    if (!external && step && isDeepStrictEqual(JSON.parse(JSON.stringify(step.board)), JSON.parse(JSON.stringify(board)))) {
      this.queue({ type: 'move', step });
    } else this.queue({ type: 'record', board, external });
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

  cancelPlan() { this.plan = undefined; }
  bind(destination: string) { this.queue({ type: 'bind', destination }); }
  close() { this.store?.close(); }
}
