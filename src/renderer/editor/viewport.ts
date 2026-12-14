import {
  arrowStrokeWidth, clipArrowToPoint, distanceToArrowHead, distanceToSegment, pointInRect, shaftPath, shaftSegments,
  type ArrowGeometry, type Camera, type Point,
} from '../../shared/geometry';
import { createArrowRouter, type ArrowEndpoint } from '../../shared/arrow-routing';
import { treeMembership, type Board } from '../../shared/board';
import type { PositionedBox } from './layout';

export { arrowPath, arrowStrokeWidth } from '../../shared/geometry';

export type VisibleArrow = { id: string; geometry: ArrowGeometry };

const ARROW_HIT_RADIUS = 6;

export function canvasArrowRouter(boxes: readonly ArrowEndpoint[], membership: ReadonlyMap<string, string>, scale: number) {
  return createArrowRouter(boxes, membership, {
    // Reserve the selected colored connector's halo so selection never changes the route.
    strokeRadius: (arrowStrokeWidth(scale) + 3) / 2,
    minimumArm: 3 / scale,
  });
}

export function selectionHaloWidth(scale: number, routed: boolean): number {
  return arrowStrokeWidth(scale) + (routed ? 3 : 3 / scale);
}

export const initialCamera: Camera = { x: 0, y: 0, scale: 1 };

export function getArrowRoutes(
  board: Board, boxes: readonly ArrowEndpoint[], scale = 1, membership = treeMembership(board),
  router = canvasArrowRouter(boxes, membership, scale),
): { arrows: VisibleArrow[]; blocked: string[] } {
  const byId = new Map(boxes.map((box) => [box.id, box]));
  const arrows: VisibleArrow[] = [];
  const blocked: string[] = [];
  for (const [id, { from, to }] of Object.entries(board.arrows)) {
    const source = byId.get(from);
    const target = byId.get(to);
    if (!source || !target) continue;
    const geometry = router.bound(source, target);
    if (geometry) arrows.push({ id, geometry });
    else if (membership.has(from) || membership.has(to)) blocked.push(id);
  }
  return { arrows, blocked };
}

export function getVisibleArrows(board: Board, boxes: readonly ArrowEndpoint[], scale = 1): VisibleArrow[] {
  return getArrowRoutes(board, boxes, scale).arrows;
}

export function hitBox(boxes: readonly PositionedBox[], point: Point, padding = 0): PositionedBox | undefined {
  let nearest: PositionedBox | undefined;
  let distance = Infinity;
  for (let index = boxes.length - 1; index >= 0; index -= 1) {
    const candidate = boxes[index];
    const r = candidate.rect;
    if (pointInRect(point, r)) return candidate;
    if (padding <= 0) continue;
    const d = Math.hypot(Math.max(0,r.x-point.x,point.x-r.x-r.w),Math.max(0,r.y-point.y,point.y-r.y-r.h));
    if (d <= padding && d < distance) { nearest = candidate; distance = d; }
  }
  return nearest;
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
    let distance = Infinity;
    for (const [start, end] of shaftSegments(geometry)) distance = Math.min(distance, distanceToSegment(point, start, end));
    if (distance <= tolerance && (!nearestShaft || distance <= nearestShaft.distance)) {
      nearestShaft = { id, distance };
    }
  }
  return nearestShaft?.id;
}

export function freeArrowPath(
  source: ArrowEndpoint, cursor: Point, grouped: boolean, router: ReturnType<typeof canvasArrowRouter>,
): string | undefined {
  if (grouped) {
    const route = router.free(source, cursor);
    if (route) return shaftPath(route);
  } else {
    const start = clipArrowToPoint(source.rect, cursor, 0);
    if (start) return shaftPath({ start, end: cursor });
  }
}
