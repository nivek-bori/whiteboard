import { createArrowRouter } from './arrow-routing';
import {
  arrowStrokeWidth, clipArrowShaft, shaftSegments, TREE_ARROW_CLEARANCE, type ArrowGeometry, type Point, type Rect,
} from './geometry';
import type { LayoutNode } from './tree-layout';

type Positions = Map<LayoutNode, Rect>;
type Edge = readonly [LayoutNode, LayoutNode];
type Segment = readonly [Point, Point];

interface Slot {
  left: number;
  right: number;
  nodes: LayoutNode[];
  used: number;
}

const MAX_ROUTED_EDGES = 160;
const ROUTE_BUDGET = 6_000;
const EPSILON = 1e-6;
const rightOf = (rect: Rect) => rect.x + rect.w;
const centerOf = (rect: Rect) => rect.x + rect.w / 2;

function openSlots(boxes: readonly Rect[], left: number, right: number, gap: number): Slot[] {
  const slots: Slot[] = [];
  let start = left;
  for (const box of boxes) {
    const end = Math.min(right, box.x - gap);
    if (end > start) slots.push({ left: start, right: end, nodes: [], used: 0 });
    start = Math.max(start, rightOf(box) + gap);
  }
  if (right > start) slots.push({ left: start, right, nodes: [], used: 0 });
  return slots;
}

function placeFamily(
  movable: readonly LayoutNode[], slots: Slot[], preferred: Positions, parent: Rect, childRow: Rect, gap: number,
  angleWeight: number,
) {
  const origin = centerOf(parent);
  const rise = Math.max(1, childRow.y - parent.y - parent.h / 2 + childRow.h / 2);
  // Angle is measured from the vertical. Mix its projected spacing with
  // world-space spacing so far-out siblings still have room for their labels.
  const progress = (x: number) => (1 - angleWeight) * x
    + angleWeight * rise * Math.atan2(x - origin, rise);
  const widestFirst = [...movable].sort((a, b) => b.w - a.w || a.index - b.index);
  for (const node of widestFirst) {
    let best: Slot | undefined;
    let bestSize = -Infinity;
    for (const slot of slots) {
      if (slot.right - slot.left < slot.used + node.w - EPSILON) continue;
      const size = (progress(slot.right + gap) - progress(slot.left - gap)) / (slot.nodes.length + 1);
      if (size > bestSize) {
        best = slot;
        bestSize = size;
      }
    }
    if (!best) return;
    best.nodes.push(node);
    best.used += node.w + gap;
  }

  const candidate = new Map(preferred);
  for (const slot of slots) {
    if (slot.nodes.length === 0) continue;
    slot.nodes.sort((a, b) => preferred.get(a)!.x - preferred.get(b)!.x);
    const room = Math.max(0, slot.right - slot.left - slot.used + gap);
    const pad = room / (slot.nodes.length + 1);
    let x = slot.left + pad;
    let remaining = slot.used;
    let previousRight = slot.left - gap;
    for (const node of slot.nodes) {
      remaining -= node.w + gap;
      const rect = preferred.get(node)!;
      const fraction = (x + node.w / 2 - slot.left) / (slot.right - slot.left);
      const target = origin + rise * Math.tan(
        Math.atan2(slot.left - origin, rise) * (1 - fraction) + Math.atan2(slot.right - origin, rise) * fraction,
      ) - node.w / 2;
      const desired = x + (target - x) * angleWeight;
      const nextX = Math.min(slot.right - remaining - node.w - (remaining > 0 ? gap : 0),
        Math.max(previousRight + gap, desired));
      candidate.set(node, { ...rect, x: nextX });
      previousRight = nextX + node.w;
      x += node.w + gap + pad;
    }
  }
  return candidate;
}

function followUnaryChains(
  heads: readonly LayoutNode[], rows: readonly LayoutNode[][], original: Positions, candidate: Positions,
  left: number, right: number, gap: number,
) {
  for (const head of heads) {
    const shift = candidate.get(head)!.x - original.get(head)!.x;
    if (Math.abs(shift) < EPSILON) continue;
    let [child] = head.children;
    while (child) {
      const rect = original.get(child)!;
      const obstacles = rows[child.rank].filter((node) => node !== child).map((node) => candidate.get(node)!)
        .sort((a, b) => a.x - b.x);
      const preferred = rect.x + shift;
      let x = rect.x;
      for (const slot of openSlots(obstacles, left, right, gap)) {
        if (slot.right - slot.left < rect.w - EPSILON) continue;
        const option = Math.min(slot.right - rect.w, Math.max(slot.left, preferred));
        if (Math.abs(option - preferred) < Math.abs(x - preferred)) x = option;
      }
      candidate.set(child, { ...rect, x });
      [child] = child.children;
    }
  }
}

