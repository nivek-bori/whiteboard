import { renameSync, writeFileSync } from 'node:fs';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BoardFile, readBoardFile } from '../../src/main/board-file';
import { macFile } from '../../src/main/mac-file';
import { HistorySession } from '../../src/main/history-session';
import { WindowEditors } from '../../src/main/window-editors';
import { revisionId, stampBoard } from '../../src/main/board-revisions';
import { parseBoardFile, serializeBoard, type Board } from '../../src/shared/board';

let dir: string, file: string;
const open: BoardFile[] = [];
const initial: Board = {
  schemaVersion: 1, boxes: {
    note: { x: 0, y: 0, text: 'Decision due' },
    other: { x: 400, y: 120, text: 'Evidence' },
  }, arrows: {},
};

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'concurrent-editing-'));
  file = join(dir, 'concurrent.whiteboard');
  await writeFile(file, stampBoard(serializeBoard(initial)));
});

afterEach(async () => {
  vi.restoreAllMocks();
  for (const doc of open.splice(0)) doc.close();
  await rm(dir, { recursive: true, force: true });
});

async function instance(profile = 'profile') {
  const doc = new BoardFile(await readBoardFile(file), () => {});
  doc.history = new HistorySession(join(dir, profile), file, doc.snapshot().board);
  doc.history.flush();
  open.push(doc);
  return doc;
}

function edit(doc: BoardFile, apply: (board: Board) => void) {
  const state = doc.snapshot();
  const board = structuredClone(state.board);
  apply(board);
  doc.applyEditorUpdate({ ...state, generation: state.generation + 1, active: false, board });
}

async function snapshot() {
  return JSON.parse(await readFile(file, 'utf8'));
}

it.each([true, false])('keeps hand changes missing from an older snapshot with marker=%s', async marked => {
  const doc = await instance();
  const stale = await snapshot();
  if (!marked) delete stale.revision;
  edit(doc, board => {
    board.boxes.note.text += ' today';
    board.boxes.note.x = 190;
    board.boxes.keep = { x: 0, y: 300, text: 'Keep me' };
    delete board.boxes.other;
  });
  await doc.save();
  edit(doc, board => { board.boxes.note.width = 120; });
  await doc.save();
  stale.boxes.note.text = 'Review: Decision due';
  stale.boxes.note.x = 23;
  stale.boxes.note.color = 'blue';
  stale.boxes.other.text = 'Rewritten';
  stale.arrows.late = { from: 'note', to: 'other' };
  await writeFile(file, JSON.stringify(stale));
  expect(await doc.save()).toBe('saved');
  const actual = await snapshot();
  expect(actual.revision).toMatch(/^a[0-9a-f]{24}$/);
  expect(actual.boxes.note).toMatchObject({ text: 'Review: Decision due today', x: 190, width: 120, color: 'blue' });
  expect(actual.boxes.keep.text).toBe('Keep me');
  expect(actual.boxes.other).toBeUndefined();
  expect(actual.arrows).toEqual({});
  expect(doc.snapshot().diskIssue).toBeNull();
  await writeFile(file, JSON.stringify(stale));
  await doc.save();
  expect(await snapshot()).toEqual(actual);
});

it('merges several raw changes made from successive reads of the same path', async () => {
  const doc = await instance();
  for (const text of ['First', 'Second', 'Third']) {
    const outside = await snapshot();
    outside.boxes.note.text = text;
    await writeFile(file, JSON.stringify(outside));
    await doc.observe();
    await doc.save();
    expect(doc.snapshot().board.boxes.note.text).toBe(text);
    expect((await snapshot()).boxes.note.text).toBe(text);
  }
});

it('keeps a just-edited box when a writer reads the latest revision and deletes it', async () => {
  const doc = await instance();
  edit(doc, board => { board.boxes.note.text = 'Mine'; });
  await doc.save();
  const outside = await snapshot();
  delete outside.boxes.note;
  delete outside.boxes.other;
  await writeFile(file, JSON.stringify(outside));
  await doc.save();
  expect((await snapshot()).boxes).toEqual({ note: { x: 0, y: 0, text: 'Mine' } });
});

it('keeps the first input if an outside deletion crossed its renderer update', async () => {
  const doc = await instance();
  const before = doc.snapshot();
  const outside = await snapshot();
  delete outside.boxes.note;
  await writeFile(file, JSON.stringify(outside));
  await doc.observe();
  const local = structuredClone(before.board);
  local.boxes.note.text = 'Started typing';
  new WindowEditors().update(doc, 1, { ...before, generation: 1, active: true, base: before.board, board: local });
  await doc.save();
  expect((await snapshot()).boxes.note?.text).toBe('Started typing');
});

it.each(['shared', 'separate'])('converges after racing app saves with %s history', async mode => {
  const first = await instance();
  const second = await instance(mode === 'shared' ? 'profile' : 'other');
  for (let round = 1; round <= 12; round++) {
    const resume = [first.pauseAutosave(), second.pauseAutosave()];
    edit(first, board => { board.boxes.note.text = 'Decision ' + round; });
    edit(second, board => { board.boxes.other.y += 1; });
    await Promise.all([first.save(), second.save()]);
    resume.forEach(release => release());
    await Promise.all([first.save(), second.save()]);
    await Promise.all([first.observe(), second.observe()]);
    const stored = parseBoardFile(await readFile(file, 'utf8')).board;
    expect(stored.boxes.note.text).toBe('Decision ' + round);
    expect(stored.boxes.other.y).toBe(120 + round);
    for (const doc of [first, second]) {
      expect(doc.snapshot()).toMatchObject({ board: stored, dirty: false, diskIssue: null, saveError: null });
    }
  }
});

