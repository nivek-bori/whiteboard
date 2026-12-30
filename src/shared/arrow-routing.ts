import {
  arrowhead, ARROW_OBSTACLE_PADDING, clipArrowShaft, pointInRect, quadraticChords,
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
  cornerInset?: number;
};

const WAYPOINT_GAP = 0.01;
const CORNER_ROOM = 12;
const GRAPH_SIZES = [8, 24, 64, 128];
const EDGE_LIMIT = 8192;
const DISCOVERY_LIMIT = 128;
const VERTEX_LIMIT = 384;
const EPSILON = 1e-8;
const ANGLE_SLOPE = Math.tan(40 * Math.PI / 180);
const CONSTRUCTION_SLOPE = Math.tan(40.1 * Math.PI / 180);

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
      if (found.size < DISCOVERY_LIMIT) found.add(item);
      if (found.size >= DISCOVERY_LIMIT) return true;
      blocked = true;
    }
    return blocked;
  }
  const onLeft = obstacleOnSegment(index.left, start, end, padding, from, to, found);
  if (onLeft && (!found || found.size >= DISCOVERY_LIMIT)) return true;
  return obstacleOnSegment(index.right, start, end, padding, from, to, found) || onLeft;
}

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

function additionalPorts(guard: Rect, obstacle: Rect): Point[] {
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

function shaftLength(shaft: ArrowShaft): number {
  return shaftSegments(shaft).reduce((sum, [a, b]) => sum + distance(a, b), 0);
}

function roundRoute(
  points: readonly Point[], trimLimit: number,
  clear: (a: Point, b: Point, error: number, first: boolean, last: boolean) => boolean,
  terminal: number,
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
    if (Math.abs(ax * by - ay * bx) < 1e-10) {
      if (ax * bx + ay * by > 0) return null;
      continue;
    }

    let trim = Math.min(trimLimit, incoming * 0.45, outgoing * 0.45,
      i === points.length - 2 ? outgoing - terminal : Infinity);
    let rounded = false;
    for (let attempt = 0; attempt < 18 && trim >= 2; attempt += 1, trim /= 2) {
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

type Side = {
  axis: 'x' | 'y';
  tangent: 'x' | 'y';
  sign: number;
  middle: Point;
  natural: Point;
  insetLambda: number;
};

function center(rect: Rect): Point {
  return { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 };
}

function sides(rect: Rect, aim: Point, cornerInset: number): Side[] {
  const c = center(rect);
  return (['x', 'y'] as const).flatMap(axis => {
    const tangent = axis === 'x' ? 'y' : 'x';
    const normalHalf = (axis === 'x' ? rect.w : rect.h) / 2;
    const tangentHalf = (axis === 'x' ? rect.h : rect.w) / 2;
    return [1, -1].map(sign => {
      const normal = sign * normalHalf;
      const span = aim[axis] - c[axis];
      const projected = Math.abs(span) <= EPSILON ? 0 : (aim[tangent] - c[tangent]) * normal / span;
      const offset = Math.max(-tangentHalf, Math.min(tangentHalf, projected));
      const middle = { ...c, [axis]: c[axis] + normal };
      const insetLambda = offset === 0 ? 0 : Math.max(0, 1 - (tangentHalf - Math.min(tangentHalf / 2, cornerInset)) / Math.abs(offset));
      return { axis, tangent, sign, middle, natural: { ...middle, [tangent]: middle[tangent] + offset }, insetLambda };
    });
  });
}

function attachment(side: Side, lambda: number): Point {
  return { ...side.natural, [side.tangent]: side.natural[side.tangent]
    + lambda * (side.middle[side.tangent] - side.natural[side.tangent]) };
}

function continuousSides(rect: Rect, aim: Point): Side[] {
  const c = center(rect);
  const dx = aim.x - c.x, dy = aim.y - c.y;
  const horizontal = Math.abs(dx) / Math.max(rect.w, EPSILON);
  const vertical = Math.abs(dy) / Math.max(rect.h, EPSILON);
  if (horizontal + vertical <= EPSILON) return [];
  const axis = horizontal >= vertical ? 'x' : 'y';
  const tangent = axis === 'x' ? 'y' : 'x';
  const sign = Math.sign(axis === 'x' ? dx : dy);
  const half = (axis === 'x' ? rect.w : rect.h) / 2;
  const tangentHalf = (axis === 'x' ? rect.h : rect.w) / 2;
  const offset = (aim[tangent] - c[tangent]) * half / Math.abs(aim[axis] - c[axis]);
  const u = Math.max(-1, Math.min(1, offset / Math.max(tangentHalf, EPSILON)));
  const position = u * (1 - 0.65 * (1 - u * u) ** 2) * tangentHalf;
  const point = { ...c, [axis]: c[axis] + sign * half, [tangent]: c[tangent] + position };
  return [{ axis, tangent, sign, middle: point, natural: point, insetLambda: 0 }];
}

function cornerDeficit(side: Side, point: Point): number {
  return side.insetLambda > 0 ? distance(side.middle, point) : 0;
}

function incidence(side: Side, attachment: Point, away: Point): number {
  const normal = side.sign * (away[side.axis] - attachment[side.axis]);
  const tangent = Math.abs(away[side.tangent] - attachment[side.tangent]);
  return normal > ANGLE_SLOPE * tangent + EPSILON ? Math.atan2(normal, tangent) : 0;
}

function attachedSide(options: readonly Side[], point: Point, away: Point): Side | undefined {
  return options.find(side => {
    const low = Math.min(side.natural[side.tangent], side.middle[side.tangent]);
    const high = Math.max(side.natural[side.tangent], side.middle[side.tangent]);
    return Math.abs(point[side.axis] - side.middle[side.axis]) <= EPSILON
      && point[side.tangent] >= low - EPSILON && point[side.tangent] <= high + EPSILON
      && incidence(side, point, away) > 0;
  });
}

function clipLambdas(polygon: readonly Point[], value: (p: Point) => number): Point[] {
  const clipped: Point[] = [];
  let a = polygon.at(-1);
  if (!a) return clipped;
  let fa = value(a);
  for (const b of polygon) {
    const fb = value(b);
    if ((fa >= 0) !== (fb >= 0)) {
      const t = fa / (fa - fb);
      clipped.push({ x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) });
    }
    if (fb >= 0) clipped.push(b);
    a = b;
    fa = fb;
  }
  return clipped;
}

function straightLambdas(start: Side, end: Side | undefined, cursor: Point, slope: number): Point[] {
  let polygon: Point[] = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }];
  for (const side of end ? [start, end] : [start]) {
    for (const sign of [1, -1]) {
      polygon = clipLambdas(polygon, ({ x, y }) => {
        const a = attachment(start, x);
        const b = end ? attachment(end, y) : cursor;
        const outward = side === start ? 1 : -1;
        return outward * (side.sign * (b[side.axis] - a[side.axis])
          - slope * sign * (b[side.tangent] - a[side.tangent])) - EPSILON * 2;
      });
    }
  }
  const preferred = clipLambdas(clipLambdas(polygon, p => p.x - start.insetLambda), p => p.y - (end?.insetLambda ?? 0));
  return [...preferred, ...polygon];
}

