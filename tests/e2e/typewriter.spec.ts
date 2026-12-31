import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { disk, expect, interior, test, type Desktop } from './desktop';
import { editorText, readEditorSelection, setEditorRange } from './text-editor-helpers';
import { withRelaunchedProfile } from './appearance-helper';
import { commandClick } from './tool-helpers';

async function menu(desk: Desktop, id: string) {
  await desk.app.evaluate(({ Menu, BrowserWindow }, id) => {
    const item = Menu.getApplicationMenu()?.getMenuItemById(id)
      ?? Menu.getApplicationMenu()?.items.find(item => item.label === 'Edit')?.submenu?.items.find(item => item.label === id);
    if (!item) throw Error('Missing menu item ' + id);
    item.click(undefined, BrowserWindow.getAllWindows()[0], undefined);
  }, id);
}

async function start(desk: Desktop, text = 'Keep this') {
  const file = path.join(desk.dir, 'Typewriter.whiteboard');
  await writeFile(file, JSON.stringify({ schemaVersion: 1, boxes: {
    a: { x: 120, y: 140, text }, b: { x: 440, y: 260, text: 'Other' },
  }, arrows: {} }));
  await desk.open(file);
  await expect(desk.boxes).toHaveCount(2);
  await desk.page.locator('[data-box-id="a"]').dblclick();
  await expect(desk.draft).toBeFocused();
  await menu(desk, 'typewriter');
  await expect(desk.page.locator('.wb-canvas-shell')).toHaveAttribute('data-typewriter', 'true');
  await setEditorRange(desk.draft, text.length, text.length);
  return file;
}

test('typewriter blocks deletion, selected replacement and native text undo while allowing insertion and formatting', async ({ desk }) => {
  const file = await start(desk);
  for (const key of ['Backspace', 'Alt+Backspace', 'Delete', 'Meta+Backspace']) {
    await desk.draft.press(key);
    await expect.poll(() => editorText(desk.draft)).toBe('Keep this');
  }
  await setEditorRange(desk.draft, 0, 4);
  await desk.draft.pressSequentially('X');
  await expect.poll(() => editorText(desk.draft)).toBe('Keep this');
  expect(await readEditorSelection(desk.draft)).toMatchObject({ start: 0, end: 4 });
  await desk.draft.evaluate(element => {
    element.textContent = 'Unexpected replacement';
    element.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertReplacementText', data: 'Unexpected replacement' }));
  });
  await expect.poll(() => editorText(desk.draft)).toBe('Keep this');
  expect((await disk(file)).boxes.a.text).toBe('Keep this');
  await desk.draft.press('Meta+b');
  await expect(desk.draft.locator('b,strong')).toHaveText('Keep');
  await setEditorRange(desk.draft, 9, 9);
  await desk.draft.pressSequentially(' and add');
  await expect.poll(() => editorText(desk.draft)).toBe('Keep this and add');
  await menu(desk, 'Undo');
  await expect.poll(() => editorText(desk.draft)).toBe('Keep this and add');
  await desk.draft.press('Meta+z');
  await expect.poll(() => editorText(desk.draft)).toBe('Keep this and add');
  await expect.poll(async () => (await disk(file)).boxes.a.text).toBe('Keep this and add');
  await menu(desk, 'typewriter');
  await expect(desk.page.locator('.wb-canvas-shell')).not.toHaveAttribute('data-typewriter', 'true');
  await desk.draft.press('Backspace');
  await expect.poll(() => editorText(desk.draft)).toBe('Keep this and ad');
});

test('typewriter prevents Cut and replacing paste but permits a paste at the caret', async ({ desk }) => {
  await start(desk);
  await setEditorRange(desk.draft, 0, 4);
  const cut = await desk.draft.evaluate(element => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', 'previous clipboard');
    const event = new ClipboardEvent('cut', { bubbles: true, cancelable: true, clipboardData });
    element.dispatchEvent(event);
    return { prevented: event.defaultPrevented, text: clipboardData.getData('text/plain') };
  });
  expect(cut).toEqual({ prevented: true, text: 'previous clipboard' });
  const paste = async () => desk.draft.evaluate(element => {
    const clipboardData = new DataTransfer(); clipboardData.setData('text/plain', '**Added**');
    element.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }));
  });
  await paste();
  await expect.poll(() => editorText(desk.draft)).toBe('Keep this');
  await setEditorRange(desk.draft, 9, 9);
  await paste();
  await expect.poll(() => editorText(desk.draft)).toBe('Keep thisAdded');
  await expect(desk.draft.locator('b,strong')).toHaveText('Added');
});

