import { type Board } from '../../shared/board';
import { moveNodes } from '../../shared/commands';
import type { Rect } from '../../shared/geometry';
import { buildSnapIndex, snapEdge, snapMove, SNAP_SCREEN_THRESHOLD } from '../../shared/snapping';
import { resizeBox, type Gesture } from './gestures';
import { BOX_COORDINATE_LIMIT, clamp, MIN_BOX_WIDTH, type PositionedBox } from './layout';
import { maxBoxWidth } from '../../shared/board-image';

type Move = Extract<Gesture, { kind: 'move' }>;
type Resize = Extract<Gesture, { kind: 'resize' }>;

export function prepareSnapping(gesture: Move | Resize, board: Board, layout: readonly PositionedBox[],
  viewport: Rect, hidden?: ReadonlySet<string>): NonNullable<Gesture['snapping']> | null {
  const ids = new Set(gesture.kind === 'move' ? gesture.ids : [gesture.id]);
  if ([...ids].some(id => hidden?.has(id))) return null;
  const moving = (gesture.kind === 'move' ? gesture.baseLayout : layout).filter(item => ids.has(item.id));
  if (!moving.length) return null;
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const { id, rect } of moving) {
    left = Math.min(left, rect.x);
    top = Math.min(top, rect.y);
    right = Math.max(right, rect.x + rect.w);
    bottom = Math.max(bottom, rect.y + rect.h);
    const stored = board.boxes[id];
    minX = Math.min(minX, stored.x);
    minY = Math.min(minY, stored.y);
    maxX = Math.max(maxX, stored.x);
    maxY = Math.max(maxY, stored.y);
  }
  const base = { x: left, y: top, w: right - left, h: bottom - top };
  const stationary = layout.filter(item => !ids.has(item.id) && !hidden?.has(item.id)).map(item => item.rect);
  return {
    index: buildSnapIndex(stationary, viewport, base), base,
    x: { min: -BOX_COORDINATE_LIMIT - minX, max: BOX_COORDINATE_LIMIT - maxX },
    y: { min: -BOX_COORDINATE_LIMIT - minY, max: BOX_COORDINATE_LIMIT - maxY },
  };
}

export function alignMove(gesture: Move, board: Board, dx: number, dy: number, bypass: boolean): Move {
  const snapping = gesture.snapping;
  if (gesture.axis === 'x') dy = 0;
  if (gesture.axis === 'y') dx = 0;
  if (!snapping) return { ...gesture, current: moveNodes(board, gesture.ids, dx, dy) };
  const rawX = clamp(dx, snapping.x.min, snapping.x.max);
  const rawY = clamp(dy, snapping.y.min, snapping.y.max);
  const proposed = { ...snapping.base, x: snapping.base.x + rawX, y: snapping.base.y + rawY };
  const aligned = snapMove(bypass ? null : snapping.index, proposed, SNAP_SCREEN_THRESHOLD / gesture.camera.scale, {
    x: gesture.axis === 'y' ? { min: 0, max: 0 } : { min: snapping.x.min - rawX, max: snapping.x.max - rawX },
    y: gesture.axis === 'x' ? { min: 0, max: 0 } : { min: snapping.y.min - rawY, max: snapping.y.max - rawY },
  });
  const appliedX = clamp(rawX + aligned.dx, snapping.x.min, snapping.x.max);
  const appliedY = clamp(rawY + aligned.dy, snapping.y.min, snapping.y.max);
  return {
    ...gesture, snapGuides: gesture.axis ? aligned.guides.filter(guide => guide.axis === gesture.axis) : aligned.guides,
    snapRect: { ...snapping.base, x: snapping.base.x + appliedX, y: snapping.base.y + appliedY },
    current: moveNodes(board, gesture.ids, appliedX, appliedY),
  };
}

export function alignResize(gesture: Resize, dx: number, bypass: boolean): Resize {
  const raw = resizeBox(gesture, dx);
  const snapping = gesture.snapping;
  if (!snapping) return { ...gesture, current: raw };
  if ((gesture.side === 'top' || gesture.side === 'bottom') && gesture.original.image) {
    const top = gesture.side === 'top';
    const startEdge = top ? gesture.original.y : gesture.original.y + gesture.rect.h;
    const edge = top ? raw.y : raw.y + raw.image!.h * raw.width! / raw.image!.w;
    const low = resizeBox(gesture, -Infinity);
    const high = resizeBox(gesture, Infinity);
    const ratio = gesture.original.image.h / gesture.original.image.w;
    const min = top ? low.y : low.y + low.width! * ratio;
    const max = top ? high.y : high.y + high.width! * ratio;
    const aligned = snapEdge(bypass ? null : snapping.index, edge, SNAP_SCREEN_THRESHOLD / gesture.camera.scale, {
      min: min - edge, max: max - edge,
    }, 'y');
    return { ...gesture, current: aligned.dx === 0 ? raw : resizeBox(gesture, edge + aligned.dx - startEdge),
      snapGuides: aligned.guide ? [aligned.guide] : [] };
  }
  const right = gesture.original.x + gesture.rect.w;
  const left = gesture.side === 'left';
  const startEdge = left ? gesture.original.x : right;
  const edge = left ? raw.x : raw.x + raw.width!;
  const min = left ? Math.max(-BOX_COORDINATE_LIMIT, right - maxBoxWidth(gesture.original)) : gesture.original.x + (gesture.minWidth ?? MIN_BOX_WIDTH);
  const max = left ? Math.min(BOX_COORDINATE_LIMIT, right - (gesture.minWidth ?? MIN_BOX_WIDTH)) : gesture.original.x + maxBoxWidth(gesture.original);
  const aligned = snapEdge(bypass ? null : snapping.index, edge, SNAP_SCREEN_THRESHOLD / gesture.camera.scale, {
    min: min - edge, max: max - edge,
  });
  return { ...gesture, current: aligned.dx === 0 ? raw : resizeBox(gesture, edge + aligned.dx - startEdge),
    snapGuides: aligned.guide ? [aligned.guide] : [] };
}
