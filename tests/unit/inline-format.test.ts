import { describe, expect, test } from 'vitest';
import { parseBoard, serializeBoard, validateBoard, type Board } from '../../src/shared/board';
import { toggleBoxesMark, updateBox } from '../../src/shared/commands';
import { mergeDraft } from '../../src/shared/draft-merge';
import { extendSelectionByParagraph, textSegments, type FormatRun } from '../../src/shared/inline-format';

const graph = (formats?: FormatRun[]): Board => ({
  schemaVersion: 1, boxes: { title: { text: 'A😊 map', x: 0, y: 0, formats } }, arrows: {},
});

test('canonical ranges preserve combined styles and UTF-16 emoji offsets', () => {
  const source = graph([{ start: 1, end: 3, bold: true, italic: true }, { start: 3, end: 5, bold: true, italic: true }]);
  const restored = parseBoard(serializeBoard(source));
  expect(restored.boxes.title.formats).toEqual([{ start: 1, end: 5, bold: true, italic: true }]);
  expect(serializeBoard(graph())).not.toContain('formats');
});

test.each([
  [{ start: 1, end: 2, bold: true }], [{ start: 2, end: 4, bold: true }],
  [{ start: 0, end: 8, italic: true }], [{ start: 3, end: 3, bold: true }],
  [{ start: 1, end: 5, underline: true }, { start: 4, end: 5, italic: true }],
  [{ start: 0, end: 1 }],
] as FormatRun[][])('rejects invalid range %o', (...runs) => {
  expect(() => validateBoard(graph(runs))).toThrow();
});

test('text-only edits move untouched marks and merge well with geometric drafts', () => {
  const source = graph([{ start: 4, end: 7, underline: true }]);
  const edit = updateBox(source, 'title', { text: 'A😊 new map' });
  expect(edit.boxes.title.formats).toEqual([{ start: 8, end: 11, underline: true }]);
  expect(mergeDraft(source, edit, updateBox(source, 'title', { x: 90 }))).toMatchObject({
    ok: true, board: { boxes: { title: { x: 90, text: 'A😊 new map', formats: edit.boxes.title.formats } } },
  });
  expect(mergeDraft(source, edit, updateBox(source, 'title', { formats: undefined })).ok).toBe(false);
});

test('inline formatting preserves all characters at Unicode boundaries', () => {
  const { title } = graph([{ start: 1, end: 3, italic: true }]).boxes;
  const runs = textSegments(title.text, title.formats);
  expect(runs.map(r => r.text).join('')).toBe(title.text);
  expect(runs[1]).toMatchObject({ text: '😊', style: { italic: true } });
});

const withBoxes = (...entries: [string, string, FormatRun[]?][]): Board => ({
  schemaVersion: 1, arrows: {},
  boxes: Object.fromEntries(entries.map(([id, text, formats], index) => [id, { x: index * 100, y: 0, text, formats }])),
});

