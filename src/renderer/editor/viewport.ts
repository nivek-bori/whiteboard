import {
  arrowPath, arrowStrokeWidth, ARROW_OBSTACLE_PADDING, clipArrow, clipArrowShaft, distanceToArrowHead, distanceToSegment, pointInRect, shaftPath, shaftSegments,
  type ArrowGeometry, type Camera, type Point, type Rect,
} from '../../shared/geometry';
import { createArrowRouter, portPoint, type ArrowEndpoint, type ArrowPort, type ArrowPortSide } from '../../shared/arrow-routing';
import { crossingPaintPaths, hasShallowCrossing } from '../../shared/arrow-crossings';
import { type Board } from '../../shared/board';
import { layoutMetrics, recordLayoutMetric } from './layout-metrics';
import type { PositionedBox } from './layout';
import { paintTolerance, samePaintHead, subpixelShaft, type PaintDetail } from './paint-detail';

export { arrowPath, arrowStrokeWidth } from '../../shared/geometry';

export type VisibleArrow = { id: string; geometry: ArrowGeometry; paintPath?: string; overviewPath?: string };
export type ArrowRoutingMode = 'tree' | 'graph' | 'none';
export type ArrowRoutingWork = { safetyRepairs: number; safetyMs: number; qualitySearches: number; qualityMs: number; qualityRemaining: number };
export type ArrowRoutingPolicy = { kind: 'legacy' | 'projection' }
  | { kind: 'managed'; settled: boolean; detail?: PaintDetail; onWork?: (work: ArrowRoutingWork) => void };
type RememberedRoute = {
  from: string; to: string; scale: number; source: Rect; target: Rect; geometry: ArrowGeometry;
  mode?: ArrowRoutingMode; fromPort?: ArrowPort; toPort?: ArrowPort; lane?: number;
};
export type ArrowRouteMemory = Map<string, RememberedRoute>;
type RoutingResult = { arrows: VisibleArrow[]; blocked: string[] };
type RouteScene = {
  kind: ArrowRoutingPolicy['kind']; rects: Map<string, Rect>; pendingQuality: Set<string>;
  unavailable: Map<string, Pick<RememberedRoute, 'from' | 'to' | 'fromPort' | 'toPort' | 'mode'>>;
  topology?: string;
  scale?: number;
};
type Router = ReturnType<typeof canvasArrowRouter>;
const scenes = new WeakMap<ArrowRouteMemory, RouteScene>();
const compareIds = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;

function sameRect(a: Rect, b: Rect): boolean {
  return a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
}

function swept(a: Rect, b: Rect): Rect {
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}

function intersects(a: Rect, b: Rect, padding: number): boolean {
  return a.x <= b.x + b.w + padding && b.x <= a.x + a.w + padding
    && a.y <= b.y + b.h + padding && b.y <= a.y + a.h + padding;
}

export function routeBounds(geometry: ArrowGeometry): Rect {
  let bounds: Rect = { ...geometry.start, w: 0, h: 0 };
  function include(point: Point) { bounds = swept(bounds, { ...point, w: 0, h: 0 }); }
  for (const { end, control } of geometry.pieces ?? []) {
    include(end);
    if (control) include(control);
  }
  include(geometry.end);
  include(geometry.left);
  include(geometry.right);
  return bounds;
}

function portAt(rect: Rect, p: Point): ArrowPort {
  const candidates: [ArrowPortSide, number][] = [
    ['top', Math.abs(p.y - rect.y)], ['right', Math.abs(p.x - rect.x - rect.w)],
    ['bottom', Math.abs(p.y - rect.y - rect.h)], ['left', Math.abs(p.x - rect.x)],
  ];
  const [side] = candidates.sort((a, b) => a[1] - b[1])[0];
  const fraction = side === 'top' || side === 'bottom' ? (p.x - rect.x) / rect.w : (p.y - rect.y) / rect.h;
  return { side, fraction: Number.isFinite(fraction) ? Math.max(0, Math.min(1, fraction)) : 0.5 };
}

