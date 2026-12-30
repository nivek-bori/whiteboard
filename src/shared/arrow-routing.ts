import {
  arrowhead, ARROW_OBSTACLE_PADDING, clipArrowShaft, clipArrowToPoint, pointInRect, quadraticChords,
  segmentIntersectsRect, type ArrowGeometry, type ArrowShaft, type Point, type Rect,
  type ShaftPiece,
} from './geometry';

export type ArrowEndpoint = { id: string; rect: Rect };
export type ArrowPortSide = 'top' | 'right' | 'bottom' | 'left';
export type ArrowPort = { side: ArrowPortSide; fraction: number };
export type TreeRouteConstraints = {
  from?: ArrowPort;
  to?: ArrowPort;
  accept: (geometry: ArrowGeometry) => boolean;
};

export function portPoint({ x, y, w, h }: Rect, { side, fraction }: ArrowPort): Point {
  if (side === 'top' || side === 'bottom') return { x: x + w * fraction, y: side === 'top' ? y : y + h };
  return { x: side === 'left' ? x : x + w, y: y + h * fraction };
}

function portGuard(rect: Rect, port: ArrowPort, distance: number): Point {
  const point = portPoint(rect, port);
  switch (port.side) {
    case 'top': return { ...point, y: point.y - distance };
    case 'right': return { ...point, x: point.x + distance };
    case 'bottom': return { ...point, y: point.y + distance };
    case 'left': return { ...point, x: point.x - distance };
  }
}
type RectangleIndex = { bounds: Rect; items: readonly ArrowEndpoint[] }
  | { bounds: Rect; left: RectangleIndex; right: RectangleIndex };

type RoutingStyle = {
  strokeRadius: number;
  minimumArm?: number;
  standardArm?: number;
  obstaclePadding?: number;
  onIndex?: (ms: number, count: number) => void;
};

const WAYPOINT_GAP = 0.01;
const CORNER_ROOM = 12;
const GRAPH_SIZES = [8, 24, 64, 128];

function expand(rect: Rect, padding: number): Rect {
  return { x: rect.x - padding, y: rect.y - padding, w: rect.w + 2 * padding, h: rect.h + 2 * padding };
}

function extent(items: readonly ArrowEndpoint[]): Rect {
  let x = Infinity;
  let y = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const { rect } of items) {
    x = Math.min(x, rect.x);
    y = Math.min(y, rect.y);
    right = Math.max(right, rect.x + rect.w);
    bottom = Math.max(bottom, rect.y + rect.h);
  }
  return { x, y, w: right - x, h: bottom - y };
}

function extentSources(items: readonly ArrowEndpoint[]): ArrowEndpoint[] {
  const extremes = [items[0], items[0], items[0], items[0]];
  for (const item of items) {
    const { x, y, w, h } = item.rect;
    if (x < extremes[0].rect.x) extremes[0] = item;
    if (y < extremes[1].rect.y) extremes[1] = item;
    if (x + w > extremes[2].rect.x + extremes[2].rect.w) extremes[2] = item;
    if (y + h > extremes[3].rect.y + extremes[3].rect.h) extremes[3] = item;
  }
  return extremes;
}

function indexRectangles(items: readonly ArrowEndpoint[]): RectangleIndex {
  const bounds = extent(items);
  if (items.length <= 8) return { bounds, items };
  const axis = bounds.w >= bounds.h ? 'x' : 'y';
  const size = axis === 'x' ? 'w' : 'h';
  const sorted = [...items].sort((a, b) => (
    a.rect[axis] + a.rect[size] / 2 - b.rect[axis] - b.rect[size] / 2
  ));
  const middle = sorted.length >> 1;
  return { bounds, left: indexRectangles(sorted.slice(0, middle)), right: indexRectangles(sorted.slice(middle)) };
}

function obstacleOnSegment(
  index: RectangleIndex, start: Point, end: Point, padding: number, from: string, to: string | undefined,
  found?: Set<ArrowEndpoint>,
): boolean {
  if (!segmentIntersectsRect(start, end, index.bounds, padding)) return false;
  if ('items' in index) {
    let blocked = false;
    for (const item of index.items) {
      if (item.id === from || item.id === to || !segmentIntersectsRect(start, end, item.rect, padding)) continue;
      if (!found) return true;
      found.add(item);
      blocked = true;
    }
    return blocked;
  }
  const onLeft = obstacleOnSegment(index.left, start, end, padding, from, to, found);
  if (onLeft && !found) return true;
  return obstacleOnSegment(index.right, start, end, padding, from, to, found) || onLeft;
}

