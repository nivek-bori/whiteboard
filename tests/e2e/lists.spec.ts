import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { richClipboardType } from '../../src/shared/board-clipboard';
import { disk, drag, expect, test, type Desktop } from './desktop';
import { editorText, readEditorSelection, setEditorRange } from './text-editor-helpers';

async function label(desk: Desktop, text: string, formats?: { start: number; end: number; bold?: true; italic?: true }[]) {
  const file = path.join(desk.dir, 'Lists.whiteboard');
  await writeFile(file, JSON.stringify({ schemaVersion: 1, boxes: {
    label: { x: 120, y: 140, text, formats, width: 400 },
  }, arrows: {} }));
  await desk.open(file);
  await expect(desk.page.locator('[data-box-id="label"]')).toBeVisible();
  await desk.page.locator('[data-box-id="label"]').dblclick();
  await expect(desk.draft).toBeFocused();
  await setEditorRange(desk.draft, text.length, text.length);
  return file;
}

test('typed bullets continue, nest, outdent and exit without losing live autosave', async ({ desk }) => {
  const file = await label(desk, 'Seed');
  await desk.draft.fill('');
  await desk.draft.pressSequentially('- Parent');
  await expect.poll(() => editorText(desk.draft)).toBe('• Parent');
  await desk.draft.press('Enter');
  await desk.draft.press('Tab');
  await desk.draft.pressSequentially('Child');
  await expect.poll(() => editorText(desk.draft)).toBe('• Parent\n    • Child');
  await expect.poll(async () => (await disk(file)).boxes.label.text).toBe('• Parent\n    • Child');
  await desk.draft.press('Enter');
  await desk.draft.press('Shift+Tab');
  await expect.poll(() => editorText(desk.draft)).toBe('• Parent\n    • Child\n• ');
  await desk.draft.press('Enter');
  await desk.draft.pressSequentially('Outside');
  await expect.poll(() => editorText(desk.draft)).toBe('• Parent\n    • Child\nOutside');
});

test('inserting a numbered sibling renumbers following items in one undoable action', async ({ desk }) => {
  const before = '1. One\n2. Two\n3. Three';
  const file = await label(desk, before);
  await setEditorRange(desk.draft, 6, 6);
  await desk.draft.press('Enter');
  await expect.poll(() => editorText(desk.draft)).toBe('1. One\n2. \n3. Two\n4. Three');
  await desk.draft.press('Meta+z');
  await expect.poll(() => editorText(desk.draft)).toBe(before);
  await desk.draft.press('Meta+Shift+z');
  await desk.draft.pressSequentially('Inserted');
  await desk.tool('Meta+Enter');
  await expect.poll(async () => (await disk(file)).boxes.label.text).toBe('1. One\n2. Inserted\n3. Two\n4. Three');
});

test('multi-item indent keeps inline marks and selection through undo and redo', async ({ desk }) => {
  const before = '• Parent\n• Bold\n• Last';
  const file = await label(desk, before, [{ start: 11, end: 15, bold: true }]);
  await setEditorRange(desk.draft, 9, before.length, 'backward');
  await desk.draft.press('Tab');
  await expect.poll(() => editorText(desk.draft)).toBe('• Parent\n    • Bold\n    • Last');
  await expect(desk.draft.locator('b,strong')).toHaveText('Bold');
  const range = await readEditorSelection(desk.draft);
  expect(range.end).toBeGreaterThan(range.start);
  await desk.draft.press('Meta+z');
  await expect.poll(() => editorText(desk.draft)).toBe(before);
  await desk.draft.press('Meta+Shift+z');
  await desk.draft.press('Shift+Tab');
  await expect.poll(() => editorText(desk.draft)).toBe(before);
  await desk.tool('Meta+Enter');
  await expect.poll(async () => (await disk(file)).boxes.label.formats).toEqual([{ start: 11, end: 15, bold: true }]);
});

test('Shift+Enter continues inside an item and Backspace removes a list prefix', async ({ desk }) => {
  await label(desk, '• Parent');
  await desk.draft.press('Shift+Enter');
  await desk.draft.pressSequentially('Continuation');
  await expect.poll(() => editorText(desk.draft)).toBe('• Parent\n    Continuation');
  await desk.draft.fill('• Item');
  await setEditorRange(desk.draft, 2, 2);
  await desk.draft.press('Backspace');
  await expect.poll(() => editorText(desk.draft)).toBe('Item');
});

