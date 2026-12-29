import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Board } from '../../src/shared/board';
import { disk, expect, interior, test, type Desktop } from './desktop';

const fixture: Board = {
  schemaVersion: 1,
  boxes: {
    root: { x: 200, y: 100, text: 'Root' },
    child: { x: 200, y: 260, text: 'Child with a longer label' },
    loose: { x: 485, y: 390, width: 150, text: 'Loose\nSecond line' },
  },
  arrows: { branch: { from: 'root', to: 'child' } },
  trees: { trunk: { x: 210, y: 100, members: ['root', 'child'], offsets: { child: { x: 13, y: -5 } } } },
};

async function openFixture(desk: Desktop) {
  const file = path.join(desk.dir, 'Drag gestures.whiteboard');
  await writeFile(file, JSON.stringify(fixture));
  await desk.open(file);
  await expect(desk.boxes).toHaveCount(3);
  return file;
}

async function duplicate(desk: Desktop) {
  await desk.app.evaluate(({ BrowserWindow, Menu }) => {
    const item = Menu.getApplicationMenu()?.getMenuItemById('duplicate');
    if (!item) throw new Error('Missing Edit > Duplicate');
    item.click(undefined, BrowserWindow.getAllWindows()[0], undefined);
  });
}

for (const scenario of [
  { name: 'standalone box', ids: ['loose'] },
  { name: 'copy overlapping its original', ids: ['loose'], overlap: true },
  { name: 'mixed selection', ids: ['loose', 'child'] },
  { name: 'full physics tree', ids: ['root', 'child'] },
] as const) {
  test(`first drag after duplicate holds for a ${scenario.name}`, async ({ desk }) => {
    const file = await openFixture(desk);
    const { page } = desk;
    for (const [i, id] of scenario.ids.entries()) {
      await page.locator(`[data-box-id="${id}"]`).click({ modifiers: i ? ['Shift'] : [] });
    }
    await duplicate(desk);

    // Start from the first rendered copy without waiting for autosave or tree motion.
    const copies = desk.boxes.and(page.locator('[data-selection="true"]'));
    const originalIds = Object.keys(fixture.boxes);
    const copy = copies.and(page.locator(originalIds.map(id => `:not([data-box-id="${id}"])`).join(''))).first();
    let from = await interior(copy, 0.6);
    if ('overlap' in scenario) {
      const original = (await page.locator('[data-box-id="loose"]').boundingBox())!;
      const inserted = (await copy.boundingBox())!;
      const right = Math.min(original.x + original.width, inserted.x + inserted.width);
      const bottom = Math.min(original.y + original.height, inserted.y + inserted.height);
      expect(right).toBeGreaterThan(inserted.x);
      expect(bottom).toBeGreaterThan(inserted.y);
      from = { x: (inserted.x + right) / 2, y: (inserted.y + bottom) / 2 };
    }
    const copied = await copies.evaluateAll(elements => elements.map(element => {
      const { x, y } = element.getBoundingClientRect();
      const viewport = element.closest('[data-testid="canvas"]')!.getBoundingClientRect();
      const camera = new DOMMatrix(getComputedStyle(element.parentElement!).transform);
      const world = new DOMPoint(x - viewport.x, y - viewport.y).matrixTransform(camera.inverse());
      return { id: element.getAttribute('data-box-id')!, x, y, worldX: world.x, worldY: world.y, scale: camera.a };
    }));
    expect(copied).toHaveLength(scenario.ids.length);
    expect(copied.every(({ id }) => !originalIds.includes(id))).toBe(true);

    const offset = { x: -81, y: 46 };
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.keyboard.down('Meta');
    async function renderedDelta(id: string, x: number, y: number) {
      const bounds = (await page.locator(`[data-box-id="${id}"]`).boundingBox())!;
      return [Math.round(bounds.x - x), Math.round(bounds.y - y)];
    }
    try {
      await page.mouse.move(from.x + offset.x, from.y + offset.y, { steps: 3 });
      await expect.poll(() => renderedDelta(copied[0].id, copied[0].x, copied[0].y), { message: 'while holding the first drag' })
        .toEqual([offset.x, offset.y]);
    } finally {
      await page.mouse.up();
      await page.keyboard.up('Meta');
    }

    await expect.poll(async () => {
      const { boxes } = await disk(file);
      return copied.map(({ id, worldX, worldY, scale }) => boxes[id]
        ? [Math.round((boxes[id].x - worldX) * scale), Math.round((boxes[id].y - worldY) * scale)] : null);
    }, { message: 'the first drag reaches disk' }).toEqual(copied.map(() => [offset.x, offset.y]));
    for (const { id, x, y } of copied) {
      await expect.poll(() => renderedDelta(id, x, y), { message: 'after release and autosave' })
        .toEqual([offset.x, offset.y]);
    }
    if (scenario.name === 'standalone box') {
      const [{ id, worldX, worldY }] = copied;
      await desk.tool('Meta+z');
      await expect.poll(async () => (await disk(file)).boxes[id]?.x).toBeCloseTo(worldX, 2);
      await expect.poll(async () => (await disk(file)).boxes[id]?.y).toBeCloseTo(worldY, 2);
      await desk.tool('Meta+z');
      await expect(desk.boxes).toHaveCount(3);
    }
  });
}

