import { describe, expect, it, vi } from 'vitest';
import { LayoutRuntime, layoutScopeKey, type LayoutClock, type LayoutFrame, type LayoutPersistencePort } from '../../src/renderer/editor/layout-runtime';
import { applyLayoutFrame } from '../../src/renderer/editor/layout';
import { getVisibleArrows, hitBox } from '../../src/renderer/editor/viewport';
import type { ActiveBoard, Box } from '../../src/shared/board';
import type { ActionAck, DurabilityAck, LayoutBinding, PoseAck, SaveTarget, SealAck, TransactionRejection } from '../../src/shared/ipc';

const makeBox = (x: number, y: number): Box => ({ x, y, text: 'Box' });
const tree: ActiveBoard = {
  schemaVersion: 2,
  boxes: { p: makeBox(20, 0), q: makeBox(110, 0), a: makeBox(0.1, 90), b: makeBox(85, 90), far: makeBox(900, 700) },
  arrows: { pa: { from: 'p', to: 'a' }, pb: { from: 'p', to: 'b' }, qa: { from: 'q', to: 'a' }, qb: { from: 'q', to: 'b' } },
  trees: { t: { x: 0, y: 0, layout: 'tree', members: ['p', 'q', 'a', 'b'], order: { roots: ['p', 'q'], children: { p: ['a', 'b'], q: ['a', 'b'] } } } },
};
const graph: ActiveBoard = {
  ...tree,
  trees: { t: { x: 0, y: 0, layout: 'graph', members: ['p', 'q', 'a', 'b'] } },
};
const scope = { token: 'doc', path: ['owner'] } as const;
const checkpoint = (checkpointId: string, generation = 1): SaveTarget => ({
  token: scope.token, checkpointId, head: { revision: 0, generation },
});

