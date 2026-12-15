import { copyFile, readFile } from 'node:fs/promises';
import path from 'node:path';
import { test, expect, disk, type Desktop } from './desktop';
import { openSettings, nativeKey } from './settings-helpers';
import { withRelaunchedProfile, nativeAppearance } from './appearance-helper';

const positions = (desk: Desktop) => desk.boxes.evaluateAll(nodes => nodes.map(node => {
  const box = node as HTMLElement;
  return { id:box.dataset.boxId, x:box.style.left, y:box.style.top, width:box.style.width, height:box.style.height };
}));

test('Physics settles measured labels, survives relaunch and preserves the live file', async ({desk}, info) => {
  const file = path.join(desk.dir, 'Physics.whiteboard');
  await copyFile(path.resolve('examples/field-study.whiteboard'),file);
  const original = await readFile(file, 'utf8'), board = await disk(file);
  await nativeAppearance(desk.app, 'dark');
  await desk.open(file);
  await expect(desk.boxes).toHaveCount(Object.keys(board.boxes).length);
  await desk.page.evaluate(async()=>{ await document.fonts.ready; });
  const ranked = await positions(desk);
  const settings = await openSettings(desk);
  const engine = settings.getByRole('combobox', {name:'Layout engine'});
  await expect(engine).toHaveValue('ranked');
  await engine.selectOption('physics');
  await expect(settings.getByRole('group', {name:'Tree layout'})).toHaveAttribute('aria-busy','false');
  await desk.page.screenshot({path:info.outputPath('engine.png')});
  await settings.getByRole('button',{name:'Done'}).click();
  await expect.poll(()=>positions(desk)).not.toEqual(ranked);
  const solved = await positions(desk);
  expect(solved.map(({x,...rest}) => rest)).toEqual(ranked.map(({x,...rest})=>rest));
  await expect(desk.arrows).toHaveCount(Object.keys(board.arrows).length);
  await desk.page.screenshot({path:info.outputPath('physics-board.png')});
  await desk.boxes.first().click();
  await nativeKey(desk,'L');
  await expect(desk.page.locator('[data-local-node]').first()).toBeVisible();
  await nativeKey(desk,'L');
  await expect(desk.page.locator('[data-local-node]')).toHaveCount(0);
  const adjust = await openSettings(desk);
  await adjust.getByRole('slider',{name:'Node spacing'}).fill('1.25');
  await expect(adjust.getByRole('group', {name:'Node spacing'})).toHaveAttribute('aria-busy','false');
  await adjust.getByRole('slider',{name:'Tree layout blend'}).fill('50');
  await expect(adjust.getByRole('group', {name:'Tree layout'})).toHaveAttribute('aria-busy','false');
  await expect(engine).toHaveValue('physics');
  await adjust.getByRole('button',{name:'Done'}).click();
  await expect.poll(()=>positions(desk)).not.toEqual(solved);
  const adjusted = await positions(desk);
  expect(await readFile(file,'utf8')).toBe(original);
  await withRelaunchedProfile(desk,async reopened=>{
    await reopened.open(file);
    await expect.poll(()=>positions(reopened)).toEqual(adjusted);
    const settings = await openSettings(reopened);
    await expect(settings.getByRole('combobox',{name:'Layout engine'})).toHaveValue('physics');
    await expect(settings.getByRole('slider',{name:'Node spacing'})).toHaveValue('1.25');
    await expect(settings.getByRole('slider',{name:'Tree layout blend'})).toHaveValue('50');
  });
  expect(await readFile(file,'utf8')).toBe(original);
});
