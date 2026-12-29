import { describe, expect, it } from 'vitest';
import { LayoutPhysics, straightContact, type LayoutBox } from '../../src/shared/layout-physics';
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
