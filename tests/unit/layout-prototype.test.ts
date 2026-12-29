import { expect, it } from 'vitest';
import { LayoutPhysics, layoutOrderPairs, reorderLayoutLists, type LayoutOrder } from '../../src/shared/layout-physics';
import { sharedChild, workload } from '../fixtures/layout/physics';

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
