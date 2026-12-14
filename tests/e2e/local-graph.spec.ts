import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test, expect } from './desktop';
import { nativeKey } from './settings-helpers';

test('tree nodes and arrows open a one-hop graph; the contextual tool follows selection', async({desk})=>{
  const {page} = desk;
  const ids = ['a','b','c','d','other'];
  const file = join(desk.dir,'chain.whiteboard');
  await writeFile(file, JSON.stringify({schemaVersion:1, boxes:Object.fromEntries(ids.map((id,i)=>[id,{text:id,x:120+i*70,y:180}])),
    arrows:{ab:{from:'a',to:'b'},bc:{from:'b',to:'c'},cd:{from:'c',to:'d'}},trees:{group:{x:200,y:120,members:ids.slice(0,4)}}}));
  await desk.open(file);
  const pane = page.getByRole('complementary',{name:'Local graph'});
  const toggle = page.getByRole('button',{name:'Local graph',exact:true});
  await expect(toggle).toHaveCount(0);
  await page.locator('[data-box-id="b"]').click();
  await expect(pane).toHaveCount(0); await nativeKey(desk,'L');
  await expect(pane).toBeVisible();
  await expect(pane.locator('[data-local-node="b"]')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(pane.locator('[data-local-node]')).toHaveCount(3);
  await expect(pane.locator('[data-local-arrow]')).toHaveCount(2);
  await nativeKey(desk,'L'); await expect(pane).toHaveCount(0);
  await toggle.click(); await expect(pane).toBeVisible();
  await pane.getByRole('button',{name:'Close local graph'}).click();
  const midpoint = await page.locator('[data-arrow-id="bc"]').evaluate(el=>{
    const path=el as SVGPathElement, p=path.getPointAtLength(path.getTotalLength()*.35).matrixTransform(path.getScreenCTM()!);
    return {x:p.x,y:p.y};
  });
  await page.mouse.click(midpoint.x,midpoint.y);
  await nativeKey(desk,'L');
  await expect(pane.locator('[data-local-arrow="bc"]')).toHaveAttribute('data-active','true');
  await expect(pane.locator('[data-local-node]')).toHaveCount(4);
  await page.mouse.click(100,60);
  await expect(pane).toBeVisible(); await expect(pane.locator('[data-local-node]')).toHaveCount(0);
  await nativeKey(desk,'L'); await expect(toggle).toHaveCount(0);
});

test('Cmd-I anchors the selected substring, follows edits and reopens the same conversation',async({desk})=>{
  const {page}=desk;
  await desk.create('the red balloon',180,160);
  const file=await desk.save();
  const box=desk.box('the red balloon');
  await box.dblclick();
  await desk.draft.evaluate(el=>(el as HTMLTextAreaElement).setSelectionRange(4,7));
  await nativeKey(desk,'I');
  const popup=page.getByRole('dialog',{name:'Selection chat'});
  await expect(popup).toBeVisible();
  await expect(page.locator('[data-text-highlight]')).toHaveText('red');
  await page.mouse.click(90,90);
  await expect(popup).toHaveCount(0);
  await box.dblclick();
  await desk.draft.press('Home'); await page.keyboard.insertText('Look at ');
  await desk.draft.press('Meta+Enter');
  await expect(page.locator('[data-text-highlight]')).toHaveText('red');
  await desk.menu('New');
  await desk.open(file);
  await expect(page.locator('[data-text-highlight]')).toHaveText('red');
  await desk.box('Look at the red balloon').click();
  await expect(popup).toBeVisible();
});
