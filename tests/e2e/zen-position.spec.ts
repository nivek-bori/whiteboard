import { expect, test } from './desktop';
import type { Locator, Page } from 'playwright';
import type { Desktop } from './desktop';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { nativeKey } from './settings-helpers';
import { placeCurrentToolOnMainRight } from './tool-helpers';

async function settleLayout(page: Page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  });
}

async function saveNamed(desk: Desktop, name: string) {
  await desk.app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    win.focus();
    for (const type of ['keyDown', 'keyUp'] as const) win.webContents.sendInputEvent({ type, keyCode: 'N', modifiers: ['meta', 'alt'] });
  });
  const dialog = desk.page.getByRole('dialog', { name: 'Name Version' });
  await dialog.getByRole('textbox').fill(name);
  await dialog.getByRole('textbox').press('Enter');
  await expect(dialog).toHaveCount(0);
}

async function viewHistory(desk: Desktop) {
  await nativeKey(desk, 'H', true);
  const dialog = desk.page.getByRole('dialog', { name: 'Version History' });
  await expect(dialog).toBeVisible();
  return dialog;
}

test('Zen preserves fitted canvas and version preview object screen positions', async ({ desk }, info) => {
  const { page } = desk;
  const file = join(desk.dir, 'Zen position.whiteboard');
  await writeFile(file, JSON.stringify({ schemaVersion: 1, boxes: {
    owner: { x: 180, y: 150, text: 'Root anchor', subboard: {
      schemaVersion: 1, boxes: { child: { x: 95, y: 70, text: 'Child anchor' } }, arrows: {},
    } },
  }, arrows: {} }));
  await desk.open(file);
  const main = page.locator('[data-pane-id="main"]');
  const box = main.locator('[data-box-id="owner"]');
  const center = async (locator: Locator) => locator.boundingBox().then(bounds => ({
    x: bounds!.x + bounds!.width / 2,
    y: bounds!.y + bounds!.height / 2,
  }));
  const samePosition = async (locator: Locator, before: { x: number; y: number }) => {
    await expect.poll(async () => {
      const after = await center(locator);
      return Math.max(Math.abs(after.x - before.x), Math.abs(after.y - before.y));
    }).toBeLessThan(1);
  };

  const initial = await center(box);
  await page.screenshot({ path: info.outputPath('canvas-normal.png') });
  await nativeKey(desk, '.');
  await expect(page.locator('.workspace-root')).toHaveAttribute('data-zen', '');
  await settleLayout(page);
  await samePosition(box, initial);
  await page.screenshot({ path: info.outputPath('canvas-zen.png') });
  await nativeKey(desk, '.');
  await expect(page.locator('.workspace-root')).not.toHaveAttribute('data-zen');
  await settleLayout(page);
  await samePosition(box, initial);

  await box.click({ modifiers: ['Meta'] });
  await expect(page.getByRole('dialog', { name: 'Place Subwindow' })).toBeVisible();
  await placeCurrentToolOnMainRight(desk);
  const childPane = page.locator('[data-kind="subwindow"]');
  const childBox = childPane.locator('[data-box-id="child"]');
  await expect(childBox).toBeVisible();
  await settleLayout(page);
  const rootBeforeSplitZen = await center(box);
  const childBeforeSplitZen = await center(childBox);
  await page.screenshot({ path: info.outputPath('split-normal.png') });
  await nativeKey(desk, '.');
  await expect(page.locator('.workspace-root')).toHaveAttribute('data-zen', '');
  await settleLayout(page);
  await samePosition(box, rootBeforeSplitZen);
  await samePosition(childBox, childBeforeSplitZen);
  await page.screenshot({ path: info.outputPath('split-zen.png') });
  await nativeKey(desk, '.');
  await expect(page.locator('.workspace-root')).not.toHaveAttribute('data-zen');
  await settleLayout(page);
  await samePosition(box, rootBeforeSplitZen);
  await samePosition(childBox, childBeforeSplitZen);

  await saveNamed(desk, 'Position baseline');
  const history = await viewHistory(desk);
  await history.getByRole('option', { name: /Position baseline/ }).click();
  const preview = page.getByRole('region', { name: 'Version preview' });
  const previewBox = preview.locator('[data-version-box]').first();
  const previewInitial = await center(previewBox);
  await nativeKey(desk, '.');
  await expect(page.locator('.workspace-root')).toHaveAttribute('data-zen', '');
  await samePosition(previewBox, previewInitial);
  await nativeKey(desk, '.');
  await expect(page.locator('.workspace-root')).not.toHaveAttribute('data-zen');
  await samePosition(previewBox, previewInitial);
});
