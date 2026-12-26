import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { configureFixtureCodex, openSettings, nativeKey as shortcut } from './settings-helpers';
import { test, expect, disk, interior, templateFile, type Desktop } from './desktop';
import { nativeAppearance, withRelaunchedProfile } from './appearance-helper';
import { chatPane, closeChat, openChat, placeCurrentToolOnMainRight } from './tool-helpers';

async function nativeAccelerator(desk: Desktop, parent: string, label: string) {
  return desk.app.evaluate(({ Menu }, {parent, label}) => {
    const items = Menu.getApplicationMenu()?.items.find(item => item.label === parent)?.submenu?.items ?? [];
    return items.find(item => item.label.includes(label))?.accelerator;
  }, {parent, label});
}

async function switcherMenu(desk: Desktop) { await shortcut(desk,'K'); }

async function zenMenuItem(desk: Desktop) {
  return desk.app.evaluate(({ Menu }) => {
    const view = Menu.getApplicationMenu()?.items.find(item => item.label === 'View');
    const item = view?.submenu?.items.find(entry => entry.label === 'Zen Mode');
    return item ? { type: item.type, checked: item.checked, accelerator: item.accelerator } : null;
  });
}

async function clickZenMenuItem(desk: Desktop) {
  await desk.app.evaluate(({ Menu, BrowserWindow }) => {
    const view = Menu.getApplicationMenu()?.items.find(item => item.label === 'View');
    const item = view?.submenu?.items.find(entry => entry.label === 'Zen Mode');
    if (!item) throw new Error('Missing View > Zen Mode');
    item.click(undefined, BrowserWindow.getAllWindows()[0], undefined);
  });
}

test('floating title, empty focus, selection and native traffic lights',async({desk},info)=>{
  const canvas=desk.page.getByTestId('canvas');
  await canvas.focus();
  await expect(canvas).toHaveCSS('outline-style','none');
  await expect(desk.page.locator('.wb-outline')).toHaveCount(0);
  await desk.create('An observation',180,160);
  await expect(desk.page.locator('.wb-outline')).toHaveCSS('fill', 'none');
  await expect(desk.box('An observation')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect.poll(() => desk.app.evaluate(({BrowserWindow})=>{
    const win=BrowserWindow.getAllWindows()[0];
    return [win.getTitle(),win.isDocumentEdited()];
  })).toEqual(['Untitled',false]);
  const file=await desk.save('Workspace study.whiteboard');
  const title=desk.page.getByText('Workspace study',{exact:true});
  await expect(title).toBeVisible();
  const bounds=await title.boundingBox();
  const width=await desk.page.evaluate(()=>innerWidth);
  expect(Math.abs(bounds!.x+bounds!.width/2-width/2)).toBeLessThan(2);
  const native=await desk.app.evaluate(({BrowserWindow})=>{
    const w=BrowserWindow.getAllWindows()[0];
    return [w.isClosable(),w.isMinimizable(),w.isFullScreenable(),w.getWindowButtonPosition()];
  });
  expect(native.slice(0,3)).toEqual([true,true,true]);
  expect(native[3]).toEqual(expect.objectContaining({x:expect.any(Number),y:expect.any(Number)}));
  await expect.poll(() => desk.app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].getTitle()))
    .toBe('Workspace study');
  await desk.page.mouse.click(95,320);
  await expect(desk.page.locator('.wb-outline')).toHaveCount(0);
  await expect(canvas).toHaveCSS('outline-style','none');
  await mkdir(info.outputDir,{recursive:true});
  await desk.page.screenshot({path:info.outputPath('workspace-window.png')});
  expect(await disk(file)).toMatchObject({schemaVersion:1});
});

