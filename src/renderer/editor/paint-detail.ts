import { distanceToSegment, type ArrowGeometry, type Camera, type Point, type Rect, type ShaftPiece } from '../../shared/geometry';

export type PaintDetail = 'full' | 'reduced' | 'minimal';

export function nextPaintDetail(scale: number, previous?: PaintDetail): PaintDetail {
  if (previous === 'full' && scale >= .48) return 'full';
  if (previous === 'minimal' && scale < .21) return 'minimal';
  if (previous === 'reduced' && scale >= .19 && scale < .52) return 'reduced';
  if (previous === 'full' && scale >= .19) return 'reduced';
  if (previous === 'minimal' && scale < .52) return 'reduced';
  return scale >= .5 ? 'full' : scale >= .2 ? 'reduced' : 'minimal';
}

export function paintViewport(camera: Camera, width: number, height: number, padding = 24): Rect | undefined {
  if (!width || !height) return;
  return {
    x: (-camera.x - padding) / camera.scale,
    y: (-camera.y - padding) / camera.scale,
    w: (width + 2 * padding) / camera.scale,
    h: (height + 2 * padding) / camera.scale,
  };
}

export function paintsInViewport(bounds: Rect, viewport?: Rect): boolean {
  return !viewport || bounds.x <= viewport.x + viewport.w && viewport.x <= bounds.x + bounds.w
    && bounds.y <= viewport.y + viewport.h && viewport.y <= bounds.y + bounds.h;
}

export function paintArrowDetail(full: string, overview: string | undefined, emphasized: boolean): string {
  return emphasized ? full : overview ?? full;
}

export function paintTolerance(detail: Exclude<PaintDetail, 'full'>, scale: number): number {
  return (detail === 'reduced' ? .2 : .4) / scale;
}

export function subpixelShaft(geometry: ArrowGeometry, tolerance: number): ArrowGeometry | undefined {
  if (!geometry.pieces?.length) return;
  let start = geometry.start;
  let changed = false;
  const pieces = geometry.pieces.map((piece): ShaftPiece => {
    const { control, end } = piece;
    const dx = end.x - start.x, dy = end.y - start.y;
    const span = dx * dx + dy * dy;
    const projection = control ? (control.x - start.x) * dx + (control.y - start.y) * dy : -1;
    const small = control && span > 0 && projection >= 0 && projection <= span
      && distanceToSegment(control, start, end) <= tolerance;
    start = end;
    if (!small) return piece;
    changed = true;
    return { end };
  });
  if (changed) return { ...geometry, pieces };
}

export function samePaintHead(original: ArrowGeometry, candidate: ArrowGeometry, tolerance: number): boolean {
  const near = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y) <= tolerance;
  return near(original.left, candidate.left) && near(original.right, candidate.right);
}
