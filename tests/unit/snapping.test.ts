import { expect, test } from 'vitest';
import type { Rect } from '../../src/shared/geometry';
import { buildSnapIndex, MAX_SNAP_CANDIDATES, SNAP_SCREEN_THRESHOLD, snapEdge, snapMove } from '../../src/shared/snapping';

const viewport = { x: 0, y: 0, w: 1_000, h: 1_000 };
const moving = { x: 102, y: 102, w: 40, h: 40 };
const anchors = [0, 0.5, 1];

test.each(anchors.flatMap(from => anchors.map(to => [from, to] as const)))(
  'aligns moving anchor %s to stationary anchor %s on both axes',
  (from, to) => {
    const at = 100 + from * 40;
    const target = { x: at - to * 70, y: at - to * 70, w: 70, h: 70 };
    const index = buildSnapIndex([target], viewport, moving);
    expect(snapMove(index, moving, 6)).toEqual({
      dx: -2, dy: -2, guides: [
        { axis: 'x', at, source: target },
        { axis: 'y', at, source: target },
      ],
    });
  },
);

test.each([0.05, 0.5, 1, 4])('uses a 6 px inclusive threshold at zoom %s', scale => {
  const source = { x: 0, y: 0, w: 20, h: 20 };
  const index = buildSnapIndex([source], viewport, moving);
  const threshold = SNAP_SCREEN_THRESHOLD / scale;
  expect(snapEdge(index, -threshold, threshold)).toEqual({
    dx: threshold, guide: { axis: 'x', at: 0, source },
  });
  expect(snapEdge(index, -threshold - 0.001, threshold)).toEqual({ dx: 0 });
});

test('move chooses the closest anchors independently and identifies their source rectangles', () => {
  const horizontal = { x: 103, y: 500, w: 100, h: 100 };
  const vertical = { x: 500, y: 145, w: 100, h: 100 };
  const both = { x: 99, y: 98, w: 50, h: 40 };
  const result = snapMove(buildSnapIndex([both, horizontal, vertical], viewport, moving), moving, 6);
  expect(result).toEqual({ dx: 1, dy: 3, guides: [
    { axis: 'x', at: 103, source: horizontal },
    { axis: 'y', at: 145, source: vertical },
  ] });
});

test('ties prefer earlier moving anchors, then smaller coordinates, then the first source in input order', () => {
  const first = { x: 100, y: 500, w: 100, h: 100 };
  const same = { ...first, y: 350 };
  const larger = { x: 104, y: 250, w: 90, h: 100 };
  const end = { x: 144, y: 700, w: 100, h: 100 };
  const index = buildSnapIndex([larger, first, same, end], viewport, moving);
  const result = snapMove(index, moving, 6);
  expect(result).toEqual({ dx: -2, dy: 0, guides: [{ axis: 'x', at: 100, source: first }] });
  expect(snapEdge(index, 100, 0)).toEqual({ dx: 0, guide: { axis: 'x', at: 100, source: first } });
});

test('limits skip the nearest illegal snap and keep independently valid axes', () => {
  const limited = { x: 101, y: 107, w: 100, h: 100 };
  const allowed = { x: 104, y: 500, w: 100, h: 100 };
  const index = buildSnapIndex([limited, allowed], viewport, moving);
  expect(snapMove(index, moving, 6, { x: { min: 0, max: 2 }, y: { min: -5, max: 0 } })).toEqual({
    dx: 2, dy: 0, guides: [{ axis: 'x', at: 104, source: allowed }],
  });
  expect(snapEdge(index, 102, 6, { min: 0, max: 1 })).toEqual({ dx: 0 });
  expect(snapEdge(index, 99, 6, { min: 2, max: 5 }).dx).toBe(2);
});

test('no corrections or guides for an empty index, bypass, or a broken snap', () => {
  const empty = buildSnapIndex([], viewport, moving);
  const index = buildSnapIndex([moving], viewport, moving);
  for (const unused of [empty, null]) {
    expect(snapMove(unused, moving, 6)).toEqual({ dx: 0, dy: 0, guides: [] });
    expect(snapEdge(unused, moving.x, 6)).toEqual({ dx: 0 });
  }
  expect(snapMove(index, { ...moving, x: 112, y: 112 }, 6)).toEqual({ dx: 0, dy: 0, guides: [] });
});

test('viewport expansion includes intersecting rectangles and excludes rectangles just beyond it', () => {
  const visible = [
    { x: -17, y: 10, w: 7, h: 2 },
    { x: 20, y: 20, w: 3, h: 4 },
  ];
  const offscreen = [
    { ...visible[0], x: -17.01 },
    { ...visible[1], x: 20.01 },
    { ...visible[1], y: 20.01 },
    { ...visible[0], y: -12.01 },
  ];
  expect(buildSnapIndex([...visible, ...offscreen], { x: 0, y: 0, w: 10, h: 10 }, moving).rects).toEqual(visible);
});

test('the cap keeps the nearest rectangles by edge distance and preserves input order for ties', () => {
  const distant: Rect[] = Array.from({ length: MAX_SNAP_CANDIDATES + 2 }, (_, row) =>
    ({ x: 450, y: 200, w: 10, h: 10 + row / 100 }));
  const near = { x: 0, y: moving.y, w: 100, h: 10 };
  const index = buildSnapIndex([...distant, near], viewport, moving);
  expect(index.rects).toEqual([...distant.slice(0, MAX_SNAP_CANDIDATES - 1), near]);
  expect(index.x.coordinates).toBeInstanceOf(Float64Array);
  expect(index.y.coordinates).toBeInstanceOf(Float64Array);
  expect(snapEdge(index, moving.x, 6).guide?.source).toBe(near);
  expect(index.x.sources.length).toBe(index.x.coordinates.length);
  expect(index.y.sources.length).toBe(index.y.coordinates.length);
});

test('1,000 lookups after indexing 10,000 candidates stay below 20 ms', () => {
  const dense = Array.from({ length: 10_000 }, (_, cell) =>
    ({ x: (cell % 100) * 10, y: Math.floor(cell / 100) * 10, w: 7, h: 7 }));
  const index = buildSnapIndex(dense, viewport, moving);
  expect(index.rects).toHaveLength(MAX_SNAP_CANDIDATES);
  function sample() {
    let hits = 0;
    for (let step = 0; step < 1_000; step++) {
      const result = snapMove(index, { ...moving, x: 25 + step / 10, y: 25 + step / 12 }, 6);
      hits += result.guides.length;
    }
    return hits;
  }
  sample();
  const start = performance.now();
  const hits = sample();
  const elapsed = performance.now() - start;
  expect(hits).toBeGreaterThan(1_000);
  expect(elapsed).toBeLessThan(20);
});
