import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { nativeAppearance } from './appearance-helper';
import { expect, test, type Desktop } from './desktop';

async function addBoards(desk: Desktop, labels: string[]) {
  await Promise.all(labels.map(label => writeFile(join(desk.dir, label + '.whiteboard'), JSON.stringify({
    schemaVersion: 1, boxes: { item: { x: 14, y: 14, text: label } }, arrows: {},
  }))));
  await desk.open(join(desk.dir, labels[0] + '.whiteboard'));
  await expect(desk.boxes).toHaveText(labels[0]);
  await desk.app.evaluate(({ dialog }, dir) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] });
  }, desk.dir);
  await desk.menu('Add Folder');
}

async function resize(desk: Desktop, width: number, height: number) {
  await desk.app.evaluate(({ BrowserWindow }, { width, height }) => {
    BrowserWindow.getAllWindows()[0].setContentSize(width, height);
  }, { width, height });
  await expect.poll(() => desk.page.evaluate(() => innerWidth)).toBe(width);
}

test('the narrow navigator keeps indices readable and aligns the empty message with its arc', async ({ desk }, info) => {
  const { page } = desk;
  await addBoards(desk, Array.from({ length: 12 }, (_, index) => `Board ${index + 1}`));
  await resize(desk, 580, 282);
  await nativeAppearance(desk.app, 'dark');
  await page.getByRole('button', { name: 'Switch Whiteboard' }).click();
  const menu = page.getByRole('dialog', { name: 'Whiteboards' });
  const rows = menu.getByRole('option');
  await expect(rows.first()).toBeVisible();
  const search = menu.getByRole('combobox');
  await search.press('PageDown');
  await expect(menu).toHaveAttribute('data-air-moving', 'false');
  const track = menu.locator('.air-navigator-track path');
  const points = await track.evaluate((path: SVGPathElement) => {
    const bounds = path.ownerSVGElement!.getBoundingClientRect();
    const length = path.getTotalLength();
    return {
      x1: bounds.x + path.getPointAtLength(0).x,
      x2: bounds.x + path.getPointAtLength(length).x,
      middle: bounds.y + path.getPointAtLength(length / 2).y,
    };
  });
  expect(points.x1).toBeCloseTo(0, 2);
  expect(points.x2).toBeCloseTo(0, 2);
  const visibleIndices = await rows.locator('.air-navigator-number').evaluateAll(indices => indices.map(index => {
    const { left, right } = index.getBoundingClientRect();
    return { left, right, number: index.textContent };
  }));
  for (const index of visibleIndices) {
    expect(index.left).toBeGreaterThan(12);
    expect(index.right).toBeLessThan(580);
    expect(index.number).toMatch(/^\d{2}$/);
  }
  await page.screenshot({ path: info.outputPath('narrow-navigator.png') });
  await search.fill('Board 12');
  await expect(rows).toHaveCount(1);
  const title = (await rows.locator('.air-navigator-name').boundingBox())!;
  await search.fill('no boards have this name');
  const empty = menu.getByText('No matching whiteboards');
  await expect(empty).toBeVisible();
  const message = (await empty.boundingBox())!;
  expect(message.x).toBeCloseTo(title.x, 1);
  expect(message.y + message.height / 2).toBeCloseTo(points.middle, 1);
  await expect(menu.getByRole('button', { name: 'Open', exact: true })).toBeDisabled();
  await page.mouse.click(535, 145);
  await search.press('Enter');
  await expect(empty).toBeVisible();
  await search.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(desk.boxes).toHaveText('Board 1');
});

test('window actions stay in place and a far click confirms the highlighted board', async ({ desk }, info) => {
  const { page } = desk;
  await addBoards(desk, ['Amber', 'Birch', 'Cedar']);
  await resize(desk, 780, 600);
  await nativeAppearance(desk.app, 'light');
  const actions = page.getByRole('group', { name: 'Whiteboard actions' });
  const switcher = actions.getByRole('button', { name: 'Switch Whiteboard' });
  const chat = actions.getByRole('button', { name: 'Open Chat' });
  const settingsButton = actions.getByRole('button', { name: 'Settings' });
  const bounds = () => Promise.all([switcher, chat, settingsButton].map(button => button.boundingBox()));
  const before = await bounds();
  await expect(chat).toBeEnabled();
  await switcher.click();
  const menu = page.getByRole('dialog', { name: 'Whiteboards' });
  const search = menu.getByRole('combobox');
  await expect(search).toBeFocused();
  await expect(switcher).toHaveAttribute('aria-expanded', 'true');
  await expect(chat).toBeDisabled();
  await expect(settingsButton).toBeEnabled();
  expect(await bounds()).toEqual(before);
  await expect(actions).toHaveCSS('box-shadow', 'none');
  await expect(actions).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');

  await settingsButton.click();
  const settings = page.getByRole('dialog', { name: 'Settings' });
  await expect(settings).toBeVisible();
  await settings.getByRole('button', { name: 'Done' }).click();
  await expect(search).toBeVisible();
  await search.press('ArrowDown');
  await expect(menu.getByRole('option', { name: /Birch\.whiteboard/ })).toHaveAttribute('aria-selected', 'true');
  await expect(menu).toHaveAttribute('data-air-moving', 'false');
  await page.screenshot({ path: info.outputPath('moderate-navigator.png') });
  await page.mouse.click(40, 320);
  await expect(menu).toBeVisible();
  await page.mouse.click(560, 320);
  await expect(menu).toHaveCount(0);
  await expect(desk.boxes).toHaveText('Birch');
  await expect(chat).toBeEnabled();
  expect(await bounds()).toEqual(before);
});