test('switcher lists filenames and paths and supports guarded new and open',async({desk},info)=>{
  const {page}=desk;
  const first=path.join(desk.dir,'research.whiteboard'), second=path.join(desk.dir,'diagram.whiteboard');
  await copyFile(templateFile,first);
  const graph=await disk(templateFile); graph.boxes.claim.text='Diagram label';
  await writeFile(second,JSON.stringify(graph));
  await desk.open(first); await expect(desk.box('What changed?')).toHaveCount(1);
  await desk.open(second); await expect(desk.box('Diagram label')).toHaveCount(1);
  expect(await nativeAccelerator(desk,'File','New')).toBe('CommandOrControl+N');
  expect(await nativeAccelerator(desk,'File','Close Pane')).toBe('CommandOrControl+W');
  expect(await nativeAccelerator(desk,'File','Switch Whiteboard')).toBe('CommandOrControl+K');
  await switcherMenu(desk);
  const dialog=page.getByRole('dialog',{name:'Whiteboards',exact:true});
  const search=dialog.getByRole('combobox',{name:'Search whiteboards'});
  await expect(search).toBeFocused();
  await expect(search).toHaveCSS('background-color','rgba(0, 0, 0, 0)');
  await expect(search).toHaveCSS('outline-style','none');
  await expect(dialog.locator('.air-navigator-search')).toBeVisible();
  const research=dialog.getByRole('option',{name:/research\.whiteboard/});
  const diagram=dialog.getByRole('option',{name:/diagram\.whiteboard/});
  await expect(research).toBeVisible(); await expect(diagram).toBeVisible();
  await expect(research).toHaveAccessibleName(/research\.whiteboard, .*research\.whiteboard/);
  await expect(research).toHaveAttribute('title', /research\.whiteboard$/);
  await expect(diagram).toHaveAttribute('aria-selected', 'true');
  await nativeAppearance(desk.app);
  await expect(research.locator('.air-navigator-name')).toBeVisible();
  const darkTextColor=await research.locator('.air-navigator-name').evaluate(el=>getComputedStyle(el).color);
  await nativeAppearance(desk.app);
  await expect.poll(()=>research.locator('.air-navigator-name').evaluate(el=>getComputedStyle(el).color)).toBe(darkTextColor);
  await expect(dialog.getByRole('option')).toHaveCount(2);
  await mkdir(info.outputDir,{recursive:true}); await page.screenshot({path:info.outputPath('workspace-switcher.png')});
  await research.focus();
  await expect(research).toBeFocused();
  await page.keyboard.press('Shift+R');
  await expect(search).toBeFocused();
  await expect(search).toHaveValue('R');
  await page.keyboard.type('ESEAC');
  await page.keyboard.press('Backspace');
  await page.keyboard.type('R');
  await expect(search).toHaveValue('RESEAR');
  await expect(diagram).toHaveCount(0); await expect(research).toBeVisible();
  await search.press('Enter'); await expect(dialog).toHaveCount(0);
  await expect(desk.box('What changed?')).toHaveCount(1);
  await switcherMenu(desk); await search.fill('nothing here'); await expect(research).toHaveCount(0);
  await search.press('Escape'); await expect(dialog).toHaveCount(0); await expect(desk.boxes).toHaveCount(2);
  await switcherMenu(desk); await desk.menu('New');
  await expect(desk.boxes).toHaveCount(0); await expect(dialog).toHaveCount(0);
  await desk.create('Unfiled draft',210,200);
  await desk.app.evaluate(({dialog})=>{dialog.showMessageBox=async()=>({response:2,checkboxChecked:false});});
  await switcherMenu(desk); await search.fill('research'); await expect(research).toBeVisible();
  await search.press('Enter'); await expect(dialog).toBeVisible();
  await search.press('Escape'); await expect(desk.box('Unfiled draft')).toHaveCount(1);
  expect(await readFile(first,'utf8')).toBe(await readFile(templateFile,'utf8'));
});

test('folder opt-in discovers unopened boards and keyboard search opens the right duplicate',async({desk})=>{
  const {page}=desk;
  const folder=path.join(desk.dir,'unopened');
  await mkdir(folder);
  const recent=path.join(desk.dir,'notes.whiteboard');
  await copyFile(templateFile,recent);
  const other=await disk(recent); other.boxes.claim.text='A separate board';
  await writeFile(path.join(folder,'notes.whiteboard'),JSON.stringify(other));
  await desk.open(recent); await expect(desk.box('What changed?')).toBeVisible();
  await page.getByRole('button',{name:'Switch Whiteboard',exact:true}).click();
  const popup=page.getByRole('dialog',{name:'Whiteboards',exact:true});
  const cards=popup.getByRole('option',{name:/notes\.whiteboard/});
  await expect(cards).toHaveCount(1);
  await desk.app.evaluate(({dialog},target)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[target]});},folder);
  await desk.menu('Add Folder');
  await expect(cards).toHaveCount(2);
  const paths=await cards.evaluateAll(els=>els.map(el=>el.getAttribute('title')));
  expect(new Set(paths).size).toBe(2);
  await desk.app.evaluate(({ app }) => app.hide());
  const search=popup.getByRole('combobox',{name:'Search whiteboards'});
  await search.fill('NOTES');
  await search.press('ArrowDown');
  await expect(cards.nth(1)).toHaveAttribute('aria-selected','true');
  await expect(cards.nth(1)).toHaveAttribute('title', /unopened/);
  await page.keyboard.press('Enter');
  await expect(popup).toHaveCount(0); await expect(desk.box('A separate board')).toBeVisible();
});