// A connector should not appear to originate from the outside of an object
// that completely covers its endpoint, even if the normal endpoint gap would
// place the first visible point beyond the covering box.
function coveredByOther(index: RectangleIndex, rect: Rect, from: string, to?: string): boolean {
  function contains(outer: Rect) {
    return outer.x <= rect.x && outer.y <= rect.y
      && outer.x + outer.w >= rect.x + rect.w && outer.y + outer.h >= rect.y + rect.h;
  }
  if (!contains(index.bounds)) return false;
  if ('items' in index) return index.items.some(item => item.id !== from && item.id !== to && contains(item.rect));
  return coveredByOther(index.left, rect, from, to) || coveredByOther(index.right, rect, from, to);
}

function corners({ x, y, w, h }: Rect): Point[] {
  return [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }];
}

function faceCenters({ x, y, w, h }: Rect): Point[] {
  return [
    { x: x + w / 2, y }, { x: x + w, y: y + h / 2 },
    { x: x + w / 2, y: y + h }, { x, y: y + h / 2 },
  ];
}

function additionalPorts(guard: Rect, obstacle: Rect): Point[] {
  // A blocker may leave a narrow opening away from the endpoint's side centers.
  const ports: Point[] = [];
  for (const x of [guard.x, guard.x + guard.w]) {
    if (x < obstacle.x || x > obstacle.x + obstacle.w) continue;
    for (const y of [obstacle.y - WAYPOINT_GAP, obstacle.y + obstacle.h + WAYPOINT_GAP]) {
      if (y > guard.y && y < guard.y + guard.h) ports.push({ x, y });
    }
  }
  for (const y of [guard.y, guard.y + guard.h]) {
    if (y < obstacle.y || y > obstacle.y + obstacle.h) continue;
    for (const x of [obstacle.x - WAYPOINT_GAP, obstacle.x + obstacle.w + WAYPOINT_GAP]) {
      if (x > guard.x && x < guard.x + guard.w) ports.push({ x, y });
    }
  }
  return ports;
}

function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function roundRoute(
  points: readonly Point[], trimLimit: number,
  clear: (a: Point, b: Point, error: number, first: boolean, last: boolean) => boolean,
): ArrowShaft | null {
  const start = points[0];
  const end = points.at(-1)!;
  const pieces: ShaftPiece[] = [];
  for (let i = 1; i < points.length - 1; i += 1) {
    const [a, corner, b] = [points[i - 1], points[i], points[i + 1]];
    const incoming = distance(a, corner);
    const outgoing = distance(corner, b);
    const ax = (a.x - corner.x) / incoming;
    const ay = (a.y - corner.y) / incoming;
    const bx = (b.x - corner.x) / outgoing;
    const by = (b.y - corner.y) / outgoing;
    // A collinear forward connection needs no join. A reversal would create a cusp.
    if (Math.abs(ax * by - ay * bx) < 1e-10) {
      if (ax * bx + ay * by > 0) return null;
      continue;
    }

    // Leave a straight section on each leg so neighboring rounds cannot overlap.
    let trim = Math.min(trimLimit, incoming * 0.45, outgoing * 0.45);
    let rounded = false;
    for (let attempt = 0; attempt < 18; attempt += 1, trim /= 2) {
      const p = { x: corner.x + ax * trim, y: corner.y + ay * trim };
      const q = { x: corner.x + bx * trim, y: corner.y + by * trim };
      rounded = true;
      for (const [a, b, error] of quadraticChords(p, corner, q)) {
        if (!clear(a, b, error, i === 1, i === points.length - 2)) {
          rounded = false;
          break;
        }
      }
      if (!rounded) continue;
      pieces.push({ end: p }, { control: corner, end: q });
      break;
    }
    if (!rounded) return null;
  }
  if (!pieces.length) return { start, end };
  return { start, end, pieces: [...pieces, { end }] };
}

function entersEndpoint(a: Point, b: Point, rect: Rect): boolean {
  const inset = Math.min(WAYPOINT_GAP, rect.w / 4, rect.h / 4);
  return segmentIntersectsRect(a, b, rect, -inset);
}

