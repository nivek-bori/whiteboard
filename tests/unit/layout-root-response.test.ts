import { expect, it } from 'vitest';
import { LayoutPhysics } from '../../src/shared/layout-physics';
import { restedWorkload } from '../fixtures/layout/physics';

it.each([2, 10, 40, 300])('carries a rested %d-node Tree to its weighted equilibrium before sleeping', count => {
  for (const height of [32, 64.796875]) {
    const fixture = restedWorkload(count, 'tree');
    const boxes = fixture.boxes.map((box, index) => ({ ...box, h: height, y: index * (height + 58) }));
    const remote = [{ id: 'remoteA', x: 5000, y: 0, w: 40, h: 20 }, { id: 'remoteB', x: 5200, y: -100, w: 40, h: 20 }];
    const engine = new LayoutPhysics([...boxes, ...remote], [...fixture.edges, { from: 'remoteA', to: 'remoteB', mode: 'tree' }]);
    expect(engine.tick()).toBe(false);
    engine.beginDrag(new Set(['000']));
    let maxOvershoot = 0;
    let maxPenetration = 0;
    const inspect = () => {
      const actual = engine.boxes();
      expect(actual.slice(count)).toEqual(remote);
      for (let i = 0; i < count; i++) maxOvershoot = Math.max(maxOvershoot, actual[i].x - boxes[i].x - 24, actual[i].y - boxes[i].y - 12);
      maxPenetration = Math.max(maxPenetration, engine.diagnostics.maxPenetration);
    };
    for (let tick = 1; tick <= 12; tick++) {
      engine.pin('000', { x: tick * 2, y: tick });
      engine.tick();
      expect(engine.boxes()[0]).toMatchObject({ x: tick * 2, y: tick });
      inspect();
    }
    engine.release();
    let ticks = 0;
    for (; ticks < 72 && !engine.sleeping; ticks++) {
      engine.tick();
      inspect();
    }
    expect(engine.sleeping).toBe(true);
    const error = Math.max(...engine.boxes().slice(0, count).map((box, index) =>
      Math.hypot(box.x - boxes[index].x - 24, box.y - boxes[index].y - 12)));
    expect(error).toBeLessThan(.1);
    expect(maxOvershoot).toBeLessThan(1.2);
    expect(maxPenetration).toBeLessThanOrEqual(.00001);
    expect(engine.diagnostics.fallbackPlacements).toBe(0);
    const settled = engine.boxes();
    expect(engine.tick()).toBe(false);
    expect(engine.boxes()).toEqual(settled);
    const reopened = new LayoutPhysics(settled, [...fixture.edges, { from: 'remoteA', to: 'remoteB', mode: 'tree' }]);
    expect(reopened.tick()).toBe(false);
    expect(reopened.boxes()).toEqual(settled);
  }
});

it('keeps mixed-primary Tree and ordinary contact motion on its established response', () => {
  const boxes = [{ id: 'r', x: 0, y: 0, w: 32, h: 24 }, { id: 'c', x: 0, y: 54, w: 32, h: 24 },
    { id: 'o', x: -30, y: 82, w: 32, h: 24 }];
  const engine = new LayoutPhysics(boxes, [{ from: 'r', to: 'c', mode: 'tree' }]);
  engine.beginDrag(new Set(['r', 'o']));
  engine.pin('r', { x: 24, y: 12 });
  engine.pin('o', { x: -6, y: 94 });
  for (let tick = 0; tick < 60; tick++) {
    engine.tick();
    expect(engine.boxes().find(box => box.id === 'r')).toMatchObject({ x: 24, y: 12 });
    expect(engine.boxes().find(box => box.id === 'o')).toMatchObject({ x: -6, y: 94 });
    expect(engine.diagnostics.movableOverlaps).toBe(0);
  }
  engine.release();
  let ticks = 0;
  for (; ticks < 120 && !engine.sleeping; ticks++) engine.tick();
  expect(ticks).toBe(70);
  expect(engine.sleeping).toBe(true);
  expect(engine.diagnostics).toMatchObject({ movableOverlaps: 0, fallbackPlacements: 0 });
});
