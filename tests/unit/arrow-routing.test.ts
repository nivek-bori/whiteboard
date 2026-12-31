import { describe, expect, it } from 'vitest';
import { type ArrowEndpoint } from '../../src/shared/arrow-routing';
import { emptyBoard, type Board } from '../../src/shared/board';
import {
  arrowhead, arrowSegments, arrowStrokeWidth, ARROW_OBSTACLE_PADDING, clipArrow, segmentIntersectsRect,
  shaftSegments, type ArrowGeometry, type ArrowShaft, type Point, type Rect,
} from '../../src/shared/geometry';
import { marqueeSelection } from '../../src/renderer/editor/marquee';
import { arrowPath, canvasArrowRouter, getArrowRoutes, hitArrow, type ArrowRouteMemory } from '../../src/renderer/editor/viewport';

const endpoint = (id: string, x: number, y: number, w = 60, h = 40): ArrowEndpoint => ({ id, rect: { x, y, w, h } });
const source = endpoint('source', 0, 0);
const target = endpoint('target', 380, 0);
const wall = endpoint('wall', 120, -25, 160, 110);
const cornerSource = endpoint('source', 128, 67, 96, 32.3984375);
const cornerTarget = endpoint('target', 238, 266, 120, 32.3984375);
const nearCornerBlockers = [endpoint('left', 64, 168, 96, 32.3984375), endpoint('right', 201, 168, 96, 32.3984375)];

const span = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const routeLength = (geometry: ArrowGeometry) => shaftSegments(geometry).reduce((sum, [a, b]) => sum + span(a, b), 0);

const middle = ({ x, y, w, h }: Rect) => ({ x: x + w / 2, y: y + h / 2 });
const bends = (shaft: ArrowShaft) => shaft.pieces?.filter(piece => piece.control).length ?? 0;
const angleSlope = Math.tan(40 * Math.PI / 180);

function assertAttachment(rect: Rect, aim: Point, point: Point, away: Point) {
  const center = middle(rect);
  const valid = (['x', 'y'] as const).some(axis => {
    const tangent = axis === 'x' ? 'y' : 'x';
    const half = (axis === 'x' ? rect.w : rect.h) / 2;
    const tangentHalf = (axis === 'x' ? rect.h : rect.w) / 2;
    const outward = point[axis] - center[axis];
    if (Math.abs(Math.abs(outward) - half) > 1e-6) return false;
    const span = aim[axis] - center[axis];
    const q = span === 0 ? 0 : (aim[tangent] - center[tangent]) * outward / span;
    const natural = Math.min(tangentHalf, Math.max(-tangentHalf, q));
    const shift = point[tangent] - center[tangent];
    const normal = Math.sign(outward) * (away[axis] - point[axis]);
    return shift >= Math.min(0, natural) - 1e-6 && shift <= Math.max(0, natural) + 1e-6
      && normal > angleSlope * Math.abs(away[tangent] - point[tangent]);
  });
  expect(valid, JSON.stringify({ rect, aim, point, away })).toBe(true);
}

