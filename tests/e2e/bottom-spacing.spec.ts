import type { Locator, Page } from 'playwright';
import { expect, test } from './desktop';
import { nativeControlKey, configureFixtureCodex } from './settings-helpers';
import { chatContent, openChat } from './tool-helpers';

async function checkBottomSpacing(page: Page, chat: Locator, width: number, height: number) {
  const trayGap = Math.min(18, Math.max(6, height * .0125));
  const zoomInset = Math.min(18, Math.max(6, Math.min(width, height) * .0125));
  const composerGap = Math.min(28, Math.max(10, height * .02));
  const canvas = page.locator('.wb-canvas-shell');
  const tray = canvas.getByRole('group', { name: 'Canvas tools' });
  const zoom = canvas.getByRole('button', { name: /^Zoom \d+%$/ });
  await expect.poll(() => page.evaluate(() => [innerWidth, innerHeight])).toEqual([width, height]);
  await expect.poll(() => tray.evaluate(element => {
    const pane = element.closest('.pane-body')!.getBoundingClientRect();
    return pane.bottom - element.getBoundingClientRect().bottom;
  })).toBeCloseTo(trayGap, 1);
  await expect.poll(() => zoom.evaluate(element => {
    const pane = element.closest('.pane-body')!.getBoundingClientRect();
    return pane.bottom - element.getBoundingClientRect().bottom;
  })).toBeCloseTo(zoomInset, 1);
  await expect.poll(() => zoom.evaluate(element => {
    const pane = element.closest('.pane-body')!.getBoundingClientRect();
    return element.getBoundingClientRect().left - pane.left;
  })).toBeCloseTo(zoomInset, 1);
  await expect.poll(() => chat.evaluate(element => {
    return element.getBoundingClientRect().bottom - element.querySelector('form')!.getBoundingClientRect().bottom;
  })).toBeCloseTo(composerGap, 1);

  const shellBounds = (await canvas.boundingBox())!;
  const trayBounds = (await tray.boundingBox())!;
  expect(trayBounds.y).toBeGreaterThanOrEqual(shellBounds.y);
}

test('side-by-side panes use the shorter window dimension for both clamped zoom insets', async ({ desk }) => {
  const { page } = desk;
  await page.setViewportSize({ width: 580, height: 440 });
  const chat = await openChat(desk);
  const canvas = page.locator('.wb-canvas-shell');
  await expect(canvas.getByRole('button', { name: 'Select' })).toHaveCSS('height', '30px');

  for (const viewport of [
    { width: 580, height: 440 }, { width: 580, height: 760 },
    { width: 580, height: 1600 }, { width: 1600, height: 1600 },
  ]) {
    await page.setViewportSize(viewport);
    await checkBottomSpacing(page, chat, viewport.width, viewport.height);
  }
});

async function checkTranscriptClearance(chat: Locator, titleSelector: string) {
  const transcript = chat.locator('.codex-sidebar-transcript');
  await expect.poll(() => transcript.evaluate((element, selector) => {
    const title = document.querySelector(selector)!;
    const fadeBottom = title.getBoundingClientRect().bottom + parseFloat(getComputedStyle(title, '::after').height);
    const { top, left, width } = element.getBoundingClientRect();
    const first = element.querySelector('.codex-sidebar-exchange')!;
    element.scrollTop = 0;
    const firstMessageGap = first.getBoundingClientRect().top - fadeBottom;
    element.scrollTop = element.scrollHeight;
    const exchangeAt = (y: number) => Boolean(document.elementFromPoint(left + width / 2, y)?.closest('.codex-sidebar-exchange'));
    return {
      firstMessageGap,
      clippedAbove: first.getBoundingClientRect().top < top - 1 && !exchangeAt(top - 1),
      visibleBelow: exchangeAt(top + 1),
    };
  }, titleSelector)).toEqual({ firstMessageGap: 4, clippedAbove: true, visibleBelow: true });
}

test('stacked panes keep equal zoom insets and clip the transcript below both title bars', async ({ desk }) => {
  const { page } = desk;
  await configureFixtureCodex(desk);
  await page.setViewportSize({ width: 760, height: 760 });
  await nativeControlKey(desk, 'c');
  const placement = page.getByRole('dialog', { name: 'Place Chat' });
  await expect(placement).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('.pane-drop-half[data-drop-side="bottom"]')).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('separator', { name: 'Resize upper and lower panes' })).toBeVisible();
  const chat = chatContent(desk);
  await checkBottomSpacing(page, chat, 760, 760);

  await page.setViewportSize({ width: 760, height: 410 });
  await checkBottomSpacing(page, chat, 760, 410);
  const input = chat.getByRole('textbox', { name: 'Message' });
  const send = chat.getByRole('button', { name: 'Send' });
  await input.fill('First line\nSecond line');
  await expect(chat.locator('form')).toHaveAttribute('data-multiline', 'true');
  await send.click({ trial: true });
  await checkBottomSpacing(page, chat, 760, 410);

  await input.fill('Can you summarize this whiteboard? '.repeat(40).trim());
  await input.press('Enter');
  await expect(chat.getByRole('group', { name: 'Assistant' })).toContainText('Question: Can you summarize this whiteboard?');
  await expect(chat.locator('form')).toHaveAttribute('data-multiline', 'false');
  await checkBottomSpacing(page, chat, 760, 410);
  await checkTranscriptClearance(chat, '.pane-leaf[data-kind="chat"] .pane-caption');

  await page.getByTestId('canvas').focus();
  await desk.menu('Close Pane');
  await expect(page.locator('.workspace-board')).toHaveAttribute('data-split', 'false');
  await expect(chat.getByRole('group', { name: 'Assistant' })).toContainText('Question: Can you summarize this whiteboard?');
  await checkTranscriptClearance(chat, '.wb-workspace-header');
});
