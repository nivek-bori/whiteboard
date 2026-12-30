import { shaftPath, type ArrowGeometry, type ArrowShaft, type Point, type ShaftPiece } from './geometry';

const floor = Math.PI / 6 - 2 * Number.EPSILON;
type Curve = { start: Point; end: Point; control?: Point };
type Part = Curve & { index: number; lo: number; hi: number };
type Crossing = { index: number; t: number; angle: number; safe: boolean; certain: boolean };
type Bounds = { left: number; top: number; right: number; bottom: number };
type Shape = { parts: Part[]; bounds: Bounds; byX: { part: Part; bounds: Bounds }[] };
const shapes = new WeakMap<ArrowShaft, Shape>();
type PaintArrow = { id: string; geometry: ArrowGeometry };

const mix = (a: Point, b: Point, t: number) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
const delta = (a: Point, b: Point) => ({ x: b.x - a.x, y: b.y - a.y });
const norm = (p: Point) => Math.hypot(p.x, p.y);
const cross = (a: Point, b: Point) => a.x * b.y - a.y * b.x;
const dot = (a: Point, b: Point) => a.x * b.x + a.y * b.y;
const acute = (a: Point, b: Point) => Math.atan2(Math.abs(cross(a, b)), Math.abs(dot(a, b)));
const same = (a: Point, b: Point) => a.x === b.x && a.y === b.y;

function point({ start, control, end }: Curve, t: number): Point {
  return control ? mix(mix(start, control, t), mix(control, end, t), t) : mix(start, end, t);
}

function tangent({ start, control, end }: Curve, t: number): Point {
  return control ? mix(delta(start, control), delta(control, end), t) : delta(start, end);
}

function subcurve(curve: Curve, lo: number, hi: number): Curve {
  const start = point(curve, lo);
  const end = point(curve, hi);
  const v = tangent(curve, lo);
  return { start, end, ...(curve.control && { control: { x: start.x + v.x * (hi - lo), y: start.y + v.y * (hi - lo) } }) };
}

function parts(shaft: ArrowShaft): Part[] {
  let start = shaft.start;
  return (shaft.pieces ?? [{ end: shaft.end }]).map((piece, index) => {
    const part = { start, ...piece, index, lo: 0, hi: 1 };
    start = piece.end;
    return part;
  });
}

function split(part: Part): [Part, Part] {
  const mid = (part.lo + part.hi) / 2;
  const left = part.control && mix(part.start, part.control, 0.5);
  const right = part.control && mix(part.control, part.end, 0.5);
  const shared = left && right ? mix(left, right, 0.5) : mix(part.start, part.end, 0.5);
  return [
    { ...part, control: left, end: shared, hi: mid },
    { ...part, control: right, start: shared, lo: mid },
  ];
}

function bounds({ start, end, control = start }: Curve): Bounds {
  return { left: Math.min(start.x, end.x, control.x), top: Math.min(start.y, end.y, control.y),
    right: Math.max(start.x, end.x, control.x), bottom: Math.max(start.y, end.y, control.y) };
}

function intersects(a: Bounds, b: Bounds): boolean {
  return a.left <= b.right && b.left <= a.right && a.top <= b.bottom && b.top <= a.bottom;
}

function shape(shaft: ArrowShaft): Shape {
  const cached = shapes.get(shaft);
  if (cached) return cached;
  const curves = parts(shaft);
  const byX = curves.map(part => ({ part, bounds: bounds(part) })).sort((a, b) => a.bounds.left - b.bounds.left);
  const extent = byX.reduce((sum, { bounds: next }) => ({
    left: Math.min(sum.left, next.left), top: Math.min(sum.top, next.top),
    right: Math.max(sum.right, next.right), bottom: Math.max(sum.bottom, next.bottom),
  }), bounds(shaft));
  const result = { parts: curves, bounds: extent, byX };
  shapes.set(shaft, result);
  return result;
}

function projection(p: Curve, axis: Point, origin: Point): [number, number] {
  const values = [p.start, p.control ?? p.start, p.end].map(v => dot(axis, delta(origin, v)));
  return [Math.min(...values), Math.max(...values)];
}