function reservePort(rect: Rect, preferred: ArrowPort, occupied: readonly ArrowPort[]): ArrowPort {
  const used = occupied.filter(port => port.side === preferred.side).map(port => port.fraction).sort((a, b) => a - b);
  const dimension = preferred.side === 'top' || preferred.side === 'bottom' ? rect.w : rect.h;
  const margin = Math.min(0.2, 4 / Math.max(1, dimension));
  const wanted = Math.max(margin, Math.min(1 - margin, preferred.fraction));
  if (used.every(value => Math.abs(value - wanted) * dimension >= 8)) return { ...preferred, fraction: wanted };
  const endpoints = [margin, ...used.filter(value => value >= margin && value <= 1 - margin), 1 - margin];
  let fraction = wanted;
  let score = -Infinity;
  for (let i = 1; i < endpoints.length; i += 1) {
    const lo = endpoints[i - 1], hi = endpoints[i];
    const center = lo + (hi - lo) / 2;
    const fit = (hi - lo) / 2 - Math.abs(center - wanted) * 0.15;
    if (hi > lo && fit > score) { fraction = center; score = fit; }
  }
  return { ...preferred, fraction };
}

function changedRects(state: RouteScene, boxes: readonly ArrowEndpoint[]) {
  const next = new Map(boxes.map(({ id, rect }) => [id, { ...rect }]));
  const changed: Rect[] = [];
  const cleared: Rect[] = [];
  for (const [id, old] of state.rects) {
    const current = next.get(id);
    if (!current || !sameRect(old, current)) {
      cleared.push(old);
      if (current) changed.push(swept(old, current));
    }
  }
  for (const [id, current] of next) if (!state.rects.has(id)) changed.push(current);
  state.rects = next;
  return { changed, cleared };
}

function routeLength(route: ArrowGeometry) {
  return shaftSegments(route).reduce((sum, [a, b]) => sum + Math.hypot(b.x - a.x, b.y - a.y), 0);
}

function translatedRoute(route: ArrowGeometry, x: number, y: number): ArrowGeometry {
  const move = (p: Point) => ({ x: p.x + x, y: p.y + y });
  return { start: move(route.start), end: move(route.end), left: move(route.left), right: move(route.right),
    ...(route.pieces && { pieces: route.pieces.map(piece => ({ end: move(piece.end),
      ...(piece.control && { control: move(piece.control) }),
    })) }),
  };
}

const ARROW_HIT_RADIUS = 6;

export function canvasArrowRouter(boxes: readonly ArrowEndpoint[], scale: number, managed = false) {
  const metrics = managed ? layoutMetrics() : undefined;
  return createArrowRouter(boxes, {
    // Reserve the selected colored connector's halo so selection never changes the route.
    strokeRadius: (arrowStrokeWidth(scale) + 3) / 2,
    minimumArm: 3 / scale,
    onIndex: metrics ? (ms, count) => recordLayoutMetric(metrics, 'route-index', ms, count) : undefined,
  });
}

export function selectionHaloWidth(scale: number): number {
  return arrowStrokeWidth(scale) + 3;
}

export const initialCamera: Camera = { x: 0, y: 0, scale: 1 };