test('typing from the untitled board switcher uses search and Escape dismisses it',async({desk})=>{
  const {page}=desk;
  await switcherMenu(desk);
  const popup=page.getByRole('dialog',{name:'Whiteboards',exact:true});
  const search=popup.getByRole('combobox',{name:'Search whiteboards'});
  await expect(search).toBeFocused();
  const current = popup.getByRole('option', { name: /Untitled/ });
  await expect(current).toHaveAttribute('aria-selected', 'true');
  await current.focus();
  await expect(search).not.toBeFocused();
  await page.keyboard.press('q');
  await expect(search).toBeFocused();
  await expect(search).toHaveValue('q');
  await expect(popup.getByText('No matching whiteboards')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(popup).toHaveCount(0);
  await expect(page.getByTestId('canvas')).toBeFocused();
});

test('Air keeps the full result count, searches by keyboard and handles stale files',async({desk})=>{
  const {page}=desk;
  const folder=path.join(desk.dir,'many');
  const names=Array.from({length:52},(_,index)=>`Board ${index+1}.whiteboard`);
  await mkdir(folder);
  await Promise.all(names.map(name=>copyFile(templateFile,path.join(folder,name))));
  await desk.app.evaluate(({BrowserWindow,dialog},target)=>{
    BrowserWindow.getAllWindows()[0].setSize(580,400);
    dialog.showOpenDialog=async()=>({canceled:false,filePaths:[target]});
  },folder);
  await desk.menu('Add Folder');
  await switcherMenu(desk);
  const popup=page.getByRole('dialog',{name:'Whiteboards',exact:true});
  const search=popup.getByRole('combobox',{name:'Search whiteboards'});
  const cards=popup.getByRole('option');
  await expect(cards.first()).toBeVisible();
  expect(await cards.count()).toBeLessThanOrEqual(7);
  await expect(cards.first()).toHaveAttribute('aria-setsize','53');
  await expect(cards.first()).toHaveAttribute('aria-posinset','1');
  await page.keyboard.press('ArrowDown');
  await expect(cards.nth(1)).toHaveAttribute('aria-selected','true');
  await search.fill('Board 51');
  const stale=popup.getByRole('option',{name:/Board 51\.whiteboard/});
  await expect(stale).toHaveCount(1);
  await rm(path.join(folder,names[50]));
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
  await expect(stale).toHaveCount(0);

  const removed=path.join(folder,names[51]);
  await search.fill('Board 52');
  const last=popup.getByRole('option',{name:/Board 52\.whiteboard/});
  await expect(last).toHaveCount(1);
  await rm(removed);
  await search.press('Enter');
  await expect(popup.getByRole('alert')).toContainText('Couldn’t open this whiteboard.');
  await search.fill('board 49');
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toHaveAccessibleName(/Board 49\.whiteboard, .*Board 49\.whiteboard/);
});

test('chat transcript survives refocusing, closes with ⌘W, and uses the Open Chat shortcut', async({desk},info)=>{
  const {page}=desk;
  await desk.create('Graph fixture',180,150);
  const file=await desk.save('chat-test.whiteboard');
  const before=await readFile(file,'utf8');
  await configureFixtureCodex(desk);
  const viewport=page.getByTestId('canvas');
  const canvasBefore=await viewport.boundingBox();
  const side=await openChat(desk);
  const pane=chatPane(desk);
  await expect(side).toBeVisible();
  const w=await page.evaluate(()=>innerWidth);
  await expect.poll(async()=>{const r=(await side.boundingBox())!;return r.x+r.width;}).toBeCloseTo(w,0);
  const bounds=(await side.boundingBox())!;
  expect(bounds.x).toBeGreaterThan(w/2);
  expect(bounds.height).toBeGreaterThan(canvasBefore!.height * .8);
  expect((await viewport.boundingBox())!.width).toBeLessThan(canvasBefore!.width);
  await desk.box('Graph fixture').click();
  const inspector=page.locator('[data-selection-inspector]');
  await expect(inspector).toBeVisible();
  const inspectorBounds=(await inspector.boundingBox())!;
  expect(inspectorBounds.x+inspectorBounds.width).toBeLessThan(bounds!.x);
  await expect(side.getByText(/Sends this board’s boxes/)).toHaveCount(0);
  await expect(side.getByRole('button',{name:/Choose Codex|Reset/i})).toHaveCount(0);
  const input=side.getByRole('textbox',{name:'Message'}); const send=side.getByRole('button',{name:'Send',exact:true});
  await input.fill('What is on the board?'); await send.click();
  await expect(side.getByRole('group',{name:'Assistant'})).toContainText('Boxes: Graph fixture');
  await openChat(desk);
  await expect(side.getByRole('group',{name:'Assistant'})).toContainText('Boxes: Graph fixture');
  await input.fill('And previously?'); await send.click();
  await expect(side.getByRole('group',{name:'Assistant'}).last()).toContainText('Previous: What is on the board');
  await mkdir(info.outputDir,{recursive:true}); await page.screenshot({path:info.outputPath('workspace-chat.png')});
  await input.fill('Wait'); await send.click();
  await side.getByRole('button',{name:'Stop',exact:true}).click();
  await expect(send).toBeVisible(); await expect(input).toHaveText('Wait');
  const settings=await openSettings(desk);
  await settings.getByRole('button',{name:'Change Open Chat shortcut'}).click();
  await expect(settings.getByText('Press a shortcut. Escape cancels.',{exact:true})).toBeVisible();
  await page.keyboard.press('Meta+k');
  await expect(page.getByRole('dialog',{name:'Whiteboards',exact:true})).toHaveCount(0);
  await page.keyboard.press('Meta+Shift+l');
  await expect.poll(()=>nativeAccelerator(desk,'View','Open Chat')).toBe('CommandOrControl+Shift+L');
  await expect(settings.getByRole('button',{name:/reset|default/i})).toHaveCount(0);
  await settings.getByRole('button',{name:'Done'}).click();
  await closeChat(desk);
  await shortcut(desk,'L',true);
  await expect(page.locator('.pane-placement')).toBeVisible();
  await placeCurrentToolOnMainRight(desk);
  await expect(pane).toBeVisible();
  await closeChat(desk);
  expect(await readFile(file,'utf8')).toBe(before);
  await expect(pane).toHaveCount(0);
  await shortcut(desk,'N');
  await expect(desk.boxes).toHaveCount(0);
  await expect(page.getByText(/Previous: What is on the board/)).toHaveCount(0);
});

test('Zen Mode toggles from its shortcut and the View menu, hides the inspector and the window title, and ignores a title double-click',async({desk})=>{
  const {page}=desk;
  const root=page.locator('.workspace-root');
  const inspector=page.locator('[data-selection-inspector]');
  const title=page.getByText('Zen study',{exact:true});
  const renameField=page.locator('[data-board-title-input]');
  await desk.create('Zen target',200,150);
  await desk.save('Zen study.whiteboard');
  await expect(title).toBeVisible();
  const titleBounds=(await title.boundingBox())!;
  const titleCenter={x:titleBounds.x+titleBounds.width/2,y:titleBounds.y+titleBounds.height/2};
  expect(await zenMenuItem(desk)).toEqual({type:'checkbox',checked:false,accelerator:'CommandOrControl+.'});
  expect(await nativeAccelerator(desk,'View','Zen Mode')).toBe('CommandOrControl+.');
  await expect(root).not.toHaveAttribute('data-zen');
  await desk.box('Zen target').click();
  await expect(inspector).toBeVisible();

  await shortcut(desk,'.');
  await expect(root).toHaveAttribute('data-zen','');
  await expect(inspector).toBeHidden();
  await expect(title).toBeHidden();
  await expect.poll(()=>zenMenuItem(desk)).toMatchObject({checked:true});
  await expect(desk.box('Zen target')).toBeVisible();
  await page.mouse.dblclick(titleCenter.x,titleCenter.y);
  await expect(renameField).toHaveCount(0);
  await desk.box('Zen target').click();
  await expect(inspector).toBeHidden();

  await shortcut(desk,'.');
  await expect(root).not.toHaveAttribute('data-zen');
  await expect(inspector).toBeVisible();
  await expect(title).toBeVisible();
  await expect.poll(()=>zenMenuItem(desk)).toMatchObject({checked:false});
  await page.mouse.dblclick(titleCenter.x,titleCenter.y);
  await expect(renameField).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(renameField).toHaveCount(0);

  await clickZenMenuItem(desk);
  await expect(root).toHaveAttribute('data-zen','');
  await expect(inspector).toBeHidden();
  await expect.poll(()=>zenMenuItem(desk)).toMatchObject({checked:true});
  await clickZenMenuItem(desk);
  await expect(root).not.toHaveAttribute('data-zen');
  await expect(inspector).toBeVisible();
  await expect.poll(()=>zenMenuItem(desk)).toMatchObject({checked:false});
});

test('Zen Mode removes split captions and restores their dragging when turned off',async({desk})=>{
  const {page}=desk;
  const root=page.locator('.workspace-root');
  await desk.create('Zen split',200,150);
  await desk.save('Zen split.whiteboard');
  await configureFixtureCodex(desk);
  await openChat(desk);
  const board=page.locator('[data-pane-id="main"]');
  const strip=page.locator('[data-kind="chat"][data-pane-id] .pane-caption');
  const captionTitle=strip.locator('.wb-board-title-text');
  const boardTitle=board.locator('.pane-caption .wb-board-title-text');
  await expect(page.locator('.wb-workspace-filename')).toHaveCount(0);
  await expect(captionTitle).toBeVisible();
  await expect(boardTitle).toBeVisible();
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  const before=(await strip.boundingBox())!;

  await shortcut(desk,'.');
  await expect(root).toHaveAttribute('data-zen','');
  await expect(captionTitle).toBeHidden();
  await expect(boardTitle).toBeHidden();
  await expect(strip).toBeHidden();
  expect(await strip.boundingBox()).toBeNull();

  await shortcut(desk,'.');
  await expect(root).not.toHaveAttribute('data-zen');
  await expect(captionTitle).toBeVisible();
  await expect(boardTitle).toBeVisible();
  expect(await strip.boundingBox()).toEqual(before);
  await expect(strip).toHaveCSS('cursor','grab');

  const start=await interior(strip);
  const end=await interior(board,.5,.2);
  await page.mouse.move(start.x,start.y);
  await page.mouse.down();
  await page.mouse.move(end.x,end.y,{steps:8});
  await expect(page.locator('.pane-drop-half')).toHaveAttribute('data-drop-side','top');
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(page.locator('.pane-drop-half')).toHaveCount(0);
  await expect(captionTitle).toBeVisible();
});

test('Zen Mode survives a relaunch and its menu item starts checked',async({desk})=>{
  test.setTimeout(60_000);
  await desk.create('Zen relaunch',200,150);
  await desk.save('Zen relaunch.whiteboard');
  await shortcut(desk,'.');
  await expect(desk.page.locator('.workspace-root')).toHaveAttribute('data-zen','');
  await expect.poll(()=>zenMenuItem(desk)).toMatchObject({checked:true});
  await desk.app.close();
  await withRelaunchedProfile(desk,async reopened=>{
    const root=reopened.page.locator('.workspace-root');
    await expect(root).toHaveAttribute('data-zen','');
    await expect.poll(()=>zenMenuItem(reopened)).toMatchObject({checked:true});
    await shortcut(reopened,'.');
    await expect(root).not.toHaveAttribute('data-zen');
    await expect.poll(()=>zenMenuItem(reopened)).toMatchObject({checked:false});
  });
  await withRelaunchedProfile(desk,async reopened=>{
    await expect(reopened.page.locator('.workspace-root')).not.toHaveAttribute('data-zen');
    expect(await zenMenuItem(reopened)).toMatchObject({checked:false});
  });
});
