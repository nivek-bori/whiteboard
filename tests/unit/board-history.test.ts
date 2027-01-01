import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { BoardHistory, CHECKPOINT_MS } from '../../src/main/board-history';
import { parseBoard, serializeBoard, type Board } from '../../src/shared/board';
import { moveNodes } from '../../src/shared/commands';
import type { UntitledHistoryIdentity } from '../../src/shared/workspace-session';

const fixture = (n: number): Board => ({ schemaVersion: 1, boxes: { a: { x: 0, y: 0, text: String(n) } }, arrows: {} });
let dir: string;
let histories: BoardHistory[];
let time: number;
function open(file = 'first', board = fixture(0), recovered?: UntitledHistoryIdentity) {
  const store = new BoardHistory(dir, file ? join(dir, file) : null, board, () => time, recovered);
  histories.push(store);
  return store;
}
function step(store: BoardHistory, direction: 'undo' | 'redo') {
  const entry = store.plan(direction);
  if (entry) store.move(entry);
  return entry?.board.boxes.a.text;
}
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'whiteboard-history-')); histories = []; time = 1001; });
afterEach(() => { for (const store of histories) store.close(); rmSync(dir, { recursive: true, force: true }); });

it('keeps more than a thousand granular edits, even across a restart in the redo path', () => {
  const last = 1205;
  const middle = 600;
  const store = open();
  store.named('Before typing');
  for (let i = 1; i <= last; i++) store.record(fixture(i));
  store.close();
  const head = open('first', fixture(last));
  for (let i = last - 1; i >= middle; i--) expect(step(head, 'undo')).toBe(String(i));
  head.close();
  const next = open('first', fixture(middle));
  for (let i = middle + 1; i <= last; i++) expect(step(next, 'redo')).toBe(String(i));
  expect(step(next, 'redo')).toBeUndefined();
  for (let i = last - 1; i >= 0; i--) expect(step(next, 'undo')).toBe(String(i));
  expect(step(next, 'undo')).toBeUndefined();
  const markers = next.list();
  expect(markers.filter(marker => marker.kind === 'automatic').map(marker => next.preview(marker.id).boxes.a.text))
    .toEqual(['1200', '1000', '800', '600', '400', '200']);
  expect(next.preview(markers.find(marker => marker.name === 'Before typing')!.id)).toEqual(fixture(0));
}, 15_000);

it('keeps named versions on abandoned redo branches, and makes a restore undoable', () => {
  const store = open();
  store.record(fixture(1)); store.named('Chapter 1'); store.record(fixture(2)); store.named('Alternative');
  expect(step(store, 'undo')).toBe('1');
  store.record(fixture(3));
  expect(store.plan('redo')).toBeNull();
  store.record(store.preview(store.list().find(m => m.name === 'Alternative')!.id));
  expect(step(store, 'undo')).toBe('3');
  expect(step(store, 'redo')).toBe('2');
});

it('makes a time checkpoint on an idle dirty history and avoids identical time checkpoints', () => {
  const store = open();
  store.record(fixture(1));
  time += CHECKPOINT_MS;
  store.checkpointIfDue(); store.checkpointIfDue();
  time += CHECKPOINT_MS;
  store.checkpointIfDue();
  expect(store.list().map(m => m.kind)).toEqual(['automatic', 'initial']);
  store.record(fixture(2));
  expect(store.list().map(m => m.kind)).toEqual(['automatic', 'automatic', 'initial']);
});

it('catches up on reopen once at one hour even when the file matches the journal', () => {
  const store = open();
  const initial = store.list()[0].time;
  store.record(fixture(1));
  store.close();
  time = initial + 3_599_999;
  const early = open('first', fixture(1));
  expect(early.list().map(marker => marker.kind)).toEqual(['initial']);
  early.close();
  time++;
  const due = open('first', fixture(1));
  const [version] = due.list();
  expect(version).toMatchObject({ kind: 'automatic', time });
  expect(due.preview(version.id)).toEqual(fixture(1));
  expect(due.checkpointIfDue()).toBe(false);
  due.close();
  time += 8 * CHECKPOINT_MS;
  expect(open('first', fixture(1)).list().map(marker => marker.kind)).toEqual(['automatic', 'initial']);
});

