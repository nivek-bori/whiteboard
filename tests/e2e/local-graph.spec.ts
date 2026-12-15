import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test, expect, type Desktop } from './desktop';
import { nativeKey } from './settings-helpers';

async function placeLocalGraph(desk: Desktop) {
  const { page } = desk;
  await nativeKey(desk, 'L');
  const placement = page.locator('.pane-placement');
  await expect(placement).toBeVisible();
  const board = page.locator('[data-pane-id="main"]');
  const bounds = await board.boundingBox();
  if (!bounds) throw new Error('Main pane is not visible');
  await page.mouse.move(bounds.x + bounds.width * .85, bounds.y + bounds.height / 2);
  const right = page.locator('.pane-drop-half[data-drop-side="right"]');
  await expect(right).toBeVisible();
  await page.mouse.click(bounds.x + bounds.width * .85, bounds.y + bounds.height / 2);
}

test('tree nodes and arrows open a one-hop graph; the contextual tool follows selection', async({desk})=>{
  const {page} = desk;
  const ids = ['a','b','c','d','other'];
  const file = join(desk.dir,'chain.whiteboard');
  await writeFile(file, JSON.stringify({schemaVersion:1, boxes:Object.fromEntries(ids.map((id,i)=>[id,{text:id,x:120+i*70,y:180}])),
    arrows:{ab:{from:'a',to:'b'},bc:{from:'b',to:'c'},cd:{from:'c',to:'d'}},trees:{group:{x:200,y:120,members:ids.slice(0,4)}}}));
  await desk.open(file);
  const pane = page.getByRole('complementary',{name:'Local graph'});
  await page.locator('[data-box-id="b"]').click();
  await placeLocalGraph(desk);
  await expect(pane).toBeVisible();
  await expect(pane.locator('[data-local-node="b"]')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(pane.locator('[data-local-node]')).toHaveCount(3);
  await expect(pane.locator('[data-local-arrow]')).toHaveCount(2);
  const divider = page.getByRole('separator', { name: 'Resize left and right panes' });
  await expect(divider).toBeVisible();
  const beforeWidth = await pane.evaluate(el => el.getBoundingClientRect().width);
  await divider.focus(); await page.keyboard.press('ArrowLeft');
  await expect.poll(() => pane.evaluate(el => el.getBoundingClientRect().width)).toBeGreaterThan(beforeWidth);
  await pane.focus(); await nativeKey(desk, 'W'); await expect(pane).toHaveCount(0);
  const midpoint = await page.locator('[data-arrow-id="bc"]').evaluate(el=>{
    const path=el as SVGPathElement, p=path.getPointAtLength(path.getTotalLength()*.35).matrixTransform(path.getScreenCTM()!);
    return {x:p.x,y:p.y};
  });
  await page.mouse.click(midpoint.x,midpoint.y);
  await placeLocalGraph(desk);
  await expect(pane.locator('[data-local-arrow="bc"]')).toHaveAttribute('data-active','true');
  await expect(pane.locator('[data-local-node]')).toHaveCount(4);
  await page.locator('[data-pane-id="main"] .wb-canvas-shell').click({ position: { x: 10, y: 10 } });
  await expect(pane).toBeVisible();
  await expect(pane.getByRole('status')).toHaveText('Select an object on the board to see its local graph.');
  await expect(pane.locator('[data-local-node]')).toHaveCount(0);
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
  await placeLocalGraph(desk);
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
