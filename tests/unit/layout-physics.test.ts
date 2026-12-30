import { describe, expect, it } from 'vitest';
import { LayoutPhysics, straightContact, type LayoutBox } from '../../src/shared/layout-physics';
import { clipArrowShaft } from '../../src/shared/geometry';
import { branchedTree, workload } from '../fixtures/layout/physics';

const box = (id: string, x: number, y: number, w = 20, h = 20): LayoutBox => ({ id, x, y, w, h });
const byId = (physics: LayoutPhysics, id: string) => physics.boxes().find(value => value.id === id)!;
const settle = (physics: LayoutPhysics, limit = 1800) => {
  for (let i = 0; i < limit && physics.tick(); i += 1) {}
};

describe('layout physics prototype', () => {
  it('installs an exact sleeping snapshot and keeps multiple unequal pins exact through resize', () => {
    const initial = [box('a', 0.1, 0.3), box('b', 30.2, 0), box('c', 300, 100)];
    const physics = new LayoutPhysics(initial, []);
    expect(physics.boxes()).toEqual(initial);
    expect(physics.tick()).toBe(false);
    physics.pin('a', { x: 0.1, y: 0.3 }, { w: 60, h: 38 });
    physics.pin('c', { x: 290, y: 101 });
    physics.tick();
    expect(byId(physics, 'a')).toEqual(box('a', 0.1, 0.3, 60, 38));
    expect(byId(physics, 'c')).toEqual(box('c', 290, 101));
    const moved = byId(physics, 'b');
    expect(Math.max(moved.x - 60.1, moved.y - 38.3, -moved.x - 19.9, -moved.y - 19.7)).toBeGreaterThan(3.99);
    expect(physics.diagnostics.movableOverlaps).toBe(0);
  });

  it('clears a large resize before computing the neighbor’s release velocity', () => {
    const physics = new LayoutPhysics([box('a', 0, 0, 80, 48), box('b', 90, 0, 80, 48)], []);
    physics.pin('a', { x: 0, y: 0 }, { w: 320, h: 48 });
    physics.tick();
    const cleared = byId(physics, 'b');
    expect(cleared.y).toBeGreaterThanOrEqual(52);
    expect(physics.diagnostics.movableOverlaps).toBe(0);
    physics.release();
    for (let tick = 0; tick < 120; tick += 1) physics.tick();
    expect(byId(physics, 'b').y - cleared.y).toBeLessThan(20);
  });

  it('holds the top-left through rapid size changes and retains clearance without a launch', () => {
    const physics = new LayoutPhysics([box('a', 0.1, 0.3, 80, 48), box('b', 86, 0, 80, 48), box('far', 500, 500)], []);
    for (const [w, h] of [[105, 56], [175, 90], [325, 110], [110, 48], [250, 80]]) {
      physics.pin('a', { x: 0.1, y: 0.3 }, { w, h });
      physics.tick();
      expect(byId(physics, 'a')).toEqual(box('a', 0.1, 0.3, w, h));
      expect(byId(physics, 'far')).toEqual(box('far', 500, 500));
      expect(physics.diagnostics.movableOverlaps).toBe(0);
    }
    const neighbor = byId(physics, 'b');
    physics.release();
    settle(physics);
    const final = byId(physics, 'b');
    expect(Math.hypot(final.x - neighbor.x, final.y - neighbor.y)).toBeLessThan(26);
    expect(physics.tick()).toBe(false);
  });

  it('preserves overlapping legal pins and goes idle with explicit infeasibility', () => {
    const physics = new LayoutPhysics([box('a', 0, 0), box('b', 0, 0)], []);
    physics.pin('a', { x: 1e6, y: 1e6 });
    physics.pin('b', { x: 1e6, y: 1e6 });
    settle(physics);
    expect(physics.boxes()).toEqual([box('a', 1e6, 1e6), box('b', 1e6, 1e6)]);
    expect(physics.diagnostics.pinnedOverlaps).toBe(1);
    expect(physics.sleeping).toBe(true);
    expect(physics.tick()).toBe(false);
  });

  it('reports residual clearance when a clamped displacement exceeds the local fallback radius', () => {
    const physics = new LayoutPhysics([box('a', 1e6, 1e6, 600, 600), box('b', 1e6, 1e6, 600, 600)], []);
    physics.pin('a', { x: 1e6, y: 1e6 });
    settle(physics);
    expect(physics.diagnostics.movableOverlaps).toBe(1);
    expect(physics.diagnostics.maxPenetration).toBeGreaterThan(600);
    expect(physics.boxes().every(({ x, y }) => Math.abs(x) <= 1e6 && Math.abs(y) <= 1e6)).toBe(true);
    expect(physics.sleeping).toBe(true);
  });

  it('fits the isolated equal-parent calibration and moves an unpinned second parent', () => {
    const edges = ['p', 'q'].map(from => ({ from, to: 's', mode: 'tree' as const }));
    const initial = [box('p', -120, 0), box('q', 120, 0), box('s', 0, 78)];
    const held = new LayoutPhysics(initial, edges);
    held.pin('p', { x: -40, y: 20 });
    held.pin('q', { x: 120, y: 0 });
    settle(held);
    expect(byId(held, 's').x).toBeCloseTo(40, 0);
    expect(byId(held, 's').y).toBeCloseTo(88, 0);
    expect(held.sleeping).toBe(true);

    const reciprocal = new LayoutPhysics(initial, edges);
    reciprocal.pin('p', { x: -40, y: 20 });
    for (let i = 0; i < 90; i += 1) reciprocal.tick();
    expect(byId(reciprocal, 'q').y).toBeGreaterThan(2);
    expect(byId(reciprocal, 'p')).toEqual(box('p', -40, 20));
  });

  it('keeps the shared child at the midpoint when both parents are directly held', () => {
    const physics = new LayoutPhysics([box('p', -180, 0), box('q', 180, 0), box('s', 0, 78)],
      ['p', 'q'].map(from => ({ from, to: 's', mode: 'tree' })));
    physics.beginDrag(new Set(['p', 'q']));
    physics.pin('p', { x: -320, y: 10 });
    physics.pin('q', { x: 520, y: 30 });
    settle(physics);
    expect(byId(physics, 'p')).toEqual(box('p', -320, 10));
    expect(byId(physics, 'q')).toEqual(box('q', 520, 30));
    expect(byId(physics, 's').x).toBeCloseTo(100, 0);
    expect(byId(physics, 's').y).toBeCloseTo(98, 0);
    expect(physics.diagnostics.movableOverlaps).toBe(0);
  });

  it('preserves the linear mean of three unequal parent offsets during a long drag', () => {
    const sharedEdges = ['p', 'q', 'r'].map(from => ({ from, to: 's', mode: 'tree' as const }));
    const nearbyEdge = { from: 'u', to: 'v', mode: 'tree' as const };
    const separate = [box('u', 4000, 0), box('v', 4000, 78)];
    const physics = new LayoutPhysics([box('p', -500, 0), box('q', -450, 0), box('r', 900, 0), box('s', 500, 78), ...separate],
      [...sharedEdges, nearbyEdge]);
    const isolated = new LayoutPhysics(separate, [nearbyEdge]);
    physics.beginDrag(new Set(['p', 'q', 'r', 'u']));
    isolated.beginDrag(new Set(['u']));
    physics.pin('p', { x: -500, y: 0 });
    physics.pin('q', { x: -450, y: 0 });
    physics.pin('r', { x: 2000, y: 0 });
    physics.pin('u', { x: 4000, y: 40 });
    isolated.pin('u', { x: 4000, y: 40 });
    for (let tick = 0; tick < 24; tick += 1) {
      physics.tick();
      isolated.tick();
    }
    expect(byId(physics, 'v')).toEqual(byId(isolated, 'v'));
    settle(physics);
    expect(physics.sleeping).toBe(true);
    expect(byId(physics, 's').x).toBeCloseTo(350, 0);
    expect(byId(physics, 's').y).toBeCloseTo(78, 0);
    expect(physics.diagnostics).toMatchObject({ fallbackPlacements: 0, movableOverlaps: 0, hierarchyConflicts: 0 });
  });

  it('accelerates an isolated parent step without visible child overshoot', () => {
    const physics = new LayoutPhysics([box('p', 0, 0), box('s', 0, 78)], [{ from: 'p', to: 's', mode: 'tree' }]);
    physics.pin('p', { x: 0, y: 40 });
    let peak = 78;
    while (physics.tick() && physics.diagnostics.ticks <= 120) peak = Math.max(peak, byId(physics, 's').y);
    expect(byId(physics, 's').y).toBeCloseTo(118, 1);
    expect(peak).toBeLessThan(120);
    expect(physics.sleeping).toBe(true);
  });

  it('uses finite bounded segment witnesses and reacts on both unpinned endpoints', () => {
    const start = { x: 20, y: 10 };
    const end = { x: 180, y: 10 };
    expect(straightContact(start, end, box('middle', 90, 0))?.t).toBe(0.5);
    expect(straightContact(start, end, box('end', 179, 0))?.t).toBe(1);
    expect(straightContact(start, start, box('embedded', 15, 5))?.t).toBe(0.5);
    expect(straightContact(start, end, box('embedded', 10, -5, 185, 38))?.depth).toBeGreaterThan(10);
    expect(straightContact(start, end, box('outside', 205, 0))).toBeUndefined();
    const edges = [{ from: 'a', to: 'b', mode: 'graph' as const }];
    const initial = [box('a', 0, 0), box('b', 180, 0), box('obstacle', 90, 0)];
    const physics = new LayoutPhysics(initial, edges);
    physics.wake();
    physics.tick();
    const [a, b, obstacle] = physics.boxes();
    expect(a.y).toBeLessThan(0);
    expect(a.y).toBeCloseTo(b.y, 10);
    expect(obstacle.y).toBeGreaterThan(0);
    expect(a.y + b.y + obstacle.y).toBeCloseTo(0, 10);

    const pinned = new LayoutPhysics(initial, edges);
    pinned.pin('a', { x: 0, y: 0 });
    pinned.tick();
    expect(byId(pinned, 'a').y).toBe(0);
    expect(byId(pinned, 'b').y).toBeLessThan(0);
  });

  it('clears a Graph shaft when an ordinary resized obstacle enters it', () => {
    const initial = [box('a', 0, 0), box('b', 180, 0), box('obstacle', 90, -40),
      box('c', 1000, 0), box('d', 1180, 0), box('far-obstacle', 1090, -40, 20, 80)];
    const edges = [{ from: 'a', to: 'b', mode: 'graph' as const }, { from: 'c', to: 'd', mode: 'graph' as const }];
    const physics = new LayoutPhysics(initial, edges);
    physics.pin('obstacle', { x: 90, y: -40 }, { w: 20, h: 80 });
    physics.tick();
    expect(physics.diagnostics.straightContacts).toBeGreaterThan(0);
    expect(byId(physics, 'a').y).toBeGreaterThan(0);
    expect(byId(physics, 'b').y).toBeGreaterThan(0);
    settle(physics);
    const a = byId(physics, 'a');
    const b = byId(physics, 'b');
    const obstacle = byId(physics, 'obstacle');
    expect(obstacle).toEqual(box('obstacle', 90, -40, 20, 80));
    const shaft = clipArrowShaft(a, b)!;
    expect(straightContact(shaft.start, shaft.end, obstacle, 0)).toBeUndefined();
    expect(a.x).toBeCloseTo(0);
    expect(b.x).toBeCloseTo(180);
    physics.release();
    settle(physics);
    expect(physics.sleeping).toBe(true);
    const released = clipArrowShaft(byId(physics, 'a'), byId(physics, 'b'))!;
    expect(straightContact(released.start, released.end, byId(physics, 'obstacle'), 0)).toBeUndefined();
    expect(physics.boxes().filter(({ id }) => id === 'c' || id === 'd' || id === 'far-obstacle')).toEqual(initial.slice(3));
  });

  it('reacts to a second obstacle after a resize activates the Graph shaft', () => {
    const first = box('first', 250, -40);
    const second = box('second', 140, 30);
    const physics = new LayoutPhysics([box('a', 0, 0), box('b', 500, 0), first, second],
      [{ from: 'a', to: 'b', mode: 'graph' }]);
    physics.pin(first.id, first, { w: 20, h: 80 });
    physics.tick();
    expect(byId(physics, second.id)).toEqual(second);
    settle(physics);
    expect(byId(physics, second.id).y).toBeGreaterThan(second.y);
    expect(byId(physics, first.id)).toEqual({ ...first, h: 80 });
    physics.release();
    settle(physics);
    const shaft = clipArrowShaft(byId(physics, 'a'), byId(physics, 'b'))!;
    for (const id of [first.id, second.id]) {
      expect(straightContact(shaft.start, shaft.end, byId(physics, id), 0)).toBeUndefined();
    }
    expect(physics.diagnostics.movableOverlaps).toBe(0);
    expect(physics.tick()).toBe(false);
  });

  it('keeps coincident Graph bodies finite and runs extra steps for high-degree Tree nodes', () => {
    const coincident = new LayoutPhysics([box('a', 0, 0), box('b', 0, 0), box('c', 0, 0)], [
      { from: 'a', to: 'b', mode: 'graph' },
    ]);
    for (const id of ['a', 'b', 'c']) coincident.pin(id, { x: 0, y: 0 });
    coincident.tick();
    expect(coincident.diagnostics.straightContacts).toBeGreaterThan(0);
    expect(coincident.boxes().every(({ x, y }) => Number.isFinite(x) && Number.isFinite(y))).toBe(true);

    const { boxes } = workload(40, 39, 'tree');
    const star = new LayoutPhysics(boxes, boxes.slice(1).map(({ id }) => ({ from: '000', to: id, mode: 'tree' })));
    star.wake();
    star.tick();
    expect(star.diagnostics.substeps).toBeGreaterThan(1);
  });
});

