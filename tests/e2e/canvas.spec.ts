import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Page } from 'playwright';
import { test, expect, interior, drag, disk, type Desktop } from './desktop';
import { nativeKey } from './settings-helpers';
import { editorText } from './text-editor-helpers';

test('blank board → directed border-bound arrow → file; four visual states', async ({desk}, info) => {
  const {page} = desk;
  await mkdir(info.outputDir, {recursive:true});
  await page.screenshot({path:info.outputPath('01-blank.png')});
  await desk.create('Question', 180, 150);
  await desk.create('Evidence', 540, 300);
  await page.screenshot({path:info.outputPath('02-selected.png')});
  await desk.tool('a');
  await expect(page.getByRole('button',{name:'Arrow',exact:true})).toHaveAttribute('aria-pressed','true');
  const source = await interior(desk.box('Evidence'),0.23,0.8);
  const target = await interior(desk.box('Question'),0.88,0.32);
  await page.mouse.move(source.x,source.y);
  await page.mouse.down();
  await page.mouse.move(target.x,target.y,{steps:8});
  await page.screenshot({path:info.outputPath('03-target.png')});
  await page.mouse.up();
  await expect(desk.arrows).toHaveCount(1);
  await expect(page.getByRole('button',{name:'Arrow',exact:true})).toHaveAttribute('aria-pressed','true');
  await desk.tool('v');
  await page.mouse.click(110,450);
  await page.screenshot({path:info.outputPath('04-idle.png')});
  const file = await desk.save();
  const board = await disk(file);
  expect(Object.keys(board.boxes)).toHaveLength(2);
  const [edge]=Object.values(board.arrows);
  expect([board.boxes[edge.from].text,board.boxes[edge.to].text]).toEqual(['Evidence','Question']);
  const saved = board.boxes[edge.to];
  await drag(page,target,{x:target.x+80,y:target.y-25});
  await expect.poll(async()=> (await disk(file)).boxes[edge.to].x).toBeCloseTo(saved.x+80);
  await page.keyboard.press('Meta+z');
  await expect.poll(async()=> (await disk(file)).boxes[edge.to].x).toBeCloseTo(saved.x);
  expect((await disk(file)).arrows).toEqual(board.arrows);
});

test('chain deletion and undo restore original identities; cancelled connections and moves leave no history', async({desk}, info) => {
  const {page}=desk;
  await desk.create('First',130,120);
  await desk.create('Middle',410,225);
  await desk.create('Last',670,390);
  const first=await interior(desk.box('First')), mid=await interior(desk.box('Middle')), last=await interior(desk.box('Last'));
  await desk.tool('a');
  await drag(page,first,mid);
  await drag(page,mid,last);
  await expect(desk.arrows).toHaveCount(2);
  const file=await desk.save();
  const chain=await disk(file);
  await drag(page,mid,last);
  await drag(page,mid,{x:85,y:360});
  await page.mouse.move(mid.x,mid.y); await page.mouse.down(); await page.mouse.move(first.x,first.y); await desk.tool('Escape'); await page.mouse.up();
  await desk.tool('v');
  await page.mouse.move(mid.x,mid.y); await page.mouse.down(); await page.mouse.move(mid.x+45,mid.y+80); await desk.tool('Escape'); await page.mouse.up();
  await page.mouse.click(mid.x,mid.y); await desk.tool('Backspace');
  await expect(desk.boxes).toHaveCount(2); await expect(desk.arrows).toHaveCount(0);
  await desk.tool('Meta+z');
  await expect(desk.arrows).toHaveCount(2);
  await desk.menu('Save');
  await expect.poll(()=>disk(file)).toEqual(chain);
  await page.screenshot({path:info.outputPath('restored-chain.png')});
  await desk.tool('Meta+Shift+z');
  await expect(desk.boxes).toHaveCount(2); await expect(desk.arrows).toHaveCount(0);
  await desk.tool('Meta+z'); await desk.tool('Meta+z');
  await expect(desk.arrows).toHaveCount(1);
});

