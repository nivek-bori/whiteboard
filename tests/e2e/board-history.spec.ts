import { nativeKey } from './settings-helpers';
import { readFile } from 'node:fs/promises';
import { expect, test, type Desktop, disk, interior } from './desktop';
import { cameraOf, expectedDetentScale, sendWheel } from './navigation-helpers';

async function saveNamed(desk: Desktop, name: string) {
  await desk.app.evaluate(({BrowserWindow})=>{
    const win=BrowserWindow.getAllWindows()[0];win.focus();
    for (const type of ['keyDown','keyUp'] as const) win.webContents.sendInputEvent({type,keyCode:'N',modifiers:['meta','alt']});
  });
  const panel = desk.page.getByRole('dialog', { name: 'Name Version' });
  await panel.getByRole('textbox').fill(name);
  await panel.getByRole('textbox').press('Enter');
  await expect(panel).toHaveCount(0);
}
async function viewHistory(desk: Desktop) {
  await nativeKey(desk,'H',true);
  const pane = desk.page.getByRole('dialog', { name: 'Version History' });
  await expect(pane).toBeVisible();
  return pane;
}
test('searches named history, previews without saving, restores as an undoable edit and reopens with redo', async ({ desk }, info) => {
  const { page } = desk;
  await desk.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1100, 750));
  await expect.poll(() => page.evaluate(() => [innerWidth, innerHeight])).toEqual([1100, 750]);
  await desk.create('First', 160, 160);
  await saveNamed(desk, 'One idea');
  const firstPath = await desk.save();
  await desk.create('Second', 470, 300);
  await expect.poll(async () => Object.keys((await disk(firstPath)).boxes).length).toBe(2);
  const before = await readFile(firstPath, 'utf8');
  const pane = await viewHistory(desk);
  await pane.getByRole('combobox', { name: 'Search versions' }).fill('one');
  await expect(pane.getByRole('option', { name: /One idea/ })).toHaveAttribute('aria-selected','true');
  await page.mouse.click(await page.evaluate(()=>innerWidth-50),250);
  await expect(page.locator('.wb-workspace-filename')).toHaveText('session · One idea');
  const preview = page.getByRole('region', { name: 'Version preview' });
  const restore = preview.getByRole('button', { name: 'Restore Version', exact: true });
  const title = preview.locator('button + span.version-restore-title');
  await expect(title).toHaveText('One idea');
  await expect(title).toHaveAttribute('title', 'One idea');
  await expect(title).toHaveCSS('color', 'rgb(155, 155, 166)');
  await expect(title).toHaveCSS('font-size', '13px');
  const buttonBounds = (await restore.boundingBox())!;
  expect((await title.boundingBox())!.x - buttonBounds.x - buttonBounds.width).toBeCloseTo(8, 0);
  await page.screenshot({ path: info.outputPath('version-restore-title.png') });
  const workspace = page.locator('.workspace-root');
  await nativeKey(desk, '.');
  await expect(workspace).toHaveAttribute('data-zen', '');
  await expect(title).toBeVisible();
  await expect(title).toHaveText('One idea');
  await page.screenshot({ path: info.outputPath('version-restore-title-zen.png') });
  await nativeKey(desk, '.');
  await expect(workspace).not.toHaveAttribute('data-zen');
  await expect(preview.locator('[data-version-box]')).toHaveText('First');
  await expect(preview.getByText('Second')).toHaveCount(0);
  const from = await interior(preview.locator('[data-version-box]'));
  const beforePan = await cameraOf(preview);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down({ button: 'middle' });
  try { await page.mouse.move(from.x + 30, from.y + 21); }
  finally { await page.mouse.up({ button: 'middle' }); }
  await expect.poll(async () => (await cameraOf(preview)).x - beforePan.x).toBeCloseTo(30, 0);
  const panned = await cameraOf(preview);
  expect(panned.y - beforePan.y).toBeCloseTo(21, 0);
  expect(panned.scale).toBe(beforePan.scale);
  await sendWheel(desk, from, { dy: -40, precise: false, modifiers: ['shift', 'alt', 'meta'] });
  await expect.poll(async () => (await cameraOf(preview)).scale).toBeCloseTo(expectedDetentScale(panned.scale, 1), 4);
  const zoomed = await cameraOf(preview);
  await sendWheel(desk, from, { dx: -12, dy: 16, precise: true, modifiers: ['shift', 'alt', 'meta'] });
  await expect.poll(async () => (await cameraOf(preview)).y - zoomed.y).toBeCloseTo(-16, 1);
  expect((await cameraOf(preview)).scale).toBe(zoomed.scale);
  await sendWheel(desk, from, { dy: 31, precise: true, modifiers: ['control', 'shift'] });
  await expect.poll(async () => (await cameraOf(preview)).scale).toBeCloseTo(zoomed.scale * Math.exp(-.31 * 1.15), 4);
  expect(await readFile(firstPath, 'utf8')).toEqual(before);
  await restore.click();
  await expect(pane).toHaveCount(0);
  await expect(desk.boxes).toHaveCount(1);
  await page.keyboard.press('Meta+z');
  await expect(desk.boxes).toHaveCount(2);
  await desk.menu('Save');
  await desk.menu('New');
  await expect(desk.boxes).toHaveCount(0);
  await desk.open(firstPath);
  await expect(desk.boxes).toHaveCount(2);
  await page.keyboard.press('Meta+Shift+z');
  await expect(desk.boxes).toHaveCount(1);
  await expect(desk.boxes).toHaveText('First');
});