it('rejects an order or hierarchy correction that moves the corrected pair into contact', () => {
  const orders = [{ id: 'order', members: ['a', 'b'] }];
  const across = new LayoutPhysics([box('a', 44, 0, 40, 40), box('b', 0, 0, 40, 40)], [], orders);
  const up = new LayoutPhysics([box('a', 0, 44, 40, 40), box('b', 0, 0, 40, 40)], [
    { from: 'a', to: 'b', mode: 'tree' },
  ]);
  for (const physics of [across, up]) {
    physics.wake();
    physics.tick();
    expect(physics.diagnostics.movableOverlaps).toBe(0);
  }
});

it('clears a cold contact chain through reciprocal sweeps without relocating a single box', () => {
  const { boxes, edges, orders } = branchedTree(40);
  const physics = new LayoutPhysics(boxes, edges, orders);
  const held = boxes[13];
  let maxPenetration = 0;
  for (let tick = 0; tick < 120; tick += 1) {
    if (tick < 24) physics.pin(held.id, { x: held.x + tick * 4, y: held.y - tick * 2 });
    if (tick === 24) physics.release();
    physics.tick();
    maxPenetration = Math.max(maxPenetration, physics.diagnostics.maxPenetration);
  }
  expect(physics.diagnostics.projections).toBeGreaterThan(0);
  expect(physics.diagnostics.fallbackPlacements).toBe(0);
  expect(maxPenetration).toBe(0);
});

