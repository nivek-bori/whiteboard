import { clipArrowShaft, segmentIntersectsRect, type Point, type Rect } from './geometry';

export interface LayoutBox extends Rect { id: string }
export interface LayoutEdge { from: string; to: string; mode: 'tree' | 'graph' }
export interface LayoutOrder { id: string; members: readonly string[] }
interface OrderPair { list: string; left: string; right: string }

export const LAYOUT_STEP = 1 / 120;
const LIMIT = 1e6;
const PAD = 4;
const EPS = 0.00001;
const RESPONSE_RATE = 2.5;
const compareIds = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

export function reorderLayoutLists(
  lists: readonly LayoutOrder[], centers: ReadonlyMap<string, number>, held: ReadonlySet<string>, hysteresis = 8,
): LayoutOrder[] {
  return lists.map(list => {
    const selected = list.members.filter(id => held.has(id) && centers.has(id));
    if (!selected.length) return list;
    const untouched = list.members.filter(id => !selected.includes(id));
    selected.sort((a, b) => centers.get(a)! - centers.get(b)! || list.members.indexOf(a) - list.members.indexOf(b));
    const mid = (selected.length - 1) / 2;
    const center = (centers.get(selected[Math.floor(mid)])! + centers.get(selected[Math.ceil(mid)])!) / 2;
    const former = list.members.indexOf(selected[Math.floor(mid)]);
    let best = 0;
    let bestCost = Infinity;
    for (let slot = 0; slot <= untouched.length; slot += 1) {
      let cost = Math.abs(slot - former) / (list.members.length + 1);
      for (const [index, id] of untouched.entries()) {
        const sibling = centers.get(id);
        const movedPast = sibling !== undefined && Math.abs(sibling - center) > hysteresis;
        const preferredLeft = movedPast ? sibling < center : list.members.indexOf(id) < former;
        if (preferredLeft !== (index < slot)) cost += 1;
      }
      if (cost < bestCost) {
        bestCost = cost;
        best = slot;
      }
    }
    return { ...list, members: [...untouched.slice(0, best), ...selected, ...untouched.slice(best)] };
  });
}

export function layoutOrderPairs(lists: readonly LayoutOrder[], reordered: ReadonlySet<string> = new Set()) {
  const pairs = lists.flatMap(({ id, members }) => members.slice(1).map((right, i) => ({ list: id, left: members[i], right })));
  const priority = ({ left, right }: OrderPair) => Number(reordered.has(left) || reordered.has(right));
  pairs.sort((a, b) => priority(b) - priority(a) || compareIds(a.list, b.list)
    || compareIds(a.left, b.left) || compareIds(a.right, b.right));
  const successors = new Map<string, string[]>();
  const accepted: OrderPair[] = [];
  const omitted: OrderPair[] = [];
  for (const pair of pairs) {
    const queue = [pair.right];
    const seen = new Set(queue);
    for (let i = 0; i < queue.length && !seen.has(pair.left); i += 1) {
      for (const next of successors.get(queue[i]) ?? []) {
        if (!seen.has(next)) {
          seen.add(next);
          queue.push(next);
        }
      }
    }
    if (seen.has(pair.left)) omitted.push(pair);
    else {
      const next = successors.get(pair.left) ?? [];
      next.push(pair.right);
      successors.set(pair.left, next);
      accepted.push(pair);
    }
  }
  return { accepted, omitted };
}