function heading([a, b]: Segment) {
  return Math.atan2(b.x - a.x, b.y - a.y);
}

function segmentContact([a, b]: Segment, [c, d]: Segment) {
  if (Math.max(a.x, b.x) < Math.min(c.x, d.x) || Math.max(c.x, d.x) < Math.min(a.x, b.x)
    || Math.max(a.y, b.y) < Math.min(c.y, d.y) || Math.max(c.y, d.y) < Math.min(a.y, b.y)) return 0;
  const cross = (p: Point, q: Point, r: Point) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  const ac = cross(a, b, c);
  const ad = cross(a, b, d);
  const ca = cross(c, d, a);
  const cb = cross(c, d, b);
  if (ac * ad < -EPSILON && ca * cb < -EPSILON) return 1;
  if (Math.max(Math.abs(ac), Math.abs(ad), Math.abs(ca), Math.abs(cb)) > EPSILON) return 0;
  // Parallel shafts can share a visible run without strictly crossing.
  const axis = Math.abs(a.x - b.x) > Math.abs(a.y - b.y) ? 'x' : 'y';
  const shared = Math.min(Math.max(a[axis], b[axis]), Math.max(c[axis], d[axis]))
    - Math.max(Math.min(a[axis], b[axis]), Math.min(c[axis], d[axis]));
  return shared > EPSILON ? 1 : 0;
}

// A local swap changes only a few routes. Record the full set of visibility
// probes, including rejected segments and chevrons, in one conservative box.
// If neither the old nor new position of any moved label touches it, routing
// would follow exactly the same decisions. Never share this cache with paint.
interface Dependencies {
  left: number; top: number; right: number; bottom: number;
  route: ArrowGeometry | null;
}
interface TrialCache {
  previous: Positions;
  paths: Map<Edge, Dependencies>;
}

function touches(region: Dependencies, rect: Rect) {
  return rect.x <= region.right && rect.x + rect.w >= region.left &&
    rect.y <= region.bottom && rect.y + rect.h >= region.top;
}

