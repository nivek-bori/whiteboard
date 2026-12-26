import { clampZoom, zoomAt, type Camera, type Point } from '../../shared/geometry';

type WheelInput = Pick<WheelEvent, 'deltaMode' | 'deltaX' | 'deltaY' | 'ctrlKey' | 'timeStamp'> & {
  momentum?: boolean;
  wheelDeltaY?: number;
};
type ViewportSize = Pick<HTMLElement, 'clientWidth' | 'clientHeight'>;
type WheelNavigation = { dx: number; dy: number; detents?: number; pinchFactor?: number };

const lastPixelPan = new WeakMap<ViewportSize, number>();
const PIXEL_PAN_GAP = 120;
const WHEEL_ZOOM_GAIN = Math.log(1.1) / 2;
const WHEEL_ZOOM_POWER_BELOW = 0.3;
const WHEEL_ZOOM_POWER_ABOVE = 0.45;

// Hidden Electron 45.6.1 sendInputEvent probe, with hasPreciseScrollingDeltas true and false:
// before-mouse-event emitted button events only. input-event exposed neither wheel
// deltas nor precision, and also emitted gestureScrollBegin for a detent.
// https://github.com/electron/electron/blob/v45.6.1/shell/common/gin_converters/blink_converter.cc#L266-L279
// Chromium maps both Mac devices to pixel mode. Legacy wheelDeltaY uses raw ticks
// for detents and tracks DOM pixels × 3 for continuous input.
// https://github.com/chromium/chromium/blob/main/components/input/web_input_event_builders_mac.mm#L597-L623
// Without legacy ticks, vertical multiples of 40/100/120px suggest detents.
// Smooth mice may pan, and an isolated trackpad delta that resembles a detent may zoom.
export function wheelNavigation(event: WheelInput, viewport: ViewportSize): WheelNavigation {
  const { deltaMode, deltaX, deltaY, ctrlKey, timeStamp, momentum, wheelDeltaY = 0 } = event;
  const dx = deltaX * (deltaMode === 1 ? 16 : deltaMode === 2 ? viewport.clientWidth : 1);
  const dy = deltaY * (deltaMode === 1 ? 16 : deltaMode === 2 ? viewport.clientHeight : 1);
  if (ctrlKey) {
    lastPixelPan.delete(viewport);
    return { dx, dy, pinchFactor: Math.exp(-dy * 1.15 / 100) };
  }

  const gap = timeStamp - (lastPixelPan.get(viewport) ?? -Infinity);
  const panning = gap >= 0 && gap < PIXEL_PAN_GAP;
  const pixels = Math.abs(deltaY);
  const ticks = Math.abs(wheelDeltaY);
  const wholeTicks = ticks >= 60 && ticks % 60 === 0;
  const tickSignal = wholeTicks && Math.abs(ticks - pixels * 3) > 1;
  const pixelStep = pixels > 0 && pixels <= 480 && !ticks
    ? [120, 100, 40].find(step => pixels % step === 0)
    : undefined;
  const pixelDetents = tickSignal || (pixels <= 480 && wholeTicks && pixels % 40 === 0)
    ? ticks / 120
    : pixelStep ? pixels / pixelStep : 0;
  if (dy && (deltaMode === 1 || deltaMode === 2 || (!dx && !momentum && !panning && pixelDetents))) {
    lastPixelPan.delete(viewport);
    const detents = deltaMode === 1 ? Math.abs(deltaY) / 3 : deltaMode === 2 ? Math.abs(deltaY) : pixelDetents;
    return { dx, dy, detents: -Math.sign(dy) * Math.min(detents, 3) };
  }
  if (deltaMode === 0 && (dx || dy)) lastPixelPan.set(viewport, timeStamp);
  return { dx, dy };
}