it.each(['Tree', 'Graph'] as const)('settles after dragging in the cold 40-node %s', mode => {
  const { boxes, edges, orders } = mode === 'Tree' ? branchedTree(40) : { ...workload(40, 120, 'graph'), orders: [] };
  const physics = new LayoutPhysics(boxes, edges, orders);
  const held = boxes[13];
  physics.beginDrag(new Set([held.id]));
  for (let tick = 0; tick < 24; tick += 1) {
    const sample = (tick + 1) * 23 / 24;
    physics.pin(held.id, { x: held.x + sample * 4, y: held.y - sample * 2 });
    physics.tick();
  }
  physics.release();
  settle(physics, 120);
  expect(physics.sleeping).toBe(true);
  expect(physics.diagnostics).toMatchObject({ fallbackPlacements: 0, movableOverlaps: 0 });
});

it.each([['tree', 299], ['graph', 450]] as const)('keeps exact pins and clears actual rectangle overlap in the cold 300-node %s', (mode, edgeCount) => {
  const { boxes, edges } = workload(300, edgeCount, mode);
  const physics = new LayoutPhysics(boxes, edges);
  const held = boxes[100];
  physics.beginDrag(new Set([held.id]));
  let peakActualPenetration = 0;
  for (let tick = 0; tick < 48; tick += 1) {
    if (tick < 24) {
      const sample = (tick + 1) * 23 / 24;
      const point = { x: held.x + sample * 4, y: held.y - sample * 2 };
      physics.pin(held.id, point);
      physics.tick();
      expect(byId(physics, held.id)).toEqual({ ...held, ...point });
    } else {
      if (tick === 24) physics.release();
      physics.tick();
    }
    const pose = physics.boxes();
    for (let i = 0; i < pose.length; i += 1) {
      const a = pose[i];
      for (let j = i + 1; j < pose.length; j += 1) {
        const b = pose[j];
        const x = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
        const y = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
        peakActualPenetration = Math.max(peakActualPenetration, Math.min(x, y));
      }
    }
  }
  expect(peakActualPenetration).toBe(0);
});