export function routeScene(positions: Positions, edges: readonly Edge[], cache?: TrialCache) {
  const changed: Rect[] = [];
  if (cache) {
    for (const [node, rect] of positions) {
      const before = cache.previous.get(node)!;
      if (rect.x !== before.x || rect.y !== before.y) changed.push(before, rect);
    }
    cache.previous = positions;
  }
  let region: Dependencies | undefined;
  const probe = (a: Point, b: Point, padding: number) => {
    if (!region) return;
    region.left = Math.min(region.left, a.x - padding, b.x - padding);
    region.right = Math.max(region.right, a.x + padding, b.x + padding);
    region.top = Math.min(region.top, a.y - padding, b.y - padding);
    region.bottom = Math.max(region.bottom, a.y + padding, b.y + padding);
  };
  const endpoints = new Map([...positions].map(([node, rect]) => [node, { id: String(node.index), rect }]));
  const membership = new Map([...endpoints.values()].map(({ id }) => [id, 'tree']));
  // Include the same stroke floor and selection halo used by the canvas.
  const router = createArrowRouter([...endpoints.values()], membership, {
    strokeRadius: (arrowStrokeWidth(1) + 3) / 2,
    minimumArm: 3, onProbe: cache ? probe : undefined,
  });

  const departures = new Map<LayoutNode, Map<LayoutNode, Segment>>();
  const detailed = edges.length <= MAX_ROUTED_EDGES;
  const routes: { parent: LayoutNode; child: LayoutNode; segments: readonly Segment[]; bounds: Rect }[] = [];
  let blocked = 0;
  let contacts = 0;
  const crossed = new Set<LayoutNode>();
  let independent = 0;
  let turns = 0;
  let detour = 0;
  let length = 0;
  for (const edge of edges) {
    const [parent, child] = edge;
    const source = endpoints.get(parent)!;
    const target = endpoints.get(child)!;
    const cached = cache?.paths.get(edge);
    let route: ArrowGeometry | null;
    if (cached && !changed.some(rect => touches(cached, rect))) {
      route = cached.route;
    } else if (cache) {
      const a = source.rect, b = target.rect;
      region = {
        left: Math.min(a.x, b.x), top: Math.min(a.y, b.y),
        right: Math.max(rightOf(a), rightOf(b)), bottom: Math.max(a.y + a.h, b.y + b.h),
        route: null,
      };
      route = region.route = router.bound(source, target);
      cache.paths.set(edge, region);
    } else route = router.bound(source, target);
    if (!route) {
      blocked++;
      continue;
    }
    const segments = shaftSegments(route);
    const family = departures.get(parent) ?? new Map();
    family.set(child, segments[0]);
    departures.set(parent, family);
    let distance = 0;
    for (const [i, segment] of segments.entries()) {
      const [a, b] = segment;
      distance += Math.hypot(b.x - a.x, b.y - a.y);
      if (i > 0) {
        const turn = heading(segment) - heading(segments[i - 1]);
        turns += Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn)));
      }
    }
    const direct = clipArrowShaft(source.rect, target.rect, TREE_ARROW_CLEARANCE, TREE_ARROW_CLEARANCE);
    length += distance;
    if (direct) detour += Math.max(0, distance - Math.hypot(direct.end.x - direct.start.x, direct.end.y - direct.start.y));
    if (!detailed) continue;
    let minX = route.start.x, maxX = minX, minY = route.start.y, maxY = minY;
    for (const [, point] of segments) {
      minX = Math.min(minX, point.x);
      maxX = Math.max(maxX, point.x);
      minY = Math.min(minY, point.y);
      maxY = Math.max(maxY, point.y);
    }
    for (const previous of routes) {
      const b = previous.bounds;
      if (maxX < b.x || minX > b.x + b.w || maxY < b.y || minY > b.y + b.h) continue;
      if (!segments.some(a => previous.segments.some(b => segmentContact(a, b)))) continue;
      contacts++;
      if (previous.parent !== parent && previous.parent !== child && previous.child !== parent && previous.child !== child) {
        independent++;
        for (const node of [parent, child, previous.parent, previous.child]) crossed.add(node);
      }
    }
    routes.push({ parent, child, segments, bounds: { x: minX, y: minY, w: maxX - minX, h: maxY - minY } });
  }
  return { departures, blocked, contacts, independent, crossed, turns, detour, length };
}

function siblingGaps(rects: readonly Rect[]) {
  return rects.slice(1).map((rect, i) => rect.x - rightOf(rects[i]));
}

function fanCost(
  parent: LayoutNode, children: readonly LayoutNode[], movable: readonly LayoutNode[], positions: Positions, routes: ReturnType<typeof routeScene>,
  gap: number,
) {
  const ordered = [...children].sort((a, b) => positions.get(a)!.x - positions.get(b)!.x);
  const rects = ordered.map((node) => positions.get(node)!);
  const whiteSpace = siblingGaps(rects);
  const average = whiteSpace.reduce((sum, value) => sum + value, 0) / whiteSpace.length;
  const uneven = whiteSpace.reduce((sum, value) => sum + Math.abs(value - average), 0) / whiteSpace.length;
  const left = rects[0].x;
  const right = rightOf(rects.at(-1)!);
  const center = Math.abs((right + left) / 2 - centerOf(positions.get(parent)!)) / (right - left);
  // Branches with descendants reserve a horizontal footprint. A leaf or
  // narrow chain can fill the interval between them without moving a subtree.
  const anchors = rects.filter((_, i) => !movable.includes(ordered[i]));
  const span = Math.max(gap, right - left);
  const outside = anchors.length < 2 ? 0 : movable.reduce((sum, node) => {
    const x = centerOf(positions.get(node)!);
    return sum + Math.max(0, centerOf(anchors[0]) - x, x - centerOf(anchors.at(-1)!));
  }, 0) / span;
  const departures = routes.departures.get(parent);
  let crowding = 0;
  for (const [i, child] of ordered.entries()) {
    const a = departures?.get(child);
    if (!a) continue;
    for (const neighbor of ordered.slice(0, i)) {
      const b = departures?.get(neighbor);
      if (!b) continue;
      const turn = heading(a) - heading(b);
      const angle = Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn)));
      const originGap = Math.hypot(a[0].x - b[0].x, a[0].y - b[0].y);
      crowding += Math.max(0, 1 - angle / 0.22) * Math.max(0, 1 - originGap / 24);
    }
  }
  return 8 * uneven / Math.max(gap, average) + 12 * outside + 3 * center + crowding * 0.45;
}

