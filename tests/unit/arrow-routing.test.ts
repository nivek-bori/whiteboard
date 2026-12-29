import { describe, expect, it } from 'vitest';
import { type ArrowEndpoint } from '../../src/shared/arrow-routing';
import { emptyBoard, type Board } from '../../src/shared/board';
import {
  arrowhead, arrowSegments, arrowStrokeWidth, ARROW_OBSTACLE_PADDING, clipArrow, clipArrowShaft, segmentIntersectsRect,
  shaftSegments, type ArrowGeometry, type Point, type Rect,
} from '../../src/shared/geometry';
import { marqueeSelection } from '../../src/renderer/editor/marquee';
import { arrowPath, canvasArrowRouter, getArrowRoutes, hitArrow, type ArrowRouteMemory } from '../../src/renderer/editor/viewport';

const endpoint = (id: string, x: number, y: number, w = 60, h = 40): ArrowEndpoint => ({ id, rect: { x, y, w, h } });
const source = endpoint('source', 0, 0);
const target = endpoint('target', 380, 0);
const wall = endpoint('wall', 120, -25, 160, 110);
const cornerSource = endpoint('source', 128, 67, 96, 32.3984);
const cornerTarget = endpoint('target', 238, 266, 120, 32.3984);
const nearCornerBlockers = [endpoint('left', 64, 168, 96, 32.3984), endpoint('right', 201, 168, 96, 32.3984)];

const span = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const routeLength = (geometry: ArrowGeometry) => shaftSegments(geometry).reduce((sum, [a, b]) => sum + span(a, b), 0);

function assertRoomyRightAngles(geometry: ArrowGeometry) {
  let at = geometry.start;
  const axis = (a: Point, b: Point) => a.y === b.y ? 'x' : a.x === b.x ? 'y' : undefined;
  expect(geometry.pieces?.some(piece => piece.control)).toBe(true);
  for (const { control, end } of geometry.pieces!) {
    if (control) {
      expect(axis(at, control)).toBeDefined();
      expect(axis(control, end)).toBeDefined();
      expect(axis(at, control)).not.toBe(axis(control, end));
      expect(Math.min(span(at, control), span(control, end))).toBeGreaterThanOrEqual(8);
    } else expect(axis(at, end)).toBeDefined();
    at = end;
  }
  expect(span(geometry.pieces!.at(-2)!.end, geometry.end)).toBeGreaterThanOrEqual(10.5);
}

function assertClear(geometry: ArrowGeometry, obstacles: readonly ArrowEndpoint[], padding: number) {
  for (const { id, rect } of obstacles) {
    for (const [a, b] of arrowSegments(geometry)) {
      expect(segmentIntersectsRect(a, b, rect, padding), id).toBe(false);
    }
  }
}

function boardFor(boxes: readonly ArrowEndpoint[]): Board {
  const board = emptyBoard();
  for (const { id, rect } of boxes) board.boxes[id] = { x: rect.x, y: rect.y, text: id, width: rect.w };
  board.arrows.edge = { from: source.id, to: target.id };
  return board;
}

