import { clipArrowShaft, segmentIntersectsRect, TREE_ARROW_CLEARANCE, type ArrowShaft, type Point, type Rect } from './geometry';
import { compactCenters } from './tree-layout-compact';
import type { TreeLayoutMode } from './tree-layout-mode';

export interface LayoutNode {
  index: number;
  rank: number;
  w: number;
  h: number;
  parents: LayoutNode[];
  children: LayoutNode[];
}

type Centers = ReadonlyMap<LayoutNode, number>;
type Positions = Map<LayoutNode, Rect>;
type LayoutEdge = readonly [LayoutNode, LayoutNode];

const NODE_GAP = 63;
const COMPONENT_GAP = 162;
const EDGE_GAP = 72;
const CROSS_RANK_Y_GAP = 27;
const CROSS_RANK_X_PADDING = 9;
const LABEL_PADDING = 4;
const SWEEPS = 8;
const MAX_EXACT_EDGES = 200;
const MAX_LABEL_CHECKS = 20_000;

function componentsOf(ranked: readonly LayoutNode[]) {
  const membership = new Map<LayoutNode, LayoutNode[]>();
  const components: LayoutNode[][] = [];
  for (const node of ranked) {
    if (membership.has(node)) continue;
    const members: LayoutNode[] = [];
    components.push(members);
    const queue = [node];
    membership.set(node, members);
    for (let i = 0; i < queue.length; i++) {
      for (const neighbors of [queue[i].parents, queue[i].children]) {
        for (const neighbor of neighbors) {
          if (membership.has(neighbor)) continue;
          membership.set(neighbor, members);
          queue.push(neighbor);
        }
      }
    }
  }
  for (const node of ranked) membership.get(node)!.push(node);
  return components;
}

/** Range maxima over the horizontal strips defined by the measured rectangles. */
class Skyline {
  private readonly max: Float64Array;
  private readonly floor: Float64Array;

  constructor(private readonly strips: number) {
    this.max = new Float64Array(strips * 4);
    this.floor = new Float64Array(strips * 4);
  }

  bottom(from: number, to: number, index = 1, left = 0, right = this.strips): number {
    if (to <= left || from >= right) return 0;
    if (from <= left && right <= to) return this.max[index];
    const middle = (left + right) >> 1;
    return Math.max(this.floor[index],
      this.bottom(from, to, index * 2, left, middle),
      this.bottom(from, to, index * 2 + 1, middle, right));
  }

  reserve(from: number, to: number, bottom: number, index = 1, left = 0, right = this.strips) {
    if (to <= left || from >= right) return;
    this.max[index] = Math.max(this.max[index], bottom);
    if (from <= left && right <= to) {
      this.floor[index] = Math.max(this.floor[index], bottom);
      return;
    }
    const middle = (left + right) >> 1;
    this.reserve(from, to, bottom, index * 2, left, middle);
    this.reserve(from, to, bottom, index * 2 + 1, middle, right);
  }
}

function compactVertically(ranked: readonly LayoutNode[], centers: Centers): Positions {
  const extents = ranked.map((node) => {
    const x = centers.get(node)! - node.w / 2;
    return { node, x, left: x - CROSS_RANK_X_PADDING, right: x + node.w + CROSS_RANK_X_PADDING };
  });
  const coordinates = [...new Set(extents.flatMap(({ left, right }) => [left, right]))].sort((a, b) => a - b);
  const indices = new Map(coordinates.map((x, i) => [x, i]));
  const skyline = new Skyline(coordinates.length - 1);
  const result: Positions = new Map();
  for (const { node, x, left, right } of extents) {
    const from = indices.get(left)!;
    const to = indices.get(right)!;
    let y = skyline.bottom(from, to);
    for (const parent of node.parents) {
      const rect = result.get(parent)!;
      const fanOut = Math.min(24, Math.max(0, parent.children.length - 1) * 4);
      y = Math.max(y, rect.y + rect.h + EDGE_GAP + fanOut);
    }
    result.set(node, { x, y, w: node.w, h: node.h });
    skyline.reserve(from, to, y + node.h + CROSS_RANK_Y_GAP);
  }
  return result;
}

