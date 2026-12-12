import {
  clipArrow, clipArrowToPoint, distanceToArrowHead, distanceToSegment, pointInRect, TREE_ARROW_CLEARANCE,
  type ArrowGeometry, type Camera, type Point, type Rect,
} from '../../shared/geometry';
import { treeMembership, type Board } from '../../shared/board';
import type { PositionedBox } from './layout';

export type VisibleArrow = { id: string; geometry: ArrowGeometry };

const ARROW_HIT_RADIUS = 6;
const ARROW_STROKE_WIDTH = 3.5;

// Measured in world units. At overview scales the stroke and chevron keep a
// screen-space floor so both Retina and standard-density displays can resolve them.
export function arrowStrokeWidth(scale: number): number {
  return Math.max(ARROW_STROKE_WIDTH, 1 / scale);
}

export function boundArrow(
  source: PositionedBox, target: PositionedBox, membership: ReadonlyMap<string, string>, scale: number,
): ArrowGeometry | null {
  return clipArrow(source.rect, target.rect, {
    startClearance: membership.has(source.id) ? TREE_ARROW_CLEARANCE : 0,
    endClearance: membership.has(target.id) ? TREE_ARROW_CLEARANCE : 0,
    minimumArm: 3 / scale,
  });
}

export const initialCamera: Camera = { x: 0, y: 0, scale: 1 };

export function getVisibleArrows(board: Board, boxes: readonly PositionedBox[], scale = 1): VisibleArrow[] {
  const byId = new Map(boxes.map((box) => [box.id, box]));
  const membership = treeMembership(board);
  const arrows: VisibleArrow[] = [];
  for (const [id, { from, to }] of Object.entries(board.arrows)) {
    const source = byId.get(from);
    const target = byId.get(to);
    const geometry = source && target && boundArrow(source, target, membership, scale);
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

export function freeArrowPath(source: Rect, cursor: Point, grouped: boolean): string | undefined {
  const start = clipArrowToPoint(source, cursor, grouped ? TREE_ARROW_CLEARANCE : 0);
  if (start) return `M ${start.x} ${start.y} L ${cursor.x} ${cursor.y}`;
}
