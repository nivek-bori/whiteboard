import { paneMinHeight, paneMinWidth } from '../../src/shared/pane-layout';
import { expect, interior, test } from './desktop';
import { dropHint, holdCurrentPaneSplit, holdDrag } from './pane-drop-helpers';
import { nativeKey } from './settings-helpers';

test('outer quarters and middle halves preview the committed left and right pane widths', async ({ desk }) => {
  const { page } = desk;
  const name = 'Quarter widths.whiteboard';
  await desk.create('Original', 300, 220);
  await desk.save(name);
  const main = page.locator('[data-pane-id="main"]');
  const incoming = page.locator('[data-pane-id]:not([data-pane-id="main"])');
  const hint = dropHint(page);

  for (const [x, side, share] of [[.18, 'left', .25], [.22, 'left', .5], [.78, 'right', .5], [.82, 'right', .25]] as const) {
    const width = (await main.boundingBox())!.width;
    const release = await holdCurrentPaneSplit(desk, name, main, x, .5);
    await expect(hint).toHaveAttribute('data-drop-side', side);
    await expect(hint).toHaveAttribute('data-legal', 'true');
    const preview = (await hint.boundingBox())!;
    expect(Math.abs(preview.width - Math.max(paneMinWidth, (width - 1) * share))).toBeLessThanOrEqual(1);
    await release();
    await expect(incoming).toBeVisible();
    await expect.poll(() => incoming.boundingBox()).toEqual(preview);
    await expect(incoming).toHaveAttribute('data-active', 'true');
    await nativeKey(desk, 'W');
    await expect(incoming).toHaveCount(0);
  }
});

test('top and bottom splits remain half height even in a horizontal outer quarter', async ({ desk }) => {
  const { page } = desk;
  const name = 'Vertical split.whiteboard';
  await desk.create('Original', 300, 220);
  await desk.save(name);
  const main = page.locator('[data-pane-id="main"]');
  const incoming = page.locator('[data-pane-id]:not([data-pane-id="main"])');
  const hint = dropHint(page);

  for (const [x, y, side] of [[.08, .18, 'top'], [.92, .82, 'bottom']] as const) {
    const release = await holdCurrentPaneSplit(desk, name, main, x, y);
    await expect(hint).toHaveAttribute('data-drop-side', side);
    await expect(hint).toHaveAttribute('data-legal', 'true');
    const preview = (await hint.boundingBox())!;
    await release();
    await expect(incoming).toBeVisible();
    await expect.poll(() => incoming.boundingBox()).toEqual(preview);
    const span = (await main.boundingBox())!.height + preview.height;
    expect(Math.abs(preview.height - Math.max(paneMinHeight, span * .5))).toBeLessThanOrEqual(1);
    await nativeKey(desk, 'W');
    await expect(incoming).toHaveCount(0);
  }
});

test('moving an existing pane previews its quarter width after the source slot collapses', async ({ desk }) => {
  const { page } = desk;
  const name = 'Move quarter.whiteboard';
  await desk.create('Original', 300, 220);
  await desk.save(name);
  const main = page.locator('[data-pane-id="main"]');
  const other = page.locator('[data-pane-id]:not([data-pane-id="main"])');
  const hint = dropHint(page);
  const width = (await main.boundingBox())!.width;
  const add = await holdCurrentPaneSplit(desk, name, main, .64, .5);
  await expect(hint).toHaveAttribute('data-drop-side', 'right');
  await add();
  await expect(other).toBeVisible();
  const id = await other.getAttribute('data-pane-id');
  const source = page.locator(`[data-pane-id="${id}"]`);
  const release = await holdDrag(page, await interior(source.locator('.pane-caption')), await interior(main, .15, .5));
  await expect(hint).toHaveAttribute('data-drop-side', 'left');
  await expect(hint).toHaveAttribute('data-legal', 'true');
  const preview = (await hint.boundingBox())!;
  expect(Math.abs(preview.width - Math.max(paneMinWidth, (width - 1) * .25))).toBeLessThanOrEqual(1);
  await release();
  await expect(hint).toHaveCount(0);
  await expect(source).toHaveAttribute('data-active', 'true');
  await expect.poll(() => source.boundingBox()).toEqual(preview);
  expect((await main.boundingBox())!.x).toBeGreaterThan(preview.x);
});

for (const count of [3,4]) test(`replacement preview accounts for scroll and reveal when a ${count}-pane narrow layout collapses`, async ({ desk }) => {
  const { page } = desk;
  await desk.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setBounds({ width: 640, height: 600 }));
  await desk.create('Keep this board', 270, 220);
  const name = 'Narrow replacement.whiteboard';
  await desk.save(name);
  const main = page.locator('[data-pane-id="main"]');
  const ids = ['main'];
  for (let index=1;index<count;index++) {
    const target = page.locator(`[data-pane-id="${ids[index-1]}"]`);
    await target.evaluate(element => element.scrollIntoView({block:'nearest',inline:'end'}));
    const drop = await holdCurrentPaneSplit(desk, name, target, .85, .5);
    await drop();
    await expect(page.locator('[data-pane-id]')).toHaveCount(index+1);
    ids.push((await page.locator('[data-pane-id][data-active="true"]').getAttribute('data-pane-id'))!);
  }
  const sourceId = ids[2];
  const source = page.locator(`[data-pane-id="${sourceId}"]`);
  const stage = page.locator('[data-pane-stage]');
  await stage.evaluate(element => { element.scrollLeft = 120; });
  await expect.poll(() => stage.evaluate(element => element.scrollLeft)).toBeGreaterThan(0);
  const release = await holdDrag(page, await interior(source.locator('.pane-caption')), await interior(main, .5, .5));
  const hint = dropHint(page);
  await expect(hint).toHaveAttribute('data-drop-side', 'replace');
  const preview = (await hint.boundingBox())!;
  await release();
  await expect(main).toHaveCount(0);
  await expect(page.locator(`[data-pane-id="${ids[1]}"]`)).toBeVisible();
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  await expect.poll(() => source.boundingBox()).toEqual(preview);
  if (count===3) await expect.poll(() => stage.evaluate(element => element.scrollLeft)).toBe(0);
});
