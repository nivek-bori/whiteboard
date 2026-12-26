import { describe, expect, it } from 'vitest';
import {
  clipArrow, distanceToArrowHead, distanceToSegment, fitCamera, pointInRect,
  screenToWorld, worldToScreen, zoomAt, type Point, type Rect,
} from '../../src/shared/geometry';

const a: Rect = { x: 0, y: 0, w: 100, h: 40 };
const b: Rect = { x: 200, y: 50, w: 100, h: 40 };

describe('center-line clipping', () => {
  it('matches the oblique oracle and swaps endpoints for the reverse edge', () => {
    const arrow = clipArrow(a, b)!;
    expect(arrow.start).toEqual({ x: 100, y: 32.5 });
    expect(arrow.end).toEqual({ x: 200, y: 57.5 });
    const reverse = clipArrow(b, a)!;
    expect(reverse.start).toEqual(arrow.end);
    expect(reverse.end).toEqual(arrow.start);
  });

  it('recomputes horizontal and vertical endpoints when a box moves', () => {
    expect(clipArrow(a, { ...b, y: 0 })).toMatchObject({
      start: { x: 100, y: 20 }, end: { x: 200, y: 20 },
    });
    expect(clipArrow(a, { ...b, x: 0 })).toMatchObject({
      start: { x: 50, y: 40 }, end: { x: 50, y: 50 },
    });
  });

  it('uses the actual boundary of each differently sized box', () => {
    const arrow = clipArrow(
      { x: 0, y: 0, w: 120, h: 20 },
      { x: 90, y: 100, w: 40, h: 80 },
    )!;
    expect(arrow.start.x).toBeCloseTo(60 + 50 / 13);
    expect(arrow.start.y).toBeCloseTo(20);
    expect(arrow.end.x).toBeCloseTo(110 - 200 / 13);
    expect(arrow.end.y).toBeCloseTo(100);
  });

  it('hides touching, overlapping and concentric bounds until they separate', () => {
    expect(clipArrow(a, { ...a, x: 100 })).toBeNull();
    expect(clipArrow(a, { ...a, x: 60 })).toBeNull();
    expect(clipArrow(a, { x: 25, y: 10, w: 50, h: 20 })).toBeNull();
    expect(clipArrow(a, { ...a, x: 101 })).not.toBeNull();
  });

  it.each([[1, 1], [10, 10], [30, 10.5], [100, 10.5]])(
    'uses a 60° chevron and clamps its arms for a %dpx shaft',
    (shaft, arm) => {
      const { end, left, right } = clipArrow(a, { ...a, x: a.w + shaft })!;
      const backward = Math.sqrt(3) * arm / 2;
      expect(left.x).toBeCloseTo(end.x - backward);
      expect(right.x).toBeCloseTo(end.x - backward);
      expect(left.y).toBeCloseTo(end.y - arm / 2);
      expect(right.y).toBeCloseTo(end.y + arm / 2);
    },
  );
});

describe('viewport math', () => {
  it('round-trips clipping endpoints and anchors a zoom to the cursor', () => {
    const arrow = clipArrow(a, b)!;
    const camera = { x: -240, y: 130, scale: 2 };
    const anchor = worldToScreen(arrow.end, camera);
    const zoomed = zoomAt(camera, anchor, 100);
    expect(zoomed.scale).toBe(4);
    const overview = zoomAt(camera, anchor, 0);
    expect(overview.scale).toBe(0.05);
    expect(worldToScreen(arrow.end, overview)).toEqual(anchor);
    expect(worldToScreen(arrow.end, zoomed)).toEqual(anchor);
    expect(worldToScreen(arrow.start, zoomed)).not.toEqual(worldToScreen(arrow.start, camera));
    expect(screenToWorld(worldToScreen(arrow.start, zoomed), zoomed)).toEqual(arrow.start);
    expect(clipArrow(a, b)).toEqual(arrow);
  });

  it('fits the union with a 48px margin and resets an empty view', () => {
    const viewport = { w: 396, h: 210 };
    const camera = fitCamera([a, b], viewport);
    expect(camera).toEqual({ x: 48, y: 60, scale: 1 });
    expect(fitCamera([a, { ...b, x: 30_000 }], viewport).scale).toBe(0.05);
    expect(fitCamera([], viewport)).toEqual({ x: 0, y: 0, scale: 1 });
  });

  it('hits inclusive bounds and distinguishes reverse tips on a shared shaft', () => {
    expect(pointInRect({ x: a.x + a.w, y: a.y + a.h }, a)).toBe(true);
    expect(pointInRect({ x: a.x + a.w + 0.01, y: a.y }, a)).toBe(false);
    const forward = clipArrow(a, b)!;
    const reverse = clipArrow(b, a)!;
    expect(distanceToArrowHead(forward.end, forward)).toBe(0);
    expect(distanceToArrowHead(forward.end, reverse)).toBeGreaterThan(6);
    expect(distanceToSegment(forward.end, reverse.start, reverse.end)).toBe(0);
    expect(distanceToSegment({ x: 4, y: 5 }, { x: 1, y: 1 }, { x: 1, y: 1 })).toBe(5);
  });
});
