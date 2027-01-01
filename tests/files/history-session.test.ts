import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { HistorySession } from '../../src/main/history-session';
import { BoardFile, captureDestination, readBoardFile } from '../../src/main/board-file';
import { boardAtPath, setBoardAtPath, setSubboard } from '../../src/shared/subboard';
import { checkedUntitledHistory } from '../../src/shared/workspace-session';
import { emptyBoard, parseBoard, serializeBoard, type Board } from '../../src/shared/board';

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

function textEdit(id: string, text?: string) {
  const snap = doc.snapshot();
  doc.applyEditorUpdate({
    ...snap,
    active: true,
    generation: snap.generation + Number(text !== undefined),
    board: text === undefined ? undefined : graph(text),
    textEdit: { id, phase: text === undefined ? 'finish' : 'update' },
  });
}

function idle() {
  const snap = doc.snapshot();
  doc.applyEditorUpdate({ ...snap, active: false, activityVersion: snap.activityVersion + 1, board: undefined });
}

function undoTarget() {
  const history = doc.history!;
  const target = history.prepare('undo');
  history.cancelPlan();
  return target;
}

function grouped(x: number, text = 'A'): Board {
  return {
    schemaVersion: 1,
    boxes: { a: { x, y: 0, text }, b: { x: 10, y: 20, text: 'B' } },
    arrows: { edge: { from: 'a', to: 'b' } },
    trees: { tree: { members: ['a', 'b'], x: 0, y: 0 } },
  };
}

async function reopen(board?: Board) {
  doc.close();
  if (board) writeFileSync(file, serializeBoard(board));
  doc = new BoardFile(await readBoardFile(file), () => {});
  doc.history = new HistorySession(join(dir, 'profile'), file, doc.snapshot().board);
  return doc.history.flush();
}

it('autosaves only the moved box coordinates in a legacy board and keeps an undo frame', async () => {
  const opening = grouped(0);
  const history = await reopen(opening);
  const next = grouped(125);
  const snap = doc.snapshot();
  doc.applyEditorUpdate({ ...snap, board: next, generation: snap.generation + 1, active: false });
  expect(await doc.save()).toBe('saved');
  expect(doc.snapshot().board).toEqual(next);
  expect(history.plan('undo')?.board).toEqual(opening);
  const reopened = await reopen();
  expect(reopened.currentBoard).toEqual(next);
  expect(reopened.plan('undo')?.board).toEqual(opening);
});

it('journals each active input, including native undo and redo, without a duplicate on finish', async () => {
  const history = doc.history!.flush();
  let frame = history.currentFrame;
  for (const text of ['Part', 'Partial', 'Part', 'Partial']) {
    textEdit('typing', text);
    await doc.observe();
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(graph(text));
    expect(history.currentFrame).not.toBe(frame);
    frame = history.currentFrame;
  }

  expect(await doc.save()).toBe('saved');
  idle();
  expect(history.currentFrame).toBe(frame);
  textEdit('typing');
  expect(history.currentFrame).toBe(frame);
  expect(doc.dirty).toBe(false);
  expect(undoTarget()).toEqual(graph('Part'));
});

it('keeps save and read requests from adding input revisions', async () => {
  textEdit('typing', 'Before Save');
  const frame = doc.history!.frame;
  expect(await doc.save()).toBe('saved');
  await doc.observe();
  expect(doc.history!.frame).toBe(frame);
  expect(undoTarget()).toEqual(graph('Original'));
  textEdit('typing', 'After Save');
  textEdit('typing');
  expect(undoTarget()).toEqual(graph('Before Save'));
});

it('accepts a matching finish with a newer final board', async () => {
  textEdit('typing', 'Preview');
  const snap = doc.snapshot();
  doc.applyEditorUpdate({
    ...snap, generation: snap.generation + 1, active: true,
    board: graph('Final'), textEdit: { id: 'typing', phase: 'finish' },
  });
  await doc.observe();
  expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(graph('Final'));
  expect(undoTarget()).toEqual(graph('Preview'));
});

