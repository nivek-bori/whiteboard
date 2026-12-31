import { expect, test, vi } from 'vitest';
import type { Board, Box } from '../../src/shared/board';
import type { Rect } from '../../src/shared/geometry';
import * as snapping from '../../src/shared/snapping';
import type { Gesture } from '../../src/renderer/editor/gestures';
import { BOX_COORDINATE_LIMIT, MAX_BOX_WIDTH, MIN_BOX_WIDTH, type PositionedBox } from '../../src/renderer/editor/layout';
import { alignMove, alignResize, prepareSnapping } from '../../src/renderer/editor/snapping';

type Move = Extract<Gesture, { kind: 'move' }>;
type Resize = Extract<Gesture, { kind: 'resize' }>;

const viewport = { x: 0, y: 0, w: 1_000, h: 1_000 };
const pointer = { pointerId: 1, start: { x: 0, y: 0 }, startTime: 0, dragging: true,
  camera: { x: 0, y: 0, scale: 1 } };
const limit = BOX_COORDINATE_LIMIT;

function fixture(boxes: Board['boxes'], trees?: Board['trees']) {
  const board: Board = { schemaVersion: 1, boxes, arrows: {}, trees };
  const layout = Object.entries(boxes).map(([id, box]): PositionedBox => ({
    id, box, rect: { x: box.x, y: box.y, w: box.width ?? 40, h: 40 },
  }));
  return { board, layout };
}

function move(layout: PositionedBox[], id: string, ids: readonly string[] = [id]): Move {
  return { ...pointer, kind: 'move', id, ids, baseLayout: layout };
}

function resize(item: PositionedBox, side: Resize['side']): Resize {
  return { ...pointer, kind: 'resize', id: item.id, original: item.box, rect: item.rect, side };
}

test('preparing a large selection does not exceed the JavaScript argument limit', () => {
  const entries = Array.from({ length: 150_000 }, (_, index) => [`box-${index}`, { x: index, y: 0, text: 'Box' }] as const);
  const { board, layout } = fixture(Object.fromEntries(entries));
  const gesture = move(layout, 'box-0', entries.map(([id]) => id));
  const prepared = prepareSnapping(gesture, board, layout, viewport);
  expect(prepared?.base).toEqual({ x: 0, y: 0, w: 150_039, h: 40 });
  expect(prepared?.index.rects).toEqual([]);
});

test('a selection snaps as one rectangle and translates all selected boxes by the same amount', () => {
  const { board, layout } = fixture({
    first: { x: 100, y: 100, text: 'First' },
    second: { x: 160, y: 155, text: 'Second' },
    target: { x: 225, y: 118, width: 66, text: 'Target' },
  });
  layout[2].rect.h = 194;
  const gesture = move(layout, 'first', ['first', 'second']);
  gesture.snapping = prepareSnapping(gesture, board, layout, viewport);
  const result = alignMove(gesture, board, 23, 16, false);

  expect(result.current?.boxes).toEqual({
    first: { ...board.boxes.first, x: 125, y: 118 },
    second: { ...board.boxes.second, x: 185, y: 173 },
    target: board.boxes.target,
  });
  expect(result.current?.boxes.target).toBe(board.boxes.target);
  expect(result.snapRect).toEqual({ x: 125, y: 118, w: 100, h: 95 });
  expect(result.snapGuides).toEqual([
    { axis: 'x', at: 225, source: layout[2].rect },
    { axis: 'y', at: 118, source: layout[2].rect },
  ]);
  const bypassed = alignMove(result, board, 23, 16, true);
  expect(bypassed.current?.boxes.first).toMatchObject({ x: 123, y: 116 });
  expect(bypassed.current?.boxes.second).toMatchObject({ x: 183, y: 171 });
  expect(bypassed.snapGuides).toEqual([]);
});

