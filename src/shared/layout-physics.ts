import { clipArrowShaft, segmentIntersectsRect, type Point, type Rect } from './geometry';
import { ResponseFactor } from './layout-response';

export interface LayoutBox extends Rect { id: string }
export type LayoutSize = Pick<LayoutBox, 'w' | 'h'>;
export interface LayoutEdge { from: string; to: string; mode: 'tree' | 'graph' | 'none' }
export interface LayoutOrder { id: string; members: readonly string[] }
export interface LayoutTopologyEdit {
  readonly affectedIds: ReadonlySet<string>;
  readonly forces: ReadonlyMap<string, Readonly<Point>>;
  readonly orderForces: readonly Readonly<OrderForce>[];
}
interface OrderPair { list: string; left: string; right: string }
interface OrderForce extends OrderPair { x: number }
const orderPairKey = ({ list, left, right }: OrderPair) => JSON.stringify([list, left, right]);

export const LAYOUT_STEP = 1 / 120;
const LIMIT = 1e6;
const PAD = 4;
const EPS = 0.00001;
const RESPONSE_RATE = 2.5;
const DRAG_STIFFNESS = 520;
const DROP_STIFFNESS = 950;
const SIDE_YIELD_PER_TICK = 20;
const RELEASE_RESPONSE_RATE = 1.4;
const TREE_EDGE_STIFFNESS = { x: 28, y: 115 } as const;
const TREE_SPAN_STIFFNESS = 90;
const ORDER_STIFFNESS = 118;
const TREE_RESPONSE_FREQUENCY = 12;
const compareIds = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

