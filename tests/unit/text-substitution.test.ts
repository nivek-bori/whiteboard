import { expect, test } from 'vitest';
import { substituteEmDashes } from '../../src/shared/text-substitution';

test.each([
  ['', ''],
  ['- — – -', '- — – -'],
  ['--', '—'],
  ['---', '—-'],
  ['-----', '——-'],
  ['a--b----c---', 'a—b——c—-'],
  ['-\r\n-\n--\r--', '-\r\n-\n—\r—'],
])('substitutes nonoverlapping pairs in %j', (text, expected) => {
  expect(substituteEmDashes({ text }).text).toBe(expected);
});

test('reports source intervals that can be applied in descending order', () => {
  const text = '😊--\r\n---\n--!';
  const result = substituteEmDashes({ text });
  expect(result.replacements).toEqual([
    { start: 2, end: 4, text: '—' },
    { start: 6, end: 8, text: '—' },
    { start: 10, end: 12, text: '—' },
  ]);
  const nativeOrder = [...result.replacements].reverse().reduce(
    (current, replacement) => current.slice(0, replacement.start) + replacement.text + current.slice(replacement.end),
    text,
  );
  expect(nativeOrder).toBe('😊—\r\n—-\n—!');
  expect(nativeOrder).toBe(result.text);
});

test('maps every UTF-16 boundary and collapses the second hyphen selection', () => {
  const text = '😊--\r\n----';
  const { mapOffset, mapRange } = substituteEmDashes({ text });
  expect(Array.from({ length: text.length + 1 }, (_, offset) => mapOffset(offset)))
    .toEqual([0, 1, 2, 3, 3, 4, 5, 6, 6, 7, 7]);
  expect(mapRange({ start: 2, end: 8 })).toEqual({ start: 2, end: 6 });
  expect(mapRange({ start: 3, end: 4 })).toEqual({ start: 3, end: 3 });
});

test('preserves emoji, line break, combined marks, and the first hyphen’s marks', () => {
  const formats = [
    { start: 0, end: 2, italic: true },
    { start: 2, end: 3, bold: true, underline: true },
    { start: 3, end: 4, italic: true },
    { start: 4, end: 6, bold: true, underline: true },
    { start: 7, end: 8, underline: true },
    { start: 8, end: 9, italic: true, underline: true },
  ] as const;
  const result = substituteEmDashes({ text: '😊--\r\n---', formats });
  expect(result.text).toBe('😊—\r\n—-');
  expect(result.formats).toEqual([
    { start: 0, end: 2, italic: true },
    { start: 2, end: 5, bold: true, underline: true },
    { start: 6, end: 7, italic: true, underline: true },
  ]);
  expect(formats[1]).toEqual({ start: 2, end: 3, bold: true, underline: true });
});

test('an insertion can complete a pair across either edge of its range', () => {
  const text = '-- a--b --';
  expect(substituteEmDashes({ text }, { start: 4, end: 5 }).text).toBe('-- a—b --');
  expect(substituteEmDashes({ text }, { start: 5, end: 6 }).text).toBe('-- a—b --');
});

test('an insertion inside a hyphen run keeps earlier complete pairs and uses the run parity', () => {
  const text = '-----';
  expect(substituteEmDashes({ text }, { start: 2, end: 3 }).text).toBe('--—-');
  expect(substituteEmDashes({ text }, { start: 4, end: 5 }).text).toBe(text);
});

test('an empty or unrelated input range preserves the source and maps offsets identically', () => {
  const source = { text: '--😊', formats: [{ start: 0, end: 4, bold: true }] } as const;
  for (const range of [{ start: 1, end: 1 }, { start: 2, end: 4 }]) {
    const result = substituteEmDashes(source, range);
    expect(result).toMatchObject({ ...source, replacements: [] });
    expect(result.mapRange({ start: 1, end: 4 })).toEqual({ start: 1, end: 4 });
  }
});
