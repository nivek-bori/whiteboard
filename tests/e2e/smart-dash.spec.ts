import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { disk, expect, test, type Desktop } from './desktop';
import { editorText, readEditorSelection, setEditorRange } from './text-editor-helpers';

async function openLabel(desk: Desktop, text = 'Before') {
  const file = path.join(desk.dir, 'Dashes.whiteboard');
  await writeFile(file, JSON.stringify({ schemaVersion: 1,
    boxes: { label: { x: 120, y: 140, text } }, arrows: {} }));
  await desk.open(file);
  await desk.box(text).dblclick();
  await expect(desk.draft).toBeFocused();
  return file;
}

test('typing a dash pair substitutes an em dash without losing the caret or native undo', async ({ desk }) => {
  const file = await openLabel(desk);
  await setEditorRange(desk.draft, 6, 6);
  await desk.draft.pressSequentially('--');
  await expect.poll(() => editorText(desk.draft)).toBe('Before—');
  expect(await readEditorSelection(desk.draft)).toMatchObject({ start: 7, end: 7 });
  await desk.draft.press('Meta+z');
  await expect.poll(() => editorText(desk.draft)).not.toContain('—');
  await desk.draft.press('Meta+Shift+z');
  await expect.poll(() => editorText(desk.draft)).toBe('Before—');
  await desk.tool('Meta+Enter');
  await expect.poll(async () => (await disk(file)).boxes.label.text).toBe('Before—');
});

test('Markdown paste substitutes new pairs and preserves formatting in one paste transaction', async ({ desk }) => {
  const file = await openLabel(desk);
  await setEditorRange(desk.draft, 6, 6);
  await desk.draft.evaluate(element => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', '**A--B**');
    element.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }));
  });
  await expect.poll(() => editorText(desk.draft)).toBe('BeforeA—B');
  await expect(desk.draft.locator('b')).toHaveText('A—B');
  expect(await readEditorSelection(desk.draft)).toMatchObject({ start: 9, end: 9 });
  await desk.draft.press('Meta+z');
  await expect.poll(() => editorText(desk.draft)).toBe('Before');
  await desk.draft.press('Meta+Shift+z');
  await desk.tool('Meta+Enter');
  await expect.poll(async () => (await disk(file)).boxes.label.formats).toEqual([{ start: 6, end: 9, bold: true }]);
});

test('unrelated edits leave old dash pairs intact and composition defers substitution', async ({ desk }) => {
  await openLabel(desk, 'Old--text');
  await setEditorRange(desk.draft, 9, 9);
  await desk.draft.pressSequentially(' new');
  await expect.poll(() => editorText(desk.draft)).toBe('Old--text new');
  const cdp = await desk.page.context().newCDPSession(desk.page);
  await cdp.send('Input.imeSetComposition', { text: '--', selectionStart: 2, selectionEnd: 2 });
  await expect.poll(() => editorText(desk.draft)).toBe('Old--text new--');
  await cdp.send('Input.insertText', { text: '--' });
  await expect.poll(() => editorText(desk.draft)).toBe('Old--text new—');
});
