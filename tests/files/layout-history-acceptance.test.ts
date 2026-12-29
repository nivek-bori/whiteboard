import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { HistorySession } from '../../src/main/history-session';
import type { ActiveBoard } from '../../src/shared/board';
import type { ActionAck, ActionRequest, LayoutPoseRequest } from '../../src/shared/ipc';
import { boardAtPath } from '../../src/shared/subboard';

let dir: string;
let history: HistorySession;
let database: DatabaseSync;
const initial: ActiveBoard = { schemaVersion: 2, boxes: { a: { x: 0, y: 0, text: 'Initial' } }, arrows: {} };
const layout = { epoch: 'epoch', transactionId: 'release' };
const base = { token: 'document', requestId: 'action', expected: { revision: 0, generation: 0 }, activityVersion: 0, active: false };
const scopeBoard = (text: string): ActiveBoard => ({ ...initial, boxes: { a: { ...initial.boxes.a, text } } });

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'wb-layout-history-'));
  history = new HistorySession(dir, join(dir, 'example.whiteboard'), initial);
  history.flush().initLayoutJournal();
  database = new DatabaseSync(join(dir, 'board-history.sqlite'));
});

afterEach(() => {
  database.close();
  history.close();
  rmSync(dir, { recursive: true, force: true });
});

it('commits root, new nested scopes, binding, request result and checkpoint in one SQLite transaction', () => {
  const root = history.flush();
  const next: ActiveBoard = { ...scopeBoard('Parent'), boxes: { a: { ...scopeBoard('Parent').boxes.a, subboard: scopeBoard('Nested') } } };
  const request: ActionRequest = { ...base, kind: 'action', board: next, path: [], layout };
  const head = { revision: 0, generation: 1 };
  const footprint = () => ({
    frames: database.prepare('SELECT COUNT(*) AS n FROM frame').get()?.n,
    tracks: database.prepare('SELECT COUNT(*) AS n FROM track').get()?.n,
    bindings: database.prepare('SELECT COUNT(*) AS n FROM layout_binding').get()?.n,
    checkpoints: database.prepare('SELECT COUNT(*) AS n FROM layout_checkpoint').get()?.n,
  });
  const before = footprint();
  const originalFrame = root.currentFrame;
  const accept = () => root.transaction(() => {
    const { binding, changed } = history.recordAction(request, next);
    expect(binding?.frame).toBe(root.currentFrame);
    expect(changed).toBe(true);
    const save = { token: request.token, checkpointId: 'checkpoint', head };
    const ack: ActionAck = { status: 'accepted', kind: 'action', requestId: request.requestId, head, save, changed: true, binding };
    const scopes = history.layoutCompletions();
    root.journalCheckpoint({ id: save.checkpointId, token: request.token, head, board: next, path: join(dir, 'example.whiteboard'),
      predecessor: 'disk', targetDigest: null, receipt: null, scopes });
    root.journalAccepted(request.token, request.requestId, 'fingerprint', ack, scopes);
    return ack;
  });
  expect(root.claimLayoutRequest(request.token, request.requestId, 'fingerprint')).toBe(true);
  database.exec(`CREATE TRIGGER fail_ack BEFORE INSERT ON layout_request BEGIN SELECT RAISE(ABORT,'journal fault'); END`);
  expect(accept).toThrow('journal fault');
  expect(root.currentFrame).toBe(originalFrame);
  expect(root.currentBoard).toEqual(initial);
  expect(footprint()).toEqual(before);
  expect(root.claimLayoutRequest(request.token, request.requestId, 'different')).toBe(false);
  database.exec('DROP TRIGGER fail_ack');
  const ack = accept();
  expect(root.journalRequest(request.token, request.requestId)).toEqual({ fingerprint: 'fingerprint', ack });
  const landed = root.checkpointRecord(ack.save.checkpointId)!;
  expect(landed.board).toEqual(next);
  expect(landed.scopes.map(scope => scope.path)).toEqual([[], ['a']]);
  expect(history.scope(['a']).flush().currentBoard).toEqual(boardAtPath(next, ['a']));
  expect(footprint()).toEqual({ frames: 4, tracks: 2, bindings: 1, checkpoints: 1 });
});