function clearLineCells(start: Side, end: Side | undefined, cursor: Point,
  blockers: readonly ArrowEndpoint[], padding: number, avoidCorners: boolean): ArrowShaft[] {
  const origin = start.natural;
  const along = (p: Point) => start.sign * (p[start.axis] - origin[start.axis]);
  const across = (p: Point) => p[start.tangent] - origin[start.tangent];
  const world = (x: number, y: number): Point => ({
    ...origin, [start.axis]: origin[start.axis] + start.sign * x, [start.tangent]: origin[start.tangent] + y,
  });
  const interval = (side: Side, coordinate: (p: Point) => number) => {
    const a = coordinate(attachment(side, avoidCorners ? side.insetLambda : 0));
    const b = coordinate(side.middle);
    return [Math.min(a, b), Math.max(a, b)];
  };

  const maxSlope = 1 / ANGLE_SLOPE - EPSILON;
  const [low, high] = interval(start, across);
  let domain = [{ x: -maxSlope, y: low }, { x: maxSlope, y: low },
    { x: maxSlope, y: high }, { x: -maxSlope, y: high }];
  const parallel = !end || end.axis === start.axis;
  let endAlong = along(end?.middle ?? cursor);
  const endAcross = across(end?.middle ?? cursor);
  if (parallel) {
    if (endAlong <= EPSILON || (end && end.sign === start.sign)) return [];
    const [min, max] = end ? interval(end, across) : [endAcross, endAcross];
    domain = clipLambdas(domain, p => p.y + p.x * endAlong - min);
    domain = clipLambdas(domain, p => max - p.y - p.x * endAlong);
  } else {
    const [min, max] = interval(end, along);
    if (max <= EPSILON) return [];
    const first = Math.max(EPSILON, min);
    const increasing = end.sign < 0;
    endAlong = max;
    domain = clipLambdas(domain, p => (increasing ? p.x : -p.x) - ANGLE_SLOPE - EPSILON);
    domain = clipLambdas(domain, p => endAcross - p.y - p.x * (increasing ? first : max));
    domain = clipLambdas(domain, p => p.y + p.x * (increasing ? max : first) - endAcross);
  }

  if (!domain.length) return [];
  let cells = [domain];
  for (const { rect } of blockers) {
    const [a, , b] = corners(expand(rect, padding + WAYPOINT_GAP));
    const left = Math.max(0, Math.min(along(a), along(b)));
    const right = Math.min(endAlong, Math.max(along(a), along(b)));
    let lowY = Math.min(across(a), across(b));
    let highY = Math.max(across(a), across(b));
    if (!parallel && end.sign > 0) lowY = Math.max(lowY, endAcross);
    if (!parallel && end.sign < 0) highY = Math.min(highY, endAcross);
    if (left > right || lowY > highY) continue;
    const split: Point[][] = [];
    for (const cell of cells) {
      const below = clipLambdas(clipLambdas(cell, p => lowY - (p.y + p.x * left)), p => lowY - (p.y + p.x * right));
      const above = clipLambdas(clipLambdas(cell, p => p.y + p.x * left - highY), p => p.y + p.x * right - highY);
      if (below.length) split.push(below);
      if (above.length) split.push(above);
    }
    cells = split.slice(0, 16);
    if (!cells.length) break;
  }

  return cells.flatMap(cell => {
    const average = cell.reduce((mean, p) => ({ x: mean.x + p.x / cell.length, y: mean.y + p.y / cell.length }), { x: 0, y: 0 });
    return [...cell, average].map(({ x: slope, y }) => ({
      start: world(0, y),
      end: end ? (parallel ? world(endAlong, y + slope * endAlong) : world((endAcross - y) / slope, endAcross)) : cursor,
    }));
  });
}

