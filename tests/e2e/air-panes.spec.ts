import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Locator } from 'playwright';
import { disk, expect, interior, test, type Desktop } from './desktop';
import { nativeKey, configureFixtureCodex } from './settings-helpers';
import { openChat } from './tool-helpers';
import { nativeAppearance } from './appearance-helper';
import { dropHint, expectWholePane, holdDrag } from './pane-drop-helpers';

async function controlS(d:Desktop) {
  await d.app.evaluate(({BrowserWindow})=>{
    const w=BrowserWindow.getAllWindows()[0];w.focus();
    for (const type of ['keyDown','keyUp'] as const) w.webContents.sendInputEvent({type,keyCode:'S',modifiers:['control']});
  });
}

const nav = (d:Desktop)=>d.page.locator('.air-navigator');
const panes = (d:Desktop)=>d.page.locator('[data-pane-id]');
const main = (d:Desktop)=>d.page.locator('[data-pane-id="main"]');
async function closePane(d:Desktop, pane:Locator) {
  await pane.locator('.pane-caption').click();
  await nativeKey(d,'W');
}
const row = (d:Desktop,label:string)=>nav(d).getByRole('option').filter({hasText:label}).first();
async function openAir(d:Desktop,history=false) {
  await nativeKey(d,history?'H':'K',history);
  const menu = nav(d);
  await expect(menu).toHaveAccessibleName(history?'Version History':'Whiteboards');
  await expect(menu.getByRole('combobox')).toBeFocused();
  await expect(menu.getByRole('option').first()).toBeVisible();
  return menu;
}
async function fixture(d:Desktop,count=2) {
  const paths:string[]=[];
  for(let i=0;i<count;i++) {
    const label=['Amber','Birch','Cedar','Drift','Elm','Field','Grove','Hill','Iris','June','Kite','Lake'][i];
    const file=join(d.dir,label+'.whiteboard');
    await writeFile(file,JSON.stringify({schemaVersion:1,boxes:{a:{x:10,y:10,text:label}},arrows:{}}));
    paths.push(file);
  }
  for (const file of paths.slice(0,2).reverse()) {
    await d.open(file);
    await expect(d.boxes).toHaveText(file.endsWith('Amber.whiteboard')?'Amber':'Birch');
  }
  if(count>2) {
    await d.app.evaluate(({dialog},dir)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[dir]});},d.dir);
    await d.menu('Add Folder');
  }
  return paths;
}

async function holdAirDrop(d:Desktop,result:Locator,leaf:Locator,x:number,y:number,shift=false) {
  await expect(result).toBeVisible();
  // A menu can be opening as Electron activates its window. Require the
  // actual result to be an actionable pointer target before measuring it.
  await result.hover({trial:true});
  return holdDrag(d.page,await interior(result.locator('.air-navigator-name')),await interior(leaf,x,y),shift);
}

const dropPoints = {top:[.5,.14],left:[.30,.5],bottom:[.5,.87],right:[.70,.5],replace:[.5,.5]} as const;

async function place(d:Desktop,result:Locator,leaf:Locator,side:keyof typeof dropPoints,cancel=false) {
  const [x,y]=dropPoints[side];
  const release=await holdAirDrop(d,result,leaf,x,y);
  const hint=dropHint(d.page);
  await expect(hint).toHaveAttribute('data-drop-side',side);
  await expect(hint).toHaveAttribute('data-legal','true');
  const preview=(await hint.boundingBox())!;
  await release(cancel);
  await expect(hint).toHaveCount(0);
  if(!cancel) await expect(nav(d)).toHaveCount(0);
  return preview;
}

async function createIn(d:Desktop,pane:Locator,text:string) {
  const viewport=(await pane.getByTestId('canvas').boundingBox())!;
  await d.create(text,viewport.x+viewport.width*.26,viewport.y+viewport.height*.29);
}

