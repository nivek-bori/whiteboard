import path from 'node:path';
import { copyFile, mkdir } from 'node:fs/promises';
import { test, expect, disk, drag, interior, replaceFile, type Desktop } from './desktop';
import { nativeKey, openSettings } from './settings-helpers';
import { nativeAppearance } from './appearance-helper';

type Point = { x:number; y:number };
const selected = (d:Desktop) => d.page.locator('[data-selection="true"]');
async function stroke(d:Desktop,start:Point,end:Point) {
  await d.page.mouse.move(start.x,start.y);
  await d.page.mouse.down();
  await d.page.mouse.move(end.x,end.y,{steps:8});
}
async function selectedLabels(d:Desktop) {
  return d.page.locator('[data-box-id][data-selection="true"]').allTextContents();
}

test('pointer pans and selects on partial overlap; Command-T uses the menu transaction',async({desk},info)=>{
  const {page}=desk;
  await desk.create('First label',210,150);
  await desk.create('Second label',490,310);
  const file=await desk.save('Marquee.whiteboard');
  await expect(page.getByRole('button',{name:'Hand',exact:true})).toHaveCount(0);
  const canvas=page.getByTestId('canvas');
  const camera=()=>page.locator('.wb-world').evaluate(el=>getComputedStyle(el).transform);
  await canvas.dispatchEvent('wheel',{deltaX:35,deltaY:29,bubbles:true,cancelable:true});
  await expect.poll(camera).toBe('matrix(1, 0, 0, 1, -35, -29)');
  await canvas.dispatchEvent('wheel',{deltaY:-Math.log(1.25)*100,ctrlKey:true,clientX:380,clientY:255,bubbles:true,cancelable:true});
  await expect(page.getByRole('button',{name:'Zoom 125%'})).toBeVisible();
  const base=await disk(file), view=await camera();
  const a=(await desk.box('First label').boundingBox())!, b=(await desk.box('Second label').boundingBox())!;
  // Both nodes extend outside this rectangle. Drag starts and ends in empty canvas.
  const start={x:a.x+a.width-5,y:b.y+b.height+14},end={x:b.x+5,y:a.y-10};
  await stroke(desk,start,end);
  await expect(page.locator('[data-marquee]')).toBeVisible();
  await expect(selected(desk)).toHaveCount(2);
  await mkdir(info.outputDir,{recursive:true});
  await page.screenshot({path:info.outputPath('pointer-selection.png')});
  await page.mouse.up();
  await expect(page.locator('[data-marquee]')).toHaveCount(0);
  expect(await camera()).toBe(view);expect(await disk(file)).toEqual(base);
  await nativeKey(desk,'T');await expect.poll(async()=>Object.keys((await disk(file)).trees??{}).length).toBe(1);
  await expect(page.locator('.wb-tree-guide,[data-tree-guide]')).toHaveCount(0);
  await expect(selected(desk)).toHaveCount(2);
  await desk.box('First label').click({button:'right'});
  const menu=page.getByRole('menu',{name:'Canvas actions'});
  await expect(menu.getByRole('menuitem',{name:'Untree'})).toBeVisible();
  await nativeKey(desk,'T');
  await expect(menu).toHaveCount(0);
  await expect.poll(async()=>Object.keys((await disk(file)).trees??{}).length).toBe(0);
  await canvas.focus();await desk.tool('Meta+z');
  await expect.poll(async()=>Object.values((await disk(file)).trees??{})[0]?.members.length).toBe(2);
  await desk.box('First label').dblclick();await expect(desk.draft).toBeFocused();
  await nativeKey(desk,'T');await expect(desk.draft).toBeFocused();
  expect(Object.values((await disk(file)).trees??{})[0].members).toHaveLength(2);
  await desk.tool('Escape');
  const settings=await openSettings(desk);
  await expect(settings.getByRole('button',{name:'Change Tree / Untree shortcut'})).toBeVisible();
});

test('brush selects arrow strokes and restores the starting selection after cancellation',async({desk})=>{
  const {page}=desk;
  await desk.create('Origin',180,155);await desk.create('Target',545,355);
  await desk.tool('a');await drag(page,await interior(desk.box('Origin')),await interior(desk.box('Target')));
  await desk.tool('v');await desk.box('Origin').click();
  const endpoints=await desk.arrows.evaluate(el=>{
    const shape=el as SVGPathElement, m=shape.getScreenCTM()!;
    const values=shape.getAttribute('d')!.match(/-?(?:\d*\.)?\d+(?:e[+-]?\d+)?/gi)!.map(Number);
    const a=new DOMPoint(values[0],values[1]).matrixTransform(m),b=new DOMPoint(values[2],values[3]).matrixTransform(m);
    return {x:(a.x+b.x)/2,y:(a.y+b.y)/2};
  });
  const start={x:endpoints.x-14,y:endpoints.y+18},end={x:endpoints.x+14,y:endpoints.y-18};
  await page.keyboard.down('Shift');await stroke(desk,start,end);
  await expect(page.locator('[data-arrow-id][data-selection="true"]')).toHaveCount(1);
  expect(await selectedLabels(desk)).toEqual(['Origin']);
  await page.keyboard.press('Escape');await page.mouse.up();await page.keyboard.up('Shift');
  await expect(selected(desk)).toHaveCount(1);expect(await selectedLabels(desk)).toEqual(['Origin']);
  await drag(page,start,end);await expect(selected(desk)).toHaveCount(1);
  await expect(page.locator('[data-arrow-id][data-selection="true"]')).toHaveCount(1);
  await page.mouse.click(95,120);await expect(selected(desk)).toHaveCount(0);
  await page.getByTestId('canvas').focus();await desk.tool('Meta+z');await expect(desk.arrows).toHaveCount(0);
  await expect(desk.boxes).toHaveCount(2);
});