export function straightContact(start: Point, end: Point, obstacle: Rect, padding = PAD) {
  if (!segmentIntersectsRect(start, end, obstacle, padding)) return;
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const length = Math.hypot(dx, dy);
  let enter = 0;
  let exit = 1;
  for (const [startAxis, delta, min, max] of [
    [start.x, dx, obstacle.x - padding, obstacle.x + obstacle.w + padding],
    [start.y, dy, obstacle.y - padding, obstacle.y + obstacle.h + padding],
  ]) {
    if (delta === 0) continue;
    const a = (min - startAxis) / delta;
    const b = (max - startAxis) / delta;
    enter = Math.max(enter, Math.min(a, b));
    exit = Math.min(exit, Math.max(a, b));
  }
  const cx = obstacle.x + obstacle.w / 2 - start.x;
  const cy = obstacle.y + obstacle.h / 2 - start.y;
  const t = length ? clamp((cx * dx + cy * dy) / (length * length), enter, exit) : 0.5;
  const axes: Point[] = [];
  if (length) axes.push({ x: -dy / length, y: dx / length });
  if (enter === 0 || exit === 1) axes.push({ x: 1, y: 0 }, { x: 0, y: 1 });
  let depth = Infinity;
  let normal = axes[0];
  for (const axis of axes) {
    const half = Math.abs(axis.x) * (obstacle.w / 2 + padding) + Math.abs(axis.y) * (obstacle.h / 2 + padding);
    const center = cx * axis.x + cy * axis.y;
    const span = dx * axis.x + dy * axis.y;
    const positive = Math.max(0, span) + half - center;
    const negative = center + half - Math.min(0, span);
    if (Math.min(positive, negative) >= depth) continue;
    depth = Math.min(positive, negative);
    normal = positive <= negative ? axis : { x: -axis.x, y: -axis.y };
  }
  return { t, normal, depth: Math.max(0, depth) };
}

interface Body extends Point {
  id: string;
  w: number;
  h: number;
  vx: number;
  vy: number;
  fx: number;
  fy: number;
  anchor: Point;
  pin?: Point;
}
interface Edge {
  from: Body;
  to: Body;
  mode: LayoutEdge['mode'];
}

function rect(body: Body): LayoutBox {
  const { id, w, h, anchor } = body;
  const x = body.x === anchor.x + w / 2 ? anchor.x : body.x - w / 2;
  const y = body.y === anchor.y + h / 2 ? anchor.y : body.y - h / 2;
  return { id, x, y, w, h };
}

function penetration(a: Body, b: Body, x = a.x, y = a.y) {
  return Math.min((a.w + b.w) / 2 + PAD - Math.abs(x - b.x),
    (a.h + b.h) / 2 + PAD - Math.abs(y - b.y));
}

function overlap(a: Body, b: Body) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const xDepth = (a.w + b.w) / 2 + PAD - Math.abs(dx);
  const yDepth = (a.h + b.h) / 2 + PAD - Math.abs(dy);
  if (xDepth <= EPS || yDepth <= EPS) return;
  const axis: 'x' | 'y' = xDepth <= yDepth ? 'x' : 'y';
  const sign = Math.sign(axis === 'x' ? dx : dy) || compareIds(b.id, a.id);
  return { axis, sign, depth: Math.min(xDepth, yDepth) };
}

function nearPairs(bodies: readonly Body[], range: number, visit: (a: Body, b: Body) => void) {
  const ordered = [...bodies].sort((a, b) => a.x - a.w / 2 - (b.x - b.w / 2) || compareIds(a.id, b.id));
  for (let i = 0; i < ordered.length; i += 1) {
    const a = ordered[i];
    for (let j = i + 1; j < ordered.length; j += 1) {
      const b = ordered[j];
      if (b.x - b.w / 2 > a.x + a.w / 2 + range) break;
      if (Math.abs(b.y - a.y) <= (a.h + b.h) / 2 + range) visit(a, b);
    }
  }
}

function pairForce(a: Body, b: Body, x: number, y: number) {
  a.fx += x;
  a.fy += y;
  b.fx -= x;
  b.fy -= y;
}

function move(body: Body, axis: 'x' | 'y', value: number) {
  const half = (axis === 'x' ? body.w : body.h) / 2;
  body[axis] = clamp(value, -LIMIT + half, LIMIT + half);
}

export class LayoutPhysics {
  private readonly nodes: Body[];
  private readonly byId: Map<string, Body>;
  private readonly edges: Edge[];
  private readonly children = new Map<Body, Body[]>();
  private readonly hasGraphEdges: boolean;
  private orders: ReturnType<typeof layoutOrderPairs>;
  private readonly microsteps: number;
  private quietTicks = 36;
  private prepareContacts = true;
  readonly diagnostics = {
    ticks: 0, substeps: 0, candidateContacts: 0, projections: 0, fallbackPlacements: 0, straightContacts: 0,
    pinnedOverlaps: 0, movableOverlaps: 0, maxPenetration: 0, orderConflicts: 0, hierarchyConflicts: 0, maxSubstepMovement: 0,
  };