it('uses one due check for edits and idle checks and skips identical content and a clock rollback', () => {
  const store = open();
  time += CHECKPOINT_MS * 2;
  store.record(fixture(1));
  const mark = store.list()[0];
  time -= CHECKPOINT_MS * 2;
  store.record(fixture(2));
  expect(store.checkpointIfDue()).toBe(false);
  expect(store.list()[0]).toEqual(mark);
  store.record(fixture(1)); // A distinct revision of the same content.
  time = mark.time + 3 * CHECKPOINT_MS;
  expect(store.checkpointIfDue()).toBe(false);
  store.record(fixture(3));
  expect(store.list().map(marker => marker.kind)).toEqual(['automatic', 'automatic', 'initial']);
});

it.each(['timer', 'reopen'])('checkpoints an undone named revision after an hour via %s and keeps redo', trigger => {
  const history = open();
  history.record(fixture(1));
  history.record(fixture(2));
  history.named('C');
  expect(step(history, 'undo')).toBe('1');
  time += CHECKPOINT_MS - 1;
  expect(history.checkpointIfDue()).toBe(false);
  time++;

  if (trigger === 'reopen') history.close();
  const current = trigger === 'reopen' ? open('first', fixture(1)) : history;
  if (trigger === 'timer') expect(current.checkpointIfDue()).toBe(true);
  const [marker] = current.list();
  expect(marker.kind).toBe('automatic');
  expect(current.preview(marker.id)).toEqual(fixture(1));
  expect(current.checkpointIfDue()).toBe(false);
  expect(current.plan('redo')?.board).toEqual(fixture(2));
});

it('does not checkpoint a traversal to equal content even when the frame differs', () => {
  const history = open();
  history.record(fixture(1));
  history.record(fixture(0));
  history.named('Return to A');
  expect(step(history, 'undo')).toBe('1');
  expect(step(history, 'undo')).toBe('0');
  time += CHECKPOINT_MS;
  expect(history.checkpointIfDue()).toBe(false);
  expect(history.list().map(marker => marker.kind)).toEqual(['named', 'initial']);
});

it('forks history for Save As and records a changed disk baseline across restart', () => {
  const store = open('', fixture(0));
  store.record(fixture(1)); store.named('Saved idea');
  store.bind(join(dir, 'first')); store.bind(join(dir, 'second'));
  store.record(fixture(2)); store.close();
  const original = open('first', fixture(1));
  expect(original.plan('redo')).toBeNull();
  expect(step(original, 'undo')).toBe('0');
  original.close();
  const savedAs = open('second', fixture(3));
  expect(savedAs.list()[0].kind).toBe('external');
  expect(step(savedAs, 'undo')).toBe('2');
  expect(step(savedAs, 'undo')).toBe('1');
  expect(savedAs.list().some(m => m.name === 'Saved idea')).toBe(true);
});

it('keeps old destination snapshots when replacing another board and guards marker identity', () => {
  const old = open('destination origin', fixture(10));
  old.named('Earlier');
  const earlierId = old.list().find(m => m.name === 'Earlier')!.id;
  old.bind(join(dir, 'second'));
  const copyId = old.version(earlierId)!.id;
  old.close();
  const fresh = open('first'); fresh.record(fixture(1)); fresh.named('Current'); fresh.bind(join(dir, 'second'));
  expect(fresh.version(earlierId)?.id).toBe(copyId);
  expect(fresh.preview(earlierId)).toEqual(fixture(10));
  expect(fresh.preview(fresh.list().find(m => m.name === 'Earlier')!.id)).toEqual(fixture(10));
  expect(fresh.preview(fresh.list().find(m => m.name === 'Current')!.id)).toEqual(fixture(1));
  const isolated = open('third');
  expect(() => isolated.preview(fresh.list()[0].id)).toThrow();
});

it('follows a matching external save in the same history without adding a duplicate step', () => {
  const first = open();
  const second = open();
  first.record(fixture(1));
  expect(() => second.record(fixture(2), true)).toThrow(/another window/);
  second.record(fixture(1), true);
  expect(second.currentFrame).toBe(first.currentFrame);
  expect(step(second, 'undo')).toBe('0');
  first.record(fixture(0), true);
  expect(step(first, 'redo')).toBe('1');
  first.record(fixture(2));
  second.record(fixture(2), true);
  expect(step(second, 'undo')).toBe('1');
});