test('to-do items continue unchecked and their checkboxes toggle with document undo', async ({ desk }) => {
  const file = await label(desk, 'Seed');
  await desk.draft.fill('');
  await desk.draft.pressSequentially('[] First');
  await desk.draft.press('Enter');
  await desk.draft.pressSequentially('Second');
  await expect.poll(() => editorText(desk.draft)).toBe('☐ First\n☐ Second');
  await desk.tool('Meta+Enter');
  const checks = desk.page.locator('[data-box-id="label"]').getByRole('checkbox');
  await expect(checks).toHaveCount(2);
  await checks.first().click();
  await expect(checks.first()).toHaveAttribute('aria-checked', 'true');
  await expect.poll(async () => (await disk(file)).boxes.label.text).toBe('☑ First\n☐ Second');
  await desk.app.evaluate(({ Menu, BrowserWindow }) => {
    const undo = Menu.getApplicationMenu()!.items.find(item => item.label === 'Edit')!.submenu!.items
      .find(item => item.label === 'Undo')!;
    undo.click(undefined, BrowserWindow.getAllWindows()[0], undefined);
  });
  await expect.poll(async () => (await disk(file)).boxes.label.text).toBe('☐ First\n☐ Second');
});

test('arrows stop right of the list marker and jump to the previous line end', async ({ desk }, info) => {
  const before = '• Parent\n    • Child\n  ☐ Todo\n    ☑ Done\n      123. Number';
  await label(desk, before);
  await desk.draft.pressSequentially('!');
  const assertSelection = async (start: number, end: number, direction: 'none' | 'forward' | 'backward') =>
    expect.poll(() => readEditorSelection(desk.draft)).toEqual({ start, end, direction });
  await setEditorRange(desk.draft, 5, 5);
  await desk.draft.press('Meta+ArrowLeft');
  await assertSelection(2, 2, 'none');
  await desk.draft.press('ArrowLeft');
  await assertSelection(2, 2, 'none');
  await desk.draft.press('Alt+ArrowLeft');
  await assertSelection(2, 2, 'none');
  await desk.draft.press('Shift+ArrowLeft');
  await assertSelection(2, 2, 'none');
  await desk.draft.press('Meta+Shift+ArrowLeft');
  await assertSelection(2, 2, 'none');
  await desk.draft.press('Meta+ArrowUp');
  await assertSelection(2, 2, 'none');
  for (const prefix of ['    • ', '  ☐ ', '    ☑ ', '      123. ']) {
    const start = before.indexOf(prefix);
    const content = start + prefix.length;
    const previous = start - 1;
    await setEditorRange(desk.draft, content + 2, content + 2);
    await desk.draft.press('Meta+ArrowLeft');
    await assertSelection(content, content, 'none');
    await desk.draft.press('Meta+ArrowLeft');
    await assertSelection(content, content, 'none');
    await desk.draft.press('ArrowLeft');
    await assertSelection(previous, previous, 'none');
    await desk.draft.press('ArrowRight');
    await assertSelection(content, content, 'none');
    await desk.draft.press('Alt+ArrowLeft');
    await assertSelection(previous, previous, 'none');
    await setEditorRange(desk.draft, content, content);
    await desk.draft.press('Shift+ArrowLeft');
    await assertSelection(previous, content, 'backward');
    if (prefix === '    • ') await desk.page.screenshot({ path: info.outputPath('indented-bullet-selection.png') });
    await desk.draft.press('Shift+ArrowRight');
    await assertSelection(content, content, 'none');
    await setEditorRange(desk.draft, previous, previous);
    await desk.draft.press('Shift+ArrowRight');
    await assertSelection(previous, content, 'forward');
    await setEditorRange(desk.draft, content + 3, content + 3);
    await desk.draft.press('Meta+Shift+ArrowLeft');
    await assertSelection(content, content + 3, 'backward');
  }
  await desk.draft.press('Meta+a');
  expect((await readEditorSelection(desk.draft)).start).toBe(0);
  const copied = await desk.draft.evaluate(element => {
    const clipboardData = new DataTransfer();
    element.dispatchEvent(new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData }));
    return clipboardData.getData('text/plain');
  });
  expect(copied).toBe(before + '!');
  await setEditorRange(desk.draft, before.length + 1, before.length + 1);
  await desk.draft.press('Meta+z');
  await expect.poll(() => editorText(desk.draft)).toBe(before);
});

