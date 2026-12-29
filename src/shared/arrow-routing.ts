import {
  arrowhead, ARROW_OBSTACLE_PADDING, clipArrowShaft, clipArrowToPoint, pointInRect, quadraticChords,
  segmentIntersectsRect, shaftSegments, type ArrowGeometry, type ArrowShaft, type Point, type Rect,
  type ShaftPiece,
} from './geometry';

export type ArrowEndpoint = { id: string; rect: Rect };
type RectangleIndex = { bounds: Rect; items: readonly ArrowEndpoint[] }
  | { bounds: Rect; left: RectangleIndex; right: RectangleIndex };

type RoutingStyle = {
  strokeRadius: number;
  minimumArm?: number;
  standardArm?: number;
  obstaclePadding?: number;
};

const WAYPOINT_GAP = 0.01;
const CORNER_ROOM = 12;
const GRAPH_SIZES = [8, 24, 64, 128];
const MINIMUM_ORTHOGONAL_TRIM = 8;
const ORTHOGONAL_LENGTH_RATIO = 1.2;
const ORTHOGONAL_EDGE_LIMIT = 8192;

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

function direction(a: Point, b: Point): number {
  if (a.y === b.y && a.x !== b.x) return a.x < b.x ? 0 : 2;
  if (a.x === b.x && a.y !== b.y) return a.y < b.y ? 1 : 3;
  return -1;
}

function shaftLength(shaft: ArrowShaft): number {
  return shaftSegments(shaft).reduce((sum, [a, b]) => sum + distance(a, b), 0);
}

function preferredCenterline(shaft: ArrowShaft, terminal: number): Point[] | null {
  const points = [shaft.start];
  let at = shaft.start;
  for (const piece of shaft.pieces ?? []) {
    if (piece.control) {
      const incoming = direction(at, piece.control);
      const outgoing = direction(piece.control, piece.end);
      if (incoming < 0 || outgoing < 0 || incoming % 2 === outgoing % 2
        || Math.min(distance(at, piece.control), distance(piece.control, piece.end)) < MINIMUM_ORTHOGONAL_TRIM - 1e-9) return null;
      points.push({ ...piece.control });
    } else if (direction(at, piece.end) < 0) return null;
    at = piece.end;
  }
  const lastTurn = shaft.pieces?.at(-2);
  if (points.length < 2 || !lastTurn || distance(lastTurn.end, shaft.end) < terminal) return null;
  return [...points, shaft.end];
}

function orthogonalAttachment(rect: Rect, previous: Point, outward: number): Point {
  const { x, y, w, h } = rect;
  if (outward % 2 === 0) {
    return { x: outward === 0 ? x + w : x, y: Math.min(y + 0.825 * h, Math.max(y + 0.175 * h, previous.y)) };
  }
  return { x: Math.min(x + 0.825 * w, Math.max(x + 0.175 * w, previous.x)), y: outward === 1 ? y + h : y };
}

type Gateway = { point: Point; attachment: Point };

function gateways(rect: Rect, aim: Point, room: number): Gateway[] {
  const attachments = faceCenters(rect);
  const clipped = clipArrowToPoint(rect, aim);
  if (clipped) attachments.push(midpointAttachment(clipped, rect, false));
  return attachments.map(attachment => {
    const { x, y } = attachment;
    const point = x === rect.x ? { x: x - room, y } : x === rect.x + rect.w ? { x: x + room, y }
      : y === rect.y ? { x, y: y - room } : { x, y: y + room };
    return { point, attachment };
  });
}

