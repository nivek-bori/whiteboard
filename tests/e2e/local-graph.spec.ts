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

test('zoom commands follow keyboard focus between the local graph and board', async ({ desk }) => {
  const { page } = desk;
  const file = join(desk.dir, 'chain.whiteboard');
  await writeFile(file, JSON.stringify({
    schemaVersion: 1,
    boxes: { a: { text: 'First', x: 0, y: 0 }, b: { text: 'Last', x: 0, y: 140 } },
    arrows: { edge: { from: 'a', to: 'b' } },
    trees: { group: { x: 250, y: 210, members: ['a', 'b'] } },
  }));
  await desk.open(file);
  await desk.box('First').click();
  await nativeKey(desk, 'L');
  const pane = page.getByRole('complementary', {name:'Local graph'});
  const percent = pane.locator('output');
  const zoom = page.getByRole('button', { name: /^Zoom \d+%$/ });
  const before = await zoom.getAttribute('aria-label');
  await pane.locator('[data-local-node="b"]').click();
  await nativeKey(desk, '-');
  await expect(percent).toHaveText('80%');
  await expect(zoom).toHaveAttribute('aria-label', before!);
  await nativeKey(desk, '=');
  await expect(percent).toHaveText('100%');
  await pane.locator('.local-graph-scroll').click({position: {x: 8, y: 8}});
  await nativeKey(desk, '=', true);
  await expect(percent).toHaveText('125%');
  await pane.getByRole('button', {name:'Zoom local graph out'}).click();
  await expect(percent).toHaveText('100%');
  await page.getByTestId('canvas').focus();
  await nativeKey(desk, '-');
  await expect(zoom).not.toHaveAttribute('aria-label', before!);
  await expect(percent).toHaveText('100%');
});
