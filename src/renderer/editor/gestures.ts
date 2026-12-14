import type { Board, Box } from '../../shared/board';
import type { Camera, Point, Rect } from '../../shared/geometry';
import { BOX_COORDINATE_LIMIT, clamp, MAX_BOX_WIDTH, MIN_BOX_WIDTH, type PositionedBox } from './layout';

export type Tool = 'select' | 'arrow' | 'text';
export type HandleSide = 'left' | 'right';

export type Draft = {
  id: string;
  box: Box;
  isNew: boolean;
};

type ResizeGesture = {
  kind: 'resize'; id: string; original: Box; rect: Rect; side: HandleSide; grouped: boolean; current?: Box;
};

export type Gesture = {
  pointerId: number;
  start: Point;
  camera: Camera;
  dragging: boolean;
} & (
  | ResizeGesture
  | { kind: 'move'; id: string; ids: readonly string[]; baseLayout: PositionedBox[]; chatClick: boolean; current?: Board }
  | { kind: 'select-arrow'; id: string; chatClick: boolean }
  | { kind: 'marquee'; originalSelection: readonly string[]; additive: boolean; rect?: Rect }
  | { kind: 'pan' }
  | { kind: 'text'; current?: Point }
  | { kind: 'arrow'; source: string; cursor?: Point; target?: string }
);

export const DRAG_THRESHOLD = 4;

export function clampCoordinate(value: number): number {
  return clamp(value, -BOX_COORDINATE_LIMIT, BOX_COORDINATE_LIMIT);
}

export function resizeBox(gesture: ResizeGesture, dx: number): Box {
  const { original } = gesture;
  if (gesture.side === 'right' || gesture.grouped) {
    const width = gesture.rect.w + (gesture.side === 'right' ? dx : -dx);
    return { ...original, width: clamp(width, MIN_BOX_WIDTH, MAX_BOX_WIDTH) };
  }

  const right = original.x + gesture.rect.w;
  const maxWidth = Math.min(MAX_BOX_WIDTH, right + BOX_COORDINATE_LIMIT);
  const minWidth = Math.max(MIN_BOX_WIDTH, right - BOX_COORDINATE_LIMIT);
  const width = clamp(gesture.rect.w - dx, minWidth, maxWidth);
  return { ...original, x: clampCoordinate(right - width), width };
}

export function withBoxOverride(board: Board, id: string, box: Box): Board {
  return { ...board, boxes: { ...board.boxes, [id]: box } };
}
