import { expect, test } from 'vitest';
import { CLICK_DURATION, CLICK_SLOP, DRAG_THRESHOLD, dragAxis, dragThreshold } from '../../src/renderer/editor/gestures';

test('a short press needs six pixels of travel before moving or resizing starts', () => {
  expect(dragThreshold('move', 0)).toBe(CLICK_SLOP);
  expect(dragThreshold('resize', CLICK_DURATION - 1)).toBe(CLICK_SLOP);
  expect(dragThreshold('toggle', CLICK_DURATION - 1)).toBe(CLICK_SLOP);
  expect(CLICK_SLOP).toBe(6);
});

test('a held press, and every other gesture, keeps the four pixel threshold', () => {
  expect(dragThreshold('move', CLICK_DURATION)).toBe(DRAG_THRESHOLD);
  expect(dragThreshold('resize', 1000)).toBe(DRAG_THRESHOLD);
  expect(dragThreshold('toggle', CLICK_DURATION)).toBe(DRAG_THRESHOLD);
  for (const kind of ['marquee', 'pan', 'text', 'arrow'] as const) expect(dragThreshold(kind, 0)).toBe(DRAG_THRESHOLD);
});

test('Shift constrains to the greater absolute displacement and changes direction dynamically', () => {
  expect(dragAxis(50, 20, true)).toBe('x');
  expect(dragAxis(50, -80, true)).toBe('y');
  expect(dragAxis(-90, -80, true)).toBe('x');
  expect(dragAxis(-90, -80, false)).toBeUndefined();
});
