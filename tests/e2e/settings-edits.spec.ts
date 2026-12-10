import { copyFile, readFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { test, expect, disk, templateFile, type Desktop, replaceFile } from './desktop';
import { nativeKey, configureFixtureCodex } from './settings-helpers';
import { nativeAppearance } from './appearance-helper';

const addRequest = 'Add a box named Added by Codex and connect it to an existing box.';
const delayedRequest = 'Add a box named Delayed Codex edit and connect it to an existing box.';

async function openFixture(desk: Desktop) {
  const file = path.join(desk.dir, 'edit.whiteboard');
  await copyFile(templateFile, file);
  await desk.open(file);
  await expect(desk.arrows).toHaveCount(1);
  await configureFixtureCodex(desk);
  await desk.page.getByRole('button',{name:'Show Codex Sidebar'}).click();
  return file;
}

async function ask(desk: Desktop, message: string) {
  await desk.page.getByRole('textbox',{name:'Message Codex'}).fill(message);
  await desk.page.getByRole('button',{name:'Send',exact:true}).click();
}

test('Codex adds a connected box as a single undoable, saved edit',async({desk})=>{
  const file=await openFixture(desk); const initial=await disk(file);
  await ask(desk,addRequest);
  await expect(desk.box('Added by Codex')).toHaveCount(1);
  await expect(desk.arrows).toHaveCount(2);
  await expect.poll(async()=>Boolean((await disk(file)).boxes['codex-added'])).toBe(true);
  const edited=await disk(file);
  expect(edited.arrows.supports).toEqual(initial.arrows.supports);
  expect(edited.arrows['codex-edge'].to).toBe('codex-added');
  await desk.page.getByTestId('canvas').focus();
  await desk.tool('Meta+z');
  await expect.poll(()=>disk(file)).toEqual(initial);
  await expect(desk.arrows).toHaveCount(1);
  await desk.tool('Meta+Shift+z');
  await expect.poll(()=>disk(file)).toEqual(edited);
});

test('external replacement invalidates an in-flight Codex edit',async({desk})=>{
  const file=await openFixture(desk);
  await ask(desk,delayedRequest);
  await expect(desk.page.getByRole('button',{name:'Stop'})).toBeVisible();
  const current=await disk(file);current.boxes.claim.text='Externally revised';
  const raw=JSON.stringify(current,null,4)+'\n';
  await replaceFile(file,raw);await expect(desk.box('Externally revised')).toBeVisible();
  await expect(desk.page.getByRole('button',{name:'Stop'})).toHaveCount(0);
  await expect(desk.page.getByRole('log',{name:'Codex messages'})).toContainText(/board changed/i);
  expect(await readFile(file,'utf8')).toBe(raw);
  await expect(desk.boxes).toHaveCount(2);
  await expect(desk.page.getByRole('textbox',{name:'Message Codex'})).toHaveValue(delayedRequest);
});

test('Settings hosts both sections; zoom keys preserve draft, center, and plain percentage',async({desk},info)=>{
  const {page}=desk;
  await desk.create('Zoom anchor',200,150);
  const before=await desk.box('Zoom anchor').boundingBox();
  const canvas=page.getByTestId('canvas');
  const canvasRect=(await canvas.boundingBox())!;
  const centerX=canvasRect.x+canvasRect.width/2,centerY=canvasRect.y+canvasRect.height/2;
  await nativeKey(desk,'=');
  const zoom=page.getByRole('button',{name:/^Zoom \d+%$/});
  await expect(zoom).toHaveAccessibleName('Zoom 125%');
  const after=(await desk.box('Zoom anchor').boundingBox())!;
  expect(after.x).toBeCloseTo(centerX+1.25*(before!.x-centerX),1);
  expect(after.y).toBeCloseTo(centerY+1.25*(before!.y-centerY),1);
  await nativeKey(desk,'-');await expect(zoom).toHaveAccessibleName('Zoom 100%');
  await zoom.hover();
  await expect(zoom).toHaveCSS('box-shadow','none');
  await expect(zoom).toHaveCSS('border-top-width','0px');
  await expect(zoom).toHaveCSS('background-color','rgba(0, 0, 0, 0)');
  await desk.box('Zoom anchor').dblclick();
  await desk.draft.fill('Keep this draft');
  await nativeKey(desk,'=',true);await expect(zoom).toHaveAccessibleName('Zoom 125%');
  await expect(desk.draft).toBeFocused();await expect(desk.draft).toHaveValue('Keep this draft');
  await desk.tool('Meta+Enter');
  await page.getByRole('button',{name:'Settings',exact:true}).first().click();
  const settings=page.getByRole('dialog',{name:'Settings'});
  await expect(settings.getByRole('heading',{name:'Shortcuts'})).toBeVisible();
  await expect(settings.getByRole('heading',{name:'Codex connection',exact:true})).toBeVisible();
  await expect(settings.getByRole('button',{name:/reset|default/i})).toHaveCount(0);
  await mkdir(info.outputDir,{recursive:true});
  for(const mode of ['light','dark'] as const) {
    await nativeAppearance(desk.app,mode);
    await expect.poll(()=>page.evaluate(()=>matchMedia('(prefers-color-scheme: dark)').matches)).toBe(mode==='dark');
    await page.screenshot({path:info.outputPath('settings-'+mode+'.png')});
  }
  await page.keyboard.press('Escape'); await expect(settings).toHaveCount(0);
  await expect(desk.box('Keep this draft')).toBeVisible();
  await nativeKey(desk,',');await expect(settings).toBeVisible();
  await settings.getByRole('button',{name:'Done'}).click();
  await zoom.click();const menu=page.getByRole('group',{name:'Zoom actions'});
  await menu.getByRole('button',{name:'Zoom Out'}).click();await expect(zoom).toHaveAccessibleName('Zoom 100%');
});
