import type { Locator } from 'playwright';
import { expect, type Desktop } from './desktop';
import { nativeControlKey, nativeKey } from './settings-helpers';

export const chatPane = (desk: Desktop) => desk.page.locator('[data-kind="chat"][data-pane-id]');
export const chatContent = (desk: Desktop) => desk.page.getByRole('complementary', { name: 'Chat' });

export async function commandClick(target: Locator) {
  await target.page().keyboard.down('Meta');
  await target.click();
}

export async function placeCurrentToolOnMainRight(desk: Desktop) {
  const { page } = desk;
  const placement = page.locator('.pane-placement');
  await expect(placement).toBeVisible();
  const main = page.locator('[data-pane-id="main"]');
  const bounds = await main.boundingBox();
  if (!bounds) throw new Error('Main pane is not visible');
  const x = bounds.x + bounds.width * .85;
  const y = bounds.y + bounds.height / 2;
  await page.mouse.move(x, y);
  await expect(page.locator('.pane-drop-half[data-drop-side="right"][data-legal="true"]')).toBeVisible();
  await page.mouse.click(x, y);
  await page.keyboard.up('Meta');
}

export async function openChat(desk: Desktop) {
  const pane = chatPane(desk);
  if (await pane.count()) {
    await pane.getByRole('textbox', { name: 'Message' }).focus();
    return chatContent(desk);
  }
  await nativeControlKey(desk, 'c');
  await placeCurrentToolOnMainRight(desk);
  await expect(pane).toBeVisible();
  return chatContent(desk);
}

export async function closeChat(desk: Desktop) {
  const pane = chatPane(desk);
  const input = pane.getByRole('textbox', { name: 'Message' });
  await input.focus();
  await nativeKey(desk, 'W');
  await expect(pane).toHaveCount(0);
}

export async function placeLocalGraph(desk: Desktop) {
  await nativeKey(desk, 'L');
  await placeCurrentToolOnMainRight(desk);
  await expect(desk.page.getByRole('complementary', { name: 'Local graph' })).toBeVisible();
}
