import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, interior, test, type Desktop } from './desktop';
import { nativeControlKey } from './settings-helpers';
import { commandClick } from './tool-helpers';

const fixture = {
  schemaVersion: 1,
  boxes: {
    owner: { x: 80, y: 100, text: 'Owner', subboard: {
      schemaVersion: 1,
      boxes: { note: { x: 80, y: 100, text: 'Nested note' } },
      arrows: {},
    } },
    other: { x: 390, y: 260, text: 'Other box' },
  },
  arrows: {},
};
const selector = (desk: Desktop) => desk.page.getByRole('dialog', { name: 'Place Subwindow' });
const box = (desk: Desktop, id: string) => desk.page.locator(`[data-box-id="${id}"]`);

async function openBoard(desk: Desktop) {
  const file = join(desk.dir, 'Command.whiteboard');
  await writeFile(file, JSON.stringify(fixture));
  await desk.open(file);
  await expect(desk.boxes).toHaveCount(2);
  return { file, contents: await readFile(file, 'utf8') };
}

test('Command-click at a legal target waits for a new click after Command release', async ({ desk }, info) => {
  const { page } = desk;
  const { file, contents } = await openBoard(desk);
  const main = page.locator('[data-pane-id="main"]');
  const target = await interior(main, .86, .5);
  const start = await interior(box(desk, 'owner'), .5, .5);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down({ button: 'middle' });
  await page.mouse.move(target.x, target.y, { steps: 4 });
  await page.mouse.up({ button: 'middle' });
  await expect.poll(async () => Math.abs((await interior(box(desk, 'owner'), .5, .5)).x - target.x)).toBeLessThan(2);

  await commandClick(box(desk, 'owner'));
  await expect(selector(desk)).toBeFocused();
  await expect(page.locator('[data-pane-id]')).toHaveCount(1);
  await expect(selector(desk).getByRole('status')).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('selector-without-tip.png') });
  await page.keyboard.up('Meta');
  await expect(selector(desk)).toBeFocused();
  await expect(page.locator('[data-pane-id]')).toHaveCount(1);
  expect(await readFile(file, 'utf8')).toBe(contents);

  const destinationX = target.x + 12;
  await page.mouse.move(destinationX, target.y);
  const preview = page.locator('.pane-drop-half[data-legal="true"]');
  await expect(preview).toHaveAttribute('data-drop-side', 'right');
  const destination = await preview.boundingBox();
  await page.screenshot({ path: info.outputPath('selector-aimed.png') });
  await page.mouse.click(destinationX, target.y);
  await expect(selector(desk)).toHaveCount(0);
  const subwindow = page.locator('[data-pane-id][data-kind="subwindow"]');
  await expect(main).toHaveAttribute('data-kind', 'board');
  await expect(subwindow).toHaveAttribute('aria-label', 'Command/"Owner"');
  await expect(subwindow.locator('[data-box-id="note"]')).toHaveText('Nested note');
  await expect.poll(() => subwindow.boundingBox()).toEqual(destination);
  await page.screenshot({ path: info.outputPath('selector-placed.png') });
  expect(await readFile(file, 'utf8')).toBe(contents);
});

test('Command-drag opens the selector without moving objects, and a later plain drag still moves', async ({ desk }) => {
  const { page } = desk;
  const { file, contents } = await openBoard(desk);
  await box(desk, 'other').click();
  await box(desk, 'owner').click({ modifiers: ['Shift'] });
  const owner = (await box(desk, 'owner').boundingBox())!;
  const other = (await box(desk, 'other').boundingBox())!;
  const start = await interior(box(desk, 'owner'));

  await page.keyboard.down('Meta');
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 120, start.y + 40, { steps: 8 });
  await expect(selector(desk)).toBeVisible();
  await expect(selector(desk).getByRole('status')).toHaveCount(0);
  await expect(box(desk, 'owner')).toHaveAttribute('data-selection', 'true');
  await expect(box(desk, 'other')).not.toHaveAttribute('data-selection', 'true');
  expect(await box(desk, 'owner').boundingBox()).toEqual(owner);
  await page.keyboard.up('Meta');
  await expect(selector(desk)).toHaveCount(0);
  await page.mouse.up();
  await expect(page.locator('[data-pane-id]')).toHaveCount(1);
  expect(await box(desk, 'owner').boundingBox()).toEqual(owner);
  expect(await box(desk, 'other').boundingBox()).toEqual(other);
  expect(await readFile(file, 'utf8')).toBe(contents);

  const again = await interior(box(desk, 'owner'));
  await page.mouse.move(again.x, again.y);
  await page.mouse.down();
  await page.mouse.move(again.x + 60, again.y + 30, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => (await box(desk, 'owner').boundingBox())!.x).toBeGreaterThan(owner.x + 30);
  await expect(selector(desk)).toHaveCount(0);
});

