import { expect, test } from 'vitest';
import { LayoutPhysics, type LayoutBox, type LayoutEdge } from '../../src/shared/layout-physics';

const boxes: LayoutBox[] = [
  { id: 'a', x: 0, y: 0, w: 40, h: 40 },
  { id: 'b', x: 10, y: 0, w: 40, h: 40 },
  { id: 'c', x: 500, y: 0, w: 40, h: 40 },
  { id: 'd', x: 650, y: 0, w: 40, h: 40 },
];
const edges: LayoutEdge[] = [{ from: 'a', to: 'b', mode: 'none' }, { from: 'c', to: 'd', mode: 'graph' }];
function run(engine: LayoutPhysics) {
  for (let i = 0; i < 600 && engine.tick(); i++);
}
const pose = (engine: LayoutPhysics, id: string) => engine.boxes().find(box => box.id === id)!;

test('manual overlapping nodes keep exact poses while other components settle', () => {
  const engine = new LayoutPhysics(boxes, edges);
  run(engine);
  expect(pose(engine, 'a')).toEqual(boxes[0]);
  expect(pose(engine, 'b')).toEqual(boxes[1]);
  expect(engine.sleeping).toBe(true);
});

test('manual nodes follow a direct drag and resize, then remain exact after release', () => {
  const engine = new LayoutPhysics(boxes, edges);
  engine.beginDrag(new Set(['a']));
  engine.pin('a', { x: 500, y: 0 }, { w: 70, h: 80 });
  run(engine);
  engine.release();
  run(engine);
  expect(pose(engine, 'a')).toEqual({ ...boxes[0], x: 500, w: 70, h: 80 });
  expect(pose(engine, 'b')).toEqual(boxes[1]);
  expect(pose(engine, 'c')).not.toEqual(boxes[2]);
});

test('dragging an automatic node into manual nodes does not move the manual group', () => {
  const engine = new LayoutPhysics(boxes, edges);
  run(engine);
  engine.beginDrag(new Set(['c']));
  engine.pin('c', { x: 0, y: 0 });
  run(engine);
  expect(pose(engine, 'a')).toEqual(boxes[0]);
  expect(pose(engine, 'b')).toEqual(boxes[1]);
  engine.release();
  run(engine);
  expect(pose(engine, 'a')).toEqual(boxes[0]);
  expect(pose(engine, 'b')).toEqual(boxes[1]);
});