function roundRoute(
  points: readonly Point[], trimLimit: number,
  clear: (a: Point, b: Point, error: number, first: boolean, last: boolean) => boolean,
  minimumTrim = 0,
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
    for (let attempt = 0; attempt < 18 && trim >= minimumTrim; attempt += 1, trim /= 2) {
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

function entersEndpoint(a: Point, b: Point, rect: Rect, error = 0): boolean {
  const inset = Math.min(WAYPOINT_GAP, rect.w / 4, rect.h / 4);
  return segmentIntersectsRect(a, b, rect, error - inset);
}

function towardMidpoint(coordinate: number, midpoint: number, halfSpan: number): number {
  const offset = coordinate - midpoint;
  const transition = Math.max(0, Math.min(1, (Math.abs(offset) / halfSpan - 0.8) / 0.2));
  const smooth = transition * transition * (3 - 2 * transition);
  return midpoint + offset * (0.65 + 0.35 * smooth);
}

function midpointAttachment(point: Point, { x, y, w, h }: Rect, taper = true): Point {
  if (w === 0 || h === 0) return point;
  const right = x + w;
  const bottom = y + h;
  const midX = x + w / 2;
  const midY = y + h / 2;
  const tolerance = 1e-9;
  const bias = (coordinate: number, midpoint: number, halfSpan: number) => taper
    ? towardMidpoint(coordinate, midpoint, halfSpan) : midpoint + 0.65 * (coordinate - midpoint);
  if (Math.min(Math.abs(point.x - x), Math.abs(point.x - right)) <= tolerance) {
    return { x: point.x <= midX ? x : right, y: bias(point.y, midY, h / 2) };
  }
  return { x: bias(point.x, midX, w / 2), y: point.y <= midY ? y : bottom };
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

export function createArrowRouter(boxes: readonly ArrowEndpoint[], {
  strokeRadius, minimumArm = 0, standardArm = 10.5, obstaclePadding = ARROW_OBSTACLE_PADDING,
}: RoutingStyle) {
  let index: RectangleIndex | undefined;
  const padding = obstaclePadding + strokeRadius;
  const terminal = Math.max(standardArm, minimumArm);
  const preferredBudgets = new WeakMap<ArrowShaft, number>();

  function roundOrthogonal(points: readonly Point[], from: Rect, to: Rect, showHead: boolean,
    clear: (a: Point, b: Point, error?: number) => boolean): ArrowGeometry | ArrowShaft | null {
    const centerline: Point[] = [];
    for (const point of points) {
      const last = centerline.at(-1);
      if (last) {
        if (point.x === last.x && point.y === last.y) continue;
        const nextDirection = direction(last, point);
        if (nextDirection < 0) return null;
        const before = centerline.at(-2);
        if (before) {
          const previousDirection = direction(before, last);
          if (previousDirection === (nextDirection + 2) % 4) return null;
          if (previousDirection === nextDirection) centerline.pop();
        }
      }
      centerline.push(point);
    }
    if (centerline.length < 3) return null;
    for (let i = 1; i < centerline.length; i += 1) {
      const [a, b] = [centerline[i - 1], centerline[i]];
      if ((i === 1 ? entersEndpoint(a, b, from) : segmentIntersectsRect(a, b, from, strokeRadius))
        || (showHead && (i === centerline.length - 1 ? entersEndpoint(a, b, to) : segmentIntersectsRect(a, b, to, strokeRadius)))
        || !clear(a, b)) return null;
    }
    const shaft = roundRoute(centerline, CORNER_ROOM, (a, b, error) => {
      const margin = strokeRadius + error + WAYPOINT_GAP / 100;
      return !segmentIntersectsRect(a, b, from, margin) && (!showHead || !segmentIntersectsRect(a, b, to, margin))
        && clear(a, b, error + WAYPOINT_GAP / 100);
    }, MINIMUM_ORTHOGONAL_TRIM);
    if (!shaft || !preferredCenterline(shaft, terminal)) return null;
    return showHead ? checkedHead(shaft, minimumArm, standardArm, from, to, (a, b) => !clear(a, b)) : shaft;
  }

  function route(source: ArrowEndpoint, target: ArrowEndpoint | undefined, cursor: Point): ArrowGeometry | ArrowShaft | null {
    const from = source.rect;
    const to = target?.rect ?? { ...cursor, w: 0, h: 0 };
    const showHead = target !== undefined;
    const obstacles = index ??= indexRectangles(boxes);
    if (coveredByOther(obstacles, from, source.id, target?.id)
      || (target && coveredByOther(obstacles, to, source.id, target.id))) return null;
    const discovered = new Set<ArrowEndpoint>();
    const clear = (a: Point, b: Point, found?: Set<ArrowEndpoint>, extraPadding = 0) => {
      return !obstacleOnSegment(obstacles, a, b, padding + extraPadding, source.id, target?.id, found);
    };
    function checkDirect(shaft: ArrowShaft) {
      const { start, end } = shaft;
      const shaftClear = clear(start, end, discovered);
      const head = showHead ? checkedHead(shaft, minimumArm, standardArm, from, to, (a, b) => !clear(a, b, discovered)) : null;
      if (!shaftClear || entersEndpoint(start, end, from) || (target && entersEndpoint(start, end, to))) return null;
      return showHead ? head : shaft;
    }

    const directShaft = clipArrowShaft(from, to);
    if (directShaft) {
      const direct = checkDirect({ start: midpointAttachment(directShaft.start, from), end: midpointAttachment(directShaft.end, to) })
        ?? checkDirect(directShaft);
      if (direct) return direct;
    }

    if (!target && (pointInRect(cursor, from) || !clear(cursor, cursor))) return null;
    const compare = (a: ArrowEndpoint, b: ArrowEndpoint) => {
      const cost = ({ rect: { x, y, w, h } }: ArrowEndpoint) => {
        const center = { x: x + w / 2, y: y + h / 2 };
        return distance(center, from) + distance(center, to);
      };
      return cost(a) - cost(b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    };

    function search(room: number, bias: boolean): ArrowGeometry | ArrowShaft | null {
      const fromGuard = expand(from, strokeRadius + WAYPOINT_GAP + room);
      const toGuard = target && expand(to, strokeRadius + WAYPOINT_GAP + room);
      const startPoints = [...corners(fromGuard), ...faceCenters(fromGuard)];
      const endPoints = toGuard ? [...corners(toGuard), ...faceCenters(toGuard)] : [cursor];
      const active = new Set<ArrowEndpoint>();
      // Prefer local visibility graphs. Every tested leg still queries the full scene.
      for (const limit of GRAPH_SIZES) {
        for (const item of [...discovered].sort(compare)) {
          if (active.size >= limit) break;
          active.add(item);
        }
        const known = discovered.size;
        const points = [...startPoints, ...endPoints];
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
            const clipped = clipArrowToPoint(from, point);
            if (!clipped) return;
            const start = bias ? midpointAttachment(clipped, from) : clipped;
            if (!entersEndpoint(start, point, from) && (!target || !segmentIntersectsRect(start, point, to, strokeRadius))
              && clear(start, point, discovered)) return start;
          },
          finish(point) {
            const clipped = target ? clipArrowToPoint(to, point) : cursor;
            if (!clipped) return;
            const end = bias ? midpointAttachment(clipped, to) : clipped;
            if (segmentIntersectsRect(point, end, from, strokeRadius)
              || (target && entersEndpoint(point, end, to)) || !clear(point, end, discovered)) return;
            return { start: point, end };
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
            return checkedHead(shaft, minimumArm, standardArm, from, to, (a, b) => !clear(a, b, discovered));
          },
        });
        if (resolved) return resolved;
        if (known === discovered.size && active.size === known) break;
      }
      return null;
    }

    // Offset the visibility vertices before rounding so the curve can cut across the
    // corner safely. Retry at the real clearance when a corridor has less space.
    const baseline = search(CORNER_ROOM, true) ?? search(0, true) ?? search(CORNER_ROOM, false) ?? search(0, false);
    if (!baseline) return null;
    const budget = shaftLength(baseline) * ORTHOGONAL_LENGTH_RATIO;
    const room = Math.max(24, strokeRadius + WAYPOINT_GAP, terminal + CORNER_ROOM);
    const center = (rect: Rect) => ({ x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 });
    const starts = gateways(from, center(to), room).filter(({ point, attachment }) => (
      (!target || !segmentIntersectsRect(point, attachment, to, strokeRadius)) && clear(point, attachment, discovered)
    ));
    const ends = target ? gateways(to, center(from), room).filter(({ point, attachment }) => (
      !segmentIntersectsRect(point, attachment, from, strokeRadius) && clear(point, attachment, discovered)
    )) : [{ point: cursor, attachment: cursor }];
    if (!starts.length || !ends.length) return baseline;

    const checkedSegments = new Map<string, boolean>();
    function connects(a: Point, b: Point): boolean {
      if (a.x > b.x || (a.x === b.x && a.y > b.y)) [a, b] = [b, a];
      const key = `${a.x},${a.y},${b.x},${b.y}`;
      const cached = checkedSegments.get(key);
      if (cached !== undefined) return cached;
      const visible = !segmentIntersectsRect(a, b, from, strokeRadius)
        && (!target || !segmentIntersectsRect(a, b, to, strokeRadius)) && clear(a, b, discovered);
      if (checkedSegments.size < 32768) checkedSegments.set(key, visible);
      return visible;
    }
    const complete = (points: readonly Point[]) => roundOrthogonal(points, from, to, showHead,
      (a, b, error) => clear(a, b, discovered, error));
    const local = new Set<ArrowEndpoint>();
    let edgesRemaining = ORTHOGONAL_EDGE_LIMIT;
    const canConsiderEdge = () => edgesRemaining-- > 0;
    for (const limit of [0, ...GRAPH_SIZES]) {
      for (const item of [...discovered].sort(compare)) {
        if (local.size >= limit) break;
        local.add(item);
      }
      const known = discovered.size;
      const waypoints = [...local].flatMap(({ rect }) => corners(expand(rect, padding + WAYPOINT_GAP + CORNER_ROOM)))
        .filter(point => connects(point, point));
      const preferred = findOrthogonalRoute(starts, ends, waypoints, budget, connects, complete, canConsiderEdge);
      if (preferred) {
        preferredBudgets.set(preferred, budget);
        return preferred;
      }
      if (edgesRemaining <= 0 || (known === discovered.size && local.size === known)) break;
    }
    return baseline;
  }

  return {
    prefers(candidate: ArrowGeometry, current: ArrowGeometry): boolean {
      if (!current.pieces?.length) return false;
      const currentOrthogonal = preferredCenterline(current, terminal);
      const candidateOrthogonal = preferredCenterline(candidate, terminal);
      if (!currentOrthogonal && candidateOrthogonal) {
        return shaftLength(candidate) <= shaftLength(current) * ORTHOGONAL_LENGTH_RATIO;
      }
      if (!currentOrthogonal) return false;
      const budget = preferredBudgets.get(candidate) ?? ORTHOGONAL_LENGTH_RATIO * shaftLength(candidate);
      return !candidate.pieces?.length || shaftLength(current) > budget;
    },
    /** Reattach a previously valid route without choosing a different side of an obstacle. */
    retain(source: ArrowEndpoint, target: ArrowEndpoint, previous: ArrowGeometry, reattach = true): ArrowGeometry | null {
      const obstacles = index ??= indexRectangles(boxes);
      if (coveredByOther(obstacles, source.rect, source.id, target.id)
        || coveredByOther(obstacles, target.rect, source.id, target.id)) return null;
      const pieces = previous.pieces;
      const clear = (a: Point, b: Point, error = 0) => !entersEndpoint(a, b, source.rect, error)
        && !entersEndpoint(a, b, target.rect, error)
        && !obstacleOnSegment(obstacles, a, b, padding + error, source.id, target.id);
      function check(shaft: ArrowShaft) {
        let at = shaft.start;
        for (const piece of shaft.pieces ?? [{ end: shaft.end }]) {
          if (piece.control) {
            for (const [a, b, error] of quadraticChords(at, piece.control, piece.end)) {
              if (!clear(a, b, error)) return null;
            }
          } else if (!clear(at, piece.end)) return null;
          at = piece.end;
        }
        return checkedHead(shaft, minimumArm, standardArm, source.rect, target.rect,
          (a, b) => obstacleOnSegment(obstacles, a, b, padding, source.id, target.id));
      }
      if (!reattach) return check(previous);

      const centerline = preferredCenterline(previous, terminal);
      if (centerline) {
        const first = centerline[1];
        const last = centerline.at(-2)!;
        const fromDirection = direction(previous.start, first);
        const toDirection = direction(previous.end, last);
        const start = orthogonalAttachment(source.rect, previous.start, fromDirection);
        const end = orthogonalAttachment(target.rect, previous.end, toDirection);
        centerline[0] = start;
        centerline[centerline.length - 1] = end;
        if (fromDirection % 2 === 0) first.y = start.y;
        else first.x = start.x;
        if (toDirection % 2 === 0) last.y = end.y;
        else last.x = end.x;
        if (direction(start, first) !== fromDirection || direction(end, last) !== toDirection) return null;
        const updated = roundOrthogonal(centerline, source.rect, target.rect, true,
          (a, b, error = 0) => !obstacleOnSegment(obstacles, a, b, padding + error, source.id, target.id));
        return updated && 'left' in updated ? updated : null;
      }

      const firstBend = pieces?.[1]?.control;
      const lastBend = pieces?.at(-2)?.control;
      const clipped = firstBend && lastBend
        ? { start: clipArrowToPoint(source.rect, firstBend), end: clipArrowToPoint(target.rect, lastBend) }
        : clipArrowShaft(source.rect, target.rect);
      if (!clipped?.start || !clipped.end) return null;
      function attach(start: Point, end: Point) {
        return check({ start, end, ...(pieces?.length && { pieces: [...pieces.slice(0, -1), { end }] }) });
      }
      return attach(midpointAttachment(clipped.start, source.rect), midpointAttachment(clipped.end, target.rect))
        ?? attach(clipped.start, clipped.end);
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

function findOrthogonalRoute(starts: readonly Gateway[], ends: readonly Gateway[], waypoints: readonly Point[],
  budget: number, connects: (a: Point, b: Point) => boolean,
  complete: (points: readonly Point[]) => ArrowGeometry | ArrowShaft | null,
  canConsiderEdge: () => boolean): ArrowGeometry | ArrowShaft | null {
  const vertices = [...starts.map(gateway => gateway.point), ...ends.map(gateway => gateway.point), ...waypoints];
  const scores = new Float64Array(vertices.length * 4).fill(Infinity);
  const turns = new Float64Array(scores.length).fill(Infinity);
  const previous = new Int32Array(scores.length).fill(-1);
  const elbows: (Point | undefined)[] = [];
  const visited = new Uint8Array(scores.length);
  let best = budget;
  let bestTurns = Infinity;
  let result: ArrowGeometry | ArrowShaft | null = null;
  const distanceLimit = () => best / (1 - 0.9 * (1 - Math.SQRT1_2));
  const manhattan = (a: Point, b: Point) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
  const remaining = vertices.map(point => Math.min(...ends.map(gateway => manhattan(point, gateway.attachment))));

  function consider(points: readonly Point[]) {
    const candidate = complete(points);
    if (!candidate) return;
    const length = shaftLength(candidate);
    const count = (candidate.pieces?.length ?? 0) >> 1;
    if (length < best || (length === best && count < bestTurns)) {
      best = length;
      bestTurns = count;
      result = candidate;
    }
  }

  for (const [i, start] of starts.entries()) {
    const incoming = direction(start.attachment, start.point);
    if (incoming < 0) continue;
    const state = i * 4 + incoming;
    scores[state] = distance(start.attachment, start.point);
    turns[state] = 0;
    for (const end of ends) {
      const a = start.point;
      const b = end.point;
      const midX = (a.x + b.x) / 2;
      const midY = (a.y + b.y) / 2;
      if (scores[state] + manhattan(a, end.attachment) > distanceLimit()) continue;
      for (const middle of [
        [{ x: a.x, y: b.y }], [{ x: b.x, y: a.y }],
        [{ x: midX, y: a.y }, { x: midX, y: b.y }],
        [{ x: a.x, y: midY }, { x: b.x, y: midY }],
      ]) {
        const inner = [a, ...middle, b];
        if (inner.slice(1).every((point, index) => connects(inner[index], point))) {
          consider([start.attachment, ...inner, end.attachment]);
        }
      }
    }
  }
  if (result || !waypoints.length) return result;

  for (;;) {
    let state = -1;
    let lowest = Infinity;
    for (const [i, score] of scores.entries()) {
      if (visited[i] || score + remaining[i >> 2] > distanceLimit()) continue;
      if (score < lowest || (state >= 0 && score === lowest && turns[i] < turns[state])) {
        state = i;
        lowest = score;
      }
    }
    if (state < 0) return result;
    visited[state] = 1;
    const vertex = state >> 2;
    const a = vertices[vertex];
    const arrival = state % 4;
    const end = ends[vertex - starts.length];
    if (end) {
      const points = [end.attachment];
      let current = state;
      while (previous[current] !== -1) {
        points.push(vertices[current >> 2]);
        const elbow = elbows[current];
        if (elbow) points.push(elbow);
        current = previous[current];
      }
      points.push(vertices[current >> 2], starts[current >> 2].attachment);
      consider(points.reverse());
    }
    for (const [i, b] of vertices.entries()) {
      if (!canConsiderEdge()) return result;
      const span = manhattan(a, b);
      const length = lowest + span;
      if (span === 0 || length + remaining[i] > distanceLimit()) continue;
      const aligned = a.x === b.x || a.y === b.y;
      for (const elbow of aligned ? [undefined] : [{ x: a.x, y: b.y }, { x: b.x, y: a.y }]) {
        const first = direction(a, elbow ?? b);
        const last = elbow ? direction(elbow, b) : first;
        const next = i * 4 + last;
        const nextTurns = turns[state] + Number(arrival !== first) + Number(Boolean(elbow));
        if (first === (arrival + 2) % 4 || visited[next] || length > scores[next]
          || (length === scores[next] && nextTurns >= turns[next])) continue;
        if (!(elbow ? connects(a, elbow) && connects(elbow, b) : connects(a, b))) continue;
        scores[next] = length;
        turns[next] = nextTurns;
        previous[next] = state;
        elbows[next] = elbow;
      }
    }
  }
}

function findRoute(vertices: readonly Point[], visibility: Visibility): ArrowGeometry | ArrowShaft | null {
  const starts = vertices.map(visibility.start);
  const scores = starts.map((start, i) => start ? distance(start, vertices[i]) : Infinity);
  const previous = new Int32Array(vertices.length).fill(-1);
  const visited = new Uint8Array(vertices.length);
  let best = Infinity;
  let resolved: ArrowGeometry | ArrowShaft | null = null;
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
