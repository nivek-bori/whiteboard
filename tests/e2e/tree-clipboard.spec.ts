import { mkdir, readFile, writeFile, copyFile } from 'node:fs/promises';
import path from 'node:path';
import { type Desktop, test, expect, disk, drag, interior } from './desktop';
import { nativeKey, openSettings } from './settings-helpers';
import { nativeAppearance } from './appearance-helper';

async function menuOn(desk: Desktop, id: string) {
  await desk.page.locator('[data-box-id="'+id+'"]').click({button:'right'});
  return desk.page.getByRole('menu',{name:'Canvas actions'});
}
async function nativeTestClipboard(desk: Desktop) {
  // Intercept only the final OS exchange in this isolated app. Both Electron's
  // ClipboardItem and all application format/IPC/cut/paste code run normally.
  await desk.app.evaluate(({clipboard})=>{
    let stored: Electron.ClipboardItem[]=[];
    clipboard.write=async(items)=>{stored=items;};
    clipboard.read=async()=>stored;
  });
}
async function readTestText(desk:Desktop) {
  return desk.app.evaluate(async({clipboard})=>{
    const items=await clipboard.read();
    const item=items.find(entry=>entry.types.includes('text/plain'));
    return item ? (await item.getType('text/plain')).text() : '';
  });
}
async function chooseNodes(desk:Desktop, ids:string[]) {
  for (let i=0;i<ids.length;i++) {
    await desk.page.locator('[data-box-id="'+ids[i]+'"]').click({modifiers:i===0?[]:['Shift']});
  }
}
const diagram = {
  schemaVersion:1 as const,
  boxes:{
    parent:{x:100,y:100,text:'Parent'},middle:{x:475,y:100,text:'Middle'},
    child:{x:280,y:300,text:'Child'},outside:{x:500,y:480,text:'Outside'},
  },arrows:{},
};
async function loadExample(desk:Desktop) {
  const file=path.join(desk.dir,'layout.whiteboard');
  await writeFile(file,JSON.stringify(diagram));
  await desk.open(file);
  await expect(desk.boxes).toHaveCount(4);
  return file;
}
async function link(desk:Desktop,from:string,to:string) {
  await drag(desk.page,await interior(desk.page.locator('[data-box-id="'+from+'"]')),
    await interior(desk.page.locator('[data-box-id="'+to+'"]')));
}
async function worldAt(desk:Desktop,x:number,y:number) {
  return desk.page.evaluate(({x,y})=>{
    const viewport=document.querySelector('[data-testid="canvas"]')!.getBoundingClientRect();
    const matrix=new DOMMatrix(getComputedStyle(document.querySelector('.wb-world')!).transform);
    const p=new DOMPoint(x-viewport.x,y-viewport.y).matrixTransform(matrix.inverse());
    return {x:p.x,y:p.y};
  },{x,y});
}

async function useRankedLayout(desk: Desktop) {
  const settings = await openSettings(desk);
  await settings.getByRole('combobox',{name:'Layout engine'}).selectOption('ranked');
  await expect(settings.getByRole('group',{name:'Tree layout'})).toHaveAttribute('aria-busy','false');
  await settings.getByRole('button',{name:'Done'}).click();
}

async function rankCount(desk: Desktop, ids?: readonly string[]) {
  return desk.boxes.evaluateAll((elements, wanted) => {
    const nodes = elements.filter(el => !wanted || wanted.includes(el.getAttribute('data-box-id')!));
    return new Set(nodes.map(el => Math.round(el.getBoundingClientRect().top * 10))).size;
  }, ids);
}

