import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Locator } from 'playwright';
import { disk, drag, expect, test, type Desktop } from './desktop';
import { editorText, readEditorSelection, setEditorRange } from './text-editor-helpers';

const words = 'alpha bravo charlie delta echo foxtrot golf hotel india juliet kilo lima';
const lines: [prefix: string, content: string][] = [
  ['', words],
  ['• ', words],
  ['  1. ', words],
  ['    10. ', words],
  ['      100. ', words],
  ['    ☐ ', words],
  ['  ☑ ', words],
  ['    ', words],
  ['• ', 'supercalifragilisticexpialidocious'.repeat(3)],
  ['', words],
];
const text = lines.map(([prefix, content]) => prefix + content).join('\n');

async function open(desk: Desktop, width: number) {
  const file = path.join(desk.dir, 'Wrap.whiteboard');
  await writeFile(file, JSON.stringify({ schemaVersion: 1, boxes: {
    label: { x: 40, y: 20, text, width, formats: [{ start: text.indexOf('100.'), end: text.indexOf('100.') + 14, bold: true }] },
  }, arrows: {} }));
  await desk.open(file);
  await expect(desk.page.locator('[data-box-id="label"]')).toBeVisible();
  return { file, label: desk.page.locator('[data-box-id="label"]') };
}

function measure(element: Locator, prefixes: string[]) {
  return element.evaluate((root, prefixes) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    const characters: { value: string; rect: DOMRect }[] = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.nodeName === 'DIV') characters.push({ value: '\n', rect: new DOMRect() });
      if (!(node instanceof Text)) continue;
      for (let index = 0; index < node.data.length; index++) {
        const range = document.createRange();
        range.setStart(node, index);
        range.setEnd(node, index + 1);
        characters.push({ value: node.data[index], rect: range.getBoundingClientRect() });
      }
    }
    const scale = root.getBoundingClientRect().width / (root as HTMLElement).offsetWidth;
    const edge = root.getBoundingClientRect().left;
    const split: (typeof characters)[] = [[]];
    for (const character of characters) {
      if (character.value === '\n') split.push([]);
      else if (character.value !== '\u200b') split.at(-1)!.push(character);
    }
    const logical = split.map((own, index) => {
      const prefix = prefixes[index] ?? '';
      const expected = own.slice(0, prefix.length).reduce((sum, character) => sum + character.rect.width, 0) / scale;
      const rows: { top: number; left: number; text: string }[] = [];
      for (const { value, rect } of own) {
        let row = rows.at(-1);
        if (!row || rect.top > row.top + rect.height / 2) rows.push(row = { top: rect.top, left: Infinity, text: '' });
        row.text += value;
        if (value !== ' ') row.left = Math.min(row.left, (rect.left - edge) / scale);
      }
      return { expected, rows: rows.map(({ left, text }) => ({ left, text })) };
    });
    return { lines: logical, height: (root as HTMLElement).offsetHeight, scroll: root.scrollHeight, top: root.scrollTop };
  }, prefixes);
}

function assertAligned(result: Awaited<ReturnType<typeof measure>>) {
  result.lines.forEach((line, index) => {
    expect(line.rows.length, 'line ' + index + ' wraps').toBeGreaterThan(1);
    expect(line.rows[0].left).toBeLessThan(lines[index][0].length ? line.expected : 1);
    for (const row of line.rows.slice(1)) {
      expect(Math.abs(row.left - line.expected), 'line ' + index + ' row ' + row.text).toBeLessThan(1.5);
    }
  });
  expect(result.scroll).toBeLessThanOrEqual(result.height + 1);
  expect(result.top).toBe(0);
}

test('wrapped list rows hang under the first word in the label and the editor', async ({ desk }, info) => {
  const prefixes = lines.map(([prefix]) => prefix);
  const { file, label } = await open(desk, 340);
  const shown = await measure(label, prefixes);
  assertAligned(shown);
  await label.screenshot({ path: info.outputPath('label.png') });
  await label.dblclick();
  await expect(desk.draft).toBeFocused();
  const edited = await measure(desk.draft, prefixes);
  assertAligned(edited);
  expect(edited.lines.map(line => line.rows.map(row => row.text))).toEqual(shown.lines.map(line => line.rows.map(row => row.text)));
  expect(edited.height).toBe(shown.height);
  expect(await editorText(desk.draft)).toBe(text);
  await desk.page.screenshot({ path: info.outputPath('editor.png') });

  const numbered = edited.lines[2];
  const rowStart = text.indexOf('  1. ') + numbered.rows[0].text.length;
  const content = text.indexOf('  1. ') + 5;
  await setEditorRange(desk.draft, content, content);
  await desk.draft.press('ArrowDown');
  await expect.poll(async () => (await readEditorSelection(desk.draft)).start).toBe(rowStart);
  await desk.draft.press('Meta+ArrowLeft');
  await expect.poll(async () => (await readEditorSelection(desk.draft)).start).toBe(rowStart);
  await desk.draft.press('ArrowUp');
  await expect.poll(async () => (await readEditorSelection(desk.draft)).start).toBe(content);

  await desk.draft.press('Meta+a');
  const copied = await desk.draft.evaluate(element => {
    const clipboardData = new DataTransfer();
    element.dispatchEvent(new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData }));
    return clipboardData.getData('text/plain');
  });
  expect(copied).toBe(text);

  await setEditorRange(desk.draft, text.length, text.length);
  await desk.draft.press('Enter');
  await desk.draft.pressSequentially('- ' + words);
  const typed = await measure(desk.draft, [...prefixes, '• ']);
  const last = typed.lines.at(-1)!;
  expect(last.rows.length).toBeGreaterThan(1);
  for (const row of last.rows.slice(1)) expect(Math.abs(row.left - last.expected)).toBeLessThan(1.5);
  expect(typed.height).toBeGreaterThan(edited.height);
  expect(typed.top).toBe(0);
  for (let presses = 0; presses < 200 && await editorText(desk.draft) !== text; presses++) await desk.draft.press('Meta+z');
  expect(await editorText(desk.draft)).toBe(text);
  assertAligned(await measure(desk.draft, prefixes));
  await desk.tool('Meta+Enter');
  await expect.poll(async () => (await disk(file)).boxes.label.text).toBe(text);

  const handle = desk.page.locator('[data-resize-handle="right"]');
  await label.click({ position: { x: 5, y: 5 } });
  const box = (await handle.boundingBox())!;
  const from = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await drag(desk.page, from, { x: from.x - 60, y: from.y });
  await expect.poll(async () => (await disk(file)).boxes.label.width).toBeLessThan(300);
  assertAligned(await measure(label, prefixes));
});

test('a box narrower than the prefix keeps the plain wrap', async ({ desk }) => {
  const { label } = await open(desk, 70);
  const shown = await measure(label, lines.map(([prefix]) => prefix));
  for (const row of shown.lines[4].rows.slice(1)) expect(row.left).toBeLessThan(2);
  expect(shown.scroll).toBeLessThanOrEqual(shown.height + 1);
});
