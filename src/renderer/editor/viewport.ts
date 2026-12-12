import {
  clipArrow, distanceToArrowHead, distanceToSegment, pointInRect,
  type Camera, type Point, type Rect,
} from '../../shared/geometry';
import type { Board } from '../../shared/board';
import type { PositionedBox } from './layout';

export type VisibleArrow = { id: string; geometry: NonNullable<ReturnType<typeof clipArrow>> };

const ARROW_HIT_RADIUS = 6;
const ARROW_STROKE_WIDTH = 3.5;

// Measured in world units. At overview scales the stroke and chevron keep a
// screen-space floor so both Retina and standard-density displays can resolve them.
export function arrowStrokeWidth(scale: number): number {
  return Math.max(ARROW_STROKE_WIDTH, 1 / scale);
}

export function minimumArrowArm(scale: number): number {
  return 3 / scale;
}

export const initialCamera: Camera = { x: 0, y: 0, scale: 1 };

export function getVisibleArrows(board: Board, boxes: readonly PositionedBox[], scale = 1): VisibleArrow[] {
  const bounds = new Map(boxes.map(({ id, rect }) => [id, rect]));
  const arrows: VisibleArrow[] = [];
  for (const [id, { from, to }] of Object.entries(board.arrows)) {
    const source = bounds.get(from);
    const target = bounds.get(to);
    const geometry = source && target && clipArrow(source, target, minimumArrowArm(scale));
    if (geometry) arrows.push({ id, geometry });
  }
  return arrows;
}

export function hitBox(boxes: readonly PositionedBox[], point: Point): PositionedBox | undefined {
  for (let index = boxes.length - 1; index >= 0; index -= 1) {
    const candidate = boxes[index];
    if (pointInRect(point, candidate.rect)) return candidate;
  }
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
    const distance = distanceToSegment(point, geometry.start, geometry.end);
    if (distance <= tolerance && (!nearestShaft || distance <= nearestShaft.distance)) {
      nearestShaft = { id, distance };
    }
  }
  return nearestShaft?.id;
}

export function arrowPath({ start, end, left, right }: VisibleArrow['geometry']): string {
  return `M ${start.x} ${start.y} L ${end.x} ${end.y} M ${left.x} ${left.y} L ${end.x} ${end.y} L ${right.x} ${right.y}`;
}

export function freeArrowPath(source: Rect, cursor: Point): string {
  const center = { x: source.x + source.w / 2, y: source.y + source.h / 2 };
  const dx = cursor.x - center.x;
  const dy = cursor.y - center.y;
  const edge = Math.min((source.w / 2) / Math.abs(dx), (source.h / 2) / Math.abs(dy));
  const fraction = edge < 1 ? edge : 0;
  return `M ${center.x + fraction * dx} ${center.y + fraction * dy} L ${cursor.x} ${cursor.y}`;
}