it('turns an unbound no-op release into the first changed frame and seals cumulative positional amendments', () => {
  const root = history.flush();
  const noOp: ActionRequest = { ...base, kind: 'action', path: [], layout, board: initial };
  expect(root.transaction(() => history.recordAction(noOp, initial))).toMatchObject({ changed: false, binding: undefined });
  expect(root.plan('undo')).toBeNull();
  const board = scopeBoard('Release');
  const action: ActionRequest = { ...noOp, requestId: 'first-change', board };
  const result = root.transaction(() => history.recordAction(action, board));
  const binding = result.binding!;
  const pose: LayoutPoseRequest = { ...base, kind: 'layoutPose', requestId: 'pose', sequence: 1, binding,
    positions: { a: { x: 18, y: 34 } } };
  expect(root.transaction(() => history.amendLayout(pose)).board.boxes.a).toEqual({ x: 18, y: 34, text: 'Release' });
  root.named('Intermediate pose');
  const marker = root.list().find(item => item.name === 'Intermediate pose')!;
  database.exec(`CREATE TRIGGER fail_pose BEFORE UPDATE OF sequence ON layout_binding BEGIN SELECT RAISE(ABORT,'binding fault'); END`);
  expect(() => root.transaction(() => history.amendLayout({ ...pose, sequence: 2, positions: {} }))).toThrow('binding fault');
  expect(root.currentBoard.boxes.a.x).toBe(18);
  expect(root.binding(base.token, layout)?.sequence).toBe(1);
  database.exec('DROP TRIGGER fail_pose');
  expect(root.transaction(() => history.amendLayout({ ...pose, sequence: 2, positions: {} })).board).toEqual(board);
  expect(root.currentFrame).toBe(binding.frame);
  expect(root.preview(marker.id).boxes.a.x).toBe(18);
  root.transaction(() => history.sealLayout({ ...base, kind: 'layoutSeal', path: [], layout, binding, sequence: 2 }));
  expect(() => root.transaction(() => history.amendLayout({ ...pose, sequence: 3 }))).toThrow(/binding/);
  const undo = root.plan('undo')!;
  expect(undo.board).toEqual(initial);
  root.move(undo);
  expect(root.plan('redo')?.board).toEqual(board);
});

it('accepts a nested-only parent action without inventing a root frame and can bind later residual root motion', () => {
  const root = history.flush();
  const before = root.currentFrame;
  const nested: ActiveBoard = { ...initial, boxes: { a: { ...initial.boxes.a, subboard: scopeBoard('New nested content') } } };
  const request: ActionRequest = { ...base, kind: 'action', path: [], board: nested, layout };
  expect(root.transaction(() => history.recordAction(request, nested))).toMatchObject({ changed: true, binding: undefined, frame: before });
  expect(root.currentFrame).toBe(before);
  const residual: ActiveBoard = { ...nested, boxes: { a: { ...nested.boxes.a, x: 17 } } };
  const response = root.transaction(() => history.recordAction({ ...request, requestId: 'residual', board: residual }, residual));
  expect(response.binding).toMatchObject({ path: [], frame: root.currentFrame });
  expect(root.currentFrame).not.toBe(before);
  expect(history.scope(['a']).flush().currentBoard).toEqual(scopeBoard('New nested content'));
});

it.each([{ path: [] }, { path: ['a'] }])('traverses an equal visible managed pose on path $path without appending', ({ path }) => {
  const root = history.flush();
  const child: ActiveBoard = { ...initial, boxes: { a: { ...initial.boxes.a, subboard: initial } } };
  if (path.length) history.record(child, false);
  const baseline = path.length ? child : initial;
  const release = path.length
    ? { ...child, boxes: { a: { ...child.boxes.a, subboard: { ...initial, boxes: { a: { ...initial.boxes.a, x: 19 } } } } } }
    : { ...initial, boxes: { a: { ...initial.boxes.a, x: 19 } } };
  const scoped = history.scope(path);
  const before = scoped.flush().currentFrame;
  const request: ActionRequest = { ...base, kind: 'action', path, board: boardAtPath(release, path), layout };
  const bound = root.transaction(() => history.recordAction(request, release)).binding!;
  const pose: LayoutPoseRequest = { ...base, kind: 'layoutPose', binding: bound, sequence: 1, positions: { a: { x: 0, y: 0 } } };
  expect(root.transaction(() => history.amendLayout(pose)).board).toEqual(baseline);
  const restored = { ...request, layout: undefined, restore: true as const, board: boardAtPath(baseline, path) };
  expect(scoped.prepare('undo', true)).toEqual(restored.board);
  expect(() => root.transaction(() => {
    history.recordAction(restored, baseline);
    throw new Error('rollback traversal');
  })).toThrow('rollback traversal');
  expect(scoped.frame).toBe(bound.frame);
  expect(root.transaction(() => history.recordAction(restored, baseline))).toMatchObject({ frame: before, changed: false });
  expect(scoped.prepare('redo', true)).toEqual(restored.board);
  expect(root.transaction(() => history.recordAction(restored, baseline))).toMatchObject({ frame: bound.frame, changed: false });
  expect(() => root.transaction(() => history.amendLayout({ ...pose, sequence: 2 }))).toThrow(/binding/);
});
