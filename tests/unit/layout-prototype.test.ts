import { expect, it } from 'vitest';
import { LayoutPhysics, layoutOrderPairs, reorderLayoutLists, type LayoutOrder } from '../../src/shared/layout-physics';
import { ordinaryDrags, ordinaryScenes, sharedChild, workload } from '../fixtures/layout/physics';
import { dragScenes, runDragScene } from '../fixtures/layout/local-yielding';

const origins = () => new Map(sharedChild.boxes.map(box => [box.id, box.x + box.w / 2]));

it('reorders all parent lists from one measured center, with hysteresis and a stable held block', () => {
  const held = new Set(['s']);
  const center = origins();
  center.set('s', center.get('b')! + 3);
  const near = reorderLayoutLists(sharedChild.orders, center, held);
  expect(near.find(list => list.id === 'q')?.members).toEqual(['s', 'b', 'c']);

  center.set('s', 405);
  const crossed = reorderLayoutLists(sharedChild.orders, center, held);
  expect(crossed.find(list => list.id === 'p')?.members).toEqual(['a', 'b', 'd', 's']);
  expect(crossed.find(list => list.id === 'q')?.members).toEqual(['b', 'c', 's']);
  expect(crossed.find(list => list.id === 'roots')).toEqual(sharedChild.orders[0]);
  expect(sharedChild.orders[1].members).toEqual(['a', 's', 'b', 'd']);

  const block = reorderLayoutLists(sharedChild.orders, center, new Set(['s', 'b']));
  expect(block.find(list => list.id === 'p')?.members).toEqual(['a', 'd', 'b', 's']);
});

it('omits the transient pair closing a cycle and prioritizes directly reordered nodes', () => {
  const orders: LayoutOrder[] = [
    { id: 'p', members: ['a', 'b'] },
    { id: 'q', members: ['b', 's'] },
    { id: 'r', members: ['s', 'a'] },
  ];
  expect(layoutOrderPairs(orders).omitted).toEqual([{ list: 'r', left: 's', right: 'a' }]);
  expect(layoutOrderPairs(orders, new Set(['s'])).omitted).toEqual([{ list: 'p', left: 'a', right: 'b' }]);
  expect(layoutOrderPairs([...orders].reverse())).toEqual(layoutOrderPairs(orders));
});

it('replays reciprocal asymmetric motion through one descendant and sleeps with clearance', () => {
  const run = () => {
    const physics = new LayoutPhysics(sharedChild.boxes, sharedChild.edges, sharedChild.orders);
    let orders: readonly LayoutOrder[] = sharedChild.orders;
    const start = sharedChild.boxes.find(box => box.id === 's')!;
    const { id, x, y } = sharedChild.drag;
    for (let tick = 1; tick <= 24; tick += 1) {
      const progress = tick / 24;
      const point = { x: start.x + (x - start.x) * progress, y: start.y + (y - start.y) * progress };
      physics.pin(id, point);
      const centers = new Map(physics.boxes().map(box => [box.id, box.x + box.w / 2]));
      orders = reorderLayoutLists(orders, centers, new Set([id]));
      physics.setOrder(orders, new Set([id]));
      physics.tick();
      expect(physics.boxes().find(box => box.id === id)).toMatchObject(point);
    }
    expect(physics.boxes().find(box => box.id === 'q')!.x).toBeGreaterThan(230);
    expect(physics.boxes().find(box => box.id === 'd')!.x).toBeGreaterThan(160);
    physics.release();
    for (let i = 0; i < 1800 && physics.tick(); i += 1) {}
    expect(physics.sleeping).toBe(true);
    const boxes = physics.boxes();
    expect(boxes).toHaveLength(sharedChild.boxes.length);
    for (const [i, a] of boxes.entries()) {
      for (const b of boxes.slice(i + 1)) {
        expect(Math.min(Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x),
          Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y))).toBeLessThanOrEqual(0.05);
      }
    }
    return { boxes, orders, diagnostics: { ...physics.diagnostics } };
  };
  expect(run()).toEqual(run());
});