test('editing, IME, text undo, trailing lines, pan/zoom and fixed width', async({desk}) => {
  const {page}=desk;
  await desk.tool('v');
  await page.getByTestId('canvas').dispatchEvent('wheel', {deltaX:-80,deltaY:-30,bubbles:true,cancelable:true});
  const canvas=page.getByTestId('canvas');
  await canvas.dispatchEvent('wheel',{deltaY:-Math.log(2)*100/1.15,ctrlKey:true,clientX:400,clientY:240,bubbles:true,cancelable:true});
  await expect(page.getByRole('button',{name:/^Zoom \d+%$/})).toHaveAccessibleName('Zoom 200%');
  await desk.tool('t');
  await drag(page,{x:460,y:210},{x:300,y:215});
  await expect(desk.draft).toBeFocused();
  await desk.draft.pressSequentially('ath');
  await expect.poll(() => editorText(desk.draft)).toBe('ath');
  await desk.tool('Meta+z');
  await expect.poll(() => editorText(desk.draft)).not.toBe('ath');
  const cdp=await page.context().newCDPSession(page);
  await cdp.send('Input.imeSetComposition',{text:'日本',selectionStart:2,selectionEnd:2});
  await cdp.send('Input.insertText',{text:'日本'});
  await expect.poll(() => editorText(desk.draft)).toMatch(/日本/);
  await desk.draft.fill('日本 🖊\ntrailing\n');
  await desk.tool('Meta+Enter');
  await expect(desk.boxes).toHaveCount(1);
  const file=await desk.save(); const before=await disk(file);
  const box=Object.values(before.boxes)[0];
  expect(box.text).toBe('日本 🖊\ntrailing\n');
  expect(box.width).toBeGreaterThanOrEqual(16);
  await page.mouse.dblclick(70,80); await desk.draft.fill('   '); await desk.tool('Escape');
  await expect(desk.boxes).toHaveCount(1);
  await desk.open(file);
  await expect(desk.boxes).toHaveCount(1);
  expect(await disk(file)).toEqual(before);
});

