import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { deflateRawSync } from 'node:zlib';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { BoardFile, readBoardFile } from '../../src/main/board-file';
import { HistorySession } from '../../src/main/history-session';
import { findNamedLayoutRecovery, pendingLayoutWorkspace } from '../../src/main/layout-recovery';
import { migrateLegacyBoard } from '../../src/shared/board-topology';
import { serializeBoard, type ActiveBoard, type LegacyBoard } from '../../src/shared/board';
import type { ActionAck, ActionRequest, EditorTransactionRequest, PoseAck, SaveTarget } from '../../src/shared/ipc';
import { firstPane } from '../../src/shared/pane-layout';
import { boardAtPath } from '../../src/shared/subboard';

let dir: string;
let path: string;
let profile: string;
let database: DatabaseSync;
let document: BoardFile;
let reopened: BoardFile | undefined;
const initial: ActiveBoard = { schemaVersion: 2, boxes: { a: { x: 0, y: 0, text: 'Initial' } }, arrows: {} };
const layout = { epoch: 'epoch', transactionId: 'release' };
const changed = (text: string): ActiveBoard => ({ ...initial, boxes: { a: { ...initial.boxes.a, text } } });

beforeEach(async () => {
  dir = await realpath(await mkdtemp(join(tmpdir(), 'wb-managed-layout-')));
  path = join(dir, 'fixture.whiteboard');
  profile = join(dir, 'history');
  await writeFile(path, serializeBoard(initial));
  document = (await BoardFile.reopenManaged(await readBoardFile(path), profile, () => {})).document;
  database = new DatabaseSync(join(profile, 'board-history.sqlite'));
});

afterEach(async () => {
  database.close();
  reopened?.close();
  reopened = undefined;
  document.close();
  await rm(dir, { recursive: true, force: true });
});

function base(requestId: string, source = document) {
  const { token, revision, generation, activityVersion } = source.snapshot();
  return { token, requestId, expected: { revision, generation }, activityVersion, active: false };
}

function action(requestId: string, board: ActiveBoard, source = document): ActionRequest {
  return { ...base(requestId, source), kind: 'action', path: [], board, layout };
}

async function release(board = changed('Release')) {
  const result = await document.applyTransaction(action('release-action', board));
  expect(result).toMatchObject({ status: 'accepted', changed: true });
  return result as ActionAck & { changed: true };
}

function durability(target: SaveTarget, source = document) {
  return source.awaitDurability({ requestId: 'durability-' + target.checkpointId, target });
}

async function reopen() {
  document.close();
  reopened = (await BoardFile.reopenManaged(await readBoardFile(path), profile, () => {})).document;
  return reopened;
}

it('replays lost action and pose acknowledgements before the head fence and persists cumulative exact geometry', async () => {
  const first = action('first', changed('Release'));
  const releaseAck = await document.applyTransaction(first) as ActionAck & { changed: true };
  expect(releaseAck.binding).toBeDefined();
  const pose: EditorTransactionRequest = { ...base('pose-one'), kind: 'layoutPose', binding: releaseAck.binding!,
    sequence: 1, positions: { a: { x: 35, y: 10 } } };
  const firstPose = await document.applyTransaction(pose) as PoseAck;
  expect(firstPose.changed).toBe(true);
  const secondPose = await document.applyTransaction({ ...pose, ...base('pose-two'), sequence: 2, positions: {} }) as PoseAck;
  expect(secondPose.changed).toBe(true);
  expect(await document.applyTransaction(first)).toEqual(releaseAck);
  expect(await document.applyTransaction(pose)).toEqual(firstPose);
  expect(await document.applyTransaction({ ...first, board: changed('Other contents') })).toMatchObject({ code: 'request-mismatch' });
  expect(await document.applyTransaction({ ...pose, ...base('stale-sequence'), sequence: 1 })).toMatchObject({ code: 'sequence' });
  expect(await durability(releaseAck.save)).toMatchObject({ status: 'durable' });
  expect(await durability(firstPose.save)).toMatchObject({ status: 'durable' });
  expect(await durability(secondPose.save)).toMatchObject({ status: 'durable' });
  expect(await durability(secondPose.save)).toEqual(await durability(secondPose.save));
  expect((await readBoardFile(path)).revision.board).toEqual(changed('Release'));
  const history = document.history!.flush();
  expect(history.currentFrame).toBe(releaseAck.binding!.frame);
  expect(history.plan('undo')?.board).toEqual(initial);
});