function simplify(points: readonly Point[]): Point[] {
  const result: Point[] = [];
  for (const p of points) {
    const a = result.at(-2);
    const b = result.at(-1);
    if (b && distance(b, p) <= EPSILON) continue;
    if (a && b) {
      const dx = b.x - a.x, dy = b.y - a.y, ex = p.x - b.x, ey = p.y - b.y;
      if (Math.abs(dx * ey - dy * ex) <= EPSILON * distance(a, b) * distance(b, p) && dx * ex + dy * ey > 0) result.pop();
    }
    result.push(p);
  }
  return result;
}

function roundedBends(shaft: ArrowShaft): number {
  return shaft.pieces?.filter(piece => piece.control).length ?? 0;
}

type Candidate = {
  geometry: ArrowGeometry | ArrowShaft;
  length: number;
  bends: number;
  corner: number;
  inset: number;
  movement: number;
  angle: number;
};

function better(...differences: number[]): boolean {
  return (differences.find(difference => Math.abs(difference) > EPSILON) ?? 0) < 0;
}

function bestDetour(candidates: readonly Candidate[]): Candidate | undefined {
  const shortest = candidates.reduce((length, candidate) => Math.min(length, candidate.length), Infinity);
  const penalty = Math.min(24, 0.08 * shortest);
  let best: Candidate | undefined;
  for (const candidate of candidates) {
    if (candidate.length > 1.25 * shortest) continue;
    if (!best || better(candidate.length + candidate.bends * penalty - best.length - best.bends * penalty,
      best.angle - candidate.angle, candidate.movement - best.movement, candidate.corner - best.corner)) best = candidate;
  }
  return best;
}

function bestAttachment(candidates: readonly Candidate[]): Candidate | undefined {
  const shortest = bestDetour(candidates);
  if (!shortest) return;
  const comparable = candidates.filter(candidate => candidate.bends === shortest.bends
    && candidate.length <= shortest.length * 1.25);
  const deficit = comparable.reduce((best, candidate) => Math.min(best, candidate.corner), Infinity);
  return bestDetour(comparable.filter(candidate => candidate.corner <= deficit + EPSILON)) ?? shortest;
}

