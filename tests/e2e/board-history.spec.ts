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
  const pane = desk.page.getByRole('complementary', { name: 'Version History' });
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
  await pane.getByRole('searchbox').fill('one');
  await pane.getByRole('button', { name: /One idea/ }).click();
  const preview = page.getByRole('region', { name: 'Version preview' });
  await expect(preview.locator('[data-version-box]')).toHaveText('First');
  await expect(preview.getByText('Second')).toHaveCount(0);
  expect(await readFile(firstPath, 'utf8')).toEqual(before);
  await pane.getByRole('button', { name: 'Restore Version' }).click();
  await expect(pane).toHaveCount(0);
  await expect(desk.boxes).toHaveCount(1);
  await page.keyboard.press('Meta+z');
  await expect(desk.boxes).toHaveCount(2);
  await desk.menu('Save');
  await desk.menu('New');
  await desk.open(firstPath);
  await expect(desk.boxes).toHaveCount(2);
  await page.keyboard.press('Meta+Shift+z');
  await expect(desk.boxes).toHaveCount(1);
  await expect(desk.boxes).toHaveText('First');
});