function hullsDisjoint(a: Curve, b: Curve, margin: number, shared?: Point): boolean {
  const edges = (c: Curve) => c.control
    ? [delta(c.start, c.end), delta(c.start, c.control), delta(c.control, c.end)]
    : [delta(c.start, c.end)];
  return [{ x: 1, y: 0 }, { x: 0, y: 1 }, ...[...edges(a), ...edges(b)].map(p => ({ x: p.y, y: -p.x }))].some(axis => {
    const [loA, hiA] = projection(a, axis, a.start);
    const [loB, hiB] = projection(b, axis, a.start);
    const error = (Math.abs(axis.x) + Math.abs(axis.y)) * margin;
    if (hiA + error < loB || hiB + error < loA) return true;
    if (!shared || !a.control || !b.control) return false;
    const away = (c: Curve) => [same(c.start, shared) ? c.end : c.start, c.control!]
      .map(p => dot(axis, delta(shared, p)));
    const [u, v] = away(a), [w, x] = away(b);
    return (Math.min(u, v) > error && Math.max(w, x) < -error)
      || (Math.min(w, x) > error && Math.max(u, v) < -error);
  });
}

function orderedCurves(a: Part, b: Part): boolean {
  if (!a.control || !b.control) return false;
  const controls = [a.start, a.control, a.end];
  const forward = [b.start, b.control, b.end];
  return (['x', 'y'] as const).some(axis => [forward, [...forward].reverse()].some(candidate => {
    const [start, middle, end] = controls.map(point => point[axis]);
    if (start === end || (middle - start) * (end - middle) < 0
      || !controls.every((point, i) => point[axis] === candidate[i][axis])) return false;
    const other = axis === 'x' ? 'y' : 'x';
    const signs = controls.map((point, i) => Math.sign(point[other] - candidate[i][other]));
    return (signs.includes(1) && !signs.includes(-1)) || (signs.includes(-1) && !signs.includes(1));
  }));
}

function lengthBound({ start, control, end }: Curve): number {
  return control ? norm(delta(start, control)) + norm(delta(control, end)) : norm(delta(start, end));
}

function tangentSpread(curve: Curve): number {
  if (!curve.control) return 0;
  const u = tangent(curve, 0), v = tangent(curve, 1);
  return dot(u, v) <= 0 ? Math.PI : Math.atan2(Math.abs(cross(u, v)), dot(u, v));
}

function tangentUncertainty(curve: Curve, margin: number): number {
  if (!curve.control) return 0;
  const middle = tangent(curve, 0.5);
  const span = norm(middle);
  const minProjection = Math.min(dot(tangent(curve, 0), middle), dot(tangent(curve, 1), middle)) / span;
  return minProjection > 4 * margin ? Math.asin(4 * margin / minProjection) : Math.PI;
}

function endpoint(p: Part, t: number, count: number): boolean {
  return (p.index === 0 && p.lo === 0 && t <= 0)
    || (p.index === count - 1 && p.hi === 1 && t >= 1);
}

function interiorCrossing(all: Part[], part: Part, t: number, opposite: Point): boolean {
  if (endpoint(part, t, all.length)) return false;
  const joint = t <= 0 ? part.index : t >= 1 ? part.index + 1 : -1;
  if (joint <= 0 || joint >= all.length) return true;
  return cross(tangent(all[joint - 1], 1), opposite) * cross(tangent(all[joint], 0), opposite) > 0;
}

function lineCurve(line: Part, curve: Part): [number, number][] {
  const direction = delta(line.start, line.end);
  const squared = dot(direction, direction);
  if (squared === 0) return [];
  const origin = cross(direction, delta(line.start, curve.start));
  const middle = cross(direction, delta(line.start, curve.control!));
  const end = cross(direction, delta(line.start, curve.end));
  const a = origin - 2 * middle + end;
  const b = 2 * (middle - origin);
  const discriminant = b * b - 4 * a * origin;
  const t = -(b + (b < 0 ? -1 : 1) * Math.sqrt(discriminant)) / 2;
  const roots = a === 0 ? (b === 0 ? [] : [-origin / b])
    : discriminant > 0 ? [t / a, origin / t] : [];
  const result: [number, number][] = [];
  for (const atCurve of roots) {
    if (!(atCurve >= 0 && atCurve <= 1)) continue;
    const atLine = dot(direction, delta(line.start, point(curve, atCurve))) / squared;
    if (atLine >= 0 && atLine <= 1) result.push([atLine, atCurve]);
  }
  return result;
}