  constructor(boxes: readonly LayoutBox[], edges: readonly LayoutEdge[], orders: readonly LayoutOrder[] = []) {
    this.nodes = boxes.map(({ id, x, y, w, h }) => ({ id, x: x + w / 2, y: y + h / 2, w, h, vx: 0, vy: 0, fx: 0, fy: 0, anchor: { x, y } }))
      .sort((a, b) => compareIds(a.id, b.id));
    this.byId = new Map(this.nodes.map(body => [body.id, body]));
    this.edges = edges.map(({ from, to, mode }) => ({ from: this.byId.get(from)!, to: this.byId.get(to)!, mode }))
      .sort((a, b) => compareIds(a.from.id, b.from.id) || compareIds(a.to.id, b.to.id));
    this.hasGraphEdges = this.edges.some(edge => edge.mode === 'graph');
    const degree = new Map<Body, number>();
    for (const { from, to, mode } of this.edges) {
      degree.set(from, (degree.get(from) ?? 0) + 1);
      degree.set(to, (degree.get(to) ?? 0) + 1);
      if (mode === 'tree') {
        const siblings = this.children.get(from);
        if (siblings) siblings.push(to);
        else this.children.set(from, [to]);
      }
    }
    const frequency = Math.sqrt(Math.max(1, ...degree.values()) * 320) * RESPONSE_RATE;
    this.microsteps = 2 ** Math.max(0, Math.ceil(Math.log2(LAYOUT_STEP * frequency / 0.5)));
    this.orders = layoutOrderPairs(orders);
  }

  get sleeping() {
    return this.quietTicks >= 36;
  }

  boxes() {
    return this.nodes.map(rect);
  }

  orderConstraints() {
    return this.orders;
  }

  setOrder(lists: readonly LayoutOrder[], reordered: ReadonlySet<string>) {
    this.orders = layoutOrderPairs(lists, reordered);
    this.wake();
  }

  pin(id: string, topLeft: Point, size?: { w: number; h: number }) {
    const body = this.byId.get(id)!;
    if (size) Object.assign(body, size);
    body.anchor = { ...topLeft };
    body.pin = body.anchor;
    body.x = topLeft.x + body.w / 2;
    body.y = topLeft.y + body.h / 2;
    body.vx = 0;
    body.vy = 0;
    this.prepareContacts = true;
    this.wake();
  }

  release() {
    for (const node of this.nodes) delete node.pin;
    this.wake();
  }

  wake() {
    this.quietTicks = 0;
  }