export function getArrowRoutes(
  board: Board, boxes: readonly ArrowEndpoint[], scale = 1,
  suppliedRouter?: ReturnType<typeof canvasArrowRouter>,
  memory?: ArrowRouteMemory,
  policy: ArrowRoutingPolicy = { kind: 'legacy' },
): RoutingResult {
  const managed = policy.kind === 'managed';
  const metrics = managed ? layoutMetrics() : undefined;
  const router = suppliedRouter ?? canvasArrowRouter(boxes, scale, managed);
  const routeStart = metrics ? performance.now() : 0;
  let state = memory && scenes.get(memory);
  if (!state || state.kind !== policy.kind) {
    if (state) memory?.clear();
    state = { kind: policy.kind, rects: new Map(), pendingQuality: new Set(), unavailable: new Map() };
    if (memory) scenes.set(memory, state);
  }
  const settled = policy.kind !== 'managed' || policy.settled;
  const { changed, cleared } = changedRects(state, boxes);
  const byId = new Map(boxes.map(box => [box.id, box]));
  const modes = new Map<string, ArrowRoutingMode>();
  if (policy.kind === 'managed' && board.schemaVersion === 2) {
    for (const tree of Object.values(board.trees ?? {})) {
      for (const id of tree.members) modes.set(id, tree.layout);
    }
  }
  if (memory) for (const [id, old] of memory) {
    const arrow = board.arrows[id];
    if (!Object.hasOwn(board.arrows, id) || arrow.from !== old.from || arrow.to !== old.to
      || modes.get(arrow.from) !== old.mode || !byId.has(arrow.from) || !byId.has(arrow.to)) {
      memory.delete(id);
      state.pendingQuality.delete(id);
    }
  }

  const arrows: VisibleArrow[] = [];
  const visible = new Map<string, VisibleArrow>();
  const blocked: string[] = [];
  const entries = Object.entries(board.arrows);
  const ordered = policy.kind === 'managed' ? [...entries].sort(([a], [b]) => compareIds(a, b)) : entries;
  const topology = JSON.stringify(ordered.map(([id, { from, to }]) => [id, from, to, modes.get(from)]));
  const retryUnavailable = changed.length > 0 || cleared.length > 0 || state.topology !== topology
    || state.scale !== scale || (settled && state.pendingQuality.size > 0);
  state.topology = topology;
  state.scale = scale;
  for (const [id, old] of state.unavailable) {
    const arrow = board.arrows[id];
    if (!Object.hasOwn(board.arrows, id) || arrow.from !== old.from || arrow.to !== old.to
      || modes.get(arrow.from) !== old.mode || !byId.has(arrow.from) || !byId.has(arrow.to)) state.unavailable.delete(id);
  }
  const assigned = new Map<string, Map<string, ArrowPort>>();
  function assign(id: string, key: string, port?: ArrowPort) {
    if (!port) return;
    const onBox = assigned.get(id) ?? new Map<string, ArrowPort>();
    onBox.set(key, port);
    assigned.set(id, onBox);
  }
  if (modes.size) for (const [id, old] of [...(memory ?? []), ...state.unavailable]) {
    assign(old.from, id + '/from', old.fromPort);
    assign(old.to, id + '/to', old.toPort);
  }

  for (const [id, { from, to }] of ordered) {
    if (modes.get(from) !== 'graph') continue;
    const source = byId.get(from), target = byId.get(to);
    if (!source || !target) continue;
    const geometry = clipArrow(source.rect, target.rect, { minimumArm: 3 / scale });
    if (geometry) visible.set(id, { id, geometry });
    else blocked.push(id);
  }

  const padding = ARROW_OBSTACLE_PADDING + selectionHaloWidth(scale) / 2;
  const work: ArrowRoutingWork = { safetyRepairs: 0, safetyMs: 0, qualitySearches: 0, qualityMs: 0, qualityRemaining: 0 };
  const reportWork = policy.kind === 'managed' ? policy.onWork : undefined;
  let qualityBudget = settled ? 4 : 0;
  const routingOrder = modes.size ? [...ordered].sort(([, a], [, b]) =>
    Number(modes.get(b.from) === 'none') - Number(modes.get(a.from) === 'none')) : ordered;
  for (const [id, { from, to }] of routingOrder) {
    const mode = modes.get(from);
    if (mode === 'graph') continue;
    const source = byId.get(from), target = byId.get(to);
    if (!source || !target) continue;
    const old = memory?.get(id);
    const unavailable = state.unavailable.get(id);
    if (unavailable && !retryUnavailable) {
      blocked.push(id);
      continue;
    }
    const accepts = (geometry: ArrowGeometry) => mode !== 'tree'
      || [...visible.values()].every(other => !hasShallowCrossing(geometry, other.geometry));
    const clipped = mode === 'tree' ? clipArrowShaft(source.rect, target.rect) : null;
    const fromPort = (old ?? unavailable)?.fromPort ?? (clipped && reservePort(source.rect, portAt(source.rect, clipped.start), [...assigned.get(from)?.values() ?? []])) ?? undefined;
    const toPort = (old ?? unavailable)?.toPort ?? (clipped && reservePort(target.rect, portAt(target.rect, clipped.end), [...assigned.get(to)?.values() ?? []])) ?? undefined;
    let geometry: ArrowGeometry | null = null;
    let lane = old?.lane ?? 0;
    if (old?.scale === scale) {
      const bounds = routeBounds(old.geometry);
      if (old.geometry.pieces && cleared.some(rect => intersects(bounds, rect, padding))) state.pendingQuality.add(id);
      if (sameRect(source.rect, old.source) && sameRect(target.rect, old.target)
        && !changed.some(rect => intersects(bounds, rect, padding))) {
        geometry = old.geometry;
      } else {
        const dx = source.rect.x - old.source.x, dy = source.rect.y - old.source.y;
        const translated = Math.abs(target.rect.x - old.target.x - dx) < 1e-6
          && Math.abs(target.rect.y - old.target.y - dy) < 1e-6
          && source.rect.w === old.source.w && source.rect.h === old.source.h
          && target.rect.w === old.target.w && target.rect.h === old.target.h;
        let retained = translated ? translatedRoute(old.geometry, dx, dy) : old.geometry;
        const fixed = retainedWithPorts(retained, source, target, fromPort, toPort);
        retained = fixed ?? retained;
        geometry = router.retain(source, target, retained, !translated && !fixed);
      }
      if (geometry && !accepts(geometry)) geometry = null;
    }
    const improve = geometry !== null && qualityBudget > 0 && state.pendingQuality.has(id);
    if (improve) qualityBudget -= 1;
    if (improve || !geometry) {
      state.pendingQuality.delete(id);
      const began = reportWork && performance.now();
      const candidate = mode === 'tree'
        ? router.tree(source, target, { from: fromPort, to: toPort, accept: accepts })
          ?? ((fromPort || toPort) ? router.tree(source, target, { accept: accepts }) : null)
        : router.bound(source, target);
      if (began !== undefined) {
        const elapsed = performance.now() - began;
        if (improve) { work.qualitySearches += 1; work.qualityMs += elapsed; }
        else { work.safetyRepairs += 1; work.safetyMs += elapsed; }
      }
      if (!geometry || (candidate && routeLength(candidate) + 12 < routeLength(geometry) * 0.8)) {
        geometry = candidate;
        lane = 0;
      }
    }
    if (!geometry) {
      memory?.delete(id);
      state.unavailable.set(id, { from, to, mode, fromPort, toPort });
      assign(from, id + '/from', fromPort);
      assign(to, id + '/to', toPort);
      blocked.push(id);
      continue;
    }
    if (mode === 'tree' && lane === 0 && geometry !== old?.geometry) {
      const parallel = [...visible.values()].filter(other => modes.get(board.arrows[other.id]?.from) === 'tree'
        && sharesCorridor(geometry!, other.geometry));
      if (parallel.length) {
        const lanes = new Set(parallel.map(other => memory?.get(other.id)?.lane ?? 0));
        const separated = separateLane(geometry, source, target, router, accepts, parallel, lanes, old?.lane ?? 0);
        if (separated) ({ geometry, lane } = separated);
      }
    }
    state.unavailable.delete(id);
    const start = mode === 'tree' ? portAt(source.rect, geometry.start) : undefined;
    const end = mode === 'tree' ? portAt(target.rect, geometry.end) : undefined;
    assign(from, id + '/from', start);
    assign(to, id + '/to', end);
    visible.set(id, { id, geometry });
    memory?.set(id, { from, to, scale, source: { ...source.rect }, target: { ...target.rect },
      geometry, mode, fromPort: start, toPort: end, lane });
  }

  if (metrics) recordLayoutMetric(metrics, 'route', performance.now() - routeStart, entries.length);
  const paint = managed && modes.size ? crossingPaintPaths([...visible.values()], scale, selectionHaloWidth(scale),
    metrics ? (crossingMs, pairs, fragmentMs, paths) => {
      recordLayoutMetric(metrics, 'crossing', crossingMs, pairs);
      recordLayoutMetric(metrics, 'fragment', fragmentMs, paths);
    } : undefined) : undefined;
  const detail = policy.kind === 'managed' && policy.detail;
  const tolerance = detail && detail !== 'full' ? paintTolerance(detail, scale) : 0;
  let occupied: Map<string, Rect> | undefined;
  for (const [id, { from, to }] of entries) {
    const arrow = visible.get(id);
    if (!arrow) continue;
    const paintPath = paint?.get(id);
    const candidate = tolerance && !paintPath && modes.get(from) === 'tree' && subpixelShaft(arrow.geometry, tolerance);
    if (candidate) {
      occupied ??= new Map([...visible].map(([edge, { geometry }]) => [edge, routeBounds(geometry)]));
      const bounds = occupied.get(id)!;
      const isolated = [...occupied].every(([edge, other]) => edge === id || !intersects(bounds, other, tolerance));
      if (isolated) {
        const checked = router.retain(byId.get(from)!, byId.get(to)!, candidate, false);
        if (checked && samePaintHead(arrow.geometry, checked, tolerance)) {
          arrows.push({ ...arrow, overviewPath: arrowPath(checked) });
          continue;
        }
      }
    }
    arrows.push(paintPath ? { ...arrow, paintPath } : arrow);
  }
  work.qualityRemaining = state.pendingQuality.size;
  reportWork?.(work);
  if (metrics) recordLayoutMetric(metrics, 'preparation', performance.now() - routeStart, entries.length);
  return { arrows, blocked };
}

