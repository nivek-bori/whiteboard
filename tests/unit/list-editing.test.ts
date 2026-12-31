import { expect, test } from 'vitest';
import { appendRun, type FormatRun } from '../../src/shared/inline-format';
import { editDeletion, editList, listItems, listLines, listMarkerSelection, normalizeListMarkers, normalizeListPrefixRange, readIndentSize, type IndentSize, type ListAction } from '../../src/shared/list-editing';

function edit(text: string, action: ListAction, start = text.length, end = start, formats?: FormatRun[], backward = false, indentSize?: IndentSize) {
  const result = editList({ text, formats, range: { start, end }, backward }, action, indentSize);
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

test.each(['• ', '  ☐ ', '    ☑ ', '      123. ', '        • '])('keeps the caret to the right of %j', prefix => {
  const previousLine = '• Previous';
  const text = `${previousLine}\r\n${prefix}Label`;
  const start = previousLine.length + 2;
  const content = start + prefix.length;
  const previousEnd = previousLine.length;
  expect(listMarkerSelection(text, content, content, 'left', false)).toEqual({ anchor: previousEnd, focus: previousEnd });
  expect(listMarkerSelection(text, content, content, 'left', true)).toEqual({ anchor: content, focus: previousEnd });
  expect(listMarkerSelection(text, previousEnd, previousEnd, 'right', false)).toEqual({ anchor: content, focus: content });
  expect(listMarkerSelection(text, content, previousEnd, 'right', true)).toEqual({ anchor: content, focus: content });
  for (let caret = start; caret < content; caret++) {
    expect(listMarkerSelection(text, caret, caret, 'left', false)).toEqual({ anchor: previousEnd, focus: previousEnd });
    expect(listMarkerSelection(text, caret, caret, 'right', false)).toEqual({ anchor: content, focus: content });
  }
  expect(listMarkerSelection(text, content, content + 1, 'left', false)).toBeUndefined();
  expect(listMarkerSelection(text, content, content, 'right', false)).toBeUndefined();
  const first = `${prefix}Label`;
  expect(listMarkerSelection(first, prefix.length, prefix.length, 'left', false)).toEqual({ anchor: prefix.length, focus: prefix.length });
  expect(listMarkerSelection(first, first.length, prefix.length, 'left', true)).toEqual({ anchor: first.length, focus: prefix.length });
});

test.each(['• ', '  ☐ ', '    ☑ ', '      123. ', '        • '])('clamps every position left of an empty %j item', prefix => {
  const previous = '• Previous\r\n';
  const text = previous + prefix;
  const start = previous.length;
  const content = text.length;
  for (let at = start; at < content; at++) {
    expect(normalizeListPrefixRange(text, { start: at, end: at })).toEqual({ start: content, end: content });
    expect(normalizeListPrefixRange(text, { start: at, end: content }) ?? { start: at, end: content }).toEqual({ start: content, end: content });
    expect(normalizeListPrefixRange(text, { start: 4, end: at })).toEqual({ start: 4, end: start - 2 });
  }
  expect(normalizeListPrefixRange(text, { start: content, end: content })).toBeUndefined();
  expect(normalizeListPrefixRange(text, { start: 4, end: content })).toBeUndefined();
});

test('keeps select all and multiline selection but clamps leftward extension on the first line', () => {
  const text = '  • One\n    123. Two';
  const second = text.indexOf('    123.');
  expect(normalizeListPrefixRange(text, { start: 0, end: text.length })).toBeUndefined();
  expect(normalizeListPrefixRange(text, { start: 0, end: text.length }, true)).toEqual({ start: 4, end: text.length });
  expect(normalizeListPrefixRange(text, { start: 0, end: 7 }, true)).toEqual({ start: 4, end: 7 });
  expect(normalizeListPrefixRange(text, { start: 5, end: second + 2 })).toEqual({ start: 5, end: second - 1 });
  expect(normalizeListPrefixRange(text, { start: second + 2, end: text.length }, true)).toEqual({ start: second + 9, end: text.length });
  expect(normalizeListPrefixRange('\n• a', { start: 0, end: 1 })).toEqual({ start: 0, end: 3 });
});

test('list lines report the prefix that wrapped rows hang under', () => {
  const text = 'Plain\n• a\n  10.  b\n    ☐ c\n      soft\n    plain indent\n```\n• code\n```';
  expect(listLines({ text }).map(line => line.text.slice(0, line.prefix))).toEqual(['', '• ', '  10.  ', '    ☐ ', '      ', '', '', '', '']);
  expect(listLines({ text: '• ab', formats: [{ start: 2, end: 4, bold: true }] })[0]).toEqual({ text: '• ab', formats: [{ start: 2, end: 4, bold: true }], prefix: 2 });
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

test.each([2, 4, 6, 8] as const)('%i spaces apply to Tab and Shift+Enter', size => {
  const base = '• Parent\n• Child';
  const inset = ' '.repeat(size);
  const nested = edit(base, 'indent', base.length, base.length, undefined, false, size);
  expect(nested.text).toBe(`• Parent\n${inset}• Child`);
  const at = nested.text.indexOf('Child') + 2;
  const broken = edit(nested.text, 'soft-enter', at, at, undefined, false, size);
  expect(broken.text).toBe(`• Parent\n${inset}• Ch\n${inset}${inset}ild`);
  expect(listLines(broken).map(line => line.prefix)).toEqual([2, size + 2, size * 2]);
  expect(edit(broken.text, 'outdent', at, at, undefined, false, size).text).toBe(`• Parent\n• Ch\n${inset}ild`);
});

test('an existing list outdents to its actual parent after the setting changes', () => {
  const text = '1. Parent\n    1. Child\n      ☐ Grandchild\n2. Next';
  const at = text.indexOf('Grandchild');
  expect(edit(text, 'backspace', at, at, undefined, false, 8).text)
    .toBe('1. Parent\n    1. Child\n    ☐ Grandchild\n2. Next');
  const continued = '• Parent\n        continued';
  const afterIndent = continued.indexOf('continued');
  expect(edit(continued, 'backspace', afterIndent, afterIndent, undefined, false, 2).text).toBe('• Parent\ncontinued');
});

test('indent joins an existing child level without skipping it after the setting changes', () => {
  const text = '• Root\n  • A\n        1. Existing\n  1. B\n  2. C';
  const at = text.indexOf('1. B');
  const nested = edit(text, 'indent', at, text.length, undefined, false, 8);
  expect(nested.text).toBe('• Root\n  • A\n        1. Existing\n        2. B\n        3. C');
  expect(edit(nested.text, 'outdent', nested.range.start, nested.range.end, undefined, false, 8).text).toBe(text);
});

test('removing a parent marker after increasing the setting keeps literal continuation markers literal', () => {
  const text = '• Parent\n     1. literal';
  expect(edit(text, 'backspace', 2, 2, undefined, false, 8).text).toBe('Parent\n 1. literal');
  const at = text.indexOf('1.');
  expect(edit(text, 'backspace', at, at, undefined, false, 8).text).toBe('• Parent\n 1. literal');
});

test('indent size settings only accept the four supported choices', () => {
  expect(['2', '4', '6', '8'].map(readIndentSize)).toEqual([2, 4, 6, 8]);
  expect([null, '', '3', '10', ' 8', '0x8'].map(readIndentSize)).toEqual([4, 4, 4, 4, 4, 4]);
});

function remove(text: string, start: number, end: number) {
  const result = editDeletion({ text, range: { start, end } });
  if (!result) return null;
  const [patch] = result.replacements;
  expect(text.slice(0, patch.start) + patch.text + text.slice(patch.end)).toBe(result.text);
  return result;
}

test('deleting an item renumbers the rest of its list and keeps the starting number', () => {
  const text = '1. a\n2. b\n3. c';
  expect(remove(text, 4, 9)).toMatchObject({ text: '1. a\n2. c', range: { start: 4, end: 4 } });
  expect(remove(text, 0, 5)).toMatchObject({ text: '1. b\n2. c' });
  expect(remove('5. a\n6. b\n7. c', 0, 5)).toMatchObject({ text: '5. b\n6. c' });
  expect(remove('1. a\n\n3. c', 4, 5)).toMatchObject({ text: '1. a\n2. c' });
  expect(remove('1. a\r\n2. b\r\n3. c', 4, 10)).toMatchObject({ text: '1. a\r\n2. c' });
  expect(remove('8. a\n9. b\n10. c\n11. d', 4, 9)).toMatchObject({ text: '8. a\n9. c\n10. d', range: { start: 4, end: 4 } });
  expect(remove('5. a\n6. b\n7. c', 3, 8)).toMatchObject({ text: '5. b\n6. c', range: { start: 3, end: 3 } });
});

test('deleting a nested item renumbers only its own level and list', () => {
  const nested = '1. a\n    1. x\n    2. y\n    3. z\n2. b\n\n4. other\n9. odd';
  const start = nested.indexOf('\n    2. y');
  expect(remove(nested, start, start + 9)!.text).toBe('1. a\n    1. x\n    2. z\n2. b\n\n4. other\n9. odd');
  const parent = '1. a\n2. b\n    5. c\n3. d';
  expect(remove(parent, 4, 9)!.text).toBe('1. a\n    5. c\n2. d');
  const before = '4. a\n9. b\nplain\nmore';
  expect(remove(before, before.indexOf('\nmore'), before.length)).toBeNull();
});

test('forward deletion across a line break drops the joined marker', () => {
  const text = '1. a\n    2. b\n2. c';
  expect(remove('1. a\n2. b\n3. c', 4, 5)).toMatchObject({ text: '1. ab\n2. c', range: { start: 4, end: 4 } });
  expect(remove(text, 4, 5)!.text).toBe('1. ab\n2. c');
  expect(remove('1. a\n\n1. b', 5, 6)!.text).toBe('1. a\n2. b');
  expect(remove('1. a\n\n1. b', 4, 5)!.text).toBe('1. a\n2. b');
  expect(remove('• a\n☐ b', 3, 4)).toBeNull();
});

test('deletion leaves edits within one line and non-numbered lists alone', () => {
  expect(remove('1. ab\n5. c', 3, 4)).toBeNull();
  expect(remove('• a\n• b\n• c', 3, 7)).toBeNull();
});