test('Air toggles by view, settles on scroll and yields the entire window to Settings',async({desk:d},info)=>{
  await fixture(d,12);
  await nativeAppearance(d.app);
  await openChat(d);
  await expect(d.page.getByRole('complementary',{name:'Chat'})).toBeVisible();
  const win=d.page.viewportSize()??await d.page.evaluate(()=>({width:innerWidth,height:innerHeight}));
  await controlS(d);
  const menu=nav(d);
  await expect(menu).toHaveAccessibleName('Whiteboards');
  await expect(menu.getByRole('option')).toHaveCount(4);
  await expect(menu.getByText('Navigate')).toHaveCount(0);
  await menu.dispatchEvent('wheel',{deltaY:370,deltaMode:0,bubbles:true,cancelable:true});
  await expect.poll(async()=>Number((await menu.locator('[aria-selected=true]').getAttribute('aria-posinset')))).toBeGreaterThan(1);
  await expect(menu).toHaveAttribute('data-air-moving','false');
  expect(await menu.locator('.air-navigator-result').count()).toBeLessThanOrEqual(7);
  await d.page.screenshot({path:info.outputPath('air.png')});
  await menu.getByRole('combobox').fill('Amber');
  await nativeKey(d,',');
  const settings=d.page.getByRole('dialog',{name:'Settings'});
  await expect(settings).toBeVisible();
  const bounds=(await settings.boundingBox())!;
  expect(bounds.x).toBe(0);expect(bounds.y).toBe(0);
  expect(bounds.width).toBeCloseTo(win.width,0);expect(bounds.height).toBeCloseTo(win.height,0);
  await expect(settings.getByText('Ask About Selection')).toHaveCount(0);
  await d.page.screenshot({path:info.outputPath('absolute.png')});
  await nativeKey(d,'H',true);
  await expect(settings).toBeVisible();
  await settings.getByRole('button',{name:'Done'}).click();
  await expect(menu.getByRole('combobox')).toHaveValue('Amber');
  await nativeKey(d,'H',true);
  await expect(menu).toHaveAccessibleName('Version History');
  await nativeKey(d,'H',true);await expect(menu).toHaveCount(0);
  await controlS(d);await expect(menu).toHaveAccessibleName('Version History');
  await controlS(d);await expect(menu).toHaveCount(0);
  await openAir(d);await nativeKey(d,'K');await expect(menu).toHaveCount(0);
});

test('drag to split, cancel, edit and undo only in the active board, then share one file in two views',async({desk:d},info)=>{
  const [fileA,fileB]=await fixture(d);
  await nativeAppearance(d.app);
  await openAir(d);
  await place(d,row(d,'Birch'),main(d),'bottom',true);
  await expect(panes(d)).toHaveCount(1);await expect(nav(d)).toBeVisible();
  await place(d,row(d,'Birch'),main(d),'right');
  await expect(panes(d)).toHaveCount(2);
  const other=panes(d).filter({hasText:'Birch'}).first();
  await createIn(d,other,'Two');
  await expect.poll(async()=>Object.keys((await disk(fileB)).boxes).length).toBe(2);
  await createIn(d,main(d),'One');
  await expect.poll(async()=>Object.keys((await disk(fileA)).boxes).length).toBe(2);
  await nativeKey(d,'Z');
  await expect(main(d).locator('[data-box-id]')).toHaveCount(1);
  await expect(other.locator('[data-box-id]')).toHaveCount(2);
  await openAir(d);
  await place(d,row(d,'Amber'),other,'bottom');
  await expect(panes(d)).toHaveCount(3);
  const duplicate=d.page.locator('[data-pane-id][data-active="true"]');
  await createIn(d,duplicate,'Shared edit');
  await expect(main(d).locator('[data-box-id]').filter({hasText:'Shared edit'})).toBeVisible();
  await expect.poll(async()=>Object.keys((await disk(fileA)).boxes).length).toBe(2);
  await expect(other.getByText('Shared edit')).toHaveCount(0);
  const divider=d.page.getByRole('separator',{name:'Resize left and right panes'});
  const start=(await main(d).boundingBox())!.width;
  await divider.press('Shift+ArrowLeft');
  await expect.poll(async()=>(await main(d).boundingBox())!.width).toBeLessThan(start);
  await d.page.screenshot({path:info.outputPath('nested.png')});
  await closePane(d,duplicate);
  await expect(panes(d)).toHaveCount(2);
  await expect(main(d).locator('[data-box-id]').filter({hasText:'Shared edit'})).toBeVisible();
  await closePane(d,other);
  await expect(panes(d)).toHaveCount(1);
});