it('keeps a Tree release trajectory identical when the same drag also releases a distant Graph node', () => {
  const initial = [box('p', 100, 100, 80, 48), box('a', 100, 206, 80, 48),
    box('g', 10000, 100), box('h', 10066 + Math.hypot(20, 20), 100)];
  const edges = [{ from: 'p', to: 'a', mode: 'tree' as const }, { from: 'g', to: 'h', mode: 'graph' as const }];
  const tree = new LayoutPhysics(initial, edges);
  const mixed = new LayoutPhysics(initial, edges);
  tree.beginDrag(new Set(['a']));
  mixed.beginDrag(new Set(['a', 'g']));
  for (let sample = 1; sample <= 24; sample += 1) {
    const dx = 2200 * sample / 24;
    for (const physics of [tree, mixed]) physics.pin('a', { x: initial[1].x + dx, y: initial[1].y });
    mixed.pin('g', { x: initial[2].x + dx, y: initial[2].y });
    tree.tick();
    mixed.tick();
  }
  for (const physics of [tree, mixed]) physics.release();
  for (let i = 0; i < 12; i += 1) {
    tree.tick();
    mixed.tick();
    expect(byId(mixed, 'a')).toEqual(byId(tree, 'a'));
    expect(byId(mixed, 'p')).toEqual(byId(tree, 'p'));
  }
});