it('repels near ordinary boxes with zero reaction at distance', () => {
  const boxes = [
    { id: 'left', x: 0, y: 0, w: 20, h: 20 },
    { id: 'near', x: 28, y: 0, w: 20, h: 20 },
    { id: 'far', x: 2048, y: 2048, w: 20, h: 20 },
  ];
  const physics = new LayoutPhysics(boxes, []);
  physics.pin('left', { x: 1, y: 0 });
  for (let i = 0; i < 120; i += 1) physics.tick();
  const pushed = physics.boxes().find(box => box.id === 'near')!.x;
  expect(pushed).toBeGreaterThan(29);
  physics.release();
  for (let i = 0; i < 240; i += 1) physics.tick();
  expect(physics.boxes().find(box => box.id === 'near')!.x).toBeGreaterThanOrEqual(pushed);
  expect(physics.boxes().find(box => box.id === 'far')).toEqual(boxes[2]);
});

it('lays out a cyclic Graph with independently moving unheld endpoints', () => {
  const { boxes, edges } = workload(3, 3, 'graph');
  const physics = new LayoutPhysics(boxes, edges);
  const held = { x: 90, y: 160 };
  physics.pin('000', held);
  for (let i = 0; i < 40; i += 1) physics.tick();
  const [a, b, c] = physics.boxes();
  expect(a).toMatchObject(held);
  expect(b).not.toEqual(boxes[1]);
  expect(c).not.toEqual(boxes[2]);
  expect(b.x - boxes[1].x).not.toEqual(c.x - boxes[2].x);
  expect(physics.orderConstraints()).toEqual({ accepted: [], omitted: [] });
});

it('settles the dense Graph drag with clear accepted poses', () => {
  const { boxes, edges } = workload(40, 120, 'graph');
  const physics = new LayoutPhysics(boxes, edges);
  const held = boxes[13];
  for (let tick = 0; tick < 24; tick += 1) {
    physics.pin(held.id, { x: held.x + tick * 4, y: held.y - tick * 2 });
    physics.tick();
  }
  physics.release();
  for (let tick = 0; tick < 720 && physics.tick(); tick += 1) {}
  expect(physics.sleeping).toBe(true);
  expect(physics.diagnostics.movableOverlaps).toBe(0);
  expect(physics.diagnostics.fallbackPlacements).toBe(0);
  expect(physics.tick()).toBe(false);
});

it.each(dragScenes())('keeps the $name replay deterministic, clear and idle after release', scene => {
  const original = structuredClone(scene);
  const result = runDragScene(scene);
  expect(runDragScene(scene)).toEqual(result);
  expect(scene).toEqual(original);
  expect(result.maxPinnedDeviation).toBe(0);
  expect(result.stats.residualTicks).toBe(0);
  for (const path of result.stats.paths) {
    if (path.kind === 'neighbor' || path.kind === 'unrelated') expect(path.maxStep).toBeLessThan(27);
  }
  expect(result.stats.idleTickRan).toBe(false);
  const final = result.frames.at(-1)!;
  expect(final.sleeping).toBe(true);
  expect(final.diagnostics).toMatchObject({ fallbackPlacements: 0, orderConflicts: 0, hierarchyConflicts: 0 });
  for (const { boxes } of result.frames) {
    expect(boxes.map(({ id }) => id)).toEqual(scene.boxes.map(({ id }) => id).sort());
    for (const [index, a] of boxes.entries()) {
      for (const b of boxes.slice(index + 1)) {
        const x = Math.min(a.x + a.w + 4 - b.x, b.x + b.w + 4 - a.x);
        const y = Math.min(a.y + a.h + 4 - b.y, b.y + b.h + 4 - a.y);
        expect(Math.min(x, y)).toBeLessThanOrEqual(0.00002);
      }
    }
  }
});

it.each(ordinaryScenes())('settles ordinary $name releases within 72 ticks', ({ boxes, edges, orders, held }) => {
  const warm = new LayoutPhysics(boxes, edges, orders);
  warm.wake();
  for (let tick = 0; tick < 720 && warm.tick(); tick += 1) {}
  expect(warm.sleeping).toBe(true);
  const settled = warm.boxes();
  const start = settled.find(box => box.id === held)!;
  for (const [dx, dy] of ordinaryDrags) {
    const physics = new LayoutPhysics(settled, edges, orders);
    physics.beginDrag(new Set([held]));
    for (let sample = 1; sample <= 24; sample += 1) {
      physics.pin(held, { x: start.x + dx * sample / 24, y: start.y + dy * sample / 24 });
      physics.tick();
    }
    physics.release();
    for (let tick = 0; tick < 72 && physics.tick(); tick += 1) {}
    expect(physics.sleeping).toBe(true);
    expect(physics.diagnostics).toMatchObject({
      fallbackPlacements: 0, movableOverlaps: 0, orderConflicts: 0, hierarchyConflicts: 0,
    });
  }
});