function boundsOf(positions: Positions) {
  let left = Infinity;
  let right = -Infinity;
  for (const rect of positions.values()) {
    left = Math.min(left, rect.x);
    right = Math.max(right, rect.x + rect.w);
  }
  return { left, right };
}

/** Project preferred centers onto the ordered row with minimum box separation. */
function placeRow(row: readonly LayoutNode[], preferred: readonly number[], centers: Map<LayoutNode, number>) {
  const blocks: { start: number; count: number; mean: number }[] = [];
  const offsets: number[] = [];
  let left = 0;
  for (const [index, node] of row.entries()) {
    offsets.push(left + node.w / 2);
    left += node.w + NODE_GAP;
    const block = { start: index, count: 1, mean: preferred[index] - offsets[index] };
    while (blocks.length > 0 && blocks[blocks.length - 1].mean > block.mean) {
      const previous = blocks.pop()!;
      block.start = previous.start;
      block.mean = (previous.mean * previous.count + block.mean * block.count) / (previous.count + block.count);
      block.count += previous.count;
    }
    blocks.push(block);
  }
  for (const { start, count, mean } of blocks) {
    for (let i = start; i < start + count; i++) centers.set(row[i], offsets[i] + mean);
  }
}

function packRow(row: readonly LayoutNode[], centers: Map<LayoutNode, number>) {
  const width = row.reduce((sum, node) => sum + node.w, (row.length - 1) * NODE_GAP);
  let x = -width / 2;
  for (const node of row) {
    centers.set(node, x + node.w / 2);
    x += node.w + NODE_GAP;
  }
}

function mean(xs: number[]) {
  return xs.reduce((sum, x) => sum + x, 0) / xs.length;
}

function median(xs: number[]) {
  xs.sort((a, b) => a - b);
  const middle = Math.floor(xs.length / 2);
  return xs.length % 2 ? xs[middle] : (xs[middle - 1] + xs[middle]) / 2;
}

function arrangeRows(rows: LayoutNode[][], centers: Map<LayoutNode, number>, down: boolean, short: boolean) {
  const order = down ? rows : [...rows].reverse();
  const goals = new Map<LayoutNode, number>();
  for (const row of order) {
    for (const node of row) {
      const toward = down ? node.parents : node.children;
      const away = down ? node.children : node.parents;
      const neighbors = short ? [...toward, ...away] : toward.length ? toward : away;
      const xs = neighbors.map((neighbor) => centers.get(neighbor)!);
      const x = xs.length ? (short ? median(xs) : mean(xs)) : centers.get(node)!;
      // A small pull toward the component center breaks ties in favor of hubs.
      const centrality = Math.min(0.12, 0.015 * Math.max(0, node.children.length - 1));
      goals.set(node, x * (1 - centrality));
    }
    row.sort((a, b) => goals.get(a)! - goals.get(b)!);
    if (short) placeRow(row, row.map((node) => goals.get(node)!), centers);
    else packRow(row, centers);
  }
}

