import { describe, expect, it } from 'vitest';
import { createArrowRouter, type ArrowEndpoint } from '../../src/shared/arrow-routing';
import { emptyBoard } from '../../src/shared/board';
import { clipArrow, type ArrowGeometry, type Point, type Rect } from '../../src/shared/geometry';
import {
  canvasArrowRouter, getArrowRoutes, type ArrowRouteMemory,
} from '../../src/renderer/editor/viewport';

const endpoint = (id: string, x: number, y: number, w = 60, h = 40): ArrowEndpoint =>
  ({ id, rect: { x, y, w, h } });
const source = endpoint('source', 0, 0);
const target = endpoint('target', 380, 0);
const wall = endpoint('wall', 120, -25, 160, 110);
const midpoint = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

function segmentOverlapsBox(a: Point, b: Point, rect: Rect): boolean {
  let enter = 0;
  let exit = 1;
  for (const [start, delta, low, high] of [
    [a.x, b.x - a.x, rect.x, rect.x + rect.w],
    [a.y, b.y - a.y, rect.y, rect.y + rect.h],
  ]) {
    if (delta === 0) {
      if (start < low || start > high) return false;
      continue;
    }
    const first = (low - start) / delta;
    const last = (high - start) / delta;
    enter = Math.max(enter, Math.min(first, last));
    exit = Math.min(exit, Math.max(first, last));
    if (enter > exit) return false;
  }
  return true;
}

function quadraticMayOverlapBox(a: Point, control: Point, b: Point, rect: Rect, remaining = 24): boolean {
  if (Math.min(a.x, control.x, b.x) > rect.x + rect.w || Math.max(a.x, control.x, b.x) < rect.x
    || Math.min(a.y, control.y, b.y) > rect.y + rect.h || Math.max(a.y, control.y, b.y) < rect.y) return false;
  if (segmentOverlapsBox(a, a, rect) || segmentOverlapsBox(b, b, rect) || remaining === 0) return true;
  const left = midpoint(a, control);
  const right = midpoint(control, b);
  const middle = midpoint(left, right);
  return quadraticMayOverlapBox(a, left, middle, rect, remaining - 1)
    || quadraticMayOverlapBox(middle, right, b, rect, remaining - 1);
}

function clearanceFailures(geometry: ArrowGeometry, scene: readonly ArrowEndpoint[], padding: number) {
  return scene.flatMap(({ id, rect }) => {
    if (id === 'source' || id === 'target') return [];
    const guard = { x: rect.x - padding, y: rect.y - padding, w: rect.w + 2 * padding, h: rect.h + 2 * padding };
    const failures: string[] = [];
    let begin = geometry.start;
    for (const { end, control } of geometry.pieces ?? [{ end: geometry.end }]) {
      const overlaps = control ? quadraticMayOverlapBox(begin, control, end, guard) : segmentOverlapsBox(begin, end, guard);
      if (overlaps) failures.push(`${id}:${control ? 'curve' : 'shaft'}`);
      begin = end;
    }
    if (segmentOverlapsBox(geometry.end, geometry.left, guard)) failures.push(`${id}:left-arm`);
    if (segmentOverlapsBox(geometry.end, geometry.right, guard)) failures.push(`${id}:right-arm`);
    return failures;
  });
}

const paddingAt = (scale: number) => 4 + (Math.max(3.5, 1 / scale) + 3) / 2;

const farTarget = endpoint('target', 6500, 0);
const tallWall = endpoint('tall-wall', 5500, -600, 60, 4200);
const lowWalls = Array.from({ length: 169 }, (_, i) => endpoint(`low-${i}`, 120 + i * 26, 0, 12, 40));
const remoteBoxes = Array.from({ length: 128 }, (_, i) => endpoint(`remote-${i}`, 120 + i * 26, 4000, 12, 40));
const longScene = [source, farTarget, tallWall, ...lowWalls, ...remoteBoxes];
const enclosedScene = [
  ...longScene.slice(0, -4),
  endpoint('ring-left', 6480, -20, 10, 80),
  endpoint('ring-right', 6570, -20, 10, 80),
  endpoint('ring-top', 6480, -20, 100, 10),
  endpoint('ring-bottom', 6480, 50, 100, 10),
];
const longPath = {
  start: { x: 60, y: 20 }, end: { x: 6500, y: 20 },
  left: { x: 6491, y: 15 }, right: { x: 6491, y: 25 },
  pieces: [{ end: { x: 85, y: -700 } }, { end: { x: 6400, y: -700 } },
    { end: { x: 6400, y: 20 } }, { end: { x: 6500, y: 20 } }],
};

