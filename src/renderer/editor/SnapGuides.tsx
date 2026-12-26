import { worldToScreen, type Camera, type Rect } from '../../shared/geometry';
import type { SnapGuide } from '../../shared/snapping';

export function SnapGuides({ guides, rect, camera }: {
  guides?: readonly SnapGuide[]; rect?: Rect; camera: Camera;
}) {
  if (!rect || !guides?.length) return null;
  return <>{guides.map(({ axis, at, source }) => {
    const vertical = axis === 'x';
    const start = worldToScreen({ x: vertical ? at : Math.min(rect.x, source.x),
      y: vertical ? Math.min(rect.y, source.y) : at }, camera);
    const end = worldToScreen({ x: vertical ? at : Math.max(rect.x + rect.w, source.x + source.w),
      y: vertical ? Math.max(rect.y + rect.h, source.y + source.h) : at }, camera);
    return <line key={axis} data-testid="snap-guide" data-snap-axis={axis} className="wb-snap-guide"
      x1={start.x} y1={start.y} x2={end.x} y2={end.y} />;
  })}</>;
}