function retainedWithPorts(geometry: ArrowGeometry, source: ArrowEndpoint, target: ArrowEndpoint, from?: ArrowPort, to?: ArrowPort) {
  if (!from || !to) return undefined;
  const start = portPoint(source.rect, from), end = portPoint(target.rect, to);
  return { ...geometry, start, end, ...(geometry.pieces && {
    pieces: geometry.pieces.map((piece, i, pieces) => i === pieces.length - 1 ? { ...piece, end } : piece),
  }) };
}

function sharesCorridor(a: ArrowGeometry, b: ArrowGeometry, maxSeparation = 12): boolean {
  const minSpan = 24;
  for (const [p, q] of shaftSegments(a)) {
    const dx = q.x - p.x, dy = q.y - p.y, span = Math.hypot(dx, dy);
    if (span < minSpan) continue;
    for (const [r, s] of shaftSegments(b)) {
      const distance = (v: Point) => ((v.x - p.x) * dy - (v.y - p.y) * dx) / span;
      const projection = (v: Point) => ((v.x - p.x) * dx + (v.y - p.y) * dy) / span;
      const first = projection(r), last = projection(s);
      const lo = Math.max(0, Math.min(first, last)), hi = Math.min(span, Math.max(first, last));
      if (hi - lo < minSpan) continue;
      const dist = distance(r), slope = (distance(s) - dist) / (last - first);
      if (Math.abs(slope) <= 0.15 && Math.abs(dist + (lo - first) * slope) < maxSeparation
        && Math.abs(dist + (hi - first) * slope) < maxSeparation) return true;
    }
  }
  return false;
}

