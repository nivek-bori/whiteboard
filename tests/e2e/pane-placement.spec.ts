import { copyFile, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { disk, drag, expect, test, interior, type Desktop } from './desktop';
import { nativeControlKey, nativeKey, configureFixtureCodex } from './settings-helpers';
import { closeChat, openChat, placeLocalGraph } from './tool-helpers';
import { dropHint, expectWholePane, holdDrag } from './pane-drop-helpers';
import type { Locator } from 'playwright';
import type { SaveDialogOptions } from 'electron';
import { paneMinWidth } from '../../src/shared/pane-layout';

async function centered(title:Locator, host:Locator) {
  await expect.poll(async()=>{
    const a=(await title.boundingBox())!, b=(await host.boundingBox())!;
    return Math.abs(a.x+a.width/2 - b.x-b.width/2);
  }).toBeLessThan(1);
}

async function movePane(d:Desktop, source:Locator, target:Locator, cancel=false) {
  const {page}=d;
  const original=(await source.boundingBox())!;
  const release=await holdDrag(page,await interior(source.locator('.pane-caption')),await interior(target,.5,.2));
  const hint=dropHint(page);
  await expect(hint).toHaveAttribute('data-drop-side','top');
  await expect(hint).toHaveAttribute('data-legal','true');
  const preview=(await hint.boundingBox())!;
  await release(cancel);
  await expect(hint).toHaveCount(0);
  await expect.poll(() => source.boundingBox()).toEqual(cancel ? original : preview);
}

test('placement, title drag, cancellation, and focused close keep the conversation alive', async({desk:d},info)=>{
  const {page}=d;
  await d.create('Start here',325,220);
  await d.save('Map.whiteboard');
  await configureFixtureCodex(d);
  const board=page.locator('[data-pane-id="main"]');
  const chat=page.locator('[data-pane-id][data-kind=chat]');
  const title=page.locator('.wb-workspace-filename');
  await expect(title).toHaveText('Map');
  await centered(title,page.locator('.workspace-root'));
  await nativeControlKey(d, 'c');
  const overlay=page.locator('.pane-placement');
  await expect(overlay).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(overlay).toHaveCount(0);
  await expect(page.locator('[data-pane-id]')).toHaveCount(1);
  await nativeControlKey(d, 'c');
  await expect(overlay).toBeVisible();
  const pos=await interior(board,.15,.5);
  await page.mouse.move(pos.x,pos.y);
  const hint=dropHint(page);
  await expect(hint).toHaveAttribute('data-drop-side','left');
  await expect(hint).toHaveAttribute('data-legal','true');
  const preview=(await hint.boundingBox())!;
  await page.mouse.click(pos.x,pos.y);
  await expect(chat).toHaveCount(1);
  await expect.poll(() => chat.boundingBox()).toEqual(preview);
  await expect(chat.locator('.pane-caption')).toHaveText('Chat: Map');
  const boardTitle=board.locator('.pane-caption .wb-board-title-text');
  await expect(boardTitle).toHaveText('Map');
  await expect(title).toHaveCount(0);
  await centered(boardTitle,board);
  await expect(page.locator('[data-close-pane], .close-pane, [aria-label="Close Chat"], [aria-label="Close local graph"]')).toHaveCount(0);
  await centered(chat.locator('.pane-caption span'),chat);
  const text=chat.getByRole('textbox',{name:'Message'});
  await text.fill('Unsent question');
  const id=await chat.getAttribute('data-pane-id');
  const refuse=await holdDrag(page,await interior(chat.locator('.pane-caption')),await interior(board,.5,.5));
  await expect(hint).toHaveAttribute('data-drop-side','replace');
  await expect(hint).toHaveAttribute('data-legal','false');
  await refuse();
  await expect(hint).toHaveCount(0);
  await expect(board).toBeVisible();
  await movePane(d,chat,board,true);
  await expect(page.locator('.pane-divider')).toHaveAttribute('aria-orientation','vertical');
  await movePane(d,chat,board);
  await expect(page.locator('.pane-divider')).toHaveAttribute('aria-orientation','horizontal');
  await expect(page.locator('.pane-header-divider')).toHaveCount(0);
  await expect(chat).toHaveAttribute('data-pane-id',id!);
  await expect(chat.locator('.pane-caption')).toHaveText('Chat: Map');
  await expect(boardTitle).toHaveText('Map');
  await expect(text).toHaveText('Unsent question');
  await page.screenshot({path:info.outputPath('moved-chat.png')});
  await text.focus();
  await nativeKey(d,'W');
  await expect(chat).toHaveCount(0);
  await expect(title).toHaveText('Map');
  await nativeControlKey(d, 'c');
  await expect(overlay).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(text).toHaveText('Unsent question');
  await board.getByTestId('canvas').focus();
  await d.menu('Close Pane');
  await expect(board).toHaveCount(0);
  await expect(title).toHaveText('Chat: Map');
  await expect(text).toHaveText('Unsent question');
  await nativeKey(d,'K');
  await page.getByRole('combobox',{name:'Search whiteboards'}).press('Enter');
  await expect(d.boxes).toHaveText('Start here');
  await expect(title).toHaveText('Map');
});

test('renames an actual file from either shared view and updates the catalog', async ({desk}) => {
  const {page} = desk;
  await desk.create('Keep this idea', 310, 240);
  const old = await desk.save('Map.whiteboard');
  const taken = join(desk.dir, 'Taken.whiteboard');
  await copyFile(old, taken);
  const main = page.locator('[data-pane-id=main]');
  const title = page.locator('.wb-workspace-filename');
  const input = page.getByRole('textbox', {name:'Whiteboard filename'});
  await title.getByRole('button', {name:'Rename Map'}).dblclick();
  await expect(input).toHaveValue('Map');
  await input.fill('Canceled');
  await nativeKey(desk,'W');
  await expect(input).toBeFocused();
  await input.press('Escape');
  await expect(title).toHaveText('Map');
  await expect(readFile(join(desk.dir,'Canceled.whiteboard'))).rejects.toMatchObject({code:'ENOENT'});

  await title.getByRole('button').dblclick();
  await input.fill('Taken');
  await input.press('Enter');
  await expect(page.getByRole('alert')).toContainText('already exists');
  expect(await readFile(taken,'utf8')).toBe(await readFile(old,'utf8'));
  await expect(input).toBeEditable();
  await input.press('Escape');

  await page.getByRole('button', {name:'Switch Whiteboard'}).click();
  const current = page.getByRole('option').filter({hasText:'Map.whiteboard'}).first();
  const release = await holdDrag(page, await interior(current.locator('.air-navigator-name')), await interior(main, .87, .52));
  await expect(page.locator('[data-drop-side=right]')).toBeVisible();
  await release();
  const other = page.locator('[data-kind=board][data-pane-id]:not([data-pane-id=main])');
  await expect(other).toBeVisible();
  await expect(title).toHaveCount(0);
  await expect(page.getByRole('button', {name:'Rename Map'})).toHaveCount(2);
  await other.getByRole('button', {name:'Rename Map'}).dblclick();
  await input.fill('  Updated.whiteboard  ');
  await input.press('Enter');
  await expect(page.getByRole('button', {name:'Rename Updated'})).toHaveCount(2);
  const updated = join(desk.dir,'Updated.whiteboard');
  await expect(readFile(old)).rejects.toMatchObject({code:'ENOENT'});
  const saved = await disk(updated);
  expect(Object.values(saved.boxes).map(box=>box.text)).toEqual(['Keep this idea']);
  const entries = await page.evaluate(async () => (await window.boardLibrary.list()).entries);
  expect(entries.map(entry=>entry.filename)).toContain('Updated.whiteboard');
  expect(entries.map(entry=>entry.filename)).not.toContain('Map.whiteboard');
  Object.values(saved.boxes)[0].text = 'Reload both views';
  await writeFile(updated,JSON.stringify(saved));
  await expect(main.locator('[data-box-id]')).toHaveText('Reload both views');
  await expect(other.locator('[data-box-id]')).toHaveText('Reload both views');
});

test('renaming an untitled board uses the save dialog without replacing existing files', async ({desk}) => {
  const {page} = desk;
  await desk.create('Unsaved idea',310,240);
  const taken = join(desk.dir,'Taken.whiteboard');
  const newFile = join(desk.dir,'Saved idea.whiteboard');
  const existing = JSON.stringify({schemaVersion:1,boxes:{},arrows:{}});
  await writeFile(taken,existing);
  const input = page.getByRole('textbox',{name:'Whiteboard filename'});
  const title = page.locator('.wb-workspace-filename');
  await desk.app.evaluate(({dialog}, filePath)=>{
    dialog.showSaveDialog=async (...args: [SaveDialogOptions] | [unknown, SaveDialogOptions])=>{
      const options = args.length===1 ? args[0] : args[1];
      Reflect.set(globalThis,'whiteboardRenameSuggestion',options.defaultPath);
      return {canceled:false,filePath};
    };
  },taken);
  await title.getByRole('button',{name:'Rename Untitled'}).dblclick();
  await input.fill('Saved idea');
  await input.press('Enter');
  await expect(page.getByText('Choose an unused filename to save this whiteboard.')).toBeVisible();
  expect(await desk.app.evaluate(()=>Reflect.get(globalThis,'whiteboardRenameSuggestion'))).toBe('Saved idea.whiteboard');
  expect(await readFile(taken,'utf8')).toBe(existing);

  await desk.chooseSave(newFile);
  if (await input.count()) {
    await expect(input).toBeEditable();
    await input.press('Escape');
  }
  await title.getByRole('button',{name:'Rename Untitled'}).dblclick();
  await input.fill('Saved idea');
  await input.press('Enter');
  await expect(title).toHaveText('Saved idea');
  expect(Object.values((await disk(newFile)).boxes).map(box=>box.text)).toEqual(['Unsaved idea']);
});

test('closing the last pane respects the native unsaved document veto',async({desk:d})=>{
  await d.create('Do not discard',300,240);
  await d.app.evaluate(({dialog})=>{
    dialog.showMessageBox=async()=>{
      Object.assign(globalThis,{prompted:true});
      return {response:2,checkboxChecked:false};
    };
  });
  await nativeKey(d,'W');
  await expect.poll(()=>d.app.evaluate(()=>Reflect.get(globalThis,'prompted'))).toBe(true);
  await expect(d.boxes).toHaveText('Do not discard');
});

test('the graph button places a graph below Chat and the graph stays live after moving and closing the board',async({desk:d},info)=>{
  const {page}=d;
  const file=join(d.dir,'Research.whiteboard');
  await copyFile(resolve('examples/research-tree.whiteboard'),file);
  await d.open(file);
  const board=page.locator('[data-pane-id=main]');
  const graphTool=board.getByRole('button',{name:'Local graph',exact:true});
  await expect(graphTool).toHaveCount(0);
  await board.locator('[data-box-id=evidence]').click();
  await expect(graphTool).toBeVisible();
  await nativeControlKey(d, 'c');
  await expect(page.locator('.pane-placement')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  const chat=page.locator('[data-pane-id][data-kind=chat]');
  await expect(chat).toBeVisible();
  await board.locator('[data-box-id=evidence]').click();
  await graphTool.click();
  await expect(page.locator('.pane-placement')).toBeVisible();
  const pos=await interior(chat,.90,.83);
  await page.mouse.move(pos.x,pos.y);
  const hint=dropHint(page);
  await expect(hint).toHaveAttribute('data-drop-side','bottom');
  await expect(hint).toHaveAttribute('data-legal','true');
  const preview=(await hint.boundingBox())!;
  await page.mouse.click(pos.x,pos.y);
  const graph=page.locator('[data-pane-id][data-kind=graph]');
  await expect(graph.locator('.pane-caption')).toHaveText('Local graph · Research');
  await centered(graph.locator('.pane-caption span'),graph);
  await expect.poll(() => graph.boundingBox()).toEqual(preview);
  await expect(graph.locator('[data-local-node=evidence]')).toHaveAttribute('data-active','true');
  await page.screenshot({path:info.outputPath('graph-and-chat.png')});
  const id=await graph.getAttribute('data-pane-id');
  const release=await holdDrag(page,await interior(graph.locator('.pane-caption')),await interior(board,.76,.5));
  await expect(hint).toHaveAttribute('data-drop-side','right');
  await expect(hint).toHaveAttribute('data-legal','true');
  const moved=(await hint.boundingBox())!;
  const span=(await board.boundingBox())!.width-1;
  expect(Math.abs(moved.width-span/2)).toBeLessThanOrEqual(1);
  await release();
  await expect(graph).toHaveAttribute('data-pane-id',id!);
  await expect.poll(() => graph.boundingBox()).toEqual(moved);
  await board.locator('.pane-caption').click();
  await nativeKey(d,'W');
  await expect(board).toHaveCount(0);
  await graph.locator('[data-local-node]:not([data-active=true])').first().click();
  await expect(graph.locator('[data-local-node=evidence]')).toHaveAttribute('data-active','false');
  await nativeKey(d,'W');
  await expect(page.locator('.wb-workspace-filename')).toHaveText('Chat: Research');
});

async function savedBoard(d:Desktop,name='Map.whiteboard') {
  await d.create('Start here',325,220);
  await d.save(name);
}

async function splitCurrent(d:Desktop,name='Map.whiteboard') {
  const {page}=d;
  const main=page.locator('[data-pane-id=main]');
  await page.getByRole('button',{name:'Switch Whiteboard'}).click();
  const current=page.getByRole('option').filter({hasText:name}).first();
  const release=await holdDrag(page,await interior(current.locator('.air-navigator-name')),await interior(main,.87,.52));
  await expect(dropHint(page)).toHaveAttribute('data-drop-side','right');
  await release();
  const other=page.locator('[data-kind=board][data-pane-id]:not([data-pane-id=main])');
  await expect(other).toBeVisible();
  return {main,other};
}

async function twoBoardPanes(d:Desktop,name='Map.whiteboard') {
  await savedBoard(d,name);
  return splitCurrent(d,name);
}

for (const height of [760,160]) test(`a center caption drop previews the full ${height}px window when replacement removes the last split`,async({desk:d})=>{
  const {page}=d;
  const file=join(d.dir,'Research.whiteboard');
  await copyFile(resolve('examples/research-tree.whiteboard'),file);
  await d.open(file);
  const main=page.locator('[data-pane-id=main]');
  await main.locator('[data-box-id=evidence]').click();
  await placeLocalGraph(d);
  await d.app.evaluate(({BrowserWindow},height)=>BrowserWindow.getAllWindows()[0].setBounds({height}),height);
  await expect.poll(()=>page.evaluate(()=>innerHeight)).toBe(height);
  await page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
  const whole=await page.evaluate(()=>({x:0,y:0,width:innerWidth,height:innerHeight}));
  const graph=page.locator('[data-pane-id][data-kind=graph]');
  const release=await holdDrag(page,await interior(main.locator('.pane-caption')),await interior(graph,.5,.5));
  const hint=dropHint(page);
  await expect(hint).toHaveAttribute('data-drop-side','replace');
  await expect(hint).toHaveAttribute('data-legal','true');
  const preview=(await hint.boundingBox())!;
  expect(preview).toEqual(whole);
  await release();
  await expect(hint).toHaveCount(0);
  await expect(graph).toHaveCount(0);
  await expect(page.locator('[data-pane-id]')).toHaveCount(1);
  await expect.poll(() => main.boundingBox()).toEqual(preview);
  await expect(main.locator('[data-box-id=evidence]')).toBeVisible();
});

test('placing a tool refuses to replace its source pane and can replace another board pane',async({desk:d})=>{
  const {page}=d;
  await savedBoard(d);
  const main=page.locator('[data-pane-id=main]');
  const overlay=page.locator('.pane-placement');
  await nativeControlKey(d, 'c');
  await expect(overlay.getByRole('status')).toHaveText('Center to replace · Sides to split ¼ or ½ · Top/bottom to split ½ · Esc to cancel');
  const hint=dropHint(page);
  const middle=await interior(main,.5,.5);
  await page.mouse.move(middle.x,middle.y);
  await expect(hint).toHaveAttribute('data-drop-side','replace');
  await expect(hint).toHaveAttribute('data-legal','false');
  await page.mouse.click(middle.x,middle.y);
  await expect(overlay).toBeVisible();
  await expect(page.locator('[data-pane-id]')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(overlay).toHaveCount(0);
  await expect(page.locator('[data-pane-id]')).toHaveCount(1);
  const {other}=await splitCurrent(d);

  await nativeControlKey(d, 'c');
  await expect(overlay).toBeVisible();
  const aimed=await interior(main,.5,.5);
  await page.mouse.move(aimed.x,aimed.y);
  await expect(hint).toHaveAttribute('data-drop-side','replace');
  await expect(hint).toHaveAttribute('data-legal','true');
  await expectWholePane(hint,main);
  const preview=(await hint.boundingBox())!;
  const own=await interior(other,.5,.5);
  await page.mouse.move(own.x,own.y);
  await expect(hint).toHaveAttribute('data-drop-side','replace');
  await expect(hint).toHaveAttribute('data-legal','false');
  await page.mouse.move(aimed.x,aimed.y);
  await expect(hint).toHaveAttribute('data-legal','true');
  await page.mouse.click(aimed.x,aimed.y);
  await expect(main).toHaveCount(0);
  const chat=page.locator('[data-pane-id][data-kind=chat]');
  await expect(chat).toHaveCount(1);
  await expect(other).toBeVisible();
  await expect.poll(() => chat.boundingBox()).toEqual(preview);
});

test('Shift+Enter commits the aimed placement for both a split and a replacement',async({desk:d})=>{
  const {page}=d;
  const {main,other}=await twoBoardPanes(d);
  const overlay=page.locator('.pane-placement');
  const chat=page.locator('[data-pane-id][data-kind=chat]');
  const hint=dropHint(page);
  const aimed=await interior(main,.5,.5);
  await nativeControlKey(d, 'c');
  await expect(overlay).toBeFocused();
  await page.mouse.move(aimed.x,aimed.y);
  await expect(hint).toHaveAttribute('data-drop-side','replace');
  await page.keyboard.press('ArrowUp');
  await expect(hint).toHaveAttribute('data-drop-side','top');
  const split=(await hint.boundingBox())!;
  await page.keyboard.press('Shift+Enter');
  await expect.poll(() => chat.boundingBox()).toEqual(split);
  await expect(main).toBeVisible();
  await expect(page.locator('[data-pane-id]')).toHaveCount(3);
  await closeChat(d);
  await other.getByTestId('canvas').focus();
  await nativeControlKey(d, 'c');
  await expect(overlay).toBeFocused();
  const again=await interior(main,.5,.5);
  await page.mouse.move(again.x,again.y);
  await expect(hint).toHaveAttribute('data-drop-side','replace');
  await expect(hint).toHaveAttribute('data-legal','true');
  const replacement=(await hint.boundingBox())!;
  await page.keyboard.press('Shift+Enter');
  await expect.poll(() => chat.boundingBox()).toEqual(replacement);
  await expect(main).toHaveCount(0);
  await expect(page.locator('[data-pane-id]')).toHaveCount(2);
});

function titleWidths(title: Locator) {
  return title.evaluate(element => {
    const host = element.closest('.pane-caption, .wb-workspace-header')!;
    const canvas = document.createElement('canvas').getContext('2d')!;
    const font = getComputedStyle(element);
    canvas.font = `${font.fontWeight} ${font.fontSize} ${font.fontFamily}`;
    const text = element.textContent!;
    const graphemes = Array.from(new Intl.Segmenter().segment(text), item => item.segment);
    const prefix = graphemes.slice(0, 25).join('');
    const range = document.createRange();
    range.selectNodeContents(element);
    range.setEnd(element.firstChild!, prefix.length);
    return {
      title: element.getBoundingClientRect().width,
      host: host.getBoundingClientRect().width,
      minimum: range.getBoundingClientRect().width + (graphemes.length > 25 ? canvas.measureText('…').width : 0),
      truncated: element.scrollWidth > element.clientWidth,
    };
  });
}

test('a wide header uses 20% for long text and shows short titles in full', async ({ desk: d }) => {
  const { page } = d;
  const name = `${'i'.repeat(25)} A long whiteboard name that needs to be shortened`;
  await savedBoard(d, `${name}.whiteboard`);
  const header = page.locator('.wb-workspace-filename .wb-board-title-text');
  await expect(header).toHaveText(name);
  const wide = await titleWidths(header);
  expect(wide.minimum).toBeLessThan(wide.host * .2);
  expect(Math.abs(wide.title - wide.host * .2)).toBeLessThan(1);
  expect(wide.truncated).toBe(true);

  await header.dblclick();
  const input = page.getByRole('textbox', { name: 'Whiteboard filename' });
  await input.fill('Tiny');
  await input.press('Enter');
  await expect(header).toHaveText('Tiny');
  expect((await titleWidths(header)).truncated).toBe(false);
});

test('titles keep 25 measured graphemes where they fit, respect pane edges, and preserve rename width', async ({ desk: d }) => {
  const { page } = d;
  const name = `${'W'.repeat(24)}👩🏽‍💻 A long board name with proportional characters`;
  await savedBoard(d, `${name}.whiteboard`);
  const input = page.getByRole('textbox', { name: 'Whiteboard filename' });
  const root = page.locator('.workspace-root');
  const header = page.locator('.wb-workspace-filename .wb-board-title-text');
  await expect(header).toHaveAttribute('title', name);
  await expect(header).toHaveAccessibleName(`Rename ${name}`);
  await centered(header, root);
  const single = await titleWidths(header);
  expect(Math.abs(single.title - Math.max(single.host * .2, single.minimum))).toBeLessThan(2);
  expect(single.truncated).toBe(true);
  const titleBox = (await header.boundingBox())!;
  const actionsBox = (await page.getByRole('group', { name: 'Whiteboard actions' }).boundingBox())!;
  expect(titleBox.x).toBeGreaterThanOrEqual(82);
  expect(titleBox.x + titleBox.width).toBeLessThanOrEqual(actionsBox.x);
  await header.dblclick();
  await expect(input).toBeVisible();
  const editing = (await input.boundingBox())!;
  expect(editing.width).toBeGreaterThanOrEqual(159);
  expect(editing.width).toBeLessThanOrEqual(single.host * .6 + 1);
  expect(editing.x + editing.width).toBeLessThanOrEqual(actionsBox.x);
  await input.press('Escape');

  await openChat(d);
  await expect(header).toHaveCount(0);
  const leaves = page.locator('[data-pane-id]');
  await expect(leaves).toHaveCount(2);
  for (const leaf of await leaves.all()) {
    const title = leaf.locator('.pane-caption .wb-board-title-text');
    const chat = await leaf.getAttribute('data-kind') === 'chat';
    await expect(title).toHaveAttribute('title', chat ? `Chat: ${name}` : name);
    await centered(title, leaf);
    const split = await titleWidths(title);
    expect(split.minimum).toBeGreaterThan(split.host * .2);
    expect(split.truncated).toBe(true);
    expect(Math.abs(split.title - Math.min(split.minimum, split.host - 12))).toBeLessThan(2);
  }
  const main = page.locator('[data-pane-id=main]');
  const captionTitle = main.locator('.pane-caption .wb-board-title-text');
  const mainPane = (await main.boundingBox())!;
  await captionTitle.dblclick();
  await expect(input).toBeVisible();
  const grown = (await input.boundingBox())!;
  expect(grown.width).toBeGreaterThanOrEqual(159);
  expect(grown.width).toBeLessThanOrEqual(mainPane.width * .6 + 1);
  await input.press('Escape');

  const divider = page.getByRole('separator', { name: 'Resize left and right panes' });
  await drag(page, await interior(divider), await interior(root, .1, .5));
  await expect.poll(async () => (await titleWidths(captionTitle)).host).toBe(paneMinWidth);
  const narrow = await titleWidths(captionTitle);
  expect(narrow.minimum).toBeGreaterThan(narrow.host - 12);
  expect(Math.abs(narrow.title - (narrow.host - 12))).toBeLessThan(1);
  expect(narrow.truncated).toBe(true);
  await centered(captionTitle, main);
  await expect(captionTitle).toHaveAccessibleName(`Rename ${name}`);
});