test('move clamps the selection as a unit and skips a closer alignment outside the coordinate limit', () => {
  const { board, layout } = fixture({
    rightmost: { x: limit - 2, y: -limit + 2, text: 'Rightmost' },
    leftmost: { x: limit - 82, y: -limit + 62, text: 'Leftmost' },
    pastLimit: { x: limit - 79, y: -limit + 400, text: 'Past limit' },
    insideLimit: { x: limit - 83, y: -limit + 500, width: 18, text: 'Inside limit' },
  });
  const gesture = move(layout, 'rightmost', ['rightmost', 'leftmost']);
  gesture.snapping = prepareSnapping(gesture, board, layout, { ...viewport, x: limit - 500, y: -limit });
  const result = alignMove(gesture, board, 90, -90, false);

  expect(result.current?.boxes.rightmost).toMatchObject({ x: limit - 3, y: -limit });
  expect(result.current?.boxes.leftmost).toMatchObject({ x: limit - 83, y: -limit + 60 });
  expect(result.snapRect).toEqual({ x: limit - 83, y: -limit, w: 120, h: 100 });
  expect(result.snapGuides).toEqual([{ axis: 'x', at: limit - 83, source: layout[3].rect }]);

  const bypassed = alignMove(gesture, board, 90, -90, true);
  expect(bypassed.current?.boxes.rightmost).toMatchObject({ x: limit, y: -limit });
  expect(bypassed.current?.boxes.leftmost).toMatchObject({ x: limit - 80, y: -limit + 60 });
  expect(bypassed.snapGuides).toEqual([]);
});

test.each<{
  label: string; side: Resize['side']; original: Box; target: Rect; dx: number; x: number; width: number;
}>([
  { label: 'right edge at minimum width', side: 'right', original: { x: 100, y: 100, text: 'Moving' },
    target: { x: 115, y: 260, w: 40, h: 40 }, dx: -100, x: 100, width: MIN_BOX_WIDTH },
  { label: 'right edge at maximum width', side: 'right',
    original: { x: 100, y: 100, width: MAX_BOX_WIDTH - 8, text: 'Moving' },
    target: { x: 101 + MAX_BOX_WIDTH, y: 260, w: 40, h: 40 }, dx: 100, x: 100, width: MAX_BOX_WIDTH },
  { label: 'left edge at the lower coordinate limit', side: 'left',
    original: { x: -limit + 8, y: 100, text: 'Moving' },
    target: { x: -limit - 1, y: 260, w: 40, h: 40 }, dx: -100, x: -limit, width: 48 },
  { label: 'left edge at the upper coordinate limit', side: 'left',
    original: { x: limit - 5, y: 100, text: 'Moving' },
    target: { x: limit - 19, y: 260, w: 40, h: 40 }, dx: 100, x: limit, width: 35 },
])('resize clamps $label and omits the unreachable guide', ({ side, original, target, dx, x, width }) => {
  const { board, layout } = fixture({
    moving: original,
    target: { x: Math.max(-limit, target.x), y: target.y, text: 'Target' },
  });
  layout[1].rect = target;
  const gesture = resize(layout[0], side);
  gesture.snapping = prepareSnapping(gesture, board, layout, { ...viewport, x: target.x });
  expect(gesture.snapping?.index.rects).toEqual([target]);
  const result = alignResize(gesture, dx, false);
  expect(result.current).toMatchObject({ x, width });
  expect(result.snapGuides).toEqual([]);
});

test('resize can snap inward near a coordinate limit and preserves the opposite edge', () => {
  const { board, layout } = fixture({
    moving: { x: -limit + 8, y: 100, text: 'Moving' },
    outside: { x: -limit, y: 260, text: 'Outside' },
    inside: { x: -limit + 4, y: 370, text: 'Inside' },
  });
  layout[1].rect.x = -limit - 1;
  const gesture = resize(layout[0], 'left');
  gesture.snapping = prepareSnapping(gesture, board, layout, { ...viewport, x: -limit });
  const result = alignResize(gesture, -7, false);
  expect(result.current).toMatchObject({ x: -limit + 4, width: 44 });
  expect(result.snapGuides).toEqual([{ axis: 'x', at: -limit + 4, source: layout[2].rect }]);
  const bypassed = alignResize(result, -7, true);
  expect(bypassed.current).toMatchObject({ x: -limit + 1, width: 47 });
  expect(bypassed.snapGuides).toEqual([]);
});