export function navZoomScale(scale: number, { detents, pinchFactor }: WheelNavigation): number | undefined {
  if (pinchFactor !== undefined) return clampZoom(scale * pinchFactor);
  if (detents === undefined) return;
  if (!Number.isFinite(detents) || detents === 0) return clampZoom(scale);
  const startingPower = scale < 1 ? WHEEL_ZOOM_POWER_BELOW : WHEEL_ZOOM_POWER_ABOVE;
  const toBoundary = Math.expm1(-startingPower * Math.log(scale)) / (startingPower * WHEEL_ZOOM_GAIN);
  const crosses = detents > 0 ? scale <= 1 && detents > toBoundary : scale >= 1 && detents < toBoundary;
  const base = crosses ? 1 : scale;
  const power = crosses ? detents > 0 ? WHEEL_ZOOM_POWER_ABOVE : WHEEL_ZOOM_POWER_BELOW : startingPower;
  const travel = crosses ? detents - toBoundary : detents;
  const shift = -power * WHEEL_ZOOM_GAIN * travel * base ** power;
  return shift <= -1 ? clampZoom(Infinity) : clampZoom(base * Math.exp(-Math.log1p(shift) / power));
}

export function navigateCamera(camera: Camera, anchor: Point, navigation: WheelNavigation): Camera {
  const { dx, dy } = navigation;
  const scale = navZoomScale(camera.scale, navigation);
  return scale === undefined
    ? { ...camera, x: camera.x - dx, y: camera.y - dy }
    : zoomAt(camera, anchor, scale);
}

export const MIDDLE_BUTTON = 1;
export const MIDDLE_BUTTON_MASK = 4;

export function capturePointer(surface: HTMLElement | null, pointerId: number) {
  try {
    surface?.setPointerCapture(pointerId);
  } catch {
    // Window listeners can finish a drag if the pointer is no longer capturable.
  }
}

export function preventMiddleDefault(event: Pick<MouseEvent, 'button' | 'preventDefault'>) {
  if (event.button === MIDDLE_BUTTON) event.preventDefault();
}

export function attachMiddlePan(surface: HTMLElement, panBy: (dx: number, dy: number) => void) {
  const win = surface.ownerDocument.defaultView!;
  let pan: { pointerId: number; x: number; y: number } | null = null;

  function end() {
    if (!pan) return;
    const { pointerId } = pan;
    pan = null;
    if (surface.hasPointerCapture(pointerId)) surface.releasePointerCapture(pointerId);
  }
  function down(event: PointerEvent) {
    if (!event.isPrimary || event.button !== MIDDLE_BUTTON) return;
    event.preventDefault();
    end();
    pan = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
    capturePointer(surface, event.pointerId);
  }
  function update(event: PointerEvent) {
    if (!pan || event.pointerId !== pan.pointerId) return;
    const { clientX: x, clientY: y } = event;
    panBy(x - pan.x, y - pan.y);
    pan = { ...pan, x, y };
  }
  function up(event: PointerEvent) {
    if (event.pointerId !== pan?.pointerId || event.button !== MIDDLE_BUTTON) return;
    update(event);
    end();
  }
  function move(event: PointerEvent) {
    if (event.pointerId !== pan?.pointerId) return;
    if (event.buttons & MIDDLE_BUTTON_MASK) update(event);
    else if (event.button === MIDDLE_BUTTON) up(event);
    else end();
  }
  function cancel(event: PointerEvent) {
    if (event.pointerId === pan?.pointerId) end();
  }
  function lostCapture(event: PointerEvent) {
    if (event.target === surface) cancel(event);
  }

  surface.addEventListener('pointerdown', down, true);
  surface.addEventListener('lostpointercapture', lostCapture);
  surface.addEventListener('mousedown', preventMiddleDefault, true);
  surface.addEventListener('auxclick', preventMiddleDefault, true);
  win.addEventListener('pointermove', move);
  win.addEventListener('pointerup', up);
  win.addEventListener('pointercancel', cancel);
  win.addEventListener('blur', end);
  return () => {
    end();
    surface.removeEventListener('pointerdown', down, true);
    surface.removeEventListener('lostpointercapture', lostCapture);
    surface.removeEventListener('mousedown', preventMiddleDefault, true);
    surface.removeEventListener('auxclick', preventMiddleDefault, true);
    win.removeEventListener('pointermove', move);
    win.removeEventListener('pointerup', up);
    win.removeEventListener('pointercancel', cancel);
    win.removeEventListener('blur', end);
  };
}