function checkedHead(
  shaft: ArrowShaft, minimumArm: number, standardArm: number, source: Rect, target: Rect, blocked: (a: Point, b: Point) => boolean,
): ArrowGeometry | null {
  const geometry = arrowhead(shaft, minimumArm, standardArm);
  if (!geometry) return null;
  const { end, left, right } = geometry;
  for (const arm of [left, right]) {
    if (entersEndpoint(arm, end, source) || entersEndpoint(arm, end, target) || blocked(arm, end)) return null;
  }
  return geometry;
}

/** A measured scene's reusable obstacle index. Ordinary arrows retain center-line clipping. */
export function createArrowRouter(boxes: readonly ArrowEndpoint[], {
  strokeRadius, minimumArm = 0, standardArm = 10.5, obstaclePadding = ARROW_OBSTACLE_PADDING, onIndex,
}: RoutingStyle) {
  let index: RectangleIndex | undefined;
  const padding = obstaclePadding + strokeRadius;

  function obstacleIndex() {
    if (index) return index;
    const start = onIndex ? performance.now() : 0;
    index = indexRectangles(boxes);
    if (onIndex) onIndex(performance.now() - start, boxes.length);
    return index;
  }

  function route(source: ArrowEndpoint, target: ArrowEndpoint | undefined, cursor: Point, constraints?: TreeRouteConstraints): ArrowGeometry | ArrowShaft | null {
    const from = source.rect;
    const to = target?.rect ?? { ...cursor, w: 0, h: 0 };
    const showHead = target !== undefined;
    const obstacles = obstacleIndex();
    if (coveredByOther(obstacles, from, source.id, target?.id)
      || (target && coveredByOther(obstacles, to, source.id, target.id))) return null;
    const discovered = new Set<ArrowEndpoint>();
    const clear = (a: Point, b: Point, found?: Set<ArrowEndpoint>, extraPadding = 0) => {
      return !obstacleOnSegment(obstacles, a, b, padding + extraPadding, source.id, target?.id, found);
    };
    const fromPort = constraints?.from && portPoint(from, constraints.from);
    const toPort = constraints?.to && portPoint(to, constraints.to);
    const clipped = clipArrowShaft(from, to);
    const directShaft = clipped && { start: fromPort ?? clipped.start, end: toPort ?? clipped.end };
    const candidateHead = (shaft: ArrowShaft, blocked: (a: Point, b: Point) => boolean) => {
      const candidate = checkedHead(shaft, minimumArm, standardArm, from, to, blocked);
      return candidate && (!constraints || constraints.accept(candidate)) ? candidate : null;
    };
    if (directShaft) {
      const { start, end } = directShaft;
      const shaftClear = clear(start, end, discovered)
        && (!constraints || (!entersEndpoint(start, end, from) && !entersEndpoint(start, end, to)));
      const head = showHead ? candidateHead(directShaft, (a, b) => !clear(a, b, discovered)) : null;
      if (shaftClear && (!showHead || head)) return head ?? directShaft;
    }

    if (!target && (pointInRect(cursor, from) || !clear(cursor, cursor))) return null;
    const compare = (a: ArrowEndpoint, b: ArrowEndpoint) => {
      const cost = ({ rect: { x, y, w, h } }: ArrowEndpoint) => {
        const center = { x: x + w / 2, y: y + h / 2 };
        return distance(center, from) + distance(center, to);
      };
      return cost(a) - cost(b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    };

    function search(room: number): ArrowGeometry | ArrowShaft | null {
      const fromGuard = expand(from, strokeRadius + WAYPOINT_GAP + room);
      const toGuard = target && expand(to, strokeRadius + WAYPOINT_GAP + room);
      const startPoints = [...corners(fromGuard), ...faceCenters(fromGuard)];
      if (constraints?.from) startPoints.push(portGuard(from, constraints.from, strokeRadius + WAYPOINT_GAP + room));
      const endPoints = toGuard ? [...corners(toGuard), ...faceCenters(toGuard)] : [cursor];
      if (constraints?.to) endPoints.push(portGuard(to, constraints.to, strokeRadius + WAYPOINT_GAP + room));
      const guides: Point[] = [];
      if (constraints && directShaft) {
        const { start, end } = directShaft;
        const span = distance(start, end);
        if (span > WAYPOINT_GAP) {
          const nx = -(end.y - start.y) / span, ny = (end.x - start.x) / span;
          for (const factor of [0.15, -0.15, 0.4, -0.4, 0.8, -0.8, 1.4, -1.4]) {
            for (const t of [0.25, 0.5, 0.75]) {
              guides.push({ x: start.x + (end.x - start.x) * t + nx * span * factor,
                y: start.y + (end.y - start.y) * t + ny * span * factor });
            }
          }
        }
      }
      const active = new Set<ArrowEndpoint>();
      let limit = GRAPH_SIZES[0];
      for (let tier = 0; ; tier += 1) {
        const candidates = [...discovered].sort(compare);
        if (candidates.length > GRAPH_SIZES.at(-1)!) {
          for (const item of extentSources(candidates)) active.add(item);
        }
        for (const item of candidates) {
          if (active.size >= limit) break;
          active.add(item);
        }
        const known = discovered.size;
        const points = [...startPoints, ...endPoints, ...guides];
        for (const { rect } of active) {
          const guard = expand(rect, padding);
          points.push(...corners(expand(guard, WAYPOINT_GAP + room)), ...additionalPorts(fromGuard, guard));
          if (toGuard) points.push(...additionalPorts(toGuard, guard));
        }
        const visitedPoints = new Map<number, Set<number>>();
        const vertices = points.filter((point) => {
          if (pointInRect(point, from) || (target && pointInRect(point, to))) return false;
          const ys = visitedPoints.get(point.x) ?? new Set<number>();
          if (ys.has(point.y)) return false;
          ys.add(point.y);
          visitedPoints.set(point.x, ys);
          return clear(point, point, discovered);
        });
        const resolved = findRoute(vertices, {
          start(point) {
            const start = fromPort ?? clipArrowToPoint(from, point);
            if (start && (!target || !segmentIntersectsRect(start, point, to, strokeRadius))
              && (!fromPort || !entersEndpoint(start, point, from))
              && clear(start, point, discovered)) return start;
          },
          finish(point) {
            const shaft = toPort ? { start: point, end: toPort }
              : target ? clipArrowShaft({ ...point, w: 0, h: 0 }, to) : { start: point, end: cursor };
            if (toPort && entersEndpoint(point, toPort, to)) return;
            if (!shaft || segmentIntersectsRect(point, shaft.end, from, strokeRadius)
              || !clear(point, shaft.end, discovered)) return;
            return shaft;
          },
          connects(a, b) {
            return !segmentIntersectsRect(a, b, from, strokeRadius)
              && (!target || !segmentIntersectsRect(a, b, to, strokeRadius)) && clear(a, b, discovered);
          },
          complete(points) {
            const shaft = roundRoute(points, CORNER_ROOM, (a, b, error, first, last) => {
              const margin = error + WAYPOINT_GAP / 100;
              // At the first and last turns, an ungrouped attachment can approach its own box.
              const fromPadding = first ? 0 : strokeRadius;
              const toPadding = last ? 0 : strokeRadius;
              return !segmentIntersectsRect(a, b, from, fromPadding + margin)
                && (!target || !segmentIntersectsRect(a, b, to, toPadding + margin))
                && clear(a, b, discovered, margin);
            });
            if (!shaft || !showHead) return shaft;
            return candidateHead(shaft, (a, b) => !clear(a, b, discovered));
          },
        });
        if (resolved) return resolved;
        if (known === discovered.size && active.size === known) return null;
        limit = GRAPH_SIZES[tier + 1] ?? Math.min(limit * 2, discovered.size);
      }
    }

    // Offset the visibility vertices before rounding so the curve can cut across the
    // corner safely. Retry at the real clearance when a corridor has less space.
    return search(CORNER_ROOM) ?? search(0);
  }

  return {
    /** Reattach a previously valid route without choosing a different side of an obstacle. */
    retain(source: ArrowEndpoint, target: ArrowEndpoint, previous: ArrowGeometry, reattach = true): ArrowGeometry | null {
      const obstacles = obstacleIndex();
      if (coveredByOther(obstacles, source.rect, source.id, target.id)
        || coveredByOther(obstacles, target.rect, source.id, target.id)) return null;
      const pieces = previous.pieces?.map(piece => ({ ...piece }));
      const sourceAim = pieces?.[0].control ?? pieces?.[0].end
        ?? { x: target.rect.x + target.rect.w / 2, y: target.rect.y + target.rect.h / 2 };
      const last = pieces?.at(-1);
      const targetAim = last?.control ?? pieces?.at(-2)?.end
        ?? { x: source.rect.x + source.rect.w / 2, y: source.rect.y + source.rect.h / 2 };
      const start = reattach ? clipArrowToPoint(source.rect, sourceAim) : previous.start;
      const end = reattach ? clipArrowToPoint(target.rect, targetAim) : previous.end;
      if (!start || !end) return null;
      if (pieces?.length) pieces[pieces.length - 1] = { ...pieces[pieces.length - 1], end };
      const shaft: ArrowShaft = { start, end, ...(pieces?.length && { pieces }) };
      const clear = (a: Point, b: Point, error = 0) => !entersEndpoint(a, b, source.rect)
        && !entersEndpoint(a, b, target.rect)
        && !obstacleOnSegment(obstacles, a, b, padding + error, source.id, target.id);
      let at = start;
      for (const piece of pieces ?? [{ end }]) {
        if (piece.control) {
          for (const [a, b, error] of quadraticChords(at, piece.control, piece.end)) {
            if (!clear(a, b, error)) return null;
          }
        } else if (!clear(at, piece.end)) return null;
        at = piece.end;
      }
      return checkedHead(shaft, minimumArm, standardArm, source.rect, target.rect,
        (a, b) => obstacleOnSegment(obstacles, a, b, padding, source.id, target.id));
    },
    tree(source: ArrowEndpoint, target: ArrowEndpoint, constraints: TreeRouteConstraints): ArrowGeometry | null {
      const result = route(source, target, { x: target.rect.x + target.rect.w / 2, y: target.rect.y + target.rect.h / 2 }, constraints);
      return result && 'left' in result ? result : null;
    },
    bound(source: ArrowEndpoint, target: ArrowEndpoint): ArrowGeometry | null {
      const result = route(source, target, { x: target.rect.x + target.rect.w / 2, y: target.rect.y + target.rect.h / 2 });
      return result && 'left' in result ? result : null;
    },
    free(source: ArrowEndpoint, cursor: Point): ArrowShaft | null {
      return route(source, undefined, cursor);
    },
  };
}

type Visibility = {
  start(point: Point): Point | undefined;
  finish(point: Point): ArrowShaft | undefined;
  connects(a: Point, b: Point): boolean;
  complete(points: readonly Point[]): ArrowGeometry | ArrowShaft | null;
};

function findRoute(vertices: readonly Point[], visibility: Visibility): ArrowGeometry | ArrowShaft | null {
  const starts = vertices.map(visibility.start);
  const finishes = vertices.map(visibility.finish);
  if (!finishes.some(Boolean)) return null;
  const scores = starts.map((start, i) => start ? distance(start, vertices[i]) : Infinity);
  const previous = new Int32Array(vertices.length).fill(-1);
  const visited = new Uint8Array(vertices.length);
  let best = Infinity;
  let resolved: ArrowGeometry | ArrowShaft | null = null;
  for (;;) {
    let next = -1;
    let lowest = best;
    for (const [i, score] of scores.entries()) {
      if (!visited[i] && score < lowest) {
        lowest = score;
        next = i;
      }
    }
    if (next === -1) break;
    visited[next] = 1;
    const point = vertices[next];
    const finish = finishes[next];
    if (finish) {
      const length = lowest + distance(point, finish.end);
      if (length < best) {
        const points: Point[] = [];
        let first = next;
        for (; previous[first] !== -1; first = previous[first]) points.push(vertices[first]);
        points.push(vertices[first], starts[first]!);
        points.reverse();
        if (distance(point, finish.end) > 0) points.push(finish.end);
        const candidate = visibility.complete(points);
        if (candidate) {
          best = length;
          resolved = candidate;
        }
      }
    }
    for (const [i, other] of vertices.entries()) {
      if (visited[i]) continue;
      const length = lowest + distance(point, other);
      if (length >= scores[i] || length >= best || !visibility.connects(point, other)) continue;
      scores[i] = length;
      previous[i] = next;
    }
  }
  return resolved;
}