export function createArrowRouter(boxes: readonly ArrowEndpoint[], {
  strokeRadius, minimumArm = 0, standardArm = 10.5, obstaclePadding = ARROW_OBSTACLE_PADDING, cornerInset = 6,
}: RoutingStyle) {
  let index: RectangleIndex | undefined;
  const padding = obstaclePadding + strokeRadius;
  const terminal = Math.max(standardArm, minimumArm);
  const room = Math.max(24, strokeRadius + WAYPOINT_GAP, terminal + CORNER_ROOM);

  function scene(source: ArrowEndpoint, target: ArrowEndpoint | undefined, cursor: Point, continuous = true) {
    const from = source.rect;
    const to = target?.rect;
    const obstacles = index ??= indexRectangles(boxes);
    if (coveredByOther(obstacles, from, source.id, target?.id)
      || (target && coveredByOther(obstacles, target.rect, source.id, target.id))) return null;
    const discovered = new Set<ArrowEndpoint>();
    function clear(a: Point, b: Point, error = 0) {
      const collect = discovered.size < DISCOVERY_LIMIT ? discovered : undefined;
      return !obstacleOnSegment(obstacles, a, b, padding + error, source.id, target?.id, collect);
    }
    if (!target && (pointInRect(cursor, from) || !clear(cursor, cursor))) return null;
    const initial = continuous ? continuousSides(from, cursor) : sides(from, cursor, cornerInset + strokeRadius);
    const final = to ? (continuous ? continuousSides(to, center(from)) : sides(to, center(from), cornerInset + strokeRadius)) : [];
    function visible(a: Point, b: Point, first = false, last = false, error = 0, fromError = error, toError = error): boolean {
      return !(first ? entersEndpoint(a, b, from, fromError) : segmentIntersectsRect(a, b, from, strokeRadius + fromError))
        && (!to || !(last ? entersEndpoint(a, b, to, toError) : segmentIntersectsRect(a, b, to, strokeRadius + toError)))
        && clear(a, b, error);
    }
    function metadata(shaft: ArrowShaft) {
      const { start, end, pieces } = shaft;
      const first = pieces?.[0]?.control ?? pieces?.[0]?.end ?? end;
      const last = pieces?.at(-1)?.control ?? pieces?.at(-2)?.end ?? start;
      const a = attachedSide(initial, start, first);
      if (!a) return null;
      const b = attachedSide(final, end, last);
      if (to && !b) return null;
      const movement = (side: Side, point: Point) => distance(side.natural, point);
      const inset = (side: Side, point: Point) =>
        Math.max(0, distance(side.natural, attachment(side, side.insetLambda)) - movement(side, point));
      return {
        angle: Math.min(incidence(a, start, first), b ? incidence(b, end, last) : Infinity),
        movement: movement(a, start) + (b ? movement(b, end) : 0),
        corner: cornerDeficit(a, start) + (b ? cornerDeficit(b, end) : 0),
        inset: inset(a, start) + (b ? inset(b, end) : 0),
      };
    }
    function head(shaft: ArrowShaft): ArrowGeometry | null {
      if (!to) return null;
      const geometry = arrowhead(shaft, minimumArm, standardArm);
      if (!geometry) return null;
      const fits = (candidate: ArrowGeometry) => [candidate.left, candidate.right].every(arm =>
        !entersEndpoint(arm, shaft.end, to) && !entersEndpoint(arm, shaft.end, from) && clear(arm, shaft.end));
      if (fits(geometry)) return geometry;
      if (!continuous || [geometry.left, geometry.right].some(arm => !clear(arm, shaft.end))) return null;
      let low = WAYPOINT_GAP, high = distance(geometry.left, shaft.end);
      let best = arrowhead(shaft, 0, low);
      if (!best || !fits(best)) return null;
      for (let i = 0; i < 16; i += 1) {
        const size = (low + high) / 2;
        const candidate = arrowhead(shaft, 0, size)!;
        if (fits(candidate)) { low = size; best = candidate; } else high = size;
      }
      return best;
    }
    function validate(shaft: ArrowShaft): Candidate | undefined {
      const shape = metadata(shaft);
      if (!shape) return;
      const pieces = shaft.pieces ?? [{ end: shaft.end }];
      const shortCurve = pieces.length <= 2 && pieces.every(piece => piece.control
        && distance(piece.control, shaft.start) <= room * 2 && distance(piece.control, shaft.end) <= room * 2);
      let at = shaft.start;
      let length = 0;
      for (const [i, { control, end }] of pieces.entries()) {
        const outside = (options: Side[]) => control && options.some(side => [at, control, end]
          .every(point => side.sign * (point[side.axis] - side.middle[side.axis]) >= -EPSILON));
        const outsideFrom = outside(initial), outsideTo = outside(final);
        const chords = control ? quadraticChords(at, control, end) : [[at, end, 0] as const];
        for (const [a, b, error] of chords) {
          if (!visible(a, b, i === 0 || shortCurve, i === pieces.length - 1 || shortCurve,
            error, outsideFrom ? 0 : error, outsideTo ? 0 : error)) return;
          length += distance(a, b);
        }
        at = end;
      }
      if (to && pieces.length > 1 && !pieces.at(-1)!.control
        && distance(pieces.at(-2)!.end, shaft.end) + EPSILON < Math.min(terminal, length)) return;
      const geometry = to ? head(shaft) : shaft;
      if (geometry) return { geometry, length, bends: roundedBends(shaft), ...shape };
    }
    function straight(): Candidate | undefined {
      if (continuous) return initial.length && (!to || final.length)
        ? validate({ start: initial[0].natural, end: to ? final[0].natural : cursor }) : undefined;
      const clipped = clipArrowShaft(from, to ?? { ...cursor, w: 0, h: 0 });
      const natural = clipped ? validate(clipped) : undefined;
      if (natural && natural.corner <= EPSILON && natural.movement <= EPSILON) return natural;
      const c = center(from);
      if (distance(c, cursor) <= EPSILON) return;
      const pairs: [Side, Side | undefined][] = [];
      const candidates: Candidate[] = natural ? [natural] : [];
      let shortest = natural?.length ?? Infinity;
      let shortestInset = natural && natural.inset <= EPSILON ? natural.length : Infinity;
      function consider(shaft: ArrowShaft) {
        if (distance(shaft.start, shaft.end) > Math.max(shortest, shortestInset) * 1.25) return;
        const candidate = validate(shaft);
        if (!candidate) return;
        candidates.push(candidate);
        shortest = Math.min(shortest, candidate.length);
        if (candidate.inset <= EPSILON) shortestInset = Math.min(shortestInset, candidate.length);
      }
      function preferred() {
        let best: Candidate | undefined;
        const inset = Number.isFinite(shortestInset);
        const limit = (inset ? shortestInset : shortest) * 1.25;
        for (const candidate of candidates) {
          if ((inset && candidate.inset > EPSILON) || candidate.length > limit) continue;
          if (!best || better(candidate.corner - best.corner, candidate.movement - best.movement, best.angle - candidate.angle)) best = candidate;
        }
        return best;
      }
      for (const a of initial) {
        for (const b of to ? final : [undefined]) {
          if (b && a.axis === b.axis && a.sign === b.sign) continue;
          pairs.push([a, b]);
          const shaft = (lambda: Point) => ({ start: attachment(a, lambda.x), end: b ? attachment(b, lambda.y) : cursor });
          for (const slope of [CONSTRUCTION_SLOPE, ANGLE_SLOPE]) {
            for (const vertex of straightLambdas(a, b, cursor, slope)) consider(shaft(vertex));
          }
        }
      }
      if (!candidates.length && discovered.size) {
        const blockers: ArrowEndpoint[] = [];
        const selected = new Set<ArrowEndpoint>();
        for (const avoidCorners of [true, false]) {
          for (let pass = 0; pass < 3; pass += 1) {
            for (const item of discovered) {
              if (blockers.length >= 24) break;
              if (selected.has(item)) continue;
              selected.add(item);
              blockers.push(item);
            }
            const known = discovered.size;
            for (const [a, b] of pairs) {
              for (const shaft of clearLineCells(a, b, cursor, blockers, padding, avoidCorners)) consider(shaft);
            }
            if (candidates.length) return preferred();
            if (known === discovered.size || blockers.length === 24) break;
          }
        }
      }
      return preferred();
    }
    function rounded(points: readonly Point[]): Candidate | undefined {
      const line = simplify(points);
      if (line.length < 2) return;
      for (let i = 1; i < line.length; i += 1) {
        if (!visible(line[i - 1], line[i], i === 1, i === line.length - 1)) return;
      }
      const needed = to && line.length > 2 ? Math.min(terminal, distance(line[0], line.at(-1)!)) : 0;
      const shaft = roundRoute(line, CORNER_ROOM, (a, b, error) => visible(a, b, false, false, error), needed);
      return shaft ? validate(shaft) : undefined;
    }
    function endpointBends(): Candidate | undefined {
      if (!continuous || !initial.length || (to && !final.length)) return;
      const start = initial[0].natural;
      const end = to ? final[0].natural : cursor;
      const reach = Math.min(room, distance(start, end) / 4);
      function gateway(side: Side, rect: Rect): Point {
        const c = center(rect);
        const half = (side.tangent === 'x' ? rect.w : rect.h) / 2;
        const offset = (side.natural[side.tangent] - c[side.tangent]) / Math.max(half, EPSILON);
        const tangent = Math.sign(offset) * Math.pow(Math.abs(offset), 4);
        return { ...side.natural,
          [side.axis]: side.natural[side.axis] + side.sign * reach,
          [side.tangent]: side.natural[side.tangent] + tangent * reach,
        };
      }
      const result = rounded([start, gateway(initial[0], from), ...(to ? [gateway(final[0], to)] : []), end]);
      if (result) return result;
      if (to) {
        const a = gateway(initial[0], from), b = gateway(final[0], to);
        const joint = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        const curved = validate({ start, end, pieces: [{ control: a, end: joint }, { control: b, end }] });
        if (curved) return curved;
      }
      if (!to) return validate({ start, end, pieces: [{ control: gateway(initial[0], from), end }] });
    }

    function ports(point: Point, ending: boolean): Point[] {
      if (ending && !to) return visible(point, cursor, false, true) ? [cursor] : [];
      const options: { point: Point; corner: number; movement: number; length: number }[] = [];
      for (const side of ending ? final : initial) {
        const normal = side.sign * (point[side.axis] - side.natural[side.axis]);
        if (normal <= EPSILON) continue;
        const offset = side.middle[side.tangent] - side.natural[side.tangent];
        const tangent = point[side.tangent] - side.natural[side.tangent];
        const lambdas = new Set<number>();
        if (offset === 0) lambdas.add(0);
        else for (const slope of [CONSTRUCTION_SLOPE, ANGLE_SLOPE]) {
          const spread = (normal - 2 * EPSILON) / slope;
          const a = (tangent - spread) / offset;
          const b = (tangent + spread) / offset;
          const low = Math.max(0, Math.min(a, b));
          const high = Math.min(1, Math.max(a, b));
          if (low > high) continue;
          lambdas.add(low);
          lambdas.add(Math.min(high, Math.max(low, side.insetLambda)));
          lambdas.add(Math.min(high, Math.max(low, tangent / offset)));
          lambdas.add(high);
        }
        for (const lambda of lambdas) {
          const end = attachment(side, lambda);
          if (!incidence(side, end, point) || !visible(end, point, !ending, ending)) continue;
          if (ending && (!head({ start: point, end }) || distance(point, end) < terminal + 2 - EPSILON)) continue;
          const movement = distance(side.natural, end);
          const corner = cornerDeficit(side, end);
          options.push({ point: end, corner, movement, length: distance(point, end) });
        }
      }
      options.sort((a, b) => a.corner - b.corner || a.movement - b.movement || a.length - b.length);
      const unique = new Map(options.map(option => [`${option.point.x},${option.point.y}`, option.point]));
      return [...unique.values()];
    }
    function gateways(ending: boolean, blockers: Iterable<ArrowEndpoint>): Point[] {
      return (ending ? final : initial).flatMap(side => {
        const points = [0, side.insetLambda, 1].map(lambda => attachment(side, lambda));
        for (const { rect } of blockers) {
          if (points.length >= 8) break;
          const guard = expand(rect, padding + WAYPOINT_GAP);
          const axis = side.tangent;
          const low = Math.min(side.natural[axis], side.middle[axis]);
          const high = Math.max(side.natural[axis], side.middle[axis]);
          for (const coordinate of [guard[axis], guard[axis] + (axis === 'x' ? guard.w : guard.h)]) {
            if (coordinate > low && coordinate < high) points.push({ ...side.natural, [axis]: coordinate });
          }
        }
        return points.flatMap(end => (continuous ? [-1, 0, 1] : [0]).flatMap(tangent => {
          const point = { ...end, [side.axis]: end[side.axis] + side.sign * room,
            [side.tangent]: end[side.tangent] + tangent * room };
          return visible(end, point, !ending, ending) ? [point] : [];
        }));
      });
    }
    function shorten(points: readonly Point[], candidate: Candidate): Candidate {
      let attempts = 32;
      const budget = candidate.length * 1.25;
      for (let removed = points.length - 2; removed >= 1 && attempts > 0; removed -= 1) {
        for (let i = 0; i + removed + 1 < points.length && attempts-- > 0; i += 1) {
          const options = i === 0 || i + removed + 1 === points.length - 1
            ? attach(points.filter((_, j) => j <= i || j > i + removed).slice(1, -1))
            : rounded(points.filter((_, j) => j <= i || j > i + removed));
          if (options && options.bends < candidate.bends && options.length <= budget) {
            candidate = options;
          }
        }
      }
      return candidate;
    }
    function attach(inner: readonly Point[]): Candidate | undefined {
      if (!inner.length) return;
      const starts = ports(inner[0], false).slice(0, 4);
      const ends = ports(inner.at(-1)!, true).slice(0, 4);
      const candidates: Candidate[] = [];
      for (const start of starts) {
        for (const end of ends) {
          const candidate = rounded([start, ...inner, end]);
          if (candidate) candidates.push(candidate);
        }
      }
      return bestAttachment(candidates);
    }
    function detour(): Candidate | undefined {
      let remaining = EDGE_LIMIT;
      const active = new Set<ArrowEndpoint>();
      const candidates: Candidate[] = [];
      let shortest = Infinity;
      const c = center(from);
      const proximity = (item: ArrowEndpoint) => distance(center(item.rect), c) + distance(center(item.rect), cursor);
      for (const limit of GRAPH_SIZES) {
        for (const item of [...discovered].sort((a, b) => proximity(a) - proximity(b) || a.id.localeCompare(b.id))) {
          if (active.size >= limit) break;
          active.add(item);
        }
        const known = discovered.size;
        const points = [...gateways(false, active), ...gateways(true, active),
          ...corners(expand(from, strokeRadius + room + WAYPOINT_GAP))];
        if (to) points.push(...corners(expand(to, strokeRadius + room + WAYPOINT_GAP)));
        const tight = new Set<Point>();
        for (const { rect } of active) {
          const guard = expand(rect, padding);
          const rails = corners(expand(guard, WAYPOINT_GAP));
          for (const rail of rails) tight.add(rail);
          points.push(...corners(expand(guard, CORNER_ROOM + WAYPOINT_GAP)), ...rails);
          points.push(...additionalPorts(expand(from, room), guard));
          if (to) points.push(...additionalPorts(expand(to, room), guard));
        }
        const seen = new Set<string>();
        const vertices: Point[] = [];
        for (const p of points) {
          const key = `${p.x},${p.y}`;
          if (seen.has(key)) continue;
          seen.add(key);
          if (visible(p, p)) vertices.push(p);
          if (vertices.length >= VERTEX_LIMIT) break;
        }
        const starts = vertices.map(p => ports(p, false).slice(0, 3));
        const ends = vertices.map(p => ports(p, true).slice(0, 3));
        const visibility = new Map<number, boolean>();
        const connects = (a: number, b: number) => {
          const key = Math.min(a, b) * vertices.length + Math.max(a, b);
          const remembered = visibility.get(key);
          if (remembered !== undefined) return remembered;
          if (remaining-- <= 0) return false;
          const allowed = visible(vertices[a], vertices[b]);
          visibility.set(key, allowed);
          return allowed;
        };
        const consider = (inner: Point[], a: number, b: number) => {
          const attachments: Candidate[] = [];
          for (const start of starts[a]) {
            for (const end of ends[b]) {
              const points = [start, ...inner, end];
              const candidate = rounded(points);
              if (candidate) attachments.push(candidate);
            }
          }
          const candidate = bestAttachment(attachments);
          if (candidate) {
            candidates.push(candidate);
            shortest = Math.min(shortest, candidate.length);
          }
        };
        searchVisibility(vertices, starts, ends, tight, connects, consider, () => shortest);
        if (candidates.length || remaining <= 0 || (known === discovered.size && known === active.size)) break;
      }
      const best = bestDetour(candidates);
      if (!best) return;
      const { start, end, pieces } = best.geometry;
      return shorten([start, ...(pieces?.flatMap(piece => piece.control ? [piece.control] : []) ?? []), end], best);
    }
    return { validate, straight, endpointBends, detour, shorten, attach };
  }

  return {
    prefers(candidate: ArrowGeometry, current: ArrowGeometry): boolean {
      const nextBends = roundedBends(candidate), currentBends = roundedBends(current);
      if (!currentBends) return false;
      if (!nextBends) return true;
      const nextLength = shaftLength(candidate), currentLength = shaftLength(current);
      const shortest = Math.min(nextLength, currentLength);
      const penalty = Math.min(24, shortest * 0.08);
      return currentLength > shortest * 1.25 || (nextLength <= shortest * 1.25
        && nextLength + nextBends * penalty < currentLength + currentBends * penalty - EPSILON);
    },
    retain(source: ArrowEndpoint, target: ArrowEndpoint, previous: ArrowGeometry, reattach = true): ArrowGeometry | null {
      const routing = scene(source, target, center(target.rect));
      if (!routing) return null;
      const bent = Boolean(previous.pieces?.length);
      const unchanged = !reattach ? scene(source, target, center(target.rect), false)?.validate(previous) : undefined;
      if (unchanged && !bent) return unchanged.geometry as ArrowGeometry;
      const direct = (routing.straight() ?? routing.endpointBends())?.geometry;
      if (direct && 'left' in direct) return direct;
      if (!bent) return null;
      const elbows = previous.pieces!.flatMap(piece => piece.control ? [piece.control] : []);
      const candidate = unchanged ?? routing.attach(elbows);
      if (!candidate) return null;
      const { start, end } = candidate.geometry;
      const replacement = routing.shorten([start, ...elbows, end], candidate);
      return replacement.geometry as ArrowGeometry;
    },
    bound(source: ArrowEndpoint, target: ArrowEndpoint): ArrowGeometry | null {
      const routing = scene(source, target, center(target.rect));
      const stable = routing && (routing.straight() ?? routing.endpointBends() ?? routing.detour())?.geometry;
      const fallback = !stable && scene(source, target, center(target.rect), false);
      const geometry = stable || (fallback && (fallback.straight() ?? fallback.detour())?.geometry);
      return geometry && 'left' in geometry && 'right' in geometry ? geometry as ArrowGeometry : null;
    },
    free(source: ArrowEndpoint, cursor: Point): ArrowShaft | null {
      const routing = scene(source, undefined, cursor);
      const stable = routing && (routing.straight() ?? routing.endpointBends() ?? routing.detour())?.geometry;
      const fallback = !stable && scene(source, undefined, cursor, false);
      return stable || (fallback && (fallback.straight() ?? fallback.detour())?.geometry) || null;
    },
  };
}