it('rejects a stale writer without damaging redo', () => {
  const first = open(); const stale = open();
  first.record(fixture(1));
  expect(() => stale.record(fixture(2))).toThrow(/another window/);
  expect(step(first, 'undo')).toBe('0');
  expect(step(first, 'redo')).toBe('1');
});

function grouped(x: number, text = 'A'): Board {
  return {
    schemaVersion: 1,
    boxes: { a: { x, y: 0, text }, b: { x: 10, y: 20, text: 'B' }, note: { x: 8, y: 9, text: 'Note' } },
    arrows: { edge: { from: 'a', to: 'b' } },
    trees: { tree: { members: ['a', 'b'], x: 0, y: 0 } },
  };
}

it('preserves coordinates from an old motion overlay and records new moves as ordinary frames', () => {
  const original = grouped(0);
  const legacy = grouped(40);
  const store = open('first', original);
  const db = new DatabaseSync(join(dir, 'board-history.sqlite'));
  try {
    const { id, cursor } = db.prepare('SELECT id,cursor FROM track').get()!;
    const data = deflateRawSync(Buffer.from(JSON.stringify({ a: legacy.boxes.a })));
    db.prepare('INSERT INTO pose(track,frame,data) VALUES(?,?,?)').run(id, cursor, data);
    db.prepare('UPDATE marker SET pose=?').run(data);
  } finally { db.close(); }
  const reopened = open('first', legacy);
  expect(reopened.currentBoard).toEqual(legacy);
  expect(reopened.preview(reopened.list()[0].id)).toEqual(legacy);
  reopened.record(grouped(60));
  expect(reopened.plan('undo')?.board).toEqual(legacy);
});

it('upgrades earlier untitled recovery identities without losing their journal', () => {
  const history = open('');
  history.record(fixture(1));
  const identity = history.prepareRecovery(fixture(1));
  history.retainForWorkspace(identity.document);
  history.close();
  const db = new DatabaseSync(join(dir, 'board-history.sqlite'));
  try {
    db.exec(`ALTER TABLE recovery RENAME TO new_recovery;
      CREATE TABLE recovery(track TEXT PRIMARY KEY, document TEXT UNIQUE NOT NULL);
      INSERT INTO recovery(track,document) SELECT track,document FROM new_recovery;
      DROP TABLE new_recovery;`);
  } finally { db.close(); }

  const reopened = open('', fixture(1), identity);
  expect(reopened.currentBoard).toEqual(fixture(1));
  expect(reopened.plan('undo')?.board).toEqual(fixture(0));
  const newIdentity = reopened.prepareRecovery(fixture(1));
  reopened.retainForWorkspace(newIdentity.document);
  reopened.close();
  expect(open('', fixture(1), identity).canUndo).toBe(false);
  expect(open('', fixture(1), newIdentity).canUndo).toBe(true);
});

it('never resumes a promoted track, even after it is detached from its named path', () => {
  const untitled = open('');
  untitled.record(fixture(1));
  const identity = untitled.prepareRecovery(fixture(1));
  untitled.bind(join(dir, 'named'));
  untitled.close();
  expect(open('', fixture(1), identity).canUndo).toBe(false);
  const replacement = open('other');
  replacement.bind(join(dir, 'named'));
  expect(open('', fixture(1), identity).canUndo).toBe(false);
});

it('restores optional empty trees, rich marks and visual styles exactly', () => {
  const store = open();
  const next: Board = { ...fixture(1), trees: {} };
  next.boxes.a = { ...next.boxes.a, text: 'Hi', formats: [{ start: 0, end: 1, bold: true }], color: 'blue' };
  store.record(next); store.named('Styled'); store.record(fixture(2));
  expect(store.plan('undo')?.board).toEqual(next);
  expect(store.preview(store.list()[0].id)).toEqual(next);
});

