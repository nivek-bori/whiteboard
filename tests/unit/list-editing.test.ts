import { expect, test } from 'vitest';
import { appendRun, type FormatRun } from '../../src/shared/inline-format';
import { editList, listItems, listMarkerSelection, normalizeListMarkers, normalizeListPrefixRange, type ListAction } from '../../src/shared/list-editing';

function edit(text: string, action: ListAction, start = text.length, end = start, formats?: FormatRun[], backward = false) {
  const result = editList({ text, formats, range: { start, end }, backward }, action);
  expect(result).not.toBeNull();
  const [patch] = result!.replacements;
  expect(text.slice(0, patch.start) + patch.text + text.slice(patch.end)).toBe(result!.text);
  expect(result!.range.start).toBeLessThanOrEqual(result!.range.end);
  expect(result!.range.end).toBeLessThanOrEqual(result!.text.length);

  const reconstructed: FormatRun[] = [];
  const delta = patch.text.length - (patch.end - patch.start);
  for (const run of formats ?? []) appendRun(reconstructed, run.start, Math.min(run.end, patch.start), run);
  for (const run of patch.formats ?? []) appendRun(reconstructed, run.start + patch.start, run.end + patch.start, run);
  for (const run of formats ?? []) appendRun(reconstructed, Math.max(run.start, patch.end) + delta, run.end + delta, run);
  expect(result!.formats ?? []).toEqual(reconstructed);
  return result!;
}

test.each([
  ['-', '• '], ['*', '• '], ['+', '• '], ['1.', '1. '], ['[]', '☐ '],
  ['[ ]', '☐ '], ['[x]', '☑ '], ['  • [ ]', '  ☐ '],
])('typing a space after %j creates %j', (prefix, expected) => {
  expect(edit(prefix, 'space')).toMatchObject({ text: expected, range: { start: expected.length, end: expected.length } });
});

test('converts a typed prefix while preserving a formatted suffix and source markers elsewhere', () => {
  const text = '-word\n- outside';
  expect(edit(text, 'space', 1, 1, [{ start: 1, end: 5, bold: true }])).toMatchObject({
    text: '• word\n- outside', formats: [{ start: 2, end: 6, bold: true }], range: { start: 2, end: 2 },
    replacements: [{ start: 0, end: 1, text: '• ' }],
  });
});

test('returns markers with exact UTF-16 offsets and skips fenced code', () => {
  const text = '• 🧩\r\n  ☑ task\n  ```\n  ☐ literal\n  ```\n9. Number';
  expect(listItems(text)).toEqual([
    { kind: 'bullet', depth: 0, start: 0, end: 4, markerStart: 0, contentStart: 2 },
    { kind: 'todo', depth: 1, checked: true, start: 6, end: 14, markerStart: 8, contentStart: 10 },
    { kind: 'number', depth: 0, number: '9', start: text.indexOf('9.'), end: text.length, markerStart: text.indexOf('9.'), contentStart: text.indexOf('Number') },
  ]);
});

test('Enter adds a sibling after its children and renumbers only that numbered sequence', () => {
  const text = '9. One\n  5. Nested\n10. Two\n11. Three\n• boundary\n8. Other\n99. Keep';
  const result = edit(text, 'enter', text.indexOf('\n'));
  expect(result.text).toBe('9. One\n  5. Nested\n10. \n11. Two\n12. Three\n• boundary\n8. Other\n99. Keep');
  expect(result.range).toEqual({ start: result.text.indexOf('\n11.'), end: result.text.indexOf('\n11.') });
  expect(result.replacements[0].start).toBe(text.indexOf('\n10.'));
  expect(result.replacements[0].end).toBe(text.indexOf('11.') + 2);
});

test('Enter splits a styled label at UTF-16 coordinates and continues a checked to-do as unchecked', () => {
  const text = '☑ A😊B';
  const result = edit(text, 'enter', 3, 3, [{ start: 2, end: text.length, italic: true }]);
  expect(result).toMatchObject({
    text: '☑ A\n☐ 😊B', range: { start: 6, end: 6 },
    formats: [{ start: 2, end: 3, italic: true }, { start: 6, end: 9, italic: true }],
  });
});

test('Enter replaces a selected part of a label and leaves marks on the surviving suffix', () => {
  const text = '• Before😀After';
  const result = edit(text, 'enter', 4, 10, [{ start: 10, end: text.length, bold: true }], true);
  expect(result).toMatchObject({
    text: '• Be\n• After', range: { start: 7, end: 7 }, backward: false,
    formats: [{ start: 7, end: 12, bold: true }],
  });
});

test('a nested empty item outdents one level, then exits at the top level', () => {
  const text = '• Root\n  1. Child\n  2. ';
  const outdented = edit(text, 'enter');
  expect(outdented).toMatchObject({ text: '• Root\n  1. Child\n1. ' });
  const exited = edit(outdented.text, 'enter', outdented.range.start);
  expect(exited).toMatchObject({ text: '• Root\n  1. Child\n', range: { start: exited.text.length, end: exited.text.length } });
});

