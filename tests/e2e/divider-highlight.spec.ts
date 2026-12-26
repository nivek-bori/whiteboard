import type { Locator } from 'playwright';
import { color, rgb } from './appearance-helper';
import { expect, interior, test, type Desktop } from './desktop';
import { dropHint, holdCurrentPaneSplit } from './pane-drop-helpers';

const name = 'Divider highlight.whiteboard';
const blue = rgb(color.dark.accent);
const idle = rgb('#424246');

async function split(desk: Desktop, pane: Locator, x: number, y: number, side: string) {
  const release = await holdCurrentPaneSplit(desk, name, pane, x, y);
  await expect(dropHint(desk.page)).toHaveAttribute('data-drop-side', side);
  await release();
}

test.beforeEach(async ({ desk }) => {
  await desk.create('Splitter fixture', 300, 220);
  await desk.save(name);
});

test('a full-height divider highlights on hover, keyboard focus and captured drag', async ({ desk }, info) => {
  const { page } = desk;
  const main = page.locator('[data-pane-id=main]');
  await split(desk, main, .64, .5, 'right');
  const divider = page.getByRole('separator', { name: 'Resize left and right panes' });
  await expect(page.locator('.pane-header-divider')).toHaveCount(0);
  const bounds = (await divider.boundingBox())!;
  expect(bounds.y).toBe(0);
  expect(bounds.height).toBe(await page.evaluate(() => innerHeight));
  await expect(divider).toHaveCSS('background-color', idle);
  const point = await interior(divider);
  await page.mouse.move(point.x + 3, point.y);
  await expect(divider).toHaveCSS('background-color', blue);
  await page.mouse.move(90, point.y);
  await expect(divider).toHaveCSS('background-color', idle);
  await divider.focus();
  const offset = Number(await divider.getAttribute('aria-valuenow'));
  await page.keyboard.press('ArrowRight');
  await expect(divider).toHaveAttribute('aria-valuenow', String(offset + 8));
  const start = await interior(divider);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 60, start.y);
  await expect(divider).toHaveCSS('background-color', blue);
  await page.screenshot({ path: info.outputPath('full-height-divider.png') });
  await page.mouse.up();
});

test('nested dividers remain attached to their pane bounds when scrolling', async ({ desk }) => {
  const { page } = desk;
  const main = page.locator('[data-pane-id=main]');
  await split(desk, main, .64, .5, 'right');
  await split(desk, main, .5, .82, 'bottom');
  const lowerPane = page.locator('[data-pane-id][data-active=true]');
  await split(desk, lowerPane, .82, .5, 'right');
  const vertical = page.getByRole('separator', { name: 'Resize left and right panes' });
  await expect(vertical).toHaveCount(2);
  await expect(page.locator('.pane-header-divider')).toHaveCount(0);
  expect((await vertical.first().boundingBox())!.y).toBe(0);
  expect((await vertical.last().boundingBox())!.y).toBeGreaterThan(0);
  await vertical.last().hover();
  await expect(vertical.last()).toHaveCSS('background-color', blue);
  await expect(vertical.first()).toHaveCSS('background-color', idle);
});