test('releasing a Command-drag over a highlighted target places the subwindow', async ({ desk }, info) => {
  const { page } = desk;
  const { file, contents } = await openBoard(desk);
  const main = page.locator('[data-pane-id="main"]');
  const subwindow = page.locator('[data-pane-id][data-kind="subwindow"]');
  const start = await interior(box(desk, 'owner'));
  const refused = await interior(main, .5, .5);
  const target = await interior(main, .86, .5);

  await page.keyboard.down('Meta');
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 40, start.y + 20, { steps: 4 });
  await expect(selector(desk)).toBeVisible();
  await page.mouse.move(refused.x, refused.y, { steps: 4 });
  await expect(page.locator('.pane-drop-half')).toHaveAttribute('data-legal', 'false');
  await page.mouse.up();
  await expect(selector(desk)).toBeVisible();
  await expect(subwindow).toHaveCount(0);
  await page.keyboard.up('Meta');
  await expect(selector(desk)).toHaveCount(0);

  const again = await interior(box(desk, 'owner'));
  await page.keyboard.down('Meta');
  await page.mouse.move(again.x, again.y);
  await page.mouse.down();
  await page.mouse.move(again.x + 40, again.y + 20, { steps: 4 });
  await expect(selector(desk)).toBeVisible();
  await page.mouse.move(target.x, target.y, { steps: 4 });
  await expect(page.locator('.pane-drop-half')).toHaveAttribute('data-drop-side', 'right');
  await expect(page.locator('.pane-drop-half')).toHaveAttribute('data-legal', 'true');
  await page.screenshot({ path: info.outputPath('drag-aimed.png') });
  await page.mouse.up();
  await expect(selector(desk)).toHaveCount(0);
  await expect(subwindow).toHaveCount(1);
  await page.keyboard.up('Meta');
  await expect(subwindow).toHaveCount(1);
  await expect(subwindow.locator('.pane-caption')).toContainText('Owner');
  await page.screenshot({ path: info.outputPath('drag-placed.png') });
  expect(await readFile(file, 'utf8')).toBe(contents);
});

test('Command released before the drag starts leaves an ordinary move', async ({ desk }) => {
  const { page } = desk;
  await openBoard(desk);
  const owner = (await box(desk, 'owner').boundingBox())!;
  const start = await interior(box(desk, 'owner'));
  await page.keyboard.down('Meta');
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.keyboard.up('Meta');
  await page.mouse.move(start.x + 90, start.y + 30, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => (await box(desk, 'owner').boundingBox())!.x).toBeGreaterThan(owner.x + 45);
  await expect(selector(desk)).toHaveCount(0);
});

test('ordinary selection works and Escape cancels after Command release without changing the board or panes', async ({ desk }) => {
  const { page } = desk;
  const { file, contents } = await openBoard(desk);
  await box(desk, 'other').click();
  await expect(box(desk, 'other')).toHaveAttribute('data-selection', 'true');
  await box(desk, 'owner').click({ modifiers: ['Shift'] });
  await expect(box(desk, 'owner')).toHaveAttribute('data-selection', 'true');
  await expect(box(desk, 'other')).toHaveAttribute('data-selection', 'true');
  await expect(selector(desk)).toHaveCount(0);

  await commandClick(box(desk, 'owner'));
  await expect(selector(desk)).toBeFocused();
  await page.keyboard.up('Meta');
  const target = await interior(page.locator('[data-pane-id="main"]'), .86, .5);
  await page.mouse.move(target.x, target.y);
  await expect(page.locator('.pane-drop-half')).toHaveAttribute('data-legal', 'true');
  await page.keyboard.press('Escape');
  await expect(selector(desk)).toHaveCount(0);
  await expect(page.locator('[data-pane-id]')).toHaveCount(1);
  await expect(page.locator('[data-pane-id="main"]')).toHaveAttribute('data-kind', 'board');
  await expect(box(desk, 'owner')).toHaveAttribute('data-selection', 'true');
  await expect(page.getByTestId('canvas')).toBeFocused();
  expect(await readFile(file, 'utf8')).toBe(contents);
});

test('focus loss cancels the Command selector, and other selectors ignore Command release', async ({ desk }) => {
  const { page } = desk;
  await openBoard(desk);
  await commandClick(box(desk, 'owner'));
  await expect(selector(desk)).toBeFocused();
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await expect(selector(desk)).toHaveCount(0);
  await page.keyboard.up('Meta');

  await nativeControlKey(desk, 'c');
  const chat = page.getByRole('dialog', { name: 'Place Chat' });
  await expect(chat).toBeFocused();
  await expect(chat.getByRole('status')).toHaveCount(0);
  await page.keyboard.down('Meta');
  await page.keyboard.up('Meta');
  await expect(chat).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(chat).toHaveCount(0);
});