it('separates successive text sessions and ignores stale finish markers', () => {
  textEdit('first', 'First preview');
  textEdit('first', 'First edit');
  const stale = doc.snapshot();
  textEdit('second', 'Second preview');
  expect(undoTarget()).toEqual(graph('First edit'));
  doc.applyEditorUpdate({ ...stale, active: true, board: undefined, textEdit: { id: 'second', phase: 'finish' } });
  textEdit('first');
  doc.applyEditorUpdate({
    ...doc.snapshot(), generation: doc.snapshot().generation + 1, active: true,
    board: graph('Stale final board'), textEdit: { id: 'first', phase: 'finish' },
  });
  expect(doc.snapshot().board).toEqual(graph('Second preview'));
  expect(undoTarget()).toEqual(graph('First edit'));
  textEdit('second', 'Second edit');
  textEdit('second');
  expect(undoTarget()).toEqual(graph('Second preview'));
});

it('records a normal board transaction after the last input revision', () => {
  textEdit('typing', 'First preview');
  textEdit('typing', 'Latest text');
  commit('Normal transaction');
  expect(doc.history!.prepare('undo')).toEqual(graph('Latest text'));
  commit('Latest text');
  expect(undoTarget()).toEqual(graph('First preview'));
});

it('saves a text cancellation as a reversible change on the new branch', async () => {
  commit('Can redo');
  expect(doc.history!.prepare('undo')).toEqual(graph('Original'));
  commit('Original');
  const baseline = doc.history!.frame;
  textEdit('cancelled', 'Live preview');
  expect(await doc.save()).toBe('saved');
  textEdit('cancelled', 'Original');
  textEdit('cancelled');
  expect(await doc.save()).toBe('saved');
  expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(graph('Original'));
  expect(doc.history!.frame).not.toBe(baseline);
  expect(doc.history!.prepare('redo')).toBeUndefined();
  expect(doc.history!.prepare('undo')).toEqual(graph('Live preview'));
  commit('Live preview');
  expect(doc.history!.prepare('redo')).toEqual(graph('Original'));
});

it('recovers every saved active input after a crash-style reopen without an external marker', async () => {
  textEdit('typing', 'First preview');
  expect(await doc.save()).toBe('saved');
  textEdit('typing', 'Last saved preview');
  expect(await doc.save()).toBe('saved');
  expect(undoTarget()).toEqual(graph('First preview'));
  doc.history!.close();
  doc.history = undefined;
  doc.close();

  doc = new BoardFile(await readBoardFile(file), () => {});
  doc.history = new HistorySession(join(dir, 'profile'), file, doc.snapshot().board);
  expect(doc.snapshot().board).toEqual(graph('Last saved preview'));
  expect(doc.history.flush().list().map(version => version.kind)).toEqual(['initial']);
  expect(doc.history.prepare('undo')).toEqual(graph('First preview'));
  commit('First preview');
  expect(doc.history.prepare('undo')).toEqual(graph('Original'));
  commit('Original');
  expect(undoTarget()).toBeUndefined();
});

it('flushes a finished text edit during a paused rename', async () => {
  const resume = doc.pauseAutosave();
  textEdit('typing', 'Renamed text');
  textEdit('typing');
  idle();
  await doc.renameTo('renamed');
  resume();
  expect(JSON.parse(readFileSync(join(dir, 'renamed.whiteboard'), 'utf8'))).toEqual(graph('Renamed text'));
  expect(undoTarget()).toEqual(graph('Original'));
});

it('keeps an already journaled input on close when the editor cannot send a finish', async () => {
  textEdit('typing', 'Saved before close');
  await doc.observe();
  expect(doc.dirty).toBe(false);
  expect(undoTarget()).toEqual(graph('Original'));
  doc.close();

  doc = new BoardFile(await readBoardFile(file), () => {});
  doc.history = new HistorySession(join(dir, 'profile'), file, doc.snapshot().board);
  expect(doc.history.flush().list().map(version => version.kind)).toEqual(['initial']);
  expect(undoTarget()).toEqual(graph('Original'));
});