function separateLane(
  geometry: ArrowGeometry, source: ArrowEndpoint, target: ArrowEndpoint, router: Router,
  accept: (candidate: ArrowGeometry) => boolean, parallel: VisibleArrow[], occupied: Set<number>, previous: number,
) {
  const { start, end } = geometry;
  const dx = end.x - start.x, dy = end.y - start.y, span = Math.hypot(dx, dy);
  if (span < 24) return;
  const sign = dx < 0 || (dx === 0 && dy < 0) ? -1 : 1;
  const slot = (index: number) => index % 2 ? -(index + 1) / 2 : index / 2;
  const vacant = [...Array(occupied.size + 2).keys()].map(slot).find(index => !occupied.has(index))!;
  for (const lane of new Set([previous && !occupied.has(previous) ? previous : vacant, vacant, -vacant])) {
    if (occupied.has(lane)) continue;
    for (const spacing of [7, 3.5, 1.75]) {
      const shift = (point: Point) => ({ x: point.x - dy / span * lane * spacing * sign,
        y: point.y + dx / span * lane * spacing * sign });
      const pieces = geometry.pieces ? geometry.pieces.map((piece, i, parts) => ({
        end: i === parts.length - 1 ? end : shift(piece.end),
        ...(piece.control && { control: shift(piece.control) }),
      })) : [
        { end: shift({ x: start.x + dx * 0.2, y: start.y + dy * 0.2 }) },
        { end: shift({ x: end.x - dx * 0.2, y: end.y - dy * 0.2 }) },
        { end },
      ];
      const candidate = router.retain(source, target, { ...geometry, pieces }, false);
      if (candidate && !parallel.some(other => sharesCorridor(candidate, other.geometry, 3))
        && accept(candidate)) return { geometry: candidate, lane };
    }
  }
}

