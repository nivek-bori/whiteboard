export interface Point {
  x: number;
  y: number;
}

export interface Rect extends Point {
  w: number;
  h: number;
}

export interface ArrowGeometry {
  start: Point;
  end: Point;
  left: Point;
  right: Point;
}

export interface Camera extends Point {
  scale: number;
}

export function clipArrow(a: Rect, b: Rect, minimumArm = 0): ArrowGeometry | null {
  const ax = a.x + a.w / 2;
  const ay = a.y + a.h / 2;
  const bx = b.x + b.w / 2;
  const by = b.y + b.h / 2;
  const dx = bx - ax;
  const dy = by - ay;
  if (dx === 0 && dy === 0) return null;

  const absX = Math.abs(dx);
  const absY = Math.abs(dy);
  const tA = Math.min(dx === 0 ? Infinity : (a.w / 2) / absX, dy === 0 ? Infinity : (a.h / 2) / absY);
  const tB = Math.min(dx === 0 ? Infinity : (b.w / 2) / absX, dy === 0 ? Infinity : (b.h / 2) / absY);
  if (tA + tB >= 1) return null;

  const start = { x: ax + tA * dx, y: ay + tA * dy };
  const end = { x: bx - tB * dx, y: by - tB * dy };
  const length = Math.hypot(end.x - start.x, end.y - start.y);
  if (length === 0) return null;
  const arm = Math.min(length, Math.max(3.5, Math.min(10.5, length / 5), Math.min(minimumArm, length / 2)));
  const centerDistance = Math.hypot(dx, dy);
  const backX = -dx * arm / centerDistance;
  const backY = -dy * arm / centerDistance;
  const cos = Math.sqrt(3) / 2;
  return {
    start,
    end,
    left: { x: end.x + cos * backX - backY / 2, y: end.y + backX / 2 + cos * backY },
    right: { x: end.x + cos * backX + backY / 2, y: end.y - backX / 2 + cos * backY },
  };
}

export function worldToScreen(point: Point, camera: Camera): Point {
  return { x: camera.x + camera.scale * point.x, y: camera.y + camera.scale * point.y };
}

export function screenToWorld(point: Point, camera: Camera): Point {
  return { x: (point.x - camera.x) / camera.scale, y: (point.y - camera.y) / camera.scale };
}

function clampZoom(zoom: number): number {
  return Math.max(0.1, Math.min(4, zoom));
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

export function fitCamera(rectangles: readonly Rect[], viewport: { w: number; h: number }): Camera {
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
