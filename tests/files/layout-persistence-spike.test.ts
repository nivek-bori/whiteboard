import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { deflateRawSync } from 'node:zlib';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { BoardHistory } from '../../src/main/board-history';
import { readBoardFile, writeBoardFile } from '../../src/main/board-file';
import { BOARD_COORDINATE_LIMIT, serializeBoard, type Board, type Box } from '../../src/shared/board';
import { sameStructure } from '../../src/shared/subboard';

type Position = Pick<Box, 'x' | 'y'>;
type Fence = { token: string; scope: string[]; epoch: number; transaction: string };
type Request = Fence & { frame: number; generation: number; sequence: number; positions: Record<string, Position> };
type Binding = Fence & { frame: number; open: boolean; generation: number; releaseGeneration: number; last?: Request };
type HistoryInternals = {
  db: DatabaseSync;
  track: { id: string };
  immutableBoard: Board;
  atomic<T>(operation: () => T): T;
  setCursorBoards(frame: number): void;
};

class PrototypePoseAdapter {
  private readonly storage: HistoryInternals;
  private generation = 0;
  private epoch = 0;

  constructor(readonly history: BoardHistory) {
    this.storage = history as unknown as HistoryInternals;
    this.storage.db.exec('CREATE TABLE IF NOT EXISTS prototype_layout(track TEXT PRIMARY KEY, binding TEXT NOT NULL)');
  }

  get db() { return this.storage.db; }

  binding(): Binding | undefined {
    const row = this.db.prepare('SELECT binding FROM prototype_layout WHERE track=?').get(this.storage.track.id);
    return row ? JSON.parse(String(row.binding)) as Binding : undefined;
  }

  private bind(binding: Binding) {
    this.db.prepare('INSERT OR REPLACE INTO prototype_layout(track,binding) VALUES(?,?)').run(this.storage.track.id, JSON.stringify(binding));
  }

  release(fence: Fence, board: Board) {
    if (fence.token !== 'board' || fence.scope.length !== 0 || fence.epoch !== this.epoch) throw new Error('stale release');
    const previous = this.binding();
    if (previous?.transaction === fence.transaction) {
      if (previous.frame !== this.history.currentFrame || !sameStructure(board, this.storage.immutableBoard)) {
        throw new Error('stale release');
      }
      return { frame: previous.frame, generation: previous.releaseGeneration };
    }
    if (previous?.open) throw new Error('finish first');
    const before = this.history.currentFrame;
    this.history.record(board);
    if (this.history.currentFrame === before) return undefined;
    this.generation++;
    const binding = { ...fence, frame: this.history.currentFrame, generation: this.generation, releaseGeneration: this.generation, open: true };
    this.bind(binding);
    return { frame: binding.frame, generation: binding.releaseGeneration };
  }

  amend(request: Request) {
    const { frame, token, scope, epoch, transaction, sequence, positions } = request;
    const binding = this.binding();
    if (!binding?.open || frame !== binding.frame || frame !== this.history.currentFrame ||
        token !== binding.token || !sameStructure(scope, binding.scope) ||
        epoch !== this.epoch || epoch !== binding.epoch || transaction !== binding.transaction) throw new Error('stale pose');
    if (binding.last && sameStructure(binding.last, request)) return binding.generation;
    if (request.generation !== this.generation || request.generation !== binding.generation ||
        !Number.isSafeInteger(sequence) || sequence <= (binding.last?.sequence ?? 0)) throw new Error('stale pose');
    const overlay: Record<string, Box> = Object.create(null);
    for (const [id, position] of Object.entries(positions)) {
      const boxes = this.storage.immutableBoard.boxes;
      if (!Object.hasOwn(boxes, id) || !position || Object.keys(position).length !== 2 ||
          ![position.x, position.y].every(value => Number.isFinite(value) && Math.abs(value) <= BOARD_COORDINATE_LIMIT)) {
        throw new Error('invalid position');
      }
      overlay[id] = { ...boxes[id], x: position.x, y: position.y };
    }
    const generation = this.generation + 1;
    this.storage.atomic(() => {
      const track = this.storage.track.id;
      this.db.prepare('INSERT OR REPLACE INTO pose(track,frame,data) VALUES(?,?,?)')
        .run(track, frame, deflateRawSync(JSON.stringify(overlay)));
      this.bind({ ...binding, generation, last: request });
      this.storage.setCursorBoards(frame);
    });
    this.generation = generation;
    return generation;
  }

