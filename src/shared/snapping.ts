import type { Rect } from './geometry';

export const SNAP_SCREEN_THRESHOLD = 6;
export const MAX_SNAP_CANDIDATES = 600;

type Axis = 'x' | 'y';

type SnapAxis = {
  readonly coordinates: Float64Array;
  readonly sources: Uint16Array;
};

export type SnapIndex = {
  readonly rects: readonly Rect[];
  readonly x: SnapAxis;
  readonly y: SnapAxis;
};

export type SnapGuide = {
  readonly axis: Axis;
  readonly at: number;
  readonly source: Rect;
};

export type SnapRange = { readonly min: number; readonly max: number };
type SnapLimits = Readonly<Partial<Record<Axis, SnapRange>>>;

function distanceSquared(first: Rect, second: Rect): number {
  const across = Math.max(0, first.x - (second.x + second.w), second.x - (first.x + first.w));
  const down = Math.max(0, first.y - (second.y + second.h), second.y - (first.y + first.h));
  return across * across + down * down;
}

function buildAxis(rects: readonly Rect[], axis: Axis, size: 'w' | 'h'): SnapAxis {
  const entries = rects.flatMap((rect, source) => [
    { at: rect[axis], source },
    { at: rect[axis] + rect[size] / 2, source },
    { at: rect[axis] + rect[size], source },
  ]).sort((first, second) => first.at - second.at || first.source - second.source);
  const coordinates = new Float64Array(entries.length);
  const sources = new Uint16Array(entries.length);
  let length = 0;
  for (const { at, source } of entries) {
    if (length > 0 && at === coordinates[length - 1]) continue;
    coordinates[length] = at;
    sources[length] = source;
    length++;
  }
  return { coordinates: coordinates.subarray(0, length), sources: sources.subarray(0, length) };
}

export function buildSnapIndex(rects: readonly Rect[], viewportWorld: Rect, movingRect: Rect): SnapIndex {
  const left = viewportWorld.x - viewportWorld.w;
  const right = viewportWorld.x + 2 * viewportWorld.w;
  const top = viewportWorld.y - viewportWorld.h;
  const bottom = viewportWorld.y + 2 * viewportWorld.h;
  let nearby = rects.filter(rect =>
    rect.x <= right && rect.x + rect.w >= left && rect.y <= bottom && rect.y + rect.h >= top);
  if (nearby.length > MAX_SNAP_CANDIDATES) {
    nearby = nearby.map((rect, order) => ({ rect, order, distance: distanceSquared(rect, movingRect) }))
      .sort((first, second) => first.distance - second.distance || first.order - second.order)
      .slice(0, MAX_SNAP_CANDIDATES)
      .sort((first, second) => first.order - second.order)
      .map(({ rect }) => rect);
  }
  return { rects: nearby, x: buildAxis(nearby, 'x', 'w'), y: buildAxis(nearby, 'y', 'h') };
}

function lowerBound(coordinates: Float64Array, anchor: number, delta: number): number {
  let low = 0;
  let high = coordinates.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (coordinates[middle] - anchor < delta) low = middle + 1;
    else high = middle;
  }
  return low;
}

function nearest(coordinates: Float64Array, anchor: number, threshold: number, limits?: SnapRange): number {
  const min = Math.max(-threshold, limits?.min ?? -Infinity);
  const max = Math.min(threshold, limits?.max ?? Infinity);
  if (!(min <= max)) return -1;
  const next = lowerBound(coordinates, anchor, Math.max(min, Math.min(max, 0)));
  const previousDelta = coordinates[next - 1] - anchor;
  const nextDelta = coordinates[next] - anchor;
  const previousFits = previousDelta >= min && previousDelta <= max;
  const nextFits = nextDelta >= min && nextDelta <= max;
  if (previousFits && (!nextFits || Math.abs(previousDelta) <= Math.abs(nextDelta))) return next - 1;
  return nextFits ? next : -1;
}

function guide(index: SnapIndex, axis: Axis, hit: number): SnapGuide {
  return { axis, at: index[axis].coordinates[hit], source: index.rects[index[axis].sources[hit]] };
}

function snapAxis(index: SnapIndex, axis: Axis, start: number, size: number, threshold: number,
  guides: SnapGuide[], limits?: SnapRange): number {
  const { coordinates } = index[axis];
  let hit = -1;
  let correction = 0;
  let best = Infinity;
  for (let slot = 0; slot < 3; slot++) {
    const anchor = start + size * (slot / 2);
    const candidate = nearest(coordinates, anchor, threshold, limits);
    if (candidate === -1) continue;
    const delta = coordinates[candidate] - anchor;
    const distance = Math.abs(delta);
    if (distance >= best) continue;
    hit = candidate;
    correction = delta;
    best = distance;
  }
  if (hit !== -1) guides.push(guide(index, axis, hit));
  return correction;
}

export function snapMove(index: SnapIndex | null, movingRect: Rect, threshold: number, limits?: SnapLimits):
{ dx: number; dy: number; guides: readonly SnapGuide[] } {
  const guides: SnapGuide[] = [];
  if (!index) return { dx: 0, dy: 0, guides };
  const dx = snapAxis(index, 'x', movingRect.x, movingRect.w, threshold, guides, limits?.x);
  const dy = snapAxis(index, 'y', movingRect.y, movingRect.h, threshold, guides, limits?.y);
  return { dx, dy, guides };
}

export function snapEdge(index: SnapIndex | null, x: number, threshold: number, limits?: SnapRange, axis: Axis = 'x'):
{ dx: number; guide?: SnapGuide } {
  const hit = index ? nearest(index[axis].coordinates, x, threshold, limits) : -1;
  if (!index || hit === -1) return { dx: 0 };
  const snapped = guide(index, axis, hit);
  return { dx: snapped.at - x, guide: snapped };
}
