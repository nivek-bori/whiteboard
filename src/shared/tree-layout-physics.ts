import type { Rect } from './geometry';
import type { LayoutNode } from './tree-layout';

const REPULSION_RANGE = 150;
const GRID_PADDING = 24;
const CELL_SIZE = REPULSION_RANGE + 2 * GRID_PADDING;
const EXACT_LIMIT = 96;
const MAX_CELLS_PER_LABEL = 16;
const MAX_NODES = 2048;
const MAX_EDGES = 8192;
const MAX_WORK = 2_000_000;
const MAX_TICKS = 160;
const MAX_SPEED = 12;
const MAX_ROW_OFFSET = 8;
const DAMPING = 0.78;
const SETTLED_MOTION = 0.05;
const SETTLED_TICKS = 8;
const COORDINATE_PRECISION = 1_000_000;

interface Row {
  top: number;
  height: number;
  members: number[];
  offset: number;
  velocity: number;
  force: number;
  motion: number;
}

interface Body {
  rect: Rect;
  row: Row;
  seedX: number;
  baseY: number;
  halfW: number;
  halfH: number;
  centering: number;
  rowDistance: number;
}

interface Edge {
  parent: number;
  child: number;
  stiffness: number;
}

interface Neighbors {
  xs: Float64Array;
  ys: Float64Array;
  pairs: number[];
  work: number;
}

function internalEdges(nodes: readonly LayoutNode[]) {
  const index = new Map(nodes.map((node, i) => [node, i]));
  const outgoing = new Uint32Array(nodes.length);
  const incoming = new Uint32Array(nodes.length);
  const seenFrom = new Int32Array(nodes.length).fill(-1);
  const edges: Edge[] = [];
  let lookups = 0;
  for (const [parent, node] of nodes.entries()) {
    const children: number[] = [];
    for (const neighbor of node.children) {
      if (++lookups > MAX_EDGES * 2) return;
      const child = index.get(neighbor);
      if (child === undefined || seenFrom[child] === parent) continue;
      if (child === parent || neighbor.rank <= node.rank || edges.length + children.length >= MAX_EDGES) return;
      seenFrom[child] = parent;
      children.push(child);
    }
    children.sort((a, b) => a - b);
    outgoing[parent] = children.length;
    for (const child of children) {
      incoming[child]++;
      edges.push({ parent, child, stiffness: 0 });
    }
  }
  for (const edge of edges) {
    edge.stiffness = 0.022 / Math.sqrt(Math.max(1, outgoing[edge.parent], incoming[edge.child]));
  }
  return { edges, outgoing, lookups };
}

function repel(
  a: number, b: number, bodies: readonly Body[], xs: Float64Array, ys: Float64Array, forces: Float64Array,
) {
  const first = bodies[a];
  const second = bodies[b];
  const dx = xs[b] - xs[a];
  const gapX = Math.max(0, Math.abs(dx) - first.halfW - second.halfW);
  if (gapX >= REPULSION_RANGE) return;
  const dy = ys[b] - ys[a];
  const gapY = Math.max(0, Math.abs(dy) - first.halfH - second.halfH);
  const squared = gapX * gapX + gapY * gapY;
  if (squared >= REPULSION_RANGE ** 2) return;
  if (squared === 0) {
    const push = second.seedX < first.seedX ? -12 : 12;
    forces[a] -= push;
    forces[b] += push;
    return;
  }
  const distance = Math.sqrt(squared);
  const strength = 12 * (1 - distance / REPULSION_RANGE) ** 2 / distance;
  const pushX = Math.sign(dx) * gapX * strength;
  const pushY = Math.sign(dy) * gapY * strength;
  forces[a] -= pushX;
  forces[b] += pushX;
  first.row.force -= pushY;
  second.row.force += pushY;
}

function radiusAlong(body: Body, absX: number, absY: number) {
  return Math.min(absX === 0 ? Infinity : body.halfW / absX, absY === 0 ? Infinity : body.halfH / absY);
}