  finish(fence: Fence) {
    const binding = this.binding();
    if (!binding || binding.token !== fence.token || binding.transaction !== fence.transaction ||
        binding.epoch !== fence.epoch || fence.epoch !== this.epoch || !sameStructure(binding.scope, fence.scope) ||
        binding.frame !== this.history.currentFrame) throw new Error('stale finish');
    if (binding.open) this.storage.atomic(() => this.bind({ ...binding, open: false }));
    return binding.generation;
  }

  traverse(direction: 'undo' | 'redo') {
    const binding = this.binding();
    if (binding?.open) this.finish(binding);
    const traversal = this.history.plan(direction);
    if (!traversal) throw new Error('missing traversal');
    this.history.move(traversal);
  }

  reload() {
    const binding = this.binding();
    if (binding?.open) this.finish(binding);
    this.epoch++;
  }
}

const opening: Board = {
  schemaVersion: 1,
  boxes: { a: { x: 0, y: 0, text: 'A', width: 200 }, b: { x: 10, y: 0, text: 'B' } },
  arrows: { edge: { from: 'a', to: 'b' } },
  trees: { tree: { members: ['a', 'b'], x: 0, y: 0 } },
};
const released: Board = { ...opening, boxes: { ...opening.boxes, a: { ...opening.boxes.a, x: 30 } } };
const fence: Fence = { token: 'board', scope: [], epoch: 0, transaction: 'drag' };
let directory: string;
let file: string;
let history: BoardHistory;
let adapter: PrototypePoseAdapter;

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'wb-pose-spike-'));
  file = join(directory, 'spike.whiteboard');
  writeFileSync(file, serializeBoard(opening));
  history = new BoardHistory(directory, file, opening);
  adapter = new PrototypePoseAdapter(history);
});

afterEach(() => {
  history.close();
  rmSync(directory, { recursive: true, force: true });
});

const frameCount = () => adapter.db.prepare('SELECT count(*) AS count FROM frame').get()?.count;
const step = (direction: 'undo' | 'redo') => adapter.traverse(direction);

it('binds only a changed release, then carries the final pose through undo, redo, and later deltas', () => {
  const predecessor = history.currentFrame;
  expect(adapter.release(fence, opening)).toBeUndefined();
  expect(adapter.binding()).toBeUndefined();
  expect(history.currentFrame).toBe(predecessor);
  const ack = adapter.release(fence, released)!;
  expect(adapter.release(fence, released)).toEqual(ack);
  const request = { ...fence, frame: ack.frame, generation: ack.generation, sequence: 1, positions: { a: { x: 40, y: 0 }, b: { x: 50, y: 1 } } };
  const next = adapter.amend(request);
  adapter.db.exec("CREATE TRIGGER fail_repeat BEFORE INSERT ON pose BEGIN SELECT RAISE(ABORT, 'duplicate pose write'); END");
  expect(adapter.amend(request)).toBe(next);
  adapter.db.exec('DROP TRIGGER fail_repeat');
  expect(adapter.release(fence, released)).toEqual(ack);
  expect(() => adapter.release(fence, opening)).toThrow('stale release');
  history.named('Intermediate pose');
  const marker = history.list().find(entry => entry.name === 'Intermediate pose')!;
  adapter.amend({ ...request, generation: next, sequence: 2, positions: { b: { x: 60, y: 2 } } });
  const final = history.currentBoard;
  expect(final).toEqual({ ...released, boxes: { ...released.boxes, b: { ...released.boxes.b, x: 60, y: 2 } } });
  expect(history.preview(marker.id).boxes.a.x).toBe(40);
  expect(history.preview(marker.id).boxes.b.x).toBe(50);
  expect(marker.frame).toBe(ack.frame);
  expect(frameCount()).toBe(2);
  expect(adapter.finish(fence)).toBe(adapter.finish(fence));
  step('undo');
  expect(history.currentFrame).toBe(predecessor);
  expect(history.currentBoard).toEqual(opening);
  step('redo');
  expect(history.currentFrame).toBe(ack.frame);
  expect(history.currentBoard).toEqual(final);
  expect(() => adapter.amend(request)).toThrow('stale pose');
  const nextBoards = ['New text', 'Another edit', 'Third edit'].map(text => ({
    ...final, boxes: { ...final.boxes, a: { ...final.boxes.a, text } },
  }));
  for (const nextBoard of nextBoards) history.record(nextBoard);
  for (const expected of [...nextBoards.slice(0, -1).reverse(), final, opening]) {
    step('undo');
    expect(history.currentBoard).toEqual(expected);
  }
  for (const expected of [final, ...nextBoards]) {
    step('redo');
    expect(history.currentBoard).toEqual(expected);
  }
  expect(frameCount()).toBe(5);
  expect(adapter.release({ ...fence, transaction: 'next-drag' }, history.currentBoard)).toBeUndefined();
  expect(history.preview(marker.id).boxes.b.x).toBe(50);
});

