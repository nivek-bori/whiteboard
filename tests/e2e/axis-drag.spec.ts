import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Locator } from 'playwright';
import { disk, expect, interior, test } from './desktop';

const position = (box: Locator) => box.evaluate(el => ({ x: parseFloat(el.style.left), y: parseFloat(el.style.top) }));

test('Shift-drag keeps a selection on its dominant axis and responds to stationary modifier changes', async ({ desk }) => {
  const file = path.join(desk.dir, 'Axis selection.whiteboard');
  const initial = { schemaVersion: 1, boxes: {
    a: { x: 100, y: 100, text: 'First moving' }, b: { x: 350, y: 180, text: 'Second moving' },
    target: { x: 650, y: 400, text: 'Stationary' },
  }, arrows: {} };
  await writeFile(file, JSON.stringify(initial));
  await desk.open(file);
  await expect(desk.boxes).toHaveCount(3);
  const a = desk.box('First moving'), b = desk.box('Second moving');
  await a.click();
  await b.click({ modifiers: ['Shift'] });
  await expect(desk.page.locator('[data-box-id][data-selection=true]')).toHaveCount(2);
  const before = await position(a), second = await position(b);
  const start = await interior(a);
  await desk.page.keyboard.down('Shift');
  await desk.page.mouse.move(start.x, start.y);
  await desk.page.mouse.down();
  await desk.page.mouse.move(start.x + 60, start.y + 20, { steps: 4 });
  await expect.poll(async () => (await position(a)).y).toBeCloseTo(before.y, 4);
  expect((await position(a)).x).toBeGreaterThan(before.x);
  await expect(desk.page.locator('[data-box-id][data-selection=true]')).toHaveCount(2);
  await desk.page.mouse.move(start.x + 60, start.y + 90, { steps: 4 });
  await expect.poll(async () => (await position(a)).x).toBeCloseTo(before.x, 4);
  expect((await position(a)).y).toBeGreaterThan(before.y);
  expect((await position(b)).x).toBeCloseTo(second.x, 4);
  await desk.page.keyboard.up('Shift');
  await expect.poll(async () => (await position(a)).x).toBeGreaterThan(before.x);
  await desk.page.keyboard.down('Shift');
  await expect.poll(async () => (await position(a)).x).toBeCloseTo(before.x, 4);
  await desk.page.mouse.up();
  await desk.page.keyboard.up('Shift');
  await expect.poll(async () => (await disk(file)).boxes.a.y).toBeGreaterThan(before.y);
  expect((await disk(file)).boxes.a.x).toBe(before.x);
  await desk.tool('Meta+z');
  await expect.poll(() => disk(file)).toEqual(initial);
});

test('Shift constrains a held Graph member while retaining its group anchor', async ({ desk }) => {
  const file = path.join(desk.dir, 'Axis graph.whiteboard');
  await writeFile(file, JSON.stringify({ schemaVersion: 1, boxes: {
    a: { x: 150, y: 150, text: 'Pinned member' }, b: { x: 420, y: 250, text: 'Reacting member' },
  }, arrows: { edge: { from: 'a', to: 'b' } },
    trees: { group: { x: 320, y: 230, members: ['a', 'b'], layout: 'graph' } } }));
  await desk.open(file);
  await expect(desk.boxes).toHaveCount(2);
  const a = desk.box('Pinned member');
  await a.click();
  const before = await position(a);
  const start = await interior(a);
  await desk.page.keyboard.down('Shift');
  await desk.page.mouse.move(start.x, start.y);
  await desk.page.mouse.down();
  await desk.page.mouse.move(start.x + 60, start.y + 15, { steps: 4 });
  await expect.poll(async () => (await position(a)).y).toBeCloseTo(before.y, 3);
  expect((await position(a)).x).toBeGreaterThan(before.x);
  await desk.page.mouse.move(start.x + 20, start.y + 70, { steps: 4 });
  await expect.poll(async () => (await position(a)).x).toBeCloseTo(before.x, 3);
  await desk.page.mouse.up();
  await desk.page.keyboard.up('Shift');
  expect((await disk(file)).trees?.group).toMatchObject({ x: 320, y: 230 });
});