it('rolls back history on a failed acknowledgement insert and preserves request identity for retry', async () => {
  const initialFrame = document.history!.frame;
  const request = action('held-request', changed('Retry this'));
  database.exec(`CREATE TRIGGER fail_request BEFORE INSERT ON layout_request BEGIN SELECT RAISE(ABORT,'ack fault'); END`);
  expect(await document.applyTransaction(request)).toMatchObject({ code: 'history-failed', retry: 'same-request' });
  expect(document.snapshot().board).toEqual(initial);
  expect(document.history!.frame).toBe(initialFrame);
  expect(await document.applyTransaction({ ...request, board: changed('Other') })).toMatchObject({ code: 'request-mismatch' });
  database.exec('DROP TRIGGER fail_request');
  const result = await document.applyTransaction(request) as ActionAck;
  expect(result).toMatchObject({ status: 'accepted', changed: true });
  expect(await durability(result.save)).toMatchObject({ status: 'durable' });
  expect((await readBoardFile(path)).revision.board).toEqual(changed('Retry this'));
});

it.each(['before replacement', 'after replacement'])('recovers a crash cut %s without appending a disk-history frame', async cut => {
  const column = cut === 'before replacement' ? 'target_digest' : 'receipt';
  database.exec(`CREATE TRIGGER fail_save BEFORE UPDATE OF ${column} ON layout_checkpoint
    BEGIN SELECT RAISE(ABORT,'save journal fault'); END`);
  const actionAck = await release();
  expect(await durability(actionAck.save)).toMatchObject({ status: 'failed', retryable: true });
  const raw = (await readBoardFile(path)).revision;
  expect(raw.board).toEqual(cut === 'before replacement' ? initial : changed('Release'));
  expect(findNamedLayoutRecovery(profile, path, raw.digest)).toMatchObject({ safePredecessor: true });
  expect(pendingLayoutWorkspace(profile, {
    version: 1, layout: { root: firstPane, active: 'main', panes: [{ id: 'main', document: 'saved', kind: 'board' }] },
    documents: [{ id: 'saved', path, boardFormat: 2 }],
  }).pending).toBe(true);
  database.exec('DROP TRIGGER fail_save');
  const recovered = await reopen();
  expect(recovered.snapshot().board).toEqual(changed('Release'));
  expect((await readBoardFile(path)).revision.board).toEqual(changed('Release'));
  expect(recovered.history!.frame).toBe(actionAck.binding!.frame);
  expect(recovered.history!.flush().binding(actionAck.save.token, layout)?.sealed).toBe(true);
  expect(recovered.history!.flush().checkpointRecord(actionAck.save.checkpointId)?.receipt).toBeTruthy();
});

it('preserves unrelated disk bytes and the accepted journal until Use Disk explicitly resolves the recovery', async () => {
  database.exec(`CREATE TRIGGER fail_save BEFORE UPDATE OF target_digest ON layout_checkpoint
    BEGIN SELECT RAISE(ABORT,'staging fault'); END`);
  const actionAck = await release();
  expect(await durability(actionAck.save)).toMatchObject({ status: 'failed' });
  database.exec('DROP TRIGGER fail_save');
  const outside = serializeBoard(changed('External replacement'));
  await writeFile(path, outside);
  const recovered = await reopen();
  expect(recovered.snapshot()).toMatchObject({ board: changed('Release'), diskIssue: { kind: 'conflict' } });
  expect(await recovered.save()).toBe('failed');
  expect(await readFile(path, 'utf8')).toBe(outside);
  expect(await recovered.useDisk()).toBe(true);
  expect(recovered.snapshot().board).toEqual(changed('External replacement'));
  expect(findNamedLayoutRecovery(profile, path, (await readBoardFile(path)).revision.digest)).toBeUndefined();
});

