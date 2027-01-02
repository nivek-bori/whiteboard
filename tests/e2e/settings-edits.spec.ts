import { copyFile, readFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { test, expect, disk, templateFile, type Desktop, replaceFile } from './desktop';
import { nativeKey, configureFixtureCodex, openSettings, selectSettingsCategory } from './settings-helpers';
import { nativeAppearance, withRelaunchedProfile } from './appearance-helper';
import { closeChat, openChat, placeCurrentToolOnMainRight } from './tool-helpers';
import { editorText } from './text-editor-helpers';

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
  await page.getByTestId('canvas').dispatchEvent('wheel',{deltaX:2500,deltaY:2500,bubbles:true,cancelable:true});
  await expect(preview).not.toBeInViewport();
  await chat.getByRole('button',{name:'Hide changes',exact:true}).click();
  await expect(preview).toBeHidden();
  expect(await disk(file)).toEqual(initial);
  await chat.getByRole('button',{name:'View changes',exact:true}).click();
  await expect(preview).toBeVisible();
  await expect(preview).toBeInViewport();
  await closeChat(desk);
  await expect(preview).toBeInViewport();
  await page.getByRole('button',{name:'Open Draft'}).click();
  await placeCurrentToolOnMainRight(desk);
  await chat.getByRole('button',{name:'Accept',exact:true}).click();
  await expect(chat.getByRole('button',{name:'Accept',exact:true})).toHaveCount(0);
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
  await desk.page.getByRole('button',{name:'Accept',exact:true}).click();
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
  await chat.getByRole('button',{name:'Hide changes',exact:true}).click();
  await expect(desk.box('Conflicting live title')).toBeVisible();
  await chat.getByRole('button',{name:'View changes',exact:true}).click();
  await expect(desk.box('Conflicting live title')).toHaveCount(0);
  await chat.getByRole('button',{name:'Accept',exact:true}).click();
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
  await expect(chat.getByRole('region',{name:'Drafts',exact:true})).toBeVisible();
  const removal=page.locator('[data-draft-box-outline="claim"] .wb-draft-mark');
  const connector=page.locator('[data-draft-arrow-id="supports"] .wb-draft-connector.is-removed');
  const moved=page.locator('[data-draft-box-id="evidence"]');
  for (const theme of ['dark'] as const) {
    await nativeAppearance(desk.app);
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

test('Settings is tabbed with a search field; zoom keys preserve draft, center, and blurred percentage chip',async({desk},info)=>{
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
  await expect(zoom).not.toHaveCSS('box-shadow','none');
  await expect(zoom).toHaveCSS('border-top-width','0px');
  await expect(zoom).toHaveCSS('backdrop-filter','blur(10px)');
  await expect(zoom).toHaveCSS('border-radius','8px');
  await desk.box('Zoom anchor').dblclick();
  await desk.draft.fill('Keep this draft');
  await nativeKey(desk,'=',true);await expect(zoom).toHaveAccessibleName('Zoom 125%');
  await expect(desk.draft).toBeFocused();await expect.poll(() => editorText(desk.draft)).toBe('Keep this draft');
  await desk.tool('Meta+Enter');
  await page.getByRole('button',{name:'Settings',exact:true}).first().click();
  const settings=page.getByRole('dialog',{name:'Settings'});
  await expect(settings.getByRole('searchbox',{name:'Search settings'})).toBeVisible();
  await expect(settings.getByRole('tab')).toHaveText(['Keyboard shortcuts','Chat connection','Editing']);
  await expect(settings.getByRole('tab',{name:'Keyboard shortcuts'})).toHaveAttribute('aria-selected','true');
  await expect(settings.getByRole('heading',{name:'Keyboard shortcuts',exact:true})).toBeVisible();
  await expect(settings.getByRole('button',{name:/back to app/i})).toHaveCount(0);
  await selectSettingsCategory(settings,'Chat connection');
  await expect(settings.getByRole('heading',{name:'Chat connection',exact:true})).toBeVisible();
  await expect(settings.getByRole('button',{name:/reset|default/i})).toHaveCount(0);
  await mkdir(info.outputDir,{recursive:true});
  for(const category of ['Keyboard shortcuts','Chat connection'] as const) {
    await selectSettingsCategory(settings,category);
    for(const mode of ['dark'] as const) {
      await nativeAppearance(desk.app);
      await expect.poll(()=>page.evaluate(()=>matchMedia('(prefers-color-scheme: dark)').matches)).toBe(mode==='dark');
      await page.screenshot({path:info.outputPath(`settings-${category.split(' ')[0].toLowerCase()}-${mode}.png`)});
    }
  }
  await page.keyboard.press('Escape'); await expect(settings).toHaveCount(0);
  await expect(desk.box('Keep this draft')).toBeVisible();
  await nativeKey(desk,',');await expect(settings).toBeVisible();
  await settings.getByRole('button',{name:'Done'}).click();
  await zoom.click();const menu=page.getByRole('group',{name:'Zoom actions'});
  const zoomOut=menu.getByRole('button',{name:'Zoom Out'});
  await expect(zoomOut).toHaveCSS('white-space','nowrap');
  const actions=(await menu.boundingBox())!;
  expect(actions.y).toBeGreaterThanOrEqual(canvasRect.y);
  expect(actions.x+actions.width).toBeLessThanOrEqual(canvasRect.x+canvasRect.width);
  await zoomOut.click();await expect(zoom).toHaveAccessibleName('Zoom 100%');
  await canvas.dispatchEvent('wheel',{ctrlKey:true,deltaY:500,clientX:centerX,clientY:centerY,bubbles:true,cancelable:true});
  await expect(zoom).toHaveAccessibleName('Zoom 5%');
  await nativeKey(desk,'-');
  await expect(zoom).toHaveAccessibleName('Zoom 5%');
});

test('Settings categories retain grouped shortcuts without tree controls',async({desk})=>{
  const {page}=desk;
  const settings=await openSettings(desk);
  const tablist=settings.getByRole('tablist',{name:'Settings categories'});
  await expect(tablist).toHaveAttribute('aria-orientation','vertical');
  const shortcuts=tablist.getByRole('tab',{name:'Keyboard shortcuts',exact:true});
  const codex=tablist.getByRole('tab',{name:'Chat connection',exact:true});
  const editing=tablist.getByRole('tab',{name:'Editing',exact:true});
  await expect(tablist.getByRole('tab')).toHaveCount(3);
  await expect(shortcuts).toHaveAttribute('tabindex','0');
  await expect(codex).toHaveAttribute('tabindex','-1');
  await expect(settings.getByRole('heading',{level:3})).toHaveText(['Workspace','View','Edit','AI']);
  const rowNames=async(title:string)=>settings.getByRole('group',{name:title,exact:true}).locator('dt').allTextContents();
  expect(await rowNames('Workspace')).toEqual(['New','Toggle Sidebar','Switch Whiteboard','Version History','Name Version']);
  expect(await rowNames('View')).toEqual(['Zoom In','Zoom Out','Local Graph','Zen Mode']);
  expect(await rowNames('Edit')).toEqual(['Copy','Cut','Paste','Duplicate']);
  expect(await rowNames('AI')).toEqual(['Open Chat','Add to Chat Context','Choose Model']);
  await expect(settings.getByRole('slider')).toHaveCount(0);
  await shortcuts.focus();
  await page.keyboard.press('ArrowDown');
  await expect(codex).toHaveAttribute('aria-selected','true');
  await expect(codex).toBeFocused();
  await expect(settings.getByRole('tabpanel',{name:'Chat connection'}).getByRole('button',{name:/Check connection|Retry connection/})).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await expect(editing).toHaveAttribute('aria-selected','true');
  await expect(settings.getByRole('combobox',{name:'Indent size'})).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await expect(shortcuts).toHaveAttribute('aria-selected','true');
  await page.keyboard.press('End');
  await expect(editing).toHaveAttribute('aria-selected','true');
  await page.keyboard.press('Home');
  await expect(shortcuts).toHaveAttribute('aria-selected','true');
});

test('Settings stays usable at the minimum window size',async({desk})=>{
  const {page}=desk;
  const settings=await openSettings(desk);
  const bounds=async(locator:typeof settings)=>(await locator.boundingBox())!;
  const tablist=settings.getByRole('tablist');
  const panel=settings.getByRole('tabpanel');
  const wide=[await bounds(tablist),await bounds(panel)];
  expect(wide[0].x+wide[0].width).toBeLessThanOrEqual(wide[1].x+1);

  await desk.app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(580,400));
  await expect.poll(()=>page.evaluate(()=>innerWidth)).toBeLessThanOrEqual(580);
  const narrow=[await bounds(tablist),await bounds(panel)];
  expect(narrow[0].y+narrow[0].height).toBeLessThanOrEqual(narrow[1].y+1);
  for(const locator of [settings.getByRole('searchbox'),settings.getByRole('tab').first(),settings.getByRole('tab').last(),settings.getByRole('button',{name:'Done'})]) {
    await expect.poll(async()=>{
      const box=await bounds(locator);
      const width=await page.evaluate(()=>innerWidth);
      return box.x>=0 && box.x+box.width<=width+1;
    }).toBe(true);
  }
  expect(await settings.evaluate(dialog=>dialog.scrollWidth<=dialog.clientWidth)).toBe(true);
  expect(await panel.evaluate(element=>element.scrollWidth<=element.clientWidth)).toBe(true);
  await selectSettingsCategory(settings,'Chat connection');
  await expect(settings.getByRole('combobox', {name:'Provider'})).toBeInViewport();
  expect(await panel.evaluate(element=>element.scrollWidth<=element.clientWidth)).toBe(true);
  const instructions=settings.getByRole('textbox',{name:'Additional instructions for the AI'});
  await instructions.scrollIntoViewIfNeeded();
  await expect(instructions).toBeInViewport();
});

test('Settings search lists matches under their category headings and Escape clears before closing',async({desk})=>{
  const {page}=desk;
  const settings=await openSettings(desk);
  const search=settings.getByRole('searchbox',{name:'Search settings'});
  const results=settings.getByRole('region',{name:'Search results'});
  await search.fill('force');
  await expect(results).toBeVisible();
  await expect(settings.getByRole('tabpanel')).toHaveCount(0);
  await expect(results.getByRole('status')).toHaveText('No settings match “force”.');
  await expect(results.getByRole('slider')).toHaveCount(0);
  await expect(results.getByRole('group',{name:'Default layout',exact:true})).toHaveCount(0);

  await search.fill('offset');
  await expect(results.getByRole('status')).toHaveText('No settings match “offset”.');
  await search.fill('graph');
  await expect(results.getByRole('heading',{level:2})).toHaveText(['Keyboard shortcuts']);
  await expect(results.locator('dt')).toHaveText(['Local Graph']);

  await search.fill('zen');
  await expect(results.getByRole('heading',{level:2})).toHaveText(['Keyboard shortcuts']);
  await expect(results.getByRole('heading',{level:3})).toHaveText(['View']);
  await expect(results.locator('dt')).toHaveText(['Zen Mode']);

  await search.fill('TREE');
  await expect(results.getByRole('status')).toHaveText('No settings match “TREE”.');

  await search.fill('additional instructions');
  await expect(results.getByRole('heading',{level:2})).toHaveText(['Chat connection']);
  await expect(results.getByRole('textbox',{name:'Additional instructions for the AI'})).toBeVisible();

  await search.fill('no such setting');
  await expect(results.getByRole('status')).toHaveText('No settings match “no such setting”.');

  await search.fill('zen');
  await page.keyboard.press('Escape');
  await expect(search).toHaveValue('');
  await expect(results).toHaveCount(0);
  await expect(settings).toBeVisible();
  await expect(settings.getByRole('tabpanel',{name:'Keyboard shortcuts'})).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(settings).toHaveCount(0);

  await openSettings(desk);
  await search.fill('zen');
  await page.keyboard.press('Tab');
  await expect(settings.getByRole('tab',{name:'Keyboard shortcuts'})).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(search).toHaveValue('');
  await expect(settings).toBeVisible();
  await search.fill('zen');
  await settings.getByRole('tab',{name:'Chat connection'}).click();
  await expect(search).toHaveValue('');
  await expect(settings.getByRole('tabpanel',{name:'Chat connection'})).toBeVisible();
});

test('Additional AI instructions save after a pause and on blur, persist, and report a rejected save',async({desk})=>{
  const {page}=desk;
  const file=path.join(desk.dir,'profile','chat-instructions.json');
  const saved=async()=>{
    try { return JSON.parse(await readFile(file,'utf8')).text as string; } catch { return null; }
  };
  const settings=await openSettings(desk,'Chat connection');
  const field=settings.getByRole('textbox',{name:'Additional instructions for the AI'});
  const group=settings.getByRole('group',{name:'Additional instructions for the AI'});
  await expect(settings.getByText('Added to the system prompt for every chat request.',{exact:true})).toBeVisible();
  await expect(field).toHaveAttribute('maxlength','4000');
  await expect(field).toHaveValue('');
  expect(await saved()).toBeNull();

  await field.fill('Always answer in French.');
  await expect.poll(saved).toBe('Always answer in French.');
  await expect(group).toHaveAttribute('aria-busy','false');

  await field.fill('Prefer short labels.\nUse metric units.');
  await field.blur();
  await expect.poll(saved).toBe('Prefer short labels.\nUse metric units.');

  await field.fill('Typed right before closing.');
  await settings.getByRole('button',{name:'Done'}).click();
  await expect(settings).toHaveCount(0);
  await expect.poll(saved).toBe('Typed right before closing.');

  const reopened=await openSettings(desk,'Chat connection');
  await expect(reopened.getByRole('textbox',{name:'Additional instructions for the AI'})).toHaveValue('Typed right before closing.');
  await reopened.getByRole('textbox',{name:'Additional instructions for the AI'}).evaluate(element=>element.removeAttribute('maxlength'));
  await reopened.getByRole('textbox',{name:'Additional instructions for the AI'}).fill('x'.repeat(4001));
  await reopened.getByRole('textbox',{name:'Additional instructions for the AI'}).blur();
  await expect(reopened.getByRole('alert')).toHaveText('Couldn’t save the instructions. Try again.');
  expect(await saved()).toBe('Typed right before closing.');
  await reopened.getByRole('textbox',{name:'Additional instructions for the AI'}).fill('Recovered.');
  await expect.poll(saved).toBe('Recovered.');
  await expect(reopened.getByRole('alert')).toHaveCount(0);
  await selectSettingsCategory(reopened,'Keyboard shortcuts');
  await selectSettingsCategory(reopened,'Chat connection');
  await expect(reopened.getByRole('textbox',{name:'Additional instructions for the AI'})).toHaveValue('Recovered.');
  await withRelaunchedProfile(desk,async other=>{
    const after=await openSettings(other,'Chat connection');
    await expect(after.getByRole('textbox',{name:'Additional instructions for the AI'})).toHaveValue('Recovered.');
  });
});