describe('connector routing', () => {
  it('prefers a comparable rounded right-angle detour and preserves its tangents after resize', () => {
    const boxes = [cornerSource, cornerTarget, ...nearCornerBlockers];
    const geometry = canvasArrowRouter(boxes, 1).bound(cornerSource, cornerTarget)!;
    assertRoomyRightAngles(geometry);
    assertClear(geometry, nearCornerBlockers, 7.25);
    expect(geometry.end.x).toBe(cornerTarget.rect.x);
    expect(geometry.end.y).toBeCloseTo(cornerTarget.rect.y + cornerTarget.rect.h / 2);
    expect(routeLength(geometry)).toBeLessThan(1.2 * 208.76);
    const original = structuredClone(geometry);
    const movedSource = endpoint('source', 134, 67, 96, 36);
    const movedTarget = endpoint('target', 258, 279, 120, 30);
    const moved = canvasArrowRouter([movedSource, movedTarget, ...nearCornerBlockers], 1);
    const next = moved.retain(movedSource, movedTarget, geometry)!;
    expect(next.end.y).not.toBe(original.end.y);
    expect(geometry).toEqual(original);
    assertRoomyRightAngles(next);
    assertClear(next, nearCornerBlockers, 7.25);
    expect(moved.retain(movedSource, movedTarget, next)).toEqual(next);
    expect(moved.retain(movedSource, movedTarget, next, false)).toEqual(next);
    const blocker = endpoint('blocker', 210, 277, 12, 15);
    const blocked = canvasArrowRouter([movedSource, movedTarget, ...nearCornerBlockers, blocker], 1);
    expect(blocked.retain(movedSource, movedTarget, geometry)).toBeNull();
    expect(geometry).toEqual(original);
  });

  it('keeps the ordinary detour when a clear rounded right-angle alternative is over budget', () => {
    const from = endpoint('from', 0, 0, 40, 40);
    const to = endpoint('to', 400, 400, 40, 40);
    const blocker = endpoint('blocker', 200, 200, 30, 30);
    const router = canvasArrowRouter([from, to, blocker], 1);
    const result = router.bound(from, to)!;
    const end = { x: 420, y: 400 };
    const alternative = arrowhead({
      start: { x: 40, y: 20 }, end,
      pieces: [
        { end: { x: 408, y: 20 } },
        { control: { x: 420, y: 20 }, end: { x: 420, y: 32 } },
        { end },
      ],
    })!;
    assertRoomyRightAngles(alternative);
    assertClear(alternative, [blocker], 7.25);
    assertClear(result, [blocker], 7.25);
    expect(result.pieces?.some(piece => piece.control)).toBe(true);
    expect(result.end).toEqual({ x: 400, y: 400 });
    expect(routeLength(alternative)).toBeGreaterThan(1.2 * routeLength(result));
    expect(router.prefers(alternative, result)).toBe(false);
  });

  it('adopts a comparable right-angle detour after a blocker moves and the retained route ages', () => {
    const blocker = endpoint('extra', 167, 108, 13, 10);
    const open = [cornerSource, cornerTarget, ...nearCornerBlockers];
    const crowded = [...open, blocker];
    const board = boardFor(crowded);
    const memory: ArrowRouteMemory = new Map();
    const first = getArrowRoutes(board, crowded, 1, canvasArrowRouter(crowded, 1), memory).arrows[0].geometry;
    const router = canvasArrowRouter(open, 1);
    const preferred = router.bound(cornerSource, cornerTarget)!;
    expect(router.retain(cornerSource, cornerTarget, first, false)).toEqual(first);
    expect(routeLength(preferred)).toBeGreaterThan(routeLength(first));
    expect(routeLength(preferred)).toBeLessThanOrEqual(routeLength(first) * 1.2);
    expect(getArrowRoutes(board, open, 1, router, memory).arrows[0].geometry).toEqual(first);
    for (let i = 0; i < 7; i += 1) getArrowRoutes(board, open, 1, router, memory);
    expect(memory.get('edge')?.geometry).toEqual(preferred);
    assertRoomyRightAngles(preferred);
  });

  it('replaces a retained detour that exceeds the fresh ordinary route budget', () => {
    const from = endpoint('source', 128, 67, 96, 34);
    const to = endpoint('target', 238, 266, 120, 34);
    const obstacles = [endpoint('left', 64, 168, 96, 34), endpoint('right', 201, 168, 96, 34)];
    const boxes = [from, to, ...obstacles];
    const board = boardFor(boxes);
    const memory: ArrowRouteMemory = new Map();
    getArrowRoutes(board, boxes, 1, canvasArrowRouter(boxes, 1), memory);
    const movedTarget = endpoint('target', 338, 216, 120, 34);
    const moved = [from, movedTarget, ...obstacles];
    const router = canvasArrowRouter(moved, 1);
    const retained = getArrowRoutes(board, moved, 1, router, memory).arrows[0].geometry;
    const fresh = router.bound(from, movedTarget)!;
    assertRoomyRightAngles(retained);
    assertRoomyRightAngles(fresh);
    expect(routeLength(retained)).toBeLessThan(routeLength(fresh) * 1.2);
    expect(routeLength(retained)).toBeGreaterThan(routeLength(fresh));
    for (let i = 0; i < 7; i += 1) getArrowRoutes(board, moved, 1, router, memory);
    expect(memory.get('edge')?.geometry).toEqual(fresh);
  });

  it('retains obstacle-side topology while reattaching moving endpoints, and rejects a newly blocked route', () => {
    const memory: ArrowRouteMemory = new Map();
    const boxes = [source, target, wall];
    const board = boardFor(boxes);
    const first = getArrowRoutes(board, boxes, 1, canvasArrowRouter(boxes, 1), memory).arrows[0].geometry;
    const movedTarget = endpoint('target', 383, 2);
    const moved = [source, movedTarget, wall];
    const next = getArrowRoutes(board, moved, 1, canvasArrowRouter(moved, 1), memory).arrows[0].geometry;
    expect(next.pieces?.slice(0, -1)).toEqual(first.pieces?.slice(0, -1));
    expect(next.end).not.toEqual(first.end);
    assertClear(next, [wall], 7.25);
    const movedRouter = canvasArrowRouter(moved, 1);
    expect(movedRouter.retain(source, movedTarget, next)).toEqual(next);
    expect(movedRouter.retain(source, movedTarget, next, false)).toEqual(next);
    const bend = next.pieces!.find(piece => piece.control)!.control!;
    const blocker = endpoint('new-blocker', bend.x - 10, bend.y - 10, 20, 20);
    const blockedScene = [...moved, blocker];
    const router = canvasArrowRouter(blockedScene, 1);
    expect(router.retain(source, movedTarget, next)).toBeNull();
    const rerouted = getArrowRoutes(board, blockedScene, 1, router, memory);
    if (rerouted.arrows.length) assertClear(rerouted.arrows[0].geometry, [wall, blocker], 7.25);
    else expect(rerouted.blocked).toEqual(['edge']);
  });

  it('translates retained bends with the whole scene and drops deleted arrow cache entries', () => {
    const memory: ArrowRouteMemory = new Map();
    const boxes = [source, target, wall];
    const board = boardFor(boxes);
    const first = getArrowRoutes(board, boxes, 1, canvasArrowRouter(boxes, 1), memory).arrows[0].geometry;
    const translated = boxes.map(box => ({ ...box, rect: { ...box.rect, x: box.rect.x + 700, y: box.rect.y - 150 } }));
    const next = getArrowRoutes(board, translated, 1, canvasArrowRouter(translated, 1), memory).arrows[0].geometry;
    expect(next.start.x - first.start.x).toBeCloseTo(700);
    expect(next.end.y - first.end.y).toBeCloseTo(-150);
    expect(next.pieces?.length).toBe(first.pieces?.length);
    expect(next.pieces![1].control!.x - first.pieces![1].control!.x).toBeCloseTo(700);
    getArrowRoutes({ ...board, arrows: {} }, translated, 1, canvasArrowRouter(translated, 1), memory);
    expect(memory.size).toBe(0);
  });

  it('preserves direct arrow positions at both long and short distances', () => {
    const shortTarget = endpoint('target', 66, 0);
    const router = canvasArrowRouter([source, target], 1);
    expect(router.bound(source, target)).toEqual(clipArrow(source.rect, target.rect, { minimumArm: 3 }));
    expect(router.bound(source, shortTarget)).toMatchObject({ start: { x: 60, y: 20 }, end: { x: 66, y: 20 } });
    const verticalTarget = endpoint('vertical', 0, 100);
    expect(canvasArrowRouter([source, verticalTarget], 1).bound(source, verticalTarget))
      .toEqual(clipArrow(source.rect, verticalTarget.rect, { minimumArm: 3 }));
  });

  it.each([
    [400, 200, { x: 200, y: 132.5 }, { x: 400, y: 267.5 }],
    [-400, -200, { x: 0, y: 67.5 }, { x: -200, y: -67.5 }],
    [200, 400, { x: 132.5, y: 200 }, { x: 267.5, y: 400 }],
    [-200, -400, { x: 67.5, y: 0 }, { x: -67.5, y: -200 }],
    [400, 400, { x: 200, y: 200 }, { x: 400, y: 400 }],
  ] as const)('biases attachments to their side midpoint for target (%s, %s)', (x, y, start, end) => {
    const from = endpoint('from', 0, 0, 200, 200);
    const to = endpoint('to', x, y, 200, 200);
    const router = canvasArrowRouter([from, to], 1);
    const geometry = router.bound(from, to)!;
    expect(geometry).toMatchObject({ start, end });
    expect(router.bound(to, from)).toMatchObject({ start: end, end: start });
    const cursor = { x: x + 100, y: y + 100 };
    expect(canvasArrowRouter([from], 1).free(from, cursor)).toMatchObject({ start, end: cursor });
  });

  it('keeps direct and retained attachments continuous across a corner', () => {
    const from = endpoint('from', 0, 0, 200, 200);
    const before = endpoint('to', 400, 399.999, 200, 200);
    const after = endpoint('to', 399.999, 400, 200, 200);
    const first = canvasArrowRouter([from, before], 1).bound(from, before)!;
    const router = canvasArrowRouter([from, after], 1);
    const next = router.bound(from, after)!;
    expect(first.start.x).toBe(200);
    expect(next.start.y).toBe(200);
    expect(Math.hypot(next.start.x - first.start.x, next.start.y - first.start.y)).toBeLessThan(0.001);
    expect(Math.hypot(next.end.x - first.end.x, next.end.y - first.end.y)).toBeLessThan(0.002);
    expect(router.retain(from, after, first)).toEqual(next);
  });

  it('preserves 65% of fan spacing in each direction and allows duplicate connectors', () => {
    const hub = endpoint('hub', 0, 0, 200, 300);
    const leaves = [0, 90, 180, 270].map((y, i) => endpoint(`leaf-${i}`, 420, y));
    const boxes = [hub, ...leaves];
    const router = canvasArrowRouter(boxes, 1);
    const original = leaves.map(leaf => clipArrowShaft(hub.rect, leaf.rect)!.start.y);
    const outgoing = leaves.map(leaf => router.bound(hub, leaf)!.start.y);
    const incoming = leaves.map(leaf => router.bound(leaf, hub)!.end.y);
    expect(incoming).toEqual(outgoing);
    for (let i = 1; i < leaves.length; i += 1) {
      expect(outgoing[i] - outgoing[i - 1]).toBeGreaterThan(0);
      expect(outgoing[i] - outgoing[i - 1]).toBeCloseTo(0.65 * (original[i] - original[i - 1]));
    }
    const board = boardFor(boxes);
    board.arrows = { first: { from: hub.id, to: leaves[0].id }, second: { from: hub.id, to: leaves[0].id } };
    const routes = getArrowRoutes(board, boxes);
    expect(routes.arrows.map(arrow => arrow.geometry)).toEqual([router.bound(hub, leaves[0]), router.bound(hub, leaves[0])]);
  });

  it('keeps the original straight shaft when the biased shaft hits a blocker', () => {
    const from = endpoint('from', 0, 0, 200, 200);
    const to = endpoint('to', 400, 240, 200, 200);
    const blocker = endpoint('blocker', 210, 137, 4, 4);
    const biased = canvasArrowRouter([from, to], 1).bound(from, to)!;
    expect(segmentIntersectsRect(biased.start, biased.end, blocker.rect, 7.25)).toBe(true);
    const router = canvasArrowRouter([from, to, blocker], 1);
    const fallback = router.bound(from, to)!;
    expect(fallback).toEqual(clipArrow(from.rect, to.rect, { minimumArm: 3 }));
    expect(router.retain(from, to, fallback)).toEqual(fallback);
    assertClear(fallback, [blocker], 7.25);
  });

  it('can still detour through a narrow opening near an endpoint corner', () => {
    const from = endpoint('from', 0, 0, 200, 200);
    const to = endpoint('to', 480, 75, 60, 50);
    const blockers = [
      endpoint('top', -20, -30, 220, 30), endpoint('left', -20, 0, 20, 220),
      endpoint('bottom', 0, 200, 240, 30), endpoint('upper', 200, -30, 110, 38),
      endpoint('lower', 200, 32, 110, 230),
    ];
    const router = canvasArrowRouter([from, to, ...blockers], 1);
    const geometry = router.bound(from, to)!;
    expect(geometry.pieces?.some(piece => piece.control)).toBe(true);
    expect(geometry.start.x).toBe(200);
    expect(geometry.start.y).toBeGreaterThan(8 + 7.25);
    expect(geometry.start.y).toBeLessThan(32 - 7.25);
    assertClear(geometry, blockers, 7.25);
  });

  it('protects all shaft legs and both chevrons against interfering and overlapping boxes at overview zoom', () => {
    const obstacles = [
      wall, endpoint('overlap', 190, -50, 140, 40),
      endpoint('last', 300, 15, 30, 25), endpoint('below', 120, 97, 110, 40),
    ];
    const boxes = [source, target, ...obstacles];
    const scale = 0.1;
    const result = canvasArrowRouter(boxes, scale).bound(source, target)!;
    expect(result.pieces?.filter(piece => piece.control).length).toBeGreaterThan(1);
    expect(canvasArrowRouter([...boxes].reverse(), scale).bound(source, target)).toEqual(result);
    assertClear(result, obstacles, ARROW_OBSTACLE_PADDING + (arrowStrokeWidth(scale) + 3) / 2);
    const direct = clipArrow(source.rect, target.rect, { minimumArm: 3 / scale })!;
    expect(Math.hypot(result.left.x - result.end.x, result.left.y - result.end.y))
      .toBeCloseTo(Math.hypot(direct.left.x - direct.end.x, direct.left.y - direct.end.y), 5);
    const paths = getArrowRoutes(boardFor(boxes), boxes, scale);
    expect(paths).toEqual({ arrows: [{ id: 'edge', geometry: result }], blocked: [] });
  });

  it('bends when only the zoom-adjusted chevron hits an unrelated label', () => {
    const nearArm = endpoint('near-arm', 350, 39, 18, 16);
    const boxes = [source, target, nearArm];
    const scale = 0.1;
    const pad = ARROW_OBSTACLE_PADDING + (arrowStrokeWidth(scale) + 3) / 2;
    const direct = clipArrow(source.rect, target.rect, { minimumArm: 3 / scale })!;
    expect(segmentIntersectsRect(direct.start, direct.end, nearArm.rect, pad)).toBe(false);
    expect(segmentIntersectsRect(direct.end, direct.left, nearArm.rect, pad)
      || segmentIntersectsRect(direct.end, direct.right, nearArm.rect, pad)).toBe(true);
    const routed = canvasArrowRouter(boxes, scale).bound(source, target)!;
    expect(routed.pieces?.filter(piece => piece.control).length).toBeGreaterThan(0);
    assertClear(routed, [nearArm], pad);
  });

  it('returns no path for an enclosed endpoint while retaining the arrow record', () => {
    const covering = endpoint('covering', -40, -50, 130, 150);
    const boxes = [source, target, covering];
    const board = boardFor(boxes);
    expect(getArrowRoutes(board, boxes)).toEqual({ arrows: [], blocked: ['edge'] });
    expect(board.arrows.edge).toEqual({ from: source.id, to: target.id });
    expect(canvasArrowRouter(boxes, 1).free(source, { x: 370, y: 20 })).toBeNull();
  });

  it('never jumps the endpoint gap across an object that fully contains the source', () => {
    const covering = endpoint('cover', source.rect.x - 1, source.rect.y - 1, source.rect.w + 2, source.rect.h + 2);
    const router = canvasArrowRouter([source, target, covering], 1);
    expect(router.bound(source, target)).toBeNull();
  });

  it('shares routed segments with point hits, marquee, and free drag geometry', () => {
    const boxes = [source, target, wall];
    const { arrows } = getArrowRoutes(boardFor(boxes), boxes);
    const { geometry } = arrows[0];
    const [a, b] = shaftSegments(geometry)[1];
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    expect(hitArrow(arrows, mid, 1)).toBe('edge');
    expect(hitArrow(arrows, { x: 200, y: 20 }, 1)).toBeUndefined();
    expect(marqueeSelection({ ...mid, w: 0, h: 0 }, [], arrows, [])).toEqual(['edge']);
    expect(marqueeSelection({ x: 199, y: 19, w: 2, h: 2 }, [], arrows, [])).toEqual([]);
    expect(arrowPath(geometry)).toContain(' Q ');
    const free = canvasArrowRouter(boxes, 1).free(source, { x: 340, y: 20 })!;
    expect(free.pieces?.filter(piece => piece.control).length).toBeGreaterThan(0);
    for (const [start, end] of shaftSegments(free)) {
      expect(segmentIntersectsRect(start, end, wall.rect, 7.25)).toBe(false);
    }
  });
});