class Clock implements LayoutClock {
  time = 0;
  callbacks = new Set<() => void>();
  now = () => this.time;
  requestFrame(callback: () => void) {
    this.callbacks.add(callback);
    return () => this.callbacks.delete(callback);
  }
  frame(elapsed = 1000 / 120) {
    this.time += elapsed;
    const callbacks = [...this.callbacks];
    this.callbacks.clear();
    for (const callback of callbacks) callback();
  }
  frames(count: number) {
    for (let i = 0; i < count; i++) this.frame();
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((ok, fail) => { resolve = ok; reject = fail; });
  return { promise, resolve, reject };
}

const microtasks = async () => {
  for (let i = 0; i < 8; i++) await Promise.resolve();
};

function setup(board = tree) {
  const clock = new Clock();
  const runtime = new LayoutRuntime(scope, clock);
  const releases: ReturnType<typeof deferred<ActionAck | TransactionRejection>>[] = [];
  const poses: ReturnType<typeof deferred<PoseAck | TransactionRejection>>[] = [];
  const seals: ReturnType<typeof deferred<SealAck | TransactionRejection>>[] = [];
  const saves: ReturnType<typeof deferred<DurabilityAck>>[] = [];
  const port = {
    release: vi.fn<LayoutPersistencePort['release']>(() => { const job = deferred<ActionAck | TransactionRejection>(); releases.push(job); return job.promise; }),
    pose: vi.fn<LayoutPersistencePort['pose']>(() => { const job = deferred<PoseAck | TransactionRejection>(); poses.push(job); return job.promise; }),
    seal: vi.fn<LayoutPersistencePort['seal']>(() => { const job = deferred<SealAck | TransactionRejection>(); seals.push(job); return job.promise; }),
    durable: vi.fn<LayoutPersistencePort['durable']>(() => { const job = deferred<DurabilityAck>(); saves.push(job); return job.promise; }),
  };
  runtime.install(board, new Map(), 'epoch', port);
  const frames: LayoutFrame[] = [];
  const endCapture = vi.fn();
  const detach = runtime.subscribe({ id: 'left', publish: frame => frames.push(frame), endCapture });
  const latest = () => frames.at(-1)!;
  const bind = (i = 0, changed = true) => {
    const request = port.release.mock.calls[i][0];
    const save = checkpoint('release-' + i);
    const binding = { epoch: 'epoch', transactionId: request.transactionId, path: scope.path, track: 'nested-track', frame: 42 };
    releases[i].resolve({ status: 'accepted', kind: 'action', requestId: request.requestId, head: save.head, save,
      ...(changed ? { changed: true, binding } : { changed: false }) });
    return binding;
  };
  const ackPose = (i: number, binding?: LayoutBinding, sequence?: number) => {
    const request = port.pose.mock.calls[i][0];
    const save = checkpoint('pose-' + i, request.sequence + 1);
    poses[i].resolve({ status: 'accepted', kind: 'layoutPose', requestId: request.requestId, head: save.head, save, changed: true,
      binding: binding ?? request.binding, sequence: sequence ?? request.sequence });
  };
  const ackSeal = (i = 0) => {
    const { requestId, transactionId, sequence } = port.seal.mock.calls[i][0];
    const save = checkpoint('sealed', sequence + 1);
    seals[i].resolve({ status: 'accepted', kind: 'layoutSeal', requestId, layout: { epoch: 'epoch', transactionId },
      path: scope.path, sequence, head: save.head, save });
    return save;
  };
  const drag = () => {
    expect(runtime.begin('left', ['a'])).toBe(true);
    expect(runtime.pin('left', { a: { x: 350, y: 160 } })).toBe(true);
    expect(runtime.release('left')).toBe(true);
  };
  return { runtime, port, clock, latest, detach, endCapture, releases, poses, seals, saves, bind, ackPose, ackSeal, drag };
}

describe('scope layout runtime', () => {
  it('shares an engine and preview while preserving exact pins, full cancel and idle scheduling', async () => {
    const { runtime, clock, latest, port, endCapture } = setup();
    const other: LayoutFrame[] = [];
    const detachOther = runtime.subscribe({ id: 'right', publish: frame => other.push(frame) });
    const start = latest();
    expect(other[0]).toBe(start);
    expect(runtime.sleeping).toBe(true);
    expect(clock.callbacks.size).toBe(0);
    expect(runtime.begin('left', ['a', 'q'])).toBe(true);
    expect(runtime.begin('right', ['b'])).toBe(false);
    const held = latest();
    expect(start.settled).toBe(true);
    expect(held).toEqual({ ...start, settled: false });
    expect(runtime.pin('left', { a: start.positions.a, q: start.positions.q })).toBe(true);
    expect(latest()).toBe(held);
    expect(runtime.sleeping).toBe(true);
    const pins = { a: { x: 190.1234, y: 100.1 }, q: { x: 210.4, y: 10.5 } };
    runtime.pin('left', pins);
    expect(clock.callbacks.size).toBe(1);
    const directSteps = runtime.advance(600);
    expect(directSteps).toBe(8);
    expect(runtime.advance(0)).toBe(0);
    expect(latest().positions).toMatchObject(pins);
    expect(latest().positions.b).not.toEqual(start.positions.b);
    expect(latest().orderPreview.filter(list => list.members.includes('a')).map(list => list.members))
      .toEqual([['b', 'a'], ['b', 'a']]);
    expect(other.at(-1)).toBe(latest());
    await detachOther();
    expect(runtime.status).toBe('held');
    runtime.cancel('left');
    expect(latest()).toEqual(start);
    expect(endCapture).toHaveBeenCalledOnce();
    expect(runtime.sleeping).toBe(true);
    expect(clock.callbacks.size).toBe(0);
    expect(port.release).not.toHaveBeenCalled();
  });

  it('dispatches immediate release, checkpoints cumulative poses, and bypasses cadence for final save', async () => {
    const { runtime, clock, latest, port, bind, ackPose, ackSeal, saves, drag } = setup(graph);
    drag();
    const released = port.release.mock.calls[0][0].board;
    expect(released.boxes.a).toMatchObject({ x: 350, y: 160 });
    clock.frames(5);
    expect(port.pose).not.toHaveBeenCalled();
    const binding = bind();
    await microtasks();
    expect(port.pose.mock.calls[0][0]).toMatchObject({ binding, sequence: 1 });
    const first = port.pose.mock.calls[0][0];
    expect(first.positions.a).toEqual(latest().positions.a);
    clock.frames(13);
    expect(port.pose).toHaveBeenCalledOnce();
    ackPose(0);
    await microtasks();
    expect(port.pose).toHaveBeenCalledTimes(2);
    expect(port.pose.mock.calls[1][0].positions.a).not.toEqual(first.positions.a);
    clock.frames(1);
    const final = latest().positions;
    const saving = runtime.finish('save');
    expect(clock.callbacks.size).toBe(0);
    expect(port.seal).not.toHaveBeenCalled();
    ackPose(1);
    await microtasks();
    const last = port.pose.mock.calls[2][0];
    expect(last.sequence).toBe(3);
    expect(last.positions.a).toEqual(final.a);
    expect(last.positions.far).toBeUndefined();
    ackPose(2);
    await microtasks();
    expect(port.seal.mock.calls[0][0]).toMatchObject({ binding, sequence: 3 });
    const save = ackSeal();
    await microtasks();
    expect(port.durable).toHaveBeenCalledWith(save);
    saves[0].resolve({ status: 'durable', requestId: 'durable', target: save, receiptId: 'final', storage: 'named-file' });
    expect(await saving).toEqual({ status: 'complete', target: save });
    expect(runtime.sleeping).toBe(true);
    expect(port.release).toHaveBeenCalledOnce();
  });

  it('seals unchanged releases with no binding or pose and replaces a no-op with a residual action', async () => {
    const quiet = setup(graph);
    quiet.runtime.begin('left', ['a']);
    quiet.runtime.release('left');
    quiet.bind(0, false);
    await microtasks();
    expect(quiet.clock.callbacks.size).toBe(0);
    expect(quiet.port.seal.mock.calls[0][0]).toMatchObject({ sequence: 0 });
    expect(quiet.port.seal.mock.calls[0][0].binding).toBeUndefined();
    quiet.ackSeal();
    await microtasks();
    expect(quiet.runtime.status).toBe('idle');
    expect(quiet.port.pose).not.toHaveBeenCalled();
    const residual = setup(graph);
    residual.runtime.begin('left', ['a']);
    residual.runtime.pin('left', { a: { x: 400, y: 160 } });
    residual.runtime.pin('left', { a: { x: 0.1, y: 90 } });
    residual.runtime.release('left');
    residual.bind(0, false);
    await microtasks();
    expect(residual.port.release).toHaveBeenCalledOnce();
    residual.clock.frame();
    const [original, next] = residual.port.release.mock.calls.map(([request]) => request);
    expect(next).toBeDefined();
    expect(next.transactionId).toBe(original.transactionId);
    expect(next.requestId).not.toBe(original.requestId);
    expect(next.board.boxes).not.toEqual(original.board.boxes);
    expect(residual.port.pose).not.toHaveBeenCalled();
  });

  it('retries lost releases and mismatched pose acknowledgements without repeating an accepted action', async () => {
    const { runtime, clock, port, releases, bind, ackPose, ackSeal, drag } = setup(graph);
    drag();
    releases[0].reject(new Error('transport lost'));
    await microtasks();
    const first = port.release.mock.calls[0][0];
    clock.frames(4);
    const finishing = runtime.finish('next-action');
    expect(port.release.mock.calls[1][0]).toBe(first);
    const binding = bind(1);
    await microtasks();
    const pose = port.pose.mock.calls[0][0];
    ackPose(0, { ...binding, path: [] });
    expect(await finishing).toMatchObject({ status: 'blocked' });
    const retry = runtime.finish('next-action');
    expect(port.pose.mock.calls[1][0]).toBe(pose);
    ackPose(1);
    await microtasks();
    ackSeal();
    expect(await retry).toMatchObject({ status: 'complete' });
    expect(port.release).toHaveBeenCalledTimes(2);
    expect(port.durable).not.toHaveBeenCalled();
  });

  it('accepts a nested-only change without borrowing a frame for the requested scope', async () => {
    const { runtime, clock, port, releases } = setup(graph);
    const nested: ActiveBoard = { schemaVersion: 2, boxes: { child: makeBox(0, 0) }, arrows: {} };
    const updated: ActiveBoard = { ...graph, boxes: { ...graph.boxes, a: { ...graph.boxes.a, subboard: nested } } };
    runtime.begin('left', ['a']);
    runtime.pin('left', { a: { x: 400, y: 160 } });
    runtime.pin('left', { a: { x: 0.1, y: 90 } });
    runtime.release('left', updated);
    const release = port.release.mock.calls[0][0];
    const save = checkpoint('nested-only');
    releases[0].resolve({ status: 'accepted', kind: 'action', changed: true, requestId: release.requestId, head: save.head, save });
    await microtasks();
    clock.frame();
    const residual = port.release.mock.calls[1][0];
    expect(residual.transactionId).toBe(release.transactionId);
    expect(residual.requestId).not.toBe(release.requestId);
    expect(residual.board.boxes.a.subboard).toEqual(nested);
    expect(port.pose).not.toHaveBeenCalled();
  });

  it('retries durability against the same sealed target without accepting any more poses', async () => {
    const { runtime, port, bind, ackSeal, saves, drag } = setup();
    drag();
    const first = runtime.finish('background');
    bind();
    await microtasks();
    const target = ackSeal();
    await microtasks();
    saves[0].resolve({ status: 'failed', requestId: 'save', target, message: 'Disk busy', retryable: true });
    expect(await first).toEqual({ status: 'blocked', message: 'Disk busy' });
    const retry = runtime.finish('close');
    expect(port.durable.mock.calls[1][0]).toBe(target);
    saves[1].resolve({ status: 'durable', requestId: 'save', target, receiptId: 'receipt', storage: 'untitled-recovery' });
    expect(await retry).toEqual({ status: 'complete', target });
    expect(port.release).toHaveBeenCalledOnce();
    expect(port.seal).toHaveBeenCalledOnce();
    expect(port.pose).not.toHaveBeenCalled();
  });

  it('fences old frames, measurements and acknowledgements after a replacement', async () => {
    const { runtime, clock, latest, port, bind, drag } = setup(graph);
    const measurement = { scope, epoch: 'epoch', pane: 'left', identity: 3, sizes: new Map([['a', { w: 19, h: 21 }]]) };
    runtime.subscribe({ id: 'right', publish() {} });
    expect(runtime.measure(measurement, 'restore')).toBe(true);
    expect(runtime.measure({ ...measurement, pane: 'right' }, 'restore')).toBe(false);
    expect(runtime.measure({ ...measurement, identity: 2 }, 'restore')).toBe(false);
    expect(latest().positions.a).toEqual({ x: 0.1, y: 90 });
    expect(clock.callbacks.size).toBe(0);
    drag();
    const oldFrame = [...clock.callbacks][0];
    runtime.install(tree, new Map(), 'replaced', port);
    expect(runtime.measure(measurement, 'restore')).toBe(false);
    const restored = latest();
    oldFrame();
    bind();
    await microtasks();
    expect(latest()).toBe(restored);
    expect(runtime.sleeping).toBe(true);
    expect(port.pose).not.toHaveBeenCalled();
    expect(port.seal).not.toHaveBeenCalled();
    expect(clock.callbacks.size).toBe(0);
    expect(layoutScopeKey(scope)).not.toEqual(layoutScopeKey({ ...scope, path: [] }));
    expect(layoutScopeKey({ token: 'doc', path: ['one/two'] })).not.toEqual(layoutScopeKey({ token: 'doc', path: ['one', 'two'] }));
  });

  it('captures old topology forces on a validated mode change and keeps distant geometry fixed', async () => {
    const { runtime, clock, port, latest, bind } = setup(tree);
    const before = latest().positions;
    expect(runtime.edit(graph, { cause: 'topology', affectedIds: ['p', 'q', 'a', 'b'] })).toBe(true);
    expect(port.release.mock.calls[0][0].board).toEqual(graph);
    expect(latest().positions).toEqual(before);
    bind();
    await microtasks();
    clock.frames(8);
    expect(latest().positions.a).not.toEqual(before.a);
    expect(latest().positions.far).toEqual(before.far);
    expect(port.pose.mock.calls[0][0].positions.far).toBeUndefined();
  });

  it('counts synchronous publication time between frame callbacks', () => {
    function run(publishCost: number) {
      const { runtime, clock, latest } = setup(graph);
      let simulating = false;
      runtime.subscribe({ id: 'other', publish() { if (simulating) clock.time += publishCost; } });
      runtime.begin('left', ['a']);
      runtime.pin('left', { a: { x: 315, y: 145 } });
      simulating = true;
      for (const timestamp of [16, 32, 48, 64]) {
        clock.time = timestamp;
        clock.frame(0);
      }
      return latest().positions;
    }
    const noCost = run(0);
    expect(noCost.b).not.toEqual(graph.boxes.b);
    expect(run(8)).toEqual(noCost);
  });

  it('pins a newly typed box in a topology action and forwards text identity on addition and removal', () => {
    const before: ActiveBoard = { schemaVersion: 2, boxes: { b: makeBox(0, 0) }, arrows: {} };
    const after: ActiveBoard = { ...before, boxes: { ...before.boxes, a: makeBox(10, 0) } };
    const textEdit = { id: 'native-editor', phase: 'update' } as const;
    const added = setup(before);
    added.runtime.edit(after, { cause: 'topology', affectedIds: ['a'], textEdit, pinnedIds: ['a'] });
    added.clock.frames(8);
    expect(added.latest().positions.a).toEqual({ x: 10, y: 0 });
    expect(added.latest().positions.b).not.toEqual({ x: 0, y: 0 });
    expect(added.port.release.mock.calls[0][0]).toMatchObject({ board: after, textEdit });
    const removed = setup(after);
    removed.runtime.edit(before, { cause: 'topology', affectedIds: ['a'], textEdit });
    expect(removed.port.release.mock.calls[0][0]).toMatchObject({ board: before, textEdit });
    expect(removed.latest().positions.a).toBeUndefined();
  });

  it('shares measured resize bounds with each view and restores them without persisting the preview', () => {
    const { runtime, clock, latest, port } = setup();
    const duplicate: LayoutFrame[] = [];
    runtime.subscribe({ id: 'right', publish: frame => duplicate.push(frame) });
    const size = { w: 35, h: 30 };
    const report = { scope, epoch: 'epoch', pane: 'left', identity: 1,
      sizes: new Map(Object.keys(tree.boxes).map(id => [id, size])) };
    expect(runtime.measure(report, 'restore')).toBe(true);
    const baseline = latest();
    expect(baseline.sizes.get('a')).toEqual(size);
    expect(duplicate.at(-1)).toBe(baseline);
    expect(runtime.sleeping).toBe(true);
    expect(clock.callbacks.size).toBe(0);
    const measuredLeft = Object.entries(tree.boxes).map(([id, box]) => ({ id, box, rect: { x: box.x, y: box.y, ...size } }));
    const measuredRight = measuredLeft.map(item => ({ ...item, rect: { ...item.rect, w: 30, h: 28 } }));
    const resized = { ...tree, boxes: { ...tree.boxes, a: { ...tree.boxes.a, width: 64 } } };
    const resizedSize = { w: 64, h: 58 };
    expect(runtime.begin('left', ['a'], 'geometry')).toBe(true);
    expect(runtime.pin('left', { a: baseline.positions.a }, resized, new Map([['a', resizedSize]]))).toBe(true);
    const preview = latest();
    expect(preview.positions).toEqual(baseline.positions);
    expect(preview.sizes.get('a')).toEqual(resizedSize);
    expect(preview.fixedWidths.has('a')).toBe(true);
    expect(baseline.sizes.get('a')).toEqual(size);
    expect(duplicate.at(-1)).toBe(preview);
    const left = applyLayoutFrame(measuredLeft, preview);
    const right = applyLayoutFrame(measuredRight, duplicate.at(-1));
    const expanded = { x: 61, y: 142 };
    expect(hitBox(left, expanded)?.id).toBe('a');
    expect(hitBox(right, expanded)?.rect).toEqual(hitBox(left, expanded)?.rect);
    expect(hitBox(right, expanded)?.box.width).toBeUndefined();
    expect(hitBox(right, expanded)?.fixedWidth).toBe(true);
    const routes = getVisibleArrows(tree, left);
    expect(routes.length).toBeGreaterThan(0);
    expect(getVisibleArrows(tree, right)).toEqual(routes);
    expect(runtime.cancel('left')).toBe(true);
    expect(latest()).toEqual(baseline);
    expect(hitBox(applyLayoutFrame(measuredRight, duplicate.at(-1)), expanded)).toBeUndefined();
    expect(runtime.sleeping).toBe(true);
    expect(clock.callbacks.size).toBe(0);
    expect(port.release).not.toHaveBeenCalled();

    runtime.install(tree, new Map([['a', { w: 40, h: 34 }]]), 'reopened', port);
    expect(runtime.measure({ ...report, identity: 2 }, 'restore')).toBe(false);
    expect(duplicate.at(-1)?.sizes.get('a')).toEqual({ w: 40, h: 34 });
    expect(duplicate.at(-1)?.fixedWidths.has('a')).toBe(false);
    expect(runtime.sleeping).toBe(true);
  });

  it('resizes across sibling centers without changing either parent list', () => {
    const { runtime, clock, latest, port } = setup();
    const initial = latest();
    const resized: ActiveBoard = { ...tree, boxes: { ...tree.boxes, a: { ...tree.boxes.a, width: 220 } } };
    runtime.begin('left', ['a'], 'geometry');
    expect(clock.callbacks.size).toBe(0);
    runtime.pin('left', { a: initial.positions.a }, resized);
    runtime.measure({
      scope, epoch: 'epoch', pane: 'left', identity: 1, sizes: new Map([['a', { w: 220, h: 20 }]]),
    }, 'edit');
    clock.frames(8);
    expect(latest().positions.a).toEqual(initial.positions.a);
    expect(latest().positions.b).not.toEqual(initial.positions.b);
    expect(latest().orderPreview).toEqual(initial.orderPreview);
    runtime.release('left');
    expect(port.release.mock.calls[0][0].board).toMatchObject({
      boxes: { a: { width: 220 }, b: latest().positions.b },
      trees: tree.trees,
    });
    clock.frames(8);
    expect(latest().orderPreview).toEqual(initial.orderPreview);
  });

  it('activates join and split forces through the runtime adapter', () => {
    const split: ActiveBoard = {
      ...graph,
      arrows: { pa: graph.arrows.pa, qb: graph.arrows.qb },
      trees: {
        one: { x: 0, y: 0, layout: 'graph', members: ['p', 'a'] },
        two: { x: 0, y: 0, layout: 'graph', members: ['q', 'b'] },
      },
    };
    for (const [before, after] of [[split, graph], [graph, split]]) {
      const { runtime, clock, latest, port } = setup(before);
      const initial = latest().positions;
      runtime.edit(after, { cause: 'topology', affectedIds: ['p', 'q', 'a', 'b'] });
      clock.frames(8);
      expect(port.release.mock.calls[0][0].board.arrows).toEqual(after.arrows);
      expect(latest().positions.a).not.toEqual(initial.a);
      expect(latest().positions.far).toEqual(initial.far);
    }
  });

  it('binds geometry from typing to the content action while keeping its top-left exact', async () => {
    const { runtime, clock, port, latest, bind } = setup(tree);
    const anchored = latest().positions.a;
    const textEdit = { id: 'native-editor', phase: 'update' } as const;
    const sizes = new Map([['a', { w: 145, h: 70 }]]);
    const changed = { ...tree, boxes: { ...tree.boxes, a: { ...tree.boxes.a, text: 'Longer native draft' } } };
    expect(runtime.edit(changed, { cause: 'geometry', affectedIds: ['a'], sizes, textEdit, pinnedIds: ['a'] })).toBe(true);
    expect(port.release.mock.calls[0][0]).toMatchObject({ textEdit, board: changed });
    clock.frames(5);
    const binding = bind();
    await microtasks();
    expect(latest().positions.a).toEqual(anchored);
    expect(port.pose.mock.calls[0][0].binding).toEqual(binding);
    expect(port.pose.mock.calls[0][0].positions.a).toBeUndefined();
    expect(port.release).toHaveBeenCalledOnce();
  });

  it('keeps released settlement alive for a duplicate and durably freezes on last view close', async () => {
    const { runtime, clock, port, detach, bind, ackPose, ackSeal, saves, drag } = setup(graph);
    const detachOther = runtime.subscribe({ id: 'right', publish() {} });
    drag();
    expect(await detach()).toEqual({ status: 'complete' });
    clock.frames(5);
    expect(clock.callbacks.size).toBe(1);
    const closing = detachOther();
    expect(clock.callbacks.size).toBe(0);
    bind();
    await microtasks();
    ackPose(0);
    await microtasks();
    const target = ackSeal();
    await microtasks();
    expect(port.durable).toHaveBeenCalledWith(target);
    saves[0].resolve({ status: 'durable', requestId: 'save', target, receiptId: 'receipt', storage: 'named-file' });
    expect(await closing).toEqual({ status: 'complete', target });
  });

  it('commits Save while held once with its accepted geometry and frozen order', async () => {
    const { runtime, clock, port, latest, endCapture, bind, ackSeal, saves } = setup();
    runtime.begin('left', ['a']);
    runtime.pin('left', { a: { x: 175, y: 90 } }, { ...tree, boxes: { ...tree.boxes, a: { ...tree.boxes.a, width: 60 } } });
    const order = latest().orderPreview;
    const saving = runtime.finish('save');
    expect(runtime.release('left')).toBe(false);
    expect(endCapture).toHaveBeenCalledOnce();
    expect(port.release.mock.calls[0][0].board.boxes.a).toMatchObject({ x: 175, y: 90, width: 60 });
    expect(port.release.mock.calls[0][0].board.trees?.t.order?.children).toEqual({ p: ['b', 'a'], q: ['b', 'a'] });
    clock.frames(100);
    expect(latest().orderPreview).toEqual(order);
    bind();
    await microtasks();
    const target = ackSeal();
    await microtasks();
    saves[0].resolve({ status: 'durable', requestId: 'save', target, receiptId: 'receipt', storage: 'named-file' });
    expect(await saving).toMatchObject({ status: 'complete' });
  });
});