it('reorders every relevant parent while preserving the shared child and the vacated area reflows', () => {
  const shared = runDragScene(dragScenes().find(({ name }) => name === 'shared-child')!);
  expect(shared.frames.at(-1)!.orders).toEqual([
    { id: 'roots', members: ['p', 'q'] }, { id: 'p', members: ['a', 'b', 'd', 's'] },
    { id: 'q', members: ['b', 'c', 's'] }, { id: 's', members: ['d'] },
  ]);
  expect(shared.stats.sourceGap.final).toBeLessThan(shared.stats.sourceGap.drop - 10);
  expect(shared.stats.dropDrift).toBeLessThan(20);

  const distant = runDragScene(dragScenes().find(({ name }) => name === 'distant-drop')!);
  expect(distant.stats.dropDrift).toBeLessThan(12);
  expect(distant.stats.sourceGap.final).toBeLessThan(distant.stats.sourceGap.drop - 15);
  expect(distant.stats.paths.find(({ id }) => id === 'a')).toMatchObject({ kind: 'neighbor' });
  expect(distant.stats.paths.find(({ id }) => id === 'a')!.heldPeak).toBeLessThan(45);
  expect(distant.stats.paths.find(({ id }) => id === 'a')!.heldPath).toBeLessThan(115);
});

it('authors the final pointer sample when release happens before the next solver tick', () => {
  const { boxes, edges, orders, drag } = sharedChild;
  const physics = new LayoutPhysics(boxes, edges, orders);
  physics.beginDrag(new Set([drag.id]));
  physics.pin(drag.id, { x: drag.x, y: drag.y });
  physics.release();
  expect(physics.orderLists().find(({ id }) => id === 'p')!.members).toEqual(['a', 'b', 'd', 's']);
  expect(physics.orderLists().find(({ id }) => id === 'q')!.members).toEqual(['b', 'c', 's']);
  expect(physics.boxes().find(({ id }) => id === 's')).toMatchObject(drag);
});

it('keeps a scattered multi-selection asleep and ordered until a pin changes', () => {
  const ids = ['a', 'b', 'c', 'd'];
  const boxes = ids.map((id, index) => ({ id, x: index * 100, y: 0, w: 20, h: 20 }));
  const orders = [{ id: 'p', members: ids }];
  const physics = new LayoutPhysics(boxes, [], orders);
  const selection = new Set(['a', 'c']);
  const check = () => {
    expect(physics.boxes()).toEqual(boxes);
    expect(physics.orderLists()).toEqual(orders);
    expect(physics.sleeping).toBe(true);
    expect(physics.tick()).toBe(false);
    expect(physics.diagnostics.ticks).toBe(0);
  };
  physics.beginDrag(selection);
  physics.release();
  check();

  physics.beginDrag(selection);
  for (let i = 0; i < 3; i += 1) {
    physics.pin('a', boxes[0]);
    physics.pin('c', boxes[2], { w: 20, h: 20 });
    check();
  }
  physics.release();
  check();
});

it('limits the effects of a full excursion and keeps untouched relative order', () => {
  for (const name of ['loop-and-back', 'tree-excursion', 'graph-loop', 'graph-excursion']) {
    const scene = dragScenes().find(value => value.name === name)!;
    const { stats, frames } = runDragScene(scene);
    expect(stats.dropDrift).toBeLessThan(2);
    expect(frames.at(-1)!.orders).toEqual(scene.orders);
    for (const path of stats.paths.filter(({ kind }) => kind !== 'held')) {
      expect(path.heldPeak).toBeLessThan(60);
      expect(path.heldPath).toBeLessThan(name === 'tree-excursion' ? 235 : 185);
    }
    for (const path of stats.paths.filter(({ kind }) => kind === 'unrelated')) {
      expect(Math.hypot(path.dx, path.dy)).toBeLessThan(1);
    }
  }
});

it('carries descendants through shared edges while unrelated branches remain closer to their origins', () => {
  const { stats, frames } = runDragScene(dragScenes().find(({ name }) => name === 'parent-drag')!);
  expect(stats.dropDrift).toBeLessThan(35);
  expect(frames.at(-1)!.orders).toEqual([
    { id: 'r', members: ['right', 'left'] }, { id: 'left', members: ['a', 'b', 's'] },
    { id: 'right', members: ['s', 'c'] },
  ]);
  for (const path of stats.paths.filter(({ kind }) => kind === 'descendant')) {
    expect(path.dx).toBeGreaterThan(110);
    expect(path.heldPeak).toBeGreaterThan(80);
  }
  for (const path of stats.paths.filter(({ kind }) => kind === 'unrelated')) {
    expect(path.heldPeak).toBeLessThan(55);
    expect(path.heldPath).toBeLessThan(75);
    expect(Math.hypot(path.dx, path.dy)).toBeLessThan(85);
  }
});

