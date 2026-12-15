import { copyFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { expect, test, interior, type Desktop } from './desktop';
import { nativeKey, configureFixtureCodex } from './settings-helpers';
import type { Locator } from 'playwright';

async function centered(title:Locator, host:Locator) {
  await expect.poll(async()=>{
    const a=(await title.boundingBox())!, b=(await host.boundingBox())!;
    return Math.abs(a.x+a.width/2 - b.x-b.width/2);
  }).toBeLessThan(1);
}

async function movePane(d:Desktop, source:Locator, target:Locator, cancel=false) {
  const {page}=d;
  const start=await interior(source.locator('.pane-caption'));
  const end=await interior(target,.5,.2);
  await page.mouse.move(start.x,start.y);
  await page.mouse.down();
  await page.mouse.move(end.x,end.y,{steps:8});
  await expect(page.locator('.pane-drop-half')).toHaveAttribute('data-drop-side','top');
  if (cancel) await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(page.locator('.pane-drop-half')).toHaveCount(0);
}

test('placement, title drag, cancellation, and focused close keep the conversation alive', async({desk:d},info)=>{
  const {page}=d;
  await d.create('Start here',325,220);
  await d.save('Map.whiteboard');
  await configureFixtureCodex(d);
  const board=page.locator('[data-pane-id="main"]');
  const chat=page.locator('[data-pane-id][data-kind=chat]');
  const title=page.locator('.wb-workspace-filename');
  await expect(title).toHaveText('Map.whiteboard');
  await centered(title,page.locator('.workspace-root'));
  await nativeKey(d,'J',true);
  const overlay=page.locator('.pane-placement');
  await expect(overlay).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(overlay).toHaveCount(0);
  await expect(page.locator('[data-pane-id]')).toHaveCount(1);
  await page.getByRole('button',{name:'Open Chat'}).click();
  await expect(overlay).toBeVisible();
  const pos=await interior(board,.15,.5);
  await page.mouse.move(pos.x,pos.y);
  await expect(page.locator('.pane-drop-half')).toHaveAttribute('data-drop-side','left');
  await page.mouse.click(pos.x,pos.y);
  await expect(chat).toBeVisible();
  await expect(chat.locator('.pane-caption')).toHaveText('Chat · Map.whiteboard');
  await expect(board.locator('.pane-caption')).toHaveText('Map.whiteboard');
  await expect(title).toHaveCount(0);
  await expect(page.locator('[data-close-pane], .close-pane, [aria-label="Close Chat"], [aria-label="Close local graph"]')).toHaveCount(0);
  for (const pane of [board,chat]) await centered(pane.locator('.pane-caption span'),pane);
  const text=chat.getByRole('textbox',{name:'Message'});
  await text.fill('Unsent question');
  const id=await chat.getAttribute('data-pane-id');
  await movePane(d,chat,board,true);
  await expect(page.locator('.pane-divider')).toHaveAttribute('aria-orientation','vertical');
  await movePane(d,chat,board);
  await expect(page.locator('.pane-divider')).toHaveAttribute('aria-orientation','horizontal');
  await expect(chat).toHaveAttribute('data-pane-id',id!);
  await expect(text).toHaveValue('Unsent question');
  await page.screenshot({path:info.outputPath('moved-chat.png')});
  await text.focus();
  await nativeKey(d,'W');
  await expect(chat).toHaveCount(0);
  await expect(title).toHaveText('Map.whiteboard');
  await nativeKey(d,'J',true);
  await expect(overlay).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(text).toHaveValue('Unsent question');
  await board.getByTestId('canvas').focus();
  await d.menu('Close Pane');
  await expect(board).toHaveCount(0);
  await expect(title).toHaveText('Chat · Map.whiteboard');
  await expect(text).toHaveValue('Unsent question');
  await nativeKey(d,'K');
  await page.getByRole('combobox',{name:'Search whiteboards'}).press('Enter');
  await expect(d.boxes).toHaveText('Start here');
  await expect(title).toHaveText('Map.whiteboard');
});

test('closing the last pane respects the native unsaved document veto',async({desk:d})=>{
  await d.create('Do not discard',300,240);
  await d.app.evaluate(({dialog})=>{
    dialog.showMessageBox=async()=>{
      Object.assign(globalThis,{prompted:true});
      return {response:2,checkboxChecked:false};
    };
  });
  await nativeKey(d,'W');
  await expect.poll(()=>d.app.evaluate(()=>Reflect.get(globalThis,'prompted'))).toBe(true);
  await expect(d.boxes).toHaveText('Do not discard');
});

test('the graph button can place a graph below Chat and keep it live after the board closes',async({desk:d},info)=>{
  const {page}=d;
  const file=join(d.dir,'Research.whiteboard');
  await copyFile(resolve('examples/research-tree.whiteboard'),file);
  await d.open(file);
  const board=page.locator('[data-pane-id=main]');
  const graphTool=board.getByRole('button',{name:'Local graph',exact:true});
  await expect(graphTool).toHaveCount(0);
  await board.locator('[data-box-id=evidence]').click();
  await expect(graphTool).toBeVisible();
  await nativeKey(d,'J',true);
  await expect(page.locator('.pane-placement')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  const chat=page.locator('[data-pane-id][data-kind=chat]');
  await expect(chat).toBeVisible();
  await graphTool.click();
  await expect(page.locator('.pane-placement')).toBeVisible();
  const pos=await interior(chat,.5,.85);
  await page.mouse.move(pos.x,pos.y);
  const hint=page.locator('[data-drop-side=bottom]');
  await expect(hint).toBeVisible();
  const preview=(await hint.boundingBox())!;
  await page.mouse.click(pos.x,pos.y);
  const graph=page.locator('[data-pane-id][data-kind=graph]');
  await expect(graph.locator('.pane-caption')).toHaveText('Local graph · Research.whiteboard');
  await centered(graph.locator('.pane-caption span'),graph);
  const actual=(await graph.boundingBox())!;
  expect(actual).toEqual(preview);
  await expect(graph.locator('[data-local-node=evidence]')).toHaveAttribute('data-active','true');
  await page.screenshot({path:info.outputPath('graph-and-chat.png')});
  await board.locator('.pane-caption').click();
  await nativeKey(d,'W');
  await expect(board).toHaveCount(0);
  await graph.locator('[data-local-node]:not([data-active=true])').first().click();
  await expect(graph.locator('[data-local-node=evidence]')).toHaveAttribute('data-active','false');
  await nativeKey(d,'W');
  await expect(page.locator('.wb-workspace-filename')).toHaveText('Chat · Research.whiteboard');
});