function quadraticIntersection(a: Part, b: Part, originalA: Part, originalB: Part): [number, number, number] | undefined {
  const coefficients = ({ start, control, end }: Part) => {
    const first = delta(start, control!), second = delta(control!, end);
    return { slope: delta(start, end), curvature: delta(first, second) };
  };
  const first = coefficients(originalA), second = coefficients(originalB);
  const start = delta(originalA.start, originalB.start);
  const control = delta(originalA.control!, originalB.control!);
  const end = delta(originalA.end, originalB.end);
  const center = { x: (start.x + end.x + 2 * control.x) / 4, y: (start.y + end.y + 2 * control.y) / 4 };
  let t = (a.lo + a.hi) / 2, u = (b.lo + b.hi) / 2;
  const derivative = ({ slope, curvature }: typeof first, p: number) =>
    ({ x: slope.x + 2 * curvature.x * (p - 0.5), y: slope.y + 2 * curvature.y * (p - 0.5) });
  const displacement = ({ slope, curvature }: typeof first, p: number) => {
    const d = p - 0.5;
    return { x: d * (slope.x + d * curvature.x), y: d * (slope.y + d * curvature.y) };
  };
  let error = Infinity;
  for (let i = 0; i < 12; i += 1) {
    const va = derivative(first, t), vb = derivative(second, u);
    const determinant = cross(va, vb);
    if (!determinant) return;
    const da = displacement(first, t), db = displacement(second, u);
    const difference = { x: center.x + (db.x - da.x), y: center.y + (db.y - da.y) };
    const dt = cross(difference, vb) / determinant;
    const du = cross(difference, va) / determinant;
    error = Math.max(Math.abs(dt), Math.abs(du));
    t += dt;
    u += du;
    if (error <= 8 * Number.EPSILON) break;
    if (t < -0.1 || t > 1.1 || u < -0.1 || u > 1.1) return;
  }
  if (error > 8 * Number.EPSILON) return;
  const va = derivative(first, t), vb = derivative(second, u);
  const determinant = cross(va, vb);
  const coordinate = Math.max(norm(start), norm(control), norm(end),
    norm(first.slope), norm(first.curvature), norm(second.slope), norm(second.curvature));
  const radius = Math.max(16 * Number.EPSILON, 32 * Number.EPSILON * coordinate * (norm(va) + norm(vb)) / Math.abs(determinant));
  if (!(t > radius && t < 1 - radius && u > radius && u < 1 - radius)
    || t < a.lo - radius || t > a.hi + radius || u < b.lo - radius || u > b.hi + radius) return;
  for (const x of [Math.min(a.lo, t - radius), Math.max(a.hi, t + radius)]) {
    for (const y of [Math.min(b.lo, u - radius), Math.max(b.hi, u + radius)]) {
      const da = delta(va, derivative(first, x)), db = delta(vb, derivative(second, y));
      const rowA = (Math.abs(cross(da, vb)) + Math.abs(cross(db, vb))) / Math.abs(determinant);
      const rowB = (Math.abs(cross(da, va)) + Math.abs(cross(db, va))) / Math.abs(determinant);
      if (Math.max(rowA, rowB) >= 0.25) return;
    }
  }
  const angle = Math.atan2(Math.abs(determinant), Math.abs(dot(va, vb)));
  return [t, u, angle];
}

