import { copyFile, readFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { test, expect, disk, templateFile, type Desktop, replaceFile } from './desktop';
import { nativeKey, configureFixtureCodex } from './settings-helpers';
import { nativeAppearance } from './appearance-helper';
import { closeChat, openChat, placeCurrentToolOnMainRight } from './tool-helpers';

const addRequest = 'Add a box named Added by Codex and connect it to an existing box.';
const delayedRequest = 'Add a box named Delayed Codex edit and connect it to an existing box.';

async function openFixture(desk: Desktop) {
  const file = path.join(desk.dir, 'edit.whiteboard');
  await copyFile(templateFile, file);
  await desk.open(file);
  await expect(desk.arrows).toHaveCount(1);
  await configureFixtureCodex(desk);
  await openChat(desk);
  return file;
}

async function ask(desk: Desktop, message: string) {
  await desk.page.getByRole('textbox',{name:'Message'}).fill(message);
  await desk.page.getByRole('button',{name:'Send',exact:true}).click();
}

test('a connected draft is visible off disk and applies as one undoable edit',async({desk})=>{
  const file=await openFixture(desk); const initial=await disk(file);
  const {page}=desk;
  const chat=page.getByRole('complementary',{name:'Chat'});
  const preview=page.locator('[data-draft-box-id="codex-added"]');
  await ask(desk,addRequest);
  await expect(preview).toBeVisible();
  await expect(preview).toHaveCSS('pointer-events','none');
  await expect(page.locator('[data-draft-arrow-id="codex-edge"] path')).toBeVisible();
  await expect(chat.getByRole('group',{name:'Assistant'})).toHaveCount(0);
  await expect(desk.box('Added by Codex')).toHaveCount(0);
  await expect(desk.arrows).toHaveCount(1);
  expect(await disk(file)).toEqual(initial);
  const visibility = chat.getByRole('button', { name: 'Show draft layer' });
  await visibility.click();
  await expect(visibility).toHaveAttribute('aria-pressed', 'false');
  await expect(preview).toBeHidden();
  expect(await disk(file)).toEqual(initial);
  await visibility.click();
  await expect(preview).toBeVisible();
  await page.getByTestId('canvas').dispatchEvent('wheel',{deltaX:2500,deltaY:2500,bubbles:true,cancelable:true});
  await expect(preview).not.toBeInViewport();
  await chat.getByRole('button',{name:'View draft'}).click();
  await expect(preview).toBeInViewport();
  await closeChat(desk);
  await expect(preview).toBeInViewport();
  await page.getByRole('button',{name:'Open Draft'}).click();
  await placeCurrentToolOnMainRight(desk);
  await chat.getByRole('button',{name:'Apply to board',exact:true}).click();
  await expect(chat.getByRole('button',{name:'Apply to board',exact:true})).toHaveCount(0);
  await expect(preview).toHaveCount(0);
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

test('an in-flight draft merges with an unrelated external edit on Apply',async({desk})=>{
  const file=await openFixture(desk);
  await ask(desk,delayedRequest);
  await expect(desk.page.getByRole('button',{name:'Stop'})).toBeVisible();
  const current=await disk(file);current.boxes.claim.text='Externally revised';
  const raw=JSON.stringify(current,null,4)+'\n';
  await replaceFile(file,raw);await expect(desk.box('Externally revised')).toBeVisible();
  await expect(desk.page.getByRole('button',{name:'Stop'})).toHaveCount(0);
  const preview=desk.page.locator('[data-draft-box-id="codex-delayed"]');
  await expect(preview).toBeVisible();
  expect(await readFile(file,'utf8')).toBe(raw);
  await expect(desk.boxes).toHaveCount(2);
  await desk.page.getByRole('button',{name:'Apply to board',exact:true}).click();
  await expect.poll(async()=>Boolean((await disk(file)).boxes['codex-delayed'])).toBe(true);
  expect((await disk(file)).boxes.claim.text).toBe('Externally revised');
});

test('reviewing a draft after an overlapping live edit keeps it available on conflict',async({desk})=>{
  const file=await openFixture(desk);
  const {page}=desk;
  const chat=page.getByRole('complementary',{name:'Chat'});
  const preview=page.locator('[data-draft-box-id="claim"]');
  await ask(desk,'Rename claim to Draft title');
  await expect(preview).toHaveText('Draft title');
  await ask(desk,'What would be on the board?');
  await expect(chat.getByRole('group',{name:'Assistant'})).toContainText('Boxes: Draft title');
  await expect(preview).toBeVisible();
  await ask(desk,'Wait');
  await chat.getByRole('button',{name:'Stop',exact:true}).click();
  await expect(chat.getByRole('status')).toHaveText('Stopped.');
  await expect(preview).toBeVisible();
  const live=await disk(file); live.boxes.claim.text='Conflicting live title';
  const raw=JSON.stringify(live,null,2)+'\n';
  await replaceFile(file,raw);
  const visibility=chat.getByRole('button',{name:'Show draft layer'});
  await visibility.click(); await expect(desk.box('Conflicting live title')).toBeVisible();
  await visibility.click(); await expect(desk.box('Conflicting live title')).toHaveCount(0);
  await chat.getByRole('button',{name:'Apply to board',exact:true}).click();
  await expect(chat.getByRole('status')).toContainText(/draft conflicts/i);
  await expect(preview).toBeVisible();
  await chat.getByRole('button',{name:'Discard',exact:true}).click();
  await expect(preview).toHaveCount(0);
  expect(await readFile(file,'utf8')).toBe(raw);
});

test('draft marks render in both appearances and stay with the original board when Chat is replaced',async({desk},info)=>{
  const file=await openFixture(desk);
  const {page}=desk;
  const initial=await readFile(file,'utf8');
  await ask(desk,'Remove claim and move evidence');
  const chat=page.getByRole('complementary',{name:'Chat'});
  await expect(chat.getByRole('region',{name:'Proposed changes'})).toBeVisible();
  const removal=page.locator('[data-draft-box-outline="claim"] .wb-draft-mark');
  const connector=page.locator('[data-draft-arrow-id="supports"] .wb-draft-connector.is-removed');
  const moved=page.locator('[data-draft-box-id="evidence"]');
  for (const theme of ['light','dark'] as const) {
    await nativeAppearance(desk.app,theme);
    await expect.poll(()=>page.evaluate(()=>matchMedia('(prefers-color-scheme: dark)').matches)).toBe(theme==='dark');
    await expect(removal).toBeAttached();
    expect(await removal.evaluate(el => getComputedStyle(el).stroke)).toBe(await removal.evaluate(el => { const copy=document.createElement('span'); copy.style.color='var(--draft-ink)'; el.parentElement!.closest('.wb-draft-overlay')!.append(copy); const value=getComputedStyle(copy).color; copy.remove(); return value; }));
    await expect(connector).toBeVisible();
    await expect(moved).toHaveCSS('left','160px');
    await expect(desk.boxes).toHaveCount(0);
    await expect(desk.arrows).toHaveCount(0);
    await mkdir(info.outputDir,{recursive:true});
    await page.screenshot({path:info.outputPath('draft-'+theme+'.png')});
  }
  await ask(desk,delayedRequest);
  await expect(chat.getByRole('button',{name:'Stop',exact:true})).toBeVisible();
  await desk.menu('New');
  const fresh=page.locator('[data-pane-id][aria-label="Untitled"]');
  await expect(fresh).toHaveCount(1);
  await expect(fresh.locator('[data-box-id],.wb-draft-overlay')).toHaveCount(0);
  await expect(page.locator('[data-pane-id="main"] .wb-draft-overlay')).toHaveCount(1);
  await expect(chat).toHaveCount(0);
  await page.locator('[data-pane-id="main"] .pane-caption').click();
  await nativeKey(desk,'W');
  await expect(page.locator('.wb-draft-overlay')).toHaveCount(0);
  expect(await readFile(file,'utf8')).toBe(initial);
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