it('retains an acknowledged untitled document and scoped pose before a workspace snapshot exists', async () => {
  const untitled = BoardFile.openActive(null, () => {});
  untitled.history = new HistorySession(profile, null, untitled.snapshot().board);
  untitled.enableManagedLayout(profile);
  const nested: ActiveBoard = { ...initial, boxes: { a: { ...initial.boxes.a, subboard: changed('Nested') } } };
  const root = await untitled.applyTransaction(action('untitled-root', nested, untitled)) as ActionAck;
  expect(root.status).toBe('accepted');
  const child = await untitled.applyTransaction({ ...base('nested-release', untitled), kind: 'action', path: ['a'],
    board: changed('Nested release'), layout: { epoch: 'child', transactionId: 'release' } }) as ActionAck & { changed: true };
  const pose = await untitled.applyTransaction({ ...base('nested-pose', untitled), kind: 'layoutPose',
    binding: child.binding!, sequence: 1, positions: { a: { x: 35, y: 14 } } }) as PoseAck;
  expect(await durability(pose.save, untitled)).toMatchObject({ status: 'durable', storage: 'untitled-recovery' });
  const expected = untitled.snapshot().board;
  const track = untitled.history.flush().currentTrack;
  untitled.history.close();
  expect(pendingLayoutWorkspace(profile).pending).toBe(true);
  const [recovered] = BoardFile.recoverManagedUntitled(profile, () => {});
  try {
    expect(recovered.snapshot().board).toEqual(expected);
    expect(recovered.history!.flush().currentTrack).toBe(track);
    expect(recovered.history!.scope(['a']).flush().currentFrame).toBe(child.binding!.frame);
    expect(boardAtPath(recovered.snapshot().board, ['a']).boxes.a).toEqual({ x: 35, y: 14, text: 'Nested release' });
    expect(recovered.history!.flush().binding(untitled.token, child.binding!)?.sealed).toBe(true);
  } finally { recovered.close(); }
  expect(pendingLayoutWorkspace(profile).pending).toBe(false);
});

it('resolves a rejected external revision without consuming or collapsing ordered text updates', async () => {
  const saved = serializeBoard(changed('An unrelated file'));
  await writeFile(path, saved);
  await document.observe();
  const external = document.snapshot();
  expect(external.board).toEqual(changed('An unrelated file'));
  const text = { id: 'draft', phase: 'update' as const };
  const blocked = { ...action('blocked-update', changed('Draft one')), layout: undefined, textEdit: text };
  expect(await document.applyTransaction(blocked)).toMatchObject({ code: 'reload-pending', retry: 'resolve-head' });
  const reply = await document.applyTransaction({ ...base('reject-reload'), kind: 'reloadResolution', acceptExternal: false });
  expect(reply).toMatchObject({ status: 'accepted', kind: 'reloadResolution' });
  expect(document.snapshot().board).toEqual(initial);
  expect(document.snapshot().diskIssue?.kind).toBe('conflict');
  expect(await document.applyTransaction({ ...action('draft-one', changed('Draft one')), layout: undefined, textEdit: text }))
    .toMatchObject({ status: 'accepted', changed: true });
  const last = await document.applyTransaction({ ...action('draft-two', changed('Draft two')), layout: undefined, textEdit: text }) as ActionAck;
  expect(last).toMatchObject({ status: 'accepted', changed: true });
  expect(await durability(last.save)).toMatchObject({ status: 'failed', retryable: true });
  expect(document.history!.prepare('undo', true)).toEqual(changed('Draft one'));
  expect(await readFile(path, 'utf8')).toBe(saved);
});

it.each([false, true])('rescues the latest sealed pose to a copy around transfer receipt failure %s', async fault => {
  const opened = await release();
  expect(await durability(opened.save)).toMatchObject({ status: 'durable' });
  const foreign = serializeBoard(changed('Conflicting external content'));
  await writeFile(path, foreign);
  const pose = await document.applyTransaction({ ...base('copy-pose'), kind: 'layoutPose', binding: opened.binding!,
    sequence: 1, positions: { a: { x: 72, y: 11 } } }) as PoseAck;
  expect(await durability(pose.save)).toMatchObject({ status: 'failed' });
  const seal = await document.applyTransaction({ ...base('copy-seal'), kind: 'layoutSeal',
    path: [], layout, binding: opened.binding!, sequence: 1 });
  expect(seal).toMatchObject({ status: 'accepted', kind: 'layoutSeal' });
  const copy = join(dir, 'rescued.whiteboard');
  if (fault) database.exec(`CREATE TRIGGER transfer_fault BEFORE UPDATE OF receipt ON layout_checkpoint
    WHEN NEW.path <> ${"'" + path.replaceAll("'", "''") + "'"}
    BEGIN SELECT RAISE(ABORT,'destination receipt fault'); END`);
  expect(await document.saveTo(await document.prepareDestination(copy))).toBe(fault ? 'failed' : 'saved');
  const rawCopy = await readBoardFile(copy);
  expect(rawCopy.revision.board.boxes.a).toEqual({ x: 72, y: 11, text: 'Release' });
  expect(await readFile(path, 'utf8')).toBe(foreign);
  if (fault) {
    expect(findNamedLayoutRecovery(profile, path, (await readBoardFile(path)).revision.digest)?.safePredecessor).toBe(false);
    database.exec('DROP TRIGGER transfer_fault');
  }
  document.close();
  reopened = (await BoardFile.reopenManaged(rawCopy, profile, () => {})).document;
  expect(reopened.snapshot().board).toEqual(rawCopy.revision.board);
  expect(reopened.history!.flush().plan('undo', true)?.board).toEqual(initial);
  expect(findNamedLayoutRecovery(profile, path, (await readBoardFile(path)).revision.digest)).toBeUndefined();
  const original = (await BoardFile.reopenManaged(await readBoardFile(path), profile, () => {})).document;
  try {
    expect(original.snapshot().board).toEqual(changed('Conflicting external content'));
    expect(await readFile(path, 'utf8')).toBe(foreign);
  } finally { original.close(); }
});