function crossings(aShaft: ArrowShaft, bShaft: ArrowShaft, safety: boolean): Crossing[] {
  const first = shape(aShaft);
  const second = shape(bShaft);
  const aParts = first.parts, bParts = second.parts;
  const found: Crossing[] = [];
  if (!intersects(first.bounds, second.bounds)) return found;
  const coordinate = Math.max(...[first.bounds, second.bounds].flatMap(rect =>
    [Math.abs(rect.left), Math.abs(rect.right), Math.abs(rect.top), Math.abs(rect.bottom)]));
  const roundingMargin = coordinate * Number.EPSILON * 128;
  let checks = 0;
  function compare(a: Part, b: Part, depth: number): boolean {
    checks += 1;
    if (checks > 8192) {
      if (safety) found.push({ index: a.index, t: a.lo, angle: 0, safe: false, certain: false });
      return true;
    }
    if (depth === 0 && a.control && b.control && same(a.control, b.control)
      && ((same(a.start, b.start) && same(a.end, b.end)) || (same(a.start, b.end) && same(a.end, b.start)))) return false;
    const outerEndpoints = (p: Part, count: number) => [
      ...(endpoint(p, 0, count) ? [p.start] : []), ...(endpoint(p, 1, count) ? [p.end] : []),
    ];
    const shared = a.control && b.control
      ? outerEndpoints(a, aParts.length).find(p => outerEndpoints(b, bParts.length).some(q => same(p, q))) : undefined;
    if (hullsDisjoint(a, b, roundingMargin, shared) || (depth === 0 && orderedCurves(a, b))) return false;
    if (!!a.control !== !!b.control) {
      const intersections = a.control ? lineCurve(b, a).map(([v, u]) => [u, v]) : lineCurve(a, b);
      for (const [ta, tb] of intersections) {
        if (!interiorCrossing(aParts, a, ta, tangent(b, tb))
          || !interiorCrossing(bParts, b, tb, tangent(a, ta))) continue;
        const angle = acute(tangent(a, ta), tangent(b, tb));
        const safe = angle >= floor;
        found.push({ index: a.index, t: ta, angle, safe, certain: true });
        if (safety && !safe) return true;
      }
      return false;
    }
    const angle = acute(tangent(a, 0.5), tangent(b, 0.5));
    const uncertainty = tangentSpread(a) + tangentSpread(b)
      + tangentUncertainty(a, roundingMargin) + tangentUncertainty(b, roundingMargin);
    const safe = angle - uncertainty >= floor;
    if (safety && safe) return false;
    const sizeA = a.control ? lengthBound(a) : 0;
    const sizeB = b.control ? lengthBound(b) : 0;
    const subdivide = depth < 42 && Math.max(sizeA, sizeB) > 32 * roundingMargin
      && (Math.max(sizeA, sizeB) > 0.0005 || (!safe && angle + uncertainty >= floor));
    if (a.control && b.control && (depth === 0 || !subdivide)) {
      const hit = quadraticIntersection(a, b, aParts[a.index], bParts[b.index]);
      if (hit) {
        const [t, , angle] = hit;
        const safe = angle >= floor;
        found.push({ index: a.index, t, angle, safe, certain: true });
        return safety && !safe;
      }
    }
    if (subdivide) {
      if (sizeA >= sizeB) {
        const [first, second] = split(a);
        return compare(first, b, depth + 1) || compare(second, b, depth + 1);
      }
      const [first, second] = split(b);
      return compare(a, first, depth + 1) || compare(a, second, depth + 1);
    }
    if (a.control && b.control) {
      found.push({ index: a.index, t: (a.lo + a.hi) / 2, angle, safe, certain: false });
      return safety && !safe;
    }
    const u = delta(a.start, a.end), v = delta(b.start, b.end), d = delta(a.start, b.start);
    const determinant = cross(u, v);
    const ta = cross(d, v) / determinant, tb = cross(d, u) / determinant;
    const certain = Number.isFinite(ta) && Number.isFinite(tb) && ta >= -1e-10 && ta <= 1 + 1e-10
      && tb >= -1e-10 && tb <= 1 + 1e-10;
    if (!certain || !interiorCrossing(aParts, a, ta, v) || !interiorCrossing(bParts, b, tb, u)) return false;
    found.push({ index: a.index, t: ta, angle, safe, certain: true });
    return safety && !safe;
  }
  for (const { part: a, bounds: box } of first.byX) {
    for (const { part: b, bounds: other } of second.byX) {
      if (other.left > box.right) break;
      if (intersects(box, other) && compare(a, b, 0)) return found;
    }
  }
  return found;
}

export function hasShallowCrossing(a: ArrowShaft, b: ArrowShaft): boolean {
  return crossings(a, b, true).some(crossing => !crossing.safe);
}

type Measure = { part: Part; start: number; stop: number };

function measure(shaft: ArrowShaft): Measure[] {
  const result: Measure[] = [];
  let distance = 0;
  function add(part: Part, depth: number) {
    const chord = norm(delta(part.start, part.end));
    const upper = lengthBound(part);
    if (upper - chord > 0.002 && depth < 16) {
      for (const child of split(part)) add(child, depth + 1);
    } else {
      const stop = distance + (chord + upper) / 2;
      if (stop > distance) result.push({ part, start: distance, stop });
      distance = stop;
    }
  }
  for (const part of parts(shaft)) add(part, 0);
  return result;
}

function fragment(curves: Part[], wire: Measure[], from: number, to: number): string {
  let start: Point | undefined;
  const pieces: ShaftPiece[] = [];
  const parameters = new Map<number, [number, number]>();
  for (const { part, start: lo, stop: hi } of wire) {
    if (lo >= to) break;
    if (hi <= from) continue;
    const at = (distance: number) => part.lo + (part.hi - part.lo) * (distance - lo) / (hi - lo);
    const right = at(Math.min(to, hi));
    const old = parameters.get(part.index);
    parameters.set(part.index, [old?.[0] ?? at(Math.max(lo, from)), right]);
  }
  for (const [index, [lo, hi]] of parameters) {
    const curve = subcurve(curves[index], lo, hi);
    start ??= curve.start;
    pieces.push({ end: curve.end, ...(curve.control && { control: curve.control }) });
  }
  return start ? shaftPath({ start, end: pieces.at(-1)!.end, pieces }) : '';
}

