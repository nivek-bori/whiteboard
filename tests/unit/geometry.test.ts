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

  it('leaves the full exterior margin along an oblique shaft and around a corner', () => {
    const square = { x: 0, y: 0, w: 40, h: 40 };
    const diagonal = { ...square, x: 150, y: 150 };
    const offset = { startClearance: 9, endClearance: 9 };
    const oblique = clipArrow(a, b, offset)!;
    expect(oblique.start).toEqual({ x: 109, y: 34.75 });
    expect(oblique.end.x).toBeCloseTo(191);
    expect(oblique.end.y).toBeCloseTo(55.25);

    function cornerDistance(point: Point, corner: number) {
      return Math.hypot(point.x - corner, point.y - corner);
    }
    const corner = clipArrow(square, diagonal, offset)!;
    expect(corner.start.x).toBeCloseTo(corner.start.y);
    expect(corner.end.x).toBeCloseTo(corner.end.y);
    expect(cornerDistance(corner.start, 40)).toBeCloseTo(9);
    expect(cornerDistance(corner.end, 150)).toBeCloseTo(9);
  });

  it('shares the available clearance across nearby endpoints while retaining a shaft', () => {
    const close = { ...a, x: 101 };
    const both = clipArrow(a, close, { startClearance: 9, endClearance: 9 })!;
    expect(both.start.x).toBeCloseTo(100.25);
    expect(both.end.x).toBeCloseTo(100.75);
    const sourceOnly = clipArrow(a, close, { startClearance: 9 })!;
    expect(sourceOnly.start.x).toBeCloseTo(100.5);
    expect(sourceOnly.end.x).toBeCloseTo(101);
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
    expect(zoomAt(camera, anchor, 0).scale).toBe(0.1);
    expect(worldToScreen(arrow.end, zoomed)).toEqual(anchor);
    expect(worldToScreen(arrow.start, zoomed)).not.toEqual(worldToScreen(arrow.start, camera));
    expect(screenToWorld(worldToScreen(arrow.start, zoomed), zoomed)).toEqual(arrow.start);
    expect(clipArrow(a, b)).toEqual(arrow);
  });

  it('fits the union with a 48px margin and resets an empty view', () => {
    const viewport = { w: 396, h: 210 };
    const camera = fitCamera([a, b], viewport);
    expect(camera).toEqual({ x: 48, y: 60, scale: 1 });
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