  private integrate(dt: number) {
    for (const body of this.nodes) {
      body.fx = 0;
      body.fy = 0;
    }
    const boxes = this.hasGraphEdges ? this.nodes.map(rect) : [];
    const boxById = new Map(boxes.map(box => [box.id, box]));
    boxes.sort((a, b) => a.x - b.x || compareIds(a.id, b.id));
    for (const { from, to, mode } of this.edges) {
      const dx = to.x - from.x;
      const dy = to.y - from.y;
      if (mode === 'tree') {
        pairForce(from, to, dx * 28, (dy - (from.h + to.h) / 2 - 58) * 115);
        continue;
      }
      const length = Math.hypot(dx, dy);
      const force = 96 * (length - (Math.hypot(from.w, from.h) + Math.hypot(to.w, to.h)) / 2 - 66);
      pairForce(from, to, force * (length ? dx / length : compareIds(to.id, from.id)), force * (length ? dy / length : 0));
      const shaft = clipArrowShaft(boxById.get(from.id)!, boxById.get(to.id)!);
      if (!shaft && length > EPS) continue;
      const start = shaft?.start ?? from;
      const end = shaft?.end ?? to;
      const left = Math.min(start.x, end.x) - PAD;
      const right = Math.max(start.x, end.x) + PAD;
      const top = Math.min(start.y, end.y) - PAD;
      const bottom = Math.max(start.y, end.y) + PAD;
      for (const obstacle of boxes) {
        if (obstacle.x > right) break;
        if (obstacle.x + obstacle.w < left || obstacle.y > bottom || obstacle.y + obstacle.h < top) continue;
        if (obstacle.id === from.id || obstacle.id === to.id) continue;
        const hit = straightContact(start, end, obstacle);
        if (!hit || hit.depth <= EPS) continue;
        this.diagnostics.straightContacts += 1;
        const impulse = Math.min(2200, hit.depth * 120);
        const x = hit.normal.x * impulse;
        const y = hit.normal.y * impulse;
        const blocker = this.byId.get(obstacle.id)!;
        blocker.fx += x;
        blocker.fy += y;
        from.fx -= (1 - hit.t) * x;
        from.fy -= (1 - hit.t) * y;
        to.fx -= hit.t * x;
        to.fy -= hit.t * y;
      }
    }
    for (const [parent, children] of this.children) {
      let left = children[0];
      let right = children[0];
      for (const child of children) {
        if (child.x - child.w / 2 < left.x - left.w / 2) left = child;
        if (child.x + child.w / 2 > right.x + right.w / 2) right = child;
      }
      const force = 90 * (parent.x - (left.x - left.w / 2 + right.x + right.w / 2) / 2);
      parent.fx -= force;
      left.fx += force / 2;
      right.fx += force / 2;
    }
    for (const { left, right } of this.orders.accepted) {
      const a = this.byId.get(left)!;
      const b = this.byId.get(right)!;
      const gap = (a.w + b.w) / 2 + 22 - (b.x - a.x);
      if (gap > 0) pairForce(a, b, -gap * 118, 0);
    }
    const range = 26;
    nearPairs(this.nodes, range, (a, b) => {
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const xGap = Math.sign(dx) * Math.max(0, Math.abs(dx) - (a.w + b.w) / 2);
      const yGap = Math.sign(dy) * Math.max(0, Math.abs(dy) - (a.h + b.h) / 2);
      const gap = Math.hypot(xGap, yGap);
      if (gap <= 0 || gap >= range) return;
      const force = 230 * (1 - gap / range) ** 2 / gap;
      pairForce(a, b, -force * xGap, -force * yGap);
    });
    const responseStep = dt * RESPONSE_RATE;
    for (const body of this.nodes) {
      if (body.pin) continue;
      body.vx = (body.vx + body.fx * responseStep) / (1 + 21 * responseStep);
      body.vy = (body.vy + body.fy * responseStep) / (1 + 21 * responseStep);
      move(body, 'x', body.x + body.vx * responseStep);
      move(body, 'y', body.y + body.vy * responseStep);
    }
  }

  private clearContacts() {
    for (let i = 0; i < 24; i += 1) {
      let projected = false;
      nearPairs(this.nodes, PAD, (a, b) => {
        this.diagnostics.candidateContacts += 1;
        const hit = overlap(a, b);
        if (!hit || (a.pin && b.pin)) return;
        const { axis, sign, depth } = hit;
        const share = a.pin || b.pin ? 1 : 0.5;
        const correction = depth + (i < 6 || share === 1 ? 0 : Math.min(depth * 0.5, 0.5));
        const velocity = axis === 'x' ? 'vx' : 'vy';
        const approach = Math.min(0, (b[velocity] - a[velocity]) * sign) * sign * share;
        if (!a.pin) {
          move(a, axis, a[axis] - sign * correction * share);
          a[velocity] += approach;
        }
        if (!b.pin) {
          move(b, axis, b[axis] + sign * correction * share);
          b[velocity] -= approach;
        }
        projected = true;
        this.diagnostics.projections += 1;
      });
      if (!projected) return;
    }
    let relocated: Set<Body> | undefined;
    for (const body of this.nodes) {
      if (body.pin) continue;
      const nearby = this.nodes.filter(other => other !== body
        && Math.abs(other.x - body.x) < (other.w + body.w) / 2 + 128 + PAD
        && Math.abs(other.y - body.y) < (other.h + body.h) / 2 + 128 + PAD);
      if (!nearby.some(other => penetration(body, other) > EPS)) continue;
      let found: Point | undefined;
      let nearest = Infinity;
      for (const other of nearby) {
        const x = (body.w + other.w) / 2 + PAD;
        const y = (body.h + other.h) / 2 + PAD;
        for (const candidate of [{ x: other.x - x, y: body.y }, { x: other.x + x, y: body.y },
          { x: body.x, y: other.y - y }, { x: body.x, y: other.y + y }]) {
          const distance = Math.abs(candidate.x - body.x) + Math.abs(candidate.y - body.y);
          if (distance >= nearest || distance > 128 || Math.abs(candidate.x - body.w / 2) > LIMIT
            || Math.abs(candidate.y - body.h / 2) > LIMIT) continue;
          if (nearby.some(other => penetration(body, other, candidate.x, candidate.y) > EPS)) continue;
          nearest = distance;
          found = candidate;
        }
      }
      if (!found) continue;
      Object.assign(body, found, { vx: 0, vy: 0 });
      (relocated ??= new Set()).add(body);
      this.diagnostics.fallbackPlacements += 1;
    }
    return relocated;
  }