it('interleaves root and child poses at the current head and restores the child independently', async () => {
  const starting: ActiveBoard = { ...initial, boxes: { a: { ...initial.boxes.a, subboard: changed('Nested baseline') } } };
  const created = await document.applyTransaction({ ...action('nested-create', starting), layout: undefined }) as ActionAck;
  expect(await durability(created.save)).toMatchObject({ status: 'durable' });
  const rootBoard: ActiveBoard = { ...starting, boxes: { a: { ...starting.boxes.a, text: 'Root release' } } };
  const root = await document.applyTransaction(action('parent-release', rootBoard)) as ActionAck & { changed: true };
  const child = await document.applyTransaction({ ...base('child-release'), kind: 'action', path: ['a'], board: changed('Nested release'),
    layout: { epoch: 'child-epoch', transactionId: 'child-release' } }) as ActionAck & { changed: true };
  expect(root.binding?.track).not.toBe(child.binding?.track);
  const rootPose = await document.applyTransaction({ ...base('root-pose'), kind: 'layoutPose', binding: root.binding!,
    sequence: 1, positions: { a: { x: 80, y: 90 } } }) as PoseAck;
  expect(rootPose.status).toBe('accepted');
  const childPose = await document.applyTransaction({ ...base('child-pose'), kind: 'layoutPose', binding: child.binding!,
    sequence: 1, positions: { a: { x: 17, y: 15 } } }) as PoseAck;
  expect(await durability(childPose.save)).toMatchObject({ status: 'durable' });
  const pose = (await readBoardFile(path)).revision.board;
  expect(pose.boxes.a).toMatchObject({ x: 80, y: 90, text: 'Root release' });
  expect(boardAtPath(pose, ['a']).boxes.a).toEqual({ x: 17, y: 15, text: 'Nested release' });

  const childHistory = document.history!.scope(['a']);
  const undo = childHistory.prepare('undo', true)!;
  const finish = document.authorizeLayoutRestore(['a'], undo);
  const restored = await document.applyTransaction({ ...base('undo-child'), kind: 'action', board: undo, path: ['a'], restore: true }) as ActionAck;
  finish();
  expect(await durability(restored.save)).toMatchObject({ status: 'durable' });
  expect(await document.applyTransaction({ ...base('late-child'), kind: 'layoutPose', binding: child.binding!,
    sequence: 2, positions: {} })).toMatchObject({ code: 'stale-binding' });
  const afterUndo = (await readBoardFile(path)).revision.board;
  expect(afterUndo.boxes.a).toMatchObject({ x: 80, y: 90, text: 'Root release' });
  expect(boardAtPath(afterUndo, ['a'])).toEqual(changed('Nested baseline'));
  expect(childHistory.prepare('redo', true)).toEqual(boardAtPath(pose, ['a']));
});

it('recognizes an already-replaced predecessor after a failed receipt and saves a later pose in the same session', async () => {
  database.exec(`CREATE TRIGGER fail_receipt BEFORE UPDATE OF receipt ON layout_checkpoint
    BEGIN SELECT RAISE(ABORT,'receipt fault'); END`);
  const actionAck = await release();
  expect(await durability(actionAck.save)).toMatchObject({ status: 'failed' });
  expect((await readBoardFile(path)).revision.board).toEqual(changed('Release'));
  database.exec('DROP TRIGGER fail_receipt');
  const pose = await document.applyTransaction({ ...base('pose-after-receipt-fault'), kind: 'layoutPose',
    binding: actionAck.binding!, sequence: 1, positions: { a: { x: 22, y: 49 } } }) as PoseAck;
  expect(await durability(pose.save)).toMatchObject({ status: 'durable' });
  expect(await durability(actionAck.save)).toMatchObject({ status: 'durable' });
  expect((await readBoardFile(path)).revision.board.boxes.a).toEqual({ x: 22, y: 49, text: 'Release' });
  expect(document.snapshot().diskIssue).toBeNull();
});

