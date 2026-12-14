import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { BoardHistory, CHECKPOINT_MS } from '../../src/main/board-history';
import { type Board } from '../../src/shared/board';

const fixture = (n: number): Board => ({ schemaVersion: 1, boxes: { a: { x: 0, y: 0, text: String(n) } }, arrows: {} });
let dir: string;
let histories: BoardHistory[];
let time: number;
function open(file = 'first', board = fixture(0)) {
  const store = new BoardHistory(dir, file ? join(dir, file) : null, board, () => time);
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

it('keeps hundreds of granular edits and reopens in the middle of the redo path', () => {
  const store = open();
  for (let i = 1; i <= 220; i++) store.record(fixture(i));
  for (let i = 219; i >= 110; i--) expect(step(store, 'undo')).toBe(String(i));
  store.close();
  const next = open('first', fixture(110));
  for (let i = 111; i <= 220; i++) expect(step(next, 'redo')).toBe(String(i));
  expect(step(next, 'redo')).toBeUndefined();
  expect(next.list().map(marker => marker.kind)).toEqual(['automatic', 'initial']);
  const checkpoint = next.list()[0];
  expect(next.preview(checkpoint.id)).toEqual(fixture(200));
});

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
  const old = open('second', fixture(10)); old.named('Earlier'); old.close();
  const fresh = open('first'); fresh.record(fixture(1)); fresh.named('Current'); fresh.bind(join(dir, 'second'));
  expect(fresh.preview(fresh.list().find(m => m.name === 'Earlier')!.id)).toEqual(fixture(10));
  expect(fresh.preview(fresh.list().find(m => m.name === 'Current')!.id)).toEqual(fixture(1));
  const isolated = open('third');
  expect(() => isolated.preview(fresh.list()[0].id)).toThrow();
});

it('rejects a stale writer without damaging redo', () => {
  const first = open(); const stale = open();
  first.record(fixture(1));
  expect(() => stale.record(fixture(2))).toThrow(/another window/);
  expect(step(first, 'undo')).toBe('0');
  expect(step(first, 'redo')).toBe('1');
});

it('restores optional empty trees, rich marks and visual styles exactly', () => {
  const store = open();
  const next: Board = { ...fixture(1), trees: {} };
  next.boxes.a = { ...next.boxes.a, text: 'Hi', formats: [{ start: 0, end: 1, bold: true }], color: 'blue' };
  store.record(next); store.named('Styled'); store.record(fixture(2));
  expect(store.plan('undo')?.board).toEqual(next);
  expect(store.preview(store.list()[0].id)).toEqual(next);
});