test('first drag after duplicate resolves an overlapping press before the next paint', async ({ desk }) => {
  const file = await openFixture(desk);
  const { page } = desk;
  const original = page.locator('[data-box-id="loose"]');
  await original.click({ button: 'right' });
  const command = page.getByRole('menuitem', { name: 'Duplicate', exact: true });
  const { scale, copyAlreadyRendered } = await command.evaluate(button => {
    const source = document.querySelector<HTMLElement>('[data-box-id="loose"]')!;
    const { left, top, width, height } = source.getBoundingClientRect();
    const scale = new DOMMatrix(getComputedStyle(source.parentElement!).transform).a;
    // A press in the overlap can still target the old label before React paints the copy.
    const pointer = { bubbles: true, button: 0, isPrimary: true, pointerId: 42, pointerType: 'mouse',
      clientX: left + (width + 24) / 2, clientY: top + (height + 24) / 2 };
    (button as HTMLElement).click();
    const copyAlreadyRendered = document.querySelectorAll('[data-box-id]').length > 3;
    source.dispatchEvent(new PointerEvent('pointerdown', { ...pointer, buttons: 1 }));
    const end = { ...pointer, clientX: pointer.clientX - 81, clientY: pointer.clientY + 46, metaKey: true };
    window.dispatchEvent(new PointerEvent('pointermove', { ...end, buttons: 1 }));
    window.dispatchEvent(new PointerEvent('pointerup', end));
    return { scale, copyAlreadyRendered };
  });

  expect(copyAlreadyRendered).toBe(false);
  await expect(desk.boxes).toHaveCount(4);
  const selected = desk.boxes.and(page.locator('[data-selection="true"]'));
  const copy = (await selected.getAttribute('data-box-id'))!;
  expect(copy, 'the overlapping press moves the copy and keeps it selected').not.toBe('loose');
  await expect.poll(async () => {
    const board = await disk(file);
    const moved = board.boxes[copy];
    return moved ? [Math.round((moved.x - fixture.boxes.loose.x) * scale),
      Math.round((moved.y - fixture.boxes.loose.y) * scale)] : null;
  }).toEqual([24 - 81, 24 + 46]);
  expect((await disk(file)).boxes.loose).toEqual(fixture.boxes.loose);
});

