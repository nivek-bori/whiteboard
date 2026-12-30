import { expect, test } from 'vitest';
import { CLICK_DURATION, CLICK_SLOP, DRAG_THRESHOLD, dragAxis, dragThreshold, resizeBox } from '../../src/renderer/editor/gestures';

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

test('clamps a tall image so its height stays within the limit while resizing', () => {
  const original = { x: 0, y: 0, text: 'Tall', width: 16, image: { id: 'a'.repeat(64), w: 100, h: 1000 } };
  const gesture = { kind: 'resize' as const, id: 'p', original, rect: { x: 0, y: 0, w: 16, h: 160 }, side: 'right' as const };
  expect(resizeBox(gesture, 10_000).width).toBe(1638.4);
  expect(resizeBox({ ...gesture, side: 'left' }, -10_000).width).toBe(1638.4);
  const text = { kind: 'resize' as const, id: 't', original: { x: 0, y: 0, text: 'T' }, rect: { x: 0, y: 0, w: 16, h: 30 }, side: 'right' as const };
  expect(resizeBox(text, 100_000).width).toBe(16_384);
});


test('image edges preserve the requested pivot while growing and shrinking', () => {
  const original = { x: 100, y: 200, text: 'Image', width: 300, image: { id: 'a'.repeat(64), w: 300, h: 200 } };
  for (const side of ['top', 'bottom', 'left', 'right'] as const) {
    for (const delta of [-60, 60, -100000, 100000]) {
      const resized = resizeBox({ kind: 'resize', id: 'p', original, rect: { x: 100, y: 200, w: 300, h: 200 }, side }, delta);
      const height = resized.width! * 2 / 3;
      if (side === 'top' || side === 'bottom') {
        expect(resized.x + resized.width! / 2).toBeCloseTo(250);
        expect(side === 'top' ? resized.y + height : resized.y).toBeCloseTo(side === 'top' ? 400 : 200);
      } else {
        expect(resized.y).toBe(200);
        expect(side === 'left' ? resized.x + resized.width! : resized.x).toBeCloseTo(side === 'left' ? 400 : 100);
      }
    }
  }
});