function pullEdges(
  edges: readonly Edge[], bodies: readonly Body[], xs: Float64Array, ys: Float64Array, forces: Float64Array,
) {
  for (const { parent, child, stiffness } of edges) {
    const dx = xs[child] - xs[parent];
    const dy = ys[child] - ys[parent];
    const length = Math.sqrt(dx * dx + dy * dy);
    if (length === 0) continue;
    const unitX = dx / length;
    const unitY = dy / length;
    const absX = Math.abs(unitX);
    const absY = Math.abs(unitY);
    const parentBody = bodies[parent];
    const childBody = bodies[child];
    const preferred = Math.max(Math.abs(dy), 72 + radiusAlong(parentBody, absX, absY) + radiusAlong(childBody, absX, absY));
    const tension = (length - preferred) * stiffness;
    const pullX = tension * unitX;
    const pullY = tension * unitY;
    forces[parent] += pullX;
    forces[child] -= pullX;
    parentBody.row.force += pullY;
    childBody.row.force -= pullY;
  }
}

/** Extra padding keeps the pair list valid until a label has moved beyond it. */
function gridNeighbors(bodies: readonly Body[], xs: Float64Array, ys: Float64Array, budget: number): Neighbors | undefined {
  const grid = new Map<number, Map<number, number[]>>();
  const cells: { left: number; right: number; top: number; bottom: number }[] = [];
  const large: number[] = [];
  const pairs: number[] = [];
  let work = 0;
  for (const [i, { halfW, halfH }] of bodies.entries()) {
    const xExtent = halfW + CELL_SIZE / 2;
    const yExtent = halfH + CELL_SIZE / 2;
    const left = Math.floor((xs[i] - xExtent) / CELL_SIZE);
    const right = Math.floor((xs[i] + xExtent) / CELL_SIZE);
    const top = Math.floor((ys[i] - yExtent) / CELL_SIZE);
    const bottom = Math.floor((ys[i] + yExtent) / CELL_SIZE);
    if (![left, right, top, bottom].every(Number.isSafeInteger)) return;
    cells.push({ left, right, top, bottom });
    const count = (right - left + 1) * (bottom - top + 1);
    if (count > MAX_CELLS_PER_LABEL) {
      large.push(i);
      continue;
    }
    work += count;
    if (work > budget) return;
    for (let y = top; y <= bottom; y++) {
      let row = grid.get(y);
      if (!row) grid.set(y, row = new Map());
      for (let x = left; x <= right; x++) {
        const members = row.get(x);
        if (members) members.push(i);
        else row.set(x, [i]);
      }
    }
  }

  const seenFrom = new Int32Array(bodies.length).fill(-1);
  const nearby: number[] = [];
  const appendPair = (a: number, b: number) => {
    if (Math.abs(xs[a] - xs[b]) < bodies[a].halfW + bodies[b].halfW + CELL_SIZE
      && Math.abs(ys[a] - ys[b]) < bodies[a].halfH + bodies[b].halfH + CELL_SIZE) pairs.push(a, b);
  };
  let nextLarge = 0;
  for (const [a, { left, right, top, bottom }] of cells.entries()) {
    if (large[nextLarge] === a) {
      nextLarge++;
      work += bodies.length - a - 1;
      if (work > budget) return;
      for (let b = a + 1; b < bodies.length; b++) appendPair(a, b);
      continue;
    }
    nearby.length = 0;
    for (let y = top; y <= bottom; y++) {
      const row = grid.get(y)!;
      for (let x = left; x <= right; x++) {
        const members = row.get(x)!;
        work += members.length;
        if (work > budget) return;
        for (const b of members) {
          if (b <= a || seenFrom[b] === a) continue;
          seenFrom[b] = a;
          nearby.push(b);
        }
      }
    }
    work += large.length - nextLarge + nearby.length;
    if (work > budget) return;
    for (let i = nextLarge; i < large.length; i++) nearby.push(large[i]);
    nearby.sort((a, b) => a - b);
    for (const b of nearby) appendPair(a, b);
  }
  return { xs: xs.slice(), ys: ys.slice(), pairs, work };
}

function needsGridUpdate(neighbors: Neighbors, xs: Float64Array, ys: Float64Array) {
  for (let i = 0; i < xs.length; i++) {
    if (Math.abs(xs[i] - neighbors.xs[i]) > GRID_PADDING || Math.abs(ys[i] - neighbors.ys[i]) > GRID_PADDING) return true;
  }
  return false;
}