it.each([3, 8])('keeps a %i-box contact chain unchanged when a distant group also overlaps', count => {
  const chain = Array.from({ length: count }, (_, i) => box(`a${i}`, i * 13, 0, 30, 30));
  const remote = (spacing: number) => Array.from({ length: 30 }, (_, i) => box(
    `z${i}`, 10000 + i % 6 * spacing, 10000 + Math.floor(i / 6) * spacing, 30, 30,
  ));
  const create = (spacing: number) => {
    const boxes = [...chain, ...remote(spacing)];
    const edit = new LayoutPhysics([], []).captureTopologyEdit(boxes.map(({ id }) => id));
    return new LayoutPhysics(boxes, [], [], edit);
  };
  const sparse = create(100);
  const dense = create(13);
  for (let tick = 0; tick < 3; tick += 1) {
    sparse.tick();
    dense.tick();
    expect(dense.boxes().slice(0, count)).toEqual(sparse.boxes().slice(0, count));
  }
});

it.each(['tree', 'graph'] as const)('keeps a distant strained %s exact through local drags and reopen', mode => {
  const initial = [box('a', 100, 206, 80, 48), box('p', 100, 100, 80, 48),
    box('u', 10000.1, 1000.3, 80, 48), box('v', 11000.2, 1000.4, 80, 48)];
  const edges = [{ from: 'p', to: 'a', mode: 'tree' as const }, { from: 'u', to: 'v', mode }];
  const orders = [{ id: 'roots', members: ['p', 'u'] }];
  let physics = new LayoutPhysics(initial, edges, orders);
  const distant = () => expect(physics.boxes().slice(2)).toEqual(initial.slice(2));
  for (const [index, dx] of [12, -18, 24].entries()) {
    if (index === 2) physics = new LayoutPhysics(physics.boxes(), edges, physics.orderLists());
    expect(physics.tick()).toBe(false);
    distant();
    const start = byId(physics, 'a');
    physics.beginDrag(new Set(['a']));
    for (let sample = 1; sample <= 24; sample += 1) {
      const point = { x: start.x + dx * sample / 24, y: start.y };
      physics.pin(start.id, point);
      physics.tick();
      expect(byId(physics, start.id)).toEqual({ ...start, ...point });
      distant();
    }
    physics.release();
    for (let tick = 0; tick < 720 && physics.tick(); tick += 1) distant();
    expect(physics.sleeping).toBe(true);
  }
});