export function reorderLayoutLists(
  lists: readonly LayoutOrder[], centers: ReadonlyMap<string, number>, held: ReadonlySet<string>, hysteresis = 8,
  origin?: { lists: ReadonlyMap<string, LayoutOrder>; centers: ReadonlyMap<string, number> },
): LayoutOrder[] {
  return lists.map(list => {
    const selected = list.members.filter(id => held.has(id) && centers.has(id));
    if (!selected.length) return list;
    const untouched = list.members.filter(id => !selected.includes(id));
    selected.sort((a, b) => centers.get(a)! - centers.get(b)! || list.members.indexOf(a) - list.members.indexOf(b));
    const mid = (selected.length - 1) / 2;
    const center = (centers.get(selected[Math.floor(mid)])! + centers.get(selected[Math.ceil(mid)])!) / 2;
    const former = list.members.indexOf(selected[Math.floor(mid)]);
    const start = origin?.lists.get(list.id);
    const startCenters = origin && selected.map(id => origin.centers.get(id)!).sort((a, b) => a - b);
    const startCenter = startCenters && (startCenters[Math.floor(mid)] + startCenters[Math.ceil(mid)]) / 2;
    const startSlot = start?.members.indexOf(selected[Math.floor(mid)]);
    const preferLeft = untouched.map(id => {
      const sibling = centers.get(id);
      if (sibling === undefined || Math.abs(center - sibling) <= hysteresis) return list.members.indexOf(id) < former;
      if (start && startCenter !== undefined && (center > sibling) === (startCenter > sibling)) {
        return start.members.indexOf(id) < startSlot!;
      }
      return sibling < center;
    });
    let best = 0;
    let bestCost = Infinity;
    let mismatches = preferLeft.filter(Boolean).length;
    for (let slot = 0; slot <= untouched.length; slot += 1) {
      const cost = mismatches + Math.abs(slot - former) / (list.members.length + 1);
      if (cost < bestCost) {
        bestCost = cost;
        best = slot;
      }
      mismatches += preferLeft[slot] ? -1 : 1;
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
  manual: boolean;
}
const fixed = (body: Body) => body.manual || !!body.pin;
interface Edge {
  from: Body;
  to: Body;
  mode: LayoutEdge['mode'];
}
interface Drag {
  held: ReadonlySet<string>;
  carried: Set<Body>;
  origins: Map<Body, Point>;
  centers: Map<string, number>;
  orderOrigin: { lists: Map<string, LayoutOrder>; centers: Map<string, number> };
  reorderedLists: Set<string>;
  contacts: Map<Body, Map<Body, { axis: 'x' | 'y'; sign: number }>>;
  sideTravel: Map<Body, number>;
  changed: boolean;
  scope?: LocalEdit;
  orderForces?: ReadonlyMap<string, number>;
  release?: Map<Body, { point: Point; stiffness: number }>;
  graphReturns?: Map<Body, number>;
}
interface LocalEdit {
  groups: Set<Body>;
  secondaryGroups: Set<Body>;
  contacts: Set<Body>;
  origins: Map<Body, Point>;
  forces: Map<Body, Point>;
  orderedNeighbors: ReadonlyMap<Body, readonly Body[]>;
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

function nearPairs(bodies: readonly Body[], range: number, visit: (a: Body, b: Body) => void, ordered = [...bodies]) {
  let vertical = false;
  if (bodies.length > 64) {
    let left = Infinity;
    let top = Infinity;
    let right = -Infinity;
    let bottom = -Infinity;
    for (const { x, y, w, h } of bodies) {
      left = Math.min(left, x - w / 2);
      right = Math.max(right, x + w / 2);
      top = Math.min(top, y - h / 2);
      bottom = Math.max(bottom, y + h / 2);
    }
    vertical = bottom - top > 2 * (right - left);
  }
  if (vertical) {
    ordered.sort((a, b) => (a.y - a.h / 2) - (b.y - b.h / 2) || compareIds(a.id, b.id));
    for (let i = 0; i < ordered.length; i += 1) {
      const a = ordered[i];
      for (let j = i + 1; j < ordered.length; j += 1) {
        const b = ordered[j];
        if (b.y - b.h / 2 > a.y + a.h / 2 + range) break;
        if (Math.abs(b.x - a.x) <= (a.w + b.w) / 2 + range) visit(a, b);
      }
    }
  } else {
    ordered.sort((a, b) => (a.x - a.w / 2) - (b.x - b.w / 2) || compareIds(a.id, b.id));
    for (let i = 0; i < ordered.length; i += 1) {
      const a = ordered[i];
      for (let j = i + 1; j < ordered.length; j += 1) {
        const b = ordered[j];
        if (b.x - b.w / 2 > a.x + a.w / 2 + range) break;
        if (Math.abs(b.y - a.y) <= (a.h + b.h) / 2 + range) visit(a, b);
      }
    }
  }
}

function treeExtremes(children: readonly Body[]): [Body, Body] {
  let left = children[0];
  let right = children[0];
  for (const child of children) {
    if (child.x - child.w / 2 < left.x - left.w / 2) left = child;
    if (child.x + child.w / 2 > right.x + right.w / 2) right = child;
  }
  return [left, right];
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
  private readonly groups: Map<Body, Body>;
  private readonly componentCount: number;
  private readonly graphGroups: Set<Body>;
  private readonly hasGraphEdges: boolean;
  private lists: readonly LayoutOrder[];
  private orders: ReturnType<typeof layoutOrderPairs>;
  private readonly microsteps: number;
  private readonly releaseMicrosteps: number;
  private drag?: Drag;
  private edit?: LocalEdit;
  private quietTicks = 36;
  private prepareContacts = true;
  readonly diagnostics = {
    ticks: 0, substeps: 0, candidateContacts: 0, projections: 0, fallbackPlacements: 0, straightContacts: 0,
    pinnedOverlaps: 0, movableOverlaps: 0, maxPenetration: 0, orderConflicts: 0, hierarchyConflicts: 0, maxSubstepMovement: 0,
  };

  constructor(
    boxes: readonly LayoutBox[], edges: readonly LayoutEdge[], orders: readonly LayoutOrder[] = [],
    topologyEdit?: LayoutTopologyEdit,
  ) {
    const manual = new Set(edges.filter(edge => edge.mode === 'none').flatMap(edge => [edge.from, edge.to]));
    this.nodes = boxes.map(({ id, x, y, w, h }) => ({ id, x: x + w / 2, y: y + h / 2, w, h, vx: 0, vy: 0, fx: 0, fy: 0, anchor: { x, y }, manual: manual.has(id) }))
      .sort((a, b) => compareIds(a.id, b.id));
    this.byId = new Map(this.nodes.map(body => [body.id, body]));
    this.edges = edges.map(({ from, to, mode }) => ({ from: this.byId.get(from)!, to: this.byId.get(to)!, mode }))
      .sort((a, b) => compareIds(a.from.id, b.from.id) || compareIds(a.to.id, b.to.id));
    this.hasGraphEdges = this.edges.some(edge => edge.mode === 'graph');
    const degree = new Map<Body, number>();
    const parents = new Map<Body, Body>();
    const root = (body: Body) => {
      let group = body;
      while (parents.has(group)) group = parents.get(group)!;
      if (group !== body) parents.set(body, group);
      return group;
    };
    for (const { from, to, mode } of this.edges) {
      degree.set(from, (degree.get(from) ?? 0) + 1);
      degree.set(to, (degree.get(to) ?? 0) + 1);
      const parentGroup = root(from);
      const childGroup = root(to);
      if (parentGroup !== childGroup) parents.set(childGroup, parentGroup);
      if (mode === 'tree') {
        const siblings = this.children.get(from);
        if (siblings) siblings.push(to);
        else this.children.set(from, [to]);
      }
    }
    this.groups = new Map(this.nodes.map(body => [body, root(body)]));
    this.componentCount = new Set(this.groups.values()).size;
    this.graphGroups = new Set(this.edges.filter(edge => edge.mode === 'graph').map(edge => this.groups.get(edge.from)!));
    const frequency = Math.sqrt(Math.max(1, ...degree.values()) * 320) * RESPONSE_RATE;
    this.microsteps = 2 ** Math.max(0, Math.ceil(Math.log2(LAYOUT_STEP * frequency / 0.5)));
    this.releaseMicrosteps = 2 ** Math.max(0, Math.ceil(Math.log2(LAYOUT_STEP * frequency * RELEASE_RESPONSE_RATE / 0.5)));
    this.lists = orders;
    this.orders = layoutOrderPairs(orders);
    if (topologyEdit) this.activateEdit(topologyEdit.affectedIds, topologyEdit);
  }

  get sleeping() {
    return this.quietTicks >= 36;
  }

  boxes() {
    return this.nodes.map(rect);
  }

  registerSizes(sizes: ReadonlyMap<string, LayoutSize>) {
    for (const [id, { w, h }] of sizes) {
      const body = this.byId.get(id);
      if (!body || (body.w === w && body.h === h)) continue;
      const { x, y } = rect(body);
      Object.assign(body, { w, h, anchor: { x, y }, x: x + w / 2, y: y + h / 2 });
      this.prepareContacts = true;
    }
  }

  orderConstraints() {
    return this.orders;
  }

  orderLists() {
    return this.lists;
  }

  setOrder(lists: readonly LayoutOrder[], reordered: ReadonlySet<string>) {
    this.lists = lists;
    this.orders = layoutOrderPairs(lists, reordered);
    this.wake();
  }

  beginDrag(selection: ReadonlySet<string>) {
    if (!selection.size) return;
    const held = new Set(selection);
    const carried = new Set([...held].map(id => this.byId.get(id)!));
    for (const body of carried) {
      for (const child of this.children.get(body) ?? []) carried.add(child);
    }
    const centers = new Map(this.nodes.map(body => [body.id, body.x]));
    this.drag = {
      held, carried, origins: new Map(this.nodes.map(body => [body, { x: body.x, y: body.y }])),
      centers: new Map(centers), orderOrigin: { lists: new Map(this.lists.map(list => [list.id, list])), centers },
      reorderedLists: new Set(), contacts: new Map(), sideTravel: new Map(), changed: false,
    };
  }

  pin(id: string, topLeft: Point, size?: LayoutSize) {
    const body = this.byId.get(id)!;
    const drag = this.drag;
    if (drag && !drag.release && drag.held.has(id)) {
      const box = rect(body);
      if (!drag.changed && box.x === topLeft.x && box.y === topLeft.y && (!size || size.w === box.w && size.h === box.h)) {
        body.pin = topLeft;
        return;
      }
      if (!drag.changed) {
        const orderedNeighbors = new Map<Body, Body[]>();
        const groups = this.editGroups(drag.held, orderedNeighbors);
        if (groups.size < this.componentCount) {
          const orderForces: OrderForce[] = [];
          drag.scope = {
            groups, secondaryGroups: new Set(), contacts: new Set(), orderedNeighbors,
            origins: drag.origins, forces: this.captureLayoutForces(orderForces, true),
          };
          drag.orderForces = new Map(orderForces.map(force => [orderPairKey(force), force.x]));
        }
        drag.changed = true;
        this.edit = undefined;
      }
    } else if (size) this.wakeForEdit([id]);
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
    const drag = this.drag;
    if (drag && !drag.changed) {
      for (const id of drag.held) delete this.byId.get(id)!.pin;
      this.drag = undefined;
      return;
    }
    if (drag && !drag.release) {
      this.updateDragOrder();
      const selection = [...drag.held].map(id => this.byId.get(id)!);
      const sources = selection.map(body => drag.origins.get(body)!);
      const graphReturn = this.graphReturnStrengths(drag, selection);
      drag.release = new Map();
      drag.graphReturns = new Map();
      for (const [body, strength] of graphReturn) {
        const group = this.groups.get(body)!;
        drag.graphReturns.set(group, Math.max(drag.graphReturns.get(group) ?? 0, strength));
      }
      for (const [body, point] of drag.origins) {
        if (drag.held.has(body.id)) {
          drag.release.set(body, { point: { x: body.x, y: body.y }, stiffness: DROP_STIFFNESS * (1 - (graphReturn.get(body) ?? 0)) });
        } else if (!drag.carried.has(body)) {
          const distance = Math.min(...sources.map(source => Math.hypot(source.x - point.x, source.y - point.y)));
          const local = 28 + 152 * clamp((distance - 100) / 220, 0, 1);
          const strength = drag.graphReturns.get(this.groups.get(body)!) ?? 0;
          drag.release.set(body, { point, stiffness: local + (DRAG_STIFFNESS - local) * strength });
        }
      }
    }
    for (const node of this.nodes) delete node.pin;
    this.wake();
  }

  private graphReturnStrengths(drag: Drag, selection: readonly Body[]) {
    const strengths = new Map<Body, number>();
    for (const body of selection) {
      const group = this.groups.get(body)!;
      if (!this.graphGroups.has(group)) continue;
      let left = Infinity;
      let right = -Infinity;
      let top = Infinity;
      let bottom = -Infinity;
      for (const [member, { x, y }] of drag.origins) {
        if (this.groups.get(member) !== group || drag.held.has(member.id)) continue;
        left = Math.min(left, x - member.w / 2);
        right = Math.max(right, x + member.w / 2);
        top = Math.min(top, y - member.h / 2);
        bottom = Math.max(bottom, y + member.h / 2);
      }
      if (left === Infinity) continue;
      const origin = drag.origins.get(body)!;
      left = Math.min(left, origin.x - body.w / 2);
      right = Math.max(right, origin.x + body.w / 2);
      top = Math.min(top, origin.y - body.h / 2);
      bottom = Math.max(bottom, origin.y + body.h / 2);
      const outside = Math.hypot(Math.max(0, left - body.x, body.x - right), Math.max(0, top - body.y, body.y - bottom));
      const edgeLength = Math.hypot(body.w, body.h) + 66;
      const band = clamp((outside / edgeLength - 1.5) / 2.5, 0, 1);
      if (band > 0) strengths.set(body, band * band * (3 - 2 * band));
    }
    return strengths;
  }

  wake() {
    this.quietTicks = 0;
  }

  wakeForEdit(ids: Iterable<string>) {
    this.activateEdit(ids);
  }

  captureTopologyEdit(ids: Iterable<string>): LayoutTopologyEdit {
    const affectedIds = new Set(ids);
    const groups = this.editGroups(affectedIds, this.orderedNeighbors());
    for (const body of this.nodes) {
      if (groups.has(this.groups.get(body)!)) affectedIds.add(body.id);
    }
    const orderForces: OrderForce[] = [];
    const forces = new Map([...this.captureLayoutForces(orderForces)].map(([body, force]) => [body.id, force]));
    return { affectedIds, forces, orderForces };
  }

  private orderedNeighbors() {
    const neighbors = new Map<Body, Body[]>();
    const add = (group: Body, neighbor: Body) => {
      const existing = neighbors.get(group);
      if (existing) existing.push(neighbor);
      else neighbors.set(group, [neighbor]);
    };
    for (const { left, right } of this.orders.accepted) {
      const a = this.groups.get(this.byId.get(left)!)!;
      const b = this.groups.get(this.byId.get(right)!)!;
      if (a === b) continue;
      add(a, b);
      add(b, a);
    }
    return neighbors;
  }

  private extendEditGroups(groups: Set<Body>, neighbors: ReadonlyMap<Body, readonly Body[]>) {
    for (const group of groups) {
      for (const neighbor of neighbors.get(group) ?? []) groups.add(neighbor);
    }
  }

  private editGroups(ids: Iterable<string>, neighbors: ReadonlyMap<Body, readonly Body[]>) {
    const groups = new Set<Body>();
    for (const id of ids) {
      const body = this.byId.get(id);
      if (body) groups.add(this.groups.get(body)!);
    }
    this.extendEditGroups(groups, neighbors);
    return groups;
  }

  private captureLayoutForces(orderForces?: OrderForce[], internalOrderOnly = false) {
    for (const body of this.nodes) {
      body.fx = 0;
      body.fy = 0;
    }
    this.applyLayoutForces(undefined, undefined, true, orderForces, internalOrderOnly);
    return new Map(this.nodes.map(body => [body, { x: body.fx, y: body.fy }]));
  }

  private remapLayoutForces(
    previous: LayoutTopologyEdit, neighbors: ReadonlyMap<Body, readonly Body[]>,
  ) {
    const accepted = new Set(this.orders.accepted.map(orderPairKey));
    const removedOrder = new Map<string, number>();
    for (const order of previous.orderForces) {
      if (accepted.has(orderPairKey(order))) continue;
      const { left, right, x } = order;
      removedOrder.set(left, (removedOrder.get(left) ?? 0) + x);
      removedOrder.set(right, (removedOrder.get(right) ?? 0) - x);
    }
    const byGroup = new Map<Body, Body[]>();
    for (const body of this.nodes) {
      const group = this.groups.get(body)!;
      const members = byGroup.get(group);
      if (members) members.push(body);
      else byGroup.set(group, [body]);
    }
    const forces = new Map<Body, Point>();
    for (const group of byGroup.keys()) {
      if (forces.has(group)) continue;
      const related = new Set([group]);
      this.extendEditGroups(related, neighbors);
      const members = [...related].flatMap(member => byGroup.get(member)!);
      let surviving = 0;
      let x = 0;
      let y = 0;
      for (const body of members) {
        const force = previous.forces.get(body.id);
        const adjustedX = (force?.x ?? 0) - (removedOrder.get(body.id) ?? 0);
        if (force) {
          surviving += 1;
          x += adjustedX;
          y += force.y;
        }
        forces.set(body, { x: adjustedX, y: force?.y ?? 0 });
      }
      if (x === 0 && y === 0) continue;
      for (const body of members) {
        if (!previous.forces.has(body.id)) continue;
        const force = forces.get(body)!;
        force.x -= x / surviving;
        force.y -= y / surviving;
      }
    }
    return forces;
  }

  private activateEdit(ids: Iterable<string>, previous?: LayoutTopologyEdit) {
    const orderedNeighbors = this.edit?.orderedNeighbors ?? this.orderedNeighbors();
    const groups = this.editGroups(ids, orderedNeighbors);
    if (groups.size === 0) return;
    this.drag = undefined;
    if (!this.edit) {
      const forces = previous ? this.remapLayoutForces(previous, orderedNeighbors) : this.captureLayoutForces();
      this.edit = {
        groups, secondaryGroups: new Set(), contacts: new Set(), orderedNeighbors, forces,
        origins: new Map(this.nodes.map(body => [body, { x: body.x, y: body.y }])),
      };
    } else {
      for (const group of groups) this.edit.groups.add(group);
    }
    this.prepareContacts = true;
    this.wake();
  }

  private get activeScope() {
    return this.edit ?? this.drag?.scope;
  }

  private editedComponent(body: Body) {
    const scope = this.activeScope;
    if (!scope) return true;
    const group = this.groups.get(body)!;
    return scope.groups.has(group) || scope.secondaryGroups.has(group);
  }

  private affectedByEdit(body: Body) {
    return this.editedComponent(body) || this.activeScope!.contacts.has(body);
  }

  private reachGroup(scope: LocalEdit, group: Body) {
    if (scope.groups.has(group) || scope.secondaryGroups.has(group)) return;
    scope.secondaryGroups.add(group);
    this.extendEditGroups(scope.secondaryGroups, scope.orderedNeighbors);
  }

  private reachContact(scope: LocalEdit, body: Body) {
    if (this.drag?.scope) this.reachGroup(scope, this.groups.get(body)!);
    else scope.contacts.add(body);
  }

  updateDragOrder() {
    const drag = this.drag;
    if (!drag?.changed || drag.release) return;
    for (const [pin, yielding] of drag.contacts) {
      for (const [body, { axis }] of yielding) {
        const horizontal = axis === 'y';
        const distance = horizontal ? Math.abs(pin.x - body.x) : Math.abs(pin.y - body.y);
        const extent = horizontal ? (pin.w + body.w) / 2 : (pin.h + body.h) / 2;
        if (distance > extent + PAD + 20) yielding.delete(body);
      }
    }
    if (!this.lists.length) return;
    let movedHorizontally = false;
    for (const id of drag.held) {
      const center = this.byId.get(id)!.x;
      movedHorizontally ||= center !== drag.centers.get(id);
      drag.centers.set(id, center);
    }
    if (!movedHorizontally) return;
    const next = reorderLayoutLists(this.lists, drag.centers, drag.held, 8, drag.orderOrigin);
    let changed = false;
    for (const [index, list] of next.entries()) {
      if (this.lists[index].members.some((id, slot) => id !== list.members[slot])) {
        drag.reorderedLists.add(list.id);
        changed = true;
      }
    }
    if (changed) this.setOrder(next, drag.held);
  }

  private crossesHeldBranch(a: Body, b: Body) {
    return this.drag?.changed && !this.drag.release && this.drag.carried.has(a) !== this.drag.carried.has(b);
  }

  private treeDragScales() {
    const drag = this.drag;
    if (!drag?.changed || drag.release) return;
    let scales: Map<Body, number> | undefined;
    for (const id of drag.held) {
      const body = this.byId.get(id)!;
      const point = drag.origins.get(body)!;
      const extent = Math.max(Math.abs(body.x - point.x) / 400, Math.abs(body.y - point.y) / 200);
      if (extent <= 1) continue;
      const group = this.groups.get(body)!;
      scales ??= new Map();
      scales.set(group, Math.min(scales.get(group) ?? 1, 1 / extent));
    }
    return scales;
  }

  private applyLayoutForces(
    drag?: Drag, treeScales?: ReadonlyMap<Body, number>, all = false, orderForces?: OrderForce[],
    internalOrderOnly = false,
  ) {
    const holding = drag && !drag.release;
    const soften = (value: number, limit: number, strength: number) => {
      const excess = Math.abs(value) - limit;
      if (!strength || excess <= 0) return value;
      const softened = Math.sign(value) * (limit + limit / 2 * Math.tanh(2 * excess / limit));
      return value * (1 - strength) + softened * strength;
    };
    for (const { from, to, mode } of this.edges) {
      if (mode === 'none' || !all && !this.editedComponent(from)) continue;
      const dx = to.x - from.x;
      const dy = to.y - from.y;
      if (mode === 'tree') {
        const scale = treeScales?.get(this.groups.get(from)!) ?? 1;
        pairForce(from, to, dx * TREE_EDGE_STIFFNESS.x * scale,
          (dy - (from.h + to.h) / 2 - 58) * TREE_EDGE_STIFFNESS.y * scale);
        continue;
      }
      const length = Math.hypot(dx, dy);
      const rest = (Math.hypot(from.w, from.h) + Math.hypot(to.w, to.h)) / 2 + 66;
      const group = this.groups.get(from)!;
      const strength = holding && (!drag.scope || drag.scope.groups.has(group)) ? 1 : drag?.graphReturns?.get(group) ?? 0;
      const force = 96 * soften(length - rest, 160, strength);
      pairForce(from, to, force * (length ? dx / length : compareIds(to.id, from.id)), force * (length ? dy / length : 0));
    }
    for (const [parent, children] of this.children) {
      if (!all && !this.editedComponent(parent)) continue;
      const [left, right] = treeExtremes(children);
      const scale = treeScales?.get(this.groups.get(parent)!) ?? 1;
      const force = TREE_SPAN_STIFFNESS * (parent.x - (left.x - left.w / 2 + right.x + right.w / 2) / 2) * scale;
      parent.fx -= force;
      left.fx += force / 2;
      right.fx += force / 2;
    }
    for (const pair of this.orders.accepted) {
      const { list, left, right } = pair;
      const a = this.byId.get(left)!;
      const b = this.byId.get(right)!;
      if (!all && (!this.editedComponent(a) || !this.editedComponent(b) || this.crossesHeldBranch(a, b))) continue;
      const separation = b.x - a.x;
      const gap = (a.w + b.w) / 2 + 22 - separation;
      const x = gap > 0 ? -gap * ORDER_STIFFNESS : 0;
      if (x) orderForces?.push({ ...pair, x });
      const primary = drag?.scope?.groups;
      let correction = x;
      if (internalOrderOnly || primary) {
        const groupA = this.groups.get(a)!;
        const groupB = this.groups.get(b)!;
        if (groupA !== groupB) {
          if (internalOrderOnly) continue;
          if (!primary!.has(groupA) || !primary!.has(groupB)) correction -= drag?.orderForces?.get(orderPairKey(pair)) ?? 0;
        }
      }
      if (correction) pairForce(a, b, correction, 0);
      if (!drag?.release || (!drag.reorderedLists.has(list) && drag.carried.has(a) === drag.carried.has(b))) continue;
      const width = (a.w + b.w) / 2 + PAD;
      const proximity = clamp(1 - (Math.abs(separation) - width) / 24, 0, 1);
      const reversed = clamp(1 - separation / width, 0, 1);
      const vertical = b.y - a.y;
      const bypass = Math.max(0, (a.h + b.h) / 2 + PAD + 12 - Math.abs(vertical));
      if (proximity && reversed && bypass) {
        pairForce(a, b, 0, -(Math.sign(vertical) || compareIds(b.id, a.id)) * bypass * proximity * reversed * 200);
      }
    }
  }

  private applyShaftContacts() {
    if (!this.hasGraphEdges) return;
    const edit = this.activeScope;
    const boxes = this.nodes.map(rect);
    const boxById = new Map(boxes.map(box => [box.id, box]));
    boxes.sort((a, b) => a.x - b.x || compareIds(a.id, b.id));
    const maxRight: number[] = [];
    for (const [index, box] of boxes.entries()) {
      maxRight.push(Math.max(box.x + box.w, maxRight[index - 1] ?? -Infinity));
    }
    for (const { from, to, mode } of this.edges) {
      if (mode !== 'graph') continue;
      const group = this.groups.get(from)!;
      const shaft = clipArrowShaft(boxById.get(from.id)!, boxById.get(to.id)!);
      if (!shaft && Math.hypot(to.x - from.x, to.y - from.y) > EPS) continue;
      const start = shaft?.start ?? from;
      const end = shaft?.end ?? to;
      const left = Math.min(start.x, end.x) - PAD;
      const right = Math.max(start.x, end.x) + PAD;
      const top = Math.min(start.y, end.y) - PAD;
      const bottom = Math.max(start.y, end.y) + PAD;
      let first = 0;
      let last = boxes.length;
      while (first < last) {
        const middle = (first + last) >>> 1;
        if (maxRight[middle] < left) first = middle + 1;
        else last = middle;
      }
      for (let index = first; index < boxes.length; index += 1) {
        const obstacle = boxes[index];
        if (obstacle.x > right) break;
        if (obstacle.x + obstacle.w < left || obstacle.y > bottom || obstacle.y + obstacle.h < top) continue;
        if (obstacle.id === from.id || obstacle.id === to.id) continue;
        const blocker = this.byId.get(obstacle.id)!;
        if (!this.editedComponent(from) && !this.affectedByEdit(blocker)) continue;
        const hit = straightContact(start, end, obstacle);
        if (!hit || hit.depth <= EPS) continue;
        this.diagnostics.straightContacts += 1;
        if (edit) {
          this.reachGroup(edit, group);
          this.reachContact(edit, blocker);
        }
        const impulse = Math.min(2200, hit.depth * 120);
        const x = hit.normal.x * impulse;
        const y = hit.normal.y * impulse;
        blocker.fx += x;
        blocker.fy += y;
        from.fx -= (1 - hit.t) * x;
        from.fy -= (1 - hit.t) * y;
        to.fx -= hit.t * x;
        to.fy -= hit.t * y;
      }
    }
  }

  private readonly responseFactors = { x: new ResponseFactor(), y: new ResponseFactor() };

  private treeResponse(treeScales: ReadonlyMap<Body, number> | undefined) {
    const drag = this.drag;
    if (!drag?.changed || drag.scope?.secondaryGroups.size) return;
    const treeGroups = new Set(this.edges.filter(edge => edge.mode === 'tree').map(edge => this.groups.get(edge.from)!));
    if (this.nodes.some(body => this.affectedByEdit(body)
      && (!treeGroups.has(this.groups.get(body)!) || this.graphGroups.has(this.groups.get(body)!)))) return;
    const free = this.nodes.filter(body => !fixed(body) && this.affectedByEdit(body)
      && treeGroups.has(this.groups.get(body)!) && !this.graphGroups.has(this.groups.get(body)!));
    if (!free.length || this.nodes.some(body => this.affectedByEdit(body) && treeGroups.has(this.groups.get(body)!)
      && !this.graphGroups.has(this.groups.get(body)!) && !drag.carried.has(body))) return;
    if (this.edges.some(({ from, to, mode }) => mode === 'tree' && this.editedComponent(from)
      && !this.graphGroups.has(this.groups.get(from)!) && to.y - from.y <= (from.h + to.h) / 2 + 12 + EPS)) return;
    if (this.orders.accepted.some(({ left, right }) => {
      const a = this.byId.get(left)!;
      const b = this.byId.get(right)!;
      return this.editedComponent(a) && this.editedComponent(b) && b.x - a.x <= 1 + EPS;
    })) return;
    const indices = new Map(free.map((body, index) => [body, index]));
    const terms: Record<'x' | 'y', { members: { index: number; value: number }[]; stiffness: number }[]> = { x: [], y: [] };
    const add = (axis: 'x' | 'y', stiffness: number, members: [Body, number][]) => {
      const entries = members.flatMap(([body, value]) => indices.has(body) ? [{ index: indices.get(body)!, value }] : []);
      if (stiffness > 0 && entries.length) terms[axis].push({ members: entries, stiffness });
    };
    for (const body of free) {
      const stiffness = drag.release ? drag.release.get(body)?.stiffness ?? 0 : !drag.carried.has(body) ? DRAG_STIFFNESS : 0;
      add('x', stiffness, [[body, 1]]);
      add('y', stiffness, [[body, 1]]);
    }
    for (const { from, to, mode } of this.edges) {
      if (mode !== 'tree' || !this.editedComponent(from)) continue;
      const scale = treeScales?.get(this.groups.get(from)!) ?? 1;
      add('x', TREE_EDGE_STIFFNESS.x * scale, [[from, -1], [to, 1]]);
      add('y', TREE_EDGE_STIFFNESS.y * scale, [[from, -1], [to, 1]]);
    }
    for (const [parent, children] of this.children) {
      if (!this.editedComponent(parent)) continue;
      const [left, right] = treeExtremes(children);
      add('x', TREE_SPAN_STIFFNESS * (treeScales?.get(this.groups.get(parent)!) ?? 1), [[parent, 1], [left, -.5], [right, -.5]]);
    }
    for (const { left, right } of this.orders.accepted) {
      const a = this.byId.get(left)!;
      const b = this.byId.get(right)!;
      if (!this.editedComponent(a) || !this.editedComponent(b) || this.crossesHeldBranch(a, b)) continue;
      if (b.x - a.x < (a.w + b.w) / 2 + 22) add('x', ORDER_STIFFNESS, [[a, -1], [b, 1]]);
    }
    const result = new Map(free.map(body => [body, { x: 0, y: 0 }]));
    for (const axis of ['x', 'y'] as const) {
      const size = free.length;
      const force = Float64Array.from(free, body => axis === 'x' ? body.fx : body.fy);
      const representatives = Array.from({ length: size + 1 }, (_, index) => index);
      const root = (index: number): number => {
        while (representatives[index] !== index) index = representatives[index];
        return index;
      };
      const contactEdges: { a: number; b: number; sign: number }[] = [];
      let unsupportedContact = false;
      nearPairs(this.nodes, PAD + EPS, (a, b) => {
        const perpendicular = axis === 'x' ? 'y' : 'x';
        const gap = Math.abs(b[axis] - a[axis]) - (axis === 'x' ? (a.w + b.w) / 2 : (a.h + b.h) / 2) - PAD;
        const crossing = (perpendicular === 'x' ? (a.w + b.w) / 2 : (a.h + b.h) / 2) + PAD - Math.abs(b[perpendicular] - a[perpendicular]);
        if (Math.abs(gap) > EPS || crossing <= EPS || !indices.has(a) && !indices.has(b)) return;
        if (!indices.has(a) && !fixed(a) || !indices.has(b) && !fixed(b)) {
          unsupportedContact = true;
          return;
        }
        const indexA = indices.get(a) ?? size;
        const indexB = indices.get(b) ?? size;
        const rootA = root(indexA);
        const rootB = root(indexB);
        if (rootA === rootB) return;
        representatives[rootA] = rootB;
        contactEdges.push({ a: indexA, b: indexB, sign: Math.sign(b[axis] - a[axis]) });
      });
      if (unsupportedContact) return;
      const blocks = new Map<number, number[]>();
      for (let index = 0; index < size; index += 1) {
        const key = root(index);
        const block = blocks.get(key) ?? [];
        block.push(index);
        blocks.set(key, block);
      }
      const project = (values: Float64Array) => {
        for (const [key, block] of blocks) {
          const average = key === root(size) ? 0 : block.reduce((sum, index) => sum + values[index], 0) / block.length;
          for (const index of block) values[index] = average;
        }
      };
      const originalForce = force.slice();
      project(force);
      const multiply = (input: Float64Array, output: Float64Array, projected = true) => {
        output.fill(0);
        for (const term of terms[axis]) {
          let sum = 0;
          for (const member of term.members) sum += member.value * input[member.index];
          for (const member of term.members) output[member.index] += member.value * sum * term.stiffness;
        }
        if (projected) project(output);
      };
      const coordinates = new Map<number, number>();
      for (const key of blocks.keys()) if (key !== root(size)) coordinates.set(key, coordinates.size);
      const blockIds = Array.from({ length: size }, (_, index) => coordinates.get(root(index)) ?? -1);
      const solution = this.responseFactors[axis].solve(terms[axis], force, blockIds, coordinates.size);
      if (!solution) {
        return;
      }
      const product = new Float64Array(size);
      const forceSquared = force.reduce((sum, value) => sum + value * value, 0);
      multiply(solution, product);
      const error = Math.sqrt(product.reduce((sum, value, index) => sum + (value - force[index]) ** 2, 0));
      const relative = error / Math.max(1, Math.sqrt(forceSquared));
      if (!Number.isFinite(relative) || relative > 1e-7) {
        return;
      }
      if (contactEdges.length) {
        multiply(solution, product, false);
        const adjacency = Array.from({ length: size + 1 }, () => [] as { neighbor: number; sign: number }[]);
        for (const edge of contactEdges) {
          adjacency[edge.a].push({ neighbor: edge.b, sign: edge.sign });
          adjacency[edge.b].push({ neighbor: edge.a, sign: -edge.sign });
        }
        const seen = new Set<number>();
        let tension = false;
        const visit = (index: number): number => {
          seen.add(index);
          let sum = index === size ? 0 : originalForce[index] - product[index];
          for (const { neighbor, sign } of adjacency[index]) {
            if (seen.has(neighbor)) continue;
            const child = visit(neighbor);
            if (-child / sign < -1e-5) tension = true;
            sum += child;
          }
          return sum;
        };
        visit(size);
        for (let index = 0; index < size; index += 1) if (!seen.has(index)) visit(index);
        if (tension) {
          return;
        }
      }
      for (const [index, body] of free.entries()) result.get(body)![axis] = solution[index];
    }
    return result;
  }

  private integrate(responseStep: number, treeScales: ReadonlyMap<Body, number> | undefined) {
    const drag = this.drag?.changed ? this.drag : undefined;
    const edit = this.activeScope;
    for (const body of this.nodes) {
      body.fx = 0;
      body.fy = 0;
      const release = drag?.release?.get(body);
      const reference = drag?.release ? release?.point : !drag?.carried.has(body) ? drag?.origins.get(body) : undefined;
      if (reference) {
        const stiffness = release?.stiffness ?? DRAG_STIFFNESS;
        body.fx = (reference.x - body.x) * stiffness;
        body.fy = (reference.y - body.y) * stiffness;
      }
    }
    this.applyShaftContacts();
    this.applyLayoutForces(drag, treeScales);
    if (edit && (!drag || edit.secondaryGroups.size)) {
      for (const [body, force] of edit.forces) {
        if (drag ? !edit.secondaryGroups.has(this.groups.get(body)!) : !this.editedComponent(body)) continue;
        body.fx -= force.x;
        body.fy -= force.y;
      }
    }
    const range = 26;
    nearPairs(this.nodes, range, (a, b) => {
      if (!this.editedComponent(a) && !this.editedComponent(b)) return;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const xGap = Math.sign(dx) * Math.max(0, Math.abs(dx) - (a.w + b.w) / 2);
      const yGap = Math.sign(dy) * Math.max(0, Math.abs(dy) - (a.h + b.h) / 2);
      const gap = Math.hypot(xGap, yGap);
      if (gap <= 0 || gap >= range) return;
      const force = 230 * (1 - gap / range) ** 2 / gap;
      if (edit) {
        this.reachContact(edit, a);
        this.reachContact(edit, b);
      }
      pairForce(a, b, -force * xGap, -force * yGap);
    });
    const response = this.treeResponse(treeScales);
    for (const body of this.nodes) {
      if (fixed(body) || !this.affectedByEdit(body)) continue;
      const stiffness = drag?.release ? drag.release.get(body)?.stiffness ?? 0 : drag && !drag.carried.has(body) ? DRAG_STIFFNESS : 0;
      const extraDamping = drag?.release ? drag.graphReturns?.get(this.groups.get(body)!) ?? 0 : 1;
      const damping = (drag?.release ? 15 : 21) + Math.sqrt(stiffness) * extraDamping;
      const direction = response?.get(body);
      if (direction) {
        const frequency = TREE_RESPONSE_FREQUENCY;
        const divisor = 1 + 2 * frequency * responseStep + frequency ** 2 * responseStep ** 2;
        body.vx = (body.vx + frequency ** 2 * direction.x * responseStep) / divisor;
        body.vy = (body.vy + frequency ** 2 * direction.y * responseStep) / divisor;
      } else {
        body.vx = (body.vx + body.fx * responseStep) / (1 + damping * responseStep);
        body.vy = (body.vy + body.fy * responseStep) / (1 + damping * responseStep);
      }
      move(body, 'x', body.x + body.vx * responseStep);
      move(body, 'y', body.y + body.vy * responseStep);
    }
  }

  private yieldContact(a: Body, b: Body, hit: NonNullable<ReturnType<typeof overlap>>) {
    const drag = this.drag;
    if (!drag?.changed || drag.release || Boolean(a.pin) === Boolean(b.pin)) return hit;
    const free = a.pin ? b : a;
    const pin = a.pin ? a : b;
    if (fixed(free) || drag.carried.has(free)) return hit;
    const reference = drag.origins.get(free)!;
    const direction = a.pin ? 1 : -1;
    const saved = drag.contacts.get(pin)?.get(free);
    const axis = saved?.axis ?? (hit.axis === 'x' ? 'y' : 'x');
    const preferred = saved?.sign ?? (Math.sign(free[axis] - pin[axis]) || Math.sign(reference[axis] - pin[axis]) || compareIds(free.id, pin.id));
    const half = axis === 'x' ? (a.w + b.w) / 2 : (a.h + b.h) / 2;
    const fromOrigin = (free[hit.axis] - reference[hit.axis]) * hit.sign * direction;
    for (const sign of [preferred, -preferred]) {
      const position = pin[axis] + sign * (half + PAD);
      const depth = (position - free[axis]) * sign;
      const displacement = Math.abs(position - reference[axis]);
      if (depth > half + PAD + 12 || (!saved && (fromOrigin + hit.depth <= Math.max(8, depth / 3)
        || displacement >= Math.max(24, (fromOrigin + hit.depth) * 3)))) continue;
      const obstructed = (target: number) => this.nodes.some(other => other !== free && other !== pin && penetration(free, other,
        axis === 'x' ? target : free.x, axis === 'y' ? target : free.y) > EPS);
      if (Math.abs(position - (axis === 'x' ? free.w : free.h) / 2) > LIMIT || obstructed(position)) continue;
      const traveled = drag.sideTravel.get(free) ?? 0;
      const advance = Math.min(depth, SIDE_YIELD_PER_TICK - traveled);
      if (advance < depth && (axis === hit.axis || advance <= 0 || obstructed(free[axis] + sign * advance))) continue;
      let yielding = drag.contacts.get(pin);
      if (!yielding) drag.contacts.set(pin, yielding = new Map());
      yielding.set(free, { axis, sign });
      drag.sideTravel.set(free, traveled + advance);
      if (advance < depth) {
        move(free, axis, free[axis] + sign * advance);
        return hit;
      }
      return { axis, sign: sign * direction, depth };
    }
    return hit;
  }

  private clearContacts() {
    const edit = this.activeScope;
    const ordered = [...this.nodes];
    for (let i = 0; i < 24; i += 1) {
      let projected = false;
      nearPairs(this.nodes, PAD, (a, b) => {
        this.diagnostics.candidateContacts += 1;
        if (!this.affectedByEdit(a) && !this.affectedByEdit(b)) return;
        const hit = overlap(a, b);
        if (!hit || (fixed(a) && fixed(b))) return;
        if (edit) {
          this.reachContact(edit, a);
          this.reachContact(edit, b);
        }
        const { axis, sign, depth } = this.yieldContact(a, b, hit);
        const share = fixed(a) || fixed(b) ? 1 : 0.5;
        const correction = depth + (i < 6 || share === 1 ? 0 : Math.min(depth * 0.5, 0.5));
        const velocity = axis === 'x' ? 'vx' : 'vy';
        const approach = Math.min(0, (b[velocity] - a[velocity]) * sign) * sign * share;
        if (!fixed(a)) {
          move(a, axis, a[axis] - sign * correction * share);
          a[velocity] += approach;
        }
        if (!fixed(b)) {
          move(b, axis, b[axis] + sign * correction * share);
          b[velocity] -= approach;
        }
        projected = true;
        this.diagnostics.projections += 1;
      }, ordered);
      if (!projected) return;
    }
    const overlapping = new Set<Body>();
    nearPairs(this.nodes, PAD, (a, b) => {
      if (!overlap(a, b)) return;
      overlapping.add(a);
      overlapping.add(b);
    }, ordered);
    let relocated: Set<Body> | undefined;
    for (const body of this.nodes) {
      if (!overlapping.has(body) || fixed(body) || !this.affectedByEdit(body)) continue;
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
    const drag = this.drag?.scope;
    const primary = drag?.groups;
    const origins = this.edit?.origins
      ?? (primary && (!primary.has(this.groups.get(a)!) || !primary.has(this.groups.get(b)!)) ? drag.origins : undefined);
    const minimum = origins ? Math.min(min, origins.get(b)![axis] - origins.get(a)![axis]) : min;
    const deficit = minimum - (b[axis] - a[axis]);
    if (deficit <= EPS || (fixed(a) && fixed(b))) return;
    const startA = a[axis];
    const startB = b[axis];
    const pairDepth = overlap(a, b)?.depth ?? 0;
    const share = fixed(a) || fixed(b) ? 1 : 0.5;
    const delta = Math.min(deficit, 0.5) * share;
    const preservesClearance = (body: Body, old: number) => !this.nodes.some(other => {
      if (other === a || other === b) return false;
      const depth = penetration(body, other);
      return depth > EPS && depth > Math.max(0, penetration(body, other,
        axis === 'x' ? old : body.x, axis === 'y' ? old : body.y)) + EPS;
    });
    if (!fixed(a)) move(a, axis, startA - delta);
    if (!fixed(b)) move(b, axis, startB + delta);
    if ((overlap(a, b)?.depth ?? 0) > pairDepth + EPS
      || !preservesClearance(a, startA) || !preservesClearance(b, startB)) {
      a[axis] = startA;
      b[axis] = startB;
    }
  }

  tick() {
    if (this.sleeping) return false;
    this.updateDragOrder();
    this.drag?.sideTravel.clear();
    const treeScales = this.treeDragScales();
    const releasing = Boolean(this.drag?.release);
    const steps = this.drag?.changed ? Math.max(2, releasing ? this.releaseMicrosteps : this.microsteps) : this.microsteps;
    const dt = LAYOUT_STEP / steps;
    const responseStep = dt * RESPONSE_RATE * (releasing ? RELEASE_RESPONSE_RATE : 1);
    let maxMovementSquared = 0;
    const d = this.diagnostics;
    d.ticks += 1;
    if (this.prepareContacts) {
      this.clearContacts();
      this.prepareContacts = false;
    }
    for (let i = 0; i < steps; i += 1) {
      const previous = this.nodes.map(({ x, y }) => ({ x, y }));
      d.substeps += 1;
      this.integrate(responseStep, treeScales);
      const relocated = this.clearContacts();
      for (const { left, right } of this.orders.accepted) {
        const a = this.byId.get(left)!;
        const b = this.byId.get(right)!;
        if (this.editedComponent(a) && this.editedComponent(b) && !this.crossesHeldBranch(a, b)) this.prefer(a, b, 'x', 1);
      }
      for (const { from, to, mode } of this.edges) {
        if (mode === 'tree' && this.editedComponent(from) && !this.crossesHeldBranch(from, to)) {
          this.prefer(from, to, 'y', (from.h + to.h) / 2 + 12);
        }
      }
      for (const [index, body] of this.nodes.entries()) {
        if (fixed(body)) continue;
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
    let activeOverlap = false;
    nearPairs(this.nodes, PAD, (a, b) => {
      const hit = overlap(a, b);
      if (!hit) return;
      d.maxPenetration = Math.max(d.maxPenetration, hit.depth);
      if (fixed(a) && fixed(b)) d.pinnedOverlaps += 1;
      else {
        d.movableOverlaps += 1;
        activeOverlap ||= this.affectedByEdit(a) || this.affectedByEdit(b);
      }
    });
    d.orderConflicts = this.orders.accepted.filter(({ left, right }) => this.byId.get(right)!.x - this.byId.get(left)!.x < 1 - EPS).length;
    d.hierarchyConflicts = this.edges.filter(({ from, to, mode }) => mode === 'tree'
      && to.y - from.y < (from.h + to.h) / 2 + 12 - EPS).length;
    d.maxSubstepMovement = Math.sqrt(maxMovementSquared);
    const quiet = d.maxSubstepMovement < 0.5 * dt && (!activeOverlap || d.maxSubstepMovement < EPS);
    this.quietTicks = quiet ? this.quietTicks + 1 : 0;
    if (this.sleeping) {
      if (this.drag?.release) this.drag = undefined;
      if (!this.nodes.some(body => body.pin)) this.edit = undefined;
      for (const body of this.nodes) {
        body.vx = 0;
        body.vy = 0;
      }
    }
    return true;
  }
}
