import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { BoardFile, captureDestination, readBoardFile, TargetChanged } from '../../src/main/board-file';
import { BoardHistory } from '../../src/main/board-history';
import { HistorySession } from '../../src/main/history-session';
import type { Board, LegacyBoard } from '../../src/shared/board';
import { migrateLegacyBoard } from '../../src/shared/board-topology';
import { boardAtPath, setBoardAtPath } from '../../src/shared/subboard';

const cycle: LegacyBoard = {
  schemaVersion: 1,
  boxes: { a: { x: 0, y: 0, text: 'A' }, b: { x: 10, y: 0, text: 'B' }, c: { x: 20, y: 0, text: 'C' } },
  arrows: { ab: { from: 'a', to: 'b' }, bc: { from: 'b', to: 'c' }, ca: { from: 'c', to: 'a' } },
};
const updateA = <T extends Board>(board: T, text: string): T =>
  ({ ...board, boxes: { ...board.boxes, a: { ...board.boxes.a, text } } });
let dir: string;
let file: string;
let profile: string;
let handles: { close(): void }[];

beforeEach(async () => {
  dir = await realpath(await mkdtemp(join(tmpdir(), 'wb-history-version-')));
  file = join(dir, 'source.whiteboard');
  profile = join(dir, 'history');
  handles = [];
  await writeFile(file, JSON.stringify(cycle));
});

afterEach(async () => {
  for (const handle of handles.reverse()) handle.close();
  await rm(dir, { recursive: true, force: true });
});

function legacyHistory() {
  const history = new BoardHistory(profile, file, cycle);
  handles.push(history);
  return history;
}

async function activate() {
  const result = await BoardFile.activateLegacy(await readBoardFile(file), profile, () => {});
  handles.push(result.document);
  return result;
}

it('starts a parentless v2 baseline and preserves legacy frames, frozen previews and aliases', () => {
  const source = legacyHistory();
  source.named('Before fork');
  const prior = source.list()[0];
  const legacyFile = join(dir, 'legacy.whiteboard');
  source.bind(legacyFile);
  const marker = source.version(prior.id)!;
  const db = new DatabaseSync(join(profile, 'board-history.sqlite'));
  handles.push(db);
  const legacyTrack = db.prepare('SELECT id FROM track WHERE path=?').get(legacyFile)!.id;
  const pose = deflateRawSync(Buffer.from(JSON.stringify({ a: { ...cycle.boxes.a, x: 51 } })));
  db.prepare('UPDATE marker SET pose=? WHERE id=?').run(pose, marker.id);
  const legacyRows = () => ({
    track: db.prepare('SELECT * FROM track WHERE id=?').get(legacyTrack),
    frames: db.prepare('SELECT * FROM frame WHERE owner=?').all(legacyTrack),
    markers: db.prepare('SELECT * FROM marker WHERE track=? ORDER BY id').all(legacyTrack),
    aliases: db.prepare('SELECT * FROM marker_alias WHERE track=? ORDER BY prior').all(legacyTrack),
  });
  const frames = db.prepare('SELECT id,owner,parent,distance,data FROM frame ORDER BY id').all();
  const saved = legacyRows();
  const active = migrateLegacyBoard(cycle).board;
  const history = new HistorySession(profile, legacyFile, active);
  handles.push(history);
  const store = history.flush();
  const baseline = db.prepare('SELECT parent,distance,data FROM frame WHERE id=?').get(store.currentFrame)!;
  expect(baseline).toMatchObject({ parent: null, distance: 0 });
  expect(JSON.parse(inflateRawSync(baseline.data as Uint8Array).toString())).toEqual(active);
  expect(store.plan('undo')).toBeNull();
  expect(store.version(prior.id)).toMatchObject({ frame: marker.frame, name: marker.name });
  expect(store.preview(prior.id)).toMatchObject({ schemaVersion: 1, arrows: cycle.arrows, boxes: { a: { x: 51 } } });

  const editable = history.editableVersion(prior.id).board;
  expect(editable).toMatchObject({ schemaVersion: 2, boxes: { a: { x: 51 } } });
  expect(editable.arrows.ca).toBeUndefined();
  expect(() => store.record(cycle)).toThrow(/different whiteboard format/);
  history.record(editable, false);
  expect(store.plan('undo')?.board).toEqual(active);
  expect(legacyRows()).toEqual(saved);
  const legacyReader = new BoardHistory(profile, legacyFile, cycle);
  handles.push(legacyReader);
  expect(legacyReader.preview(prior.id)).toEqual(store.preview(prior.id));

  history.bind(join(dir, 'active-copy.whiteboard'));
  const renamed = join(dir, 'active-renamed.whiteboard');
  history.movePath(renamed);
  const reopened = new BoardHistory(profile, renamed, editable);
  handles.push(reopened);
  expect(reopened.preview(prior.id)).toEqual(legacyReader.preview(prior.id));
  expect(reopened.plan('undo')?.board).toEqual(active);
  expect(legacyRows()).toEqual(saved);
  const readFrame = db.prepare('SELECT id,owner,parent,distance,data FROM frame WHERE id=?');
  expect(frames.map(frame => readFrame.get(frame.id))).toEqual(frames);
});

