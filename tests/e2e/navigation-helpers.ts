import type { Locator } from 'playwright';
import type { Desktop } from './desktop';

export async function sendWheel(desk: Desktop, point: { x: number; y: number }, input: {
  dx?: number; dy: number; precise: boolean; modifiers?: Electron.MouseWheelInputEvent['modifiers'];
}) {
  await desk.app.evaluate(({ BrowserWindow }, { point, input }) => {
    const { dx = 0, dy, precise, modifiers = [] } = input;
    // Match Chromium's native Mac ticks. Electron exposes both profiles as pixel-mode DOM events.
    const ticks = (pixels: number) => precise ? -pixels / 40 : -Math.sign(pixels);
    BrowserWindow.getAllWindows()[0].webContents.sendInputEvent({
      type: 'mouseWheel', x: Math.round(point.x), y: Math.round(point.y),
      deltaX: -dx, deltaY: -dy, wheelTicksX: ticks(dx), wheelTicksY: ticks(dy),
      hasPreciseScrollingDeltas: precise,
      modifiers,
    });
  }, { point, input });
}

export function expectedDetentScale(scale: number, detent: 1 | -1) {
  const gain = Math.log(1.1) / 2;
  const power = scale < 1 ? .3 : .45;
  const travel = (1 - scale ** -power) / (power * gain) + detent;
  const nextPower = travel < 0 ? .3 : .45;
  const base = 1 - nextPower * gain * travel;
  return Math.max(.05, Math.min(4, base <= 0 ? Infinity : base ** (-1 / nextPower)));
}

export async function cameraOf(viewport: Locator) {
  return viewport.locator('.wb-world').evaluate(world => {
    const transform = new DOMMatrix(getComputedStyle(world).transform);
    return { x: transform.e, y: transform.f, scale: transform.a };
  });
}
