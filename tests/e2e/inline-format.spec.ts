import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { disk, expect, test, type Desktop } from './desktop';
import { editorText, readEditorSelection, setEditorRange } from './text-editor-helpers';

test('formats a substring and preserves each formatting input as a separate undo step', async ({ desk }) => {
  const { page } = desk;
  await desk.create('one two three', 230, 200);
  const file = await desk.save();
  const label = desk.box('one two three');
  await label.dblclick();
  await setEditorRange(desk.draft, 4, 7);
  await expect(page.getByRole('group', { name: 'Text formatting' })).toHaveCount(0);
  for (const shortcut of ['Meta+b', 'Meta+i', 'Meta+u']) await page.keyboard.press(shortcut);
  await page.keyboard.press('Meta+Enter');
  const marked = label.locator('span').filter({ hasText: 'two' });
  await expect(marked).toHaveCSS('font-weight', '700');
  await expect(marked).toHaveCSS('font-style', 'italic');
  await expect(marked).toHaveCSS('text-decoration-line', 'underline');
  await expect.poll(async () => Object.values((await disk(file)).boxes)[0].formats).toEqual([
    { start: 4, end: 7, bold: true, italic: true, underline: true },
  ]);
  await page.keyboard.press('Meta+z');
  await expect.poll(async () => Object.values((await disk(file)).boxes)[0].formats).toEqual([
    { start: 4, end: 7, bold: true, italic: true },
  ]);
  await page.keyboard.press('Meta+z');
  await expect.poll(async () => Object.values((await disk(file)).boxes)[0].formats).toEqual([
    { start: 4, end: 7, bold: true },
  ]);
  await page.keyboard.press('Meta+z');
  await expect(marked).toHaveCount(0);
  for (const _ of [1, 2, 3]) await page.keyboard.press('Meta+Shift+z');
  await expect(marked).toHaveCount(1);
  await label.dblclick();
  await expect(desk.draft).toHaveAttribute('contenteditable', 'true');
  await page.keyboard.press('Enter');
  await page.keyboard.insertText('four');
  await page.keyboard.press('Meta+Enter');
  await expect.poll(async () => Object.values((await disk(file)).boxes)[0].text).toBe('one two three\nfour');
});

const paragraphs = ['alpha beta gamma delta epsilon zeta eta theta', 'bravo second paragraph that wraps over lines', 'charlie'];

async function openParagraphBox(desk: Desktop, formats?: object[]) {
  const file = path.join(desk.dir, 'Paragraphs.whiteboard');
  await writeFile(file, JSON.stringify({ schemaVersion: 1, arrows: {},
    boxes: { para: { x: 120, y: 120, text: paragraphs.join('\n'), width: 180, ...(formats ? { formats } : {}) } } }));
  await desk.open(file);
  await expect(desk.boxes).toHaveCount(1);
  await desk.box('alpha').dblclick();
  await expect(desk.draft).toBeFocused();
}

async function selectedText(desk: Desktop) {
  const { start, end } = await readEditorSelection(desk.draft);
  return (await editorText(desk.draft)).slice(start, end);
}

async function caretAt(desk: Desktop, needle: string) {
  const start = (await editorText(desk.draft)).indexOf(needle);
  expect(start).toBeGreaterThanOrEqual(0);
  await setEditorRange(desk.draft, start + 3, start + 3);
}

for (const kind of ['plain label', 'formatted label'] as const) {
  test(`Option Shift Up and Down grow the selection by paragraph in a ${kind}`, async ({ desk }) => {
    const { page } = desk;
    const formatted = kind === 'formatted label';
    await openParagraphBox(desk, formatted ? [{ start: 0, end: 5, bold: true }] : undefined);
    const bold = desk.draft.locator('b, strong');
    if (formatted) await expect(bold).toHaveText('alpha');
    else await expect(bold).toHaveCount(0);
    await expect.poll(() => editorText(desk.draft)).toBe(paragraphs.join('\n'));
    await caretAt(desk, 'second');
    await page.keyboard.press('Alt+Shift+ArrowUp');
    expect(await selectedText(desk)).toBe('bravo sec');
    await page.keyboard.press('Alt+Shift+ArrowDown');
    expect(await selectedText(desk)).toBe(paragraphs[1]);
    await page.keyboard.press('Alt+Shift+ArrowUp');
    expect(await selectedText(desk)).toBe(paragraphs[0] + '\n' + paragraphs[1]);
    await page.keyboard.press('Alt+Shift+ArrowDown');
    expect(await selectedText(desk)).toBe(paragraphs.join('\n'));
  });
}

test('plain Shift Up and Option Up keep their native behavior', async ({ desk }) => {
  const { page } = desk;
  await openParagraphBox(desk);
  await caretAt(desk, 'second');
  await page.keyboard.press('Shift+ArrowUp');
  const shift = await selectedText(desk);
  expect(shift.length).toBeGreaterThan(0);
  expect(shift.length).toBeLessThan(paragraphs[0].length + paragraphs[1].length);
  await caretAt(desk, 'second');
  await page.keyboard.press('Alt+ArrowUp');
  expect(await selectedText(desk)).toBe('');
});
