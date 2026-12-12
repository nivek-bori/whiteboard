import { distanceToSegment, type Point, type Rect } from '../../shared/geometry';
import { arrowStrokeWidth, type VisibleArrow } from './viewport';
import type { PositionedBox } from './layout';

export function rectBetween(start: Point, end: Point): Rect {
  return {
    x: Math.min(start.x, end.x), y: Math.min(start.y, end.y),
    w: Math.abs(start.x - end.x), h: Math.abs(start.y - end.y),
  };
}

function overlaps(a: Rect, b: Rect): boolean {
  return a.x <= b.x + b.w && b.x <= a.x + a.w && a.y <= b.y + b.h && b.y <= a.y + a.h;
}

function distanceToRect(point: Point, rect: Rect): number {
  return Math.hypot(
    Math.max(rect.x - point.x, 0, point.x - (rect.x + rect.w)),
    Math.max(rect.y - point.y, 0, point.y - (rect.y + rect.h)),
  );
}

function strokeOverlaps(start: Point, end: Point, rect: Rect, radius: number): boolean {
  const bounds = rectBetween(start, end);
  const padded = {
    x: bounds.x - radius, y: bounds.y - radius, w: bounds.w + 2 * radius, h: bounds.h + 2 * radius,
  };
  if (!overlaps(rect, padded)) return false;

  // With overlapping axis projections, the remaining separating axis is normal to the segment.
  if (overlaps(rect, bounds)) {
    const nx = start.y - end.y;
    const ny = end.x - start.x;
    const centerProjection = nx * (rect.x + rect.w / 2 - start.x) + ny * (rect.y + rect.h / 2 - start.y);
    if (Math.abs(centerProjection) <= (Math.abs(nx) * rect.w + Math.abs(ny) * rect.h) / 2) return true;
  }

  // For disjoint shapes, a nearest pair includes a segment endpoint or a rectangle corner.
  if (distanceToRect(start, rect) <= radius || distanceToRect(end, rect) <= radius) return true;
  const { x, y, w, h } = rect;
  return distanceToSegment({ x, y }, start, end) <= radius
    || distanceToSegment({ x: x + w, y }, start, end) <= radius
    || distanceToSegment({ x, y: y + h }, start, end) <= radius
    || distanceToSegment({ x: x + w, y: y + h }, start, end) <= radius;
}

export function marqueeSelection(
  rect: Rect,
  boxes: readonly Pick<PositionedBox, 'id' | 'rect'>[],
  arrows: readonly VisibleArrow[],
  baseline: readonly string[],
  scale = 1,
): string[] {
  const radius = arrowStrokeWidth(scale) / 2;
  const ids = new Set(baseline);
  for (const box of boxes) {
    if (overlaps(rect, box.rect)) ids.add(box.id);
  }
  for (const { id, geometry: { start, end, left, right } } of arrows) {
    if (strokeOverlaps(start, end, rect, radius) || strokeOverlaps(left, end, rect, radius) || strokeOverlaps(end, right, rect, radius)) {
      ids.add(id);
    }
  }
  return [...ids];
}