/** Even gaps are feasible across the full span when no other family occupies it. */
function evenFamily(
  children: readonly LayoutNode[], row: readonly LayoutNode[], positions: Positions,
  gap: number, parent: Rect, flexible: ReadonlySet<LayoutNode>,
) {
  const ordered = [...children].sort((a, b) => positions.get(a)!.x - positions.get(b)!.x);
  const rects = ordered.map(node => positions.get(node)!);
  const left = rects[0].x;
  const right = rightOf(rects.at(-1)!);
  const width = right - left;
  const whites = (width - children.reduce((n, node) => n + node.w, 0)) / (children.length - 1);
  if (whites < gap - EPSILON) return [];
  const family = new Set(children);
  let low = -Infinity, high = Infinity;
  for (const node of row) {
    if (family.has(node)) continue;
    const r = positions.get(node)!;
    if (rightOf(r) <= left) low = Math.max(low, rightOf(r) + gap);
    else if (r.x >= right) high = Math.min(high, r.x - gap - width);
    else return [];
  }
  const orders = [ordered];
  // A strong branch with descendants has a preferred column on the next rank.
  // Assign branches to slots in that order, then fill free slots with leaves.
  const goal = (node: LayoutNode) => node.children.length ? node.children.reduce(
    (sum, child) => sum + centerOf(positions.get(child)!), 0) / node.children.length : centerOf(parent);
  const byChildren = [...ordered].sort((a, b) => goal(a) - goal(b));
  if (byChildren.some((node, i) => node !== ordered[i])) orders.push(byChildren);
  const anchors = ordered.filter(node => !flexible.has(node));
  if (anchors.length >= 2) {
    const free = ordered.filter(node => flexible.has(node));
    // Keep the two structural branches at the boundaries and place the
    // shorter chains in the interior slots in their existing order.
    const interior = ordered.filter(node => node !== anchors[0] && node !== anchors.at(-1));
    orders.push([anchors[0], ...interior, anchors.at(-1)!]);
    if (anchors.length > 2 && free.length >= 2) {
      const middle = Math.ceil(free.length / 2);
      orders.push([anchors[0], ...free.slice(0, middle), ...anchors.slice(1, -1), ...free.slice(middle), anchors.at(-1)!]);
    }
  }
  const candidates: Positions[] = [];
  for (const order of orders) {
    // Compare retaining the original span with a less stretched fan. Shrink
    // whitespace only; never squeeze a label or violate the minimum gap.
    for (const separation of new Set([whites, Math.max(gap, Math.min(whites, 2 * gap))])) {
      const newWidth = width - (whites - separation) * (order.length - 1);
      for (const origin of new Set([(left + right) / 2, centerOf(parent)])) {
        let x = Math.max(low, Math.min(high + width - newWidth, origin - newWidth / 2));
        const candidate = new Map(positions);
        for (const node of order) {
          candidate.set(node, { ...positions.get(node)!, x });
          x += node.w + separation;
        }
        candidates.push(candidate);
      }
    }
  }
  return candidates;
}

