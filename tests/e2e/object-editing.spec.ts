import { copyFile } from 'node:fs/promises';
import path from 'node:path';
import { test, expect, disk, type Desktop } from './desktop';
import { configureFixtureCodex, nativeKey } from './settings-helpers';
import { openChat } from './tool-helpers';
import { editorText, setEditorRange } from './text-editor-helpers';

async function editMenu(desk: Desktop, id: string) {
  await desk.app.evaluate(({ Menu, BrowserWindow }, id) => {
    const item = Menu.getApplicationMenu()?.getMenuItemById(id);
    if (!item) throw new Error('Missing Edit command ' + id);
    item.click(undefined, BrowserWindow.getAllWindows()[0], undefined);
  }, id);
}

async function openBoard(desk: Desktop) {
  const file = path.join(desk.dir, 'Objects.whiteboard');
  await copyFile(path.resolve('examples/two-boxes.whiteboard'), file);
  await desk.open(file);
  await expect(desk.boxes).toHaveCount(2);
  return file;
}

test('Duplicate and AI protection use selected objects and undo as single actions', async ({ desk }) => {
  const file = await openBoard(desk);
  const original = await disk(file);
  const firstId = Object.keys(original.boxes)[0];
  await desk.page.locator(`[data-box-id="${firstId}"]`).click();
  await editMenu(desk, 'prohibit-ai');
  await expect.poll(async () => (await disk(file)).boxes[firstId].aiProtected).toBe(true);
  await nativeKey(desk, 'D');
  await expect(desk.boxes).toHaveCount(3);
  await expect.poll(async () => Object.keys((await disk(file)).boxes).length).toBe(3);
  const duplicated = await disk(file);
  const copyId = Object.keys(duplicated.boxes).find(id => !Object.hasOwn(original.boxes, id))!;
  expect(duplicated.boxes[copyId]).toMatchObject({ text: original.boxes[firstId].text, aiProtected: true });
  expect(duplicated.boxes[copyId].x).toBeGreaterThan(original.boxes[firstId].x);
  await nativeKey(desk, 'Z');
  await expect(desk.boxes).toHaveCount(2);
  await nativeKey(desk, 'Z', true);
  await expect(desk.boxes).toHaveCount(3);
  await desk.page.locator(`[data-box-id="${copyId}"]`).click({ button: 'right' });
  await desk.page.getByRole('menuitem', { name: 'Allow AI', exact: true }).click();
  await expect.poll(async () => (await disk(file)).boxes[copyId].aiProtected).toBeUndefined();
  expect((await disk(file)).boxes[firstId].aiProtected).toBe(true);
});

test('Markdown paste styles new labels and splices rich and plain text editors', async ({ desk }) => {
  const file = await openBoard(desk);
  await desk.app.evaluate(({ clipboard, ClipboardItem }) => {
    clipboard.read = async () => [new ClipboardItem({ 'text/plain': '**Bold** and _italic_ ~~literal~~' })];
  });
  await desk.page.getByTestId('canvas').click({ position: { x: 450, y: 360 }, button: 'right' });
  await desk.page.getByRole('menuitem', { name: 'Paste', exact: true }).click();
  const pasted = desk.box('Bold and italic ~~literal~~');
  await expect(pasted).toHaveCount(1);
  await expect(pasted.locator('span').filter({ hasText: /^Bold$/ })).toHaveCSS('font-weight', '700');
  await expect(pasted.locator('span').filter({ hasText: /^italic$/ })).toHaveCSS('font-style', 'italic');
  await pasted.dblclick();
  await setEditorRange(desk.draft, 0, (await editorText(desk.draft)).length);
  await desk.draft.evaluate(element => {
    const clipboardData = new DataTransfer(); clipboardData.setData('text/plain', '**Changed**\n_Second line_');
    element.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }));
  });
  await expect.poll(() => editorText(desk.draft)).toBe('Changed\nSecond line');
  await expect(desk.draft.locator('b, strong').filter({ hasText: /^Changed/ })).toContainText('Changed');
  await desk.tool('Meta+Enter');
  await expect.poll(async () => Object.values((await disk(file)).boxes).some(box => box.text === 'Changed\nSecond line' && box.formats?.some(run => run.bold))).toBe(true);
  const plain = desk.page.locator('[data-box-id="claim"]');
  await plain.dblclick();
  await setEditorRange(desk.draft, 0, (await editorText(desk.draft)).length);
  await desk.draft.evaluate(element => {
    const clipboardData = new DataTransfer(); clipboardData.setData('text/plain', '**Plain to rich** tail');
    element.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }));
  });
  await expect(desk.draft).toHaveText('Plain to rich tail');
  await expect(desk.draft.locator('b, strong')).toHaveText('Plain to rich');
  await desk.tool('Meta+Enter');
  await expect.poll(async () => (await disk(file)).boxes.claim.text).toBe('Plain to rich tail');
});