test('wraps an unbroken version title in a narrow preview', async ({ desk }, info) => {
  const { page } = desk;
  await desk.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(600, 580));
  await expect.poll(() => page.evaluate(() => innerWidth)).toBe(600);
  await desk.create('Original', 160, 160);
  const name = 'LongVersionName'.repeat(10);
  await saveNamed(desk, name);
  const pane = await viewHistory(desk);
  await pane.getByRole('option', { name: new RegExp(name) }).click();
  const preview = page.getByRole('region', { name: 'Version preview' });
  const title = preview.locator('.version-restore-title');
  await expect(title).toHaveText(name);
  await expect(title).toBeVisible();
  const geometry = await title.evaluate(element => {
    const bounds = element.getBoundingClientRect();
    const pane = element.closest('.version-preview')!.getBoundingClientRect();
    const text = document.createRange();
    text.selectNodeContents(element);
    return {
      lines: text.getClientRects().length,
      contained: bounds.left >= pane.left && bounds.right <= pane.right && element.scrollWidth <= element.clientWidth,
    };
  });
  expect(geometry.lines).toBeGreaterThan(1);
  expect(geometry.contained).toBe(true);
  await page.screenshot({ path: info.outputPath('version-restore-title-narrow.png') });
});

test('Air switches between whiteboards and versions and Settings covers it without resetting search', async ({ desk }) => {
  const { page } = desk;
  await desk.create('Interview plan', 170, 180);
  await desk.save('Interview plan.whiteboard');
  await saveNamed(desk, 'Interview baseline');
  await nativeKey(desk, 'K');
  const library = page.getByRole('dialog', { name: 'Whiteboards', exact: true });
  const search = library.getByRole('combobox', { name: 'Search whiteboards' });
  const folder = library.getByRole('button', { name: 'Whiteboards', exact: true });
  const history = page.getByRole('button', { name: 'Version History', exact: true });
  await expect(search).toBeFocused();
  await expect(folder).toHaveAttribute('aria-pressed', 'true');
  await search.fill('Interview');
  await expect(library.getByRole('option', { name: /Interview plan/ })).toHaveCount(1);
  await history.click();
  await expect(history).toHaveAttribute('aria-pressed', 'true');
  const versions = page.getByRole('dialog', { name: 'Version History' });
  const versionSearch = versions.getByRole('combobox', { name: 'Search versions' });
  await expect(versionSearch).toBeFocused();
  await versionSearch.fill('Interview baseline');
  await expect(versions.getByRole('option', { name: /Interview baseline/ })).toHaveCount(1);
  await versions.getByRole('button', { name: 'Whiteboards', exact: true }).click();
  const libraryAgain = page.getByRole('dialog', { name: 'Whiteboards', exact: true });
  await expect(search).toHaveValue('Interview');
  await expect(libraryAgain.getByRole('option', { name: /Interview plan/ })).toHaveCount(1);
  await history.click();
  await expect(versionSearch).toHaveValue('Interview baseline');
  await versions.getByRole('option', { name: /Interview baseline/ }).click();
  const preview = page.getByRole('region', { name: 'Version preview' });
  await expect(preview).toBeVisible();
  const restore = page.getByRole('button', { name: 'Restore Version' });
  await expect(restore).toBeEnabled();
  const viewport = await page.evaluate(() => ({ w: innerWidth, h: innerHeight }));
  const restoreBounds = (await restore.boundingBox())!;
  expect(restoreBounds.x).toBeGreaterThanOrEqual(0);
  expect(restoreBounds.x + restoreBounds.width).toBeLessThanOrEqual(viewport.w);
  await page.getByRole('button', { name: 'Return to current board' }).click();
  await expect(preview).toHaveCount(0);

  await nativeKey(desk, 'K');
  await expect(library).toBeVisible();
  await search.fill('Interview');
  await page.getByRole('button', { name: 'Settings' }).click();
  const settings = page.getByRole('dialog', { name: 'Settings', exact: true });
  await expect(settings).toBeVisible();
  const bounds = (await settings.boundingBox())!;
  expect(bounds.x).toBe(0);
  expect(bounds.y).toBe(0);
  expect(bounds.width).toBeCloseTo(viewport.w, 0);
  expect(bounds.height).toBeCloseTo(viewport.h, 0);
  await settings.getByRole('button', { name: 'Done' }).click();
  await expect(library).toBeVisible();
  await expect(search).toHaveValue('Interview');
});
