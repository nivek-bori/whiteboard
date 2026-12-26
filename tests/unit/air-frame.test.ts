import { describe, expect, it } from 'vitest';
import { airPresentation, airRowGeometry, keepsAirMotion, sameAirPresentation } from '../../src/renderer/components/air-frame';
import { aimAir, airArc, airEmphasis, stepAir, stillAir, visibleAirRows, wheelAir } from '../../src/renderer/components/air-motion';

describe('Air frame presentation', () => {
  it.each([282, 305, 340, 800])('preserves the original range and row geometry at height %i', height => {
    const arc = airArc(800, height);
    for (const count of [0, 1, 5, 100_000]) {
      for (const position of [0, .1, .499, .5, .501, 1.5, 4, count - 1.5, count - 1]) {
        if (position < 0 || position > Math.max(0, count - 1)) continue;
        const layout = airPresentation(stillAir(position), count, arc.slots);
        const indices = Array.from({ length: layout.end - layout.start }, (_, slot) => layout.start + slot);
        const original = visibleAirRows(position, count, arc.slots);
        expect(indices).toEqual(original.map(row => row.index));
        expect(indices.length).toBeLessThanOrEqual(7);
        for (const { index, offset, opacity } of original) {
          expect(airRowGeometry(position, index, arc)).toEqual({
            ...arc.point(offset), opacity, emphasis: airEmphasis(position, index), interactive: opacity > .3,
          });
        }
      }
    }
  });

  it('updates geometry as wheel frames advance and selects the nearest displayed row', () => {
    const slots = 7;
    const first = wheelAir(stillAir(8), .2, 100);
    const layout = airPresentation(first, 100, slots);
    expect(layout).toEqual({ start: 5, end: 12, activeIndex: 8, moving: true });
    const moving = stepAir(wheelAir(first, .2, 100), .065, 100);
    expect(sameAirPresentation(layout, airPresentation(moving, 100, slots))).toBe(true);
    const arc = airArc(1000, 800);
    expect(airRowGeometry(moving.position, 8, arc).y).toBeLessThan(airRowGeometry(first.position, 8, arc).y);

    const retargeted = wheelAir(moving, .8, 100);
    expect(sameAirPresentation(layout, airPresentation(retargeted, 100, slots))).toBe(true);
    const shifted = stepAir(retargeted, .16, 100);
    expect(airPresentation(shifted, 100, slots)).toEqual({ start: 6, end: 13, activeIndex: 9, moving: true });
    const compact = airArc(580, 282);
    expect(compact.slots).toBe(4);
    const resized = airPresentation(shifted, 100, compact.slots);
    expect(resized).toMatchObject({ activeIndex: 9, moving: true });
    const indices = Array.from({ length: resized.end - resized.start }, (_, slot) => resized.start + slot);
    expect(indices).toEqual([8, 9, 10, 11]);
    expect(indices).toEqual(visibleAirRows(shifted.position, 100, compact.slots).map(row => row.index));
    const rows = indices.map(index => ({ index, ...airRowGeometry(shifted.position, index, compact) }));
    for (const { x, y, opacity } of rows) {
      expect([x, y].every(Number.isFinite)).toBe(true);
      expect(opacity).toBeGreaterThan(0);
    }
    expect(rows.find(row => row.index === resized.activeIndex)?.interactive).toBe(true);
    const settled = stepAir(shifted, .4, 100);
    expect(airPresentation(settled, 100, compact.slots)).toEqual({ ...resized, moving: false });
  });

  it('tracks a keyboard target outside the current row window until it mounts', () => {
    const motion = aimAir(stillAir(0), 20);
    const initial = airPresentation(motion, 30, 7);
    expect(initial).toEqual({ start: 0, end: 4, activeIndex: 20, moving: true });
    const settled = stepAir(motion, 2.7, 30);
    expect(airPresentation(settled, 30, 7)).toEqual({ start: 17, end: 24, activeIndex: 20, moving: false });
  });

  it('retains motion when a refresh preserves the rows bordering the position and fractional destination', () => {
    const rows = Array.from({ length: 10 }, (_, index) => ({ key: `file-${index}`, title: `Board ${index}` }));
    const motion = wheelAir(stillAir(2.25), 4, rows.length);
    const refreshed = rows.map(row => ({ ...row, title: 'Updated title' }));
    expect(keepsAirMotion(motion, rows, [...refreshed, { key: 'new', title: 'Added' }])).toBe(true);
    for (const anchor of [2, 3, 6, 7]) {
      const replaced = refreshed.map((row, index) => index === anchor ? { ...row, key: 'replacement' } : row);
      expect(keepsAirMotion(motion, rows, replaced)).toBe(false);
    }
  });
});