it('does not replay over an exact historical file digest older than the latest durable boundary', async () => {
  const historical = await readFile(path, 'utf8');
  const latestDurable = await release(changed('Latest durable B'));
  expect(await durability(latestDurable.save)).toMatchObject({ status: 'durable' });
  database.exec(`CREATE TRIGGER stop_pending BEFORE UPDATE OF target_digest ON layout_checkpoint
    BEGIN SELECT RAISE(ABORT,'staging fault'); END`);
  const pending = await document.applyTransaction({ ...action('pending-c', changed('Pending C')), layout: undefined }) as ActionAck;
  expect(await durability(pending.save)).toMatchObject({ status: 'failed' });
  database.exec('DROP TRIGGER stop_pending');
  await writeFile(path, historical);
  const current = await readBoardFile(path);
  expect(findNamedLayoutRecovery(profile, path, current.revision.digest)).toMatchObject({ safePredecessor: false });
  const recovered = await reopen();
  expect(recovered.snapshot()).toMatchObject({ board: changed('Pending C'), diskIssue: { kind: 'conflict' } });
  expect(await readFile(path, 'utf8')).toBe(historical);
});

it('recovers a failed copy from its frozen scope snapshot without consuming newer source history or recovery', async () => {
  const latestDurable = await release(changed('Latest durable B'));
  expect(await durability(latestDurable.save)).toMatchObject({ status: 'durable' });
  const foreign = serializeBoard(changed('External file'));
  await writeFile(path, foreign);
  const copied = await document.applyTransaction({ ...action('copy-c', changed('Copy C')),
    layout: { epoch: 'copy-epoch', transactionId: 'copy-release' } }) as ActionAck & { changed: true };
  const copiedPose = await document.applyTransaction({ ...base('copied-pose'), kind: 'layoutPose',
    binding: copied.binding!, sequence: 1, positions: { a: { x: 42, y: 6 } } }) as PoseAck;
  expect(await durability(copiedPose.save)).toMatchObject({ status: 'failed' });
  document.history!.flush().named('Before copy');
  const copyPath = join(dir, 'copy-before-newer.whiteboard');
  database.exec(`CREATE TRIGGER stop_transfer BEFORE UPDATE OF receipt ON layout_checkpoint
    WHEN NEW.path LIKE '%copy-before-newer.whiteboard'
    BEGIN SELECT RAISE(ABORT,'destination receipt fault'); END`);
  expect(await document.saveTo(await document.prepareDestination(copyPath))).toBe('failed');
  const laterPose = await document.applyTransaction({ ...base('later-origin-pose'), kind: 'layoutPose',
    binding: copied.binding!, sequence: 2, positions: { a: { x: 81, y: 16 } } }) as PoseAck;
  expect(laterPose).toMatchObject({ status: 'accepted', binding: { frame: copied.binding!.frame } });
  expect(await durability(laterPose.save)).toMatchObject({ status: 'failed' });
  const newer = await document.applyTransaction({ ...action('later-d', changed('Later origin D')), layout: undefined }) as ActionAck;
  expect(await durability(newer.save)).toMatchObject({ status: 'failed' });
  const origin = document.history!.flush();
  const frame = origin.currentFrame;
  origin.named('After failed copy');
  database.exec('DROP TRIGGER stop_transfer');

  const copy = (await BoardFile.reopenManaged(await readBoardFile(copyPath), profile, () => {})).document;
  try {
    expect(copy.snapshot().board.boxes.a).toEqual({ x: 42, y: 6, text: 'Copy C' });
    expect(copy.history!.flush().list().map(marker => marker.name)).toContain('Before copy');
    expect(copy.history!.flush().list().map(marker => marker.name)).not.toContain('After failed copy');
    expect(copy.history!.flush().plan('undo', true)?.board).toEqual(changed('Latest durable B'));
    expect(database.prepare('SELECT cursor FROM track WHERE id=?').get(origin.currentTrack)?.cursor).toBe(frame);
    expect(origin.currentBoard).toEqual(changed('Later origin D'));
    expect(findNamedLayoutRecovery(profile, path, (await readBoardFile(path)).revision.digest))
      .toMatchObject({ id: newer.save.checkpointId, board: changed('Later origin D') });
    const more = await document.applyTransaction({ ...action('continued-e', changed('Origin E')), layout: undefined }) as ActionAck;
    expect(more).toMatchObject({ status: 'accepted', changed: true });
    expect(await durability(more.save)).toMatchObject({ status: 'failed' });
    const stillOrigin = await reopen();
    expect(stillOrigin.snapshot()).toMatchObject({ board: changed('Origin E'), diskIssue: { kind: 'conflict' } });
    expect(await readFile(path, 'utf8')).toBe(foreign);
  } finally { copy.close(); }
});

