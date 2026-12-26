import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, interior, test } from './desktop';

test('empty Shift-click clears selection while Shift-marquee adds and cancellation restores it', async ({ desk }) => {
  const file = path.join(desk.dir, 'Empty Shift click.whiteboard');
  await writeFile(file, JSON.stringify({ schemaVersion: 1, boxes: {
    first: { x: 100, y: 120, text: 'First object' },
    second: { x: 420, y: 300, text: 'Second object' },
  }, arrows: {} }));
  await desk.open(file);
  const first = desk.page.locator('[data-box-id="first"]');
  const second = desk.page.locator('[data-box-id="second"]');
  await expect(first).toBeVisible();
  const selected = desk.page.locator('[data-box-id][data-selection="true"]');
  await first.click();
  await second.click({ modifiers: ['Shift'] });
  await expect(selected).toHaveCount(2);
  const blank = await interior(desk.page.getByTestId('canvas'), .15, .75);
  await desk.page.mouse.move(blank.x, blank.y);
  await desk.page.keyboard.down('Shift');
  await desk.page.mouse.down();
  await expect(selected).toHaveCount(2);
  await desk.page.mouse.up();
  await desk.page.keyboard.up('Shift');
  await expect(selected).toHaveCount(0);

  await first.click();
  const box = (await second.boundingBox())!;
  const start = { x: box.x - 12, y: box.y - 12 };
  const end = { x: box.x + box.width + 12, y: box.y + box.height + 12 };
  await desk.page.keyboard.down('Shift');
  await desk.page.mouse.move(start.x, start.y);
  await desk.page.mouse.down();
  await desk.page.mouse.move(end.x, end.y, { steps: 3 });
  await expect(selected).toHaveCount(2);
  await desk.page.mouse.up();
  await desk.page.keyboard.up('Shift');
  await expect(selected).toHaveCount(2);

  await desk.page.keyboard.down('Shift');
  await desk.page.mouse.move(blank.x, blank.y);
  await desk.page.mouse.down();
  await desk.page.keyboard.press('Escape');
  await desk.page.mouse.up();
  await desk.page.keyboard.up('Shift');
  await expect(selected).toHaveCount(2);
  await desk.page.mouse.click(blank.x, blank.y);
  await expect(selected).toHaveCount(0);
});
