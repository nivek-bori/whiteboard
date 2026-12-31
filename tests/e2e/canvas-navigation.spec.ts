import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Locator } from 'playwright';
import type { Board } from '../../src/shared/board';
import { disk, expect, interior, test, type Desktop } from './desktop';
import { cameraOf, expectedDetentScale, sendWheel } from './navigation-helpers';
import { commandClick } from './tool-helpers';

const fixture: Board = {
  schemaVersion: 1,
  boxes: { a: { x: 180, y: 140, text: 'Stay selected' }, b: { x: 370, y: 280, text: 'Pan from here' } },
  arrows: {},
};

async function openBoard(desk: Desktop) {
  const file = join(desk.dir, 'Navigation.whiteboard');
  await writeFile(file, JSON.stringify(fixture));
  await desk.open(file);
  await expect(desk.boxes).toHaveCount(2);
  return file;
}

async function splitSubwindow(desk: Desktop, owner: Locator) {
  const main = desk.page.locator('[data-pane-id="main"]').getByTestId('canvas');
  await commandClick(owner);
  await expect(desk.page.getByRole('dialog', { name: 'Place Subwindow' })).toBeVisible();
  const drop = await interior(main, .86, .5);
  await desk.page.mouse.move(drop.x, drop.y);
  await expect(desk.page.locator('.pane-drop-half')).toHaveAttribute('data-drop-side', 'right');
  await desk.page.mouse.click(drop.x, drop.y);
  await desk.page.keyboard.up('Meta');
  await expect(desk.page.locator('[data-kind="subwindow"]')).toBeVisible();
  return main;
}

test('modified detent zoom and Ctrl-wheel anchor at the pointer and modified precise wheel pans', async ({ desk }) => {
  const file = await openBoard(desk);
  const viewport = desk.page.getByTestId('canvas');
  const { x, y } = await interior(viewport, .34, .43);
  const point = { x: Math.round(x), y: Math.round(y) };
  const bounds = (await viewport.boundingBox())!;
  const local = { x: point.x - bounds.x, y: point.y - bounds.y };
  const before = await cameraOf(viewport);
  await sendWheel(desk, point, { dy: -40, precise: false, modifiers: ['shift', 'alt', 'meta'] });
  await expect.poll(async () => (await cameraOf(viewport)).scale).toBeCloseTo(expectedDetentScale(before.scale, 1), 4);
  const zoomed = await cameraOf(viewport);
  expect((local.x - zoomed.x) / zoomed.scale).toBeCloseTo((local.x - before.x) / before.scale, 1);
  expect((local.y - zoomed.y) / zoomed.scale).toBeCloseTo((local.y - before.y) / before.scale, 1);

  await sendWheel(desk, point, { dx: -12, dy: 16, precise: true, modifiers: ['shift', 'alt', 'meta'] });
  await expect.poll(async () => (await cameraOf(viewport)).y - zoomed.y).toBeCloseTo(-16, 1);
  const panned = await cameraOf(viewport);
  expect(panned.x - zoomed.x).toBeCloseTo(12, 1);
  expect(panned.scale).toBe(zoomed.scale);

  await sendWheel(desk, point, { dy: 31, precise: true, modifiers: ['control', 'shift', 'alt', 'meta'] });
  await expect.poll(async () => (await cameraOf(viewport)).scale).toBeCloseTo(panned.scale * Math.exp(-.31 * 1.15), 4);
  const pinched = await cameraOf(viewport);
  expect((local.x - pinched.x) / pinched.scale).toBeCloseTo((local.x - panned.x) / panned.scale, 1);
  expect((local.y - pinched.y) / pinched.scale).toBeCloseTo((local.y - panned.y) / panned.scale, 1);
  expect(await disk(file)).toEqual(fixture);
});

