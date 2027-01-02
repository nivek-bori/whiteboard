import { describe, expect, it } from 'vitest';
import { aimAir, airArc, airEmphasis, selectedAirIndex, spinAir, spinStopIndex, stepAir, stillAir, visibleAirRows, wheelAir } from '../../src/renderer/components/air-motion';

describe('Air navigation motion', () => {
  it('stops a brief hold on the row the first press asked for', () => {
    const tapped = stepAir(aimAir(stillAir(2), 3), .05, 10);
    expect(spinStopIndex(spinAir(tapped, 1))).toBe(3);
    expect(spinStopIndex(spinAir(stepAir(aimAir(stillAir(2), 1), .05, 10), -1))).toBe(1);
  });

  it.each([1, -1] as const)('spins a held arrow quickly and stops at the list end, direction %i', direction => {
    const run = (frames: number) => {
      let motion = spinAir(stillAir(100), direction);
      for (let frame = 0; frame < frames; frame++) motion = stepAir(motion, 1 / 60, 201);
      return motion;
    };
    expect(Math.abs(run(60).position - 100)).toBeGreaterThan(18);
    expect(Math.abs(run(120).position - run(60).position)).toBeCloseTo(24);
    expect(run(600)).toEqual(stillAir(direction > 0 ? 200 : 0));
    const held = run(30);
    expect(spinAir(held, direction)).toBe(held);
    expect(stepAir(spinAir(stillAir(0), -1), 1 / 60, 10)).toEqual(stillAir(0));
  });

  it.each([1, -1])('keeps fractional input distance, direction %i', direction => {
    let motion = stillAir(8);
    for (let event = 1; event <= 4; event++) motion = wheelAir(motion, direction * .2, 20);
    expect(motion.target).toBeCloseTo(8 + direction * .8);
    const original = motion.target;
    for (let frame = 0; frame < 60; frame++) {
      const previous = motion.position;
      motion = stepAir(motion, .01, 20);
      expect(direction * (motion.position - previous)).toBeGreaterThanOrEqual(0);
      expect(direction * (original - motion.position)).toBeGreaterThanOrEqual(0);
    }
    expect(motion.phase).toBe('idle');
    expect(motion.position).toBeCloseTo(8 + direction * .8, 10);
    expect(selectedAirIndex(motion)).toBe(Math.round(motion.position));
    expect(stepAir(motion, 1, 20)).toBe(motion);
  });

  it('preserves accumulated travel when equal input arrives in different timing partitions', () => {
    const settle = (events: number[]) => {
      let motion = stillAir(2);
      for (const delta of events) {
        motion = wheelAir(motion, delta, 10);
        motion = stepAir(motion, .01, 10);
      }
      for (let frame = 0; frame < 60 && motion.phase !== 'idle'; frame++) motion = stepAir(motion, .01, 10);
      return motion;
    };
    expect(settle([1]).position).toBeCloseTo(3, 10);
    expect(settle([.5, .5]).position).toBeCloseTo(3, 10);
    expect(settle([1]).position).toBeCloseTo(settle([.5, .5]).position, 10);
  });

  it('caps exponential following at 13.2 rows per second without shortening the target', () => {
    const start = wheelAir(stillAir(2), 30, 100);
    const active = stepAir(start, .01, 100);
    expect(active.position - start.position).toBeCloseTo(.132, 10);
    const quiet = stepAir(start, .05, 100);
    const after = stepAir(quiet, .01, 100);
    expect(after.position).toBeGreaterThan(quiet.position);
    expect(after.target).toBe(start.target);
  });

  it('is independent of frame partition through speed limits and input reversals', () => {
    const advance = (frames: number) => {
      let state = wheelAir(stillAir(2), 3.25, 10);
      for (let i = 0; i < frames; i++) state = stepAir(state, .14 / frames, 10);
      state = wheelAir(state, -.7, 10);
      for (let i = 0; i < frames; i++) state = stepAir(state, .08 / frames, 10);
      return state;
    };
    expect(advance(6).position).toBeCloseTo(advance(12).position, 10);
    expect(advance(6).position).toBeCloseTo(advance(1).position, 10);
    expect(advance(6).target).toBeCloseTo(advance(1).target, 10);
  });

  it('reverses on the next frame and interrupts keyboard motion from the displayed position', () => {
    const forward = stepAir(wheelAir(stillAir(2), .7, 10), .1, 10);
    const reverse = wheelAir(forward, -.4, 10);
    expect(reverse.position).toBe(forward.position);
    expect(stepAir(reverse, .016, 10).position).toBeLessThan(reverse.position);
    const selecting = stepAir(aimAir(stillAir(5), 8), .02, 10);
    const moved = wheelAir(selecting, -.15, 10);
    expect(moved.target).toBeCloseTo(selecting.position - .15);
    expect(moved.segment).toBeUndefined();
    expect(selectedAirIndex(moved)).toBe(5);
  });

  it('clamps input, discards excess at edges and keeps resize state finite', () => {
    expect(wheelAir(stillAir(0), -20, 7)).toEqual(stillAir(0));
    expect(wheelAir(stillAir(2), 20, 7).target).toBe(6);
    const reverse = wheelAir(stillAir(6), -.25, 7);
    expect(reverse.target).toBe(5.75);
    expect(stepAir(reverse, .01, 7).position).toBeLessThan(6);
    expect(stepAir(reverse, .01, 4)).toEqual(stillAir(3));
    expect(stepAir(reverse, .01, 0)).toEqual(stillAir(0));
  });

  it('resolves fractional input immediately with reduced motion', () => {
    expect(wheelAir(stillAir(2), .25, 10, true)).toEqual(stillAir(2.25));
    expect(wheelAir(stillAir(2.25), .375, 10, true)).toEqual(stillAir(2.625));
  });

  it.each([[3, 4, .80 / 1.2], [3, 99, 2.70 / 1.2], [3, 0, 1.52 / 1.2]])(
    'uses smooth-in/out and the 1.2x keyboard duration from %f to %i', (start, target, duration) => {
      const initial = aimAir(stillAir(start), target);
      expect(initial.segment?.duration).toBeCloseTo(duration);
      expect(selectedAirIndex(initial)).toBe(target);
      const at = (fraction: number) => stepAir(initial, duration * fraction, 100).position;
      expect(at(.5)).toBeCloseTo((start + target) / 2, 10);
      expect(Math.abs(at(.01) - start)).toBeLessThan(Math.abs(at(.51) - at(.5)) / 100);
      expect(Math.abs(target - at(.99))).toBeCloseTo(Math.abs(at(.01) - start), 10);
      expect(stepAir(initial, duration, 100)).toEqual(stillAir(target));
    },
  );

  it('repeats advance the intended selection and reversal eases out of the displayed motion', () => {
    let motion = stillAir(0);
    for (let index = 1; index <= 8; index++) {
      const displayed = motion.position;
      motion = aimAir(motion, selectedAirIndex(motion) + 1);
      expect(motion.position).toBe(displayed);
      expect(selectedAirIndex(motion)).toBe(index);
      motion = stepAir(motion, .03, 9);
      expect(motion.position).toBeGreaterThan(displayed);
    }
    expect(aimAir(motion, 8)).toBe(motion);
    const reverse = aimAir(motion, 0);
    expect(reverse.position).toBe(motion.position);
    expect(stepAir(reverse, .001, 9).position).toBeGreaterThan(reverse.position);
    expect(stepAir(reverse, reverse.segment!.duration / 2, 9).position).toBeLessThan(reverse.position);
    expect(stepAir(reverse, 2.25, 9)).toEqual(stillAir(0));
  });

  it.each([1, -1])('keeps its speed when an arrow key retargets a moving selection, direction %i', direction => {
    const frame = .001;
    let motion = aimAir(stillAir(10), 10 + direction);
    motion = stepAir(motion, .3, 21);
    const before = stepAir(motion, frame, 21);
    const speed = (before.position - motion.position) / frame;
    const retargeted = aimAir(before, 10 + direction * 2);
    const after = stepAir(retargeted, frame, 21);
    expect((after.position - before.position) / frame).toBeCloseTo(speed, 1);
    expect(stepAir(retargeted, retargeted.segment!.duration, 21)).toEqual(stillAir(10 + direction * 2));
  });

  it.each([[[1, 1, 1, 1], .15], [[10, 1], 1.1], [[1, 10, 1], .4], [[1, 1, 1, 1, 1, 1, 1, 1], .033]])(
    'never reverses or overshoots on same-direction presses %j every %f seconds', (steps, interval) => {
      let motion = stillAir(0);
      const advance = (seconds: number) => {
        for (let elapsed = 0; elapsed < seconds; elapsed += .005) {
          const previous = motion.position;
          motion = stepAir(motion, .005, 30);
          expect(motion.position).toBeGreaterThanOrEqual(previous - 1e-9);
          expect(motion.position).toBeLessThanOrEqual(motion.target + 1e-9);
        }
      };
      for (const step of steps) {
        motion = aimAir(motion, motion.target + step);
        advance(interval);
      }
      advance(2.5);
      expect(motion).toEqual(stillAir(steps.reduce((sum, step) => sum + step)));
    },
  );

  it('stays inside the list when a fast selection reverses near its edge', () => {
    let motion = stepAir(aimAir(stillAir(10), 0), 1.6, 11);
    motion = aimAir(motion, 1);
    for (let frame = 0; frame < 300; frame++) {
      motion = stepAir(motion, .01, 11);
      expect(motion.position).toBeGreaterThanOrEqual(0);
    }
    expect(motion).toEqual(stillAir(1));
  });

  it('changes size emphasis continuously as a row approaches the center', () => {
    expect(airEmphasis(3, 3)).toBe(1);
    expect(airEmphasis(3, 4)).toBe(0);
    for (let position = 2; position <= 4; position += .01) {
      expect(Math.abs(airEmphasis(position + .01, 3) - airEmphasis(position, 3))).toBeLessThan(.02);
    }
  });
});