function assertEnds(shaft: ArrowShaft, from: ArrowEndpoint, to?: ArrowEndpoint) {
  const { start, end, pieces } = shaft;
  assertAttachment(from.rect, to ? middle(to.rect) : end, start, pieces?.[0]?.control ?? pieces?.[0]?.end ?? end);
  if (to) assertAttachment(to.rect, middle(from.rect), end, pieces?.at(-1)?.control ?? pieces?.at(-2)?.end ?? start);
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
  it.each([[false, 500, 1], [true, 500, 1], [false, 185, 0.1], [true, 185, 0.1],
    [false, 185, 1], [true, 185, 3], [false, 200, 0.3]] as const)(
    'moves both attachments continuously through an orbit: reversed=%s, radius=%s, scale=%s', (reverse, radius, scale) => {
      const fixed = endpoint('source', -100, -16, 200, 32);
      const memory: ArrowRouteMemory = new Map();
      let previous: Point[] | undefined;
      for (let step = 0; step <= 3600; step += 1) {
        const angle = (reverse ? -1 : 1) * step * Math.PI / 1800;
        const moving = endpoint('target', radius * Math.cos(angle) - 80, radius * Math.sin(angle) - 16, 160, 32);
        const [from, to] = reverse ? [moving, fixed] : [fixed, moving];
        const boxes = [from, to];
        const board = boardFor(boxes);
        board.arrows.edge = { from: from.id, to: to.id };
        const router = canvasArrowRouter(boxes, scale);
        const fresh = router.bound(from, to)!;
        const cached = getArrowRoutes(board, boxes, scale, router, memory).arrows[0]?.geometry;
        expect(cached).toBeDefined();
        expect(cached!.start).toEqual(fresh.start);
        expect(cached!.end).toEqual(fresh.end);
        assertEnds(fresh, from, to);
        assertClear(fresh, boxes, -0.01);
        const positions = [
          { x: fresh.start.x - from.rect.x, y: fresh.start.y - from.rect.y },
          { x: fresh.end.x - to.rect.x, y: fresh.end.y - to.rect.y },
        ];
        if (previous) for (let end = 0; end < 2; end += 1) {
          expect(span(previous[end], positions[end]), `${step / 10} degrees, end ${end}`).toBeLessThan(1.3);
        }
        previous = positions;
        const preview = canvasArrowRouter([fixed], scale).free(fixed, middle(moving.rect))!;
        expect(preview.start).toEqual(reverse ? fresh.end : fresh.start);
        expect(preview.end).toEqual(middle(moving.rect));
        assertEnds(preview, fixed);
      }
    });

  it('uses at most two soft endpoint bends with continuous inward attachments for the staircase layout', () => {
    const to = endpoint('target', 320, 145, 120, 32.3984375);
    const blockers = [nearCornerBlockers[0], endpoint('right', 176, 168, 96, 32.3984375)];
    const router = canvasArrowRouter([cornerSource, to, ...blockers], 1);
    for (const [from, target] of [[cornerSource, to], [to, cornerSource]]) {
      const geometry = router.bound(from, target)!;
      expect(bends(geometry)).toBeLessThanOrEqual(2);
      expect(routeLength(geometry)).toBeLessThan(210);
      assertEnds(geometry, from, target);
      assertClear(geometry, blockers, 7.25);
    }
  });

  it.each([[600, 20], [20, 600], [96, 32.3984375]])('joins adjacent sides without a jump for %s by %s boxes', (w, h) => {
    const from = endpoint('from', -w / 2, -h / 2, w, h);
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
      const corner = Math.atan2(sy * h, sx * w);
      for (const scale of [0.1, 1, 5]) {
        const positions = [-1e-7, 0, 1e-7].map(offset => {
          const radius = 4 * Math.max(w, h);
          const to = endpoint('to', radius * Math.cos(corner + offset) - w / 2,
            radius * Math.sin(corner + offset) - h / 2, w, h);
          const geometry = canvasArrowRouter([from, to], scale).bound(from, to)!;
          assertEnds(geometry, from, to);
          return [geometry.start, { x: geometry.end.x - to.rect.x, y: geometry.end.y - to.rect.y }];
        });
        for (let i = 1; i < positions.length; i += 1) for (let end = 0; end < 2; end += 1) {
          expect(span(positions[i][end], positions[i - 1][end])).toBeLessThan(0.01);
        }
      }
    }
  });

  it('keeps a short straight route at the continuous corner transition', () => {
    const from = endpoint('source', 0, 0, 200, 200);
    const to = endpoint('target', 201, 201, 200, 200);
    const geometry = canvasArrowRouter([from, to], 1).bound(from, to)!;
    expect(bends(geometry)).toBe(0);
    expect(routeLength(geometry)).toBeLessThanOrEqual(20);
    expect(geometry.start).toEqual({ x: 200, y: 200 });
    expect(geometry.end).toEqual({ x: 201, y: 201 });
    assertEnds(geometry, from, to);
  });

  it('keeps continuous attachments safe when narrow gates require a detour', () => {
    const from = endpoint('source', 0, 0, 400, 400);
    const to = endpoint('target', 1200, 400, 400, 400);
    const blockers = [
      endpoint('first-top', 449, -100, 2, 344), endpoint('first-bottom', 449, 276, 2, 400),
      endpoint('second-top', 1149, 0, 2, 524), endpoint('second-bottom', 1149, 556, 2, 400),
    ];
    const router = canvasArrowRouter([from, to, ...blockers], 1);
    const geometry = router.bound(from, to)!;
    expect(bends(geometry)).toBeLessThanOrEqual(4);
    expect(geometry.start.y).toBeGreaterThan(200);
    expect(geometry.start.y).toBeLessThan(300);
    expect(geometry.end.y).toBeGreaterThan(500);
    expect(geometry.end.y).toBeLessThan(600);
    assertEnds(geometry, from, to);
    assertClear(geometry, blockers, 7.25);
  });

  it('uses a short safe detour for the lower target and reattaches to the current layout', () => {
    const boxes = [cornerSource, cornerTarget, ...nearCornerBlockers];
    const geometry = canvasArrowRouter(boxes, 1).bound(cornerSource, cornerTarget)!;
    expect(routeLength(geometry)).toBeLessThan(300);
    expect(bends(geometry)).toBeGreaterThan(0);
    expect(bends(geometry)).toBeLessThanOrEqual(3);
    expect(span(geometry.pieces!.at(-2)!.end, geometry.end)).toBeGreaterThanOrEqual(10.5);
    assertEnds(geometry, cornerSource, cornerTarget);
    assertClear(geometry, nearCornerBlockers, 7.25);
    const original = structuredClone(geometry);
    const movedSource = endpoint('source', 134, 67, 96, 36);
    const movedTarget = endpoint('target', 258, 279, 120, 30);
    const moved = canvasArrowRouter([movedSource, movedTarget, ...nearCornerBlockers], 1);
    const next = moved.retain(movedSource, movedTarget, geometry) ?? moved.bound(movedSource, movedTarget)!;
    assertEnds(next, movedSource, movedTarget);
    assertClear(next, nearCornerBlockers, 7.25);
    expect(moved.retain(movedSource, movedTarget, next, false)).toEqual(next);
    expect(geometry).toEqual(original);
  });

  it('uses bend count within a bounded length premium', () => {
    const make = (x: number, twoBends: boolean) => {
      const end = { x: 100, y: 0 };
      const pieces = twoBends
        ? [{ end: { x: 25, y: -4 } }, { control: { x: 30, y: -5 }, end: { x: 35, y: -5 } },
          { end: { x: 65, y: -5 } }, { control: { x: 70, y: -5 }, end: { x: 75, y: -4 } }, { end }]
        : [{ end: { x: x / 2 - 2, y: -x / 2 + 2 } },
          { control: { x: x / 2, y: -x / 2 }, end: { x: x / 2 + 2, y: -x / 2 + 2 } }, { end }];
      return arrowhead({ start: { x: 0, y: 0 }, end, pieces })!;
    };
    const router = canvasArrowRouter([], 1);
    const short = make(0, true);
    const fewer = make(25, false);
    const long = make(150, false);
    expect(routeLength(fewer)).toBeGreaterThan(routeLength(short));
    expect(router.prefers(fewer, short)).toBe(true);
    expect(routeLength(long)).toBeGreaterThan(routeLength(short) * 1.25);
    expect(router.prefers(long, short)).toBe(false);
  });

  it('adopts a newly clear straight line on the first update after a blocker moves', () => {
    const memory: ArrowRouteMemory = new Map();
    const boxes = [source, target, wall];
    const board = boardFor(boxes);
    const first = getArrowRoutes(board, boxes, 1, canvasArrowRouter(boxes, 1), memory).arrows[0].geometry;
    const open = [source, target, endpoint('wall', 120, 120, 160, 110)];
    const router = canvasArrowRouter(open, 1);
    const next = getArrowRoutes(board, open, 1, router, memory).arrows[0].geometry;
    expect(bends(first)).toBeGreaterThan(0);
    expect(bends(next)).toBe(0);
    expect(next).toEqual(router.bound(source, target));
  });

  it('retains obstacle-side topology while reattaching moving endpoints, and rejects a newly blocked route', () => {
    const memory: ArrowRouteMemory = new Map();
    const boxes = [source, target, wall];
    const board = boardFor(boxes);
    const first = getArrowRoutes(board, boxes, 1, canvasArrowRouter(boxes, 1), memory).arrows[0].geometry;
    const movedTarget = endpoint('target', 383, 2);
    const moved = [source, movedTarget, wall];
    const next = getArrowRoutes(board, moved, 1, canvasArrowRouter(moved, 1), memory).arrows[0].geometry;
    expect(next.pieces?.flatMap(piece => piece.control ?? [])).toEqual(first.pieces?.flatMap(piece => piece.control ?? []));
    assertEnds(next, source, movedTarget);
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

  it.each([0, 1, 2, 3])('enforces the strict 40-degree threshold on rotated side %s', turns => {
    const rotate = ({ x, y }: Point): Point => [ { x, y }, { x: -y, y: x }, { x: -x, y: -y }, { x: y, y: -x } ][turns];
    const a = rotate({ x: -10, y: -200 });
    const b = rotate({ x: 10, y: 200 });
    const from = endpoint('from', Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(a.x - b.x), Math.abs(a.y - b.y));
    const router = canvasArrowRouter([from], 1);
    for (const angle of [39.99, 40, 40.01, 90]) {
      const cursor = rotate({ x: 110, y: 110 / Math.tan(angle * Math.PI / 180) });
      const shaft = router.free(from, cursor);
      expect(shaft).not.toBeNull();
      if (angle === 90) expect(bends(shaft!)).toBe(0);
      if (shaft) {
        expect(shaft.end).toEqual(cursor);
        assertEnds(shaft, from);
      }
    }
  });

  it.each([39.99, 40, 40.01, 90])('checks the retained quadratic tangent at %s degrees in both directions', angle => {
    const blocker = endpoint('blocker', 130, -15, 125, 50);
    const router = canvasArrowRouter([source, target, blocker], 1);
    const start = { x: 30, y: 40 };
    const end = { x: 380, y: 20 };
    const turn = { x: 350, y: 20 + 30 / Math.tan(angle * Math.PI / 180) };
    const a = { x: 100, y: 130 };
    const outer = { x: 285, y: 130 };
    const b = { x: 320, y: 20 + 60 / Math.tan(angle * Math.PI / 180) + 0.02 };
    const forward = arrowhead({ start, end, pieces: [{ end: a }, { end: outer }, { end: b }, { control: turn, end }] })!;
    const reverse = arrowhead({ start: end, end: start, pieces: [{ control: turn, end: b }, { end: outer }, { end: a }, { end: start }] })!;
    for (const [from, to, shaft] of [[source, target, forward], [target, source, reverse]] as const) {
      const retained = router.retain(from, to, shaft, false);
      if (angle > 40) {
        expect(retained).toEqual(shaft);
        assertEnds(retained!, from, to);
        assertClear(retained!, [blocker], 7.25);
      } else {
        expect(retained).toBeNull();
      }
    }
  });

  it.each([[1, 200], [0.1, 200], [1, 8]])('passes continuously through a corner at scale %s', (scale, size) => {
    const from = endpoint('from', 0, 0, size, size);
    const positions = [-0.00001, 0, 0.00001].map(offset => {
      const to = endpoint('to', 400, 400 + offset, size, size);
      const geometry = canvasArrowRouter([from, to], scale).bound(from, to)!;
      assertEnds(geometry, from, to);
      return [geometry.start, { x: geometry.end.x - to.rect.x, y: geometry.end.y - to.rect.y }];
    });
    for (let i = 1; i < positions.length; i += 1) for (let end = 0; end < 2; end += 1) {
      expect(span(positions[i - 1][end], positions[i][end])).toBeLessThan(0.001);
    }
  });

  it('preserves fan ordering in each direction and allows duplicate connectors', () => {
    const hub = endpoint('hub', 0, 0, 200, 300);
    const leaves = [0, 90, 180, 270].map((y, i) => endpoint(`leaf-${i}`, 420, y));
    const boxes = [hub, ...leaves];
    const router = canvasArrowRouter(boxes, 1);
    const outgoing = leaves.map(leaf => router.bound(hub, leaf)!.start.y);
    const incoming = leaves.map(leaf => router.bound(leaf, hub)!.end.y);
    expect(incoming).toEqual(outgoing);
    for (let i = 1; i < leaves.length; i += 1) {
      expect(outgoing[i] - outgoing[i - 1]).toBeGreaterThan(0);
    }
    const board = boardFor(boxes);
    board.arrows = { first: { from: hub.id, to: leaves[0].id }, second: { from: hub.id, to: leaves[0].id } };
    const routes = getArrowRoutes(board, boxes);
    expect(routes.arrows.map(arrow => arrow.geometry)).toEqual([router.bound(hub, leaves[0]), router.bound(hub, leaves[0])]);
  });

  it('routes around a corner obstacle without moving the continuous attachments', () => {
    const from = endpoint('from', 0, 0, 200, 200);
    const to = endpoint('to', 400, 240, 200, 200);
    const blocker = endpoint('blocker', 210, 166, 4, 4);
    const router = canvasArrowRouter([from, to, blocker], 1);
    const routed = router.bound(from, to)!;
    expect(routed).toBeDefined();
    expect(bends(routed)).toBeLessThanOrEqual(2);
    assertEnds(routed, from, to);
    assertClear(routed, [blocker], 7.25);
  });

  it('omits a route when an endpoint opening requires outward adjustment', () => {
    const from = endpoint('from', 0, 0, 200, 200);
    const to = endpoint('to', 480, 75, 60, 50);
    const blockers = [
      endpoint('top', -20, -30, 220, 30), endpoint('left', -20, 0, 20, 220),
      endpoint('bottom', 0, 200, 240, 30), endpoint('upper', 200, -30, 110, 38),
      endpoint('lower', 200, 32, 110, 230),
    ];
    const router = canvasArrowRouter([from, to, ...blockers], 1);
    expect(router.bound(from, to)).toBeNull();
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
