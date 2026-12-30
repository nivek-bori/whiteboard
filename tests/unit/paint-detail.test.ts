import { expect, it, vi } from 'vitest';
import { getArrowRoutes } from '../../src/renderer/editor/viewport';
import { arrowhead, arrowPath } from '../../src/shared/geometry';
import { layoutMetricCapacity, layoutMetrics, recordLayoutMetric } from '../../src/renderer/editor/layout-metrics';
import { nextPaintDetail, paintArrowDetail, paintsInViewport, paintTolerance, paintViewport, subpixelShaft } from '../../src/renderer/editor/paint-detail';

it('keeps detail stable across both zoom boundaries', () => {
  expect([1, .5, .2, .05].map(scale => nextPaintDetail(scale))).toEqual(['full', 'full', 'reduced', 'minimal']);
  expect(nextPaintDetail(.5, 'reduced')).toBe('reduced');
  expect(nextPaintDetail(.52, 'reduced')).toBe('full');
  expect(nextPaintDetail(.479, 'full')).toBe('reduced');
  expect(nextPaintDetail(.2, 'minimal')).toBe('minimal');
  expect(nextPaintDetail(.21, 'minimal')).toBe('reduced');
  expect(nextPaintDetail(.189, 'reduced')).toBe('minimal');
  expect(nextPaintDetail(.05, 'full')).toBe('minimal');
  expect(nextPaintDetail(1, 'minimal')).toBe('full');
});

it('culls with padded world bounds and keeps a partly visible route', () => {
  const clip = paintViewport({ x: -10, y: 20, scale: .2 }, 100, 80, 10);
  expect(clip).toEqual({ x: 0, y: -150, w: 600, h: 500 });
  expect(paintsInViewport({ x: -700, y: 0, w: 1400, h: 0 }, clip)).toBe(true);
  expect(paintsInViewport({ x: 601, y: 0, w: 10, h: 10 }, clip)).toBe(false);
  expect(paintViewport({ x: 0, y: 0, scale: 1 }, 0, 100)).toBeUndefined();
});

it('simplifies only subpixel bends and displays full geometry for emphasized arrows', () => {
  const start = { x: 0, y: 0 }, end = { x: 100, y: 0 };
  const curved = arrowhead({ start, end, pieces: [
    { control: { x: 20, y: 2 }, end: { x: 40, y: 0 } },
    { control: { x: 62, y: 25 }, end: { x: 80, y: 0 } },
    { end },
  ] })!;
  expect(subpixelShaft(curved, paintTolerance('reduced', .2))).toBeUndefined();
  const simplified = subpixelShaft(curved, paintTolerance('minimal', .05))!;
  expect(simplified.pieces).toEqual([{ end: curved.pieces![0].end }, ...curved.pieces!.slice(1)]);
  const full = arrowPath(curved), overview = arrowPath(simplified);
  expect(paintArrowDetail(full, overview, false)).toBe(overview);
  expect(paintArrowDetail(full, overview, true)).toBe(full);
});

it('records only opted-in samples and overwrites the oldest metrics', () => {
  const host = { __whiteboardMeasureLayout: false };
  vi.stubGlobal('window', host);
  try {
    expect(layoutMetrics()).toBeUndefined();
    host.__whiteboardMeasureLayout = true;
    const ring = layoutMetrics()!;
    for (let i = 0; i <= layoutMetricCapacity; i++) recordLayoutMetric(ring, 'route', i, 3);
    expect(ring.samples).toHaveLength(layoutMetricCapacity);
    expect(ring.samples[0]).toEqual({ kind: 'route', ms: layoutMetricCapacity, count: 3 });
    expect(ring.samples[1]).toEqual({ kind: 'route', ms: 1, count: 3 });
    host.__whiteboardMeasureLayout = false;
    expect(layoutMetrics()).toBeUndefined();
  } finally {
    vi.unstubAllGlobals();
  }
});

it('measures complete preparation through final route work reporting', () => {
  vi.stubGlobal('window', { __whiteboardMeasureLayout: true });
  let now = 0;
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
  try {
    getArrowRoutes({ schemaVersion: 2, boxes: {}, arrows: {} }, [], .05, undefined, undefined, {
      kind: 'managed', settled: true, detail: 'minimal', onWork: () => { now = 25; },
    });
    const samples = layoutMetrics()!.samples;
    expect(samples.find(sample => sample.kind === 'route')?.ms).toBe(0);
    expect(samples.at(-1)).toEqual({ kind: 'preparation', ms: 25, count: 0 });
  } finally {
    clock.mockRestore();
    vi.unstubAllGlobals();
  }
});