it.runIf(macFile)('preserves an active box deleted outside and relayed by another app with its own edits', async () => {
  const first = await instance();
  const second = await instance('second');
  first.setEditing(new Set(['note']));
  const resume = second.pauseAutosave();
  edit(second, board => { board.boxes.other.x = 530; });
  const outside = await snapshot();
  delete outside.boxes.note;
  await writeFile(file, JSON.stringify(outside));
  expect(await second.save()).toBe('saved');
  resume();
  expect(await first.save()).toBe('saved');
  expect((await snapshot()).boxes.note.text).toBe('Decision due');
  expect((await snapshot()).boxes.other.x).toBe(530);
  await second.observe();
  expect(second.snapshot().board).toEqual(first.snapshot().board);
});

it.runIf(macFile).each(['rename', 'truncate', 'invalid'])('recovers a raw %s at the publication boundary', async mode => {
  const doc = await instance();
  const resume = doc.pauseAutosave();
  const exchange = macFile!.exchange;
  const stale = await snapshot();
  stale.boxes.other.text = 'Outside';
  const bytes = mode === 'invalid' ? '{"broken"' : JSON.stringify(stale);
  vi.spyOn(macFile!, 'exchange').mockImplementationOnce((from, to) => {
    if (mode === 'truncate') writeFileSync(file, bytes);
    else {
      writeFileSync(join(dir, 'raw'), bytes);
      renameSync(join(dir, 'raw'), file);
    }
    exchange(from, to);
  });
  edit(doc, board => { board.boxes.note.text = 'Inside'; });
  expect(await doc.save()).toBe('blocked');
  expect(await readFile(file, 'utf8')).toBe(bytes);
  if (mode === 'invalid') {
    expect(doc.snapshot().diskIssue?.message).toMatch(/JSON/);
    await writeFile(file, JSON.stringify(stale));
  }
  expect(await doc.save()).toBe('saved');
  resume();
  expect((await snapshot()).boxes).toMatchObject({ note: { text: 'Inside' }, other: { text: 'Outside' } });
});

it('keeps a hand deletion even when the unmarked file predates the addition', async () => {
  const doc = await instance();
  edit(doc, board => { board.boxes.added = { x: 0, y: 400, text: 'New' }; });
  await doc.save();
  const copy = await snapshot();
  delete copy.revision;
  edit(doc, board => { delete board.boxes.added; });
  await doc.save();
  copy.boxes.added.text = 'Outside';
  await writeFile(file, JSON.stringify(copy));
  await doc.save();
  expect((await snapshot()).boxes.added).toBeUndefined();
});

it.runIf(macFile)('retains the raw base when an idle app refreshes a stale marker before the editing app sees it', async () => {
  const first = await instance();
  const second = await instance('other');
  const raw = await snapshot();
  edit(first, board => { board.boxes.note.text = 'safe'; });
  await first.save();
  raw.boxes.note.text = 'unsafe';
  await writeFile(file, JSON.stringify(raw));
  await second.save();
  expect((await snapshot()).revision).not.toBe(raw.revision);
  await first.save();
  await second.observe();
  expect((await snapshot()).boxes.note.text).toBe('safe\nunsafe');
  expect(second.snapshot().board).toEqual(first.snapshot().board);
  await writeFile(file, JSON.stringify(raw));
  await first.save();
  expect((await snapshot()).boxes.note.text).toBe('safe\nunsafe');
});

it('allows a writer to create an ID absent from its freshly read base', async () => {
  const doc = await instance();
  edit(doc, board => { delete board.boxes.note; });
  await doc.save();
  const board = (await readBoardFile(file)).revision.board;
  board.boxes.note = { x: 100, y: 120, text: 'Deliberately new' };
  const text = serializeBoard(board);
  await writeFile(file, stampBoard(text, revisionId(text, 'skill')));
  await doc.observe();
  expect(doc.snapshot().board.boxes.note.text).toBe('Deliberately new');
});

it.runIf(macFile)('preserves a second raw rename arriving at the rollback boundary', async () => {
  const doc = await instance();
  const resume = doc.pauseAutosave();
  const exchange = macFile!.exchange;
  const replace = (text: string) => (from: string, to: string) => {
    writeFileSync(join(dir, 'raw'), text);
    renameSync(join(dir, 'raw'), file);
    exchange(from, to);
  };
  vi.spyOn(macFile!, 'exchange').mockImplementationOnce(replace('first')).mockImplementationOnce(replace('second'));
  edit(doc, board => { board.boxes.note.text = 'Hand change'; });
  expect(await doc.save()).toBe('failed');
  expect(await readFile(file, 'utf8')).toBe('first');
  const retained = (await readdir(dir)).find(name => name.endsWith('.tmp'))!;
  expect(doc.snapshot().saveError).toContain(retained);
  expect(await readFile(join(dir, retained), 'utf8')).toBe('second');
  expect(doc.snapshot().board.boxes.note.text).toBe('Hand change');
  resume();
});

it('a deletion in another app beats a pending edit and a new attachment', async () => {
  const first = await instance();
  const second = await instance('second');
  const resume = second.pauseAutosave();
  edit(second, board => {
    board.boxes.note.text = 'Typing';
    board.arrows.edge = { from: 'other', to: 'note' };
  });
  edit(first, board => { delete board.boxes.note; });
  await first.save();
  resume();
  await second.save();
  expect((await snapshot()).boxes.note).toBeUndefined();
  expect(second.snapshot().board.arrows).toEqual({});
  expect(second.snapshot().diskIssue).toBeNull();
});
