import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { disk, expect, test, type Desktop } from './desktop';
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

test('horizontal and Shift arrows cross full indented prefixes without consuming edit undo', async ({ desk }, info) => {
  const before = '• Parent\n    • Child\n  ☐ Todo\n    ☑ Done\n      123. Number';
  await label(desk, before);
  await desk.draft.pressSequentially('!');
  const assertSelection = async (start: number, end: number, direction: 'none' | 'forward' | 'backward') =>
    expect.poll(() => readEditorSelection(desk.draft)).toEqual({ start, end, direction });
  for (const prefix of ['    • ', '  ☐ ', '    ☑ ', '      123. ']) {
    const start = before.indexOf(prefix);
    const end = start + prefix.length;
    await setEditorRange(desk.draft, start, start);
    await desk.draft.press('ArrowRight');
    await assertSelection(end, end, 'none');
    await desk.draft.press('Shift+ArrowLeft');
    await assertSelection(start, end, 'backward');
    if (prefix === '    • ') await desk.page.screenshot({ path: info.outputPath('indented-bullet-selection.png') });
    await desk.draft.press('Shift+ArrowRight');
    await assertSelection(end, end, 'none');
    await desk.draft.press('ArrowLeft');
    await assertSelection(start, start, 'none');
    await desk.draft.press('Shift+ArrowRight');
    await assertSelection(start, end, 'forward');
    const copied = await desk.draft.evaluate(element => {
      const clipboardData = new DataTransfer();
      element.dispatchEvent(new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData }));
      return clipboardData.getData('text/plain');
    });
    expect(copied).toBe(prefix);
    await desk.draft.press('Shift+ArrowLeft');
    await assertSelection(start, start, 'none');
  }
  await desk.draft.press('Meta+z');
  await expect.poll(() => editorText(desk.draft)).toBe(before);
});

test('pointer and vertical arrows snap to prefix boundaries and reverse selections expand', async ({ desk }) => {
  const previous = '          Plain\n';
  const prefix = '        • ';
  await label(desk, previous + prefix + 'Child');
  const start = previous.length;
  const end = start + prefix.length;
  const assertSelection = async (start: number, end: number, direction: 'none' | 'backward') =>
    expect.poll(() => readEditorSelection(desk.draft)).toEqual({ start, end, direction });
  const clickCharacter = async (offset: number) => {
    const point = await desk.draft.evaluate((element, offset) => {
      const range = document.createRange();
      range.setStart(element.firstChild!, offset);
      range.setEnd(element.firstChild!, offset + 1);
      const rect = range.getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    }, offset);
    await desk.page.mouse.click(point.x, point.y);
  };
  await clickCharacter(start + 2);
  await assertSelection(start, start, 'none');
  await clickCharacter(start + 8);
  await assertSelection(end, end, 'none');
  await setEditorRange(desk.draft, 3, 3);
  await assertSelection(3, 3, 'none');
  await desk.draft.press('ArrowDown');
  await assertSelection(start, start, 'none');
  await setEditorRange(desk.draft, start + 2, end + 2, 'backward');
  await assertSelection(start, end + 2, 'backward');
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