test('paragraph selection keeps climbing past list markers', async ({ desk }) => {
  const before = '• One\n• Two\n• Three';
  await label(desk, before);
  const selected = () => readEditorSelection(desk.draft).then(({ start, end }) => before.slice(start, end));
  await desk.draft.press('Alt+Shift+ArrowUp');
  await expect.poll(selected).toBe('Three');
  await desk.draft.press('Alt+Shift+ArrowUp');
  await expect.poll(selected).toBe('Two\n• Three');
  await desk.draft.press('Alt+Shift+ArrowUp');
  await expect.poll(selected).toBe('One\n• Two\n• Three');
  await desk.draft.press('Alt+Shift+ArrowUp');
  await expect.poll(selected).toBe('One\n• Two\n• Three');
});

test('pointer, vertical arrows and drags never land left of a list marker', async ({ desk }) => {
  const previous = '          Plain\n';
  const prefix = '        • ';
  await label(desk, previous + prefix + 'Child');
  const start = previous.length;
  const content = start + prefix.length;
  const assertSelection = async (start: number, end: number, direction: 'none' | 'forward' | 'backward') =>
    expect.poll(() => readEditorSelection(desk.draft)).toEqual({ start, end, direction });
  const character = (offset: number) => desk.draft.evaluate((element, offset) => {
    const range = document.createRange();
    range.setStart(element.firstChild!, offset);
    range.setEnd(element.firstChild!, offset + 1);
    const rect = range.getBoundingClientRect();
    return { x: rect.left + 1, y: rect.top + rect.height / 2 };
  }, offset);
  const clickCharacter = async (offset: number) => {
    const point = await character(offset);
    await desk.page.mouse.click(point.x, point.y);
  };
  await clickCharacter(start + 2);
  await assertSelection(content, content, 'none');
  await desk.page.waitForTimeout(600);
  await clickCharacter(start + 8);
  await assertSelection(content, content, 'none');
  await setEditorRange(desk.draft, 3, 3);
  await assertSelection(3, 3, 'none');
  await desk.draft.press('ArrowDown');
  await assertSelection(content, content, 'none');
  await drag(desk.page, await character(content + 3), await character(start + 1));
  await assertSelection(content, content + 3, 'backward');
  await desk.page.waitForTimeout(600);
  await drag(desk.page, await character(10), await character(start + 1));
  await assertSelection(10, start - 1, 'forward');
});

test('checked todo decorations follow edits without becoming rich-text marks', async ({ desk }) => {
  const file = await label(desk, '☑ Checked\n    ☐ Child\n☐ Sibling', [{ start: 2, end: 9, bold: true }]);
  const highlighted = () => desk.draft.evaluate(() => {
    const texts: string[] = [];
    CSS.highlights.get('wb-checked-todo')?.forEach(range => texts.push(range.toString()));
    return texts;
  });
  await expect.poll(highlighted).toEqual(['Checked']);
  await setEditorRange(desk.draft, 9, 9);
  await desk.draft.pressSequentially('!');
  await expect.poll(highlighted).toEqual(['Checked!']);
  await desk.draft.press('Meta+z');
  await expect.poll(highlighted).toEqual(['Checked']);
  await desk.tool('Meta+Enter');
  const labelBox = desk.page.locator('[data-box-id="label"]');
  await expect(labelBox.locator('.wb-todo-checked')).toHaveText('Checked');
  await expect(labelBox.locator('.wb-todo-checked')).toHaveCSS('text-decoration-line', 'line-through');
  await labelBox.getByRole('checkbox', { name: 'Checked' }).click();
  await expect(labelBox.locator('.wb-todo-checked')).toHaveCount(0);
  await expect.poll(async () => (await disk(file)).boxes.label.formats).toEqual([{ start: 2, end: 9, bold: true }]);
});