it('does not publish a paused preview when a dirty document is discarded on close', async () => {
  doc.history!.flush();
  const resume = doc.pauseAutosave();
  textEdit('typing', 'Discarded');
  doc.close();
  resume();

  doc = new BoardFile(await readBoardFile(file), () => {});
  doc.history = new HistorySession(join(dir, 'profile'), file, doc.snapshot().board);
  expect(doc.snapshot().board).toEqual(graph('Original'));
  expect(undoTarget()).toEqual(graph('Discarded'));
});

it('keeps the transient journal open when a local text edit rejects a crossed reload', async () => {
  const original = doc.snapshot();
  doc.history!.flush();
  writeFileSync(file, JSON.stringify(graph('External')));
  await doc.observe();
  const offered = doc.snapshot();
  doc.applyEditorUpdate({
    ...original, generation: 1, active: true, board: graph('Local preview'),
    textEdit: { id: 'typing', phase: 'update' },
  });
  doc.acknowledgeReload({ ...offered, accepted: false, generation: 1, active: true, board: graph('Local preview') });
  expect(doc.hasConflict).toBe(true);
  expect(undoTarget()).toEqual(graph('Original'));
  textEdit('typing', 'Local final');
  textEdit('typing');
  expect(undoTarget()).toEqual(graph('Local preview'));
  expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(graph('External'));
});

