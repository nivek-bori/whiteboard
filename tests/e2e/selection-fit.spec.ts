import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fitCamera, screenToWorld, type Camera } from '../../src/shared/geometry';
import { disk, expect, test, type Desktop } from './desktop';
import { cameraOf } from './navigation-helpers';

const initial = { schemaVersion: 1, boxes: {
  near: { x: 100, y: 100, width: 480, text: 'Focus here' },
  far: { x: 2400, y: 1600, text: 'Distant object' },
}, arrows: {} };

async function controlZ(desk: Desktop) {
  await desk.app.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows()[0];
    window.focus();
    window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Z', modifiers: ['control'] });
    window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Z', modifiers: ['control'] });
  });
}

async function selectText(desk: Desktop) {
  const file = path.join(desk.dir, 'Selection fit.whiteboard');
  await writeFile(file, JSON.stringify(initial));
  await desk.open(file);
  await expect(desk.boxes).toHaveCount(2);
  const viewport = desk.page.getByTestId('canvas');
  const selected = desk.box('Focus here');
  await selected.click();
  await expect(selected).toHaveAttribute('data-selection', 'true');
  const size = await viewport.evaluate(el => ({ w: el.clientWidth, h: el.clientHeight }));
  const rect = await selected.evaluate(el => ({
    x: parseFloat(el.style.left), y: parseFloat(el.style.top),
    w: parseFloat(el.style.width), h: parseFloat(el.style.height),
  }));
  const center = { x: size.w / 2, y: size.h / 2 };
  const worldCenter = { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 };
  const scale = fitCamera([rect], size).scale * 0.85;
  return { file, viewport, selected, center, worldCenter, scale };
}

async function pauseClock(desk: Desktop) {
  await desk.page.clock.install({ time: 0 });
  await desk.page.clock.pauseAt(1000);
}

test('Control-Z animates to a padded selection fit and Command-Z still undoes edits', async ({ desk }) => {
  const { page } = desk;
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const { file, viewport, selected, center, worldCenter, scale } = await selectText(desk);
  const progressOf = (start: Camera, frame: Camera) => Math.log(frame.scale / start.scale) / Math.log(scale / start.scale);
  const expectMidpoint = (start: Camera, frame: Camera) => {
    const progress = progressOf(start, frame);
    expect(progress).toBeGreaterThan(0.25);
    expect(progress).toBeLessThan(0.75);
    const from = screenToWorld(center, start);
    const current = screenToWorld(center, frame);
    expect(current.x).toBeCloseTo(from.x + (worldCenter.x - from.x) * progress, 1);
    expect(current.y).toBeCloseTo(from.y + (worldCenter.y - from.y) * progress, 1);
  };
  await pauseClock(desk);
  const before = await cameraOf(viewport);
  await page.keyboard.press('Control+z');
  expect(await cameraOf(viewport)).toEqual(before);
  await page.clock.runFor(32);
  const early = progressOf(before, await cameraOf(viewport));
  expect(early).toBeGreaterThan(0);
  expect(early).toBeLessThan(0.1);
  await page.clock.runFor(68);
  const middle = await cameraOf(viewport);
  expectMidpoint(before, middle);

  await page.keyboard.press('Control+z');
  expect(await cameraOf(viewport)).toEqual(middle);
  await page.clock.runFor(100);
  expectMidpoint(middle, await cameraOf(viewport));
  await page.clock.runFor(76);
  const late = progressOf(middle, await cameraOf(viewport));
  expect(late).toBeGreaterThan(0.9);
  expect(late).toBeLessThan(1);
  await page.clock.runFor(64);
  expect((await cameraOf(viewport)).scale).toBeCloseTo(scale, 4);
  await page.clock.resume();

  const box = (await selected.boundingBox())!;
  const canvas = (await viewport.boundingBox())!;
  expect(box.x + box.width / 2).toBeCloseTo(canvas.x + canvas.width / 2, 0);
  expect(box.y + box.height / 2).toBeCloseTo(canvas.y + canvas.height / 2, 0);
  expect(await disk(file)).toEqual(initial);
  await selected.dblclick();
  await desk.draft.fill('Committed change');
  await desk.draft.press('Escape');
  await expect.poll(async () => (await disk(file)).boxes.near.text).toBe('Committed change');
  await desk.tool('Meta+z');
  await expect.poll(async () => (await disk(file)).boxes.near.text).toBe('Focus here');
});

