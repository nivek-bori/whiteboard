import path from 'node:path';
import { copyFile, mkdir } from 'node:fs/promises';
import { test, expect, disk, drag, interior, type Desktop } from './desktop';
import { nativeKey, openSettings } from './settings-helpers';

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

async function waitForLayout(desk: Desktop) {
  await expect.poll(() => desk.boxes.evaluateAll(async boxes => {
    const pose = () => boxes.map(box => box.getAttribute('style')).join('|');
    const before = pose();
    for (let i = 0; i < 10; i++) {
      await new Promise(requestAnimationFrame);
      if (pose() !== before) return false;
    }
    return true;
  })).toBe(true);
}

test('pointer pans and selects on partial overlap without tree actions',async({desk},info)=>{
  const {page}=desk;
  await desk.create('First label',210,150);
  await desk.create('Second label',490,310);
  await desk.tool('a');
  await drag(page,await interior(desk.box('First label')),await interior(desk.box('Second label')));
  await desk.tool('v');
  await expect(desk.arrows).toHaveCount(1);
  const file=await desk.save('Marquee.whiteboard');
  expect(await desk.app.evaluate(({ Menu }) => Menu.getApplicationMenu()?.items
    .flatMap(item => item.submenu?.items ?? []).some(item => item.id === 'tree-toggle'))).toBe(false);
  await expect(page.getByRole('button',{name:'Hand',exact:true})).toHaveCount(0);
  const canvas=page.getByTestId('canvas');
  const camera=()=>page.locator('.wb-world').evaluate(el=>getComputedStyle(el).transform);
  await canvas.dispatchEvent('wheel',{deltaX:35,deltaY:29,bubbles:true,cancelable:true});
  await expect.poll(camera).toBe('matrix(1, 0, 0, 1, -35, -29)');
  await canvas.dispatchEvent('wheel',{deltaY:-Math.log(1.25)*100/1.15,ctrlKey:true,clientX:380,clientY:255,bubbles:true,cancelable:true});
  await expect(page.getByRole('button',{name:'Zoom 125%'})).toBeVisible();
  const base=await disk(file), view=await camera();
  const a=(await desk.box('First label').boundingBox())!, b=(await desk.box('Second label').boundingBox())!;
  // Both nodes extend outside this rectangle. Drag starts and ends in empty canvas.
  const start={x:a.x+a.width-5,y:b.y+b.height+14},end={x:b.x+5,y:a.y-10};
  await stroke(desk,start,end);
  await expect(page.locator('[data-marquee]')).toBeVisible();
  await expect.poll(()=>selectedLabels(desk)).toEqual(['First label','Second label']);
  await mkdir(info.outputDir,{recursive:true});
  await page.screenshot({path:info.outputPath('pointer-selection.png')});
  await page.mouse.up();
  await expect(page.locator('[data-marquee]')).toHaveCount(0);
  expect(await camera()).toBe(view);expect(await disk(file)).toEqual(base);
  await nativeKey(desk,'T');
  expect(await disk(file)).toEqual(base);
  await desk.box('First label').click({button:'right'});
  const menu=page.getByRole('menu',{name:'Canvas actions'});
  await expect(menu.getByRole('menuitem',{name:/Tree|Graph/})).toHaveCount(0);
  await page.keyboard.press('Escape');
  const settings=await openSettings(desk);
  await expect(settings.getByRole('button',{name:'Change Cycle Tree / Graph shortcut'})).toHaveCount(0);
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

test('legacy tree files retain saved positions and content without layout physics',async({desk},info)=>{
  const {page}=desk,file=path.join(desk.dir,'Field study.whiteboard');
  await copyFile(path.resolve('examples/field-study.whiteboard'),file);
  await desk.open(file);
  const diagram=await disk(file);
  await expect(desk.boxes).toHaveCount(Object.keys(diagram.boxes).length);
  await expect(desk.arrows).toHaveCount(Object.keys(diagram.arrows).length);
  for(const [id,box] of Object.entries(diagram.boxes)) {
    const label=page.locator('[data-box-id="'+id+'"]');
    await expect(label).toHaveCSS('left',`${box.x}px`);
    await expect(label).toHaveCSS('top',`${box.y}px`);
  }
  await waitForLayout(desk);
  expect(await disk(file)).toEqual(diagram);
  await page.screenshot({path:info.outputPath('legacy-positions.png')});
});