it('keeps per-scope Undo through untitled recovery, binding and rename', () => {
  const root = migrateLegacyBoard({ ...cycle, boxes: { ...cycle.boxes, a: { ...cycle.boxes.a, subboard: cycle } } }).board;
  const history = new HistorySession(profile, null, root);
  handles.push(history);
  const changed = setBoardAtPath(updateA(root, 'outer'), ['a'], updateA(boardAtPath(root, ['a']), 'child'));
  history.record(changed, false);
  const identity = history.prepareRecovery(changed);
  history.retainForWorkspace(identity);
  history.close();

  const restored = new HistorySession(profile, null, changed, identity);
  handles.push(restored);
  expect(restored.recoverBoard()).toEqual(changed);
  expect(restored.prepare('undo')).toMatchObject({ schemaVersion: 2, boxes: { a: { text: 'A' } } });
  expect(restored.scope(['a']).prepare('undo')).toEqual(boardAtPath(root, ['a']));
  restored.cancelPlan();
  restored.bind(file);
  const renamed = join(dir, 'recovered.whiteboard');
  restored.movePath(renamed);
  restored.close();
  const reopened = new HistorySession(profile, renamed, changed);
  handles.push(reopened);
  expect(reopened.scope(['a']).prepare('undo')).toEqual(boardAtPath(root, ['a']));
  expect(reopened.prepare('undo')).toMatchObject({ boxes: { a: { text: 'A' } } });
});

it('backs up exact source bytes and WAL history before allowing an in-place save', async () => {
  legacyHistory().named('Latest WAL marker');
  const bytes = await readFile(file);
  const { document, backup, removedEdges } = await activate();
  expect(removedEdges).toContainEqual({ scopePath: [], arrowId: 'ca', reason: 'cycle' });
  expect(document.snapshot().board.schemaVersion).toBe(2);
  expect(document.dirty).toBe(false);
  expect(await readFile(file)).toEqual(bytes);
  expect(await readFile(backup.boardFile)).toEqual(bytes);
  const receipt = JSON.parse(await readFile(join(dirname(backup.boardFile), 'receipt.json'), 'utf8'));
  expect(receipt).toEqual(backup);
  const snapshot = new DatabaseSync(backup.historyFile, { readOnly: true });
  handles.push(snapshot);
  expect(snapshot.prepare("SELECT name FROM marker WHERE name='Latest WAL marker'").get()).toBeDefined();
  expect(snapshot.prepare("SELECT path FROM track WHERE path LIKE 'v2:%'").all()).toEqual([]);

  const state = document.snapshot();
  document.applyEditorUpdate({ ...state, active: false, generation: state.generation + 1, board: cycle });
  expect(document.snapshot()).toEqual(state);
  expect(await document.save()).toBe('saved');
  const v2 = await readBoardFile(file);
  expect(v2.revision.board.schemaVersion).toBe(2);
  expect(await readFile(backup.boardFile)).toEqual(bytes);
  expect(() => new BoardFile(v2, () => {})).toThrow(/unavailable/);
  expect(() => new BoardFile(null, () => {}, document.snapshot().board)).toThrow(/unavailable/);
});