test('a dragged version stays immutable across live changes, restore and undo',async({desk:d},info)=>{
  const [a]=await fixture(d);
  await d.app.evaluate(({BrowserWindow})=>{
    const w=BrowserWindow.getAllWindows()[0];
    for(const type of ['keyDown','keyUp'] as const)w.webContents.sendInputEvent({type,keyCode:'N',modifiers:['meta','alt']});
  });
  const naming=d.page.getByRole('dialog',{name:'Name Version'});
  await naming.getByRole('textbox').fill('Original layout');await naming.getByRole('textbox').press('Enter');
  await expect(naming).toHaveCount(0);
  await d.create('New content',240,230);
  await expect.poll(async()=>Object.keys((await disk(a)).boxes).length).toBe(2);
  const before=await readFile(a,'utf8');
  await openAir(d,true);
  const preview=await place(d,row(d,'Original layout'),main(d),'left');
  const frozen=d.page.locator('[data-snapshot=true]');
  await expect(frozen.locator('[data-version-box]')).toHaveText('Amber');
  await expect.poll(() => frozen.boundingBox()).toEqual(preview);
  const id=await frozen.getAttribute('data-pane-id');
  const release=await holdDrag(d.page,await interior(frozen.locator('.pane-caption')),await interior(main(d),.92,.82));
  const hint=dropHint(d.page);
  await expect(hint).toHaveAttribute('data-drop-side','bottom');
  await expect(hint).toHaveAttribute('data-legal','true');
  const moved=(await hint.boundingBox())!;
  await release();
  await expect(frozen).toHaveAttribute('data-pane-id',id!);
  await expect.poll(() => frozen.boundingBox()).toEqual(moved);
  await d.page.keyboard.press('Delete');
  expect(await readFile(a,'utf8')).toBe(before);
  await expect(main(d).locator('[data-box-id]')).toHaveCount(2);
  await d.page.screenshot({path:info.outputPath('version.png')});
  await frozen.getByRole('button',{name:'Restore Version'}).click();
  await expect(main(d).locator('[data-box-id]')).toHaveCount(1);
  await nativeKey(d,'Z');
  await expect(main(d).locator('[data-box-id]')).toHaveCount(2);
  await expect(frozen.locator('[data-version-box]')).toHaveText('Amber');
});

test('two files keep independent chat and drafts when focus changes',async({desk:d})=>{
  await fixture(d);
  await configureFixtureCodex(d);
  await openAir(d);
  await place(d,row(d,'Birch'),main(d),'right');
  await openChat(d);
  const chat=d.page.getByRole('complementary',{name:'Chat'});
  await chat.getByRole('textbox',{name:'Message'}).fill('Add a box named Added by Codex and connect it to an existing box.');
  await chat.getByRole('button',{name:'Send',exact:true}).click();
  await expect(chat.getByRole('button',{name:'Accept',exact:true})).toBeVisible();
  await main(d).getByTestId('canvas').click({position:{x:60,y:80}});
  await expect(chat.getByRole('button',{name:'Accept',exact:true})).toBeVisible();
  await expect(main(d).locator('[data-draft-box-id]')).toHaveCount(0);
  await panes(d).filter({hasText:'Birch'}).getByTestId('canvas').click({position:{x:60,y:80}});
  await chat.getByRole('button',{name:'Accept',exact:true}).click();
  await expect(panes(d).filter({hasText:'Birch'}).locator('[data-box-id]').filter({hasText:'Added by Codex'})).toBeVisible();
  await expect(main(d).locator('[data-box-id]')).toHaveCount(1);
});

