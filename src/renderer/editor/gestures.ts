import type { Board, Box } from '../../shared/board';
import type { Camera, Point, Rect } from '../../shared/geometry';
import type { SnapGuide, SnapIndex, SnapRange } from '../../shared/snapping';
import { BOX_COORDINATE_LIMIT, clamp, MIN_BOX_WIDTH, type PositionedBox } from './layout';
import { maxBoxWidth } from '../../shared/board-image';

export type Tool = 'select' | 'arrow' | 'text';
export type HandleSide = 'left' | 'right';

export type Draft = {
  id: string;
  box: Box;
  isNew: boolean;
  session?: string;
  original?: Box;
};


type ResizeGesture = {
  kind: 'resize'; id: string; original: Box; rect: Rect; side: HandleSide; current?: Box;
};

export type Gesture = {
  pointerId: number;
  start: Point;
  startTime: number;
  camera: Camera;
  dragging: boolean;
  snapping?: { index: SnapIndex; base: Rect; x: SnapRange; y: SnapRange } | null;
  snapGuides?: readonly SnapGuide[];
  snapRect?: Rect;
} & (
  | ResizeGesture
  | { kind: 'move'; id: string; ids: readonly string[]; baseLayout: PositionedBox[]; shiftSelection?: readonly string[];
      axis?: 'x' | 'y'; baseBoard?: Board; current?: Board }
  | { kind: 'toggle'; id: string; shiftSelection: readonly string[] }
  | { kind: 'marquee'; originalSelection: readonly string[]; additive: boolean; rect?: Rect }
  | { kind: 'pan'; button: 0 | 1 }
  | { kind: 'text'; current?: Point }
  | { kind: 'arrow'; source: string; cursor?: Point; target?: string }
);

export const DRAG_THRESHOLD = 4;
export const CLICK_SLOP = 6;
export const CLICK_DURATION = 250;
export const DOUBLE_CLICK_DURATION = 450;
/** A short press that barely travels is still an object click. */
export function dragThreshold(kind: Gesture['kind'], elapsed: number): number {
  return (kind === 'move' || kind === 'resize' || kind === 'toggle') && elapsed < CLICK_DURATION ? CLICK_SLOP : DRAG_THRESHOLD;
}

export function dragAxis(dx: number, dy: number, shift: boolean): 'x' | 'y' | undefined {
  return shift ? Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y' : undefined;
}

export function clampCoordinate(value: number): number {
  return clamp(value, -BOX_COORDINATE_LIMIT, BOX_COORDINATE_LIMIT);
}

export function resizeBox(gesture: ResizeGesture, dx: number): Box {
  const { original } = gesture;
  if (gesture.side === 'right') {
    const width = gesture.rect.w + dx;
    return { ...original, width: clamp(width, MIN_BOX_WIDTH, maxBoxWidth(original)) };
  }

  const right = original.x + gesture.rect.w;
  const maxWidth = Math.min(maxBoxWidth(original), right + BOX_COORDINATE_LIMIT);
  const minWidth = Math.max(MIN_BOX_WIDTH, right - BOX_COORDINATE_LIMIT);
  const width = clamp(gesture.rect.w - dx, minWidth, maxWidth);
  return { ...original, x: clampCoordinate(right - width), width };
}

export function withBoxOverride(board: Board, id: string, box: Box): Board {
  return { ...board, boxes: { ...board.boxes, [id]: box } };
}
