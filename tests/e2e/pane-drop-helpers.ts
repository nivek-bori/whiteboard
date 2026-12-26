import type { Locator, Page } from 'playwright';
import { expect, interior, type Desktop } from './desktop';

export const dropHint = (page: Page) => page.locator('.pane-drop-half');

/** Presses the pointer at `start`, drags to `end`, and returns the release. Shift is held from before the first move. */
export async function holdDrag(page: Page, start: {x:number;y:number}, end: {x:number;y:number}, shift = false) {
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  if (shift) await page.keyboard.down('Shift');
  await page.mouse.move(end.x, end.y, { steps: 8 });
  return async (cancel = false) => {
    if (cancel) await page.keyboard.press('Escape');
    await page.mouse.up();
    if (shift) await page.keyboard.up('Shift');
  };
}

export async function expectWholePane(hint: Locator, pane: Locator) {
  const [shown, whole] = [(await hint.boundingBox())!, (await pane.boundingBox())!];
  for (const key of ['x', 'y', 'width', 'height'] as const) expect(Math.abs(shown[key] - whole[key])).toBeLessThanOrEqual(1);
}

export async function holdCurrentPaneSplit(desk: Desktop, name: string, pane: Locator, x: number, y: number) {
  const { page } = desk;
  await page.getByRole('button', { name: 'Switch Whiteboard', exact: true }).click();
  const item = page.getByRole('option').filter({ hasText: name }).first();
  await item.hover({ trial: true });
  return holdDrag(page, await interior(item.locator('.air-navigator-name')), await interior(pane, x, y));
}