test('Tree groups selected nodes; edges set depths, selection stays individual and one drag moves the group',async({desk},info)=>{
  await useRankedLayout(desk);
  const {page}=desk;const file=await loadExample(desk);
  const ids=['parent','middle','child'];
  await chooseNodes(desk,ids);
  const menu=await menuOn(desk,'middle');
  await expect(menu.getByRole('menuitem',{name:'Tree',exact:true})).toBeEnabled();
  await menu.getByRole('menuitem',{name:'Tree',exact:true}).click();
  await expect(page.locator('[data-tree-guide], .wb-tree-guide')).toHaveCount(0);
  await expect.poll(()=>rankCount(desk,ids)).toBe(1);
  await desk.tool('a');
  await link(desk,'parent','middle');await expect.poll(()=>rankCount(desk,ids)).toBe(2);
  await link(desk,'middle','child');await expect.poll(()=>rankCount(desk,ids)).toBe(3);
  await link(desk,'parent','child');await expect(desk.arrows).toHaveCount(3);
  await link(desk,'child','parent');
  await expect(page.getByRole('alert')).toContainText(/cycl|hierarch/i);
  await expect(desk.arrows).toHaveCount(3);
  await desk.tool('v');
  const middle=page.locator('[data-box-id="middle"]');await middle.click();
  await expect(page.locator('[data-box-id][data-selection="true"]')).toHaveCount(1);
  await expect.poll(async()=>Object.keys((await disk(file)).arrows).length).toBe(3);
  const initial=await disk(file); const from=await interior(middle);
  const start=await worldAt(desk,from.x,from.y);
  const end=await worldAt(desk,from.x+65,from.y+25);
  await drag(page,from,{x:from.x+65,y:from.y+25});
  await expect.poll(async()=>(await disk(file)).boxes.middle.x).toBeCloseTo(initial.boxes.middle.x+end.x-start.x,2);
  const moved=await disk(file);
  for(const id of ids) {
    expect(moved.boxes[id].x-initial.boxes[id].x).toBeCloseTo(end.x-start.x,2);
    expect(moved.boxes[id].y-initial.boxes[id].y).toBeCloseTo(end.y-start.y,2);
  }
  expect(moved.boxes.outside).toEqual(initial.boxes.outside);
  await expect(page.locator('[data-box-id][data-selection="true"]')).toHaveCount(1);
  await mkdir(info.outputDir,{recursive:true});
  await page.screenshot({path:info.outputPath('tree-layout.png')});
  const edge=Object.entries(moved.arrows).find(([,e])=>e.from==='middle'&&e.to==='child')![0];
  const mid=await page.locator('[data-arrow-id="'+edge+'"]').evaluate((el)=>{
    const path=el as SVGPathElement;
    const v=path.getAttribute('d')!.match(/-?(?:\d*\.)?\d+(?:e[+-]?\d+)?/gi)!.map(Number);
    const m=new DOMPoint((v[0]+v[2])/2,(v[1]+v[3])/2).matrixTransform(path.getScreenCTM()!);
    return {x:m.x,y:m.y};
  });
  // Remove the redundant parent→child edge externally. This leaves the same
  // three levels and makes the middle→child shaft independently selectable.
  const redundant = Object.entries(moved.arrows).find(([,e])=>e.from==='parent' && e.to==='child')![0];
  delete moved.arrows[redundant];
  await writeFile(file,JSON.stringify(moved));
  await expect(desk.arrows).toHaveCount(2);
  await expect.poll(()=>rankCount(desk,ids)).toBe(3);
  await page.mouse.click(mid.x,mid.y); await desk.tool('Backspace');
  await expect.poll(()=>rankCount(desk,ids)).toBe(2);
  await desk.tool('Meta+z');await expect.poll(()=>rankCount(desk,ids)).toBe(3);
  await middle.click();const detach=await menuOn(desk,'middle');await detach.getByRole('menuitem',{name:'Untree',exact:true}).click();
  await expect.poll(async()=>Object.values((await disk(file)).trees??{})[0]?.members.includes('middle')).toBe(false);
  await desk.menu('New');await expect(desk.boxes).toHaveCount(0);
  await desk.open(file);await expect(desk.boxes).toHaveCount(4);
  await expect.poll(()=>rankCount(desk,['child','parent'])).toBe(1);
});

