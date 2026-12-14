import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { configureFixtureCodex, openSettings, nativeKey as shortcut } from './settings-helpers';
import { test, expect, disk, templateFile, type Desktop } from './desktop';

async function nativeAccelerator(desk: Desktop, parent: string, label: string) {
  return desk.app.evaluate(({ Menu }, {parent, label}) => {
    const items = Menu.getApplicationMenu()?.items.find(item => item.label === parent)?.submenu?.items ?? [];
    return items.find(item => item.label.includes(label))?.accelerator;
  }, {parent, label});
}

async function switcherMenu(desk: Desktop) { await shortcut(desk,'K'); }

test('floating title, empty focus, selection and native traffic lights',async({desk},info)=>{
  const canvas=desk.page.getByTestId('canvas');
  await canvas.focus();
  await expect(canvas).toHaveCSS('outline-style','none');
  await expect(desk.page.locator('.wb-outline')).toHaveCount(0);
  await desk.create('An observation',180,160);
  await expect(desk.page.locator('.wb-outline')).toHaveCSS('fill', 'none');
  await expect(desk.box('An observation')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  const file=await desk.save('Workspace study.whiteboard');
  const title=desk.page.getByText('Workspace study.whiteboard',{exact:true});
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
  await desk.page.mouse.click(95,320);
  await expect(desk.page.locator('.wb-outline')).toHaveCount(0);
  await expect(canvas).toHaveCSS('outline-style','none');
  await mkdir(info.outputDir,{recursive:true});
  await desk.page.screenshot({path:info.outputPath('workspace-window.png')});
  expect(await disk(file)).toMatchObject({schemaVersion:1});
});

test('switcher searches filenames, previews distinct boards and supports guarded new and open',async({desk},info)=>{
  const {page}=desk;
  const first=path.join(desk.dir,'research.whiteboard'), second=path.join(desk.dir,'diagram.whiteboard');
  await copyFile(templateFile,first);
  const graph=await disk(templateFile); graph.boxes.claim.text='Diagram label';
  await writeFile(second,JSON.stringify(graph));
  await desk.open(first); await expect(desk.box('What changed?')).toHaveCount(1);
  await desk.open(second); await expect(desk.box('Diagram label')).toHaveCount(1);
  expect(await nativeAccelerator(desk,'File','New')).toBe('CommandOrControl+N');
  expect(await nativeAccelerator(desk,'File','Switch Whiteboard')).toBe('CommandOrControl+K');
  await switcherMenu(desk);
  const dialog=page.getByRole('region',{name:'Whiteboards',exact:true});
  const search=dialog.getByRole('searchbox',{name:'Search whiteboards'});
  await expect(search).toBeFocused();
  await expect(search).toHaveCSS('background-color','rgba(0, 0, 0, 0)');
  await expect(search).toHaveCSS('outline-style','none');
  await expect(dialog.locator('.wb-library-search')).toHaveCSS('border-bottom-width','1px');
  const research=dialog.getByRole('button',{name:'research.whiteboard',exact:true});
  const diagram=dialog.getByRole('button',{name:'diagram.whiteboard',exact:true});
  await expect(research).toBeVisible(); await expect(diagram).toBeVisible();
  await expect(research.locator('svg')).toBeVisible();
  await expect(dialog.getByRole('button')).toHaveCount(2);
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
  await switcherMenu(desk); await research.click(); await expect(dialog).toBeVisible();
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
  const popup=page.getByRole('region',{name:'Whiteboards',exact:true});
  const cards=popup.getByRole('button',{name:'notes.whiteboard',exact:true});
  await expect(cards).toHaveCount(1);
  await desk.app.evaluate(({dialog},target)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[target]});},folder);
  await desk.menu('Add Folder');
  await expect(cards).toHaveCount(2);
  const paths=await cards.evaluateAll(els=>els.map(el=>el.getAttribute('title')));
  expect(new Set(paths).size).toBe(2);
  await desk.app.evaluate(({ app }) => app.hide());
  const search=popup.getByRole('searchbox');
  await search.fill('NOTES');
  await search.press('ArrowDown');
  await expect(cards.nth(1)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(popup).toHaveCount(0); await expect(desk.box('A separate board')).toBeVisible();
});