// A well-spaced fan can still leave its grandchildren reaching back across
// each other. Try matching the next row to the already-routed parent order.
function refineRows(rows: readonly LayoutNode[][], initial: Positions, edges: readonly Edge[], gap: number, flexible: ReadonlySet<LayoutNode>) {
  let current = initial;
  const cache: TrialCache = { previous: initial, paths: new Map() };
  let best = routeScene(current, edges, cache);
  const quality = (traffic: typeof best) =>
    traffic.contacts + traffic.detour / (gap * 8) + traffic.turns * 0.09 + traffic.length / (gap * 60);
  for (const row of rows.slice(1)) {
    if (row.length < 2 || row.length > 48) continue;
    const ordered = [...row].sort((a, b) => current.get(a)!.x - current.get(b)!.x);
    const original = current;
    const average = (nodes: LayoutNode[]) =>
      nodes.reduce((sum, node) => sum + centerOf(original.get(node)!), 0) / nodes.length;
    const candidates: Positions[] = [];
    for (const childWeight of [0, 0.4]) {
      const key = (node: LayoutNode) => {
        const parentCenter = average(node.parents);
        return node.children.length ? parentCenter + (average(node.children) - parentCenter) * childWeight : parentCenter;
      };
      const matched = [...ordered].sort((a, b) => key(a) - key(b));
      const candidate = new Map(original);
      let left = original.get(ordered[0])!.x;
      for (const [i, node] of matched.entries()) {
        candidate.set(node, { ...original.get(node)!, x: left });
        if (i + 1 < row.length) left += node.w
          + original.get(ordered[i + 1])!.x - rightOf(original.get(ordered[i])!);
      }
      candidates.push(candidate);
    }
    // Reconnect simple vertical chains in the available whitespace, without
    // changing the order or compressing a branching family's sibling gaps.
    const straight = new Map(original);
    for (const [i, node] of ordered.entries()) {
      if (node.parents.length !== 1 || node.parents[0].children.length !== 1) continue;
      const min = i > 0 ? rightOf(straight.get(ordered[i - 1])!) + gap : -Infinity;
      const max = i + 1 < ordered.length ? straight.get(ordered[i + 1])!.x - gap - node.w : Infinity;
      straight.set(node, { ...original.get(node)!, x: Math.min(max, Math.max(min, average(node.parents) - node.w / 2)) });
    }
    candidates.push(straight);
    for (const option of candidates) {
      if (row.every(node => Math.abs(option.get(node)!.x - original.get(node)!.x) < EPSILON)) continue;
      // Keep the interior slots allocated to the short branches of wide fans.
      const parents = new Set(row.flatMap(node => node.parents));
      const disruptsFan = [...parents].some(parent => parent.children.length >= 4 &&
        parent.children.some(child => Math.abs(option.get(child)!.x - original.get(child)!.x) > gap));
      if (disruptsFan) continue;
      const traffic = routeScene(option, edges, cache);
      if (traffic.blocked <= best.blocked && quality(traffic) < quality(best) - EPSILON) {
        current = option;
        best = traffic;
      }
    }
  }
  // Reassign neighbouring slots while keeping the family's whitespace fixed.
  // This can remove crossings a whole-row barycentric sort cannot resolve.
  for (const reverse of [false, true]) {
    for (const row of rows) {
      const order = [...row].sort((a, b) => current.get(a)!.x - current.get(b)!.x);
      for (let step = 1; step < order.length; step++) {
        const i = reverse ? order.length - step : step;
        const a = order[i - 1], b = order[i];
        const shared = a.parents.find(parent => b.parents.includes(parent));
        if (!shared && [...a.parents, ...b.parents].some(parent => parent.children.length >= 4)) continue;
        const family = shared?.children ?? [];
        const anchors = family.filter(node => !flexible.has(node));
        if (anchors.length >= 2 && flexible.has(a) !== flexible.has(b)) {
          const others = family.filter(node => node !== a && node !== b);
          const ax = current.get(a)!.x, bx = current.get(b)!.x;
          // Keep small subtrees inside the span when both outer slots are structural.
          if ((flexible.has(b) && others.every(node => current.get(node)!.x > ax))
            || (flexible.has(a) && others.every(node => current.get(node)!.x < bx))) continue;
        }
        const ar = current.get(a)!, br = current.get(b)!;
        const option = new Map(current);
        option.set(b, { ...br, x: ar.x });
        option.set(a, { ...ar, x: rightOf(br) - ar.w });
        const traffic = routeScene(option, edges, cache);
        if (traffic.blocked <= best.blocked && quality(traffic) < quality(best) - EPSILON) {
          current = option;
          best = traffic;
          [order[i - 1], order[i]] = [b, a];
        }
      }
    }
  }
  // A displaced hub can make all of its departing edges approach from one
  // side. Move it into the free interval above the fan when that opens up
  // the departure angles without adding crossings elsewhere in the diagram.
  for (const row of rows) {
    const ordered = [...row].sort((a,b) => current.get(a)!.x - current.get(b)!.x);
    for (const [i,node] of ordered.entries()) {
      if (node.children.length < 3 || node.parents.some(p => p.children.length >= 4)) continue;
      const children = node.children.map(child => current.get(child)!);
      const midpoint = (Math.min(...children.map(r => r.x)) + Math.max(...children.map(rightOf))) / 2;
      const rect = current.get(node)!;
      const low = i > 0 ? rightOf(current.get(ordered[i-1])!) + gap : -Infinity;
      const high = i+1 < ordered.length ? current.get(ordered[i+1])!.x - gap - node.w : Infinity;
      const goal = Math.max(low, Math.min(high, midpoint - node.w / 2));
      const original = current;
      const score = (x: number, traffic: typeof best) =>
        quality(traffic) + Math.abs(x + node.w / 2 - midpoint) / (gap * 3);
      let incumbent = score(rect.x, best);
      for (const fraction of [1, 0.5]) {
        const x = rect.x + fraction * (goal - rect.x);
        if (Math.abs(x - rect.x) < 1) continue;
        const option = new Map(original);
        option.set(node, { ...rect, x });
        const traffic = routeScene(option, edges, cache);
        const trial = score(x, traffic);
        if (traffic.blocked <= best.blocked && traffic.contacts <= best.contacts && trial < incumbent - EPSILON) {
          current = option;
          incumbent = trial;
          best = traffic;
        }
      }
    }
  }
  // Test small lateral adjustments at the endpoints of actual crossing paths.
  // Restrict movement to open space; moving a whole rank keeps sibling gaps.
  let trials = 0;
  for (const row of rows) {
    const ordered = [...row].sort((a, b) => current.get(a)!.x - current.get(b)!.x);
    const affected = ordered.filter(node => best.crossed.has(node));
    if (!affected.length) continue;
    const groups = [ordered, ...affected.filter(node => !node.parents.some(p => p.children.length >= 4)).map(node => [node])];
    for (const group of groups) {
      const original = current;
      const i = ordered.indexOf(group[0]), j = i + group.length;
      const low = i ? rightOf(original.get(ordered[i - 1])!) + gap - original.get(group[0])!.x : -Infinity;
      const high = j < row.length ? original.get(ordered[j])!.x - gap - rightOf(original.get(group.at(-1)!)!) : Infinity;
      for (const delta of new Set([-gap * 2, -gap / 2, gap / 2, gap * 2].map(dx => Math.min(high, Math.max(low, dx))))) {
        if (Math.abs(delta) < 1) continue;
        if (++trials > 160) return current;
        const option = new Map(original);
        for (const node of group) {
          const rect = original.get(node)!;
          option.set(node, { ...rect, x: rect.x + delta });
        }
        const traffic = routeScene(option, edges, cache);
        if (traffic.blocked <= best.blocked && traffic.independent < best.independent &&
            traffic.contacts <= best.contacts + 1 && traffic.length < best.length * 1.025) {
          current = option;
          best = traffic;
        }
      }
    }
  }
  return current;
}

