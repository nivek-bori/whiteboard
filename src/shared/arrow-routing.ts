import {
  arrowhead, ARROW_OBSTACLE_PADDING, clipArrow, clipArrowShaft, pointInRect,
  segmentIntersectsRect, TREE_ARROW_CLEARANCE, type ArrowGeometry, type ArrowShaft, type Point, type Rect,
} from './geometry';

export type ArrowEndpoint = { id: string; rect: Rect };
type RectangleIndex = { bounds: Rect; items: readonly ArrowEndpoint[] }
  | { bounds: Rect; left: RectangleIndex; right: RectangleIndex };

type RoutingStyle = {
  strokeRadius: number;
  minimumArm?: number;
  clearance?: number;
  obstaclePadding?: number;
};

const WAYPOINT_GAP = 0.01;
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

function entersEndpoint(a: Point, b: Point, rect: Rect): boolean {
  const inset = Math.min(WAYPOINT_GAP, rect.w / 4, rect.h / 4);
  return segmentIntersectsRect(a, b, rect, -inset);
}

function checkedHead(
  shaft: ArrowShaft, minimumArm: number, source: Rect, target: Rect, blocked: (a: Point, b: Point) => boolean,
): ArrowGeometry | null {
  const geometry = arrowhead(shaft, minimumArm);
  if (!geometry) return null;
  const { end, left, right } = geometry;
  for (const arm of [left, right]) {
    // A tip attached to an ungrouped box may touch its boundary.
    if (entersEndpoint(arm, end, source) || entersEndpoint(arm, end, target) || blocked(arm, end)) return null;
  }
  return geometry;
}

/** A measured scene's reusable obstacle index. Ordinary arrows retain center-line clipping. */
export function createArrowRouter(boxes: readonly ArrowEndpoint[], membership: ReadonlyMap<string, string>, {
  strokeRadius, minimumArm = 0, clearance = TREE_ARROW_CLEARANCE, obstaclePadding = ARROW_OBSTACLE_PADDING,
}: RoutingStyle) {
  // Boards without trees use only ordinary arrows. Defer building the index until a route requires it.
  let index: RectangleIndex | undefined;
  const padding = obstaclePadding + strokeRadius;

  function route(source: ArrowEndpoint, target: ArrowEndpoint | undefined, cursor: Point): ArrowGeometry | ArrowShaft | null {
    const from = source.rect;
    const to = target?.rect ?? { ...cursor, w: 0, h: 0 };
    const startGap = membership.has(source.id) ? clearance : 0;
    const endGap = target && membership.has(target.id) ? clearance : 0;
    const showHead = target !== undefined;
    const obstacles = index ??= indexRectangles(boxes);
    if (coveredByOther(obstacles, from, source.id, target?.id)
      || (target && coveredByOther(obstacles, to, source.id, target.id))) return null;
    const discovered = new Set<ArrowEndpoint>();
    const clear = (a: Point, b: Point, found?: Set<ArrowEndpoint>) => (
      !obstacleOnSegment(obstacles, a, b, padding, source.id, target?.id, found)
    );
    const directShaft = clipArrowShaft(from, to, startGap, endGap);
    if (directShaft) {
      const { start, end } = directShaft;
      const shaftClear = clear(start, end, discovered);
      const head = showHead ? checkedHead(directShaft, minimumArm, from, to, (a, b) => !clear(a, b, discovered)) : null;
      if (shaftClear && (!showHead || head)) return head ?? directShaft;
    }

    if (!target && (pointInRect(cursor, from) || !clear(cursor, cursor))) return null;
    const fromGuard = expand(from, Math.max(strokeRadius, startGap) + WAYPOINT_GAP);
    const toGuard = target && expand(to, Math.max(strokeRadius, endGap) + WAYPOINT_GAP);
    const startPoints = [...corners(fromGuard), ...faceCenters(fromGuard)];
    const endPoints = toGuard ? [...corners(toGuard), ...faceCenters(toGuard)] : [cursor];
    const active = new Set<ArrowEndpoint>();
    const compare = (a: ArrowEndpoint, b: ArrowEndpoint) => {
      const cost = ({ rect: { x, y, w, h } }: ArrowEndpoint) => {
        const center = { x: x + w / 2, y: y + h / 2 };
        return distance(center, from) + distance(center, to);
      };
      return cost(a) - cost(b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    };
    // Prefer local visibility graphs. Grow only when other boxes block candidate legs,
    // and bound the work on dense boards. Every leg still queries the full scene.
    for (const limit of GRAPH_SIZES) {
      for (const item of [...discovered].sort(compare)) {
        if (active.size >= limit) break;
        active.add(item);
      }
      const known = discovered.size;
      const points = [...startPoints, ...endPoints];
      for (const { rect } of active) {
        const guard = expand(rect, padding);
        points.push(...corners(expand(guard, WAYPOINT_GAP)), ...additionalPorts(fromGuard, guard));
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
          const shaft = clipArrowShaft(from, { ...point, w: 0, h: 0 }, startGap, 0, false);
          if (shaft && (!target || !segmentIntersectsRect(shaft.start, point, to, strokeRadius))
            && clear(shaft.start, point, discovered)) return shaft.start;
        },
        finish(point) {
          const shaft = target ? clipArrowShaft({ ...point, w: 0, h: 0 }, to, 0, endGap, false)
            : { start: point, end: cursor };
          if (!shaft || segmentIntersectsRect(point, shaft.end, from, strokeRadius)
            || !clear(point, shaft.end, discovered)) return;
          if (!showHead) return shaft;
          return checkedHead(shaft, minimumArm, from, to, (a, b) => !clear(a, b, discovered)) ?? undefined;
        },
        connects(a, b) {
          return !segmentIntersectsRect(a, b, from, strokeRadius)
            && (!target || !segmentIntersectsRect(a, b, to, strokeRadius)) && clear(a, b, discovered);
        },
      });
      if (resolved) return resolved;
      if (known === discovered.size && active.size === known) break;
    }
    return null;
  }

  return {
    bound(source: ArrowEndpoint, target: ArrowEndpoint): ArrowGeometry | null {
      if (!membership.has(source.id) && !membership.has(target.id)) {
        return clipArrow(source.rect, target.rect, { minimumArm });
      }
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
  finish(point: Point): ArrowGeometry | ArrowShaft | undefined;
  connects(a: Point, b: Point): boolean;
};

function findRoute(vertices: readonly Point[], visibility: Visibility): ArrowGeometry | ArrowShaft | null {
  const starts = vertices.map(visibility.start);
  const scores = starts.map((start, i) => start ? distance(start, vertices[i]) : Infinity);
  const previous = new Int32Array(vertices.length).fill(-1);
  const visited = new Uint8Array(vertices.length);
  let best = Infinity;
  let finalIndex = -1;
  let finalLeg: ArrowGeometry | ArrowShaft | undefined;
  // Dense search is limited to the small local graph, with no adjacency matrix.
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
    const finish = visibility.finish(point);
    if (finish) {
      const length = lowest + distance(point, finish.end);
      if (length < best) {
        best = length;
        finalIndex = next;
        finalLeg = finish;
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
  if (!finalLeg) return null;
  const bends: Point[] = [];
  while (previous[finalIndex] !== -1) {
    bends.push(vertices[finalIndex]);
    finalIndex = previous[finalIndex];
  }
  bends.push(vertices[finalIndex]);
  bends.reverse();
  if (distance(bends.at(-1)!, finalLeg.end) === 0) bends.pop();
  return { ...finalLeg, start: starts[finalIndex]!, bends };
}