describe('Air result arc', () => {
  it.each([[580, 282], [780, 600], [1080, 760], [2400, 1400]])(
    'uses one circle with room for tools, labels and footer at %i × %i', (width, height) => {
      const arc = airArc(width, height);
      const [, , , , radiusX, radiusY] = arc.path.split(' ');
      const radius = Number(radiusX);
      expect(radiusX).toBe(radiusY);
      expect(radius).toBeGreaterThan(0);
      expect(arc.start.x).toBe(0);
      expect(arc.end.x).toBe(0);
      expect(arc.start.y).toBeGreaterThanOrEqual(0);
      expect(arc.end.y).toBeLessThanOrEqual(arc.trackHeight);
      const first = arc.point(-arc.half);
      const last = arc.point(arc.half);
      expect(first.x).toBeGreaterThan(0);
      expect(first.x).toBeLessThan(arc.center.x);
      expect(last.x).toBeCloseTo(first.x);
      expect(arc.top + first.y - arc.rowHeight / 2).toBeGreaterThan(arc.toolsTop + 67);
      expect(arc.top + last.y + arc.rowHeight / 2).toBeLessThan(height - arc.footerBottom - 30);
      const centerX = arc.center.x - radius;
      expect(Math.hypot(first.x - centerX, first.y - arc.center.y)).toBeCloseTo(radius, 8);
      expect(Math.hypot(arc.start.x - centerX, arc.start.y - arc.center.y)).toBeCloseTo(radius, 8);
      expect(arc.confirmFrom).toBeGreaterThan(Math.max(arc.left, arc.center.x) + arc.rowWidth);
      expect(arc.confirmFrom).toBeLessThan(width * .76);
    },
  );

  it('keeps edge selections centered and fades entering and leaving rows', () => {
    expect(airArc(1080, 760).slots).toBe(7);
    expect(airArc(580, 282).slots).toBeLessThan(7);
    const before = visibleAirRows(7.499, 20, 7);
    const after = visibleAirRows(7.501, 20, 7);
    expect(before).toHaveLength(7);
    expect(after).toHaveLength(7);
    expect(before[0].opacity).toBeLessThan(.001);
    expect(after[6].opacity).toBeLessThan(.001);
    expect(before.slice(1).map(row => row.index)).toEqual(after.slice(0, -1).map(row => row.index));
    expect(visibleAirRows(0, 0, 7)).toEqual([]);
    expect(visibleAirRows(0, 1, 7)).toEqual([{ index: 0, offset: 0, opacity: 1 }]);
    expect(visibleAirRows(0, 20, 7)[0]).toEqual({ index: 0, offset: 0, opacity: 1 });
    expect(visibleAirRows(19, 20, 7).at(-1)).toEqual({ index: 19, offset: 0, opacity: 1 });
  });
});