test('rendered arrow endpoints stay on box borders through text reflow, resize and crossover',async({desk}, info)=>{
  const {page}=desk;
  await desk.create('Alpha',150,120);
  await desk.create('Beta',490,270);
  const alpha=desk.box('Alpha'), beta=desk.box('Beta');
  await desk.tool('a'); await drag(page,await interior(alpha),await interior(beta));
  await desk.tool('v');
  const file=await desk.save(); const graph=await disk(file);
  const [edge]=Object.values(graph.arrows);
  async function checkBorders(stage: string, route: 'direct' | 'bent' = 'direct') {
    await expect(async () => {
      const { commands, residual } = await desk.arrows.evaluate((node, {from,to,route})=>{
        const source=document.querySelector('[data-box-id="'+from+'"]')!.getBoundingClientRect();
        const target=document.querySelector('[data-box-id="'+to+'"]')!.getBoundingClientRect();
        const path=node as SVGPathElement;
        const shaft=path.getAttribute('d')!.split('M',2)[1];
        const numbers=shaft.match(/-?(?:\d*\.)?\d+(?:e[+-]?\d+)?/gi)!.map(Number);
        const [startX,startY]=numbers;
        const [endX,endY]=numbers.slice(-2);
        const matrix=path.getScreenCTM()!;
        const endpoints=[new DOMPoint(startX,startY),new DOMPoint(endX,endY)].map(p=>p.matrixTransform(matrix));
        const ax=source.x+source.width/2,ay=source.y+source.height/2;
        const dx=target.x+target.width/2-ax, dy=target.y+target.height/2-ay;
        const residual=Math.max(...endpoints.flatMap((p,i)=>{
          const r=[source,target][i];
          const border=Math.min(Math.abs(p.x-r.left),Math.abs(p.x-r.right),Math.abs(p.y-r.top),Math.abs(p.y-r.bottom));
          const outside=Math.max(0,r.left-p.x,p.x-r.right,r.top-p.y,p.y-r.bottom);
          const line=route==='direct' ? Math.abs((p.x-ax)*dy-(p.y-ay)*dx)/Math.hypot(dx,dy) : 0;
          return [border,outside,line];
        }));
        return { commands: shaft.match(/[LQ]/g)?.join(''), residual };
      },{...edge,route});
      if (route==='direct') expect(commands,stage).toBe('L');
      else expect(commands,stage).toContain('Q');
      expect(residual,stage).toBeLessThan(0.15);
    }).toPass({timeout:7000});
  }
  await checkBorders('initial');
  const before=await desk.arrows.getAttribute('d');
  await alpha.dblclick(); await desk.draft.fill('Alpha has several lines\nwith visible descenders\n');
  await expect(desk.arrows).not.toHaveAttribute('d',before!);
  await desk.tool('Meta+Enter');
  await expect(desk.draft).toHaveCount(0);
  await checkBorders('reflow');
  const beforeResize=await desk.arrows.getAttribute('d');
  const right=await interior(page.locator('[data-resize-handle="right"]'));
  await drag(page,right,{x:right.x-70,y:right.y});
  await expect(desk.arrows).not.toHaveAttribute('d',beforeResize!);
  await checkBorders('resize');
  await expect.poll(async()=> (await disk(file)).boxes[edge.from].width).toBeDefined();
  const a=await interior(alpha);
  await drag(page,a,{x:a.x+500,y:a.y+270});
  await checkBorders('crossover','bent');
  await page.screenshot({path:info.outputPath('crossover.png')});
  expect((await disk(file)).arrows).toEqual(graph.arrows);
});

test('overlong draft can be cancelled without modifying its box',async({desk})=>{
  await desk.create('Keep me',180,140);
  await desk.box('Keep me').dblclick();
  await desk.draft.fill('x'.repeat(32_769));
  await desk.tool('Meta+Enter');
  await expect(desk.draft).toBeVisible();
  await expect(desk.page.getByRole('alert')).toBeVisible();
  await desk.page.getByRole('button',{name:'Cancel Edit'}).click();
  await expect(desk.box('Keep me')).toHaveCount(1);
  await expect(desk.draft).toHaveCount(0);
});

type Pt = { x: number; y: number };
const fragmentFile = path.resolve('tests/fixtures/large-tree-fragment.json');

async function selectedIds(page: Page) {
  return page.locator('[data-box-id][data-selection="true"]').evaluateAll(nodes => nodes.map(node => (node as HTMLElement).dataset.boxId!).sort());
}

async function allBoxIds(page: Page) {
  return page.locator('[data-box-id]').evaluateAll(nodes => nodes.map(node => (node as HTMLElement).dataset.boxId!).sort());
}

async function boxBounds(page: Page) {
  return page.locator('[data-box-id]').evaluateAll(nodes => {
    const rects = nodes.map(node => node.getBoundingClientRect());
    return {
      left: Math.min(...rects.map(r => r.left)), top: Math.min(...rects.map(r => r.top)),
      right: Math.max(...rects.map(r => r.right)), bottom: Math.max(...rects.map(r => r.bottom)),
    };
  });
}

async function cdpGesture(page: Page, from: Pt, moves: Pt[], to: Pt) {
  const cdp = await page.context().newCDPSession(page);
  const event = (type: 'mouseMoved' | 'mousePressed' | 'mouseReleased', point: Pt, buttons: number) => cdp.send('Input.dispatchMouseEvent',
    { type, x: point.x, y: point.y, button: type === 'mouseMoved' ? 'none' : 'left', buttons, clickCount: type === 'mouseMoved' ? 0 : 1 });
  await Promise.all([
    event('mouseMoved', from, 0),
    event('mousePressed', from, 1),
    ...moves.map(point => event('mouseMoved', point, 1)),
    event('mouseMoved', to, 1),
    event('mouseReleased', to, 0),
  ]);
  await cdp.detach();
}

