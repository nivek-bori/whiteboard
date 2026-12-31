import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { disk, expect, interior, test, type Desktop } from './desktop';
import { editorText, setEditorRange } from './text-editor-helpers';
import { commandClick } from './tool-helpers';

async function openLabel(desk: Desktop) {
  const file = path.join(desk.dir, 'Autosave.whiteboard');
  await writeFile(file, JSON.stringify({ schemaVersion: 1,
    boxes: { label: { x: 150, y: 160, text: 'Initial' } }, arrows: {} }));
  await desk.open(file);
  await desk.box('Initial').dblclick();
  await expect(desk.draft).toBeFocused();
  return file;
}

test('active typing and native undo autosave with individual document history steps', async ({ desk }) => {
  const file = await openLabel(desk);
  await setEditorRange(desk.draft, 7, 7);
  await desk.page.keyboard.insertText(' first');
  await expect.poll(async () => (await disk(file)).boxes.label.text).toBe('Initial first');
  await expect(desk.draft).toBeFocused();
  await desk.draft.press('Meta+z');
  await expect.poll(async () => (await disk(file)).boxes.label.text).toBe('Initial');
  await desk.draft.press('Meta+Shift+z');
  await expect.poll(async () => (await disk(file)).boxes.label.text).toBe('Initial first');
  await desk.page.keyboard.insertText(' next');
  await expect.poll(async () => (await disk(file)).boxes.label.text).toBe('Initial first next');
  await expect(desk.draft).toBeFocused();
  await desk.tool('Meta+Enter');
  await expect(desk.draft).toHaveCount(0);
  await desk.tool('Meta+z');
  await expect.poll(async () => (await disk(file)).boxes.label.text).toBe('Initial first');
  await desk.tool('Meta+Shift+z');
  await expect.poll(async () => (await disk(file)).boxes.label.text).toBe('Initial first next');
});

test('committed IME text and formatting save while the editor keeps focus', async ({ desk }) => {
  const file = await openLabel(desk);
  await setEditorRange(desk.draft, 7, 7);
  const cdp = await desk.page.context().newCDPSession(desk.page);
  await cdp.send('Input.imeSetComposition', { text: '日本', selectionStart: 2, selectionEnd: 2 });
  await cdp.send('Input.insertText', { text: '日本' });
  await expect.poll(async () => (await disk(file)).boxes.label.text).toBe('Initial日本');
  await setEditorRange(desk.draft, 0, 7);
  await desk.draft.press('Meta+b');
  await expect.poll(async () => (await disk(file)).boxes.label.formats).toEqual([{ start: 0, end: 7, bold: true }]);
  await expect(desk.draft).toBeFocused();
});

test('invalid text never replaces the valid file and explicit cancellation restores the editing baseline', async ({ desk }) => {
  const file = await openLabel(desk);
  await desk.draft.fill('Live valid');
  await expect.poll(async () => (await disk(file)).boxes.label.text).toBe('Live valid');
  await desk.draft.fill('x'.repeat(32_769));
  await expect(desk.page.getByRole('button', { name: 'Cancel Edit' })).toBeVisible();
  expect((await disk(file)).boxes.label.text).toBe('Live valid');
  await desk.page.getByRole('button', { name: 'Cancel Edit' }).click();
  await expect(desk.draft).toHaveCount(0);
  await expect.poll(async () => (await disk(file)).boxes.label.text).toBe('Initial');
  await expect.poll(async () => (await desk.page.evaluate(() => window.boards.start())).canUndo).toBe(true);
});