describe('Air arc curvature', () => {
  const heights = [982, 1117, 800];
  const widths = Array.from({ length: 1728 - 378 + 1 }, (_, index) => 378 + index);
  const oldMinimumRowHeight: Record<number, number> = { 982: 61.5583, 1117: 64.7429, 800: 47.5254 };

  it.each([[580, 282, 63.98], [378, 982, 417.97361053], [1728, 982, 387.19728235]])(
    'shrinks the previous radius by 8%% at %i × %i', (width, height, oldRadius) => {
      expect(airArc(width, height).radius).toBeCloseTo(oldRadius * .92, 6);
    },
  );

  it.each(heights)('keeps the arc radius within 15%% from a quarter screen to full screen at height %i', height => {
    const radii = widths.map(width => airArc(width, height).radius);
    expect(Math.max(...radii) / Math.min(...radii)).toBeLessThanOrEqual(1.15);
    const wide = airArc(1728, height).radius;
    expect(wide).toBeGreaterThan(0);
    expect(Math.min(...radii)).toBeCloseTo(wide, 8);
  });

  it('never widens the radius by more than 15% for any window width', () => {
    for (const height of [282, 400, 610, 800, 982, 1117, 1400]) {
      const radii = [1, 80, 200, 378, 580, 900, 1728, 4000].map(width => airArc(width, height).radius);
      expect(Math.max(...radii) / Math.min(...radii)).toBeLessThanOrEqual(1.15);
    }
  });

  it.each(heights)('preserves the previous minimum row height and leaves a gap at height %i', height => {
    for (const width of widths) {
      const arc = airArc(width, height);
      const edge = arc.half + .5;
      expect(arc.rowHeight).toBeGreaterThanOrEqual(oldMinimumRowHeight[height] - 1e-3);
      expect(arc.rowHeight).toBeLessThan(arc.point(edge).y - arc.point(edge - 1).y);
    }
  });

  it.each([[378, 982], [378, 800], [578, 1117], [1728, 982], [1728, 800], [1728, 1117]])(
    'places evenly spaced rows on one circle inside the track at %i × %i', (width, height) => {
      const arc = airArc(width, height);
      const edge = arc.half + .5;
      const centerX = arc.center.x - arc.radius;
      const centerY = arc.center.y;
      expect(arc.center.x).toBeCloseTo(Math.min(width * .28 * .92, airArc(4000, height).center.x), 8);
      expect(arc.center.y).toBeCloseTo(arc.trackHeight / 2, 8);
      const angles: number[] = [];
      for (let offset = -edge; offset <= edge + 1e-9; offset += .5) {
        const { x, y } = arc.point(offset);
        expect(Math.hypot(x - centerX, y - centerY)).toBeCloseTo(arc.radius, 6);
        expect(x).toBeGreaterThanOrEqual(0);
        expect(y).toBeGreaterThanOrEqual(arc.start.y - 1e-9);
        expect(y).toBeLessThanOrEqual(arc.end.y + 1e-9);
        angles.push(Math.atan2(y - centerY, x - centerX));
      }
      const step = angles[1] - angles[0];
      angles.forEach((angle, index) => expect(angle - angles[0]).toBeCloseTo(step * index, 8));
      expect(arc.point(-edge).y).toBeCloseTo(arc.start.y, 8);
      expect(arc.point(edge).y).toBeCloseTo(arc.end.y, 8);
      expect(arc.point(-edge).x).toBeCloseTo(0, 8);
      expect(arc.point(0)).toEqual(arc.center);
      expect(Math.hypot(arc.start.x - centerX, arc.start.y - centerY)).toBeCloseTo(arc.radius, 6);
      expect(arc.path).toContain(`A ${arc.radius} ${arc.radius} 0 0 1`);
    },
  );

  it('shows a smaller slice of the same circle in a narrow window', () => {
    const narrow = airArc(378, 982);
    const wide = airArc(1728, 982);
    expect(narrow.end.y - narrow.start.y).toBeLessThan(wide.end.y - wide.start.y);
    expect(narrow.center.x).toBeLessThan(wide.center.x);
    expect(narrow.slots).toBe(wide.slots);
    expect(narrow.radius / wide.radius).toBeLessThan(1.1);
    expect(airArc(1100, 982)).toMatchObject({ radius: wide.radius, center: wide.center });
  });

  it.each([[378, 982], [580, 600], [1080, 760], [1728, 1117]])(
    'fades the backdrop over half the search field after the row column at %i × %i', (width, height) => {
      const arc = airArc(width, height);
      expect(arc.toolsWidth).toBeCloseTo(Math.min(430, width - arc.left - Math.min(40, Math.max(16, width * .03))), 8);
      expect(arc.fade).toBeCloseTo(arc.toolsWidth / 2, 8);
      expect(arc.fade).toBeGreaterThan(0);
      expect(arc.confirmFrom).toBeGreaterThan(Math.max(arc.left, arc.center.x) + arc.rowWidth);
    },
  );
});