test('Shift-click toggles on release and Shift-drag preserves and extends selection', async ({ desk }) => {
  const file = await openFixture(desk);
  const { page } = desk;
  const root = page.locator('[data-box-id="root"]');
  const child = page.locator('[data-box-id="child"]');
  const loose = page.locator('[data-box-id="loose"]');
  const selected = desk.boxes.and(page.locator('[data-selection="true"]'));
  await root.click();
  await child.click({ modifiers: ['Shift'] });
  await expect(selected).toHaveCount(2);

  let from = await interior(root);
  await page.mouse.move(from.x, from.y);
  await page.keyboard.down('Shift');
  await page.mouse.down();
  await expect(selected).toHaveCount(2);
  await page.mouse.move(from.x + 3, from.y);
  await page.mouse.up();
  await page.keyboard.up('Shift');
  await expect(selected).toHaveCount(1);
  await expect(child).toHaveAttribute('data-selection', 'true');
  await root.click({ modifiers: ['Shift'] });

  const before = await root.boundingBox();
  from = await interior(child);
  await page.mouse.move(from.x, from.y);
  await page.keyboard.down('Shift');
  await page.mouse.down();
  await page.mouse.move(from.x + 67, from.y + 35);
  await expect(selected).toHaveCount(2);
  await expect.poll(async () => (await root.boundingBox())!.x - before!.x).toBeCloseTo(67, 0);
  await page.mouse.up();
  await page.keyboard.up('Shift');

  const moved = await root.boundingBox();
  const scale = await root.evaluate(element => new DOMMatrix(getComputedStyle(element.parentElement!).transform).a);
  await expect.poll(async () => {
    const { boxes } = await disk(file);
    return ['root', 'child'].map(id => [
      Math.round((boxes[id].x - fixture.boxes[id].x) * scale),
      Math.round((boxes[id].y - fixture.boxes[id].y) * scale),
    ]);
  }).toEqual([[67, 0], [67, 0]]);
  const committed = await disk(file);
  expect(committed.boxes.loose).toEqual(fixture.boxes.loose);
  expect(committed.trees).toEqual(fixture.trees);
  from = await interior(loose);
  await page.mouse.move(from.x, from.y);
  await page.keyboard.down('Shift');
  await page.mouse.down();
  await expect(selected).toHaveCount(2);
  await page.mouse.move(from.x - 73, from.y - 49);
  await expect(selected).toHaveCount(3);
  await expect.poll(async () => (await root.boundingBox())!.x - moved!.x).toBeCloseTo(-73, 0);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await page.keyboard.up('Shift');
  await expect(selected).toHaveCount(2);
  await expect.poll(() => disk(file)).toEqual(committed);
  await expect.poll(async () => Math.abs((await root.boundingBox())!.x - moved!.x)).toBeLessThan(1);
  const restored = (await root.boundingBox())!;

  await page.mouse.move(from.x, from.y);
  await page.keyboard.down('Shift');
  await page.mouse.down();
  await page.mouse.move(from.x - 73, from.y - 49);
  await page.mouse.up();
  await page.keyboard.up('Shift');
  await expect(selected).toHaveCount(3);
  await expect.poll(async () => (await root.boundingBox())!.x - restored.x).toBeCloseTo(-73, 0);

  const branch = page.locator('[data-arrow-id="branch"]');
  const arrow = await branch.evaluate(element => {
    const shaft = element as SVGPathElement;
    const { x, y } = shaft.getPointAtLength(shaft.getTotalLength() / 2).matrixTransform(shaft.getScreenCTM()!);
    return { x, y };
  });
  await page.mouse.move(arrow.x, arrow.y);
  await page.keyboard.down('Shift');
  await page.mouse.down();
  await expect(branch).not.toHaveAttribute('data-selection');
  await page.mouse.up();
  await expect(branch).toHaveAttribute('data-selection', 'true');
  await page.mouse.click(arrow.x, arrow.y);
  await page.keyboard.up('Shift');
  await expect(branch).not.toHaveAttribute('data-selection');
  await expect(selected).toHaveCount(3);
});

test('Zen inspector reveals after a continuous 200 ms dwell and accepts keyboard input', async ({ desk }) => {
  await openFixture(desk);
  const { page } = desk;
  const label = page.locator('[data-box-id="child"]');
  const inspector = page.locator('[data-selection-inspector]');
  const shell = page.locator('.wb-canvas-shell');
  await label.click();
  const footprint = await interior(inspector);
  const outside = await interior(label);
  await desk.app.evaluate(({ BrowserWindow, Menu }) => {
    const item = Menu.getApplicationMenu()?.getMenuItemById('zen');
    if (!item) throw new Error('Missing View > Zen Mode');
    item.click(undefined, BrowserWindow.getAllWindows()[0], undefined);
  });
  await expect(page.locator('.workspace-root')).toHaveAttribute('data-zen', '');
  await expect(inspector).toBeHidden();

  await page.clock.install();
  await page.clock.pauseAt(new Date(Date.now() + 1000));
  await page.mouse.move(footprint.x, footprint.y);
  await page.clock.runFor(199);
  await expect(inspector).toBeHidden();
  await page.mouse.move(outside.x, outside.y);
  await page.clock.runFor(1);
  await expect(inspector).toBeHidden();

  await page.mouse.move(footprint.x, footprint.y);
  await page.clock.runFor(199);
  await expect(inspector).toBeHidden();
  await page.clock.runFor(1);
  await expect(shell).toHaveAttribute('data-inspector-revealed', 'true');
  await expect(inspector).toBeVisible();
  const blue = inspector.getByRole('button', { name: 'Blue', exact: true });
  const overBlue = await interior(blue);
  await page.mouse.move(overBlue.x, overBlue.y);
  await blue.focus();
  await page.keyboard.press('Space');
  await expect(label).toHaveAttribute('data-board-color', 'blue');
  await expect(inspector).toBeVisible();

  await page.mouse.move(outside.x, outside.y);
  await expect(inspector).toBeHidden();
  await page.mouse.move(footprint.x, footprint.y);
  await page.mouse.down();
  await page.mouse.up();
  await expect(label).not.toHaveAttribute('data-selection');
  await page.clock.runFor(200);
  await expect(inspector).toBeHidden();
});
