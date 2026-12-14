import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { openSettings } from './settings-helpers';
import { expect, test, disk, drag, interior } from './desktop';

test('fixing text captures its measured width and survives undo, redo and reopening', async ({desk}) => {
  const {page} = desk;
  const text = 'Measured text';
  await desk.create(text, 150, 140);
  await desk.create('Second box', 150, 310);
  const file = await desk.save();
  const before = await disk(file);
  const box = desk.box(text);
  const second = desk.box('Second box');
  const id = (await box.getAttribute('data-box-id'))!;
  const secondId = (await second.getAttribute('data-box-id'))!;
  const menu = page.getByRole('menu', { name: 'Canvas actions' });
  await expect(box).toHaveCSS('font-family', '"Times New Roman", Times, serif');
  const natural = await box.evaluate(el => parseFloat(getComputedStyle(el).width));

  await box.click({ button: 'right' });
  await menu.getByRole('menuitem', { name: 'Fix Width', exact: true }).click();
  await expect(box).toHaveClass(/wb-text-fixed/);
  await expect.poll(async () => (await disk(file)).boxes[id]).toEqual({ ...before.boxes[id], width: expect.closeTo(natural, 2) });
  await page.keyboard.press('Meta+z');
  await expect(box).not.toHaveClass(/wb-text-fixed/);
  await expect.poll(() => disk(file)).toEqual(before);
  await page.keyboard.press('Meta+Shift+z');
  await expect(box).toHaveClass(/wb-text-fixed/);

  // A mixed selection keeps the existing width and captures only the flexible box.
  const secondNatural = await second.evaluate(el => parseFloat(getComputedStyle(el).width));
  await box.click();
  await second.click({ modifiers: ['Shift'] });
  await second.click({ button: 'right' });
  await menu.getByRole('menuitem', { name: 'Fix Width', exact: true }).click();
  await expect.poll(async () => (await disk(file)).boxes).toEqual({
    [id]: { ...before.boxes[id], width: expect.closeTo(natural, 2) },
    [secondId]: { ...before.boxes[secondId], width: expect.closeTo(secondNatural, 2) },
  });
  await desk.menu('New');
  await expect(desk.boxes).toHaveCount(0);
  await desk.open(file);
  await expect(box).toHaveClass(/wb-text-fixed/);
  await expect(second).toHaveClass(/wb-text-fixed/);

  await box.dblclick();
  await expect(desk.draft).toHaveAttribute('wrap', 'soft');
  const extended = text + ' with a considerably longer ending';
  await desk.draft.fill(extended);
  const wrappedHeight = await desk.draft.evaluate(el => parseFloat(getComputedStyle(el).height));
  await desk.draft.click({ button: 'right' });
  await menu.getByRole('menuitem', { name: 'Use Flexible Width', exact: true }).click();
  await expect(desk.draft).toBeFocused();
  await expect(desk.draft).toHaveAttribute('wrap', 'off');
  await expect.poll(() => desk.draft.evaluate(el => parseFloat(getComputedStyle(el).width))).toBeGreaterThan(natural);
  const lineHeight = await desk.draft.evaluate(el => parseFloat(getComputedStyle(el).height));
  expect(lineHeight).toBeLessThan(wrappedHeight);
  await desk.draft.fill(extended + '\nNext line');
  await expect.poll(() => desk.draft.evaluate(el => parseFloat(getComputedStyle(el).height))).toBeGreaterThan(lineHeight);
  await desk.draft.press('Meta+Enter');
  await expect.poll(async () => (await disk(file)).boxes[id]).toEqual({ ...before.boxes[id], text: extended + '\nNext line' });
  const settings = await openSettings(desk);
  await expect(settings.getByRole('textbox', { name: 'Maximum auto-width' })).toHaveCount(0);
});