it('keeps a settled drop exact when resizing or waking another component, including after reopen', () => {
  const scene = dragScenes().find(({ name }) => name === 'distant-drop')!;
  const physics = new LayoutPhysics(scene.boxes, scene.edges, scene.orders);
  const settle = (layout: LayoutPhysics) => {
    for (let step = 0; step < 720 && layout.tick(); step += 1) {}
    expect(layout.sleeping).toBe(true);
  };
  physics.beginDrag(new Set([scene.held]));
  for (const target of scene.targets) {
    physics.pin(scene.held, target);
    physics.tick();
  }
  physics.release();
  settle(physics);
  const settled = physics.boxes();
  const other = settled.find(({ id }) => id === 'n')!;
  const dropped = settled.filter(({ id }) => !scene.unrelated.includes(id));
  const check = (layout: LayoutPhysics) => {
    expect(layout.boxes().filter(({ id }) => !scene.unrelated.includes(id))).toEqual(dropped);
    expect(layout.diagnostics.movableOverlaps).toBe(0);
  };
  const reopened = new LayoutPhysics(settled, scene.edges, physics.orderLists());
  expect(reopened.tick()).toBe(false);
  for (const layout of [physics, reopened]) {
    layout.pin(other.id, other, { w: other.w + 1, h: other.h });
    layout.tick();
    layout.release();
    settle(layout);
    expect(layout.boxes().find(({ id }) => id === other.id)).toMatchObject({ w: other.w + 1 });
    check(layout);

    layout.wakeForEdit(['n']);
    settle(layout);
    check(layout);
  }

  const sameComponent = settled.find(({ id }) => id === 'a')!;
  const source = settled.find(({ id }) => id === scene.held)!;
  for (const layout of [physics, reopened]) {
    layout.pin(sameComponent.id, sameComponent, { w: sameComponent.w + 1, h: sameComponent.h });
    layout.tick();
    layout.release();
    settle(layout);
    const after = layout.boxes().find(({ id }) => id === scene.held)!;
    expect(Math.hypot(after.x - source.x, after.y - source.y)).toBeLessThan(0.5);
    expect(layout.boxes().find(({ id }) => id === sameComponent.id)!.w).toBe(sameComponent.w + 1);
    expect(layout.diagnostics.movableOverlaps).toBe(0);
  }
  expect(reopened.boxes()).toEqual(physics.boxes());
});

it('recaptures a far Graph drop while keeping its neighbors local and retaining ordinary drops', () => {
  const scenes = dragScenes();
  const scene = scenes.find(({ name }) => name === 'graph-far-drop')!;
  const { stats, frames, releaseAfterTick, maxPinnedDeviation } = runDragScene(scene);
  const start = scene.boxes.find(({ id }) => id === scene.held)!;
  const afterRelease = frames.slice(releaseAfterTick + 1).map(frame => {
    const node = frame.boxes.find(({ id }) => id === scene.held)!;
    return Math.hypot(node.x - start.x, node.y - start.y);
  });
  const near = afterRelease.findIndex(distance => distance < 125);
  expect(maxPinnedDeviation).toBe(0);
  expect(near).toBeGreaterThan(0);
  expect(Math.max(...afterRelease.slice(near))).toBeLessThan(135);
  expect(afterRelease.at(-1)).toBeLessThan(20);
  expect(stats.residualTicks).toBe(0);
  for (const other of stats.paths.filter(({ kind }) => kind !== 'held')) {
    expect(other.heldPeak).toBeLessThan(50);
    expect(other.releasePeak).toBeLessThan(55);
    expect(Math.hypot(other.dx, other.dy)).toBeLessThan(5);
  }

  const local = runDragScene(scenes.find(({ name }) => name === 'graph-local-drop')!);
  expect(local.stats.dropDrift).toBeLessThan(20);
  expect(local.stats.paths.some(path => path.kind === 'neighbor' && Math.hypot(path.dx, path.dy) > 3)).toBe(true);
});