it('blocks a backup failure or changed source and leaves disk bytes intact', async () => {
  const source = await readBoardFile(file);
  const blocked = join(dir, 'not-a-directory');
  await writeFile(blocked, '');
  await expect(BoardFile.activateLegacy(source, blocked, () => {})).rejects.toThrow();
  expect(await readFile(file, 'utf8')).toBe(JSON.stringify(cycle));
  await writeFile(file, JSON.stringify(updateA(cycle, 'New raw file')));
  await expect(BoardFile.activateLegacy(source, profile, () => {})).rejects.toBeInstanceOf(TargetChanged);

  const { document } = await activate();
  const replacement = JSON.stringify(updateA(cycle, 'External change during migration'));
  await writeFile(file, replacement);
  expect(await document.save()).toBe('blocked');
  expect(await document.useDisk()).toBe(false);
  expect(document.snapshot().board.schemaVersion).toBe(2);
  expect(await readFile(file, 'utf8')).toBe(replacement);
  const destination = await captureDestination(join(dir, 'saved-as.whiteboard'));
  expect(await document.saveTo(destination)).toBe('saved');
  expect((await readBoardFile(destination.path)).revision.board.schemaVersion).toBe(2);
  expect(await readFile(file, 'utf8')).toBe(replacement);
});

it('copies named legacy subboard markers as part of the active document baseline and Save As', async () => {
  const root: LegacyBoard = { ...cycle, boxes: { ...cycle.boxes, a: { ...cycle.boxes.a, subboard: cycle } } };
  await writeFile(file, JSON.stringify(root));
  const legacy = new HistorySession(profile, file, root);
  handles.push(legacy);
  const originalScope = legacy.scope(['a']).flush();
  originalScope.named('Legacy nested marker');
  const marker = originalScope.list()[0];

  const { document } = await activate();
  const active = document.history!;
  const scope = active.scope(['a']);
  expect(scope.flush().preview(marker.id)).toEqual(cycle);
  expect(scope.prepare('undo')).toBeUndefined();
  const snapshot = document.snapshot();
  const newChild = updateA(boardAtPath(snapshot.board, ['a']), 'editing the nested scope');
  const edited = setBoardAtPath(snapshot.board, ['a'], newChild);
  const resume = document.pauseAutosave();
  document.applyEditorUpdate({ ...snapshot, active: false, generation: snapshot.generation + 1, board: edited });
  expect(active.prepare('undo')).toBeUndefined();
  expect(scope.prepare('undo')).toEqual(boardAtPath(snapshot.board, ['a']));
  active.cancelPlan();

  const copied = await captureDestination(join(dir, 'copy.whiteboard'));
  expect(await document.saveTo(copied)).toBe('saved');
  resume();
  await document.renameTo('renamed');
  const saved = await readBoardFile(document.currentPath!);
  const reopened = new HistorySession(profile, saved.path, saved.revision.board);
  handles.push(reopened);
  expect(reopened.scope(['a']).flush().preview(marker.id)).toEqual(cycle);
  expect(reopened.scope(['a']).prepare('undo')).toEqual(boardAtPath(snapshot.board, ['a']));
  expect((await readBoardFile(file)).revision.board).toEqual(root);
});