test('multiple historical drops stay pinned when the live file reloads externally', async({desk:d},info)=>{
  const [file]=await fixture(d);
  const name=async(label:string)=>{
    await d.app.evaluate(({BrowserWindow})=>{
      const w=BrowserWindow.getAllWindows()[0];w.focus();
      for(const type of ['keyDown','keyUp'] as const) w.webContents.sendInputEvent({type,keyCode:'N',modifiers:['meta','alt']});
    });
    const input=d.page.getByRole('dialog',{name:'Name Version'}).getByRole('textbox');
    await input.fill(label);
    await input.press('Enter');
    await expect(input).toHaveCount(0);
  };
  await name('Before');
  await d.create('Later',160,180);
  await name('After');
  await d.menu('Save');
  await expect.poll(async()=>Object.keys((await disk(file)).boxes).length).toBe(2);
  await openAir(d,true);
  await place(d,row(d,'Before'),main(d),'right');
  await openAir(d,true);
  await place(d,row(d,'After'),panes(d).filter({hasText:'Before'}),'top');
  const older=panes(d).filter({hasText:'Before'}),newer=panes(d).filter({has:d.page.locator('[data-version-box]').filter({hasText:'Later'})});
  await expect(newer.locator('.pane-caption')).toHaveText('Amber');
  await expect(older.locator('[data-version-box]')).toHaveCount(1);
  await expect(newer.locator('[data-version-box]')).toHaveCount(2);
  const original=await disk(file);
  original.boxes.a.text='Live replacement';
  await writeFile(file,JSON.stringify(original));
  await expect(main(d).locator('[data-box-id="a"]')).toHaveText('Live replacement');
  await expect(older.locator('[data-version-box="a"]')).toHaveText('Amber');
  await expect(newer.locator('[data-version-box="a"]')).toHaveText('Amber');
  await expect(newer.locator('.pane-caption')).toHaveText('Amber · After');
  const camera=await older.locator('.wb-world').getAttribute('style');
  const beforeZoom=await newer.locator('.wb-world').getAttribute('style');
  await nativeKey(d,'-');
  await expect(newer.locator('.wb-world')).not.toHaveAttribute('style',beforeZoom!);
  expect(await older.locator('.wb-world').getAttribute('style')).toBe(camera);
  await d.page.screenshot({path:info.outputPath('compare.png')});
  await closePane(d,newer);
  await expect(panes(d)).toHaveCount(2);
  await closePane(d,older);
  await expect(panes(d)).toHaveCount(1);
  expect(await disk(file)).toEqual(original);
});

test('a canceled last-view close preserves its draft and a background document stays editable', async({desk:d})=>{
  await fixture(d);
  await openAir(d);
  await place(d,row(d,'Birch'),main(d),'top');
  await nativeKey(d,'N');
  const unsaved=d.page.locator('[data-pane-id][aria-label=Untitled]');
  await expect(unsaved).toHaveCount(1);
  await createIn(d,unsaved,'Keep me');
  await expect(unsaved.getByLabel('Edited')).toHaveCount(0);
  await d.app.evaluate(({dialog})=>{dialog.showMessageBox=async()=>({response:2,checkboxChecked:false});});
  await closePane(d,unsaved);
  await expect(unsaved.locator('[data-box-id]')).toHaveText('Keep me');
  await createIn(d,main(d),'Unrelated');
  await expect(main(d).locator('[data-box-id]')).toHaveCount(2);
  await expect(unsaved.locator('[data-box-id]')).toHaveText('Keep me');
  await d.app.evaluate(({dialog})=>{dialog.showMessageBox=async()=>({response:1,checkboxChecked:false});});
  await closePane(d,unsaved);
  await expect(panes(d)).toHaveCount(1);
});

test('Reduce Motion steps instantly through Air without animation',async({desk:d})=>{
  await fixture(d,12);
  await d.page.emulateMedia({reducedMotion:'reduce'});
  const menu=await openAir(d);
  await menu.dispatchEvent('wheel',{deltaY:200,bubbles:true,cancelable:true});
  await expect(menu.locator('[aria-selected=true]')).toHaveAttribute('aria-posinset','3');
  await expect(menu).toHaveAttribute('data-air-moving','false');
  await menu.getByRole('combobox').press('ArrowUp');
  await expect(menu.locator('[aria-selected=true]')).toHaveAttribute('aria-posinset','2');
  await expect(menu).toHaveAttribute('data-air-moving','false');
});

