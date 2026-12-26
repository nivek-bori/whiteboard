import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Box } from '../../src/shared/board';
import { disk, expect, test, type Desktop } from './desktop';
import { editorText, setEditorRange } from './text-editor-helpers';

async function openEditor(desk: Desktop, text: string, formats?: Box['formats']) {
  const file = path.join(desk.dir, 'Markdown.whiteboard');
  await writeFile(file, JSON.stringify({
    schemaVersion: 1,
    boxes: { label: { x: 260, y: 240, text, formats } },
    arrows: {},
  }));
  await desk.open(file);
  await desk.page.locator('[data-box-id="label"]').dblclick();
  await expect(desk.draft).toBeFocused();
  return file;
}

async function richCaret(desk: Desktop, text: string, offset: number) {
  await desk.draft.evaluate((element, { text, offset }) => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.textContent === text) {
        document.getSelection()!.collapse(node, offset);
        return;
      }
    }
    throw new Error('Missing caret text node: ' + JSON.stringify({ text, html: element.innerHTML }));
  }, { text, offset });
}

async function paste(desk: Desktop, text: string) {
  await desk.draft.evaluate((element, text) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', text);
    element.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }));
  }, text);
}

test('rich Markdown paste preserves a leading blank line', async ({ desk }) => {
  const file = await openEditor(desk, 'abc', [{ start: 0, end: 3, bold: true }]);
  await richCaret(desk, 'abc', 0);
  await desk.page.keyboard.press('Enter');
  await expect.poll(async () => (await disk(file)).boxes.label.text).toBe('\nabc');
  await richCaret(desk, 'abc', 2);
  await paste(desk, '**X**');
  await desk.tool('Meta+Enter');
  await expect.poll(async () => (await disk(file)).boxes.label.text).toBe('\nabXc');
  await expect.poll(async () => (await disk(file)).boxes.label.formats).toEqual([{ start: 1, end: 5, bold: true }]);
});

test('rich paste with CRLF leaves the caret immediately after the insertion', async ({ desk }) => {
  const file = await openEditor(desk, 'ABCD', [{ start: 0, end: 2, bold: true }]);
  await richCaret(desk, 'AB', 1);
  await paste(desk, '_X\r\nY_');
  await desk.page.keyboard.insertText('|');
  await desk.tool('Meta+Enter');
  await expect.poll(async () => (await disk(file)).boxes.label.text).toBe('AX\nY|BCD');
});

test('the first formatted paste is one native undo step in a plain label', async ({ desk }) => {
  await openEditor(desk, 'original');
  await setEditorRange(desk.draft, 3, 3);
  await desk.page.keyboard.insertText('typed');
  await expect.poll(() => editorText(desk.draft)).toBe('oritypedginal');
  await paste(desk, '**X**');
  await expect.poll(() => editorText(desk.draft)).toBe('oritypedXginal');
  await expect(desk.draft.locator('b, strong')).toHaveText('X');

  await desk.page.keyboard.press('Meta+z');
  await expect.poll(() => editorText(desk.draft)).toBe('oritypedginal');
  await desk.page.keyboard.press('Meta+Shift+z');
  await expect.poll(() => editorText(desk.draft)).toBe('oritypedXginal');
  await expect(desk.draft.locator('b, strong')).toHaveText('X');
});

const richType = 'application/x-whiteboard-rich+json';

async function copyOut(desk: Desktop, type: 'copy' | 'cut' = 'copy') {
  return desk.draft.evaluate((element, type) => {
    const clipboardData = new DataTransfer();
    const event = new ClipboardEvent(type, { bubbles: true, cancelable: true, clipboardData });
    element.dispatchEvent(event);
    return {
      prevented: event.defaultPrevented, types: [...clipboardData.types],
      plain: clipboardData.getData('text/plain'), rich: clipboardData.getData('application/x-whiteboard-rich+json'),
    };
  }, type);
}

async function pasteData(desk: Desktop, data: Record<string, string>) {
  await desk.draft.evaluate((element, data) => {
    const clipboardData = new DataTransfer();
    for (const [type, value] of Object.entries(data)) clipboardData.setData(type, value);
    element.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }));
  }, data);
}

test('typing before a rich paste stays in the native undo chain', async ({ desk }) => {
  await openEditor(desk, 'base');
  await desk.draft.press('Meta+ArrowRight');
  await desk.page.keyboard.insertText(' typed');
  await pasteData(desk, {
    'text/plain': 'bold',
    [richType]: JSON.stringify({ text: 'bold', formats: [{ start: 0, end: 4, bold: true }] }),
  });
  const text = () => editorText(desk.draft);
  await expect.poll(text).toBe('base typedbold');
  await desk.draft.press('Meta+z');
  await expect.poll(text).toBe('base typed');
  await desk.draft.press('Meta+z');
  await expect.poll(text).toBe('base');
});

test('copying inside a rich label writes clean text and the private rich type, never HTML', async ({ desk }) => {
  await openEditor(desk, 'Hello world', [{ start: 0, end: 5, bold: true }]);
  await setEditorRange(desk.draft, 3, 8);
  const copied = await copyOut(desk);
  expect(copied.prevented).toBe(true);
  expect(copied.plain).toBe('lo wo');
  expect(JSON.parse(copied.rich)).toEqual({ text: 'lo wo', formats: [{ start: 0, end: 2, bold: true }] });
  expect(copied.types).toContain(richType);
  expect(copied.types).not.toContain('text/html');
});