it('does not recognize a repeated historical file digest as an in-flight live replacement', async () => {
  const original = await readFile(path, 'utf8');
  const b = await release(changed('Saved B'));
  expect(await durability(b.save)).toMatchObject({ status: 'durable' });
  const a = await document.applyTransaction({ ...action('back-to-a', initial), layout: undefined }) as ActionAck;
  expect(await durability(a.save)).toMatchObject({ status: 'durable' });
  const again = await document.applyTransaction({ ...action('back-to-b', changed('Saved B')), layout: undefined }) as ActionAck;
  expect(await durability(again.save)).toMatchObject({ status: 'durable' });
  await writeFile(path, original);
  await document.observe();
  expect(document.snapshot()).toMatchObject({ board: initial, loadKind: 'external' });
  expect(await document.applyTransaction({ ...action('blocked-after-external', changed('No bypass')), layout: undefined }))
    .toMatchObject({ code: 'reload-pending' });
  expect(await readFile(path, 'utf8')).toBe(original);
});

it.each(['before', 'after'])('keeps frozen named fork dependencies when the untitled source is discarded %s copy recovery', async order => {
  const source = BoardFile.openActive(null, () => {});
  source.history = new HistorySession(profile, null, source.snapshot().board);
  source.enableManagedLayout(profile);
  const nested: ActiveBoard = { ...initial, boxes: { a: { ...initial.boxes.a, subboard: changed('Child baseline') } } };
  const created = await source.applyTransaction({ ...action('untitled-init', nested, source), layout: undefined }) as ActionAck;
  expect(await durability(created.save, source)).toMatchObject({ status: 'durable' });

  const rootRelease: ActiveBoard = { ...nested, boxes: { a: { ...nested.boxes.a, text: 'Root marker' } } };
  const root = await source.applyTransaction(action('root-copy-release', rootRelease, source)) as ActionAck & { changed: true };
  const child = await source.applyTransaction({ ...base('child-copy-release', source), kind: 'action', path: ['a'],
    board: changed('Child marker'), layout: { epoch: 'child-copy', transactionId: 'release' } }) as ActionAck & { changed: true };
  for (const [id, bound, x] of [['root', root.binding!, 34], ['child', child.binding!, 76]] as const) {
    const pose = await source.applyTransaction({ ...base(id + '-copy-pose', source), kind: 'layoutPose', binding: bound,
      sequence: 1, positions: { a: { x, y: 5 } } }) as PoseAck;
    expect(await durability(pose.save, source)).toMatchObject({ status: 'durable' });
  }
  const rootHistory = source.history.flush();
  const childHistory = source.history.scope(['a']).flush();
  rootHistory.named('Frozen root');
  childHistory.named('Frozen child');
  const rootMarker = rootHistory.list().find(marker => marker.name === 'Frozen root')!;
  const childMarker = childHistory.list().find(marker => marker.name === 'Frozen child')!;

  const traverse = async (target: BoardFile, scope: string[], direction: 'undo' | 'redo', id: string) => {
    const history = target.history!.scope(scope);
    const board = history.prepare(direction, true)!;
    expect(board).toBeDefined();
    const finish = target.authorizeLayoutRestore(scope, board);
    try {
      const result = await target.applyTransaction({ ...base(id, target), kind: 'action', path: scope, board, restore: true }) as ActionAck;
      expect(result.status).toBe('accepted');
      expect(await durability(result.save, target)).toMatchObject({ status: 'durable' });
    } finally { finish(); target.history!.cancelPlan(); }
  };
  await traverse(source, [], 'undo', 'source-root-undo');
  await traverse(source, ['a'], 'undo', 'source-child-undo');
  const copyBoard = source.snapshot().board;
  const destination = join(dir, 'retained-fork.whiteboard');
  database.exec(`CREATE TRIGGER break_fork_receipt BEFORE UPDATE OF receipt ON layout_checkpoint
    WHEN NEW.path LIKE '%retained-fork.whiteboard' BEGIN SELECT RAISE(ABORT,'fork receipt fault'); END`);
  expect(await source.saveTo(await source.prepareDestination(destination))).toBe('failed');
  database.exec('DROP TRIGGER break_fork_receipt');

  const later = { ...copyBoard, boxes: { a: { ...copyBoard.boxes.a, text: 'Later unshared change' } } };
  const changedLater = await source.applyTransaction({ ...base('unshared-edit', source), kind: 'action', path: [], board: later }) as ActionAck;
  expect(await durability(changedLater.save, source)).toMatchObject({ status: 'durable' });
  const laterFrame = source.history.frame!;
  const identity = source.history.prepareRecovery(later);
  source.history.close();

  const reopenCopy = async () => (await BoardFile.reopenManaged(await readBoardFile(destination), profile, () => {})).document;
  if (order === 'after') {
    const copy = await reopenCopy();
    expect(copy.snapshot().board).toEqual(copyBoard);
    copy.close();
  }
  const ordinary = new HistorySession(profile, null, later, identity);
  expect(ordinary.flush().currentFrame).toBe(laterFrame);
  ordinary.close();
  expect(database.prepare('SELECT id FROM frame WHERE id=?').get(laterFrame)).toBeUndefined();

  const copy = await reopenCopy();
  try {
    expect(copy.snapshot().board).toEqual(copyBoard);
    expect(copy.history!.flush().preview(rootMarker.id).boxes.a).toMatchObject({ text: 'Root marker', x: 34, y: 5 });
    expect(copy.history!.scope(['a']).flush().preview(childMarker.id).boxes.a).toMatchObject({ text: 'Child marker', x: 76, y: 5 });
    await traverse(copy, [], 'redo', 'copy-root-redo');
    await traverse(copy, ['a'], 'redo', 'copy-child-redo');
    const posed = (await readBoardFile(destination)).revision.board;
    expect(posed.boxes.a).toMatchObject({ text: 'Root marker', x: 34, y: 5 });
    expect(boardAtPath(posed, ['a']).boxes.a).toMatchObject({ text: 'Child marker', x: 76, y: 5 });
    await traverse(copy, ['a'], 'undo', 'copy-child-undo');
    await traverse(copy, [], 'undo', 'copy-root-undo');
    expect((await readBoardFile(destination)).revision.board).toEqual(copyBoard);
  } finally { copy.close(); }
});