test('Tab moves selected roots with their descendants, including continuations, and preserves backward selection', () => {
  const text = '• Parent\n1. Bold\n  4. Child\n    continuation\n2. Last\n3. Outside';
  const from = text.indexOf('1. Bold');
  const to = text.indexOf('3. Outside');
  const formats = [{ start: from + 3, end: from + 7, bold: true }] as FormatRun[];
  const result = edit(text, 'indent', from, to, formats, true);
  expect(result).toMatchObject({
    text: '• Parent\n    1. Bold\n      4. Child\n        continuation\n    2. Last\n1. Outside',
    backward: true,
    formats: [{ start: from + 7, end: from + 11, bold: true }],
  });
  expect(result.text.slice(result.range.start, result.range.end)).toBe('    1. Bold\n      4. Child\n        continuation\n    2. Last\n');
  expect(edit(result.text, 'outdent', result.range.start, result.range.end, result.formats, true)).toMatchObject({ text, formats, backward: true });
});

test('Tab skips a detached first item and consumes neither ordinary Tab nor mixed text selections', () => {
  for (const [text, range] of [
    ['A paragraph', { start: 4, end: 4 }],
    ['• First\n• Second', { start: 2, end: 2 }],
    ['• First\n• Second\nplain', { start: 10, end: 21 }],
  ] as const) {
    expect(editList({ text, range }, 'indent')).toBeNull();
  }
});

test('Backspace outdents only at the start of an item and keeps descendants relative', () => {
  const text = '1. Root\n  1. Child\n    ☐ Grandchild\n2. Tail';
  const start = text.indexOf('Child');
  const outdented = edit(text, 'backspace', start);
  expect(outdented).toMatchObject({ text: '1. Root\n2. Child\n  ☐ Grandchild\n3. Tail' });
  expect(outdented.range.start).toBe(outdented.text.indexOf('Child'));
  expect(editList({ text, range: { start: start + 1, end: start + 1 } }, 'backspace')).toBeNull();
  const unlisted = edit(outdented.text, 'backspace', outdented.range.start);
  expect(unlisted).toMatchObject({ text: '1. Root\nChild\n☐ Grandchild\n3. Tail', range: { start: 8, end: 8 } });
});

test('Shift+Enter adds a continuation without a sibling and Enter can continue from it', () => {
  const text = '• Parent\n  ☑ Child\n• Last';
  const result = edit(text, 'soft-enter', text.indexOf('Child') + 2);
  expect(result).toMatchObject({ text: '• Parent\n  ☑ Ch\n      ild\n• Last' });
  expect(result.range.start).toBe(result.text.indexOf('ild'));
  const entered = edit(result.text, 'enter', result.range.start + 3);
  expect(entered.text).toBe('• Parent\n  ☑ Ch\n      ild\n  ☐ \n• Last');
  expect(listItems(entered.text).map(item => item.kind)).toEqual(['bullet', 'todo', 'todo', 'bullet']);
  expect(listItems(edit('• Label 1. literal', 'soft-enter', 8).text)).toHaveLength(1);
  const literal = edit('• Parent ```js\n☐ Task', 'soft-enter', 9);
  expect(literal.text).toBe('• Parent \n     ```js\n☐ Task');
  expect(listItems(literal.text)).toHaveLength(2);
});

test('toggling a single checkbox preserves a backward selection and both glyph and label marks', () => {
  const text = '☐ First\n  ☐ Second';
  const formats = [{ start: 10, end: 11, bold: true }, { start: 12, end: 18, underline: true }] as FormatRun[];
  const result = edit(text, { type: 'toggle', offset: 10 }, 0, 5, formats, true);
  expect(result).toMatchObject({ text: '☐ First\n  ☑ Second', range: { start: 0, end: 5 }, backward: true, formats });
  expect(result.replacements).toEqual([{ start: 10, end: 11, text: '☑', formats: [{ start: 0, end: 1, bold: true }] }]);
  expect(edit(result.text, { type: 'toggle', offset: 10 }).text).toBe(text);
  expect(editList({ text, range: { start: 0, end: 0 } }, { type: 'toggle', offset: 11 })).toBeNull();
});

test('preserves CRLF outside the native replacement and rejects offsets inside CRLF or an emoji', () => {
  const text = '• 🧪\r\n  ☐ Test\r\n• Last';
  expect(edit(text, 'enter', 4).text).toBe('• 🧪\r\n  ☐ Test\n• \r\n• Last');
  for (const offset of [3, 5]) {
    expect(editList({ text, range: { start: offset, end: offset } }, 'enter')).toBeNull();
  }
});

test('composition, non-prefix spaces and fenced literals fall through without mutations', () => {
  for (const text of ['name -', '\\-', '---', '    ```\n-', '~~launch~~']) {
    expect(editList({ text, range: { start: text.length, end: text.length } }, 'space')).toBeNull();
  }
  expect(editList({ text: '• 文', range: { start: 3, end: 3 }, composing: true }, 'enter')).toBeNull();
  expect(editList({ text: '[]', range: { start: 2, end: 2 }, composing: true }, 'space')).toBeNull();
});

