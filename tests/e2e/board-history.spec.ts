import { nativeKey } from './settings-helpers';
import { readFile } from 'node:fs/promises';
import { expect, test, type Desktop, disk } from './desktop';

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
test('searches named history, previews without saving, restores as an undoable edit and reopens with redo', async ({ desk }) => {
  const { page } = desk;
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
  await expect(page.locator('.wb-workspace-filename')).toHaveText('session.whiteboard · One idea');
  const preview = page.getByRole('region', { name: 'Version preview' });
  await expect(preview.locator('[data-version-box]')).toHaveText('First');
  await expect(preview.getByText('Second')).toHaveCount(0);
  expect(await readFile(firstPath, 'utf8')).toEqual(before);
  await page.getByRole('button', { name: 'Restore Version' }).click();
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