it.each(['before', 'after'])('keeps copied v1 root and nested previews when the original journal is discarded $0 transfer recovery', async order => {
  const cycle: LegacyBoard = {
    schemaVersion: 1,
    boxes: { a: { x: 0, y: 0, text: 'Legacy A' }, b: { x: 90, y: 0, text: 'B' }, c: { x: 45, y: 80, text: 'C' } },
    arrows: { ab: { from: 'a', to: 'b' }, bc: { from: 'b', to: 'c' }, ca: { from: 'c', to: 'a' } },
  };
  const nested: LegacyBoard = { ...cycle, boxes: { ...cycle.boxes, a: { ...cycle.boxes.a, subboard: cycle } } };
  const old = new HistorySession(profile, null, nested);
  const child: LegacyBoard = { ...cycle, boxes: { ...cycle.boxes, a: { ...cycle.boxes.a, text: 'Nested v1 checkpoint' } } };
  const checkpoint: LegacyBoard = { ...nested, boxes: { ...nested.boxes, a: { ...nested.boxes.a, text: 'Root v1 checkpoint', subboard: child } } };
  old.record(checkpoint, false);
  const oldRoot = old.flush();
  const oldChild = old.scope(['a']).flush();
  oldRoot.named('Frozen v1 root');
  oldChild.named('Frozen v1 child');
  const rootMarker = oldRoot.list().find(item => item.name === 'Frozen v1 root')!;
  const childMarker = oldChild.list().find(item => item.name === 'Frozen v1 child')!;
  const tracks = [oldRoot.currentTrack, oldChild.currentTrack];
  for (const [marker, x, text] of [[rootMarker, 44, 'Root v1 checkpoint'], [childMarker, 63, 'Nested v1 checkpoint']] as const) {
    const pose = deflateRawSync(Buffer.from(JSON.stringify({ a: { x, y: 12, text } })));
    database.prepare('UPDATE marker SET pose=? WHERE id=?').run(pose, marker.id);
  }
  const oldIdentity = old.prepareRecovery(checkpoint);
  old.retainForWorkspace(oldIdentity);
  old.close();
  const oldFrames = () => database.prepare('SELECT * FROM frame WHERE owner IN (?,?) ORDER BY id').all(...tracks);
  const oldMarkers = () => database.prepare('SELECT * FROM marker WHERE track IN (?,?) ORDER BY id').all(...tracks);
  const sources = { frames: oldFrames(), markers: oldMarkers() };

  const board = migrateLegacyBoard(checkpoint).board;
  const active = BoardFile.openActive(null, () => {}, board);
  active.history = new HistorySession(profile, null, board, undefined, [], oldIdentity);
  active.enableManagedLayout(profile);
  expect(oldFrames()).toEqual(sources.frames);
  expect(oldMarkers()).toEqual(sources.markers);

  const preview = (target: BoardFile) => {
    const root = target.history!.flush();
    const child = target.history!.scope(['a']).flush();
    expect(root.version(rootMarker.id)?.frame).toBe(rootMarker.frame);
    expect(child.version(childMarker.id)?.frame).toBe(childMarker.frame);
    expect(root.preview(rootMarker.id)).toMatchObject({ schemaVersion: 1, arrows: cycle.arrows,
      boxes: { a: { x: 44, y: 12, text: 'Root v1 checkpoint' } } });
    expect(child.preview(childMarker.id)).toMatchObject({ schemaVersion: 1, arrows: cycle.arrows,
      boxes: { a: { x: 63, y: 12, text: 'Nested v1 checkpoint' } } });
    const editable = target.history!.scope(['a']).editableVersion(childMarker.id).board;
    expect(editable).toMatchObject({ schemaVersion: 2, boxes: { a: { x: 63 } } });
    expect(editable.arrows.ca).toBeUndefined();
  };
  const discardOld = () => {
    const writer = new HistorySession(profile, null, checkpoint, oldIdentity);
    const live = writer.flush();
    expect(live.preview(rootMarker.id).boxes.a.x).toBe(44);
    expect(writer.scope(['a']).flush().preview(childMarker.id).boxes.a.x).toBe(63);
    writer.record({ ...checkpoint, boxes: { ...checkpoint.boxes, a: { ...checkpoint.boxes.a, text: 'Ordinary later v1 edit' } } }, false);
    expect(live.currentBoard).toMatchObject({ schemaVersion: 1, boxes: { a: { text: 'Ordinary later v1 edit' } } });
    writer.close();
    expect(oldFrames()).toEqual([]);
    expect(oldMarkers()).toEqual([]);
  };

  preview(active);
  if (order === 'before') {
    discardOld();
    preview(active);
  }
  const destination = join(dir, 'legacy-archive-copy.whiteboard');
  database.exec(`CREATE TRIGGER interrupt_legacy_fork BEFORE UPDATE OF receipt ON layout_checkpoint
    WHEN NEW.path LIKE '%legacy-archive-copy.whiteboard' BEGIN SELECT RAISE(ABORT,'fork receipt fault'); END`);
  expect(await active.saveTo(await active.prepareDestination(destination))).toBe('failed');
  active.history.close();
  database.exec('DROP TRIGGER interrupt_legacy_fork');
  const copy = (await BoardFile.reopenManaged(await readBoardFile(destination), profile, () => {})).document;
  preview(copy);
  if (order === 'after') discardOld();
  copy.close();
  const recovered = (await BoardFile.reopenManaged(await readBoardFile(destination), profile, () => {})).document;
  try {
    preview(recovered);
    if (order === 'after') {
      const next = join(dir, 'archival-named-fork.whiteboard');
      expect(await recovered.saveTo(await recovered.prepareDestination(next))).toBe('saved');
      const fork = (await BoardFile.reopenManaged(await readBoardFile(next), profile, () => {})).document;
      try { preview(fork); } finally { fork.close(); }
    }
  } finally { recovered.close(); }
});