describe('toggleBoxesMark', () => {
  test('marks the entire text of every selected box when coverage is mixed', () => {
    const board = withBoxes(['a', 'plain'], ['b', 'half bold', [{ start: 0, end: 4, bold: true }]], ['c', 'all bold', [{ start: 0, end: 8, bold: true }]]);
    const next = toggleBoxesMark(board, ['a', 'b', 'c'], 'bold');
    expect(next.boxes.a.formats).toEqual([{ start: 0, end: 5, bold: true }]);
    expect(next.boxes.b.formats).toEqual([{ start: 0, end: 9, bold: true }]);
    expect(next.boxes.c).toBe(board.boxes.c);
  });

  test('removes the mark from every box only when all of them are fully covered', () => {
    const board = withBoxes(['a', 'one', [{ start: 0, end: 3, italic: true }]], ['b', 'two', [{ start: 0, end: 3, italic: true, underline: true }]]);
    const next = toggleBoxesMark(board, ['a', 'b'], 'italic');
    expect(Object.hasOwn(next.boxes.a, 'formats')).toBe(false);
    expect(next.boxes.b.formats).toEqual([{ start: 0, end: 3, underline: true }]);
  });

  test('replaces partial runs of the mark with one full run and keeps the other marks', () => {
    const board = withBoxes(['a', 'abcdef', [{ start: 1, end: 2, bold: true }, { start: 3, end: 5, bold: true, italic: true }]]);
    expect(toggleBoxesMark(board, ['a'], 'bold').boxes.a.formats).toEqual([
      { start: 0, end: 3, bold: true }, { start: 3, end: 5, bold: true, italic: true }, { start: 5, end: 6, bold: true },
    ]);
    expect(toggleBoxesMark(board, ['a'], 'italic').boxes.a.formats).toEqual([
      { start: 0, end: 1, italic: true }, { start: 1, end: 2, bold: true, italic: true }, { start: 2, end: 3, italic: true },
      { start: 3, end: 5, bold: true, italic: true }, { start: 5, end: 6, italic: true },
    ]);
  });

  test('removal keeps other marks intact', () => {
    const board = withBoxes(['a', 'abcdef', [{ start: 0, end: 3, bold: true, underline: true }, { start: 3, end: 6, bold: true }]]);
    expect(toggleBoxesMark(board, ['a'], 'bold').boxes.a.formats).toEqual([{ start: 0, end: 3, underline: true }]);
  });

  test('ignores arrows and unknown ids, and returns the same board when nothing is selected or changes', () => {
    const board = { ...withBoxes(['a', 'one'], ['b', 'text']), arrows: { link: { from: 'a', to: 'b' } } };
    expect(toggleBoxesMark(board, ['link', 'missing'], 'bold')).toBe(board);
    expect(toggleBoxesMark(board, [], 'bold')).toBe(board);
    const next = toggleBoxesMark(board, ['link', 'b'], 'bold');
    expect(next.boxes.a).toBe(board.boxes.a);
    expect(next.arrows).toBe(board.arrows);
    expect(next.boxes.b.formats).toEqual([{ start: 0, end: 4, bold: true }]);
    expect(toggleBoxesMark(next, ['b', 'b'], 'bold').boxes.b.formats).toBeUndefined();
    expect(() => validateBoard(next)).not.toThrow();
  });

  test('is pure and counts emoji by UTF-16 units', () => {
    const board = withBoxes(['a', 'A😊 map']);
    const marked = toggleBoxesMark(board, ['a'], 'underline');
    expect(marked.boxes.a.formats).toEqual([{ start: 0, end: 7, underline: true }]);
    expect(board.boxes.a.formats).toBeUndefined();
    expect(toggleBoxesMark(marked, ['a'], 'underline').boxes.a.formats).toBeUndefined();
  });
});

describe('extendSelectionByParagraph', () => {
  const text = 'first line\nsecond one\n\nlast';
  const secondStart = text.indexOf('second');
  const secondEnd = text.indexOf('\n', secondStart);
  const lastStart = text.indexOf('last');
  const middle = secondStart + 4;

  test('up moves only the start to the paragraph start, then to the previous paragraph start', () => {
    expect(extendSelectionByParagraph(text, { start: middle, end: middle }, 'up')).toEqual({ start: secondStart, end: middle });
    expect(extendSelectionByParagraph(text, { start: secondStart, end: middle }, 'up')).toEqual({ start: 0, end: middle });
    expect(extendSelectionByParagraph(text, { start: 0, end: middle }, 'up')).toEqual({ start: 0, end: middle });
  });

  test('down moves only the end to the paragraph end, then to the next paragraph end', () => {
    expect(extendSelectionByParagraph(text, { start: middle, end: middle }, 'down')).toEqual({ start: middle, end: secondEnd });
    expect(extendSelectionByParagraph(text, { start: middle, end: secondEnd }, 'down')).toEqual({ start: middle, end: secondEnd + 1 });
    expect(extendSelectionByParagraph(text, { start: middle, end: secondEnd + 1 }, 'down')).toEqual({ start: middle, end: text.length });
    expect(extendSelectionByParagraph(text, { start: middle, end: text.length }, 'down')).toEqual({ start: middle, end: text.length });
  });

  test('up then down selects the whole paragraph and empty paragraphs count', () => {
    const grown = extendSelectionByParagraph(text, extendSelectionByParagraph(text, { start: middle, end: middle }, 'up'), 'down');
    expect(text.slice(grown.start, grown.end)).toBe('second one');
    expect(extendSelectionByParagraph(text, { start: lastStart, end: lastStart }, 'up')).toEqual({ start: lastStart - 1, end: lastStart });
  });

  test('wrapped text is one paragraph because only hard line breaks separate them', () => {
    const long = 'word '.repeat(40) + '\nnext';
    expect(extendSelectionByParagraph(long, { start: 60, end: 60 }, 'up').start).toBe(0);
    expect(extendSelectionByParagraph(long, { start: 60, end: 60 }, 'down').end).toBe(long.indexOf('\n'));
    expect(extendSelectionByParagraph('', { start: 0, end: 0 }, 'up')).toEqual({ start: 0, end: 0 });
    expect(extendSelectionByParagraph('', { start: 0, end: 0 }, 'down')).toEqual({ start: 0, end: 0 });
  });
});
