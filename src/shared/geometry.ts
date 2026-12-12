export interface Point {
  x: number;
  y: number;
}

export interface Rect extends Point {
  w: number;
  h: number;
}

export type ShaftPiece = { end: Point; control?: Point };

export interface ArrowShaft {
  start: Point;
  end: Point;
  pieces?: readonly ShaftPiece[];
}

export interface ArrowGeometry extends ArrowShaft {
  left: Point;
  right: Point;
}

export interface Camera extends Point {
  scale: number;
}

export const TREE_ARROW_CLEARANCE = 9;
export const ARROW_OBSTACLE_PADDING = 4;
export const MIN_CAMERA_SCALE = 0.1;

// World-space width, including the one-screen-pixel overview floor.
export function arrowStrokeWidth(scale: number): number {
  return Math.max(3.5, 1 / scale);
}

interface ArrowClipping {
  startClearance?: number;
  endClearance?: number;
  minimumArm?: number;
  standardArm?: number;
}

function rayExit(w: number, h: number, absX: number, absY: number): number {
  return Math.min(absX === 0 ? Infinity : (w / 2) / absX, absY === 0 ? Infinity : (h / 2) / absY);
}

function clearanceFraction(rect: Rect, absX: number, absY: number, edge: number, gap: number): number {
  if (gap === 0) return 0;
  // The first outer face gives an exact gap unless the ray has passed a corner.
  const upper = rayExit(rect.w + 2 * gap, rect.h + 2 * gap, absX, absY);
  if (upper * absX <= rect.w / 2 || upper * absY <= rect.h / 2) return upper - edge;

  // Solve the ray-circle exit from the point at which both faces have been passed.
  const cornerEntry = Math.max((rect.w / 2) / absX, (rect.h / 2) / absY);
  const x = Math.max(0, cornerEntry * absX - rect.w / 2);
  const y = Math.max(0, cornerEntry * absY - rect.h / 2);
  const remaining = gap * gap - x * x - y * y;
  if (remaining <= 0) return cornerEntry - edge;
  const projection = x * absX + y * absY;
  const rayLengthSquared = absX * absX + absY * absY;
  const exit = remaining / (projection + Math.sqrt(projection * projection + rayLengthSquared * remaining));
  return cornerEntry + exit - edge;
}

export function clipArrowShaft(
  a: Rect, b: Rect, startClearance: number, endClearance: number, retainHalf = true,
): ArrowShaft | null {
  const ax = a.x + a.w / 2;
  const ay = a.y + a.h / 2;
  const bx = b.x + b.w / 2;
  const by = b.y + b.h / 2;
  const dx = bx - ax;
  const dy = by - ay;
  if (dx === 0 && dy === 0) return null;

  const absX = Math.abs(dx);
  const absY = Math.abs(dy);
  const tA = rayExit(a.w, a.h, absX, absY);
  const tB = rayExit(b.w, b.h, absX, absY);
  if (tA + tB >= 1) return null;

  const gapA = clearanceFraction(a, absX, absY, tA, startClearance);
  const gapB = clearanceFraction(b, absX, absY, tB, endClearance);
  // Retain at least half of the visible shaft when endpoints are close.
  const gapScale = retainHalf ? Math.min(1, (1 - tA - tB) / (2 * (gapA + gapB))) : 1;
  const startFraction = tA + gapA * gapScale;
  const endFraction = tB + gapB * gapScale;
  if (startFraction + endFraction >= 1) return null;
  const start = { x: ax + startFraction * dx, y: ay + startFraction * dy };
  const end = { x: bx - endFraction * dx, y: by - endFraction * dy };
  return { start, end };
}

export function clipArrow(a: Rect, b: Rect, {
  startClearance = 0, endClearance = 0, minimumArm = 0, standardArm = 10.5,
}: ArrowClipping = {}): ArrowGeometry | null {
  const shaft = clipArrowShaft(a, b, startClearance, endClearance);
  return shaft && arrowhead(shaft, minimumArm, standardArm);
}

export function arrowhead(shaft: ArrowShaft, minimumArm = 0, standardArm = 10.5): ArrowGeometry | null {
  const { start, end, pieces } = shaft;
  const last = pieces?.at(-1)?.control ?? pieces?.at(-2)?.end ?? start;
  const dx = end.x - last.x;
  const dy = end.y - last.y;
  const length = Math.hypot(dx, dy);
  if (length === 0) return null;
  const preferredArm = Math.max(standardArm, minimumArm);
  const span = Math.hypot(end.x - start.x, end.y - start.y);
  // Only short shafts need a length calculation. The tip direction comes from the final tangent.
  const available = pieces && span < preferredArm
    ? shaftSegments(shaft).reduce((sum, [a, b]) => sum + Math.hypot(b.x - a.x, b.y - a.y), 0)
    : span;
  const arm = Math.min(preferredArm, available);
  const backX = -dx * arm / length;
  const backY = -dy * arm / length;
  const cos = Math.sqrt(3) / 2;
  return {
    ...shaft,
    left: { x: end.x + cos * backX - backY / 2, y: end.y + backX / 2 + cos * backY },
    right: { x: end.x + cos * backX + backY / 2, y: end.y - backX / 2 + cos * backY },
  };
}

function midpoint(a: Point, b: Point): Point {
  return { x: a.x + (b.x - a.x) / 2, y: a.y + (b.y - a.y) / 2 };
}

