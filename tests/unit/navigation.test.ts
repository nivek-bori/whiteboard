import { expect, test } from 'vitest';
import { screenToWorld } from '../../src/shared/geometry';
import { navigateCamera, navZoomScale, wheelNavigation } from '../../src/renderer/editor/navigation';

const viewport = () => ({ clientWidth: 800, clientHeight: 600 });
const input = (deltaY: number, fields: Partial<Parameters<typeof wheelNavigation>[0] & Pick<WheelEvent, 'shiftKey' | 'altKey' | 'metaKey'>> = {}) =>
  ({ deltaMode: 0, deltaX: 0, deltaY, ctrlKey: false, timeStamp: 100, ...fields });

test('pixel-mode mouse detents use raw tick count when available and normalize the pixel fallbacks', () => {
  const surface = viewport();
  for (const [delta, ticks, detents] of [
    [40, -120, 1], [72, -120, 1], [40, 0, 1], [100, 0, 1], [120, 0, 1],
    [28, -60, .5], [160, -240, 2], [80, 0, 2], [240, 0, 2], [600, -600, 3],
  ]) {
    expect(wheelNavigation(input(delta, { wheelDeltaY: ticks }), surface).detents).toBe(-detents);
  }
  expect(wheelNavigation(input(-40, { wheelDeltaY: 120 }), surface).detents).toBe(1);
});

test('precise two-axis and vertical pixel bursts pan through detent-shaped events and momentum', () => {
  const surface = viewport();
  expect(wheelNavigation(input(16, { deltaX: -9, wheelDeltaY: -48 }), surface)).toEqual({ dx: -9, dy: 16 });
  expect(wheelNavigation(input(40, { wheelDeltaY: -120, timeStamp: 116 }), surface)).toEqual({ dx: 0, dy: 40 });
  expect(wheelNavigation(input(120, { wheelDeltaY: -360, momentum: true, timeStamp: 500 }), surface)).toEqual({ dx: 0, dy: 120 });
  expect(wheelNavigation(input(17, { wheelDeltaY: -51 }), viewport())).toEqual({ dx: 0, dy: 17 });
  expect(wheelNavigation(input(100, { wheelDeltaY: -300 }), viewport())).toEqual({ dx: 0, dy: 100 });
  expect(wheelNavigation(input(40, { wheelDeltaY: -120, timeStamp: 630 }), surface).detents).toBe(-1);
  expect(wheelNavigation(input(40, { wheelDeltaY: -120, timeStamp: 116 }), viewport()).detents).toBe(-1);
});

test('three lines or one page normalize to a detent', () => {
  const surface = viewport();
  expect(wheelNavigation(input(-3, { deltaMode: 1, deltaX: 2 }), surface))
    .toEqual({ dx: 32, dy: -48, detents: 1 });
  expect(wheelNavigation(input(1, { deltaMode: 2, deltaX: -1 }), surface))
    .toEqual({ dx: -800, dy: 600, detents: -1 });
  expect(wheelNavigation(input(0, { deltaMode: 1, deltaX: 3 }), surface)).toEqual({ dx: 48, dy: 0 });
});

test('modified wheel still classifies detents, precise bursts and Ctrl pinch', () => {
  const surface = viewport();
  const modifiers = { shiftKey: true, altKey: true, metaKey: true };
  expect(wheelNavigation(input(40, modifiers), surface).detents).toBe(-1);
  expect(wheelNavigation(input(16, { ...modifiers, deltaX: 8, timeStamp: 200 }), surface)).toEqual({ dx: 8, dy: 16 });
  expect(wheelNavigation(input(40, { ...modifiers, timeStamp: 205 }), surface)).toEqual({ dx: 0, dy: 40 });
  expect(wheelNavigation(input(-40, { ...modifiers, ctrlKey: true, timeStamp: 210 }), surface).pinchFactor)
    .toBeCloseTo(Math.exp(.46), 12);
  expect(wheelNavigation(input(40, { ...modifiers, timeStamp: 216 }), surface).detents).toBe(-1);
});