test('wide tree keeps boxes apart, shared children unique and labels readable across themes',async({desk},info)=>{
  const {page}=desk,file=path.join(desk.dir,'Field study.whiteboard');
  await copyFile(path.resolve('examples/field-study.whiteboard'),file);await desk.open(file);
  const diagram=await disk(file);await expect(desk.boxes).toHaveCount(Object.keys(diagram.boxes).length);
  await expect(desk.arrows).toHaveCount(Object.keys(diagram.arrows).length);
  await expect(page.locator('[data-tree-guide],.wb-arrow-layer line')).toHaveCount(0);
  const rect=async(id:string)=>(await page.locator('[data-box-id="'+id+'"]').boundingBox())!;
  for(const [id,arrow] of Object.entries(diagram.arrows)){
    const from=await rect(arrow.from),to=await rect(arrow.to);
    expect(to.y, id).toBeGreaterThan(from.y+from.height);
  }
  const boxes=await Promise.all(Object.keys(diagram.boxes).map(rect));
  for(const [i,a] of boxes.entries()) {
    for(const b of boxes.slice(0,i)) {
      expect(a.x>=b.x+b.width||b.x>=a.x+a.width||a.y>=b.y+b.height||b.y>=a.y+a.height).toBe(true);
    }
  }
  await mkdir(info.outputDir,{recursive:true});
  for (const theme of ['dark','light'] as const){
    await nativeAppearance(desk.app,theme);
    await expect.poll(()=>page.evaluate(()=>matchMedia('(prefers-color-scheme: dark)').matches)).toBe(theme==='dark');
    await page.screenshot({path:info.outputPath('field-study-'+theme+'.png')});
  }
});

test('tree clearance follows label bounds in free, bound and committed arrows', async ({ desk }) => {
  const { page } = desk;
  const file = path.join(desk.dir, 'Clearance.whiteboard');
  await replaceFile(file, JSON.stringify({
    schemaVersion: 1,
    boxes: {
      root: { x: 0, y: 0, text: 'Root', width: 80 },
      child: { x: 0, y: 0, text: 'Child', width: 80 },
      outside: { x: 350, y: 100, text: 'Outside', width: 100 },
    },
    arrows: { internal: { from: 'root', to: 'child' } },
    trees: { branch: { x: 145, y: 100, members: ['root', 'child'] } },
  }));
  await desk.open(file);
  const root = page.locator('[data-box-id="root"]');
  const child = page.locator('[data-box-id="child"]');
  const outside = page.locator('[data-box-id="outside"]');
  const internal = page.locator('[data-arrow-id="internal"]');
  const preview = page.locator('.wb-preview');
  await expect(internal).toBeVisible();

  const shaft = (path: string) => path.match(/-?(?:\d*\.)?\d+(?:e[+-]?\d+)?/gi)!.slice(0, 4).map(Number);
  const rootRight = await root.evaluate(el => parseFloat(el.style.left) + parseFloat(el.style.width));
  const outsideLeft = await outside.evaluate(el => parseFloat(el.style.left));
  const start = await interior(root, 0.5, 0.5);
  const end = await interior(outside, 0.5, 0.5);
  await desk.tool('a');
  await stroke(desk, start, { x: (start.x + end.x) / 2, y: start.y });
  await expect(preview).toBeVisible();
  expect(shaft((await preview.getAttribute('d'))!)[0] - rootRight).toBeCloseTo(9);
  await page.mouse.move(end.x, end.y);
  await expect(page.locator('.wb-target')).toBeVisible();
  const bound = (await preview.getAttribute('d'))!;
  const [startX, , endX] = shaft(bound);
  expect(startX - rootRight).toBeCloseTo(9);
  expect(endX).toBeCloseTo(outsideLeft);
  await page.mouse.up();
  await expect(desk.arrows).toHaveCount(2);
  await expect(desk.arrows.last()).toHaveAttribute('d', bound);

  const oldPath = (await internal.getAttribute('d'))!;
  await desk.tool('v');
  await root.dblclick();
  await desk.draft.fill('Root\nnext line');
  await expect(internal).not.toHaveAttribute('d', oldPath);
  const [, startY, , endY] = shaft((await internal.getAttribute('d'))!);
  const rootBottom = await root.evaluate(el => parseFloat(el.style.top) + parseFloat(el.style.height));
  const childTop = await child.evaluate(el => parseFloat(el.style.top));
  expect(startY - rootBottom).toBeCloseTo(9);
  expect(childTop - endY).toBeCloseTo(9);
});