/** Chords paired with a bound on their pointwise distance to the quadratic. */
export function* quadraticChords(start: Point, control: Point, end: Point):
Generator<readonly [Point, Point, number]> {
  const mid = midpoint(start, end);
  // At parameter t the deviation from the chord is 2t(1-t) * (control - mid).
  const error = Math.hypot(control.x - mid.x, control.y - mid.y) / 2;
  if (error <= 0.02) {
    yield [start, end, error];
    return;
  }
  const a = midpoint(start, control);
  const b = midpoint(control, end);
  const split = midpoint(a, b);
  yield* quadraticChords(start, a, split);
  yield* quadraticChords(split, b, end);
}

export function shaftSegments(shaft: ArrowShaft): readonly (readonly [Point, Point])[] {
  if (!shaft.pieces) return [[shaft.start, shaft.end]];
  const segments: (readonly [Point, Point])[] = [];
  let start = shaft.start;
  for (const { control, end } of shaft.pieces) {
    if (control) {
      for (const [a, b] of quadraticChords(start, control, end)) segments.push([a, b]);
    } else {
      segments.push([start, end]);
    }
    start = end;
  }
  return segments;
}

export function arrowSegments(arrow: ArrowGeometry): readonly (readonly [Point, Point])[] {
  return [...shaftSegments(arrow), [arrow.left, arrow.end], [arrow.end, arrow.right]];
}

export function shaftPath({ start, end, pieces }: ArrowShaft): string {
  const wire = pieces?.map(({ control, end }) => control
    ? ` Q ${control.x} ${control.y} ${end.x} ${end.y}`
    : ` L ${end.x} ${end.y}`).join('') ?? ` L ${end.x} ${end.y}`;
  return `M ${start.x} ${start.y}${wire}`;
}

export function arrowPath(arrow: ArrowGeometry): string {
  const { end, left, right } = arrow;
  return `${shaftPath(arrow)} M ${left.x} ${left.y} L ${end.x} ${end.y} L ${right.x} ${right.y}`;
}

export function clipArrowToPoint(source: Rect, cursor: Point, startClearance: number): Point | null {
  const shaft = clipArrowShaft(source, { ...cursor, w: 0, h: 0 }, startClearance, 0);
  if (shaft) return shaft.start;
  // Preserve the free preview within an ungrouped source during an invalid drag.
  return startClearance === 0 ? { x: source.x + source.w / 2, y: source.y + source.h / 2 } : null;
}

export function segmentIntersectsRect(start: Point, end: Point, rect: Rect, padding = 0): boolean {
  const { x, y, w, h } = rect;
  if (Math.max(start.x, end.x) < x - padding || Math.min(start.x, end.x) > x + w + padding
    || Math.max(start.y, end.y) < y - padding || Math.min(start.y, end.y) > y + h + padding) return false;

  // With overlapping axis projections, only the segment's normal can separate the shapes.
  const nx = start.y - end.y;
  const ny = end.x - start.x;
  const projection = nx * (x + w / 2 - start.x) + ny * (y + h / 2 - start.y);
  return Math.abs(projection) <= Math.abs(nx) * (w / 2 + padding) + Math.abs(ny) * (h / 2 + padding);
}

export function worldToScreen(point: Point, camera: Camera): Point {
  return { x: camera.x + camera.scale * point.x, y: camera.y + camera.scale * point.y };
}

export function screenToWorld(point: Point, camera: Camera): Point {
  return { x: (point.x - camera.x) / camera.scale, y: (point.y - camera.y) / camera.scale };
}

function clampZoom(zoom: number): number {
  return Math.max(MIN_CAMERA_SCALE, Math.min(4, zoom));
}

export function zoomAt(camera: Camera, screenPoint: Point, zoom: number): Camera {
  const world = screenToWorld(screenPoint, camera);
  const nextZoom = clampZoom(zoom);
  return {
    x: screenPoint.x - world.x * nextZoom,
    y: screenPoint.y - world.y * nextZoom,
    scale: nextZoom,
  };
}

export function fitCamera(rectangles: readonly Rect[], viewport: { w: number; h: number }, maxScale = 4): Camera {
  if (rectangles.length === 0) return { x: 0, y: 0, scale: 1 };

  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const { x, y, w, h } of rectangles) {
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x + w);
    bottom = Math.max(bottom, y + h);
  }
  const margin = 48;
  const zoom = clampZoom(Math.min(
    maxScale,
    (viewport.w - margin * 2) / (right - left),
    (viewport.h - margin * 2) / (bottom - top),
  ));
  return {
    x: viewport.w / 2 - (left + right) / 2 * zoom,
    y: viewport.h / 2 - (top + bottom) / 2 * zoom,
    scale: zoom,
  };
}

export function pointInRect(point: Point, rect: Rect): boolean {
  return point.x >= rect.x && point.x <= rect.x + rect.w
    && point.y >= rect.y && point.y <= rect.y + rect.h;
}

export function distanceToSegment(point: Point, start: Point, end: Point): number {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared === 0) return Math.hypot(point.x - start.x, point.y - start.y);

  const projection = ((point.x - start.x) * dx + (point.y - start.y) * dy) / lengthSquared;
  const t = Math.max(0, Math.min(1, projection));
  return Math.hypot(point.x - (start.x + t * dx), point.y - (start.y + t * dy));
}

export function distanceToArrowHead(point: Point, arrow: ArrowGeometry): number {
  return Math.min(
    distanceToSegment(point, arrow.end, arrow.left),
    distanceToSegment(point, arrow.end, arrow.right),
  );
}
