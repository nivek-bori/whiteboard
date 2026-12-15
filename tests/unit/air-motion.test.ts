import { describe, expect, it } from 'vitest';
import {
  aimAir, airArc, airEmphasis, selectedAirIndex, stepAir, stillAir, visibleAirRows, wheelAir,
} from '../../src/renderer/components/air-motion';

describe('Air navigation motion', () => {
  it('keeps trackpad movement fractional and settles at a single row', () => {
    let motion = stillAir(4);
    for (let now = 0; now < 80; now += 10) {
      motion = wheelAir(motion, .32, 12, now);
      motion = stepAir(motion, .01, now, 12);
    }
    expect(motion.phase).toBe('wheel');
    expect(motion.position).toBeGreaterThan(4);
    expect(motion.position).toBeLessThan(motion.target);
    expect(motion.position % 1).not.toBe(0);
    const phases = new Set<string>();
    for (let now = 80; now < 1600; now += 10) {
      motion = stepAir(motion, .01, now, 12);
      phases.add(motion.phase);
    }
    expect(phases).toContain('inertia');
    expect(phases).toContain('snap');
    expect(motion).toEqual(stillAir(7));
  });

  it('selects the keyboard target immediately and approaches it without crossing the target', () => {
    let motion = aimAir(stillAir(3), 4);
    expect(selectedAirIndex(motion)).toBe(4);
    for (let now = 0; now < 800; now += 8) {
      const previous = motion.position;
      motion = stepAir(motion, .008, now, 10);
      expect(motion.position).toBeGreaterThanOrEqual(previous);
      expect(motion.position).toBeLessThanOrEqual(4);
    }
    expect(motion).toEqual(stillAir(4));
  });

  it('gives the same spring position at different refresh rates once the speed cap is inactive', () => {
    function positionAt(refreshRate: number) {
      let motion = aimAir(stillAir(0), 1);
      for (let i = 1; i <= refreshRate / 4; i++) motion = stepAir(motion, 1 / refreshRate, i * 1000 / refreshRate, 10);
      return motion.position;
    }
    expect(positionAt(60)).toBeCloseTo(positionAt(120), 8);
  });

  it('bounds the wheel target and travel at both ends, and mutes passing label emphasis', () => {
    expect(wheelAir(stillAir(0), -20, 7, 0)).toEqual(stillAir(0));
    let motion = wheelAir(stillAir(2), 20, 7, 0);
    for (let now = 0; now < 1200; now += 12) {
      motion = stepAir(motion, .012, now, 7);
      expect(motion.position).toBeGreaterThanOrEqual(0);
      expect(motion.position).toBeLessThanOrEqual(6);
    }
    expect(motion).toEqual(stillAir(6));
    expect(airEmphasis(3, 4, 3)).toBeLessThan(.1);
    expect(airEmphasis(3, 0, 3)).toBe(1);
    expect(airEmphasis(3, 0, 4)).toBe(0);
  });
});

describe('Air result arc', () => {
  it('fits the curve and a reduced row count between the tools and footer in a short window', () => {
    const width = 580;
    const height = 282;
    const arc = airArc(width, height);
    const first = arc.point(-arc.half);
    const last = arc.point(arc.half);
    expect(arc.slots).toBeGreaterThanOrEqual(4);
    expect(arc.slots).toBeLessThan(7);
    expect(arc.left).toBeGreaterThan(20);
    expect(arc.top + first.y - arc.rowHeight / 2).toBeGreaterThan(arc.toolsTop + 67);
    expect(arc.top + last.y + arc.rowHeight / 2).toBeLessThan(height - arc.footerBottom - 30);
  });

  it.each([[580, 282], [780, 600], [1080, 760], [2400, 1400]])(
    'meets the left boundary and reserves a confirmation area at %i × %i', (width, height) => {
      const arc = airArc(width, height);
      expect(arc.start.x).toBe(0);
      expect(arc.end.x).toBe(0);
      expect(arc.start.y).toBeGreaterThanOrEqual(0);
      expect(arc.end.y).toBeLessThanOrEqual(arc.trackHeight);
      expect((arc.start.y + arc.end.y) / 2).toBeCloseTo(arc.center.y);
      expect(arc.point(-arc.half).x).toBeGreaterThan(0);
      expect(arc.point(arc.half).x).toBeGreaterThan(0);
      expect(arc.confirmFrom).toBeGreaterThan(Math.max(arc.left, arc.center.x) + arc.rowWidth);
      expect(arc.confirmFrom).toBeLessThan(width * .72);
    },
  );

  it('keeps seven or fewer stable rows and fades the entering and leaving arc edges', () => {
    expect(airArc(1080, 760).slots).toBe(7);
    const before = visibleAirRows(7.499, 20, 7);
    const after = visibleAirRows(7.501, 20, 7);
    expect(before).toHaveLength(7);
    expect(after).toHaveLength(7);
    expect(before[0].opacity).toBeLessThan(.001);
    expect(after[6].opacity).toBeLessThan(.001);
    expect(before.slice(1).map(x => x.index)).toEqual(after.slice(0, -1).map(x => x.index));
    expect(visibleAirRows(0, 0, 7)).toEqual([]);
    expect(visibleAirRows(0, 1, 7)).toEqual([{ index: 0, offset: 0, opacity: 1 }]);
  });
});