test('legacy metadata has no effect on snapping and hidden draft boxes stay ineligible', () => {
  const { board, layout } = fixture({
    member: { x: 100, y: 100, text: 'Member' },
    free: { x: 200, y: 260, text: 'Free' },
    hidden: { x: 150, y: 260, text: 'Hidden' },
  }, { tree: { x: 100, y: 100, members: ['member'] } });
  const hidden = new Set(['hidden']);
  for (const ids of [['hidden'], ['free', 'hidden']]) {
    const gesture = move(layout, ids[0], ids);
    gesture.snapping = prepareSnapping(gesture, board, layout, viewport, hidden);
    expect(gesture.snapping).toBeNull();
    expect(alignMove(gesture, board, 48, 0, false).snapGuides).toBeUndefined();
  }
  expect(prepareSnapping(resize(layout[0], 'right'), board, layout, viewport, hidden)).not.toBeNull();
  expect(prepareSnapping(resize(layout[2], 'right'), board, layout, viewport, hidden)).toBeNull();
  const free = move(layout, 'free');
  free.snapping = prepareSnapping(free, board, layout, viewport, hidden);
  expect(free.snapping?.index.rects).toEqual([layout[0].rect]);
  expect(alignMove(free, board, -48, 0, false).snapGuides).toEqual([]);
});

test('prepare builds one stationary index per gesture and alignment reuses it across frames and bypass', () => {
  const { board, layout } = fixture({
    moving: { x: 100, y: 100, text: 'Moving' },
    target: { x: 200, y: 260, text: 'Target' },
  });
  const build = vi.spyOn(snapping, 'buildSnapIndex');
  try {
    const moving = move(layout, 'moving');
    moving.snapping = prepareSnapping(moving, board, layout, viewport);
    expect(build).toHaveBeenCalledTimes(1);
    const resizing = resize(layout[0], 'right');
    resizing.snapping = prepareSnapping(resizing, board, layout, viewport);
    expect(build).toHaveBeenCalledTimes(2);
    for (const bypass of [false, true, false]) {
      const moved = alignMove(moving, board, 58, 0, bypass);
      const resized = alignResize(resizing, 58, bypass);
      expect(moved.snapping?.index).toBe(moving.snapping?.index);
      expect(resized.snapping?.index).toBe(resizing.snapping?.index);
      expect(moved.snapGuides).toHaveLength(bypass ? 0 : 1);
      expect(resized.snapGuides).toHaveLength(bypass ? 0 : 1);
    }
    expect(build).toHaveBeenCalledTimes(2);
  } finally {
    build.mockRestore();
  }
});

test('axis-constrained moves cannot acquire off-axis displacement from snapping', () => {
  const { board, layout } = fixture({
    first: { x: 100, y: 100, text: 'First' },
    target: { x: 225, y: 118, width: 66, text: 'Target' },
  });
  const gesture = move(layout, 'first');
  gesture.snapping = prepareSnapping(gesture, board, layout, viewport);
  for (const axis of ['x', 'y'] as const) {
    const result = alignMove({ ...gesture, axis }, board, 83, 16, false);
    const point = result.current!.boxes.first;
    expect(axis === 'x' ? point.y : point.x).toBe(100);
    expect(result.snapGuides?.every(guide => guide.axis === axis)).toBe(true);
    const grouped = alignMove({ ...gesture, axis, snapping: null }, board, 83, 16, false);
    expect(axis === 'x' ? grouped.current!.boxes.first.y : grouped.current!.boxes.first.x).toBe(100);
  }
});

test('vertical image resizing snaps on y while preserving the opposite midpoint', () => {
  const original = { x: 100, y: 200, text: 'Image', width: 300, image: { id: 'a'.repeat(64), w: 300, h: 200 } };
  const item = { id: 'image', box: original, rect: { x: 100, y: 200, w: 300, h: 200 } };
  const index = snapping.buildSnapIndex([{ x: 900, y: 100, w: 60, h: 400 }], viewport, item.rect);
  for (const side of ['top', 'bottom'] as const) {
    const gesture = resize(item, side);
    gesture.snapping = { index, base: item.rect, x: { min: -limit, max: limit }, y: { min: -limit, max: limit } };
    const aligned = alignResize(gesture, side === 'top' ? -99 : 99, false);
    expect(aligned.current?.width).toBe(450);
    expect(aligned.current?.x).toBe(25);
    expect(aligned.current?.y).toBe(side === 'top' ? 100 : 200);
    expect(aligned.snapGuides?.[0].axis).toBe('y');
    expect(aligned.snapGuides?.[0].at).toBe(side === 'top' ? 100 : 500);
  }
});