test('typewriter preserves typed markers and permits additive list changes', async ({ desk }) => {
  await start(desk, '• Parent\n  • Child');
  await desk.draft.press('Shift+Tab');
  await expect.poll(() => editorText(desk.draft)).toBe('• Parent\n  • Child');
  await desk.draft.press('Enter');
  await desk.draft.pressSequentially('Next--');
  await expect.poll(() => editorText(desk.draft)).toBe('• Parent\n  • Child\n  • Next--');
  await desk.draft.press('Enter');
  await desk.draft.press('Tab');
  await desk.draft.pressSequentially('Nested');
  await expect.poll(() => editorText(desk.draft)).toContain('    • Nested');
});

test('IME candidates can change their new buffer but cannot replace pre-existing text', async ({ desk }) => {
  const file = await start(desk, 'Keep');
  const cdp = await desk.page.context().newCDPSession(desk.page);
  await cdp.send('Input.imeSetComposition', { text: 'n', selectionStart: 1, selectionEnd: 1 });
  await cdp.send('Input.imeSetComposition', { text: '你', selectionStart: 1, selectionEnd: 1 });
  await cdp.send('Input.insertText', { text: '你' });
  await expect.poll(() => editorText(desk.draft)).toBe('Keep你');
  await expect.poll(async () => (await disk(file)).boxes.a.text).toBe('Keep你');
  await setEditorRange(desk.draft, 0, 4);
  await cdp.send('Input.imeSetComposition', { text: '别', selectionStart: 1, selectionEnd: 1 });
  await cdp.send('Input.insertText', { text: '别' });
  await expect.poll(() => editorText(desk.draft)).toBe('Keep你');
  expect((await disk(file)).boxes.a.text).toBe('Keep你');
});

test('typewriter leaves object deletion and board history available and persists across relaunch', async ({ desk }) => {
  const file = await start(desk);
  await desk.tool('Meta+Enter');
  await desk.page.locator('[data-box-id="b"]').click();
  await desk.tool('Backspace');
  await expect(desk.page.locator('[data-box-id="b"]')).toHaveCount(0);
  await menu(desk, 'Undo');
  await expect(desk.page.locator('[data-box-id="b"]')).toBeVisible();
  await expect.poll(async () => (await disk(file)).boxes.b?.text).toBe('Other');
  const closed = desk.app.waitForEvent('close');
  await desk.app.evaluate(({ app }) => { setImmediate(() => app.quit()); });
  await closed;
  await withRelaunchedProfile(desk, async ({ app, page }) => {
    await expect.poll(() => app.evaluate(({ Menu }) => Menu.getApplicationMenu()?.getMenuItemById('typewriter')?.checked)).toBe(true);
    await expect(page.locator('.wb-canvas-shell').first()).toHaveAttribute('data-typewriter', 'true');
  });
});

test('typewriter and the width menu apply to object-owned subwindow text', async ({ desk }) => {
  const file = await start(desk);
  await desk.tool('Meta+Enter');
  await commandClick(desk.page.locator('[data-box-id="a"]'));
  await expect(desk.page.getByRole('dialog', { name: 'Place Subwindow' })).toBeVisible();
  const point = await interior(desk.page.locator('[data-pane-id="main"]'), .88, .5);
  await desk.page.mouse.click(point.x, point.y);
  await desk.page.keyboard.up('Meta');
  const sub = desk.page.locator('[data-kind="subwindow"]');
  await expect(sub).toBeVisible();
  const location = await interior(sub.getByTestId('canvas'), .35, .4);
  await desk.page.mouse.dblclick(location.x, location.y);
  await desk.draft.pressSequentially('Inner text');
  await desk.draft.press('Backspace');
  await expect.poll(() => editorText(desk.draft)).toBe('Inner text');
  await menu(desk, 'fixed-width');
  await expect(desk.draft).toBeFocused();
  await expect.poll(async () => Object.values((await disk(file)).boxes.a.subboard?.boxes ?? {})[0]?.width).toBeGreaterThan(0);
  await desk.tool('Meta+Enter');
  await expect.poll(async () => Object.values((await disk(file)).boxes.a.subboard?.boxes ?? {})[0]?.text).toBe('Inner text');
});