it('undoes and redoes ordinary moves with legacy metadata', () => {
  const board: Board = { ...fixture(0), boxes: { a: { x: 0, y: 0, text: 'A' }, b: { x: 10, y: 10, text: 'B' } },
    trees: { group: { members: ['a', 'b'], x: 20, y: 30 } } };
  const store = open('offsets', board);
  const partial = moveNodes(board, ['a'], 12, -7);
  const whole = moveNodes(partial, ['a', 'b'], 5, 3);
  store.record(partial); store.record(whole);
  const undo = store.plan('undo')!;
  expect(undo.board).toEqual(partial); store.move(undo);
  const undoAgain = store.plan('undo')!;
  expect(undoAgain.board).toEqual(board); store.move(undoAgain);
  const redo = store.plan('redo')!;
  expect(redo.board).toEqual(partial); store.move(redo);
  expect(store.plan('redo')!.board).toEqual(whole);
});

const withSubboard = (text: string, extra: Partial<Board['boxes'][string]> = {}): Board => parseBoard(serializeBoard({
  schemaVersion: 1,
  boxes: {
    a: { x: 0, y: 0, text: 'Owner', subboard: {
      schemaVersion: 1,
      boxes: { inner: { x: 1, y: 2, text, formats: [{ start: 0, end: 1, bold: true }] } },
      arrows: {},
    }, ...extra },
    b: { x: 9, y: 9, text: 'Plain' },
  },
  arrows: {},
}));

it('undoes and redoes a subboard edit, and restores subboards from automatic versions', () => {
  const store = open('sub', withSubboard('zero'));
  const edits = Array.from({ length: 230 }, (_, index) => withSubboard(`edit ${index + 1}`));
  for (const board of edits) store.record(board);
  const undo = store.plan('undo')!;
  expect(undo.board).toEqual(edits[228]);
  expect(undo.board.boxes.a.subboard!.boxes.inner.text).toBe('edit 229');
  store.move(undo);
  const redo = store.plan('redo')!;
  expect(redo.board).toEqual(edits[229]);
  expect(redo.board.boxes.a.subboard!.boxes.inner.formats).toEqual([{ start: 0, end: 1, bold: true }]);
  store.move(redo);
  for (let index = 228; index >= 0; index--) {
    const entry = store.plan('undo')!;
    expect(entry.board).toEqual(edits[index]);
    store.move(entry);
  }
  const first = store.plan('undo')!;
  expect(first.board).toEqual(withSubboard('zero'));
  store.move(first);
  expect(store.preview(store.list().at(-1)!.id)).toEqual(withSubboard('zero'));
  const checkpoint = store.list().find(marker => marker.kind === 'automatic')!;
  expect(store.preview(checkpoint.id).boxes.a.subboard!.boxes.inner.text).toBe('edit 200');
});

it('undoes adding and removing a subboard', () => {
  const plain = fixture(0);
  const store = open('sub-add', plain);
  const owned = withSubboard('added');
  store.record(owned);
  store.record(plain);
  const undo = store.plan('undo')!;
  expect(undo.board.boxes.a.subboard).toEqual(owned.boxes.a.subboard);
  store.move(undo);
  const again = store.plan('undo')!;
  expect(again.board.boxes.a).toEqual(plain.boxes.a);
  expect('subboard' in again.board.boxes.a).toBe(false);
});

it('records no delta for an unchanged subboard after a parse and serialize round trip', () => {
  const board = withSubboard('same');
  const store = open('sub-same', board);
  const frame = store.currentFrame;
  store.record(parseBoard(serializeBoard(board)));
  store.record(JSON.parse(JSON.stringify(board)));
  expect(store.currentFrame).toBe(frame);
  expect(store.canUndo).toBe(false);

  store.record(withSubboard('changed'));
  expect(store.currentFrame).not.toBe(frame);
  const undo = store.plan('undo')!;
  store.move(undo);
  expect(store.plan('redo')).not.toBeNull();
  const redoFrame = store.currentFrame;
  store.record(parseBoard(serializeBoard(undo.board)));
  expect(store.currentFrame).toBe(redoFrame);
  expect(store.plan('redo')).not.toBeNull();
});

