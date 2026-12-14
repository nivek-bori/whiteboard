import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { RegionStorage } from '../../src/main/region-storage';
import { type RegionAnchor, existingRegion, validRegionAnchor } from '../../src/shared/region-chat';

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'whiteboard-selection-chats-')); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

it('adopts unsaved conversations on first save and restores by full path', () => {
  const store = new RegionStorage(dir);
  const token = 'unsaved';
  const path = join(dir, 'sample.whiteboard');
  writeFileSync(path, 'board-bytes');
  const anchor: RegionAnchor = { kind: 'objects', ids: ['a', 'b'] };
  const first = store.open({ token }, anchor);
  store.update({ token }, first.id, t => ({ ...t, history: [{ question: 'Question', answer: 'Answer' }] }));
  expect(store.open({ token }, { ...anchor, ids: ['b', 'a'] }).id).toEqual(first.id);
  const second = store.open({ token }, { kind: 'text', boxId: 'a', start: 0, end: 3, quote: 'one' });
  expect(first.color).not.toEqual(second.color);
  store.sync({ token, path });
  expect(readFileSync(path, 'utf8')).toBe('board-bytes');
  const reloaded = new RegionStorage(dir);
  expect(reloaded.list({ token: 'reopened', path })).toMatchObject([
    { id: first.id, history: [{ answer: 'Answer' }] }, { id: second.id },
  ]);
  expect(reloaded.list({ token: 'another', path: join(dir, 'other', 'sample.whiteboard') })).toEqual([]);
});

it('checks exact quotes and membership, including UTF-16 and detached ranges', () => {
  const board = { schemaVersion: 1 as const, boxes: { a: { x: 0, y: 0, text: 'X🌳Y' } }, arrows: {} };
  const quote = { kind: 'text' as const, boxId: 'a', quote: '🌳', start: 1, end: 3 };
  expect(validRegionAnchor(quote) && existingRegion(board, quote)).toBe(true);
  expect(existingRegion(board, { ...quote, start: 0, end: 2 })).toBe(false);
  expect(existingRegion(board, { kind: 'objects', ids: ['constructor'] })).toBe(false);
  const detached = { ...quote, start: 1, end: 1, quote: '' };
  expect(validRegionAnchor(detached)).toBe(true);
  expect(existingRegion(board, detached)).toBe(false);
  expect(validRegionAnchor({ ...quote, end: 1 })).toBe(false);
  expect(validRegionAnchor({ kind: 'objects', ids: ['a', 'a'] })).toBe(false);
});

it('remembers the last opened chat in the saved order', () => {
  const path = join(dir, 'sample.whiteboard');
  const source = { token: 'board', path };
  const store = new RegionStorage(dir);
  const firstAnchor = { kind: 'objects' as const, ids: ['a'] };
  const first = store.open(source, firstAnchor);
  const second = store.open(source, { kind: 'objects', ids: ['a', 'b'] });

  store.activate(source, first.id);
  store.update(source, second.id, thread => ({ ...thread, history: [{ question: 'Q', answer: 'A' }] }));
  expect(new RegionStorage(dir).list(source).map(thread => thread.id)).toEqual([second.id, first.id]);

  store.activate(source, second.id);
  expect(store.open(source, firstAnchor).id).toBe(first.id);
  expect(new RegionStorage(dir).list(source).map(thread => thread.id)).toEqual([second.id, first.id]);
});