test('subwindow typing autosaves inside its owner and finishing keeps the saved edit', async ({ desk }) => {
  const file = path.join(desk.dir, 'Owned autosave.whiteboard');
  await writeFile(file, JSON.stringify({ schemaVersion: 1, boxes: {
    owner: { x: 160, y: 180, text: 'Owner', subboard: { schemaVersion: 1,
      boxes: { inner: { x: 0, y: 0, text: 'Inner' } }, arrows: {} } },
  }, arrows: {} }));
  await desk.open(file);
  await commandClick(desk.page.locator('[data-box-id="owner"]'));
  await expect(desk.page.getByRole('dialog', { name: 'Place Subwindow' })).toBeVisible();
  const point = await interior(desk.page.locator('[data-pane-id="main"]'), .85, .5);
  await desk.page.mouse.click(point.x, point.y);
  await desk.page.keyboard.up('Meta');
  const inner = desk.page.locator('[data-kind="subwindow"] [data-box-id="inner"]');
  await inner.dblclick();
  await desk.draft.fill('Saved while active');
  await expect.poll(async () => (await disk(file)).boxes.owner.subboard!.boxes.inner.text).toBe('Saved while active');
  await expect(desk.draft).toBeFocused();
  expect((await disk(file)).boxes.owner.text).toBe('Owner');
  await desk.draft.press('Meta+Enter');
  await expect(desk.draft).toHaveCount(0);
  await desk.tool('Meta+z');
  await expect.poll(async () => (await disk(file)).boxes.owner.subboard!.boxes.inner.text).toBe('Inner');
});

test('blanking a new label and finishing removes its transient saved object', async ({ desk }) => {
  const file = path.join(desk.dir, 'New autosave.whiteboard');
  await writeFile(file, JSON.stringify({ schemaVersion: 1, boxes: {}, arrows: {} }));
  await desk.open(file);
  await expect(desk.page.getByRole('button', { name: 'Rename New autosave' })).toBeVisible();
  await desk.page.mouse.dblclick(250, 230);
  await desk.draft.fill('Temporary');
  await expect.poll(async () => Object.values((await disk(file)).boxes).map(box => box.text)).toEqual(['Temporary']);
  await desk.draft.fill('');
  await expect.poll(() => editorText(desk.draft)).toBe('');
  await desk.tool('Meta+Enter');
  await expect.poll(async () => Object.keys((await disk(file)).boxes)).toEqual([]);
});

test('cancelling or undoing live text preserves tree geometry and journals each accepted input', async ({ desk }) => {
  const file = path.join(desk.dir, 'Imported tree autosave.whiteboard');
  const original = { schemaVersion: 1, boxes: {
    root: { x: 0, y: 0, text: 'Root' }, child: { x: 0, y: 0, text: 'Child' },
  }, arrows: { edge: { from: 'root', to: 'child' } },
  trees: { tree: { x: 200, y: 100, members: ['root', 'child'] } } };
  await writeFile(file, JSON.stringify(original));
  await desk.open(file);
  await expect.poll(() => desk.boxes.evaluateAll(async nodes => {
    const pose = () => nodes.map(node => (node as HTMLElement).style.cssText).join('|');
    const before = pose();
    for (let i = 0; i < 18; i++) await new Promise(requestAnimationFrame);
    return before === pose();
  })).toBe(true);
  await expect.poll(() => desk.page.evaluate(() => window.boards.start().then(state => state.dirty))).toBe(false);
  const settled = await disk(file);
  await desk.box('Root').dblclick();
  await desk.draft.fill('Transient tree text');
  await expect.poll(async () => (await disk(file)).boxes.root.text).toBe('Transient tree text');
  await desk.draft.fill('x'.repeat(32_769));
  await desk.page.getByRole('button', { name: 'Cancel Edit' }).click();
  await expect.poll(() => disk(file)).toEqual(settled);
  await expect.poll(async () => (await desk.page.evaluate(() => window.boards.start())).canUndo).toBe(true);
  await desk.box('Root').dblclick();
  await desk.draft.fill('Real edit');
  await desk.tool('Meta+Enter');
  await desk.tool('Meta+z');
  await expect.poll(() => disk(file)).toEqual(settled);
  await desk.box('Root').dblclick();
  await setEditorRange(desk.draft, 4, 4);
  await desk.page.keyboard.insertText(' transient');
  await expect.poll(async () => (await disk(file)).boxes.root.text).toBe('Root transient');
  await desk.draft.press('Meta+z');
  await expect.poll(() => editorText(desk.draft)).toBe('Root');
  await desk.tool('Meta+Enter');
  await desk.tool('Meta+z');
  await expect.poll(async () => (await disk(file)).boxes.root.text).toBe('Root transient');
  await desk.tool('Meta+Shift+z');
  await expect.poll(async () => (await disk(file)).boxes.root.text).toBe('Root');
});