test('the editing context menu preserves marked text, the active range and native clipboard commands', async ({desk}) => {
  const {page} = desk;
  const file = join(desk.dir, 'formatted.whiteboard');
  await writeFile(file, JSON.stringify({
    schemaVersion: 1, boxes: { label: { text: 'one two three', x: 320, y: 280 } }, arrows: {},
  }));
  await desk.open(file);
  // Drive this editing test through Chromium while the user's keyboard stays in their app.
  await desk.app.evaluate(({ app }) => app.hide());
  const label = desk.box('one two three');
  const id = (await label.getAttribute('data-box-id'))!;
  const menu = page.getByRole('menu', { name: 'Canvas actions' });
  await label.dblclick();
  await desk.draft.evaluate((editor: HTMLTextAreaElement) => editor.setSelectionRange(4, 7));
  await page.getByRole('group', { name: 'Text formatting' }).getByRole('button', { name: 'Bold', exact: true }).click();
  await expect(desk.draft).toHaveAttribute('contenteditable', 'true');
  await desk.app.evaluate(({ BrowserWindow }) => {
    const web = Object.assign(BrowserWindow.getAllWindows()[0].webContents, { testCopyCount: 0 });
    web.copy = () => { web.testCopyCount++; };
  });
  await desk.draft.press('Shift+F10');
  await menu.getByRole('menuitem', { name: 'Copy', exact: true }).click();
  await expect.poll(() => desk.app.evaluate(({ BrowserWindow }) =>
    Reflect.get(BrowserWindow.getAllWindows()[0].webContents, 'testCopyCount'))).toBe(1);
  await expect(desk.draft).toBeFocused();
  expect(await page.evaluate(() => document.getSelection()?.toString())).toBe('two');
  await desk.draft.press('Shift+F10');
  await menu.getByRole('menuitem', { name: 'Fix Width', exact: true }).click();
  await expect(desk.draft).toHaveClass(/wb-text-fixed/);
  expect(await page.evaluate(() => document.getSelection()?.toString())).toBe('two');
  await desk.draft.press('Meta+Enter');
  await expect.poll(async () => (await disk(file)).boxes[id]).toMatchObject({
    text: 'one two three', formats: [{ start: 4, end: 7, bold: true }], width: expect.any(Number),
  });
  await page.keyboard.press('Meta+z');
  await expect(label).not.toHaveClass(/wb-text-fixed/);
  await expect.poll(async () => (await disk(file)).boxes[id].formats).toBeUndefined();
});

test('creation inspector selects styles before drawing and updates active text without losing its range', async ({desk}) => {
  const {page} = desk;
  const picker = page.getByRole('complementary',{name:'Selection style'});
  await page.keyboard.press('t');
  await expect(picker.getByRole('button',{name:'Times New Roman'})).toHaveAttribute('aria-pressed','true');
  await picker.getByRole('button',{name:'Sans',exact:true}).click();
  await picker.getByRole('button',{name:'Green',exact:true}).click();
  await page.mouse.click(200,150);
  await desk.draft.fill('Source');
  await desk.draft.evaluate((e:HTMLTextAreaElement)=>e.setSelectionRange(2,5));
  await picker.getByRole('button',{name:'Mono',exact:true}).click();
  expect(await desk.draft.evaluate((e:HTMLTextAreaElement)=>[e.selectionStart,e.selectionEnd])).toEqual([2,5]);
  await expect(desk.draft).toBeFocused();
  await desk.draft.press('Meta+Enter');
  const source=desk.box('Source');
  await expect(source).toHaveAttribute('data-board-color','green');
  await expect(source).toHaveAttribute('data-board-font','mono');
  await desk.create('Target',440,280);
  await page.keyboard.press('a');
  await expect(picker.getByRole('group',{name:'Font'})).toHaveCount(0);
  await picker.getByRole('button',{name:'Red',exact:true}).click();
  await drag(page, await interior(source), await interior(desk.box('Target')));
  await expect(desk.arrows).toHaveAttribute('data-board-color','red');
});