export function boundArrowPreview(
  source: ArrowEndpoint, target: ArrowEndpoint, router: Router, scale: number,
  mode?: ArrowRoutingMode, arrows: readonly VisibleArrow[] = [],
): ArrowGeometry | null {
  if (mode === 'graph') return clipArrow(source.rect, target.rect, { minimumArm: 3 / scale });
  if (mode === 'tree') return router.tree(source, target, {
    accept: geometry => arrows.every(arrow => !hasShallowCrossing(geometry, arrow.geometry)),
  });
  return router.bound(source, target);
}

export function getVisibleArrows(board: Board, boxes: readonly ArrowEndpoint[], scale = 1): VisibleArrow[] {
  return getArrowRoutes(board, boxes, scale).arrows;
}

export function hitBox(boxes: readonly PositionedBox[], point: Point, padding = 0): PositionedBox | undefined {
  let nearest: PositionedBox | undefined;
  let distance = Infinity;
  for (let index = boxes.length - 1; index >= 0; index -= 1) {
    const candidate = boxes[index];
    const r = candidate.rect;
    if (pointInRect(point, r)) return candidate;
    if (padding <= 0) continue;
    const d = Math.hypot(Math.max(0,r.x-point.x,point.x-r.x-r.w),Math.max(0,r.y-point.y,point.y-r.y-r.h));
    if (d <= padding && d < distance) { nearest = candidate; distance = d; }
  }
  return nearest;
}

export function hitArrow(arrows: readonly VisibleArrow[], point: Point, scale: number): string | undefined {
  let nearestHead: { id: string; distance: number; tipDistance: number } | undefined;
  const tolerance = ARROW_HIT_RADIUS / scale;
  for (const { id, geometry } of arrows) {
    const { end } = geometry;
    const distance = distanceToArrowHead(point, geometry);
    const tipDistance = Math.hypot(point.x - end.x, point.y - end.y);
    if (distance <= tolerance && (
      !nearestHead
      || distance < nearestHead.distance
      || (distance === nearestHead.distance && tipDistance < nearestHead.tipDistance)
    )) nearestHead = { id, distance, tipDistance };
  }
  if (nearestHead) return nearestHead.id;

  let nearestShaft: { id: string; distance: number } | undefined;
  for (const { id, geometry } of arrows) {
    let distance = Infinity;
    for (const [start, end] of shaftSegments(geometry)) distance = Math.min(distance, distanceToSegment(point, start, end));
    if (distance <= tolerance && (!nearestShaft || distance <= nearestShaft.distance)) {
      nearestShaft = { id, distance };
    }
  }
  return nearestShaft?.id;
}

export function freeArrowPath(
  source: ArrowEndpoint, cursor: Point, router: Router, mode?: ArrowRoutingMode,
): string | undefined {
  const route = mode === 'graph' ? clipArrowShaft(source.rect, { ...cursor, w: 0, h: 0 }) : router.free(source, cursor);
  if (route) return shaftPath(route);
}
