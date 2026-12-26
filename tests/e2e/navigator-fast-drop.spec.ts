import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, interior, test, type Desktop } from './desktop';
import { nativeKey } from './settings-helpers';

async function prepare(desk: Desktop) {
  for (const title of ['Incoming', 'Original']) {
    const file = join(desk.dir, title + '.whiteboard');
    await writeFile(file, JSON.stringify({ schemaVersion: 1, boxes: { label: { x: 50, y: 50, text: title } }, arrows: {} }));
    await desk.open(file);
    await expect(desk.boxes).toHaveText(title);
  }
  await nativeKey(desk, 'K');
  const row = desk.page.getByRole('option').filter({ hasText: 'Incoming.whiteboard' }).first();
  await row.hover({ trial: true });
  return {
    start: await interior(row.locator('.air-navigator-name')),
    end: await interior(desk.page.locator('[data-pane-id="main"]'), .5, .5),
  };
}

for (const moves of [0, 1]) {
  test(`quick navigator drop uses final release coordinates with ${moves} intermediate moves`, async ({ desk }) => {
    const { start, end } = await prepare(desk);
    await desk.app.evaluate(({ BrowserWindow }, { start, end, moves }) => {
      const window = BrowserWindow.getAllWindows()[0];
      window.focus();
      window.webContents.sendInputEvent({ type: 'mouseMove', x: Math.round(start.x), y: Math.round(start.y) });
      window.webContents.sendInputEvent({ type: 'mouseDown', x: Math.round(start.x), y: Math.round(start.y), button: 'left', clickCount: 1 });
      if (moves) window.webContents.sendInputEvent({ type: 'mouseMove', x: Math.round(end.x), y: Math.round(end.y), button: 'left' });
      window.webContents.sendInputEvent({ type: 'mouseUp', x: Math.round(end.x), y: Math.round(end.y), button: 'left', clickCount: 1 });
    }, { start, end, moves });
    await expect(desk.page.locator('.air-navigator')).toHaveCount(0);
    await expect(desk.boxes).toHaveText('Incoming');
    await expect(desk.page.locator('[data-pane-id]')).toHaveCount(1);
  });
}

test('navigator drag survives capture transfer before a quick release', async ({ desk }) => {
  const { start, end } = await prepare(desk);
  await desk.page.locator('.air-navigator').evaluate(navigator => {
    navigator.addEventListener('gotpointercapture', event => {
      navigator.releasePointerCapture((event as PointerEvent).pointerId);
    }, { once: true });
  });
  await desk.page.mouse.move(start.x, start.y);
  await desk.page.mouse.down();
  await desk.page.mouse.move(end.x - 1, end.y);
  await desk.page.mouse.move(end.x, end.y);
  await desk.page.mouse.up();
  await expect(desk.page.locator('.air-navigator')).toHaveCount(0);
  await expect(desk.boxes).toHaveText('Incoming');
});

test('canceling a navigator drag prevents a later release from opening the file', async ({ desk }) => {
  const { start, end } = await prepare(desk);
  await desk.page.mouse.move(start.x, start.y);
  await desk.page.mouse.down();
  await desk.page.mouse.move(end.x, end.y);
  await desk.page.keyboard.press('Escape');
  await desk.page.mouse.up();
  await expect(desk.page.locator('.air-navigator')).toBeVisible();
  await expect(desk.boxes).toHaveText('Original');
});
