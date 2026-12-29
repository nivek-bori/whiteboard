import {
  arrowStrokeWidth, distanceToArrowHead, distanceToSegment, pointInRect, shaftPath, shaftSegments,
  type ArrowGeometry, type Camera, type Point, type Rect,
} from '../../shared/geometry';
import { createArrowRouter, type ArrowEndpoint } from '../../shared/arrow-routing';
import { type Board } from '../../shared/board';
import type { PositionedBox } from './layout';

export { arrowPath, arrowStrokeWidth } from '../../shared/geometry';

export type VisibleArrow = { id: string; geometry: ArrowGeometry };
export type ArrowRouteMemory = Map<string, {
  from: string; to: string; scale: number; source: Rect; target: Rect; geometry: ArrowGeometry; age: number;
}>;

function routeLength(route: ArrowGeometry) {
  return shaftSegments(route).reduce((sum, [a, b]) => sum + Math.hypot(b.x - a.x, b.y - a.y), 0);
}

function translatedRoute(route: ArrowGeometry, x: number, y: number): ArrowGeometry {
  const move = (p: Point) => ({ x: p.x + x, y: p.y + y });
  return { start: move(route.start), end: move(route.end), left: move(route.left), right: move(route.right),
    ...(route.pieces && { pieces: route.pieces.map(piece => ({ end: move(piece.end),
      ...(piece.control && { control: move(piece.control) }),
    })) }),
  };
}

const ARROW_HIT_RADIUS = 6;

export function canvasArrowRouter(boxes: readonly ArrowEndpoint[], scale: number) {
  return createArrowRouter(boxes, {
    // Reserve the selected colored connector's halo so selection never changes the route.
    strokeRadius: (arrowStrokeWidth(scale) + 3) / 2,
    minimumArm: 3 / scale,
  });
}

export function selectionHaloWidth(scale: number): number {
  return arrowStrokeWidth(scale) + 3;
}

export const initialCamera: Camera = { x: 0, y: 0, scale: 1 };

export function getArrowRoutes(
  board: Board, boxes: readonly ArrowEndpoint[], scale = 1,
  router = canvasArrowRouter(boxes, scale),
  memory?: ArrowRouteMemory,
): { arrows: VisibleArrow[]; blocked: string[] } {
  const byId = new Map(boxes.map((box) => [box.id, box]));
  const arrows: VisibleArrow[] = [];
  const blocked: string[] = [];
  for (const [id, { from, to }] of Object.entries(board.arrows)) {
    const source = byId.get(from);
    const target = byId.get(to);
    if (!source || !target) continue;
    const old = memory?.get(id);
    let geometry: ArrowGeometry | null = null;
    let age = 0;
    if (old?.from === from && old.to === to && old.scale === scale) {
      const dx = source.rect.x - old.source.x, dy = source.rect.y - old.source.y;
      const translated = Math.abs(target.rect.x - old.target.x - dx) < 1e-6
        && Math.abs(target.rect.y - old.target.y - dy) < 1e-6
        && source.rect.w === old.source.w && source.rect.h === old.source.h
        && target.rect.w === old.target.w && target.rect.h === old.target.h;
      geometry = router.retain(source, target, translated ? translatedRoute(old.geometry, dx, dy) : old.geometry, !translated);
      age = old.age + 1;
    }
    if (!geometry || age >= 8) {
      const candidate = router.bound(source, target);
      // Avoid route-side chatter for small improvements; reconsider periodically so old detours disappear.
      if (!geometry || (candidate && (router.prefers(candidate, geometry)
        || routeLength(candidate) + 12 < routeLength(geometry) * 0.8))) geometry = candidate;
      age = 0;
    }
    if (geometry) {
      arrows.push({ id, geometry });
      memory?.set(id, { from, to, scale, source: source.rect, target: target.rect, geometry, age });
    } else {
      memory?.delete(id);
      blocked.push(id);
    }
  }
  if (memory) for (const id of memory.keys()) if (!Object.hasOwn(board.arrows, id)) memory.delete(id);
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
  source: ArrowEndpoint, cursor: Point, router: ReturnType<typeof canvasArrowRouter>,
): string | undefined {
  const route = router.free(source, cursor);
  if (route) return shaftPath(route);
}
