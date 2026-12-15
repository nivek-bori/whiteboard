import { copyFile, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Locator } from 'playwright';
import { test, expect, disk, interior, type Desktop } from './desktop';
import { openSettings } from './settings-helpers';
import { withRelaunchedProfile, nativeAppearance } from './appearance-helper';

const positions = (desk: Desktop) => desk.boxes.evaluateAll(nodes => nodes.map(node => {
  const box = node as HTMLElement;
  return { id: box.dataset.boxId, x: box.style.left, y: box.style.top, w: box.style.width, h: box.style.height };
}));

async function settle(desk: Desktop) {
  await expect.poll(() => desk.boxes.evaluateAll(async nodes => {
    const sample = () => nodes.map(node => (node as HTMLElement).getAttribute('style')).join('|');
    const first = sample();
    for (let i = 0; i < 10; i++) {
      await new Promise(requestAnimationFrame);
      if (sample() !== first) return false;
    }
    return true;
  })).toBe(true);
  return positions(desk);
}

function sampleMotion(locator: Locator) {
  return locator.evaluate(async node => {
    const element = node as HTMLElement;
    const frames = new Set<string>();
    for (let i = 0; i < 48; i++) {
      await new Promise(requestAnimationFrame);
      frames.add(element.style.left + ',' + element.style.top);
    }
    return frames.size;
  });
}

test('Physics is the default and explicit Ranked survives relaunch with both sliders', async ({ desk }, info) => {
  const file = path.join(desk.dir, 'Physics.whiteboard');
  await copyFile(path.resolve('examples/field-study.whiteboard'), file);
  const original = await readFile(file, 'utf8'), board = await disk(file);
  await nativeAppearance(desk.app, 'dark');
  await desk.open(file);
  await expect(desk.boxes).toHaveCount(Object.keys(board.boxes).length);
  const physics = await settle(desk);
  await expect(desk.arrows).toHaveCount(Object.keys(board.arrows).length);
  await desk.page.screenshot({ path: info.outputPath('physics-board.png') });

  const settings = await openSettings(desk);
  const engine = settings.getByRole('combobox', { name: 'Layout engine' });
  await expect(engine).toHaveValue('physics');
  await engine.selectOption('ranked');
  await expect(settings.getByRole('group', { name: 'Tree layout' })).toHaveAttribute('aria-busy', 'false');
  await settings.getByRole('button', { name: 'Done' }).click();
  const ranked = await settle(desk);
  expect(ranked.map(({ y }) => y)).not.toEqual(physics.map(({ y }) => y));
  expect(ranked.map(({ w, h }) => ({ w, h }))).toEqual(physics.map(({ w, h }) => ({ w, h })));

  const adjust = await openSettings(desk);
  await adjust.getByRole('slider', { name: 'Node spacing' }).fill('1.25');
  await expect(adjust.getByRole('group', { name: 'Node spacing' })).toHaveAttribute('aria-busy', 'false');
  await adjust.getByRole('slider', { name: 'Tree layout blend' }).fill('50');
  await expect(adjust.getByRole('group', { name: 'Tree layout' })).toHaveAttribute('aria-busy', 'false');
  await adjust.getByRole('button', { name: 'Done' }).click();
  const adjusted = await settle(desk);
  expect(adjusted).not.toEqual(ranked);
  await withRelaunchedProfile(desk, async reopened => {
    await reopened.open(file);
    await expect.poll(() => positions(reopened)).toEqual(adjusted);
    const saved = await openSettings(reopened);
    await expect(saved.getByRole('combobox', { name: 'Layout engine' })).toHaveValue('ranked');
    await expect(saved.getByRole('slider', { name: 'Node spacing' })).toHaveValue('1.25');
    await expect(saved.getByRole('slider', { name: 'Tree layout blend' })).toHaveValue('50');
  });
  expect(await readFile(file, 'utf8')).toBe(original);
});

test('Physics pins the dragged node, moves neighbors through multiple frames and records one undo step', async ({ desk }) => {
  const { page } = desk;
  const file = path.join(desk.dir, 'Live tree.whiteboard');
  await writeFile(file, JSON.stringify({
    schemaVersion: 1,
    boxes: {
      root: { x: 0, y: 0, text: 'Root' },
      left: { x: -150, y: 150, text: 'Left' },
      right: { x: 100, y: 140, text: 'Right branch' },
      leaf: { x: 100, y: 290, text: 'Leaf' },
    },
    arrows: { a: { from: 'root', to: 'left' }, b: { from: 'root', to: 'right' }, c: { from: 'right', to: 'leaf' } },
    trees: { tree: { x: 0, y: 0, members: ['root', 'left', 'right', 'leaf'] } },
  }));
  await desk.open(file);
  await expect(desk.boxes).toHaveCount(4);
  const initial = await settle(desk);
  const root = page.locator('[data-box-id="root"]');
  const left = page.locator('[data-box-id="left"]');
  const start = await interior(root);
  const dx = 80, dy = 55;
  const before = await root.boundingBox();
  const neighborStart = await left.boundingBox();
  const arrow = page.locator('[data-arrow-id="a"]');
  const shaft = await arrow.getAttribute('d');
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + dx, start.y + dy);
  let release: Promise<number>;
  try {
    await expect.poll(async () => Math.round((await root.boundingBox())!.x - before!.x)).toBe(dx);
    await expect.poll(async () => Math.round((await root.boundingBox())!.y - before!.y)).toBe(dy);
    await settle(desk);
    const held = (await left.boundingBox())!.x - neighborStart!.x;
    expect(held).toBeGreaterThan(4);
    expect(held).toBeLessThan(dx / 2);
    await expect(arrow).toHaveCount(1);
    await expect(arrow).not.toHaveAttribute('d', shaft!);
    expect((await disk(file)).trees!.tree).toMatchObject({ x: 0, y: 0 });
    release = sampleMotion(left);
  } finally {
    await page.mouse.up();
  }
  expect(await release).toBeGreaterThan(4);
  await expect.poll(async () => (await disk(file)).trees!.tree.x).toBeGreaterThan(0);
  expect(await settle(desk)).not.toEqual(initial);
  await desk.tool('Meta+z');
  await expect.poll(() => positions(desk)).toEqual(initial);

  const originalPositions = await positions(desk);
  await root.dblclick();
  await expect(desk.draft).toBeFocused();
  const sample = sampleMotion(left);
  await desk.draft.fill('Root\nAn expanded tree label\nwith a third line');
  expect(await sample).toBeGreaterThan(4);
  await desk.tool('Meta+Enter');
  await expect(desk.draft).toHaveCount(0);
  expect(await settle(desk)).not.toEqual(originalPositions);
  await desk.tool('Meta+z');
  await expect.poll(() => positions(desk)).toEqual(originalPositions);

  const canvas = (await page.getByTestId('canvas').boundingBox())!;
  await desk.create('New branch', canvas.x + 55, canvas.y + canvas.height - 85);
  const added = desk.box('New branch');
  await root.click();
  await added.click({ modifiers: ['Shift'] });
  await root.click({ button: 'right' });
  const group = sampleMotion(added);
  await page.getByRole('menuitem', { name: 'Tree', exact: true }).click();
  expect(await group).toBeGreaterThan(4);
  await expect.poll(async () => (await disk(file)).trees!.tree.members.length).toBe(5);

  await settle(desk);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await root.dblclick();
  await expect(desk.draft).toBeFocused();
  const reduced = sampleMotion(left);
  await desk.draft.fill('Root\nA different height\nwhile motion is reduced');
  expect(await reduced).toBeLessThanOrEqual(2);
});