test('Chromium mouse-source pinch applies fractional deltas, preserves the anchor and reverses', async ({ desk }) => {
  const file = await openBoard(desk);
  const viewport = desk.page.getByTestId('canvas');
  const { x, y } = await interior(viewport, .38, .44);
  const anchor = { x: Math.round(x), y: Math.round(y) };
  const bounds = (await viewport.boundingBox())!;
  const local = { x: anchor.x - bounds.x, y: anchor.y - bounds.y };
  const before = await cameraOf(viewport);
  const pageScale = () => desk.page.evaluate(() => visualViewport?.scale);
  const beforePageScale = await pageScale();
  const cdp = await desk.page.context().newCDPSession(desk.page);
  const nativeDeltas = await viewport.evaluateHandle(el => {
    const deltas: number[] = [];
    el.addEventListener('wheel', event => {
      if (event instanceof WheelEvent && event.isTrusted && event.ctrlKey) deltas.push(event.deltaY);
    });
    return deltas;
  });
  try {
    for (const [scaleFactor, relativeScale] of [[1.001, 1.001], [1 / 1.001, 1], [1.2, 1.2], [1 / 1.2, 1]]) {
      try {
        await cdp.send('Input.synthesizePinchGesture', { ...anchor, scaleFactor, gestureSourceType: 'mouse' });
      } catch (error) {
        // Chromium's GESTURE_SOURCE_TYPE_NOT_IMPLEMENTED result is 3.
        test.skip(/wasn't found|Method not found|Synthetic pinch failed, result was 3\b/.test(String(error)),
          'Chromium does not support mouse-source pinch synthesis in this environment');
        throw error;
      }
      await expect.poll(async () => (await cameraOf(viewport)).scale).toBeCloseTo(before.scale * relativeScale ** 1.15, 5);
      if (scaleFactor === 1.001) {
        const deltas = await nativeDeltas.jsonValue();
        expect(deltas.some(dy => dy < 0 && dy > -1)).toBe(true);
        expect(deltas.reduce((sum, dy) => sum + dy, 0)).toBeCloseTo(-100 * Math.log(scaleFactor), 3);
      }
      const camera = await cameraOf(viewport);
      expect((local.x - camera.x) / camera.scale).toBeCloseTo((local.x - before.x) / before.scale, 1);
      expect((local.y - camera.y) / camera.scale).toBeCloseTo((local.y - before.y) / before.scale, 1);
      expect(await pageScale()).toBe(beforePageScale);
    }
  } finally {
    await nativeDeltas.dispose();
    await cdp.detach();
  }
  expect(await disk(file)).toEqual(fixture);
});

test('middle-button pan keeps selection, survives leaving the canvas, and releases without an object edit', async ({ desk }) => {
  const file = await openBoard(desk);
  const { page } = desk;
  const selected = desk.box('Stay selected');
  const source = desk.box('Pan from here');
  const viewport = await splitSubwindow(desk, selected);
  await selected.click();
  const before = await cameraOf(viewport);
  const start = await interior(source);
  const end = { x: start.x + 47, y: (await viewport.boundingBox())!.y - 2 };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down({ button: 'middle' });
  try {
    await expect(viewport).toHaveCSS('cursor', 'grabbing');
    await page.mouse.move(end.x, end.y, { steps: 4 });
    await expect.poll(async () => (await cameraOf(viewport)).x - before.x).toBeCloseTo(47, 0);
  } finally {
    await page.mouse.up({ button: 'middle' });
  }
  await expect(viewport).not.toHaveCSS('cursor', 'grabbing');
  await page.mouse.move(end.x + 20, end.y + 5);
  const after = await cameraOf(viewport);
  expect(after.x - before.x).toBeCloseTo(47, 0);
  expect(after.y - before.y).toBeCloseTo(end.y - start.y, 0);
  expect(after.scale).toBe(before.scale);
  await expect(selected).toHaveAttribute('data-selection', 'true');
  await expect(source).not.toHaveAttribute('data-selection', 'true');
  await expect(desk.draft).toHaveCount(0);
  expect(await disk(file)).toEqual(fixture);
});