  private prefer(a: Body, b: Body, axis: 'x' | 'y', min: number) {
    const deficit = min - (b[axis] - a[axis]);
    if (deficit <= EPS || (a.pin && b.pin)) return;
    const startA = a[axis];
    const startB = b[axis];
    const pairDepth = overlap(a, b)?.depth ?? 0;
    const share = a.pin || b.pin ? 1 : 0.5;
    const delta = Math.min(deficit, 0.5) * share;
    const preservesClearance = (body: Body, old: number) => !this.nodes.some(other => {
      if (other === a || other === b) return false;
      const depth = penetration(body, other);
      return depth > EPS && depth > Math.max(0, penetration(body, other,
        axis === 'x' ? old : body.x, axis === 'y' ? old : body.y)) + EPS;
    });
    if (!a.pin) move(a, axis, startA - delta);
    if (!b.pin) move(b, axis, startB + delta);
    if ((overlap(a, b)?.depth ?? 0) > pairDepth + EPS
      || !preservesClearance(a, startA) || !preservesClearance(b, startB)) {
      a[axis] = startA;
      b[axis] = startB;
    }
  }

  tick() {
    if (this.sleeping) return false;
    const dt = LAYOUT_STEP / this.microsteps;
    const responseStep = dt * RESPONSE_RATE;
    let maxMovementSquared = 0;
    const d = this.diagnostics;
    d.ticks += 1;
    if (this.prepareContacts) {
      this.clearContacts();
      this.prepareContacts = false;
    }
    for (let i = 0; i < this.microsteps; i += 1) {
      const previous = this.nodes.map(({ x, y }) => ({ x, y }));
      d.substeps += 1;
      this.integrate(dt);
      const relocated = this.clearContacts();
      for (const { left, right } of this.orders.accepted) {
        this.prefer(this.byId.get(left)!, this.byId.get(right)!, 'x', 1);
      }
      for (const { from, to, mode } of this.edges) {
        if (mode === 'tree') this.prefer(from, to, 'y', (from.h + to.h) / 2 + 12);
      }
      for (const [index, body] of this.nodes.entries()) {
        if (body.pin) continue;
        const { x, y } = previous[index];
        const dx = body.x - x;
        const dy = body.y - y;
        if (!relocated?.has(body)) {
          body.vx = dx / responseStep;
          body.vy = dy / responseStep;
        }
        maxMovementSquared = Math.max(maxMovementSquared, dx ** 2 + dy ** 2);
      }
    }
    d.pinnedOverlaps = 0;
    d.movableOverlaps = 0;
    d.maxPenetration = 0;
    nearPairs(this.nodes, PAD, (a, b) => {
      const hit = overlap(a, b);
      if (!hit) return;
      d.maxPenetration = Math.max(d.maxPenetration, hit.depth);
      if (a.pin && b.pin) d.pinnedOverlaps += 1;
      else d.movableOverlaps += 1;
    });
    d.orderConflicts = this.orders.accepted.filter(({ left, right }) => this.byId.get(right)!.x - this.byId.get(left)!.x < 1 - EPS).length;
    d.hierarchyConflicts = this.edges.filter(({ from, to, mode }) => mode === 'tree'
      && to.y - from.y < (from.h + to.h) / 2 + 12 - EPS).length;
    d.maxSubstepMovement = Math.sqrt(maxMovementSquared);
    const quiet = d.maxSubstepMovement < 0.5 * dt && (!d.movableOverlaps || d.maxSubstepMovement < EPS);
    this.quietTicks = quiet ? this.quietTicks + 1 : 0;
    if (this.sleeping) {
      for (const body of this.nodes) {
        body.vx = 0;
        body.vy = 0;
      }
    }
    return true;
  }
}