test('normalizes raw Markdown list markers and preserves nested offsets, marks, fences and plain lines', () => {
  const text = '- Root\r\n  - [x] Checked\n  * [ ] Unchecked\n[] Task\n4. Number\n```md\n- code\n```\n\\- literal\nAnother - word';
  const start = text.indexOf('Checked');
  const result = normalizeListMarkers({ text, formats: [{ start, end: start + 7, italic: true }] });
  expect(result.text).toBe('• Root\r\n  ☑ Checked\n  ☐ Unchecked\n☐ Task\n4. Number\n```md\n- code\n```\n\\- literal\nAnother - word');
  expect(result.formats).toEqual([{ start: result.text.indexOf('Checked'), end: result.text.indexOf('Checked') + 7, italic: true }]);
  expect(normalizeListMarkers(result)).toEqual(result);
});

test.each(['• ', '  ☐ ', '    ☑ ', '      123. ', '        • '])('treats %j as one list prefix', prefix => {
  const previousLine = '• Previous\r\n';
  const text = `${previousLine}${prefix}Label`;
  const start = previousLine.length;
  const end = start + prefix.length;
  expect(listMarkerSelection(text, start, start, 'right', false)).toEqual({ anchor: end, focus: end });
  expect(listMarkerSelection(text, end, end, 'left', false)).toEqual({ anchor: start, focus: start });
  expect(listMarkerSelection(text, start, start, 'right', true)).toEqual({ anchor: start, focus: end });
  expect(listMarkerSelection(text, end, end, 'left', true)).toEqual({ anchor: end, focus: start });
  expect(listMarkerSelection(text, end, start, 'right', true)).toEqual({ anchor: end, focus: end });
  expect(listMarkerSelection(text, start, end, 'left', true)).toEqual({ anchor: start, focus: start });
  expect(listMarkerSelection(text, start - 1, start, 'right', true)).toEqual({ anchor: start - 1, focus: end });
  for (let caret = start + 1; caret < end; caret++) {
    expect(listMarkerSelection(text, caret, caret, 'left', false)).toEqual({ anchor: start, focus: start });
    expect(listMarkerSelection(text, caret, caret, 'right', false)).toEqual({ anchor: end, focus: end });
    expect(listMarkerSelection(text, caret, caret, 'left', true)).toEqual({ anchor: end, focus: start });
    expect(listMarkerSelection(text, caret, caret, 'right', true)).toEqual({ anchor: start, focus: end });
  }
  expect(listMarkerSelection(text, start, end, 'left', false)).toBeUndefined();
  expect(listMarkerSelection(text, end, end, 'right', false)).toBeUndefined();
});

test.each(['• ', '  ☐ ', '    ☑ ', '      123. ', '        • '])('snaps every interior position in an empty %j item', prefix => {
  const previous = '• Previous\r\n';
  const text = previous + prefix;
  const start = previous.length;
  const end = text.length;
  for (let at = start + 1; at < end; at++) {
    const nearest = at - start < end - at ? start : end;
    expect(normalizeListPrefixRange(text, { start: at, end: at })).toEqual({ start: nearest, end: nearest });
    expect(normalizeListPrefixRange(text, { start: at, end })).toEqual({ start, end });
    expect(normalizeListPrefixRange(text, { start, end: at })).toEqual({ start, end });
  }
  expect(normalizeListPrefixRange(text, { start, end: start })).toBeUndefined();
  expect(normalizeListPrefixRange(text, { start: end, end })).toBeUndefined();
  expect(normalizeListPrefixRange(text, { start, end })).toBeUndefined();
});

test('expands selection endpoints across distinct list prefixes', () => {
  const first = '  • One\r\n';
  const prefix = '    123. ';
  const text = first + prefix + 'Two';
  expect(normalizeListPrefixRange(text, { start: 2, end: first.length + 4 })).toEqual({
    start: 0, end: first.length + prefix.length,
  });
});

test('marker motion leaves ordinary spaces and fenced code to the native editor', () => {
  expect(listMarkerSelection('Words here', 5, 5, 'right', false)).toBeUndefined();
  expect(listMarkerSelection('    Ordinary indentation', 2, 2, 'left', false)).toBeUndefined();
  expect(listMarkerSelection('```\n    ☑ Literal\n```', 6, 6, 'right', true)).toBeUndefined();
  expect(normalizeListPrefixRange('    Ordinary indentation', { start: 2, end: 2 })).toBeUndefined();
  expect(normalizeListPrefixRange('```\n    ☑ Literal\n```', { start: 6, end: 9 })).toBeUndefined();
});

test('outdent preserves the relative depth of a legacy subtree and continuation', () => {
  const text = '• Parent\n  ☑ Child\n    legacy continuation\n    • Grandchild';
  expect(edit(text, 'outdent', text.indexOf('Child')).text)
    .toBe('• Parent\n☑ Child\n  legacy continuation\n  • Grandchild');
  expect(edit('• Parent\n    • Child', 'outdent').text).toBe('• Parent\n• Child');
});