it('fences stale and invalid requests and rolls back pose if binding persistence fails', () => {
  const ack = adapter.release(fence, released)!;
  const request = { ...fence, frame: ack.frame, generation: ack.generation, sequence: 1, positions: { a: { x: 45, y: 0 } } };
  for (const override of [
    { token: 'other' }, { scope: ['a'] }, { epoch: 1 }, { transaction: 'other' },
    { frame: ack.frame - 1 }, { generation: ack.generation + 1 }, { sequence: 0 },
  ]) expect(() => adapter.amend({ ...request, ...override })).toThrow('stale pose');
  const invalidPositions: Record<string, Position & { text?: string }>[] = [
    { missing: { x: 1, y: 0 } }, { a: { x: Infinity, y: 0 } }, { a: { x: 1, y: 1_000_001 } },
    { a: { x: 1, y: 0, text: 'overwritten' } },
  ];
  for (const positions of invalidPositions) expect(() => adapter.amend({ ...request, positions })).toThrow('invalid position');
  const originalBinding = adapter.binding();
  adapter.db.exec("CREATE TRIGGER fail_binding BEFORE INSERT ON prototype_layout BEGIN SELECT RAISE(ABORT, 'binding write failed'); END");
  expect(() => adapter.amend(request)).toThrow('binding write failed');
  expect(adapter.db.prepare('SELECT * FROM pose').all()).toEqual([]);
  expect(adapter.binding()).toEqual(originalBinding);
  expect(history.currentBoard).toEqual(released);
  adapter.db.exec('DROP TRIGGER fail_binding');
  const competing = new BoardHistory(directory, file, released);
  let next: number;
  try {
    next = adapter.amend(request);
    expect(() => competing.record(opening)).toThrow('History changed in another window');
  } finally { competing.close(); }
  expect(() => adapter.amend({ ...request, generation: next, positions: { a: { x: 46, y: 0 } } })).toThrow('stale pose');
  step('undo');
  expect(() => adapter.amend({ ...request, generation: next, sequence: 2 })).toThrow('stale pose');
  step('redo');
  expect(() => adapter.amend({ ...request, generation: next, sequence: 2 })).toThrow('stale pose');
  adapter.reload();
  expect(() => adapter.release(fence, released)).toThrow('stale release');
  expect(() => adapter.amend({ ...request, generation: next, sequence: 2 })).toThrow('stale pose');
  expect(frameCount()).toBe(2);
});

it('treats divergence after a history-only commit as an external action on named reopen', async () => {
  const { revision } = await readBoardFile(file);
  const ack = adapter.release(fence, released)!;
  await writeBoardFile({ path: file, expected: { digest: revision.digest, stamp: revision.stamp } }, serializeBoard(released), []);
  adapter.amend({ ...fence, frame: ack.frame, generation: ack.generation, sequence: 1, positions: { a: { x: 55, y: 0 } } });
  history.close();
  const diskBoard = (await readBoardFile(file)).revision.board;
  history = new BoardHistory(directory, file, diskBoard);
  adapter = new PrototypePoseAdapter(history);
  expect(history.currentBoard).toEqual(released);
  expect(history.currentFrame).not.toBe(ack.frame);
  expect(history.list()[0].kind).toBe('external');
  expect(history.plan('undo')?.board.boxes.a.x).toBe(55);
  expect(frameCount()).toBe(3);
});