function lerp(from: Pt, to: Pt, count: number) {
  return Array.from({ length: count }, (_, index) => ({
    x: from.x + (to.x - from.x) * (index + 1) / (count + 1), y: from.y + (to.y - from.y) * (index + 1) / (count + 1),
  }));
}

async function quickMarqueeCase(desk: Desktop, label: string, expected: string[], reverse = false) {
  const { page } = desk;
  const bounds = await boxBounds(page);
  const corner = { x: bounds.left - 14, y: bounds.top - 14 };
  const opposite = { x: bounds.right + 14, y: bounds.bottom + 14 };
  const [from, to] = reverse ? [opposite, corner] : [corner, opposite];
  const failures: string[] = [];
  for (const moves of [0, 1, 3]) {
    await page.mouse.click(from.x + (reverse ? 6 : -6), from.y + (reverse ? 8 : -8));
    await expect.poll(() => selectedIds(page)).toEqual([]);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    for (const point of lerp(from, to, moves)) await page.mouse.move(point.x, point.y);
    await page.mouse.move(to.x, to.y);
    await page.mouse.up();
    await page.waitForTimeout(200);
    const got = await selectedIds(page);
    if (got.join() !== expected.join()) failures.push(`${label} mouse moves=${moves}: ${got.length}/${expected.length} selected`);
    await page.mouse.click(from.x + (reverse ? 6 : -6), from.y + (reverse ? 8 : -8));
    await page.mouse.move(from.x, from.y);
    await cdpGesture(page, from, lerp(from, to, moves), to);
    await page.waitForTimeout(200);
    const raw = await selectedIds(page);
    if (raw.join() !== expected.join()) failures.push(`${label} cdp burst moves=${moves}: ${raw.length}/${expected.length} selected`);
  }
  expect(failures).toEqual([]);
}

test('a press-drag-release marquee under 100ms selects every intersecting object', async ({ desk }) => {
  const file = path.join(desk.dir, 'Two.whiteboard');
  await copyFile(path.resolve('examples/two-boxes.whiteboard'), file);
  await desk.open(file);
  await expect(desk.boxes).toHaveCount(2);
  await quickMarqueeCase(desk, 'two boxes', await allBoxIds(desk.page));
});

test('a quick marquee also works on the large reported tree', async ({ desk }) => {
  const file = path.join(desk.dir, 'Large.whiteboard');
  await writeFile(file, JSON.stringify(JSON.parse(await readFile(fragmentFile, 'utf8')).board));
  await desk.open(file);
  await expect(desk.boxes).toHaveCount(104);
  await quickMarqueeCase(desk, 'large tree', await allBoxIds(desk.page), true);
});

const doubleClickBoard = {
  schemaVersion: 1,
  boxes: {
    free: { x: 80, y: 80, text: 'Free box text here' },
    other: { x: 520, y: 300, text: 'Another free one' },
    root: { x: 100, y: 260, text: 'Tree root' },
    child: { x: 100, y: 330, text: 'Tree child member' },
  },
  arrows: { link: { from: 'root', to: 'child' } },
  trees: { group: { x: 200, y: 280, members: ['root', 'child'] } },
};

const gaps = [20, 50, 80, 120, 200, 350];

async function pressTwice(page: Page, first: Pt, second: Pt, gap: number, travel: Pt = { x: 0, y: 0 }) {
  for (const [index, point] of [first, second].entries()) {
    await page.mouse.move(point.x, point.y);
    await page.mouse.down({ clickCount: index + 1 });
    if (travel.x || travel.y) await page.mouse.move(point.x + travel.x, point.y + travel.y);
    await page.waitForTimeout(25);
    await page.mouse.up({ clickCount: index + 1 });
    if (index === 0) await page.waitForTimeout(gap);
  }
}

