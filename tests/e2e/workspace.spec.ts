import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { test, expect, disk, templateFile, type Desktop } from './desktop';

async function nativeAccelerator(desk: Desktop, parent: string, label: string) {
  return desk.app.evaluate(({ Menu }, {parent, label}) => {
    const items = Menu.getApplicationMenu()?.items.find(item => item.label === parent)?.submenu?.items ?? [];
    return items.find(item => item.label.includes(label))?.accelerator;
  }, {parent, label});
}

// Exercise the actual window key path, independent of menu labels.
async function shortcut(desk: Desktop, keyCode: string, shift = false) {
  await desk.app.evaluate(({ BrowserWindow }, {keyCode, shift}) => {
    const target = BrowserWindow.getAllWindows()[0];
    target.focus();
    const modifiers: ('meta' | 'shift')[] = shift ? ['meta', 'shift'] : ['meta'];
    target.webContents.sendInputEvent({type:'keyDown', keyCode, modifiers});
    target.webContents.sendInputEvent({type:'keyUp', keyCode, modifiers});
  }, {keyCode, shift});
}
async function switcherMenu(desk: Desktop) { await shortcut(desk,'K'); }

test('floating title, empty focus, selection and native traffic lights',async({desk},info)=>{
  const canvas=desk.page.getByTestId('canvas');
  await canvas.focus();
  await expect(canvas).toHaveCSS('outline-style','none');
  await expect(desk.page.locator('.wb-outline')).toHaveCount(0);
  await desk.create('An observation',180,160);
  await expect(desk.page.locator('.wb-outline')).toHaveCount(1);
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
  const dialog=page.getByRole('dialog',{name:'Switch Whiteboard'});
  const search=dialog.getByRole('searchbox',{name:'Search whiteboards'});
  await expect(search).toBeFocused();
  const research=dialog.getByRole('button',{name:'research.whiteboard',exact:true});
  const diagram=dialog.getByRole('button',{name:'diagram.whiteboard',exact:true});
  await expect(research).toBeVisible(); await expect(diagram).toBeVisible();
  await expect(research.locator('svg')).toBeVisible();
  await mkdir(info.outputDir,{recursive:true}); await page.screenshot({path:info.outputPath('workspace-switcher.png')});
  await search.fill('RESEAR'); await expect(diagram).toHaveCount(0); await expect(research).toBeVisible();
  await search.press('Enter'); await expect(dialog).toHaveCount(0);
  await expect(desk.box('What changed?')).toHaveCount(1);
  await switcherMenu(desk); await search.fill('nothing here'); await expect(research).toHaveCount(0);
  await search.press('Escape'); await expect(dialog).toHaveCount(0); await expect(desk.boxes).toHaveCount(2);
  await switcherMenu(desk); await dialog.getByRole('button',{name:'New',exact:true}).click();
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
  const popup=page.getByRole('dialog',{name:'Switch Whiteboard'});
  const cards=popup.getByRole('button',{name:'notes.whiteboard',exact:true});
  await expect(cards).toHaveCount(1);
  await desk.app.evaluate(({dialog},target)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[target]});},folder);
  await popup.getByRole('button',{name:/Add Folder/i}).click();
  await expect(cards).toHaveCount(2);
  const paths=await cards.evaluateAll(els=>els.map(el=>el.getAttribute('title')));
  expect(new Set(paths).size).toBe(2);
  const search=popup.getByRole('searchbox');
  await search.fill('NOTES'); await search.press('ArrowDown'); await page.keyboard.press('Enter');
  await expect(popup).toHaveCount(0); await expect(desk.box('A separate board')).toBeVisible();
});

test('right sidebar uses Codex, keeps turns when toggled, stops replies, and records new shortcuts', async({desk},info)=>{
  const {page}=desk;
  await desk.create('Graph fixture',180,150);
  const file=await desk.save('chat-test.whiteboard');
  const before=await readFile(file,'utf8');
  const fake=path.resolve('tests/fixtures/codex-chat-fake.cjs');
  await page.getByRole('button',{name:'Show Codex Sidebar'}).click();
  const side=page.getByRole('complementary',{name:'Codex chat'});
  await expect(side).toBeVisible();
  const bounds=await side.boundingBox(); const w=await page.evaluate(()=>innerWidth);
  expect(bounds!.x).toBeGreaterThan(w/2); expect(Math.abs(bounds!.x+bounds!.width-w)).toBeLessThan(2);
  await desk.app.evaluate(({dialog},file)=>{ dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]}); },fake);
  await side.getByRole('button',{name:/Choose Codex/}).click();
  await expect(side.getByRole('button',{name:'Use automatic discovery'})).toBeVisible();
  const input=side.getByRole('textbox',{name:'Message Codex'}); const send=side.getByRole('button',{name:'Send',exact:true});
  await input.fill('What is on the board?'); await send.click();
  await expect(side.getByText(/Boxes: Graph fixture/).first()).toBeVisible();
  await page.getByRole('button',{name:'Hide Codex Sidebar'}).click();
  await expect(side).toHaveCount(0);
  await page.getByRole('button',{name:'Show Codex Sidebar'}).click();
  await expect(side.getByText(/Boxes: Graph fixture/).first()).toBeVisible();
  await input.fill('And previously?'); await send.click();
  await expect(side.getByText(/Previous: What is on the board/)).toBeVisible();
  await mkdir(info.outputDir,{recursive:true}); await page.screenshot({path:info.outputPath('workspace-chat.png')});
  await input.fill('Wait'); await send.click();
  await side.getByRole('button',{name:'Stop',exact:true}).click();
  await expect(send).toBeVisible(); await expect(input).toHaveValue('Wait');
  await side.getByRole('button',{name:'Change sidebar shortcut'}).click();
  await expect(side.getByRole('button',{name:'Cancel shortcut recording'})).toBeVisible();
  await expect(side.getByText('Press a shortcut. Escape cancels.',{exact:true})).toBeVisible();
  await page.keyboard.press('Meta+k');
  await expect(page.getByRole('dialog',{name:'Switch Whiteboard'})).toHaveCount(0);
  await page.keyboard.press('Meta+Shift+l');
  await expect.poll(()=>nativeAccelerator(desk,'View','Toggle Codex Sidebar')).toBe('CommandOrControl+Shift+L');
  await shortcut(desk,'L',true); await expect(side).toHaveCount(0);
  await shortcut(desk,'L',true); await expect(side).toBeVisible();
  await side.getByRole('button',{name:'Reset sidebar shortcut'}).click();
  await expect.poll(()=>nativeAccelerator(desk,'View','Toggle Codex Sidebar')).toBe('CommandOrControl+Shift+J');
  expect(await readFile(file,'utf8')).toBe(before);
  await shortcut(desk,'N');
  await expect(desk.boxes).toHaveCount(0);
  await expect(page.getByText(/Previous: What is on the board/)).toHaveCount(0);
});
