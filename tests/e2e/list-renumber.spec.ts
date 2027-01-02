import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { disk, expect, test, type Desktop } from './desktop';
import { editorText, readEditorSelection, setEditorRange } from './text-editor-helpers';

const three = '1. one\n2. two\n3. three';

async function open(desk: Desktop, text: string, width = 400) {
  const file = path.join(desk.dir, 'Numbers.whiteboard');
  await writeFile(file, JSON.stringify({ schemaVersion: 1, boxes: {
    label: { x: 120, y: 80, text, width, formats: [{ start: text.length - 2, end: text.length, bold: true }] },
  }, arrows: {} }));
  await desk.open(file);
  await desk.page.locator('[data-box-id="label"]').dblclick();
  await expect(desk.draft).toBeFocused();
  return file;
}

async function undoRedo(desk: Desktop, before: string, after: string) {
  await desk.draft.press('Meta+z');
  await expect.poll(() => editorText(desk.draft)).toBe(before);
  await desk.draft.press('Meta+Shift+z');
  await expect.poll(() => editorText(desk.draft)).toBe(after);
}

const cut = (desk: Desktop) => desk.draft.evaluate(element => {
  const clipboardData = new DataTransfer();
  element.dispatchEvent(new ClipboardEvent('cut', { bubbles: true, cancelable: true, clipboardData }));
  return clipboardData.getData('text/plain');
});

for (const [name, remove] of [
  ['Backspace on a selection', async (desk: Desktop) => { await desk.draft.press('Backspace'); }],
  ['Delete on a selection', async (desk: Desktop) => { await desk.draft.press('Delete'); }],
  ['Cut', async (desk: Desktop) => { expect(await cut(desk)).toBe('\n2. two'); }],
] as const) {
  test(name + ' of the second item renumbers the third in one undo step', async ({ desk }) => {
    const file = await open(desk, three);
    await setEditorRange(desk.draft, 6, 13, 'backward');
    await remove(desk);
    const after = '1. one\n2. three';
    await expect.poll(() => editorText(desk.draft)).toBe(after);
    await expect.poll(async () => (await readEditorSelection(desk.draft)).start).toBe(6);
    await expect(desk.draft.locator('b')).toHaveText('ee');
    await desk.draft.press('Meta+z');
    await expect.poll(() => editorText(desk.draft)).toBe(three);
    await expect.poll(() => readEditorSelection(desk.draft)).toEqual({ start: 6, end: 13, direction: 'backward' });
    await desk.draft.press('Meta+Shift+z');
    await expect.poll(() => editorText(desk.draft)).toBe(after);
    await expect.poll(() => readEditorSelection(desk.draft)).toEqual({ start: 6, end: 6, direction: 'none' });
    await desk.tool('Meta+Enter');
    await expect.poll(async () => (await disk(file)).boxes.label.text).toBe(after);
  });
}

test('repeated Backspace removes the second item and then renumbers', async ({ desk }) => {
  await open(desk, three);
  await setEditorRange(desk.draft, 13, 13);
  for (const expected of ['1. one\n2. tw\n3. three', '1. one\n2. t\n3. three', '1. one\n2. \n3. three', '1. one\n\n3. three', '1. one\n2. three']) {
    await desk.draft.press('Backspace');
    await expect.poll(() => editorText(desk.draft)).toBe(expected);
  }
  await expect.poll(async () => (await readEditorSelection(desk.draft)).start).toBe(6);
  await undoRedo(desk, '1. one\n\n3. three', '1. one\n2. three');
  await desk.draft.pressSequentially('!');
  await expect.poll(() => editorText(desk.draft)).toBe('1. one!\n2. three');
});

test('forward Delete merges numbered items and renumbers the following marker', async ({ desk }) => {
  await open(desk, three);
  await setEditorRange(desk.draft, 6, 6);
  await desk.draft.press('Delete');
  await expect.poll(() => editorText(desk.draft)).toBe('1. onetwo\n2. three');
  await undoRedo(desk, three, '1. onetwo\n2. three');
  await expect.poll(async () => (await readEditorSelection(desk.draft)).start).toBe(6);
});

test('keyboard selection deletes a numbered item before a wrapped two-digit item', async ({ desk }) => {
  const words = 'The remaining item wraps onto several rows in this fixed-width box';
  const text = '8. one\n9. two\n10. ' + words;
  await open(desk, text, 245);
  await setEditorRange(desk.draft, 6, 6);
  await desk.draft.press('Shift+ArrowDown');
  await desk.draft.press('Meta+Shift+ArrowRight');
  await expect.poll(() => readEditorSelection(desk.draft)).toEqual({ start: 6, end: 13, direction: 'forward' });
  await desk.draft.press('Backspace');
  const after = '8. one\n9. ' + words;
  await expect.poll(() => editorText(desk.draft)).toBe(after);
  await undoRedo(desk, text, after);
});

test('a typed nested list renumbers without changing its parent or a separate list', async ({ desk }) => {
  await open(desk, 'seed');
  await desk.draft.fill('');
  await desk.draft.pressSequentially('1. a');
  await desk.draft.press('Enter');
  await desk.draft.press('Tab');
  await desk.draft.pressSequentially('x');
  await desk.draft.press('Enter');
  await desk.draft.pressSequentially('y');
  await desk.draft.press('Enter');
  await desk.draft.pressSequentially('z');
  await desk.draft.press('Enter');
  await desk.draft.press('Shift+Tab');
  await desk.draft.pressSequentially('b');
  await desk.draft.press('Enter');
  await desk.draft.press('Enter');
  await desk.draft.pressSequentially('intro');
  await desk.draft.press('Enter');
  await desk.draft.pressSequentially('7. seven');
  const typed = '1. a\n\t1. x\n\t2. y\n\t3. z\n2. b\nintro\n7. seven';
  await expect.poll(() => editorText(desk.draft)).toBe(typed);
  const removed = '\n\t2. y';
  const start = typed.indexOf(removed);
  await setEditorRange(desk.draft, start, start + removed.length);
  await desk.draft.press('Backspace');
  const after = '1. a\n\t1. x\n\t2. z\n2. b\nintro\n7. seven';
  await expect.poll(() => editorText(desk.draft)).toBe(after);
  await undoRedo(desk, typed, after);
});