test('copying plain label text writes only text/plain', async ({ desk }) => {
  await openEditor(desk, 'plain text');
  await setEditorRange(desk.draft, 2, 6);
  const copied = await copyOut(desk);
  expect(copied).toEqual({ prevented: true, types: ['text/plain'], plain: 'ain ', rich: '' });
});

test('bold text copied from one label stays bold when pasted into another', async ({ desk }) => {
  const file = path.join(desk.dir, 'Two.whiteboard');
  await writeFile(file, JSON.stringify({
    schemaVersion: 1,
    boxes: {
      source: { x: 160, y: 160, text: 'Bold word', formats: [{ start: 0, end: 4, bold: true }] },
      target: { x: 160, y: 360, text: 'target' },
    },
    arrows: {},
  }));
  await desk.open(file);
  await desk.page.locator('[data-box-id="source"]').dblclick();
  await expect(desk.draft).toBeFocused();
  await setEditorRange(desk.draft, 0, 4);
  const copied = await copyOut(desk);
  expect(copied.plain).toBe('Bold');
  await desk.tool('Meta+Enter');
  await expect(desk.draft).toHaveCount(0);

  await desk.page.locator('[data-box-id="target"]').dblclick();
  await expect(desk.draft).toBeFocused();
  await setEditorRange(desk.draft, 6, 6);
  await pasteData(desk, { 'text/plain': copied.plain, [richType]: copied.rich });
  await desk.tool('Meta+Enter');
  await expect.poll(async () => (await disk(file)).boxes.target).toMatchObject({
    text: 'targetBold', formats: [{ start: 6, end: 10, bold: true }],
  });
});

test('private rich paste keeps source marks instead of inheriting destination marks', async ({ desk }) => {
  const file = await openEditor(desk, 'base', [{ start: 0, end: 4, bold: true, underline: true }]);
  await setEditorRange(desk.draft, 4, 4);
  await pasteData(desk, {
    'text/plain': 'xy',
    [richType]: JSON.stringify({ text: 'xy', formats: [{ start: 0, end: 1, italic: true }] }),
  });
  await desk.tool('Meta+Enter');
  await expect.poll(async () => (await disk(file)).boxes.label).toMatchObject({
    text: 'basexy', formats: [{ start: 0, end: 4, bold: true, underline: true }, { start: 4, end: 5, italic: true }],
  });
});

test('private rich paste remaps Windows line endings without dropping marks', async ({ desk }) => {
  const file = await openEditor(desk, 'base');
  await setEditorRange(desk.draft, 4, 4);
  await pasteData(desk, {
    'text/plain': 'x\r\ny',
    [richType]: JSON.stringify({ text: 'x\r\ny', formats: [{ start: 3, end: 4, italic: true }] }),
  });
  await desk.tool('Meta+Enter');
  await expect.poll(async () => (await disk(file)).boxes.label).toMatchObject({
    text: 'basex\ny', formats: [{ start: 6, end: 7, italic: true }],
  });
});

test('a rich payload that does not match the plain text is ignored in favor of Markdown paste', async ({ desk }) => {
  const file = await openEditor(desk, 'abc');
  await setEditorRange(desk.draft, 3, 3);
  const stale = JSON.stringify({ text: 'other', formats: [{ start: 0, end: 5, bold: true }] });
  await pasteData(desk, { 'text/plain': '**X**', [richType]: stale });
  await desk.tool('Meta+Enter');
  await expect.poll(async () => (await disk(file)).boxes.label).toMatchObject({
    text: 'abcX', formats: [{ start: 3, end: 4, bold: true }],
  });
});

test('cutting inside a label removes the selection as a native edit that undo restores', async ({ desk }) => {
  await openEditor(desk, 'abcdef', [{ start: 0, end: 2, bold: true }]);
  await setEditorRange(desk.draft, 1, 3);
  const cut = await copyOut(desk, 'cut');
  expect(cut.prevented).toBe(true);
  expect(cut.plain).toBe('bc');
  expect(JSON.parse(cut.rich)).toEqual({ text: 'bc', formats: [{ start: 0, end: 1, bold: true }] });
  await expect.poll(() => editorText(desk.draft)).toBe('adef');
  await desk.page.keyboard.press('Meta+z');
  await expect.poll(() => editorText(desk.draft)).toBe('abcdef');
});

test('Copy from the label context menu reaches the editor copy handler', async ({ desk }) => {
  await openEditor(desk, 'Hello world', [{ start: 0, end: 5, bold: true }]);
  await setEditorRange(desk.draft, 0, 5);
  await desk.app.evaluate(({ BrowserWindow }) => {
    const web = BrowserWindow.getAllWindows()[0].webContents;
    web.copy = () => {
      void web.executeJavaScript(`(() => {
        const clipboardData = new DataTransfer();
        document.activeElement.dispatchEvent(new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData }));
        window.contextMenuCopy = { types: [...clipboardData.types], plain: clipboardData.getData('text/plain') };
      })()`);
    };
  });
  await desk.draft.click({ button: 'right', position: { x: 6, y: 8 } });
  await desk.page.getByRole('menuitem', { name: 'Copy', exact: true }).click();
  await expect.poll(() => desk.page.evaluate(() => (window as unknown as { contextMenuCopy?: unknown }).contextMenuCopy))
    .toEqual({ types: ['text/plain', richType], plain: 'Hello' });
});
