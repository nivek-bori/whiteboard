import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Board } from '../../src/shared/board';
import { disk, expect, interior, test, type Desktop } from './desktop';

const fixture: Board = {
  schemaVersion: 1,
  boxes: {
    moving: { x: 100, y: 100, width: 112, text: 'Moving' },
    target: { x: 430, y: 260, width: 174, text: 'Target' },
  },
  arrows: {},
};

async function openFixture(desk: Desktop, board = fixture) {
  const file = path.join(desk.dir, 'snapping.whiteboard');
  await writeFile(file, JSON.stringify(board));
  await desk.open(file);
  await expect(desk.boxes).toHaveCount(Object.keys(board.boxes).length);
  await desk.tool('v');
  return file;
}

test('a free move snaps on release and clears the guide when the pointer moves away', async ({ desk }) => {
  const file = await openFixture(desk);
  const { page } = desk;
  const box = desk.box('Moving');
  const start = await interior(box);
  const moving = (await box.boundingBox())!;
  const target = (await desk.box('Target').boundingBox())!;
  const alignedPointer = start.x + target.x - moving.x;
  const guides = page.getByTestId('snap-guide');
  const vertical = guides.and(page.locator('[data-snap-axis="x"]'));

  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(alignedPointer + 3, start.y);
  await expect(vertical).toHaveCount(1);
  await expect(vertical).toHaveCSS('stroke-width', '1px');
  const dark = await page.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches);
  await expect(vertical).toHaveCSS('stroke', dark ? 'rgb(255, 77, 77)' : 'rgb(236, 12, 23)');
  await expect.poll(async () => (await box.boundingBox())?.x).toBeCloseTo(target.x, 1);
  await page.mouse.move(alignedPointer + 13, start.y);
  await expect(guides).toHaveCount(0);
  await page.mouse.move(alignedPointer + 3, start.y);
  await expect(vertical).toHaveCount(1);
  await page.mouse.up();
  await expect(guides).toHaveCount(0);
  await expect.poll(async () => (await disk(file)).boxes.moving.x).toBeCloseTo(fixture.boxes.target.x, 4);

  await desk.tool('Meta+z');
  await expect.poll(async () => (await disk(file)).boxes.moving.x).toBe(fixture.boxes.moving.x);
});

test('holding Command during a drag commits the pointer position without snapping', async ({ desk }) => {
  const file = await openFixture(desk);
  const { page } = desk;
  const box = desk.box('Moving');
  const start = await interior(box);
  const moving = (await box.boundingBox())!;
  const target = (await desk.box('Target').boundingBox())!;
  const alignedPointer = start.x + target.x - moving.x;
  const guides = page.getByTestId('snap-guide');

  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(alignedPointer + 3, start.y);
  await expect(guides).toHaveCount(1);
  await page.keyboard.down('Meta');
  try {
    await page.mouse.move(alignedPointer + 4, start.y);
    await expect(guides).toHaveCount(0);
    await expect.poll(async () => Math.abs((await box.boundingBox())!.x - target.x - 4)).toBeLessThan(1);
    await page.mouse.up();
  } finally {
    await page.keyboard.up('Meta');
  }
  const scale = moving.width / fixture.boxes.moving.width!;
  await expect.poll(async () => Math.abs(((await disk(file)).boxes.moving.x - fixture.boxes.target.x) * scale - 4))
    .toBeLessThan(1);
});

test('a width resize snaps the moving edge while keeping the opposite edge fixed', async ({ desk }) => {
  const file = await openFixture(desk);
  const { page } = desk;
  const box = desk.box('Moving');
  const start = await interior(box);
  const moving = (await box.boundingBox())!;
  const target = (await desk.box('Target').boundingBox())!;
  await page.mouse.click(start.x, start.y);
  await page.mouse.move(moving.x + moving.width - 1, start.y);
  await page.mouse.down();
  await page.mouse.move(target.x + 2, start.y);
  await expect(page.getByTestId('snap-guide')).toHaveCount(1);
  await page.mouse.up();
  await expect(page.getByTestId('snap-guide')).toHaveCount(0);
  await expect.poll(async () => {
    const { x, width } = (await disk(file)).boxes.moving;
    return [x, Math.round(width!)];
  }).toEqual([fixture.boxes.moving.x, fixture.boxes.target.x - fixture.boxes.moving.x]);
});

test('dragging a tree member near a free box does not snap', async ({ desk }) => {
  await openFixture(desk, {
    ...fixture,
    boxes: { ...fixture.boxes, child: { x: 100, y: 400, text: 'Child' } },
    arrows: { branch: { from: 'moving', to: 'child' } },
    trees: { tree: { x: 100, y: 100, members: ['moving', 'child'] } },
  });
  const { page } = desk;
  const moving = desk.box('Moving');
  const start = await interior(moving);
  const before = (await moving.boundingBox())!;
  const target = (await desk.box('Target').boundingBox())!;
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + target.x - before.x + 4, start.y);
  await expect.poll(async () => Math.abs((await moving.boundingBox())!.x - target.x - 4)).toBeLessThan(1);
  await expect(page.getByTestId('snap-guide')).toHaveCount(0);
  await page.mouse.up();
});