/** Use empty row space without moving the branches that determine the tree's structure. */
export function spreadFans(ranked: readonly LayoutNode[], initial: Positions, edges: readonly Edge[], gap: number, blend: number) {
  const localScoring = edges.length > MAX_ROUTED_EDGES;
  const rows: LayoutNode[][] = [];
  const flexible = new Set<LayoutNode>();
  for (const node of ranked) (rows[node.rank] ??= []).push(node);
  for (const node of [...ranked].reverse()) {
    if (node.parents.length === 1 && (node.children.length === 0
      || (node.children.length === 1 && flexible.has(node.children[0])))) flexible.add(node);
  }

  let current = initial;
  let traffic: ReturnType<typeof routeScene> | undefined;
  const trials: TrialCache | undefined = localScoring ? undefined : { previous: initial, paths: new Map() };
  let budget = ROUTE_BUDGET;
  // Spend the routing budget first on high fan-out nodes with the most
  // unoccupied sibling space. A large gap late in the tree still gets a turn.
  const priority = (node: LayoutNode) => {
    const rects = node.children.filter(child => child.rank === node.rank + 1)
      .map(child => initial.get(child)!).sort((a, b) => a.x - b.x);
    return rects.length < 3 || rects.length > 64 ? 0 : Math.max(...siblingGaps(rects)) * Math.sqrt(rects.length);
  };
  const parents = ranked.filter(node => node.children.length >= 3)
    .map(node => ({ node, weight: priority(node) })).sort((a, b) => b.weight - a.weight);
  for (const { node: parent } of parents) {
    if (budget <= 0) break;
    const children = parent.children.filter((node) => node.rank === parent.rank + 1);
    if (children.length < 3 || children.length > 64) continue;
    const movable = children.filter((node) => flexible.has(node));
    if (movable.length === 0) continue;
    const rectangles = children.map((node) => current.get(node)!).sort((a, b) => a.x - b.x);
    if (Math.max(...siblingGaps(rectangles)) < 1.4 * gap) continue;
    const left = rectangles[0].x;
    const right = rightOf(rectangles.at(-1)!);
    const slotObstacles = rows[parent.rank + 1].filter((node) => !movable.includes(node))
      .map((node) => current.get(node)!).sort((a, b) => a.x - b.x);
    const anchors = children.filter((node) => !flexible.has(node)).map((node) => current.get(node)!);
    let boardLeft = Infinity, boardRight = -Infinity;
    for (const rect of current.values()) {
      boardLeft = Math.min(boardLeft, rect.x);
      boardRight = Math.max(boardRight, rightOf(rect));
    }
    const candidates: Positions[] = [];
    const bounds = [{ left, right }];
    if (anchors.length > 1) bounds.push({
      left: Math.min(...anchors.map((rect) => rect.x)),
      right: Math.max(...anchors.map(rightOf)),
    });
    for (const span of bounds) {
      for (const angleWeight of [0, 0.25, 0.65]) {
        const slots = openSlots(slotObstacles, span.left, span.right, gap);
        const candidate = placeFamily(movable, slots, current, current.get(parent)!, rectangles[0], gap, angleWeight);
        if (!candidate || movable.every((node) => Math.abs(candidate.get(node)!.x - current.get(node)!.x) < EPSILON)) continue;
        candidates.push(new Map(candidate));
        followUnaryChains(movable, rows, current, candidate, boardLeft, boardRight, gap);
        candidates.push(candidate);
      }
    }
    for (const equal of evenFamily(children, rows[parent.rank + 1], current, gap, current.get(parent)!, flexible)) {
      candidates.push(equal);
      const aligned = new Map(equal);
      followUnaryChains(movable, rows, current, aligned, boardLeft, boardRight, gap);
      candidates.push(aligned);
    }
    if (candidates.length === 0) continue;
    // On larger diagrams score a neighbourhood of routes against the full
    // obstacle index, retaining the same clearance rule for every candidate.
    let sample = edges;
    if (localScoring) {
      const nearby = new Set([parent, ...children, ...children.flatMap(node => node.children)]);
      sample = edges.filter(([a, b]) => nearby.has(a) || nearby.has(b)).slice(0, MAX_ROUTED_EDGES);
    }
    if (!traffic || localScoring) {
      traffic = routeScene(current, sample, trials);
      budget -= sample.length;
    }
    const baseline = traffic;
    const cost = (positions: Positions, routes: typeof baseline) => (
      fanCost(parent, children, movable, positions, routes, gap)
      + (0.13 + 0.26 * blend) * (routes.contacts - baseline.contacts)
      + (0.10 + 0.08 * blend) * (routes.turns - baseline.turns)
      + (routes.detour - baseline.detour) / (gap * 12)
      + (routes.length - baseline.length) / (gap * 75)
    );
    let best = cost(current, baseline);
    const seen = new Set<string>();
    for (const candidate of candidates) {
      if (budget < sample.length) break;
      const key = ranked.map(node => candidate.get(node)!.x.toFixed(3)).join(',');
      if (seen.has(key)) continue;
      seen.add(key);
      budget -= sample.length;
      const routes = routeScene(candidate, sample, trials);
      if (routes.blocked > baseline.blocked) continue;
      const score = cost(candidate, routes);
      if (score < best - EPSILON) {
        best = score;
        current = candidate;
        traffic = routes;
      }
    }
  }
  return current !== initial && !localScoring && ranked.length * edges.length < 14_000 ? refineRows(rows, current, edges, gap, flexible) : current;
}