it.each([
  ['tree', -20], ['tree', -28], ['graph', -20], ['graph', -28],
] as const)('activates a strained %s through local clearance at x=%i without unwinding it', (mode, x) => {
  const pin = box('pin', -50, 0);
  const a = box('a', 0, 0);
  const b = box('b', 760, 0);
  const remote = [box('u', 4000, 0), box('v', 4900, 0)];
  const physics = new LayoutPhysics([pin, a, b, ...remote], [
    { from: 'a', to: 'b', mode }, { from: 'u', to: 'v', mode },
  ]);
  physics.beginDrag(new Set([pin.id]));
  physics.pin(pin.id, { x, y: 0 });
  settle(physics);
  expect(physics.sleeping).toBe(true);
  expect(byId(physics, pin.id)).toEqual({ ...pin, x });
  expect(byId(physics, a.id).x).toBeGreaterThan(0);
  expect(byId(physics, b.id).x).toBeGreaterThan(b.x);
  expect(byId(physics, b.id).x).toBeLessThan(b.x + 6);
  expect(physics.boxes().slice(-2)).toEqual(remote);
});

it('activates a distant-endpoint shaft only on intersection and discovers a second obstacle', () => {
  const first = box('first', 250, -45);
  const second = box('second', 140, 15);
  const a = box('a', 0, 0);
  const b = box('b', 500, 0);
  const remote = [box('u', 4000, 0), box('v', 4900, 0), box('z', 4450, 0)];
  const physics = new LayoutPhysics([a, b, first, second, ...remote], [
    { from: 'a', to: 'b', mode: 'graph' }, { from: 'u', to: 'v', mode: 'graph' },
  ]);
  physics.beginDrag(new Set([first.id]));
  physics.pin(first.id, { x: first.x, y: -35 });
  physics.tick();
  expect(byId(physics, a.id)).toEqual(a);
  expect(byId(physics, b.id)).toEqual(b);

  physics.pin(first.id, { x: first.x, y: -0.5 });
  physics.tick();
  expect(physics.diagnostics.straightContacts).toBeGreaterThan(0);
  expect(byId(physics, a.id).y).toBeGreaterThan(a.y);
  expect(byId(physics, b.id).y).toBeGreaterThan(b.y);
  settle(physics);
  expect(byId(physics, second.id).y).toBeGreaterThan(second.y);
  expect(byId(physics, first.id)).toEqual({ ...first, y: -0.5 });
  expect(physics.boxes().slice(-3)).toEqual(remote);
});