test('subpixel pinch updates are continuous, pointer-anchored and reversible', () => {
  const surface = viewport();
  const anchor = { x: 300, y: 120 };
  const camera = { x: 110, y: 50, scale: .2 };
  const pinch = (deltaY: number) => wheelNavigation(input(deltaY, { ctrlKey: true }), surface);
  const zoomed = navigateCamera(camera, anchor, pinch(-.001));
  expect(zoomed.scale).toBeGreaterThan(camera.scale);
  expect(zoomed.scale).toBeCloseTo(.2 * Math.exp(.0000115), 14);
  const world = screenToWorld(anchor, camera);
  expect(screenToWorld(anchor, zoomed).x).toBeCloseTo(world.x, 12);
  expect(screenToWorld(anchor, zoomed).y).toBeCloseTo(world.y, 12);
  const returned = navigateCamera(zoomed, anchor, pinch(.001));
  expect(returned.scale).toBeCloseTo(camera.scale, 14);
  expect(returned.x).toBeCloseTo(camera.x, 12);
  expect(returned.y).toBeCloseTo(camera.y, 12);
});

test('wheel zoom has stronger relative gain at higher scales and composes across detent partitions', () => {
  const surface = viewport();
  const anchor = { x: 300, y: 120 };
  const wheel = (detents: number) => wheelNavigation(input(-3 * detents, { deltaMode: 1 }), surface);
  for (const [scale, oneNotch] of [[1, 1.049352693147], [.94, 0.985343056592], [.2, .205995152085], [.05, .050982356145]]) {
    const camera = { x: 110, y: 50, scale };
    expect(navZoomScale(scale, wheel(1))).toBeCloseTo(oneNotch, 12);
    const combined = navigateCamera(camera, anchor, wheel(2.5));
    const partitioned = [.5, .75, 1.25].reduce((current, step) => navigateCamera(current, anchor, wheel(step)), camera);
    expect(partitioned.scale).toBeCloseTo(combined.scale, 12);
    expect(partitioned.x).toBeCloseTo(combined.x, 10);
    expect(partitioned.y).toBeCloseTo(combined.y, 10);
    const returned = navigateCamera(combined, anchor, wheel(-2.5));
    expect(returned.scale).toBeCloseTo(scale, 12);
    expect(returned.x).toBeCloseTo(camera.x, 10);
    expect(returned.y).toBeCloseTo(camera.y, 10);
  }
});

test('pan preserves scale and clamped zoom preserves the world point at the pointer', () => {
  const camera = { x: 110, y: 50, scale: 2 };
  const anchor = { x: 300, y: 120 };
  expect(navigateCamera(camera, anchor, { dx: -25, dy: 8 })).toEqual({ x: 135, y: 42, scale: 2 });
  for (const [start, delta, scale] of [[.0505, 3, .05], [3.9, -3, 4]]) {
    const startingCamera = { ...camera, scale: start };
    const navigation = wheelNavigation(input(delta, { deltaMode: 1 }), viewport());
    const result = navigateCamera(startingCamera, anchor, navigation);
    expect(result.scale).toBe(scale);
    const world = screenToWorld(anchor, result);
    expect(world.x).toBeCloseTo(screenToWorld(anchor, startingCamera).x);
    expect(world.y).toBeCloseTo(screenToWorld(anchor, startingCamera).y);
  }
});

test('wheel gain increases modestly above 100% while crossing continuously in both directions', () => {
  const gain = Math.log(1.1) / 2;
  const wheel = (scale: number, detents: number) => navZoomScale(scale, { dx: 0, dy: 0, detents })!;
  const original = (scale: number, detents: number) =>
    scale * Math.exp(-Math.log1p(-.3 * gain * detents * scale ** .3) / .3);
  for (const scale of [2, 3]) {
    expect(wheel(scale, 1)).toBeGreaterThan(original(scale, 1));
    expect(wheel(scale, 1) - original(scale, 1)).toBeLessThan(.05);
  }
  for (const scale of [.95, 1.05]) {
    const crossing = (scale ** -(scale < 1 ? .3 : .45) - 1) / ((scale < 1 ? .3 : .45) * gain);
    expect(wheel(scale, crossing)).toBeCloseTo(1, 14);
    expect(wheel(scale, crossing + 1e-7)).toBeGreaterThan(1);
    expect(wheel(scale, crossing - 1e-7)).toBeLessThan(1);
  }
  for (const detents of [0, NaN, Infinity]) expect(wheel(1.2, detents)).toBe(1.2);
});