it('does not log an external edit when a board with subboards reopens unchanged', () => {
  const board = withSubboard('persisted');
  const first = open('sub-reopen', board);
  first.record(withSubboard('persisted again'));
  first.close();
  const reopened = open('sub-reopen', parseBoard(serializeBoard(withSubboard('persisted again'))));
  expect(reopened.list().map(marker => marker.kind)).toEqual(['initial']);
  expect(reopened.canUndo).toBe(true);
  const undo = reopened.plan('undo')!;
  expect(undo.board).toEqual(board);
});

it('keeps redo when saved subwindow formatting is canonicalized on reopen', () => {
  const original = withSubboard('original');
  original.boxes.a.subboard!.boxes.inner.formats = [{ start: 0, end: 1, bold: true }, { start: 1, end: 2, bold: true }];
  const store = open('sub-adjacent', original);
  const edited = withSubboard('edited');
  store.record(edited);
  store.move(store.plan('undo')!);
  const frame = store.currentFrame;
  store.close();

  const saved = parseBoard(serializeBoard(original));
  expect(saved.boxes.a.subboard!.boxes.inner.formats).toEqual([{ start: 0, end: 2, bold: true }]);
  const reopened = open('sub-adjacent', saved);
  expect(reopened.currentFrame).toBe(frame);
  expect(reopened.list().map(marker => marker.kind)).toEqual(['initial']);
  expect(reopened.plan('redo')?.board).toEqual(edited);
});

it('records changes to a nested mark and to its coverage', () => {
  const original = withSubboard('original');
  const marked = withSubboard('original');
  marked.boxes.a.subboard!.boxes.inner.formats = [{ start: 0, end: 1, italic: true }];
  const widened = withSubboard('original');
  widened.boxes.a.subboard!.boxes.inner.formats = [{ start: 0, end: 2, italic: true }];
  const store = open('sub-mark-changes', original);
  store.record(marked);
  store.record(widened);
  const undo = store.plan('undo')!;
  expect(undo.board).toEqual(marked);
  store.move(undo);
  expect(store.plan('undo')?.board).toEqual(original);
  expect(store.plan('redo')?.board).toEqual(widened);
});

it('records a change made only inside a subboard of a box that otherwise matches', () => {
  const before = withSubboard('before');
  const store = open('sub-only', before);
  const after = parseBoard(serializeBoard(before));
  after.boxes.a = { ...after.boxes.a, subboard: { ...after.boxes.a.subboard!,
    boxes: { inner: { ...after.boxes.a.subboard!.boxes.inner, y: 3 } } } };
  store.record(after);
  expect(store.canUndo).toBe(true);
  expect(store.plan('undo')!.board).toEqual(before);
});

it('traverses the visible root edit across older child-only history frames', () => {
  const original = withSubboard('Child');
  const rootEdit = { ...original, boxes: { ...original.boxes, a: { ...original.boxes.a, text: 'Root edit' } } };
  const edited = { ...rootEdit, boxes: { ...rootEdit.boxes, a: {
    ...rootEdit.boxes.a, subboard: withSubboard('Later child').boxes.a.subboard,
  } } };
  const legacy = open('legacy-root', original);
  legacy.record(rootEdit);
  legacy.record(edited);
  legacy.close();
  const board = { ...rootEdit, boxes: { ...rootEdit.boxes, a: { ...rootEdit.boxes.a, subboard: undefined } } };
  const scoped = new BoardHistory(dir, join(dir, 'legacy-root'), board, () => time, undefined, []);
  histories.push(scoped);
  expect(step(scoped, 'undo')).toBe(original.boxes.a.text);
  expect(scoped.currentBoard.boxes.a.subboard).toBeUndefined();
  expect(step(scoped, 'redo')).toBe('Root edit');
  expect(scoped.currentBoard.boxes.a.subboard).toBeUndefined();
});

it('records and restores image references unchanged', () => {
  const image = { id: 'a'.repeat(64), w: 40, h: 30 };
  const withImage = (x: number): Board => ({ schemaVersion: 1, boxes: { a: { x, y: 0, text: 'Photo', width: 80, aiProtected: true, image } }, arrows: {} });
  const store = open('first', withImage(0));
  store.record(withImage(10));
  store.record(withImage(20));
  const entry = store.plan('undo')!;
  store.move(entry);
  expect(entry.board.boxes.a).toEqual({ x: 10, y: 0, text: 'Photo', width: 80, aiProtected: true, image });
});