async function doubleClickCases(desk: Desktop, scope: string, cases: {
  label: string; id: string; selected: boolean; first: (r: Rect) => Pt; second?: (r: Rect) => Pt; travel?: Pt;
}[]) {
  const { page } = desk;
  const failures: string[] = [];
  for (const { label, id, selected, first, second = first, travel } of cases) {
    for (const gap of gaps) {
      const view = (await page.locator(`${scope} [data-testid="canvas"]`).boundingBox())!;
      await page.mouse.click(view.x + view.width - 24, view.y + view.height - 130);
      await page.waitForTimeout(60);
      const box = page.locator(`${scope} [data-box-id="${id}"]`);
      if (selected) await box.click();
      const before = (await box.boundingBox())!;
      await pressTwice(page, first(before), second(before), gap, travel);
      await page.waitForTimeout(200);
      const editing = await desk.draft.count() === 1 && await desk.draft.evaluate(element => element === document.activeElement);
      const after = (await page.locator(`${scope} [data-box-id="${id}"]`).boundingBox())!;
      const moved = Math.abs(after.x - before.x) > 0.5 || Math.abs(after.y - before.y) > 0.5 || Math.abs(after.width - before.width) > 0.5;
      if (!editing || moved) failures.push(`${label} gap=${gap}: ${editing ? 'edits' : 'does not edit'}${moved ? ', box changed geometry' : ''}`);
      if (await desk.draft.count()) { await page.keyboard.press('Escape'); await page.waitForTimeout(60); }
    }
  }
  expect(failures).toEqual([]);
}

type Rect = { x: number; y: number; width: number; height: number };
const centre = (rect: Rect) => ({ x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 });

test('two quick presses on a box enter editing wherever they land and however the pointer drifts', async ({ desk }) => {
  test.setTimeout(150_000);
  const file = path.join(desk.dir, 'Double.whiteboard');
  await writeFile(file, JSON.stringify(doubleClickBoard));
  await desk.open(file);
  await expect(desk.boxes).toHaveCount(4);
  await doubleClickCases(desk, '', [
    { label: 'unselected free box', id: 'free', selected: false, first: centre },
    { label: 'selected free box', id: 'free', selected: true, first: centre },
    { label: 'tree member', id: 'child', selected: false, first: centre },
    { label: 'selected tree member', id: 'child', selected: true, first: centre },
    { label: 'left edge of unselected box', id: 'other', selected: false, first: rect => ({ x: rect.x + 3, y: rect.y + rect.height / 2 }) },
    { label: 'right edge of selected box', id: 'other', selected: true, first: rect => ({ x: rect.x + rect.width - 3, y: rect.y + rect.height / 2 }) },
    { label: '5px travel during each press', id: 'free', selected: false, first: centre, travel: { x: 5, y: 0 } },
    { label: '5px travel on a selected box', id: 'free', selected: true, first: centre, travel: { x: 0, y: 5 } },
    { label: '5px between the presses', id: 'free', selected: true, first: centre, second: rect => ({ x: centre(rect).x + 4, y: centre(rect).y + 3 }) },
  ]);
});

test('quick double-clicks also edit with the local graph pane open', async ({ desk }) => {
  test.setTimeout(150_000);
  const { page } = desk;
  const file = path.join(desk.dir, 'Double.whiteboard');
  await writeFile(file, JSON.stringify(doubleClickBoard));
  await desk.open(file);
  await expect(desk.boxes).toHaveCount(4);
  await page.locator('[data-pane-id="main"] [data-box-id="child"]').click();
  await nativeKey(desk, 'L');
  await expect(page.locator('.pane-placement')).toBeVisible();
  const main = (await page.locator('[data-pane-id="main"]').boundingBox())!;
  await page.mouse.move(main.x + main.width * .85, main.y + main.height / 2);
  await expect(page.locator('.pane-drop-half[data-drop-side="right"]')).toBeVisible();
  await page.mouse.click(main.x + main.width * .85, main.y + main.height / 2);
  await expect(page.getByRole('complementary', { name: 'Local graph' })).toBeVisible();
  await doubleClickCases(desk, '[data-pane-id="main"]', [
    { label: 'unselected free box beside the graph', id: 'free', selected: false, first: centre },
    { label: 'tree member beside the graph', id: 'child', selected: true, first: centre },
    { label: '5px travel beside the graph', id: 'other', selected: false, first: centre, travel: { x: 5, y: 0 } },
  ]);
});

