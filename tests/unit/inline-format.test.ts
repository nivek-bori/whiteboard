import { expect, test } from 'vitest';
import { parseBoard, serializeBoard, validateBoard, type Board } from '../../src/shared/board';
import { updateBox } from '../../src/shared/commands';
import { mergeDraft } from '../../src/shared/draft-merge';
import { textSegments, type FormatRun } from '../../src/shared/inline-format';
import { makeBoardMiniature } from '../../src/shared/board-library-preview';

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

test('mixed range highlights and formats compose without dropping characters', () => {
  const { title } = graph([{ start: 1, end: 3, italic: true }]).boxes;
  const runs = textSegments(title.text, title.formats, [
    { start: 0, end: 3, color: 'a' }, { start: 1, end: 4, color: 'b' },
  ]);
  expect(runs.map(r => r.text).join('')).toBe(title.text);
  expect(runs[1]).toMatchObject({ text: '😊', style: { italic: true }, colors: ['a', 'b'] });
});

test('miniature carries clipped runs across wrapped lines and CRLF', () => {
  const board = graph();
  board.boxes.title = { ...board.boxes.title, text: 'ab\r\ncd', width: 16, formats: [{start: 1, end: 5, bold: true}] };
  expect(makeBoardMiniature(board).boxes[0]).toMatchObject({
    lines: ['a','b','c','d'], lineFormats: [[],[{ start: 0, end: 1, bold: true }],[{ start: 0, end: 1, bold: true }],[]],
  });
});
