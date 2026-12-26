import { test, expect, interior } from './desktop';
import { holdCurrentPaneSplit } from './pane-drop-helpers';
import { openChat } from './tool-helpers';
import { nativeKey } from './settings-helpers';

test('pointer and Command-number pane focus clear only inactive selections', async ({ desk }) => {
  const { page } = desk;
  await desk.create('Select across panes', 260, 180);
  const name = 'Focus.whiteboard';
  await desk.save(name);
  const main = page.locator('[data-pane-id="main"]');
  const release = await holdCurrentPaneSplit(desk, name, main, .7, .5);
  await release();
  const other = page.locator('[data-pane-id]:not([data-pane-id="main"])');
  await expect(other).toHaveCount(1);
  await main.locator('[data-box-id]').click();
  await expect(main.locator('[data-selection=true]')).toHaveCount(1);
  await other.locator('[data-box-id]').click();
  await expect(main.locator('[data-selection=true]')).toHaveCount(0);
  await expect(other.locator('[data-selection=true]')).toHaveCount(1);
  await nativeKey(desk, '1');
  await expect(main).toHaveAttribute('data-active', 'true');
  await expect(other.locator('[data-selection=true]')).toHaveCount(0);
  await expect(main.locator('[data-selection=true]')).toHaveCount(0);
});

test('Chat focus clears the board selection and editor blur still saves its text', async ({ desk }) => {
  const { page } = desk;
  await desk.create('Before focus', 260, 180);
  await desk.save('Chat focus.whiteboard');
  const chat = await openChat(desk);
  const main = page.locator('[data-pane-id="main"]');
  const label = main.locator('[data-box-id]');
  await label.dblclick();
  await desk.draft.fill('After focus');
  await chat.getByRole('textbox', { name: 'Message' }).click();
  await expect(desk.draft).toHaveCount(0);
  await expect(label).toHaveText('After focus');
  await expect(main.locator('[data-selection=true]')).toHaveCount(0);
  // Starting a fresh selection in the board must not be cleared by focus itself.
  const at = await interior(label);
  await page.mouse.click(at.x, at.y);
  await expect(label).toHaveAttribute('data-selection', 'true');
});