const ceiling = endpoint('ceiling', 80, -100, 280, 114);
const floor = endpoint('floor', 80, 30, 280, 100);

function boardForEdge() {
  const board = emptyBoard();
  board.arrows.edge = { from: source.id, to: target.id };
  return board;
}

describe('routing prototype', () => {
  it('rejects intermediate curve contact, tangency, and arrowhead-only contact independently of router geometry checks', () => {
    const start = { x: 0, y: 0 };
    const end = { x: 90, y: 0 };
    const control = { x: 45, y: 90 };
    const geometry = { start, end, pieces: [{ end, control }], left: { x: 80, y: -10 }, right: { x: 80, y: 10 } };
    const obstacles = [
      endpoint('between-samples', 29.995, 39.995, 0.01, 0.01),
      endpoint('tangent', 44.9, 45, 0.2, 0.01),
      endpoint('arm', 84.9, -5.1, 0.2, 0.2),
      endpoint('inside-hull-only', 60, 64, 1, 1),
    ];
    expect(clearanceFailures(geometry, obstacles, 0))
      .toEqual(['between-samples:curve', 'tangent:curve', 'arm:left-arm']);
  });

  it('finds and retains a safe detour around a blocker beyond the first 128 waypoint sources', () => {
    expect(longScene).toHaveLength(300);
    const direct = clipArrow(source.rect, farTarget.rect)!;
    expect(clearanceFailures(direct, longScene, paddingAt(1)).filter(failure => failure.endsWith(':shaft')))
      .toHaveLength(170);
    expect(clearanceFailures(longPath, longScene, paddingAt(1))).toEqual([]);
    const router = canvasArrowRouter(longScene, 1);
    const route = router.bound(source, farTarget);
    expect(route).not.toBeNull();
    expect(clearanceFailures(route!, longScene, paddingAt(1))).toEqual([]);
    const retained = router.retain(source, farTarget, route!, false);
    expect(retained).toEqual(route);
    expect(clearanceFailures(retained!, longScene, paddingAt(1))).toEqual([]);
  });

  it('keeps the complete obstacle index for managed Tree routes and reports enclosed targets', () => {
    const board = emptyBoard(2);
    board.arrows.edge = { from: source.id, to: farTarget.id };
    board.trees = { tree: { x: 0, y: 0, layout: 'tree', members: [source.id, farTarget.id],
      order: { roots: [source.id], children: { [source.id]: [farTarget.id] } } } };
    const policy = { kind: 'managed', settled: true } as const;
    const routes = getArrowRoutes(board, longScene, 1, undefined, undefined, policy);
    expect(routes.blocked).toEqual([]);
    expect(clearanceFailures(routes.arrows[0].geometry, longScene, paddingAt(1))).toEqual([]);
    expect(getArrowRoutes(board, enclosedScene, 1, undefined, undefined, policy)).toEqual({ arrows: [], blocked: ['edge'] });
  });

  it('returns no route to an endpoint enclosed by multiple blockers in a 300-object scene', () => {
    expect(enclosedScene).toHaveLength(300);
    expect(canvasArrowRouter(enclosedScene, 1).bound(source, farTarget)).toBeNull();
  });

  it('invalidates a retained route immediately when an unrelated moving object intersects it', () => {
    const board = boardForEdge();
    const memory: ArrowRouteMemory = new Map();
    const initial = [source, target, wall, endpoint('mover', 180, -300, 20, 20)];
    const first = getArrowRoutes(board, initial, 1, canvasArrowRouter(initial, 1), memory).arrows[0].geometry;
    expect(clearanceFailures(first, initial, paddingAt(1))).toEqual([]);
    const turn = first.pieces!.find(piece => piece.control)!.control!;
    const moved = [source, target, wall, endpoint('mover', turn.x - 12, turn.y - 12, 24, 24)];
    expect(clearanceFailures(first, moved, paddingAt(1))).toContain('mover:curve');
    const router = canvasArrowRouter(moved, 1);
    expect(router.retain(source, target, first, false)).toBeNull();
    const repaired = getArrowRoutes(board, moved, 1, router, memory);
    expect(repaired.blocked).toEqual([]);
    expect(clearanceFailures(repaired.arrows[0].geometry, moved, paddingAt(1))).toEqual([]);
  });

  it('proves narrow corridor clearance, and rejects retained geometry when the opening closes', () => {
    const elevatedSource = endpoint('source', 0, 2);
    const elevatedTarget = endpoint('target', 380, 2);
    const open = [elevatedSource, elevatedTarget, ceiling, floor];
    const routerFor = (scene: readonly ArrowEndpoint[]) =>
      createArrowRouter(scene, { strokeRadius: 3.25, standardArm: 1 });
    const route = routerFor(open).bound(elevatedSource, elevatedTarget)!;
    expect(route.pieces).toBeUndefined();
    expect(clearanceFailures(route, open, paddingAt(1))).toEqual([]);
    const closed = [elevatedSource, elevatedTarget, ceiling, endpoint('floor', 80, 28, 280, 102)];
    expect(clearanceFailures(route, closed, paddingAt(1))).toContain('floor:shaft');
    const router = routerFor(closed);
    expect(router.retain(elevatedSource, elevatedTarget, route, false)).toBeNull();
    const detour = router.bound(elevatedSource, elevatedTarget);
    expect(detour).not.toBeNull();
    expect(clearanceFailures(detour!, closed, paddingAt(1))).toEqual([]);
  });

  it('validates true quadratic pieces and both arms at overview scale', () => {
    const scale = 0.1;
    const nearArm = endpoint('near-arm', 350, 39, 18, 16);
    const scene = [source, target, nearArm];
    const direct = clipArrow(source.rect, target.rect, { minimumArm: 30 })!;
    expect(clearanceFailures(direct, scene, paddingAt(scale))).toEqual(['near-arm:right-arm']);
    const route = canvasArrowRouter(scene, scale).bound(source, target)!;
    expect(route.pieces?.some(piece => piece.control)).toBe(true);
    expect(clearanceFailures(route, scene, paddingAt(scale))).toEqual([]);
  });

  it.skipIf(process.env.WHITEBOARD_ROUTING_TIMINGS !== '1')('records repeated Node timings', () => {
    const open = [source, target];
    const first = canvasArrowRouter([source, target, wall], 1).bound(source, target)!;
    const turn = first.pieces!.find(piece => piece.control)!.control!;
    const moved = [source, target, wall, endpoint('mover', turn.x - 12, turn.y - 12, 24, 24)];
    const chain = (length: number) => {
      const board = emptyBoard();
      const boxes = Array.from({ length }, (_, i) => endpoint(`node-${i}`, i * 94, 0, 50 + i % 19, 32 + i % 13));
      for (let i = 1; i < length; i += 1) board.arrows[`edge-${i}`] = { from: boxes[i - 1].id, to: boxes[i].id };
      return () => getArrowRoutes(board, boxes);
    };
    const work = {
      directChain40: chain(40),
      directChain300: chain(300),
      direct: () => canvasArrowRouter(open, 1).bound(source, target),
      movingRepair: () => {
        const router = canvasArrowRouter(moved, 1);
        return router.retain(source, target, first, false) ?? router.bound(source, target);
      },
      longRoute: () => canvasArrowRouter(longScene, 1).bound(source, farTarget),
      enclosedTarget: () => canvasArrowRouter(enclosedScene, 1).bound(source, farTarget),
      longOracle: () => clearanceFailures(longPath, longScene, paddingAt(1)),
    };
    for (const [name, run] of Object.entries(work)) {
      for (let i = 0; i < 10; i += 1) run();
      const samples = Array.from({ length: 50 }, () => {
        const start = performance.now();
        run();
        return performance.now() - start;
      }).sort((a, b) => a - b);
      console.log(JSON.stringify({ name, p50: samples[24], p95: samples[47], p99: samples[49], samples }));
    }
  }, 60000);
});