describe('layout runtime adapter', () => {
  it('relaxes a new link with a fixed old baseline while leaving a strained distant component exact', () => {
    const separate = [box('u', 1000.1, 600.3), box('v', 1400.2, 600.4)];
    const initial = [box('a', 0, 0), ...separate];
    const edges = [{ from: 'u', to: 'v', mode: 'graph' as const }];
    const old = new LayoutPhysics(initial, edges);
    const added = box('b', 260, 0);
    const change = old.captureTopologyEdit(['a', added.id]);
    const physics = new LayoutPhysics([...initial, added], [...edges, { from: 'a', to: 'b', mode: 'graph' }], [], change);
    expect(change.forces.has(added.id)).toBe(false);
    expect(old.tick()).toBe(false);
    expect(old.boxes()).toEqual(initial);
    settle(physics);
    expect(physics.sleeping).toBe(true);
    expect(byId(physics, 'b').x - byId(physics, 'a').x).toBeCloseTo(Math.hypot(20, 20) + 66, 0);
    expect(physics.boxes().filter(({ id }) => id === 'u' || id === 'v')).toEqual(separate);
  });

  it('samples a mode change from an old component outside the previous edit filter', () => {
    const initial = [box('a', 0, 0), box('b', 0, 180), box('obstacle', 800, 800)];
    const edges = [{ from: 'a', to: 'b', mode: 'graph' as const }];
    const old = new LayoutPhysics(initial, edges);
    const prior = old.captureTopologyEdit(['a']);
    old.wakeForEdit(['obstacle']);
    const change = old.captureTopologyEdit(['a']);
    expect(change.affectedIds).toEqual(new Set(['a', 'b']));
    expect(change.forces).toEqual(prior.forces);
    expect(change.forces.get('a')!.y).toBeGreaterThan(0);
    const physics = new LayoutPhysics(initial, [{ from: 'a', to: 'b', mode: 'tree' }], [], change);
    settle(physics);
    const expected = 78 + change.forces.get('a')!.y / 115;
    expect(byId(physics, 'b').y - byId(physics, 'a').y).toBeCloseTo(expected, 0);
    expect(byId(physics, 'obstacle')).toEqual(initial[2]);
  });

  it('rests surviving singletons on both sides of a deleted strained bridge node', () => {
    const initial = [box('a', 0, 0), box('b', 180, 0), box('c', 360, 0), box('d', 2000, 2000)];
    const old = new LayoutPhysics(initial, ['a', 'c'].map(from => ({ from, to: 'b', mode: 'graph' })));
    const change = old.captureTopologyEdit(['b']);
    const surviving = initial.filter(({ id }) => id !== 'b');
    const physics = new LayoutPhysics(surviving, [], [], change);
    expect(change.affectedIds).toEqual(new Set(['a', 'b', 'c']));
    expect(physics.tick()).toBe(true);
    settle(physics);
    expect(physics.sleeping).toBe(true);
    expect(physics.boxes()).toEqual(surviving);
  });

  it('settles both new components after removing a strained bridge without translating either', () => {
    const initial = [box('a', 0, 0), box('b', 130, 0), box('c', 350, 0), box('d', 480, 0), box('u', 2000, 2000)];
    const edges = [{ from: 'a', to: 'b', mode: 'graph' as const }, { from: 'c', to: 'd', mode: 'graph' as const }];
    const old = new LayoutPhysics(initial, [...edges, { from: 'b', to: 'c', mode: 'graph' }]);
    const physics = new LayoutPhysics(initial, edges, [], old.captureTopologyEdit(['b']));
    settle(physics);
    expect(physics.sleeping).toBe(true);
    expect(byId(physics, 'b').x - byId(physics, 'a').x).toBeLessThan(100);
    expect(byId(physics, 'd').x - byId(physics, 'c').x).toBeLessThan(100);
    expect(byId(physics, 'a').x + byId(physics, 'b').x).toBeCloseTo(130, 8);
    expect(byId(physics, 'c').x + byId(physics, 'd').x).toBeCloseTo(830, 8);
    expect(byId(physics, 'u')).toEqual(initial[4]);
  });

  it('preserves new order force across edge-disconnected nodes', () => {
    const initial = [box('a', 0, 0), box('b', 10, 100), box('c', 500, 0)];
    const old = new LayoutPhysics(initial, []);
    const order = [{ id: 'root', members: ['a', 'b'] }];
    const physics = new LayoutPhysics(initial, [], order, old.captureTopologyEdit(['a']));
    settle(physics);
    expect(byId(physics, 'b').x - byId(physics, 'a').x).toBeGreaterThanOrEqual(42);
    expect(byId(physics, 'a').x + byId(physics, 'b').x).toBeCloseTo(10, 8);
    expect(byId(physics, 'c')).toEqual(initial[2]);
    const ordered = new LayoutPhysics(initial, [], order);
    expect(ordered.captureTopologyEdit(['a']).forces.get('a')).toEqual({ x: -32 * 118, y: 0 });
  });

  it('settles after reversing or removing a strained unilateral order pair', () => {
    const initial = [box('a', 0, 0), box('b', 10, 100)];
    const old = new LayoutPhysics(initial, [], [{ id: 'root', members: ['a', 'b'] }]);
    const change = old.captureTopologyEdit(['a', 'b']);
    const reversed = new LayoutPhysics(initial, [], [{ id: 'root', members: ['b', 'a'] }], change);
    settle(reversed);
    const separation = byId(reversed, 'a').x - byId(reversed, 'b').x;
    expect(reversed.sleeping).toBe(true);
    expect(separation).toBeGreaterThanOrEqual(42);
    expect(separation).toBeLessThan(60);
    expect(byId(reversed, 'a').x + byId(reversed, 'b').x).toBeCloseTo(10, 8);

    const removed = new LayoutPhysics(initial, [], [], change);
    settle(removed);
    expect(removed.sleeping).toBe(true);
    expect(removed.boxes()).toEqual(initial);
  });

  it('registers late measurements asleep and captures the measured pose for a later geometry edit', () => {
    const initial = [box('a', 0.1, 0.3), box('b', 300.1, 0.3), box('u', 500.7, 550.9), box('v', 500.7, 850.9)];
    const edges = [{ from: 'a', to: 'b', mode: 'graph' as const }, { from: 'u', to: 'v', mode: 'tree' as const }];
    const physics = new LayoutPhysics(initial, edges);
    const sizes = new Map([['a', { w: 40.2, h: 20 }], ['b', { w: 30.1, h: 20 }]]);
    physics.registerSizes(sizes);
    physics.registerSizes(sizes);
    const restored = initial.map(item => ({ ...item, ...sizes.get(item.id) }));
    expect(physics.boxes()).toEqual(restored);
    expect(physics.tick()).toBe(false);
    expect(physics.diagnostics.ticks).toBe(0);
    physics.wakeForEdit(['a']);
    settle(physics);
    expect(physics.boxes()).toEqual(restored);
    physics.wakeForEdit(['a']);
    physics.registerSizes(new Map([['a', { w: 60.2, h: 20 }]]));
    expect(byId(physics, 'a')).toEqual({ ...restored[0], w: 60.2 });
    settle(physics);
    expect(byId(physics, 'b').x).toBeGreaterThan(restored[1].x);
    expect(byId(physics, 'b').x).toBeLessThan(restored[1].x + 25);
    expect(physics.boxes().slice(2)).toEqual(restored.slice(2));
  });
});