test('a draft created before Prohibit AI cannot overwrite the newly protected node', async ({ desk }) => {
  const file = await openBoard(desk);
  const original = (await disk(file)).boxes.claim.text;
  await configureFixtureCodex(desk);
  const chat = await openChat(desk);
  await chat.getByRole('textbox', { name: 'Message' }).fill('Rename claim to Draft title');
  await chat.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(chat.getByRole('button', { name: 'Accept', exact: true })).toBeVisible();
  await chat.getByRole('button', { name: 'Hide changes', exact: true }).click();
  await desk.page.locator('[data-box-id="claim"]').click();
  await editMenu(desk, 'prohibit-ai');
  await expect.poll(async () => (await disk(file)).boxes.claim.aiProtected).toBe(true);
  await chat.getByRole('button', { name: 'Accept', exact: true }).click();
  await expect(chat.getByRole('status')).toContainText('protected');
  expect((await disk(file)).boxes.claim.text).toBe(original);
});

test('Command B, I and U toggle the mark over the whole text of every selected box as one undo step', async ({ desk }) => {
  const file = await openBoard(desk);
  const { page } = desk;
  const claim = page.locator('[data-box-id="claim"]');
  const evidence = page.locator('[data-box-id="evidence"]');
  const text = { claim: 'What changed?', evidence: 'Two observations' };
  await claim.click();
  await page.keyboard.press('Meta+b');
  await expect.poll(async () => (await disk(file)).boxes.claim.formats).toEqual([{ start: 0, end: text.claim.length, bold: true }]);
  expect((await disk(file)).boxes.evidence.formats).toBeUndefined();

  await evidence.click({ modifiers: ['Shift'] });
  await page.keyboard.press('Meta+b');
  await expect.poll(async () => (await disk(file)).boxes.evidence.formats).toEqual([{ start: 0, end: text.evidence.length, bold: true }]);
  expect((await disk(file)).boxes.claim.formats).toEqual([{ start: 0, end: text.claim.length, bold: true }]);

  await page.keyboard.press('Meta+i');
  await expect.poll(async () => (await disk(file)).boxes.claim.formats).toEqual([{ start: 0, end: text.claim.length, bold: true, italic: true }]);
  expect((await disk(file)).boxes.evidence.formats).toEqual([{ start: 0, end: text.evidence.length, bold: true, italic: true }]);
  await expect(claim.locator('span').first()).toHaveCSS('font-style', 'italic');

  await page.keyboard.press('Meta+b');
  await expect.poll(async () => (await disk(file)).boxes.claim.formats).toEqual([{ start: 0, end: text.claim.length, italic: true }]);
  expect((await disk(file)).boxes.evidence.formats).toEqual([{ start: 0, end: text.evidence.length, italic: true }]);

  await page.keyboard.press('Meta+z');
  await expect.poll(async () => (await disk(file)).boxes.claim.formats).toEqual([{ start: 0, end: text.claim.length, bold: true, italic: true }]);
  expect((await disk(file)).boxes.evidence.formats).toEqual([{ start: 0, end: text.evidence.length, bold: true, italic: true }]);
  await expect(desk.draft).toHaveCount(0);
});

test('editing a box shows no formatting buttons and Command B still formats the selected text', async ({ desk }) => {
  const file = await openBoard(desk);
  const { page } = desk;
  await page.locator('[data-box-id="claim"]').dblclick();
  await expect(desk.draft).toBeFocused();
  await expect(page.getByRole('group', { name: 'Text formatting' })).toHaveCount(0);
  await setEditorRange(desk.draft, 5, 12);
  await page.keyboard.press('Meta+b');
  await desk.tool('Meta+Enter');
  await expect.poll(async () => (await disk(file)).boxes.claim.formats).toEqual([{ start: 5, end: 12, bold: true }]);
});
