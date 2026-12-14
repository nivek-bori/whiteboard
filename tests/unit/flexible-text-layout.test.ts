import { expect, test } from 'vitest';
import { emptyBoard } from '../../src/shared/board';
import { estimateBoardLayout } from '../../src/shared/estimated-bounds';
import { makeBoardMiniature } from '../../src/shared/board-library-preview';

test('estimated geometry leaves flexible text unlimited and wraps only explicit widths', () => {
  const board = emptyBoard();
  board.boxes.small = {x: 0, y: 0, text: 'A'};
  board.boxes.auto = {x: 50, y: 0, text: 'abcdefghij'};
  board.boxes.fixed = {x: 250, y: 0, text: 'abcdefghijklmnopqrstuvwxyz0123456789abcdefghij', width: 200};
  const unlimited = estimateBoardLayout(board).bounds;
  expect(unlimited.get('auto')!.w).toBeGreaterThan(unlimited.get('small')!.w);
  expect(unlimited.get('fixed')!.w).toBe(200);
  expect(unlimited.get('fixed')!.h).toBeGreaterThan(unlimited.get('auto')!.h);
  expect(makeBoardMiniature(board).boxes.find(b => b.id === 'auto')?.lines).toEqual(['abcdefghij']);
  expect(board.boxes.auto.width).toBeUndefined();
});