function cross(a: Point, b: Point, p: Point) {
  return (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
}

function oppositeSigns(a: number, b: number) {
  return (a < 0 && b > 0) || (a > 0 && b < 0);
}

function crossingCount(segments: readonly ArrowShaft[]) {
  let count = 0;
  for (const [i, a] of segments.entries()) {
    for (let j = 0; j < i; j++) {
      const b = segments[j];
      // Arrows always descend, so disjoint vertical ranges cannot cross.
      if (a.start.y >= b.end.y || b.start.y >= a.end.y) continue;
      if (oppositeSigns(cross(a.start, a.end, b.start), cross(a.start, a.end, b.end))
        && oppositeSigns(cross(b.start, b.end, a.start), cross(b.start, b.end, a.end))) count++;
    }
  }
  return count;
}

/** Count inversions between edges sharing the same pair of ranks in O(E log E). */
function rankCrossings(edges: readonly LayoutEdge[], positions: Positions) {
  const bands = new Map<string, [number, number][]>();
  for (const [parent, child] of edges) {
    const key = `${parent.rank}:${child.rank}`;
    const pairs = bands.get(key) ?? [];
    pairs.push([positions.get(parent)!.x, positions.get(child)!.x]);
    bands.set(key, pairs);
  }
  let crossings = 0;
  for (const pairs of bands.values()) {
    pairs.sort(([a, b], [c, d]) => a - c || b - d);
    const targets = [...new Set(pairs.map(([, x]) => x))].sort((a, b) => a - b);
    const indexByTarget = new Map(targets.map((x, i) => [x, i + 1]));
    const counts = new Uint32Array(targets.length + 1);
    for (const [index, [, target]] of pairs.entries()) {
      const column = indexByTarget.get(target)!;
      let toLeft = 0;
      for (let i = column; i > 0; i -= i & -i) toLeft += counts[i];
      crossings += index - toLeft;
      for (let i = column; i < counts.length; i += i & -i) counts[i]++;
    }
  }
  return crossings;
}

interface ScoredLayout {
  positions: Positions;
  crossings: number;
  labelHits: number;
  length: number;
}

function score(positions: Positions, edges: readonly LayoutEdge[], short: boolean, maxCrossings = Infinity): ScoredLayout {
  const segments: (ArrowShaft & { source: Rect; target: Rect })[] = [];
  let length = 0;
  for (const [parent, child] of edges) {
    const source = positions.get(parent)!;
    const target = positions.get(child)!;
    const segment = clipArrowShaft(source, target, TREE_ARROW_CLEARANCE, TREE_ARROW_CLEARANCE);
    if (!segment) continue;
    const { start, end } = segment;
    segments.push({ start, end, source, target });
    length += Math.hypot(end.x - start.x, end.y - start.y);
  }
  const crossings = short ? 0 : edges.length <= MAX_EXACT_EDGES
    ? crossingCount(segments) : rankCrossings(edges, positions);
  let labelHits = 0;
  if (!short && crossings <= maxCrossings && positions.size * edges.length <= MAX_LABEL_CHECKS) {
    for (const { start, end, source, target } of segments) {
      for (const label of positions.values()) {
        if (label === source || label === target || !segmentIntersectsRect(start, end, label, LABEL_PADDING)) continue;
        labelHits += segmentIntersectsRect(start, end, label) ? 2 : 1;
      }
    }
  }
  return { positions, length, crossings, labelHits };
}

function improves(candidate: ScoredLayout, current: ScoredLayout) {
  if (candidate.crossings !== current.crossings) return candidate.crossings < current.crossings;
  if (candidate.labelHits !== current.labelHits) return candidate.labelHits < current.labelHits;
  return candidate.length < current.length - 0.001;
}

function rowsOf(ranked: LayoutNode[]) {
  const rows: LayoutNode[][] = [];
  for (const node of ranked) (rows[node.rank] ??= []).push(node);
  return rows;
}

function sweepRows(ranked: LayoutNode[], initial: Positions, edges: LayoutEdge[], short: boolean, upwards = false) {
  let best = score(initial, edges, short);
  const { left, right } = boundsOf(initial);
  const midpoint = left + (right - left) / 2;
  const centers = new Map(ranked.map((node) => [node, initial.get(node)!.x + node.w / 2 - midpoint]));
  const rows = rowsOf(ranked);
  for (const row of rows) row.sort((a, b) => centers.get(a)! - centers.get(b)!);

  for (let sweep = 0; sweep < SWEEPS; sweep++) {
    arrangeRows(rows, centers, sweep % 2 === Number(upwards), short);
    const candidate = score(compactVertically(ranked, centers), edges, short, best.crossings);
    if (improves(candidate, best)) best = candidate;
  }

  return best;
}

function reduceCrossings(ranked: LayoutNode[], edges: LayoutEdge[], initial: Positions, shortest: Positions) {
  let best = sweepRows(ranked, initial, edges, false);
  const shortCandidate = score(shortest, edges, false, best.crossings);
  if (improves(shortCandidate, best)) best = shortCandidate;

  // Independent seeds avoid committing to one primary-parent forest order.
  // Start with member order and with the busiest nodes inside each rank.
  const rows = rowsOf(ranked);
  const seed = new Map<LayoutNode, number>();
  for (const row of rows) packRow(row, seed);
  const memberOrder = sweepRows(ranked, compactVertically(ranked, seed), edges, false, true);
  if (improves(memberOrder, best)) best = memberOrder;

  for (const row of rows) {
    row.sort((a, b) => b.children.length - a.children.length || b.parents.length - a.parents.length || a.index - b.index);
    const left: LayoutNode[] = [];
    const right: LayoutNode[] = [];
    for (const [i, node] of row.entries()) (i % 2 ? left : right).push(node);
    packRow([...left.reverse(), ...right], seed);
  }
  const hubsCentered = sweepRows(ranked, compactVertically(ranked, seed), edges, false);
  if (improves(hubsCentered, best)) best = hubsCentered;

  // Refine with exact shaft intersections where pairwise scoring is small.
  // Every swap preserves the pair's occupied horizontal span, even with
  // unequal widths. Recomputing vertical positions accounts for interleaving.
  if (edges.length > MAX_EXACT_EDGES || ranked.length * edges.length ** 2 > 1_600_000) return best.positions;
  const centers = new Map(ranked.map((node) => [node, best.positions.get(node)!.x + node.w / 2]));
  for (const row of rows) row.sort((a, b) => centers.get(a)! - centers.get(b)!);
  for (let pass = 0; pass < 2; pass++) {
    const down = pass === 0;
    for (const row of down ? rows : [...rows].reverse()) {
      for (let offset = 1; offset < row.length; offset++) {
        const i = down ? offset : row.length - offset;
        const a = row[i - 1];
        const b = row[i];
        const ax = centers.get(a)!;
        const bx = centers.get(b)!;
        const shift = (a.w - b.w) / 2;
        centers.set(b, ax - shift);
        centers.set(a, bx - shift);
        const candidate = score(compactVertically(ranked, centers), edges, false, best.crossings);
        if (improves(candidate, best)) {
          best = candidate;
          row[i - 1] = b;
          row[i] = a;
        } else {
          centers.set(a, ax);
          centers.set(b, bx);
        }
      }
    }
  }
  // Translate ranks to give long edges room around intervening nodes.
  for (const row of rows) {
    const prior = row.map((node) => centers.get(node)!);
    let bestShift = 0;
    for (const shift of [-2 * NODE_GAP, -NODE_GAP, NODE_GAP, 2 * NODE_GAP]) {
      for (const [i, node] of row.entries()) centers.set(node, prior[i] + shift);
      const candidate = score(compactVertically(ranked, centers), edges, false, best.crossings);
      if (improves(candidate, best)) {
        best = candidate;
        bestShift = shift;
      }
    }
    for (const [i, node] of row.entries()) centers.set(node, prior[i] + bestShift);
  }
  // Open gaps within a rank when moving it as a whole cannot clear a label.
  for (const gap of [2 * NODE_GAP, NODE_GAP]) {
    for (const row of [...rows].reverse()) {
      for (let i = 1; i < row.length; i++) {
        for (const [start, stop, shift] of [[0, i, -gap], [i, row.length, gap]]) {
          for (let j = start; j < stop; j++) centers.set(row[j], centers.get(row[j])! + shift);
          const candidate = score(compactVertically(ranked, centers), edges, false, best.crossings);
          if (improves(candidate, best)) best = candidate;
          else for (let j = start; j < stop; j++) centers.set(row[j], centers.get(row[j])! - shift);
        }
      }
    }
  }
  return best.positions;
}

export function arrangeTree(ranked: readonly LayoutNode[], anchor: Point, mode: TreeLayoutMode): Rect[] {
  const result: Rect[] = [];
  let nextX = 0;
  for (const component of componentsOf(ranked)) {
    let positions = compactVertically(component, compactCenters(component, NODE_GAP));
    // A chain or singleton has no ordering choices and already has minimum edge gaps.
    if (mode !== 'compact' && component.at(-1)!.rank < component.length - 1) {
      const edges: LayoutEdge[] = [];
      for (const node of component) {
        for (const child of node.children) edges.push([node, child]);
      }
      const shortest = sweepRows(component, positions, edges, true).positions;
      positions = mode === 'short' ? shortest : reduceCrossings(component, edges, positions, shortest);
    }
    const { left, right } = boundsOf(positions);
    for (const [node, rect] of positions) result[node.index] = { ...rect, x: nextX + (rect.x - left) };
    nextX += right - left + COMPONENT_GAP;
  }
  const midpoint = (nextX - COMPONENT_GAP) / 2;
  return result.map(({ x, y, w, h }) => ({ x: anchor.x + x - midpoint, y: anchor.y + y, w, h }));
}
