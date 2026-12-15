import { clipArrowShaft, segmentIntersectsRect, TREE_ARROW_CLEARANCE, type ArrowShaft, type Point, type Rect } from './geometry';
import { compactCenters } from './tree-layout-compact';
import { spreadFans, routeScene } from './tree-layout-fan';
import { relaxTree } from './tree-layout-physics';
import { treeLayoutBlend, treeLayoutEngine, treeLayoutSpacing, type TreeLayoutMode } from './tree-layout-mode';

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

/** All components of one tree share the same vertical positions. */
function rankTopsOf(ranked: readonly LayoutNode[], spacing: number) {
  const heights: number[] = [];
  const fanOut: number[] = [];
  for (const node of ranked) {
    const rank = node.rank;
    heights[rank] = Math.max(heights[rank] ?? 0, node.h);
    const extraGap = Math.min(24, Math.max(0, node.children.length - 1) * 4);
    fanOut[rank] = Math.max(fanOut[rank] ?? 0, extraGap);
  }
  const tops = [0];
  for (let rank = 0; rank + 1 < heights.length; rank++) {
    tops.push(tops[rank] + heights[rank] + (EDGE_GAP + fanOut[rank]) * 1.1 * spacing);
  }
  return tops;
}

function positionsOf(ranked: readonly LayoutNode[], centers: Centers, rankTops: readonly number[]): Positions {
  const result: Positions = new Map();
  for (const node of ranked) {
    result.set(node, { x: centers.get(node)! - node.w / 2, y: rankTops[node.rank], w: node.w, h: node.h });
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
function placeRow(row: readonly LayoutNode[], preferred: readonly number[], centers: Map<LayoutNode, number>, gap: number) {
  const blocks: { start: number; count: number; mean: number }[] = [];
  const offsets: number[] = [];
  let left = 0;
  for (const [index, node] of row.entries()) {
    offsets.push(left + node.w / 2);
    left += node.w + gap;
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

function packRow(row: readonly LayoutNode[], centers: Map<LayoutNode, number>, gap: number) {
  const width = row.reduce((sum, node) => sum + node.w, (row.length - 1) * gap);
  let x = -width / 2;
  for (const node of row) {
    centers.set(node, x + node.w / 2);
    x += node.w + gap;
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

function arrangeRows(rows: LayoutNode[][], centers: Map<LayoutNode, number>, down: boolean, short: boolean, gap: number) {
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
    if (short) placeRow(row, row.map((node) => goals.get(node)!), centers, gap);
    else packRow(row, centers, gap);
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

function sweepRows(
  ranked: LayoutNode[], rankTops: readonly number[], initial: Positions, edges: LayoutEdge[],
  short: boolean, gap: number, upwards = false,
) {
  let best = score(initial, edges, short);
  const { left, right } = boundsOf(initial);
  const midpoint = left + (right - left) / 2;
  const centers = new Map(ranked.map((node) => [node, initial.get(node)!.x + node.w / 2 - midpoint]));
  const rows = rowsOf(ranked);
  for (const row of rows) row.sort((a, b) => centers.get(a)! - centers.get(b)!);

  for (let sweep = 0; sweep < SWEEPS; sweep++) {
    arrangeRows(rows, centers, sweep % 2 === Number(upwards), short, gap);
    const candidate = score(positionsOf(ranked, centers, rankTops), edges, short, best.crossings);
    if (improves(candidate, best)) best = candidate;
  }

  return best;
}

function reduceCrossings(
  ranked: LayoutNode[], rankTops: readonly number[], edges: LayoutEdge[], initial: Positions, shortest: Positions, gap: number,
) {
  let best = sweepRows(ranked, rankTops, initial, edges, false, gap);
  const shortCandidate = score(shortest, edges, false, best.crossings);
  if (improves(shortCandidate, best)) best = shortCandidate;

  // Independent seeds avoid committing to one primary-parent forest order.
  // Start with member order and with the busiest nodes inside each rank.
  const rows = rowsOf(ranked);
  const seed = new Map<LayoutNode, number>();
  for (const row of rows) packRow(row, seed, gap);
  const memberOrder = sweepRows(ranked, rankTops, positionsOf(ranked, seed, rankTops), edges, false, gap, true);
  if (improves(memberOrder, best)) best = memberOrder;

  for (const row of rows) {
    row.sort((a, b) => b.children.length - a.children.length || b.parents.length - a.parents.length || a.index - b.index);
    const left: LayoutNode[] = [];
    const right: LayoutNode[] = [];
    for (const [i, node] of row.entries()) (i % 2 ? left : right).push(node);
    packRow([...left.reverse(), ...right], seed, gap);
  }
  const hubsCentered = sweepRows(ranked, rankTops, positionsOf(ranked, seed, rankTops), edges, false, gap);
  if (improves(hubsCentered, best)) best = hubsCentered;

  // Refine with exact shaft intersections where pairwise scoring is small.
  // Every swap preserves the pair's occupied horizontal span, even with
  // unequal widths.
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
        const candidate = score(positionsOf(ranked, centers, rankTops), edges, false, best.crossings);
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
    for (const shift of [-2 * gap, -gap, gap, 2 * gap]) {
      for (const [i, node] of row.entries()) centers.set(node, prior[i] + shift);
      const candidate = score(positionsOf(ranked, centers, rankTops), edges, false, best.crossings);
      if (improves(candidate, best)) {
        best = candidate;
        bestShift = shift;
      }
    }
    for (const [i, node] of row.entries()) centers.set(node, prior[i] + bestShift);
  }
  // Open gaps within a rank when moving it as a whole cannot clear a label.
  for (const shiftStep of [2 * gap, gap]) {
    for (const row of [...rows].reverse()) {
      for (let i = 1; i < row.length; i++) {
        for (const [start, stop, shift] of [[0, i, -shiftStep], [i, row.length, shiftStep]]) {
          for (let j = start; j < stop; j++) centers.set(row[j], centers.get(row[j])! + shift);
          const candidate = score(positionsOf(ranked, centers, rankTops), edges, false, best.crossings);
          if (improves(candidate, best)) best = candidate;
          else for (let j = start; j < stop; j++) centers.set(row[j], centers.get(row[j])! - shift);
        }
      }
    }
  }
  return best.positions;
}

function centeredOnBounds(positions: Positions) {
  const { left, right } = boundsOf(positions);
  const midpoint = left + (right - left) / 2;
  return new Map([...positions].map(([node, rect]) => [node, rect.x + rect.w / 2 - midpoint]));
}

function blendLayouts(
  ranked: LayoutNode[], rankTops: readonly number[], edges: LayoutEdge[],
  compact: Positions, targets: readonly Positions[], blend: number, gap: number,
) {
  const origin = centeredOnBounds(compact);
  const compactBounds = boundsOf(compact);
  const compactWidth = compactBounds.right - compactBounds.left;
  const baseline = score(compact, edges, false);

  function cost(positions: Positions) {
    const centers = centeredOnBounds(positions);
    let movement = 0;
    for (const [node, center] of centers) movement += Math.abs(center - origin.get(node)!);
    const { left, right } = boundsOf(positions);
    const widthCost = Math.max(0, (right - left - compactWidth) / Math.max(gap, compactWidth));
    const compactCost = movement / (positions.size * 2 * gap) + widthCost;
    const traffic = score(positions, edges, false);
    const routingCost = traffic.crossings / Math.max(1, baseline.crossings)
      + 0.35 * traffic.labelHits / Math.max(1, baseline.labelHits)
      + 0.15 * traffic.length / Math.max(1, baseline.length);
    return (1 - blend) * compactCost + blend * routingCost;
  }

  const rows = rowsOf(ranked);
  let best = compact;
  let bestCost = Infinity;
  for (const target of targets) {
    const endpoint = centeredOnBounds(target);
    const preferred = new Map(ranked.map((node) => {
      const x = origin.get(node)!;
      return [node, x + (endpoint.get(node)! - x) * blend];
    }));
    // Try both legal orders. When they disagree, project before scoring so
    // an order change cannot leave boxes on top of each other.
    for (const order of [origin, endpoint]) {
      const centers = new Map<LayoutNode, number>();
      for (const row of rows) {
        row.sort((a, b) => order.get(a)! - order.get(b)!);
        placeRow(row, row.map((node) => preferred.get(node)!), centers, gap);
      }
      const candidate = positionsOf(ranked, centers, rankTops);
      const candidateCost = cost(candidate);
      if (candidateCost < bestCost - 1e-9) {
        best = candidate;
        bestCost = candidateCost;
      }
    }
  }
  return best;
}

/** Scale the free intervals of a chosen row. Labels keep their measured size.
 * Anchor the nearest label to the component's axis, then walk outward in both
 * directions. Neighbour order and every whitespace ratio survive the change.
 */
function spaceComponent(
  ranked: LayoutNode[], positions: Positions, tops: readonly number[], spacing: number,
): Positions {
  const { left, right } = boundsOf(positions);
  const axis = (left + right) / 2;
  const scaled: Positions = new Map();
  for (const row of rowsOf(ranked)) {
    row.sort((a, b) => positions.get(a)!.x - positions.get(b)!.x);
    const rects = row.map(node => positions.get(node)!);
    const xs = rects.map(rect => rect.x);
    const centers = rects.map(rect => rect.x + rect.w / 2);
    let pivot = 0;
    for (let i = 1; i < row.length; i++) {
      if (Math.abs(centers[i] - axis) < Math.abs(centers[pivot] - axis)) pivot = i;
    }
    xs[pivot] += (spacing - 1) * (centers[pivot] - axis);
    for (let i = pivot + 1; i < row.length; i++) {
      const gap = rects[i].x - rects[i - 1].x - rects[i - 1].w;
      xs[i] = xs[i - 1] + rects[i - 1].w + spacing * gap;
    }
    for (let i = pivot - 1; i >= 0; i--) {
      const gap = rects[i + 1].x - rects[i].x - rects[i].w;
      xs[i] = xs[i + 1] - rects[i].w - spacing * gap;
    }
    row.forEach((node, i) => scaled.set(node, { ...rects[i], x: xs[i], y: tops[node.rank] }));
  }
  return scaled;
}

/** Keep a regularly spaced family readable even when a long edge pulls one
 * of its leaves harder than the others. Both outside nodes stay in place.
 * Only adjust uninterrupted families that were even in the ranked seed. */
function balanceFans(nodes: readonly LayoutNode[], seed: Positions, candidate: Positions) {
  const rows = rowsOf([...nodes]);
  for (const row of rows) row.sort((a, b) => seed.get(a)!.x - seed.get(b)!.x);
  for (const parent of nodes) {
    const children = parent.children.filter(child => child.rank === parent.rank + 1);
    if (children.length < 3 || children.some(child => child.parents.length !== 1)) continue;
    children.sort((a, b) => seed.get(a)!.x - seed.get(b)!.x);
    const row = rows[parent.rank + 1];
    if (row.indexOf(children.at(-1)!) - row.indexOf(children[0]) !== children.length - 1) continue;
    const first = seed.get(children[0])!, next = seed.get(children[1])!;
    const gap = next.x - first.x - first.w;
    if (children.some((node, i) => {
      if (i === 0) return false;
      const prev = seed.get(children[i - 1])!;
      return Math.abs(seed.get(node)!.x - prev.x - prev.w - gap) > 0.01;
    })) continue;
    const start = candidate.get(children[0])!, end = candidate.get(children.at(-1)!)!;
    const open = end.x + end.w - start.x - children.reduce((total, child) => total + child.w, 0);
    const interval = open / (children.length - 1);
    let x = start.x + start.w + interval;
    for (const child of children.slice(1, -1)) {
      candidate.set(child, { ...candidate.get(child)!, x });
      x += child.w + interval;
    }
  }
}

/** Use actual rounded routes to constrain the move toward equilibrium.
 * Fractional steps preserve the order and minimum gaps of both legal states. */
function settleComponent(
  nodes: LayoutNode[], seed: Positions, edges: LayoutEdge[], gap: number, blend: number,
): Positions {
  const relaxed = relaxTree(nodes, seed, gap);
  if (nodes.every(n => Math.abs(relaxed.get(n)!.x - seed.get(n)!.x) < 1e-4)) return seed;
  balanceFans(nodes, seed, relaxed);
  // For very large diagrams keep pairwise route comparison bounded. The
  // same obstacle-aware router still validates every published connector.
  const detailed = edges.length <= 160;
  const cache = { previous: seed, paths: new Map() };
  const baseline = routeScene(seed, edges, cache);
  const bounds = boundsOf(seed);
  const width = Math.max(1, bounds.right - bounds.left);
  const movement = (positions: Positions) => nodes.reduce((sum, node) =>
    sum + Math.abs(positions.get(node)!.x - relaxed.get(node)!.x), 0);
  const initialDistance = movement(seed);
  if (initialDistance < 1e-4) return seed;
  let best = seed;
  let bestCost = 0;
  function consider(candidate: Positions) {
    const routes = routeScene(candidate, edges, cache);
    if (routes.blocked > baseline.blocked || (blend === 1 &&
      (routes.independent > baseline.independent || routes.contacts > baseline.contacts))) return;
    const span = boundsOf(candidate);
    const growth = (span.right - span.left - width) / width;
    const length = (routes.length - baseline.length) / Math.max(gap, baseline.length);
    const bends = (routes.turns - baseline.turns) / Math.max(4, baseline.turns);
    const extraCrossings = routes.independent - baseline.independent;
    const extraContacts = routes.contacts - baseline.contacts;
    const progress = 1 - movement(candidate) / initialDistance;
    const cost = (1 - blend) * 0.65 * growth + (0.25 + 0.35 * blend) * length
      + (0.08 + 0.32 * blend) * extraCrossings + 0.025 * extraContacts + 0.045 * bends
      - 0.23 * progress;
    if (cost < bestCost - 1e-6) {
      best = candidate;
      bestCost = cost;
    }
  }
  consider(relaxed);
  if (best === relaxed || !detailed) return best;

  // A long skip-level edge can make a single whole-layout move undesirable.
  // Accept compatible rows separately. The other rows keep their best pose.
  const rows = rowsOf(nodes).map(row => ({
    row, shift: row.reduce((sum, n) => sum + Math.abs(seed.get(n)!.x - relaxed.get(n)!.x), 0),
  })).sort((a, b) => b.shift - a.shift);
  for (const { row, shift } of rows.slice(0, 24)) {
    if (shift < 0.01) break;
    const next = new Map(best);
    for (const node of row) next.set(node, relaxed.get(node)!);
    consider(next);
  }
  for (const fraction of [0.5, 0.2]) {
    const trial = new Map(best);
    for (const node of nodes) {
      const rect = best.get(node)!;
      trial.set(node, { ...rect, x: rect.x + (relaxed.get(node)!.x - rect.x) * fraction });
    }
    consider(trial);
  }
  return best;
}

export function arrangeTree(ranked: readonly LayoutNode[], anchor: Point, mode: TreeLayoutMode): Rect[] {
  const result: Rect[] = [];
  const spacing = treeLayoutSpacing(mode);
  const gap = NODE_GAP;
  const componentGap = COMPONENT_GAP * spacing;
  const rankTops = rankTopsOf(ranked, 1);
  const spacedTops = spacing === 1 ? rankTops : rankTopsOf(ranked, spacing);
  const blend = treeLayoutBlend(mode);
  let nextX = 0;
  for (const component of componentsOf(ranked)) {
    const compact = positionsOf(component, compactCenters(component, gap), rankTops);
    let positions = compact;
    // A chain or singleton has no horizontal ordering choices.
    if (component.at(-1)!.rank < component.length - 1) {
      const edges: LayoutEdge[] = [];
      for (const node of component) {
        for (const child of node.children) edges.push([node, child]);
      }
      if (blend > 0) {
        const shortest = sweepRows(component, rankTops, compact, edges, true, gap).positions;
        const crossings = reduceCrossings(component, rankTops, edges, compact, shortest, gap);
        positions = blend === 1 ? crossings
          : blendLayouts(component, rankTops, edges, compact, [shortest, crossings], blend, gap);
      }
      positions = spreadFans(component, positions, edges, gap, blend);
      if (treeLayoutEngine(mode) === 'physics') {
        positions = settleComponent(component, positions, edges, gap, blend);
      }
    }
    if (spacing !== 1) positions = spaceComponent(component, positions, spacedTops, spacing);
    const { left, right } = boundsOf(positions);
    for (const [node, rect] of positions) result[node.index] = { ...rect, x: nextX + (rect.x - left) };
    nextX += right - left + componentGap;
  }
  const midpoint = (nextX - componentGap) / 2;
  return result.map(({ x, y, w, h }) => ({ x: anchor.x + x - midpoint, y: anchor.y + y, w, h }));
}
