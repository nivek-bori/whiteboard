import { describe, expect, it } from 'vitest';
import { validateBoard } from '../../src/shared/board';
import type { FormatRun } from '../../src/shared/inline-format';
import { mergeText, textChanges } from '../../src/shared/text-merge';

const plain = (text: string, formats?: FormatRun[]) => ({ text, formats });
const merged = (base: string, ours: string, theirs: string) => mergeText(plain(base), plain(ours), plain(theirs)).text;

function random(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

const alphabet = ['alpha', 'beta', ' ', ' ', '\n', 'gamma', '😀', 'é', '.', '☐ ', 'the', '1. ', 'x'];

function mutate(text: string, next: () => number): string {
  let value = text;
  const edits = 1 + Math.floor(next() * 3);
  for (let edit = 0; edit < edits; edit++) {
    const units = [...value];
    const at = Math.floor(next() * (units.length + 1));
    const remove = next() < 0.5 ? Math.floor(next() * 4) : 0;
    const insert = next() < 0.7 ? alphabet[Math.floor(next() * alphabet.length)] + (next() < 0.5 ? alphabet[Math.floor(next() * alphabet.length)] : '') : '';
    units.splice(at, remove, insert);
    value = units.join('');
  }
  return value;
}

function randomFormats(text: string, next: () => number): FormatRun[] | undefined {
  const units = [...text];
  const runs: FormatRun[] = [];
  let offset = 0;
  for (let index = 0; index < units.length;) {
    const length = 1 + Math.floor(next() * 4);
    const size = units.slice(index, index + length).join('').length;
    if (next() < 0.4) runs.push({ start: offset, end: offset + size, ...(next() < 0.5 ? { bold: true as const } : { italic: true as const }) });
    offset += size;
    index += length;
  }
  return runs.length ? runs : undefined;
}

describe('three-way text merge', () => {
  it('applies edits made to different words by both sides', () => {
    expect(merged('the quick brown fox', 'the slow brown fox', 'the quick brown cat')).toBe('the slow brown cat');
  });

  it('keeps text both sides append, local text first', () => {
    expect(merged('Status: open', 'Status: open\nMe: looks right', 'Status: open\nAgent: verified'))
      .toBe('Status: open\nMe: looks right\nAgent: verified');
  });

  it('keeps both rewrites of the same sentence next to each other', () => {
    expect(merged('Ship it today.', 'Ship it on Friday.', 'Hold the release.')).toBe('Ship it on Friday.\nHold the release.');
    expect(merged('a\nShip it today.\nz', 'a\nShip it on Friday.\nz', 'a\nHold the release.\nz')).toBe('a\nShip it on Friday.\nHold the release.\nz');
    expect(merged('the quick brown fox', 'the quick brown cat', 'the quick brown dog')).toBe('the quick brown cat\nthe quick brown dog');
  });

  it('removes what either side deleted', () => {
    expect(merged('one two three four', 'one three four', 'one two three')).toBe('one three');
  });

  it('counts the same insertion once and extends a partial copy', () => {
    expect(merged('note', 'note added', 'note added')).toBe('note added');
    expect(merged('note', 'note hello world', 'note hello')).toBe('note hello world');
    expect(merged('note', 'note hello', 'note hello world')).toBe('note hello world');
  });

  it('keeps competing insertions and replacements inside one word separate', () => {
    expect(merged('hel', 'hello', 'help')).toBe('hello\nhelp');
    expect(merged('cat', 'coat', 'cut')).toBe('coat\ncut');
    expect(merged('cat', 'bat', 'car')).toBe('bat\ncar');
  });

  it('keeps typing while the other side rewrites an earlier paragraph', () => {
    const base = 'Decision needed\n\nOld summary of the change.\n\nComments:\n';
    const ours = base + 'I prefer option two';
    const theirs = 'Decision needed\n\nNew summary with three observable changes.\n\nComments:\n';
    expect(merged(base, ours, theirs)).toBe(theirs + 'I prefer option two');
  });

  it('maps a caret in the local text onto the merged text', () => {
    const result = mergeText(plain('alpha beta'), plain('alpha beta gamma'), plain('intro alpha beta'));
    expect(result.text).toBe('intro alpha beta gamma');
    expect(result.mapOurs(0)).toBe(0);
    expect(result.mapOurs(16)).toBe(22);
    expect(result.mapOurs(5)).toBe(11);
    const deleted = mergeText(plain('alpha beta gamma'), plain('alpha beta gamma'), plain('alpha gamma'));
    expect(deleted.mapOurs(8)).toBe(6);
  });

  it('keeps remote text inserted at the caret after the caret', () => {
    const result = mergeText(plain('ab'), plain('ab'), plain('aXb'));
    expect(result.mapOurs(1)).toBe(1);
    expect(result.mapOurs(2)).toBe(3);
  });

  it('carries formatting from both sides', () => {
    const base = plain('alpha beta gamma');
    const ours = plain('alpha beta gamma', [{ start: 0, end: 5, bold: true }]);
    const theirs = plain('alpha beta gamma delta', [{ start: 17, end: 22, italic: true }]);
    const result = mergeText(base, ours, theirs);
    expect(result.text).toBe('alpha beta gamma delta');
    expect(result.formats).toEqual([{ start: 0, end: 5, bold: true }, { start: 17, end: 22, italic: true }]);
  });

  it('lets one side remove formatting the other left alone', () => {
    const base = plain('alpha beta', [{ start: 0, end: 10, bold: true }]);
    const result = mergeText(base, plain('alpha beta', [{ start: 6, end: 10, bold: true }]), plain('alpha beta!', [{ start: 0, end: 10, bold: true }]));
    expect(result.text).toBe('alpha beta!');
    expect(result.formats).toEqual([{ start: 6, end: 10, bold: true }]);
  });

  it('never splits a surrogate pair', () => {
    expect(merged('a', 'a😀', 'a😁')).toBe('a😀😁');
    expect(textChanges('😀', '😁')).toEqual([{ start: 0, end: 2, insert: '😁' }]);
  });

  it('describes a change as replacements that rebuild the new text', () => {
    const before = 'one two three';
    const after = 'one 2 three four';
    let rebuilt = before;
    for (const change of [...textChanges(before, after)].reverse()) {
      rebuilt = rebuilt.slice(0, change.start) + change.insert + rebuilt.slice(change.end);
    }
    expect(rebuilt).toBe(after);
  });

  it('falls back to line and whole-text changes for very large rewrites', () => {
    const words = (seed: number) => Array.from({ length: 3000 }, (_, index) => `w${(index * seed) % 997}`).join(' ');
    const base = Array.from({ length: 6 }, (_, line) => words(line + 2)).join('\n');
    const ours = base + '\nlocal line';
    const theirs = words(11) + '\n' + base;
    const result = merged(base, ours, theirs);
    expect(result.startsWith(words(11) + '\n')).toBe(true);
    expect(result.endsWith('\nlocal line')).toBe(true);
    expect(merged(words(3), words(5), words(3))).toBe(words(5));
  });

  it('returns the other side exactly when one side is unchanged, for random edits', () => {
    const next = random(7);
    for (let round = 0; round < 400; round++) {
      const base = mutate('alpha beta\ngamma the x', next);
      const baseValue = plain(base, randomFormats(base, next));
      const changed = mutate(base, next);
      const changedValue = plain(changed, randomFormats(changed, next));
      for (const result of [mergeText(baseValue, baseValue, changedValue), mergeText(baseValue, changedValue, baseValue),
        mergeText(baseValue, changedValue, changedValue)]) {
        expect(result.text).toBe(changed);
        expect(result.formats ?? []).toEqual(mergeText(changedValue, changedValue, changedValue).formats ?? []);
      }
    }
  });

  it('produces valid text, formats and caret positions for random concurrent edits', () => {
    const next = random(99);
    for (let round = 0; round < 600; round++) {
      const base = mutate('alpha beta\ngamma the x', next);
      const ours = mutate(base, next);
      const theirs = mutate(base, next);
      const result = mergeText(plain(base, randomFormats(base, next)), plain(ours, randomFormats(ours, next)), plain(theirs, randomFormats(theirs, next)));
      if (/\S/.test(result.text)) {
        validateBoard({ schemaVersion: 1, boxes: { a: { x: 0, y: 0, text: result.text, formats: result.formats } }, arrows: {} });
      }
      let previous = 0;
      for (let offset = 0; offset <= ours.length; offset++) {
        const mapped = result.mapOurs(offset);
        expect(mapped).toBeGreaterThanOrEqual(previous);
        expect(mapped).toBeLessThanOrEqual(result.text.length);
        previous = mapped;
      }
      expect(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/.test(result.text)).toBe(false);
    }
  });
});
