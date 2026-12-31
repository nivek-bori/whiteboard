import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, interior, test } from './desktop';
import { dropHint, holdDrag } from './pane-drop-helpers';
import { commandClick } from './tool-helpers';

test('a subwindow previews a left half on placement and a top half on caption move', async ({ desk }) => {
  const { page } = desk;
  const file = join(desk.dir, 'Subwindow zones.whiteboard');
  await writeFile(file, JSON.stringify({
    schemaVersion: 1,
    boxes: { owner: { x: 80, y: 100, text: 'Owner', subboard: {
      schemaVersion: 1,
      boxes: { note: { x: 50, y: 80, text: 'Nested note' } },
      arrows: {},
    } } },
    arrows: {},
  }));
  await desk.open(file);
  const board = page.locator('[data-pane-id=main]');
  const owner = board.locator('[data-box-id=owner]');
  await expect(owner).toBeVisible();
  const width = (await board.boundingBox())!.width;
  await commandClick(owner);
  await expect(page.getByRole('dialog', { name: 'Place Subwindow' })).toBeVisible();

  const point = await interior(board, .22, .5);
  await page.mouse.move(point.x, point.y);
  const hint = dropHint(page);
  await expect(hint).toHaveAttribute('data-drop-side', 'left');
  await expect(hint).toHaveAttribute('data-legal', 'true');
  const placed = (await hint.boundingBox())!;
  expect(Math.abs(placed.width - (width - 1) / 2)).toBeLessThanOrEqual(1);
  await page.mouse.click(point.x, point.y);
  await page.keyboard.up('Meta');
  const subwindow = page.locator('[data-pane-id][data-kind=subwindow]');
  const note = subwindow.locator('[data-box-id=note]');
  await expect(note).toHaveText('Nested note');
  await expect.poll(() => subwindow.boundingBox()).toEqual(placed);

  const id = await subwindow.getAttribute('data-pane-id');
  const release = await holdDrag(page, await interior(subwindow.locator('.pane-caption')), await interior(board, .08, .18));
  await expect(hint).toHaveAttribute('data-drop-side', 'top');
  await expect(hint).toHaveAttribute('data-legal', 'true');
  const moved = (await hint.boundingBox())!;
  expect(moved.width).toBe(width);
  expect(Math.abs(moved.height - (placed.height - 1) / 2)).toBeLessThanOrEqual(1);
  await release();
  await expect(hint).toHaveCount(0);
  await expect(subwindow).toHaveAttribute('data-pane-id', id!);
  await expect.poll(() => subwindow.boundingBox()).toEqual(moved);
  await expect(note).toHaveText('Nested note');
  await expect(owner).toHaveText('Owner');
});