test('right-click and configured keys share structured, plain, cut and cursor-paste behavior',async({desk},info)=>{
  await nativeTestClipboard(desk);const {page}=desk;const file=await loadExample(desk);
  await chooseNodes(desk,['middle','child','parent']);
  let menu=await menuOn(desk,'parent');
  await mkdir(info.outputDir,{recursive:true});await page.screenshot({path:info.outputPath('tree-context-menu.png')});
  await menu.getByRole('menuitem',{name:'Plain Copy',exact:true}).click();
  await expect.poll(()=>readTestText(desk)).toBe('Parent\nMiddle\nChild');
  await nativeKey(desk,'C');
  await expect.poll(async()=>{try{return Object.keys(JSON.parse(await readTestText(desk)).board.boxes).length;}catch{return 0;}}).toBe(3);
  const location={x:665,y:420};const expected=await worldAt(desk,location.x,location.y);
  await page.mouse.click(location.x,location.y,{button:'right'});
  await page.getByRole('menuitem',{name:'Paste',exact:true}).click();
  await expect(desk.boxes).toHaveCount(7);
  await expect.poll(async()=>Object.keys((await disk(file)).boxes).length).toBe(7);
  const saved=await disk(file);
  const copies=Object.entries(saved.boxes).filter(([id])=>!Object.hasOwn(diagram.boxes,id)).map(([,b])=>b);
  expect(Math.min(...copies.map(b=>b.x))).toBeCloseTo(expected.x,1);
  expect(Math.min(...copies.map(b=>b.y))).toBeCloseTo(expected.y,1);
  await nativeKey(desk,'X'); await expect(desk.boxes).toHaveCount(4);
  await desk.tool('Meta+z');await expect(desk.boxes).toHaveCount(7);
  await chooseNodes(desk,['parent','middle']);
  await nativeKey(desk,'C',true);
  await expect.poll(()=>readTestText(desk)).toBe('Parent\nMiddle');
  await page.mouse.move(330,520);await nativeKey(desk,'V');
  await expect(desk.boxes).toHaveCount(8);
  await expect(desk.boxes.filter({hasText:'Parent\nMiddle'})).toHaveCount(1);
  const settings=await openSettings(desk);
  for(const action of ['Copy','Plain Copy','Cut','Paste']) {
    await expect(settings.getByRole('button',{name:'Change '+action+' shortcut',exact:true})).toBeVisible();
  }
});

