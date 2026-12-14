import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { HistorySession } from '../../src/main/history-session';
import { BoardFile, readBoardFile } from '../../src/main/board-file';
import { type Board } from '../../src/shared/board';

const graph = (text: string): Board => ({ schemaVersion: 1, boxes: { x: { text, x: 2, y: 2 } }, arrows: {} });
let dir: string, file: string;
let doc: BoardFile;
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'wb-history-file-'));
  file = join(dir, 'x.whiteboard');
  writeFileSync(file, JSON.stringify(graph('Original')));
  doc = new BoardFile(await readBoardFile(file), () => {});
  doc.history = new HistorySession(join(dir, 'profile'), file, doc.snapshot().board);
});
afterEach(() => { doc.close(); rmSync(dir, { recursive: true, force: true }); });
function commit(text: string) {
  const snap = doc.snapshot();
  doc.applyEditorUpdate({ ...snap, active: false, generation: snap.generation+1, board: graph(text) });
}
it('keeps edits in memory through a history storage failure and retries before updating board bytes', async () => {
  writeFileSync(join(dir, 'profile'), 'block profile directory');
  commit('One'); commit('Two');
  expect(await doc.save()).toBe('failed');
  expect(doc.snapshot().saveError).toContain('history');
  expect(JSON.parse(readFileSync(file,'utf8'))).toEqual(graph('Original'));
  unlinkSync(join(dir, 'profile')); mkdirSync(join(dir, 'profile'));
  expect(await doc.retry()).toBe('saved');
  expect(JSON.parse(readFileSync(file,'utf8'))).toEqual(graph('Two'));
  expect(doc.history!.prepare('undo')).toEqual(graph('One'));
  commit('One');
  expect(doc.history!.prepare('undo')).toEqual(graph('Original'));
});
it('records accepted external reloads, and fences rejected external offers', async () => {
  doc.history!.flush();
  writeFileSync(file, JSON.stringify(graph('Outside')));
  await doc.observe();
  const first = doc.snapshot();
  doc.acknowledgeReload({ ...first, accepted: true, active: false });
  expect(doc.history!.flush().list()[0].kind).toBe('external');
  writeFileSync(file, JSON.stringify(graph('Racing')));
  await doc.observe();
  const second = doc.snapshot();
  doc.acknowledgeReload({ ...second, board: graph('Local'), accepted: false, active: true, generation: second.generation + 1 });
  expect(doc.hasConflict).toBe(true);
  expect(doc.history!.prepare('undo')).toEqual(graph('Outside'));
  expect(doc.history!.flush().list().filter(x => x.kind === 'external')).toHaveLength(1);
});
