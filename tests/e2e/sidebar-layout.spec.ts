import { copyFile } from 'node:fs/promises';
import path from 'node:path';
import { test, expect } from './desktop';
import { nativeKey } from './settings-helpers';

test('resizes the graph and keeps controls and popups inside the remaining board', async({desk})=>{
  const {page}=desk, file=path.join(desk.dir,'Panel layout.whiteboard');
  await copyFile(path.resolve('examples/research-tree.whiteboard'),file);
  await desk.open(file);
  await page.locator('[data-box-id="evidence"]').click();
  await nativeKey(desk,'L');
  const graph=page.getByRole('complementary',{name:'Local graph'});
  const divider=graph.getByRole('separator');
  const before=(await graph.boundingBox())!;
  await divider.focus(); await divider.press('ArrowLeft');
  await expect.poll(async()=>(await graph.boundingBox())!.width).toBeGreaterThan(before.width);
  await page.getByRole('button',{name:'Show Chat Sidebar'}).click();
  const chat=page.getByRole('complementary',{name:'Chat'});
  const board=(await page.getByTestId('canvas').boundingBox())!;
  const pane=(await graph.boundingBox())!,side=(await chat.boundingBox())!;
  await expect.poll(async()=>{
    const selected=(await page.locator('[data-box-id="evidence"]').boundingBox())!;
    return selected.x>=board.x && selected.x+selected.width<=board.x+board.width;
  }).toBe(true);
  expect(board.x+board.width).toBeCloseTo(pane.x,0);expect(side.x - pane.x - pane.width).toBeCloseTo(1,0);
  const inspector=(await page.getByRole('complementary',{name:'Selection style'}).boundingBox())!;
  expect(inspector.x+inspector.width).toBeCloseTo(board.x+board.width-14,0);
  await nativeKey(desk,'/');
  const picker=page.getByRole('dialog',{name:'Choose model'});
  const modal=(await picker.boundingBox())!;
  expect(modal.x+modal.width/2).toBeCloseTo(board.x+board.width/2,0);
  await page.keyboard.press('Escape'); await chat.getByRole('button',{name:'Close Chat'}).click();
  await nativeKey(desk,'H',true);
  const hist=page.getByRole('complementary',{name:'Version History'});
  const restore=(await hist.getByRole('button',{name:'Restore Version'}).boundingBox())!;
  expect(restore.y+restore.height).toBeGreaterThan((await hist.boundingBox())!.height-30);
});
