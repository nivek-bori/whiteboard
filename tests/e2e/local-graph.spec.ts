import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test, expect, interior, type Desktop } from './desktop';
import { expectedDetentScale, sendWheel } from './navigation-helpers';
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
  const boardNode = page.locator('[data-box-id="b"]');
  await boardNode.click();
  await expect(boardNode).toHaveAttribute('data-selection', 'true');
  await page.getByTestId('canvas').click({ position: { x: 20, y: 80 } });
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
  }));
  await desk.open(file);
  await desk.box('First').click();
  await placeLocalGraph(desk);
  const pane = page.getByRole('complementary', {name:'Local graph'});
  const percent = pane.locator('output');
  const zoom = page.getByRole('button', { name: /^Zoom \d+%$/ });
  // Establish the camera after the first split has applied its viewport fit.
  await zoom.click();
  await page.getByRole('button', { name: 'Fit', exact: true }).click();
  await expect(zoom).toHaveAttribute('aria-label', 'Zoom 150%');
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

test('graph wheel zooms around the pointer, precise wheel scrolls and middle-pan leaves selection alone', async ({ desk }) => {
  const { page } = desk;
  const file = join(desk.dir, 'Navigation graph.whiteboard');
  await writeFile(file, JSON.stringify({
    schemaVersion: 1,
    boxes: { a: { text: 'First', x: 0, y: 0 }, b: { text: 'Last', x: 0, y: 140 } },
    arrows: { edge: { from: 'a', to: 'b' } },
  }));
  await desk.open(file);
  await desk.box('First').click();
  await placeLocalGraph(desk);
  const pane = page.getByRole('complementary', { name: 'Local graph' });
  const graph = pane.getByLabel('Graph viewport');
  const firstGraphNode = pane.locator('[data-local-node="a"]');
  const lastGraphNode = pane.locator('[data-local-node="b"]');
  await expect(firstGraphNode).toHaveAttribute('data-active', 'true');
  await expect(lastGraphNode).toHaveAttribute('data-active', 'false');
  const percent = pane.locator('output');
  const point = await interior(graph);
  const worldPoint = () => graph.locator('svg').evaluate((element, point) => {
    const matrix = (element as SVGSVGElement).getScreenCTM()!;
    const { x, y } = new DOMPoint(point.x, point.y).matrixTransform(matrix.inverse());
    return { x, y };
  }, { x: Math.round(point.x), y: Math.round(point.y) });
  const initial = await worldPoint();
  await sendWheel(desk, point, { dy: -40, precise: false, modifiers: ['shift', 'alt', 'meta'] });
  await expect(percent).toHaveText('105%');
  const zoomed = await worldPoint();
  expect(Math.abs(zoomed.x - initial.x)).toBeLessThan(1.5);
  expect(Math.abs(zoomed.y - initial.y)).toBeLessThan(1.5);

  const scrollTop = () => graph.evaluate(el => el.scrollTop);
  await graph.evaluate(el => { el.scrollTop = 0; });
  const beforeScroll = await scrollTop();
  await sendWheel(desk, point, { dx: 2, dy: 12, precise: true, modifiers: ['shift', 'alt', 'meta'] });
  await expect.poll(scrollTop).toBeGreaterThan(beforeScroll);
  await expect(percent).toHaveText('105%');

  const beforeMiddle = await scrollTop();
  await page.mouse.move(point.x, point.y);
  await page.mouse.down({ button: 'middle' });
  try { await page.mouse.move(point.x, point.y + 14); }
  finally { await page.mouse.up({ button: 'middle' }); }
  await expect.poll(scrollTop).toBeLessThan(beforeMiddle);
  const graphScale = () => graph.locator('svg').evaluate(el => Number.parseFloat((el as SVGSVGElement).style.width) / 100);
  await sendWheel(desk, point, { dy: -31, precise: true, modifiers: ['control', 'shift'] });
  await expect.poll(graphScale).toBeCloseTo(expectedDetentScale(1, 1) * Math.exp(.31 * 1.15), 4);
  await expect(firstGraphNode).toHaveAttribute('data-active', 'true');
  await expect(lastGraphNode).toHaveAttribute('data-active', 'false');
  await expect(desk.box('First')).not.toHaveAttribute('data-selection', 'true');
  await expect(desk.box('Last')).not.toHaveAttribute('data-selection', 'true');
});

test('objects outside trees open a one-hop graph laid out in rows', async ({ desk }) => {
  const { page } = desk;
  const file = join(desk.dir, 'free.whiteboard');
  await writeFile(file, JSON.stringify({
    schemaVersion: 1,
    boxes: { a: { text: 'A', x: 60, y: 140 }, b: { text: 'B', x: 160, y: 140 },
      c: { text: 'C', x: 260, y: 140 }, d: { text: 'D', x: 360, y: 140 } },
    arrows: { ab: { from: 'a', to: 'b' }, bc: { from: 'b', to: 'c' }, cd: { from: 'c', to: 'd' } },
  }));
  await desk.open(file);
  const pane = page.getByRole('complementary', { name: 'Local graph' });
  await page.locator('[data-box-id="b"]').click();
  await expect(page.getByRole('button', { name: 'Local graph', exact: true })).toBeVisible();
  await placeLocalGraph(desk);
  await expect(pane.locator('[data-local-node]')).toHaveCount(3);
  await expect(pane.locator('[data-local-arrow]')).toHaveCount(2);
  const rects = Object.fromEntries(await Promise.all(['a', 'b', 'c'].map(async id =>
    [id, (await pane.locator(`[data-local-node="${id}"]`).boundingBox())!] as const)));
  expect(rects.a.y + rects.a.height).toBeLessThan(rects.b.y);
  expect(rects.b.y + rects.b.height).toBeLessThan(rects.c.y);
  await page.locator('[data-box-id="d"]').click();
  await expect(pane.locator('[data-local-node]')).toHaveCount(2);
  await page.locator('[data-pane-id="main"] .wb-canvas-shell').click({ position: { x: 10, y: 10 } });
  await expect(pane.getByRole('status')).toHaveText('Select an object on the board to see its local graph.');
});

test('a free box linked to a tree member joins that member’s partial tree in the graph', async ({ desk }) => {
  const { page } = desk;
  const file = join(desk.dir, 'mixed.whiteboard');
  await writeFile(file, JSON.stringify({
    schemaVersion: 1,
    boxes: { root: { text: 'Root', x: 260, y: 160 }, child: { text: 'Child', x: 260, y: 260 }, loose: { text: 'Loose', x: 60, y: 160 } },
    arrows: { rc: { from: 'root', to: 'child' }, lr: { from: 'loose', to: 'root' } },
    trees: { group: { x: 260, y: 160, members: ['root', 'child'] } },
  }));
  await desk.open(file);
  const pane = page.getByRole('complementary', { name: 'Local graph' });
  await page.locator('[data-box-id="loose"]').click();
  await placeLocalGraph(desk);
  await expect(pane.locator('[data-local-node]')).toHaveCount(2);
  await expect(pane.locator('[data-local-node="loose"]')).toHaveAttribute('data-active', 'true');
  await expect(pane.locator('[data-local-arrow="lr"]')).toHaveCount(1);
  const loose = (await pane.locator('[data-local-node="loose"]').boundingBox())!;
  const root = (await pane.locator('[data-local-node="root"]').boundingBox())!;
  expect(loose.y + loose.height).toBeLessThan(root.y);
  await page.locator('[data-box-id="root"]').click();
  await expect(pane.locator('[data-local-node]')).toHaveCount(3);
  await expect(pane.locator('[data-local-arrow]')).toHaveCount(2);
});