test('multi-parent levels, line-free branching and a full tree copied across boards',async({desk},info)=>{
  await useRankedLayout(desk);
  await nativeTestClipboard(desk);
  const {page}=desk, file=path.join(desk.dir,'Research tree.whiteboard');
  await copyFile(path.resolve('examples/research-tree.whiteboard'),file);await desk.open(file);
  await expect.poll(()=>rankCount(desk)).toBe(4);
  await expect(page.locator('.wb-tree-guide,[data-tree-guide]')).toHaveCount(0);
  const center=(id:string)=>interior(page.locator('[data-box-id="'+id+'"]'),0.5,0.5);
  const [root,model,evidence,prediction,measure,finding]=await Promise.all(
    ['question','model','evidence','prediction','measure','finding'].map(center));
  expect(model.y).toBeCloseTo(evidence.y);expect(prediction.y).toBeCloseTo(evidence.y);
  expect(root.x).toBeGreaterThan(Math.min(model.x,evidence.x,prediction.x));
  expect(root.x).toBeLessThan(Math.max(model.x,evidence.x,prediction.x));
  expect(measure.y).toBeGreaterThan(model.y); expect(finding.y).toBeGreaterThan(measure.y);
  await mkdir(info.outputDir,{recursive:true});
  for(const mode of ['dark','light'] as const) {
    await nativeAppearance(desk.app,mode);
    await expect.poll(()=>page.evaluate(()=>matchMedia('(prefers-color-scheme:dark)').matches)).toBe(mode==='dark');
    await page.screenshot({path:info.outputPath('branching-'+mode+'.png')});
  }
  const original=await disk(file);
  await chooseNodes(desk,Object.keys(original.boxes));
  await nativeKey(desk,'C');
  await expect.poll(async()=>{try{return JSON.parse(await readTestText(desk)).board.trees.research.members.length;}catch{return 0;}}).toBe(8);
  await desk.menu('New');await expect(desk.boxes).toHaveCount(0);
  await page.mouse.move(300,220);await nativeKey(desk,'V');
  await expect(desk.boxes).toHaveCount(8);await expect(desk.arrows).toHaveCount(9);
  await expect.poll(()=>rankCount(desk)).toBe(4);
  await expect(page.locator('.wb-tree-guide,[data-tree-guide]')).toHaveCount(0);
  const pasted=await disk(await desk.save('pasted.whiteboard'));
  expect(Object.keys(pasted.trees!)).toHaveLength(1);
  expect(pasted.trees?.research).toBeUndefined();
  const [group]=Object.values(pasted.trees!);expect(group.members).toHaveLength(8);
  for(const id of group.members) {
    expect(original.boxes[id]).toBeUndefined();
    expect(Object.hasOwn(pasted.boxes,id)).toBe(true);
  }
  for(const edge of Object.values(pasted.arrows)) {
    expect(group.members).toContain(edge.from);expect(group.members).toContain(edge.to);
  }
  await desk.tool('Meta+z');await expect(desk.boxes).toHaveCount(0);
  await desk.tool('Meta+Shift+z');await expect(desk.boxes).toHaveCount(8);
});

test('cut failure preserves the board, and remapped clipboard shortcuts leave native text editing alone',async({desk})=>{
  await nativeTestClipboard(desk);const {page}=desk;const file=await loadExample(desk);
  const saved=await readFile(file,'utf8');
  const settings=await openSettings(desk);
  await settings.getByRole('button',{name:'Change Copy shortcut',exact:true}).click();
  await expect(settings.getByText('Press a shortcut. Escape cancels.',{exact:true})).toBeVisible();
  await page.keyboard.press('Meta+Shift+u');
  await expect.poll(()=>desk.app.evaluate(({Menu})=>Menu.getApplicationMenu()?.items
    .find(m=>m.label==='Edit')?.submenu?.items.find(m=>m.label==='Copy')?.accelerator)).toBe('CommandOrControl+Shift+U');
  await settings.getByRole('button',{name:'Done'}).click();
  await chooseNodes(desk,['parent']);await nativeKey(desk,'U',true);
  await expect.poll(async()=>{try{return JSON.parse(await readTestText(desk)).board.boxes.parent.text;}catch{return null;}}).toBe('Parent');
  await desk.app.evaluate(({clipboard})=>{clipboard.write=async()=>{throw Error('Simulated clipboard refusal');};});
  await nativeKey(desk,'X');
  await expect(page.getByRole('alert')).toContainText(/clipboard/i);await expect(desk.boxes).toHaveCount(4);
  expect(await readFile(file,'utf8')).toBe(saved);
  // Observe the native text command without touching the personal pasteboard.
  await desk.app.evaluate(({BrowserWindow})=>{
    const web=Object.assign(BrowserWindow.getAllWindows()[0].webContents,{testCopyCount:0});
    web.copy=()=>{web.testCopyCount++;};
  });
  await page.locator('[data-box-id="parent"]').dblclick();await expect(desk.draft).toBeFocused();
  await nativeKey(desk,'C');
  await expect.poll(()=>desk.app.evaluate(({BrowserWindow})=>Reflect.get(BrowserWindow.getAllWindows()[0].webContents,'testCopyCount'))).toBe(1);
  await expect(desk.draft).toHaveValue('Parent');
});