type PaintBounds = { arrow: PaintArrow; bounds: Bounds };
type PaintIndex = { bounds: Bounds; items: readonly PaintBounds[] }
  | { bounds: Bounds; left: PaintIndex; right: PaintIndex };

function indexPaintBounds(items: readonly PaintBounds[]): PaintIndex {
  let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
  for (const { bounds } of items) {
    left = Math.min(left, bounds.left);
    right = Math.max(right, bounds.right);
    top = Math.min(top, bounds.top);
    bottom = Math.max(bottom, bounds.bottom);
  }
  const bounds = { left, right, top, bottom };
  if (items.length <= 8) return { bounds, items };
  const [lo, hi] = right - left > bottom - top ? ['left', 'right'] as const : ['top', 'bottom'] as const;
  const sorted = [...items].sort((a, b) => a.bounds[lo] + a.bounds[hi] - b.bounds[lo] - b.bounds[hi]);
  const middle = sorted.length >> 1;
  return { bounds, left: indexPaintBounds(sorted.slice(0, middle)), right: indexPaintBounds(sorted.slice(middle)) };
}

function* overlappingArrows(index: PaintIndex, owner: PaintBounds): Generator<PaintArrow> {
  if (!intersects(index.bounds, owner.bounds)) return;
  if ('items' in index) {
    for (const item of index.items) {
      if (item.arrow.id > owner.arrow.id && intersects(item.bounds, owner.bounds)) yield item.arrow;
    }
  } else {
    yield* overlappingArrows(index.left, owner);
    yield* overlappingArrows(index.right, owner);
  }
}

export function crossingPaintPaths(
  arrows: readonly PaintArrow[], scale: number, haloWidth: number,
  onWork?: (crossingMs: number, pairs: number, fragmentMs: number, paths: number) => void,
): Map<string, string> {
  const startTime = onWork ? performance.now() : 0;
  const ordered = [...arrows].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
    .map(arrow => ({ arrow, bounds: shape(arrow.geometry).bounds }));
  const index = indexPaintBounds(ordered);
  const paths = new Map<string, string>();
  let crossingMs = onWork ? performance.now() - startTime : 0;
  let pairs = 0;
  for (const item of ordered) {
    const before = onWork ? performance.now() : 0;
    const owner = item.arrow;
    let wire: Measure[] | undefined;
    const intervals: [number, number][] = [];
    for (const other of overlappingArrows(index, item)) {
      pairs++;
      for (const { index, t, angle, safe, certain } of crossings(owner.geometry, other.geometry, false)) {
        if (!safe || !certain) continue;
        wire ??= measure(owner.geometry);
        const segment = wire.find(({ part }) => part.index === index && t >= part.lo - 1e-10 && t <= part.hi + 1e-10);
        if (!segment) continue;
        const { part, start, stop } = segment;
        const total = wire.at(-1)!.stop;
        const center = start + (stop - start) * (t - part.lo) / (part.hi - part.lo);
        const halfGap = Math.min(total / 5, Math.max(3 / scale, haloWidth) / Math.sin(angle));
        const head = Math.min(total / 3, norm(delta(owner.geometry.end, owner.geometry.left)) + haloWidth);
        const from = Math.max(Math.min(total / 4, 2 / scale), center - halfGap);
        const to = Math.min(total - head, center + halfGap);
        if (from < center && center < to) intervals.push([from, to]);
      }
    }
    if (onWork) crossingMs += performance.now() - before;
    if (!intervals.length || !wire) continue;
    const curves = shape(owner.geometry).parts;
    const fragments: string[] = [];
    let start = 0;
    for (const [from, to] of intervals.sort((a, b) => a[0] - b[0])) {
      if (from > start) fragments.push(fragment(curves, wire, start, from));
      start = Math.max(start, to);
    }
    const { end, left, right } = owner.geometry;
    fragments.push(fragment(curves, wire, start, wire.at(-1)!.stop), `M ${left.x} ${left.y} L ${end.x} ${end.y} L ${right.x} ${right.y}`);
    paths.set(owner.id, fragments.join(' '));
  }
  if (onWork) onWork(crossingMs, pairs,
    Math.max(0, performance.now() - startTime - crossingMs), paths.size);
  return paths;
}