test('Air replaces a pane at its center and splits at its edge',async({desk:d})=>{
  await fixture(d);
  await openAir(d);
  await place(d,row(d,'Birch'),main(d),'right');
  await expect(panes(d)).toHaveCount(2);
  const birch=panes(d).filter({hasText:'Birch'});
  const slot=(await birch.boundingBox())!;
  await openAir(d);
  const preview=await place(d,row(d,'Amber'),birch,'replace');
  expect(preview).toEqual(slot);
  await expect(panes(d)).toHaveCount(2);
  await expect(panes(d).filter({hasText:'Birch'})).toHaveCount(0);
  const added=d.page.locator('[data-pane-id]:not([data-pane-id="main"])');
  await expect(added.locator('[data-box-id]')).toHaveText('Amber');
  const addedId=(await added.getAttribute('data-pane-id'))!;
  await expect.poll(() => added.boundingBox()).toEqual(preview);
  await openAir(d);
  const amber=d.page.locator('[data-pane-id="'+addedId+'"]');
  await place(d,row(d,'Birch'),amber,'bottom');
  await expect(panes(d)).toHaveCount(3);
  await expect(amber.locator('[data-box-id]')).toHaveText('Amber');
  await expect(panes(d).filter({hasText:'Birch'})).toHaveCount(1);
});

test('Shift leaves the Air drag preview and committed geometry unchanged',async({desk:d})=>{
  await fixture(d);
  await openAir(d);
  const {page}=d;
  const release=await holdAirDrop(d,row(d,'Birch'),main(d),.88,.5);
  const hint=dropHint(page);
  await expect(hint).toHaveAttribute('data-drop-side','right');
  await expect(hint).toHaveAttribute('data-legal','true');
  const preview=(await hint.boundingBox())!;
  await page.keyboard.down('Shift');
  const sameZone=await interior(main(d),.89,.5);
  await page.mouse.move(sameZone.x,sameZone.y);
  await expect(hint).toHaveAttribute('data-drop-side','right');
  expect(await hint.boundingBox()).toEqual(preview);
  await release();
  await page.keyboard.up('Shift');
  await expect(hint).toHaveCount(0);
  await expect(panes(d)).toHaveCount(2);
  await expect.poll(() => panes(d).filter({hasText:'Birch'}).boundingBox()).toEqual(preview);
});

test('Air refuses a center drop onto an unsaved document’s only pane and accepts an explicit split',async({desk:d})=>{
  await fixture(d);
  await openAir(d);
  await place(d,row(d,'Birch'),main(d),'top');
  await nativeKey(d,'N');
  const unsaved=d.page.locator('[data-pane-id][aria-label=Untitled]');
  await expect(unsaved).toHaveCount(1);
  await createIn(d,unsaved,'Keep me');
  await d.app.evaluate(({dialog})=>{
    dialog.showMessageBox=async()=>{Object.assign(globalThis,{prompted:true});return {response:2,checkboxChecked:false};};
  });
  await openAir(d);
  const release=await holdAirDrop(d,row(d,'Amber'),unsaved,.5,.5,true);
  const hint=dropHint(d.page);
  await expect(hint).toHaveAttribute('data-drop-side','replace');
  await expect(hint).toHaveAttribute('data-legal','false');
  await expectWholePane(hint,unsaved);
  await release();
  await expect(hint).toHaveCount(0);
  await expect(nav(d)).toBeVisible();
  await expect(panes(d)).toHaveCount(2);
  await expect(unsaved.locator('[data-box-id]')).toHaveText('Keep me');
  await place(d,row(d,'Amber'),unsaved,'bottom');
  await expect(panes(d)).toHaveCount(3);
  await expect(unsaved.locator('[data-box-id]')).toHaveText('Keep me');
  expect(await d.app.evaluate(()=>Reflect.get(globalThis,'prompted')??false)).toBe(false);
});
