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
    expect(parseBoard(readFileSync(file, 'utf8'))).toEqual(graph(text));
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
  expect(parseBoard(readFileSync(file, 'utf8'))).toEqual(graph('Final'));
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
  expect(parseBoard(readFileSync(file, 'utf8'))).toEqual(graph('Original'));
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
  expect(parseBoard(readFileSync(join(dir, 'renamed.whiteboard'), 'utf8'))).toEqual(graph('Renamed text'));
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

it('undoes an outside edit, saves the undo and merges a later edit from that saved base', async () => {
  doc.history!.flush();
  textEdit('typing', 'Original mine');
  await doc.save();
  const stale = JSON.parse(readFileSync(file, 'utf8'));
  stale.boxes.x.text = 'Outside Original mine';
  writeFileSync(file, JSON.stringify(stale));
  await doc.observe();
  expect(doc.snapshot().board).toEqual(graph('Outside Original mine'));
  textEdit('typing');
  idle();
  const undo = doc.history!.prepare('undo')!;
  expect(undo).toEqual(graph('Original mine'));
  commit(undo.boxes.x.text);
  expect(await doc.save()).toBe('saved');
  expect(doc.history!.prepare('redo')).toEqual(graph('Outside Original mine'));
  doc.history!.cancelPlan();
  const next = JSON.parse(readFileSync(file, 'utf8'));
  next.boxes.x.text = 'Original mine again';
  writeFileSync(file, JSON.stringify(next));
  await doc.observe();
  expect(doc.snapshot()).toMatchObject({ diskIssue: null, board: graph('Original mine again') });
  expect(undoTarget()).toEqual(graph('Original mine'));
});

it('keeps edits in memory through a history storage failure and retries before updating board bytes', async () => {
  writeFileSync(join(dir, 'profile'), 'block profile directory');
  textEdit('typing', 'One'); textEdit('typing', 'Two'); textEdit('typing');
  expect(await doc.save()).toBe('failed');
  expect(doc.snapshot().saveError).toContain('history');
  expect(parseBoard(readFileSync(file,'utf8'))).toEqual(graph('Original'));
  unlinkSync(join(dir, 'profile')); mkdirSync(join(dir, 'profile'));
  expect(await doc.retry()).toBe('saved');
  expect(parseBoard(readFileSync(file,'utf8'))).toEqual(graph('Two'));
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

it.each(['edit', 'undo'])('merges a local %s crossed by another process sharing history', async action => {
  const writer = new HistorySession(join(dir, 'profile'), file, doc.snapshot().board);
  try {
    doc.history!.flush();
    writer.flush();
    writer.record(graph('Shared'), false);
    writeFileSync(file, serializeBoard(graph('Shared')));
    await doc.observe();
    const local = action === 'undo' ? doc.history!.prepare('undo')!.boxes.x.text : 'Mine';
    writer.record(graph('Later'), false);
    const resume = doc.pauseAutosave();
    commit(local);
    writeFileSync(file, serializeBoard(graph('Later')));
    await doc.observe();
    resume();
    expect(await doc.save()).toBe('saved');
    const combined = graph(local + '\nLater');
    expect(doc.snapshot()).toMatchObject({ diskIssue: null, saveError: null, board: combined });
    expect(parseBoard(readFileSync(file, 'utf8'))).toEqual(combined);
    expect(undoTarget()).toEqual(graph(local));
    expect(doc.history!.error).toBeNull();
    writer.record(combined, true);
    expect(writer.frame).toBe(doc.history!.frame);
  } finally { writer.close(); }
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

it('skips an already-visible undo target when a peer stops before publishing its newest frame', async () => {
  const writer = new HistorySession(join(dir, 'profile'), file, doc.snapshot().board);
  doc.history!.flush();
  writer.flush();
  writer.record(graph('Visible'), false);
  writer.record(graph('Pending'), false);
  writer.close();
  writeFileSync(file, serializeBoard(graph('Visible')));
  await doc.observe();
  expect(doc.snapshot().board).toEqual(graph('Visible'));
  const target = doc.history!.prepare('undo')!;
  expect(target).toEqual(graph('Original'));
  commit(target.boxes.x.text);
  expect(doc.history!.prepare('redo')).toEqual(graph('Visible'));
});

it('renames a shared history while another writer is ahead without wedging further saves', async () => {
  const writer = new HistorySession(join(dir, 'profile'), file, doc.snapshot().board);
  doc.history!.flush();
  writer.flush();
  writer.record(graph('Pending'), false);
  await doc.renameTo('Renamed');
  expect(doc.history!.error).toBeNull();
  commit('Continued edit');
  expect(await doc.save()).toBe('saved');
  expect(parseBoard(readFileSync(join(dir, 'Renamed.whiteboard'), 'utf8'))).toEqual(graph('Continued edit'));
  expect(undoTarget()).toEqual(graph('Original'));
  writer.close();
});

it('preserves a recovery copy after another instance moves the history track', async () => {
  const writer = new HistorySession(join(dir, 'profile'), file, doc.snapshot().board);
  doc.history!.flush();
  writer.flush();
  writer.movePath(join(dir, 'Elsewhere.whiteboard'));
  writer.close();
  unlinkSync(file);
  await doc.observe();
  commit('Keep this draft');
  const destination = join(dir, 'Recovery.whiteboard');
  expect(await doc.saveTo(await captureDestination(destination))).toBe('saved');
  expect(parseBoard(readFileSync(destination, 'utf8'))).toEqual(graph('Keep this draft'));
  expect(undoTarget()).toEqual(graph('Original'));
});

it('retains the first undo step for a subboard changed while the file was closed', async () => {
  const nested = (text: string) => setSubboard(graph('Parent'), 'x', graph(text));
  await reopen(nested('Before closing'));
  doc.history!.scope(['x']).flush();
  await reopen(nested('Offline edit'));
  writeFileSync(file, serializeBoard(nested('Live edit')));
  await doc.observe();
  expect(doc.history!.scope(['x']).prepare('undo')).toEqual(graph('Offline edit'));
});

it('records outside changes once, even when several windows receive the same reload', async () => {
  doc.history!.flush();
  for (const text of ['Outside', 'Racing']) {
    writeFileSync(file, JSON.stringify(graph(text)));
    await doc.observe();
    await doc.observe();
  }
  expect(doc.history!.prepare('undo')).toEqual(graph('Outside'));
  expect(doc.history!.flush().list().filter(marker => marker.kind === 'external')).toHaveLength(2);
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