it('accepts a text finish without a matching session and leaves the active session open', async () => {
  const finish = (requestId: string, session: string) =>
    document.applyTransaction({ ...base(requestId), kind: 'textFinish', path: [], session });
  const head = () => {
    const { revision, generation, board } = document.snapshot();
    return { revision, generation, board };
  };
  const before = head();
  expect(await finish('unstarted', 'cancelled')).toMatchObject({ status: 'accepted', kind: 'textFinish' });
  expect(head()).toEqual(before);
  const opened = await document.applyTransaction({
    ...action('draft', changed('Draft')), textEdit: { id: 'draft', phase: 'update' },
  }) as ActionAck & { changed: true };
  expect(opened).toMatchObject({ status: 'accepted', changed: true });
  expect(await finish('stale', 'cancelled')).toMatchObject({ status: 'accepted', kind: 'textFinish' });
  const pose = (requestId: string, sequence: number) => document.applyTransaction({
    ...base(requestId), kind: 'layoutPose', binding: opened.binding!, sequence, positions: { a: { x: 5, y: 6 } },
  });
  expect(await pose('open-pose', 1)).toMatchObject({ status: 'accepted', kind: 'layoutPose' });
  expect(await finish('matching', 'draft')).toMatchObject({ status: 'accepted', kind: 'textFinish' });
  expect(await pose('sealed-pose', 2)).toMatchObject({ status: 'rejected', code: 'stale-binding' });
});