test('wheel input and an object gesture interrupt an in-flight selection fit', async ({ desk }) => {
  const { page } = desk;
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const { viewport, selected, scale } = await selectText(desk);
  await pauseClock(desk);
  const before = await cameraOf(viewport);
  await page.keyboard.press('Control+z');
  await page.clock.runFor(96);
  const moving = await cameraOf(viewport);
  expect(moving.scale).toBeGreaterThan(before.scale);
  expect(moving.scale).toBeLessThan(scale);

  await viewport.dispatchEvent('wheel', { deltaX: 13, deltaY: 17, bubbles: true, cancelable: true });
  await expect.poll(async () => (await cameraOf(viewport)).x - moving.x).toBeCloseTo(-13, 1);
  const panned = await cameraOf(viewport);
  expect(panned.y - moving.y).toBeCloseTo(-17, 1);
  expect(panned.scale).toBe(moving.scale);
  await page.clock.runFor(250);
  expect(await cameraOf(viewport)).toEqual(panned);

  await page.keyboard.press('Control+z');
  await page.clock.runFor(96);
  const secondFit = await cameraOf(viewport);
  expect(secondFit.scale).toBeGreaterThan(panned.scale);
  expect(secondFit.scale).toBeLessThan(scale);
  const box = (await selected.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.clock.runFor(250);
  await page.mouse.up();
  expect(await cameraOf(viewport)).toEqual(secondFit);
  await expect(selected).toHaveAttribute('data-selection', 'true');
});

test('Control-Z applies the padded camera immediately with reduced motion', async ({ desk }) => {
  const { page } = desk;
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const { viewport, center, worldCenter, scale } = await selectText(desk);
  await pauseClock(desk);
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await cameraOf(viewport)).scale).toBeCloseTo(scale, 4);
  const camera = await cameraOf(viewport);
  const centered = screenToWorld(center, camera);
  expect(centered.x).toBeCloseTo(worldCenter.x, 1);
  expect(centered.y).toBeCloseTo(worldCenter.y, 1);
  await page.clock.runFor(250);
  expect(await cameraOf(viewport)).toEqual(camera);
});

test('Control-Z fits an arrow-only selection and empty selection is a no-op', async ({ desk }) => {
  await desk.page.emulateMedia({ reducedMotion: 'reduce' });
  const file = path.join(desk.dir, 'Arrow fit.whiteboard');
  await writeFile(file, JSON.stringify({ schemaVersion: 1, boxes: {
    a: { x: 100, y: 100, text: 'Start' }, b: { x: 450, y: 250, text: 'End' },
    far: { x: 2200, y: 1500, text: 'Unrelated' },
  }, arrows: { edge: { from: 'a', to: 'b' } } }));
  await desk.open(file);
  await expect(desk.arrows).toHaveCount(1);
  const viewport = desk.page.getByTestId('canvas');
  await viewport.focus();
  const empty = await cameraOf(viewport);
  await controlZ(desk);
  expect(await cameraOf(viewport)).toEqual(empty);
  const point = await desk.arrows.first().evaluate(element => {
    const path = element as SVGPathElement;
    const point = path.getPointAtLength(path.getTotalLength() * .4);
    const screen = new DOMPoint(point.x, point.y).matrixTransform(path.getScreenCTM()!);
    return { x: screen.x, y: screen.y };
  });
  await desk.page.mouse.click(point.x, point.y);
  await expect(desk.arrows.first()).toHaveAttribute('data-selection', 'true');
  await controlZ(desk);
  await expect.poll(async () => (await cameraOf(viewport)).scale).toBeGreaterThan(empty.scale * 2);
  const bounds = (await desk.arrows.first().boundingBox())!;
  const canvas = (await viewport.boundingBox())!;
  expect(bounds.x).toBeGreaterThanOrEqual(canvas.x + 30);
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(canvas.x + canvas.width - 30);
});