test('a selected box resizes from the whole length of either edge, shows the resize cursor, and edits on a plain edge double-click', async ({ desk }) => {
  test.setTimeout(90_000);
  const { page } = desk;
  const file = path.join(desk.dir, 'Edges.whiteboard');
  await writeFile(file, JSON.stringify({
    schemaVersion: 1,
    boxes: {
      tall: { x: 120, y: 100, text: 'one\ntwo\nthree\nfour', width: 220 },
      root: { x: 420, y: 100, text: 'Tree root', width: 200 },
      child: { x: 420, y: 260, text: 'Tree child\nsecond line\nthird line', width: 200 },
    },
    arrows: { link: { from: 'root', to: 'child' } },
    trees: { group: { x: 520, y: 120, members: ['root', 'child'] } },
  }));
  await desk.open(file);
  await expect(desk.boxes).toHaveCount(3);
  const canvas = page.getByTestId('canvas');
  const width = async (id: string) => (await page.locator(`[data-box-id="${id}"]`).boundingBox())!.width;
  const settled = async (id: string) => {
    let previous = JSON.stringify(await page.locator(`[data-box-id="${id}"]`).boundingBox());
    for (let attempt = 0; attempt < 40; attempt++) {
      await page.waitForTimeout(100);
      const current = JSON.stringify(await page.locator(`[data-box-id="${id}"]`).boundingBox());
      if (current === previous) break;
      previous = current;
    }
    return JSON.parse(previous) as Rect;
  };

  for (const id of ['tall', 'child']) {
    await page.locator(`[data-box-id="${id}"]`).click();
    for (const side of ['left', 'right'] as const) {
      for (const fraction of [0.12, 0.88]) {
        const rect = await settled(id);
        const edge = { x: side === 'left' ? rect.x : rect.x + rect.width, y: rect.y + rect.height * fraction };
        const before = rect.width;
        await page.mouse.move(edge.x, edge.y);
        await expect(canvas, `${id} ${side} ${fraction}`).toHaveCSS('cursor', 'ew-resize');
        await drag(page, edge, { x: edge.x - 40, y: edge.y });
        if (side === 'left') await expect.poll(() => width(id)).toBeGreaterThan(before + 10);
        else await expect.poll(() => width(id)).toBeLessThan(before - 10);
        await page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2);
        await expect(canvas).not.toHaveCSS('cursor', 'ew-resize');
      }
    }
  }

  const rect = (await page.locator('[data-box-id="tall"]').boundingBox())!;
  const nearEdge = { x: rect.x + rect.width - 4, y: rect.y + rect.height * 0.15 };
  await page.mouse.click(rect.x + rect.width / 2, rect.y + rect.height + 120);
  await expect(page.locator('[data-box-id][data-selection="true"]')).toHaveCount(0);
  await page.mouse.click(nearEdge.x, nearEdge.y);
  await expect(page.locator('[data-box-id="tall"][data-selection="true"]')).toHaveCount(1);
  await pressTwice(page, nearEdge, nearEdge, 80);
  await expect(desk.draft).toBeFocused();
  await expect.poll(() => editorText(desk.draft)).toBe('one\ntwo\nthree\nfour');
  expect(await width('tall')).toBeCloseTo(rect.width, 0);
});
