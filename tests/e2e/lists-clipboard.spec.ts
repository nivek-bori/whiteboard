import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { disk, expect, test, type Desktop } from './desktop';
import { editorText, setEditorRange } from './text-editor-helpers';

async function open(desk: Desktop, text: string) {
  const file = path.join(desk.dir, 'List clipboard.whiteboard');
  await writeFile(file, JSON.stringify({ schemaVersion: 1, boxes: { a: { x: 120, y: 140, text, width: 500 } }, arrows: {} }));
  await desk.open(file);
  await expect(desk.page.locator('[data-box-id="a"]')).toBeVisible();
  await desk.page.locator('[data-box-id="a"]').dblclick();
  await expect(desk.draft).toBeFocused();
  await setEditorRange(desk.draft, text.length, text.length);
  return file;
}

async function paste(desk: Desktop, text: string) {
  await desk.draft.evaluate((element, text) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', text);
    element.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }));
  }, text);
}

test('pasting nested Markdown lists keeps marks, checkboxes, one-step undo and saved text', async ({ desk }) => {
  const file = await open(desk, 'Seed');
  await setEditorRange(desk.draft, 0, 4);
  await paste(desk, '- **Parent**\n  - [ ] Child\n1. First\n2. Second');
  const expected = '• Parent\n\t☐ Child\n1. First\n2. Second';
  await expect.poll(() => editorText(desk.draft)).toBe(expected);
  await expect(desk.draft.locator('b,strong')).toHaveText('Parent');
  await desk.draft.press('Meta+z');
  await expect.poll(() => editorText(desk.draft)).toBe('Seed');
  await desk.draft.press('Meta+Shift+z');
  await expect.poll(() => editorText(desk.draft)).toBe(expected);
  await desk.tool('Meta+Enter');
  await expect.poll(async () => (await disk(file)).boxes.a.text).toBe(expected);
  const checkbox = desk.page.locator('[data-box-id="a"]').getByRole('checkbox', { name: 'Child' });
  await checkbox.focus();
  await checkbox.press('Space');
  await expect.poll(async () => (await disk(file)).boxes.a.text).toContain('☑ Child');
  await desk.open(file);
  await expect(checkbox).toHaveAttribute('aria-checked', 'true');
});

test('escaped markers and fenced text remain literal through paste and list keys', async ({ desk }) => {
  await open(desk, 'Seed');
  await setEditorRange(desk.draft, 0, 4);
  await paste(desk, '\\* Literal\n```\n- Code\n[] Code task\n```');
  await expect.poll(() => editorText(desk.draft)).toBe('* Literal\n```\n- Code\n[] Code task\n```');
  await desk.draft.fill('```\n');
  await setEditorRange(desk.draft, 4, 4);
  await paste(desk, '- Kept literal');
  await expect.poll(() => editorText(desk.draft)).toBe('```\n- Kept literal');
  await desk.draft.press('Enter');
  await desk.draft.pressSequentially('Next');
  await expect.poll(() => editorText(desk.draft)).toBe('```\n- Kept literal\nNext');
  await desk.draft.press('Enter');
  await paste(desk, '• sample\n    • literal spaces');
  await expect.poll(() => editorText(desk.draft)).toBe('```\n- Kept literal\nNext\n• sample\n    • literal spaces');
});

test('list prefix conversion defers to an active input method composition', async ({ desk }) => {
  await open(desk, 'Seed');
  await desk.draft.fill('');
  const cdp = await desk.page.context().newCDPSession(desk.page);
  await cdp.send('Input.imeSetComposition', { text: '- ', selectionStart: 2, selectionEnd: 2 });
  await expect.poll(() => editorText(desk.draft)).toBe('- ');
  await cdp.send('Input.insertText', { text: '- ' });
  await expect.poll(() => editorText(desk.draft)).toBe('- ');
});

test('a continued list keeps the current inline typing style', async ({ desk }) => {
  const file = await open(desk, '• Bold');
  await setEditorRange(desk.draft, 2, 6);
  await desk.draft.press('Meta+b');
  await setEditorRange(desk.draft, 6, 6);
  await desk.draft.press('Enter');
  await desk.draft.pressSequentially('Next');
  await expect.poll(() => editorText(desk.draft)).toBe('• Bold\n• Next');
  await desk.tool('Meta+Enter');
  await expect.poll(async () => (await disk(file)).boxes.a.formats).toEqual([
    { start: 2, end: 6, bold: true }, { start: 9, end: 13, bold: true },
  ]);
});

test('checkboxes toggle while editing without losing the caret or native undo', async ({ desk }) => {
  await open(desk, '☐ Item');
  const point = await desk.draft.evaluate(element => {
    const text = document.createTreeWalker(element, NodeFilter.SHOW_TEXT).nextNode()!;
    const range = document.createRange();
    range.setStart(text, 0); range.setEnd(text, 1);
    const rect = range.getBoundingClientRect();
    return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
  });
  await desk.page.mouse.click(point.x, point.y);
  await expect.poll(() => editorText(desk.draft)).toBe('☑ Item');
  await desk.draft.press('Meta+z');
  await expect.poll(() => editorText(desk.draft)).toBe('☐ Item');
  await desk.draft.press('Meta+Shift+z');
  await expect.poll(() => editorText(desk.draft)).toBe('☑ Item');
  await desk.draft.pressSequentially(' end');
  await expect.poll(() => editorText(desk.draft)).toBe('☑ Item end');
});
