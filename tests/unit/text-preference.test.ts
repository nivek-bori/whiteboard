import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { readMaxTextWidth, saveMaxTextWidth } from '../../src/main/text-preference';
import { emptyBoard } from '../../src/shared/board';
import { estimateBoardLayout } from '../../src/shared/estimated-bounds';
import { makeBoardMiniature } from '../../src/shared/board-library-preview';

test('empty maximum restores unbounded measurement and invalid writes preserve the saved width', () => {
  const profile = mkdtempSync(join(tmpdir(), 'wb-width-'));
  try {
    expect(readMaxTextWidth(profile)).toBeNull();
    saveMaxTextWidth(profile, 110.5);
    for (const invalid of [-1, NaN, 0, Infinity, '100']) {
      expect(() => saveMaxTextWidth(profile, invalid)).toThrow();
      expect(readMaxTextWidth(profile)).toBe(110.5);
    }
    saveMaxTextWidth(profile, null);
    expect(readMaxTextWidth(profile)).toBeNull();
    writeFileSync(join(profile, 'text-layout.json'), '{invalid');
    expect(readMaxTextWidth(profile)).toBeNull();
  } finally { rmSync(profile, { recursive: true }); }
});

test('estimated geometry wraps capped auto-width without widening short labels or changing explicit widths', () => {
  const board = emptyBoard();
  board.boxes.small = {x: 0, y: 0, text: 'A'};
  board.boxes.auto = {x: 50, y: 0, text: 'abcdefghij'};
  board.boxes.fixed = {x: 250, y: 0, text: 'abcdefghij', width: 200};
  const unlimited = estimateBoardLayout(board).bounds;
  const limited = estimateBoardLayout(board, undefined, 55).bounds;
  expect(limited.get('small')).toEqual(unlimited.get('small'));
  expect(limited.get('fixed')).toEqual(unlimited.get('fixed'));
  expect(limited.get('auto')!.w).toBe(55);
  expect(limited.get('auto')!.h).toBe(unlimited.get('auto')!.h * 2);
  expect(makeBoardMiniature(board, undefined, undefined, 55).boxes.find(b => b.id === 'auto')?.lines)
    .toEqual(['abcde', 'fghij']);
  expect(board.boxes.auto.width).toBeUndefined();
});