it('keeps edits in memory through a history storage failure and retries before updating board bytes', async () => {
  writeFileSync(join(dir, 'profile'), 'block profile directory');
  textEdit('typing', 'One'); textEdit('typing', 'Two'); textEdit('typing');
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
it('catches up when another window has journaled a newer edit before its autosave lands', async () => {
  const follower = doc.history!;
  follower.flush();
  const writer = new HistorySession(join(dir, 'profile'), file, doc.snapshot().board);
  try {
    writer.flush();
    writer.record(graph('Save A'), false);
    writer.record(graph('Save B'), false);
    for (const text of ['Save A', 'Save B']) {
      writeFileSync(file, serializeBoard(graph(text)));
      await doc.observe();
      doc.acknowledgeReload({ ...doc.snapshot(), accepted: true, active: false });
    }
    expect(follower.error).toBeNull();
    expect(follower.frame).toBe(writer.frame);
    expect(undoTarget()).toEqual(graph('Save A'));
    commit('My next change');
    expect(await doc.save()).toBe('saved');
    expect(undoTarget()).toEqual(graph('Save B'));
  } finally {
    writer.close();
  }
});

it.each(['copy', 'use-disk'])('can resolve an edit made while another process was ahead in shared history via %s', async choice => {
  const reader = doc.history!;
  reader.flush();
  const writer = new HistorySession(join(dir, 'profile'), file, doc.snapshot().board);
  try {
    writer.flush();
    writer.record(graph('Intermediate'), false);
    writer.record(graph('Latest'), false);
    writeFileSync(file, serializeBoard(graph('Intermediate')));
    await doc.observe();
    doc.acknowledgeReload({ ...doc.snapshot(), accepted: true, active: false });
    commit('My draft');
    writeFileSync(file, serializeBoard(graph('Latest')));
    await doc.observe();
    expect(doc.hasConflict).toBe(true);
    expect(await doc.save()).toBe('blocked');
    if (choice === 'copy') {
      const path = join(dir, 'Preserved.whiteboard');
      expect(await doc.saveTo(await captureDestination(path))).toBe('saved');
      expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual(graph('My draft'));
      expect(undoTarget()).toEqual(graph('Intermediate'));
    } else {
      expect(await doc.useDisk()).toBe(true);
      expect(doc.snapshot().board).toEqual(graph('Latest'));
      expect(reader.frame).toBe(writer.frame);
    }
    expect(reader.error).toBeNull();
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(graph('Latest'));
    expect(writer.flush().currentBoard).toEqual(graph('Latest'));
    commit('Following edit');
    expect(await doc.save()).toBe('saved');
  } finally {
    writer.close();
  }
});

it.each(['copy', 'use-disk'])('resolves an undo crossed by another writer via %s without changing their history', async choice => {
  const writer = new HistorySession(join(dir, 'profile'), file, doc.snapshot().board);
  try {
    doc.history!.flush();
    writer.flush();
    writer.record(graph('Shared'), false);
    writeFileSync(file, serializeBoard(graph('Shared')));
    await doc.observe();
    doc.acknowledgeReload({ ...doc.snapshot(), accepted: true, active: false });
    const undo = doc.history!.prepare('undo')!;
    writer.record(graph('Later'), false);
    const before = doc.snapshot();
    doc.applyEditorUpdate({ ...before, generation: before.generation + 1, active: false, board: undo });
    writeFileSync(file, serializeBoard(graph('Later')));
    await doc.observe();
    expect(doc.hasConflict).toBe(true);
    if (choice === 'copy') {
      const copy = join(dir, 'Undo copy.whiteboard');
      expect(await doc.saveTo(await captureDestination(copy))).toBe('saved');
      expect(JSON.parse(readFileSync(copy, 'utf8'))).toEqual(graph('Original'));
      expect(undoTarget()).toEqual(graph('Shared'));
    } else {
      expect(await doc.useDisk()).toBe(true);
      expect(doc.history!.frame).toBe(writer.frame);
    }
    expect(writer.flush().currentBoard).toEqual(graph('Later'));
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(graph('Later'));
    expect(doc.history!.error).toBeNull();
  } finally {
    writer.close();
  }
});

it.each(['Whiteboard', 'external editor'])('tracks successive subboard saves from %s without rewriting shared history', async author => {
  const nested = (text: string) => setSubboard(graph('Parent'), 'x', graph(text));
  await reopen(nested('Original'));
  const writer = new HistorySession(join(dir, 'profile'), file, doc.snapshot().board);
  try {
    writer.flush();
    for (const text of ['First', 'Second']) {
      if (author === 'Whiteboard') writer.record(nested(text), false);
      expect(writer.error).toBeNull();
      writeFileSync(file, serializeBoard(nested(text)));
      await doc.observe();
      doc.acknowledgeReload({ ...doc.snapshot(), accepted: true, active: false });
      expect(doc.history!.error).toBeNull();
      const child = doc.history!.scope(['x']);
      if (author === 'Whiteboard') expect(child.frame).toBe(writer.scope(['x']).frame);
      expect(child.prepare('undo')).toEqual(graph(text === 'First' ? 'Original' : 'First'));
      child.cancelPlan();
    }
  } finally {
    writer.close();
  }
});

it('does not rewind a shared subboard journal when the first observed save is already behind', async () => {
  const nested = (text: string) => setSubboard(graph('Parent'), 'x', graph(text));
  await reopen(nested('Initial'));
  const writer = new HistorySession(join(dir, 'profile'), file, doc.snapshot().board);
  try {
    writer.flush();
    const follow = async (text: string) => {
      writeFileSync(file, serializeBoard(nested(text)));
      await doc.observe();
      doc.acknowledgeReload({ ...doc.snapshot(), accepted: true, active: false });
    };
    writer.record(nested('First'), false);
    writer.record(nested('Second'), false);
    await follow('First');
    writer.record(nested('Third'), false);
    expect(writer.error).toBeNull();
    await follow('Third');
    expect(doc.history!.error).toBeNull();
    const child = doc.history!.scope(['x']);
    expect(child.frame).toBe(writer.scope(['x']).frame);
    expect(child.prepare('undo')).toEqual(graph('Second'));
  } finally {
    writer.close();
  }
});

it('seeds subboard undo in a saved copy from the local board while another writer is ahead', async () => {
  const nested = (text: string) => setSubboard(graph('Parent'), 'x', graph(text));
  await reopen(nested('Original'));
  const writer = new HistorySession(join(dir, 'profile'), file, doc.snapshot().board);
  try {
    writer.flush();
    writer.record(nested('Other draft'), false);
    const copy = join(dir, 'Copy.whiteboard');
    expect(await doc.saveTo(await captureDestination(copy))).toBe('saved');
    const state = doc.snapshot();
    doc.applyEditorUpdate({ ...state, generation: state.generation + 1, active: false, board: nested('Copy edit') });
    expect(await doc.save()).toBe('saved');
    expect(doc.history!.scope(['x']).prepare('undo')).toEqual(graph('Original'));
    expect(writer.scope(['x']).flush().currentBoard).toEqual(graph('Other draft'));
  } finally {
    writer.close();
  }
});

it('retains the first undo step for a subboard changed while the file was closed', async () => {
  const nested = (text: string) => setSubboard(graph('Parent'), 'x', graph(text));
  await reopen(nested('Before closing'));
  doc.history!.scope(['x']).flush();
  await reopen(nested('Offline edit'));
  writeFileSync(file, serializeBoard(nested('Live edit')));
  await doc.observe();
  doc.acknowledgeReload({ ...doc.snapshot(), accepted: true, active: false });
  expect(doc.history!.scope(['x']).prepare('undo')).toEqual(graph('Offline edit'));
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

it.each(['named', 'untitled'])('recovers independent history with detached boards for a %s document', (kind) => {
  const profile = join(dir, 'scoped');
  const path = kind === 'named' ? file : null;
  const childPath = ['x'];
  const initial = setSubboard(graph('Parent'), 'x', graph('Child'));
  const original = new HistorySession(profile, path, initial);
  const detached = setBoardAtPath(initial, [], emptyBoard());
  original.record(detached, false);
  const edited = setBoardAtPath(detached, childPath, graph('Latest child'));
  original.record(edited, false);
  original.scope(childPath).flush().named('Child version');
  const saved = parseBoard(serializeBoard(edited));
  const identity = path ? undefined : original.prepareRecovery(saved);
  if (identity) original.retainForWorkspace(identity);
  original.close();

  const recovered = new HistorySession(profile, path, saved,
    identity && checkedUntitledHistory(JSON.parse(JSON.stringify(identity)), identity.document));
  try {
    let restored = identity ? recovered.recoverBoard() : saved;
    const journal = recovered.scope(childPath).flush();
    expect(journal.list().map(marker => marker.name)).toContain('Child version');
    expect(recovered.flush().list().map(marker => marker.name)).not.toContain('Child version');
    restored = setBoardAtPath(restored, [], recovered.prepare('undo')!);
    recovered.record(restored, false);
    expect(restored.boxes.x.text).toBe('Parent');
    expect(boardAtPath(restored, childPath)).toEqual(graph('Latest child'));
    expect(recovered.prepare('undo')).toBeUndefined();
    restored = setBoardAtPath(restored, childPath, recovered.scope(childPath).prepare('undo')!);
    recovered.record(restored, false);
    expect(boardAtPath(restored, childPath)).toEqual(graph('Child'));
    expect(recovered.prepare('redo')).toEqual(emptyBoard());
    recovered.cancelPlan();
    expect(recovered.scope(childPath).prepare('redo')).toEqual(graph('Latest child'));
  } finally {
    recovered.close();
  }
});

it.each(['bind', 'movePath'] as const)('keeps an unopened child journal when changing the file with %s', (action) => {
  const profile = join(dir, 'relocate');
  const path = ['x'];
  const board = graph('Parent');
  const original = new HistorySession(profile, file, board);
  original.scope(path).flush().named('Child version');
  original.close();

  const renamed = join(dir, 'destination.whiteboard');
  const session = new HistorySession(profile, file, board);
  session.flush();
  session[action](renamed);
  session.flush();
  session.close();

  const destination = new HistorySession(profile, renamed, board);
  try {
    expect(destination.scope(path).flush().list().map(marker => marker.name)).toContain('Child version');
  } finally {
    destination.close();
  }
});