test('typing from the untitled board switcher uses search and Escape dismisses it',async({desk})=>{
  const {page}=desk;
  await switcherMenu(desk);
  const popup=page.getByRole('region',{name:'Whiteboards',exact:true});
  const search=popup.getByRole('searchbox');
  await expect(search).toBeFocused();
  const current = popup.getByRole('button', { name: 'Untitled', exact: true });
  await expect(current).toHaveAttribute('aria-current', 'page');
  await current.focus();
  await expect(search).not.toBeFocused();
  await page.keyboard.press('q');
  await expect(search).toBeFocused();
  await expect(search).toHaveValue('q');
  await expect(popup.getByText('No whiteboards match your search.')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(popup).toHaveCount(0);
  await expect(page.getByTestId('canvas')).toBeFocused();
});

test('the switcher scrolls through more cards and removes confirmed stale files',async({desk})=>{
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
  const popup=page.getByRole('region',{name:'Whiteboards',exact:true});
  const search=popup.getByRole('searchbox');
  const cards=popup.getByRole('button');
  await expect(cards).toHaveCount(48);
  const dimensions = await popup.locator('.wb-library-grid').evaluate(grid => {
    const [current, other] = Array.from(grid.children, el => el.getBoundingClientRect());
    const gap = parseFloat(getComputedStyle(grid).gap);
    return { columns: getComputedStyle(grid).gridTemplateColumns.split(' ').length,
      widthError: current.width - (2 * other.width + gap), heightError: current.height - (2 * other.height + gap) };
  });
  expect(dimensions.columns).toBe(2);
  expect(Math.abs(dimensions.widthError)).toBeLessThan(1);
  expect(Math.abs(dimensions.heightError)).toBeLessThan(1);
  await cards.first().focus();
  await page.keyboard.press('ArrowDown');
  await expect(cards.nth(1)).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(cards.nth(2)).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(cards.first()).toBeFocused();
  await popup.locator('.wb-library-scroll').evaluate(element=>{element.scrollTop=element.scrollHeight;});
  await expect(cards).toHaveCount(53);
  const stale=popup.getByRole('button',{name:names[50],exact:true});
  await stale.scrollIntoViewIfNeeded();
  await expect(stale.locator('svg')).toBeVisible();
  await rm(path.join(folder,names[50]));
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
  await expect(stale).toHaveCount(0);

  const removed=path.join(folder,names[51]);
  const last=popup.getByRole('button',{name:names[51],exact:true});
  await last.scrollIntoViewIfNeeded();
  await expect(last.locator('svg')).toBeVisible();
  await rm(removed);
  await last.press('Enter');
  await expect(last).toHaveCount(0);
  await expect(search).toBeFocused();
  await search.fill('board 49');
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toHaveAccessibleName('Board 49.whiteboard');
});

test('floating composer keeps turns when toggled, stops replies, and records new shortcuts', async({desk},info)=>{
  const {page}=desk;
  await desk.create('Graph fixture',180,150);
  const file=await desk.save('chat-test.whiteboard');
  const before=await readFile(file,'utf8');
  await configureFixtureCodex(desk);
  const viewport=page.getByTestId('canvas');
  const canvasBefore=await viewport.boundingBox();
  await page.getByRole('button',{name:'Show Chat Sidebar'}).click();
  const side=page.getByRole('complementary',{name:'Chat'});
  await expect(side).toBeVisible();
  const bounds=await side.boundingBox(); const w=await page.evaluate(()=>innerWidth);
  expect(bounds!.x).toBeGreaterThan(w/2); expect(bounds!.x+bounds!.width).toBeLessThan(w);
  expect(bounds!.height).toBeLessThan(canvasBefore!.height/2);
  expect(await viewport.boundingBox()).toEqual(canvasBefore);
  await desk.box('Graph fixture').click();
  const inspector=page.locator('[data-selection-inspector]');
  await expect(inspector).toBeVisible();
  const inspectorBounds=(await inspector.boundingBox())!;
  expect(inspectorBounds.y+inspectorBounds.height).toBeLessThan(bounds!.y);
  await expect(side.getByText(/Sends this board’s boxes/)).toHaveCount(0);
  await expect(side.getByRole('button',{name:/Choose Codex|Reset/i})).toHaveCount(0);
  const input=side.getByRole('textbox',{name:'Message'}); const send=side.getByRole('button',{name:'Send',exact:true});
  await input.fill('What is on the board?'); await send.click();
  await expect(side.getByRole('group',{name:'Assistant'})).toContainText('Boxes: Graph fixture');
  await page.getByRole('button',{name:'Hide Chat Sidebar'}).click();
  await expect(side).toHaveCount(0);
  await page.getByRole('button',{name:'Show Chat Sidebar'}).click();
  await expect(side.getByRole('group',{name:'Assistant'})).toContainText('Boxes: Graph fixture');
  await input.fill('And previously?'); await send.click();
  await expect(side.getByRole('group',{name:'Assistant'})).toContainText('Previous: What is on the board');
  await mkdir(info.outputDir,{recursive:true}); await page.screenshot({path:info.outputPath('workspace-chat.png')});
  await input.fill('Wait'); await send.click();
  await side.getByRole('button',{name:'Stop',exact:true}).click();
  await expect(send).toBeVisible(); await expect(input).toHaveValue('Wait');
  const settings=await openSettings(desk);
  await settings.getByRole('button',{name:'Change Chat Sidebar shortcut'}).click();
  await expect(settings.getByText('Press a shortcut. Escape cancels.',{exact:true})).toBeVisible();
  await page.keyboard.press('Meta+k');
  await expect(page.getByRole('region',{name:'Whiteboards',exact:true})).toHaveCount(0);
  await page.keyboard.press('Meta+Shift+l');
  await expect.poll(()=>nativeAccelerator(desk,'View','Toggle Chat Sidebar')).toBe('CommandOrControl+Shift+L');
  await expect(settings.getByRole('button',{name:/reset|default/i})).toHaveCount(0);
  await settings.getByRole('button',{name:'Done'}).click();
  await shortcut(desk,'L',true); await expect(side).toHaveCount(0);
  await shortcut(desk,'L',true); await expect(side).toBeVisible();
  expect(await readFile(file,'utf8')).toBe(before);
  await shortcut(desk,'N');
  await expect(desk.boxes).toHaveCount(0);
  await expect(page.getByText(/Previous: What is on the board/)).toHaveCount(0);
});