function moveRows(rows: readonly Row[]) {
  let minimumOffset = 0;
  let largestMotion = 0;
  for (const [i, row] of rows.entries()) {
    const lower = Math.max(-MAX_ROW_OFFSET, minimumOffset);
    const velocity = DAMPING * (row.velocity + row.force / row.members.length - 0.2 * row.offset);
    const next = i === 0 ? 0 : Math.max(lower, Math.min(MAX_ROW_OFFSET,
      row.offset + Math.max(-MAX_SPEED, Math.min(MAX_SPEED, velocity))));
    row.motion = next - row.offset;
    largestMotion = Math.max(largestMotion, Math.abs(row.motion));
    row.velocity = i === 0 || (next === lower && velocity < 0) || (next === MAX_ROW_OFFSET && velocity > 0)
      ? 0 : row.motion;
    row.offset = next;
    const following = rows[i + 1];
    if (following) {
      // Respect the preceding label height and at least 80% of the normal gap.
      minimumOffset = next - 0.2 * (following.top - row.top - row.height);
    }
  }
  return largestMotion;
}

/** Ordered least-squares projection with the same separation as the ranked seed. */
function moveBodies(
  rows: readonly Row[], bodies: readonly Body[], xs: Float64Array, velocities: Float64Array, forces: Float64Array,
  means: Float64Array, sizes: Uint32Array,
) {
  let largestMotion = 0;
  for (const row of rows) {
    const speedLimit = Math.sqrt(Math.max(0, MAX_SPEED ** 2 - row.motion ** 2));
    let blocks = 0;
    for (const i of row.members) {
      velocities[i] = Math.max(-speedLimit, Math.min(speedLimit, DAMPING * (velocities[i] + forces[i])));
      let mean = xs[i] + velocities[i] - bodies[i].rowDistance;
      let size = 1;
      while (blocks > 0 && means[blocks - 1] > mean) {
        blocks--;
        mean = (means[blocks] * sizes[blocks] + mean * size) / (sizes[blocks] + size);
        size += sizes[blocks];
      }
      means[blocks] = mean;
      sizes[blocks++] = size;
    }
    let member = 0;
    for (let block = 0; block < blocks; block++) {
      for (let count = sizes[block]; count > 0; count--) {
        const i = row.members[member++];
        const target = means[block] + bodies[i].rowDistance;
        const movement = target - xs[i];
        if ((velocities[i] > 0 && movement < velocities[i] - 1e-9)
          || (velocities[i] < 0 && movement > velocities[i] + 1e-9)) velocities[i] = 0;
        largestMotion = Math.max(largestMotion, Math.abs(movement));
        xs[i] = target;
      }
    }
  }
  return largestMotion;
}