test('triple-click, Shift+click and vertical extension stay right of list markers', async ({ desk }) => {
  const before = '• One\n• Two\n• Three';
  await label(desk, before);
  const selected = () => readEditorSelection(desk.draft).then(({ start, end }) => [start, end]);
  const point = (offset: number) => desk.draft.evaluate((element, offset) => {
    const range = document.createRange();
    range.setStart(element.firstChild!, offset);
    range.setEnd(element.firstChild!, offset + 1);
    const rect = range.getBoundingClientRect();
    return { x: rect.left + 1, y: rect.top + rect.height / 2 };
  }, offset);
  const middle = await point(9);
  await desk.page.mouse.click(middle.x, middle.y, { clickCount: 3 });
  await expect.poll(selected).toEqual([8, 11]);
  await desk.page.waitForTimeout(600);
  await setEditorRange(desk.draft, 4, 4);
  const marker = await point(12);
  await desk.page.keyboard.down('Shift');
  await desk.page.mouse.click(marker.x, marker.y);
  await desk.page.keyboard.up('Shift');
  await expect.poll(selected).toEqual([4, 11]);
  await setEditorRange(desk.draft, 8, 8);
  await desk.draft.press('Shift+ArrowUp');
  await expect.poll(selected).toEqual([2, 8]);
  await desk.draft.press('Shift+ArrowDown');
  await expect.poll(selected).toEqual([8, 8]);
  await desk.draft.press('Shift+ArrowDown');
  await expect.poll(selected).toEqual([8, 14]);
  await setEditorRange(desk.draft, 8, 11);
  await desk.draft.pressSequentially('Second');
  await expect.poll(() => editorText(desk.draft)).toBe('• One\n• Second\n• Three');
});

const parent = 'A parent item with enough text to wrap across the box';
const child = 'A nested bullet with a wrapped line of its own';
const selectionList = `• ${parent}\n    • ${child}\n    10. Numbered item\n      ☑ Checked item`;

function paintedSelection(desk: Desktop) {
  return desk.draft.evaluate(element => {
    const text: string[] = [];
    CSS.highlights.get('wb-list-selection')?.forEach(range => text.push(range.toString()));
    return {
      text,
      nativeBackground: getComputedStyle(element, '::selection').backgroundColor,
    };
  });
}

test('a multiline selection paints text around a nested list prefix', async ({ desk }, info) => {
  await label(desk, selectionList);
  const end = selectionList.indexOf('\n    10.');
  await setEditorRange(desk.draft, 2, end, 'backward');
  await expect.poll(() => readEditorSelection(desk.draft)).toEqual({ start: 2, end, direction: 'backward' });
  await desk.draft.screenshot({ path: info.outputPath('multiline-selection.png') });
  await expect.poll(() => paintedSelection(desk)).toEqual({
    text: [parent + '\n', child],
    nativeBackground: 'rgba(0, 0, 0, 0)',
  });
  await setEditorRange(desk.draft, 2, 6);
  await expect.poll(() => paintedSelection(desk)).toMatchObject({ text: [] });
  expect((await paintedSelection(desk)).nativeBackground).not.toBe('rgba(0, 0, 0, 0)');
});

test('select-all skips marker paint and still cuts and pastes the full list', async ({ desk }, info) => {
  const file = await label(desk, selectionList, [{ start: 2, end: 10, bold: true }]);
  await desk.draft.press('Meta+a');
  await expect.poll(() => readEditorSelection(desk.draft)).toMatchObject({ start: 0, end: selectionList.length });
  await desk.draft.screenshot({ path: info.outputPath('select-all.png') });
  await expect.poll(() => paintedSelection(desk)).toEqual({
    text: [parent + '\n', child + '\n', 'Numbered item\n', 'Checked item'],
    nativeBackground: 'rgba(0, 0, 0, 0)',
  });
  const clipboard = await desk.draft.evaluate((element, type) => {
    const clipboardData = new DataTransfer();
    element.dispatchEvent(new ClipboardEvent('cut', { bubbles: true, cancelable: true, clipboardData }));
    return { text: clipboardData.getData('text/plain'), rich: clipboardData.getData(type) };
  }, richClipboardType);
  expect(clipboard.text).toBe(selectionList);
  expect(clipboard.rich).toBeTruthy();
  await expect.poll(() => editorText(desk.draft)).toBe('');
  await expect.poll(() => paintedSelection(desk)).toMatchObject({ text: [] });
  await desk.draft.press('Meta+z');
  await expect.poll(() => editorText(desk.draft)).toBe(selectionList);
  await desk.draft.press('Meta+Shift+z');
  await expect.poll(() => editorText(desk.draft)).toBe('');
  await desk.draft.evaluate((element, { clipboard, type }) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', clipboard.text);
    clipboardData.setData(type, clipboard.rich);
    element.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }));
  }, { clipboard, type: richClipboardType });
  await expect.poll(() => editorText(desk.draft)).toBe(selectionList);
  await desk.tool('Meta+Enter');
  await expect.poll(async () => (await disk(file)).boxes.label.formats).toEqual([{ start: 2, end: 10, bold: true }]);
});