function searchVisibility(
  vertices: readonly Point[], starts: readonly Point[][], ends: readonly Point[][],
  tight: ReadonlySet<Point>, connects: (a: number, b: number) => boolean, consider: (inner: Point[], a: number, b: number) => void,
  bestLength: () => number,
) {
  const initial = vertices.map((point, i) => starts[i].reduce((best, a) => Math.min(best, distance(a, point)), Infinity));
  const terminal = vertices.map((point, i) => ends[i].reduce((best, b) => Math.min(best, distance(b, point)), Infinity));
  const considered = new Set<string>();
  for (const penalty of [0, 16]) {
    const scores = initial.map((score, i) => score + (tight.has(vertices[i]) ? penalty * 2 : 0));
    const previous = new Int32Array(vertices.length).fill(-1);
    const visited = new Uint8Array(vertices.length);
    for (;;) {
      let next = -1;
      let lowest = Infinity;
      for (const [i, score] of scores.entries()) {
        if (!visited[i] && score < lowest) {
          next = i;
          lowest = score;
        }
      }
      if (next < 0) break;
      visited[next] = 1;
      const point = vertices[next];
      const budget = bestLength() * 1.25;
      if (lowest + terminal[next] <= budget + 72 + penalty * 8) {
        const path = [next];
        for (let current = next; previous[current] !== -1;) {
          current = previous[current];
          path.push(current);
        }
        const key = path.join(',');
        if (!considered.has(key)) {
          considered.add(key);
          const first = path.at(-1)!;
          consider(path.reverse().map(i => vertices[i]), first, next);
        }
      }
      for (const [i, other] of vertices.entries()) {
        if (visited[i]) continue;
        const score = lowest + distance(point, other) + penalty * (tight.has(other) ? 3 : 1);
        if (score >= scores[i] || score > budget + 72 + penalty * 8 || !connects(next, i)) continue;
        scores[i] = score;
        previous[i] = next;
      }
    }
  }
}