/** Relax one already ranked component. Publication restores the seed's exact row tops. */
export function relaxTree(component: readonly LayoutNode[], seed: ReadonlyMap<LayoutNode, Rect>, gap: number): Map<LayoutNode, Rect> {
  const fallback = () => new Map(seed);
  if (component.length < 2 || component.length > MAX_NODES || !Number.isFinite(gap) || gap < 0
    || component.every((node) => node.parents.length <= 1 && node.children.length <= 1)) return fallback();

  const nodes = [...component].sort((a, b) => a.index - b.index);
  const graph = internalEdges(nodes);
  if (!graph?.edges.length) return fallback();
  const { edges, outgoing, lookups } = graph;
  const rankRows = new Map<number, Row>();
  const bodies: Body[] = [];
  let left = Infinity;
  let right = -Infinity;
  for (const [i, node] of nodes.entries()) {
    const rect = seed.get(node);
    if (!rect || ![rect.x, rect.y, rect.w, rect.h].every(Number.isFinite) || rect.w < 0 || rect.h < 0) return fallback();
    let row = rankRows.get(node.rank);
    if (!row) {
      row = { top: rect.y, height: 0, members: [], offset: 0, velocity: 0, force: 0, motion: 0 };
      rankRows.set(node.rank, row);
    }
    if (row.top !== rect.y) return fallback();
    row.height = Math.max(row.height, rect.h);
    row.members.push(i);
    left = Math.min(left, rect.x);
    right = Math.max(right, rect.x + rect.w);
    const halfW = rect.w / 2;
    const halfH = rect.h / 2;
    bodies.push({ rect, row, halfW, halfH, seedX: rect.x + halfW, baseY: rect.y + halfH,
      centering: 0.0015 * (1 + 0.15 * Math.min(outgoing[i], 5)), rowDistance: 0 });
  }
  const origin = left / 2 + right / 2;
  if (!Number.isFinite(origin)) return fallback();
  const rows = [...rankRows].sort(([a], [b]) => a - b).map(([, row]) => row);
  let previousBottom = -Infinity;
  for (const { members, height, top } of rows) {
    if (top < previousBottom) return fallback();
    previousBottom = top + height;
    members.sort((a, b) => bodies[a].rect.x - bodies[b].rect.x || a - b);
    let distance = 0;
    for (const i of members) {
      const body = bodies[i];
      body.seedX -= origin;
      body.baseY -= rows[0].top;
      body.rowDistance = distance + body.halfW;
      distance += body.rect.w + gap;
    }
  }

  const xs = Float64Array.from(bodies, (body) => body.seedX);
  const ys = new Float64Array(bodies.length);
  const forces = new Float64Array(bodies.length);
  const velocities = new Float64Array(bodies.length);
  const means = new Float64Array(bodies.length);
  const sizes = new Uint32Array(bodies.length);
  const exact = bodies.length <= EXACT_LIMIT;
  let neighbors: Neighbors | undefined;
  let work = lookups;
  let stable = 0;
  let midpoint = 0;

  for (let tick = 0; tick < MAX_TICKS; tick++) {
    work += bodies.length + edges.length;
    if (work > MAX_WORK) return fallback();
    for (const row of rows) row.force = 0;
    for (let i = 0; i < bodies.length; i++) {
      ys[i] = bodies[i].baseY + bodies[i].row.offset;
      forces[i] = -bodies[i].centering * (xs[i] - midpoint);
    }
    if (exact) {
      work += bodies.length * (bodies.length - 1) / 2;
      if (work > MAX_WORK) return fallback();
      for (let a = 0; a < bodies.length; a++) {
        for (let b = a + 1; b < bodies.length; b++) repel(a, b, bodies, xs, ys, forces);
      }
    } else {
      if (!neighbors || needsGridUpdate(neighbors, xs, ys)) {
        neighbors = gridNeighbors(bodies, xs, ys, MAX_WORK - work);
        if (!neighbors) return fallback();
        work += neighbors.work;
      }
      const { pairs } = neighbors;
      work += pairs.length / 2;
      if (work > MAX_WORK) return fallback();
      for (let i = 0; i < pairs.length; i += 2) repel(pairs[i], pairs[i + 1], bodies, xs, ys, forces);
    }
    pullEdges(edges, bodies, xs, ys, forces);
    const yMotion = moveRows(rows);
    const xMotion = moveBodies(rows, bodies, xs, velocities, forces, means, sizes);
    left = Infinity;
    right = -Infinity;
    for (let i = 0; i < bodies.length; i++) {
      left = Math.min(left, xs[i] - bodies[i].halfW);
      right = Math.max(right, xs[i] + bodies[i].halfW);
    }
    midpoint = left / 2 + right / 2;
    if (!Number.isFinite(midpoint) || !Number.isFinite(yMotion)) return fallback();
    stable = Math.sqrt(xMotion * xMotion + yMotion * yMotion) < SETTLED_MOTION ? stable + 1 : 0;
    if (stable >= SETTLED_TICKS) break;
  }

  const positions = new Map<LayoutNode, Rect>();
  for (const { members } of rows) {
    let previousRight = -Infinity;
    for (const i of members) {
      const { rect, halfW } = bodies[i];
      const rounded = Math.round((origin + (xs[i] - midpoint) - halfW) * COORDINATE_PRECISION) / COORDINATE_PRECISION;
      // A round-off at a tight gap must never move a label into that gap.
      const minimum = previousRight + gap;
      const x = rounded >= minimum && rounded - previousRight >= gap ? rounded
        : Math.ceil(minimum * COORDINATE_PRECISION + 1) / COORDINATE_PRECISION;
      if (!Number.isFinite(x) || !Number.isFinite(x + rect.w) || x < minimum || x - previousRight < gap) return fallback();
      positions.set(nodes[i], { ...rect, x });
      previousRight = x + rect.w;
    }
  }
  return positions;
}