test('middle-button pan preserves text focus and ends on cancellation, lost capture or blur', async ({ desk }) => {
  await openBoard(desk);
  const viewport = desk.page.getByTestId('canvas');
  await desk.box('Stay selected').dblclick();
  await expect(desk.draft).toBeFocused();
  for (const end of ['pointercancel', 'lostpointercapture', 'blur']) {
    const start = await interior(desk.draft);
    const before = await cameraOf(viewport);
    const after = await viewport.evaluate((element, { end, start }) => {
      const pointer = { bubbles: true, isPrimary: true, pointerId: 42, pointerType: 'mouse' };
      const at = document.elementFromPoint(start.x, start.y)!;
      at.dispatchEvent(new PointerEvent('pointerdown', { ...pointer, button: 1, buttons: 4, clientX: start.x, clientY: start.y, cancelable: true }));
      window.dispatchEvent(new PointerEvent('pointerup', { ...pointer, button: 0, buttons: 4 }));
      const move = (dx: number) => window.dispatchEvent(new PointerEvent('pointermove', {
        ...pointer, button: -1, buttons: 4, clientX: start.x + dx, clientY: start.y,
      }));
      move(10);
      if (end === 'blur') window.dispatchEvent(new Event('blur'));
      else element.dispatchEvent(new PointerEvent(end, { ...pointer, button: -1, buttons: 4 }));
      move(60);
      return document.activeElement?.hasAttribute('data-canvas-editor');
    }, { end, start });
    expect(after).toBe(true);
    await expect(viewport).not.toHaveCSS('cursor', 'grabbing');
    await expect.poll(async () => (await cameraOf(viewport)).x - before.x).toBeCloseTo(10, 0);
    await expect(desk.draft).toBeFocused();
  }
});

test('wheel and middle pan target the subwindow camera independently of its source', async ({ desk }) => {
  const file = join(desk.dir, 'Nested navigation.whiteboard');
  const nested = {
    schemaVersion: 1,
    boxes: { owner: { x: 180, y: 180, text: 'Owner', subboard: fixture } },
    arrows: {},
  };
  await writeFile(file, JSON.stringify(nested));
  await desk.open(file);
  const main = await splitSubwindow(desk, desk.box('Owner'));
  const child = desk.page.locator('[data-kind="subwindow"]').getByTestId('canvas');
  await expect(child.locator('[data-box-id="b"]')).toBeVisible();
  await child.locator('[data-box-id="b"]').hover();
  const mainCamera = await cameraOf(main);
  const childCamera = await cameraOf(child);
  const start = await interior(child);

  const { mouse } = desk.page;
  await mouse.move(start.x, start.y);
  await mouse.down({ button: 'middle' });
  try { await mouse.move(start.x + 22, start.y + 17); }
  finally { await mouse.up({ button: 'middle' }); }
  await expect.poll(async () => (await cameraOf(child)).x - childCamera.x).toBeCloseTo(22, 0);
  await sendWheel(desk, start, { dy: -40, precise: false, modifiers: ['shift'] });
  await expect.poll(async () => (await cameraOf(child)).scale).toBeCloseTo(expectedDetentScale(childCamera.scale, 1), 4);
  const zoomed = await cameraOf(child);
  await sendWheel(desk, start, { dx: -12, dy: 16, precise: true, modifiers: ['shift', 'alt', 'meta'] });
  await expect.poll(async () => (await cameraOf(child)).y - zoomed.y).toBeCloseTo(-16, 1);
  expect((await cameraOf(child)).scale).toBe(zoomed.scale);
  await sendWheel(desk, start, { dy: 31, precise: true, modifiers: ['control', 'shift'] });
  await expect.poll(async () => (await cameraOf(child)).scale).toBeCloseTo(zoomed.scale * Math.exp(-.31 * 1.15), 4);
  expect(await cameraOf(main)).toEqual(mainCamera);
  expect(await disk(file)).toEqual(nested);
});