it.each(['named', 'untitled'])('keeps overwritten legacy root and scoped previews after %s Save As and reopen', async origin => {
  const legacyOrigin = join(dir, 'legacy-origin.whiteboard');
  const destination = join(dir, 'legacy-destination.whiteboard');
  const legacyRoot: LegacyBoard = { ...cycle, boxes: { ...cycle.boxes, a: { ...cycle.boxes.a, subboard: cycle } } };
  const legacy = new HistorySession(profile, legacyOrigin, legacyRoot);
  handles.push(legacy);
  const rootHistory = legacy.flush();
  const childHistory = legacy.scope(['a']).flush();
  rootHistory.named('Legacy root');
  childHistory.named('Legacy child');
  const rootPrior = rootHistory.list().find(marker => marker.name === 'Legacy root')!;
  const childPrior = childHistory.list().find(marker => marker.name === 'Legacy child')!;
  legacy.bind(destination);
  const rootMarker = rootHistory.version(rootPrior.id)!;
  const childMarker = childHistory.version(childPrior.id)!;
  legacy.close();

  const db = new DatabaseSync(join(profile, 'board-history.sqlite'));
  handles.push(db);
  const pose = (x: number) => deflateRawSync(Buffer.from(JSON.stringify({ a: { ...cycle.boxes.a, x } })));
  db.prepare('UPDATE marker SET pose=? WHERE id=?').run(pose(51), rootMarker.id);
  db.prepare('UPDATE marker SET pose=? WHERE id=?').run(pose(52), childMarker.id);
  const rootTrack = db.prepare('SELECT id,cursor FROM track WHERE path=?').get(destination)!;
  db.prepare('INSERT INTO pose(track,frame,data) VALUES(?,?,?)').run(rootTrack.id, rootTrack.cursor, pose(71));
  const readLegacy = Object.fromEntries(
    ['track', 'frame', 'marker', 'marker_alias', 'pose', 'redo', 'recovery'].map(table => [
      table, db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all(),
    ]),
  );

  const board = migrateLegacyBoard(updateA(cycle, 'Active source')).board;
  const active = new HistorySession(profile, origin === 'named' ? file : null, board);
  handles.push(active);
  if (origin === 'named') {
    active.flush().named('Active source marker');
  }
  await writeFile(destination, JSON.stringify(board));
  active.bind(destination);
  active.close();

  const saved = await readBoardFile(destination);
  const reopened = new HistorySession(profile, saved.path, saved.revision.board);
  handles.push(reopened);
  const root = reopened.flush();
  const nested = reopened.scope(['a']).flush();
  for (const id of [rootPrior.id, rootMarker.id]) {
    expect(root.version(id)?.frame).toBe(rootMarker.frame);
    expect(root.preview(id)).toMatchObject({ schemaVersion: 1, arrows: cycle.arrows, boxes: { a: { x: 51 } } });
  }
  for (const id of [childPrior.id, childMarker.id]) {
    expect(nested.version(id)?.frame).toBe(childMarker.frame);
    expect(nested.preview(id)).toMatchObject({ schemaVersion: 1, arrows: cycle.arrows, boxes: { a: { x: 52 } } });
  }
  const previous = root.list().find(marker => marker.name === 'Before replacement')!;
  expect(root.preview(previous.id)).toMatchObject({ schemaVersion: 1, boxes: { a: { x: 71 } } });
  if (origin === 'named') expect(root.list().some(marker => marker.name === 'Active source marker')).toBe(true);
  expect(root.currentBoard).toEqual(board);
  expect(root.plan('undo')).toBeNull();
  expect(nested.plan('undo')).toBeNull();
  for (const [table, rows] of Object.entries(readLegacy)) {
    expect(db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all().slice(0, rows.length)).toEqual(rows);
  }
});

it('accepts a v2 replacement while pending migration and fences a crossed reload without reverting editor format', async () => {
  const { document } = await activate();
  const previous = document.snapshot();
  const external = updateA(migrateLegacyBoard(cycle).board, 'Active external file');
  await writeFile(file, JSON.stringify(external));
  await document.observe();
  const next = document.snapshot();
  expect(next.board).toEqual(external);
  expect(next.loadKind).toBe('external');
  document.acknowledgeReload({
    token: next.token, revision: next.revision, generation: previous.generation,
    activityVersion: previous.activityVersion, active: false, accepted: false,
  });
  expect(document.snapshot().board).toEqual(previous.board);
  expect(document.hasConflict).toBe(true);
  expect(await document.useDisk()).toBe(true);
  expect(document.snapshot().board).toEqual(external);

  await writeFile(file, JSON.stringify(cycle));
  expect(await document.useDisk()).toBe(false);
  expect(document.snapshot().board).toEqual(external);
  expect(await document.save()).toBe('blocked');
  expect((await readBoardFile(file)).revision.board.schemaVersion).toBe(1);
});
