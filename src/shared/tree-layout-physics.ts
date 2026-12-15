import type { Point, Rect } from './geometry';
import type { LayoutNode } from './tree-layout';

export const TREE_NODE_GAP = 63;
const MAX_NODES = 1_024;
const MAX_EDGES = 4_096;
const MAX_PAIR_CHECKS = 24_000;
const MAX_SOLVE_WORK = 2_000_000;
const MAX_SOLVE_STEPS = 160;
const DAMPING = 0.76;
const SETTLED_DISTANCE = 0.12;
const MAX_SPEED = 24;

type Link<Key> = readonly [Key, Key];

interface Body<Key> {
  key: Key;
  rect: Rect;
  x: number;
  y: number;
  restX: number;
  restY: number;
  previousX: number;
  previousY: number;
  vx: number;
  vy: number;
  fx: number;
  fy: number;
}

interface Spring<Key> {
  parent: Body<Key>;
  child: Body<Key>;
  strength: number;
}

interface PhysicsOptions {
  gap: number;
  blend: number;
  live: boolean;
}

function center(rect: Rect): Point {
  return { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 };
}

function validRect(rect: Rect) {
  return Number.isFinite(rect.x + rect.w) && Number.isFinite(rect.y + rect.h) && rect.w >= 0 && rect.h >= 0;
}

function boxRadius({ w, h }: Rect, x: number, y: number) {
  return Math.min(x ? w / (2 * Math.abs(x)) : Infinity, y ? h / (2 * Math.abs(y)) : Infinity);
}

class RectangleSimulation<Key> {
  readonly bodies: Body<Key>[];
  readonly springs: Spring<Key>[];
  private readonly byKey: Map<Key, Body<Key>>;
  private readonly separation: number;
  private readonly range: number;
  private quietSteps = 0;
  private steps = 0;
  settled = false;
  work = 0;

  constructor(target: ReadonlyMap<Key, Rect>, start: ReadonlyMap<Key, Rect>, links: readonly Link<Key>[],
    private readonly options: PhysicsOptions, previous?: RectangleSimulation<Key>) {
    this.separation = options.gap * 0.22;
    this.range = options.gap * 1.5;
    this.bodies = [...target].map(([key, rect]) => {
      const rest = center(rect);
      const prior = start.get(key) ?? rect;
      const old = previous?.byKey.get(key);
      return {
        key, rect, restX: rest.x, restY: rest.y, x: prior.x + rect.w / 2, y: prior.y + rect.h / 2,
        previousX: 0, previousY: 0, vx: old?.vx ?? 0, vy: old?.vy ?? 0, fx: 0, fy: 0,
      };
    });
    this.byKey = new Map(this.bodies.map(body => [body.key, body]));
    const degrees = new Map<Key, number>();
    for (const [parent, child] of links) {
      degrees.set(parent, (degrees.get(parent) ?? 0) + 1);
      degrees.set(child, (degrees.get(child) ?? 0) + 1);
    }
    this.springs = links.map(([parent, child]) => ({
      parent: this.byKey.get(parent)!, child: this.byKey.get(child)!,
      strength: (options.live ? 0.11 : 0.048) / Math.sqrt(Math.max(degrees.get(parent)!, degrees.get(child)!)),
    }));
  }

  pin(pins: ReadonlyMap<Key, Point>) {
    for (const [key, point] of pins) {
      const body = this.byKey.get(key);
      if (body) {
        body.x = point.x + body.rect.w / 2;
        body.y = point.y + body.rect.h / 2;
        body.vx = body.vy = 0;
      }
    }
  }

  positions(): Map<Key, Rect> {
    return new Map(this.bodies.map(({ key, rect, x, y }) =>
      [key, { ...rect, x: x - rect.w / 2, y: y - rect.h / 2 }]));
  }

  /** Sweep along the wider dimension and bound the cost of densely overlapping input. */
  private visitNearby(range: number, visit: (a: Body<Key>, b: Body<Key>) => void): boolean {
    let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
    for (const { x, y } of this.bodies) {
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
    const horizontal = right - left >= bottom - top;
    const intervals = this.bodies.map(body => {
      const mid = horizontal ? body.x : body.y;
      const radius = (horizontal ? body.rect.w : body.rect.h) / 2;
      return { body, min: mid - radius, max: mid + radius };
    }).sort((a, b) => a.min - b.min);
    let checks = intervals.length;
    for (let i = 0; i < intervals.length; i++) {
      const a = intervals[i];
      for (let j = i + 1; j < intervals.length && intervals[j].min < a.max + range; j++) {
        if (++checks > MAX_PAIR_CHECKS) return false;
        const b = intervals[j].body;
        if (horizontal ? Math.abs(a.body.y - b.y) < (a.body.rect.h + b.rect.h) / 2 + range
          : Math.abs(a.body.x - b.x) < (a.body.rect.w + b.rect.w) / 2 + range) visit(a.body, b);
      }
    }
    this.work += checks;
    return true;
  }

  private applySprings() {
    const { live, gap, blend } = this.options;
    for (const { parent, child, strength } of this.springs) {
      const dx = child.x - parent.x;
      const dy = child.y - parent.y;
      let fx: number;
      let fy: number;
      if (live) {
        // Use rest vectors from the shared settled layout so every pane and
        // preview ends at the same pose, regardless of its path through it.
        fx = strength * (dx - (child.restX - parent.restX));
        fy = strength * (dy - (child.restY - parent.restY));
      } else {
        const length = Math.hypot(dx, dy);
        const x = length ? dx / length : 0;
        const y = length ? dy / length : 1;
        const preferred = gap * (0.92 + 0.24 * blend) + boxRadius(parent.rect, x, y) + boxRadius(child.rect, x, y);
        const tension = strength * (length - preferred);
        const downwardRoom = (parent.rect.h + child.rect.h) / 2 + gap * 0.55;
        fx = tension * x;
        fy = tension * y - 0.13 * Math.max(0, downwardRoom - dy);
      }
      parent.fx += fx;
      parent.fy += fy;
      child.fx -= fx;
      child.fy -= fy;
    }
  }

  private repel(a: Body<Key>, b: Body<Key>) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const gx = Math.max(0, Math.abs(dx) - (a.rect.w + b.rect.w) / 2);
    const gy = Math.max(0, Math.abs(dy) - (a.rect.h + b.rect.h) / 2);
    const distance = Math.hypot(gx, gy);
    if (distance === 0 || distance >= this.range) return;
    const force = 6 * (1 - distance / this.range) ** 2 / distance;
    const fx = Math.sign(dx) * gx * force;
    const fy = Math.sign(dy) * gy * force;
    a.fx -= fx;
    a.fy -= fy;
    b.fx += fx;
    b.fy += fy;
  }

  private separate(a: Body<Key>, b: Body<Key>, pins?: ReadonlyMap<Key, Point>) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const xGap = (a.rect.w + b.rect.w) / 2 + this.separation - Math.abs(dx);
    const yGap = (a.rect.h + b.rect.h) / 2 + this.separation - Math.abs(dy);
    if (xGap <= 0 || yGap <= 0) return;
    const first = pins?.has(a.key) ? 0 : 1;
    const second = pins?.has(b.key) ? 0 : 1;
    if (first + second === 0) return;
    const horizontal = xGap <= yGap;
    const direction = horizontal ? dx || b.restX - a.restX : dy || b.restY - a.restY;
    const distance = Math.min(MAX_SPEED, horizontal ? xGap : yGap);
    const delta = (direction < 0 ? -distance : distance) / (first + second);
    if (horizontal) {
      a.x -= first * delta;
      b.x += second * delta;
    } else {
      a.y -= first * delta;
      b.y += second * delta;
    }
  }

  step(pins?: ReadonlyMap<Key, Point>) {
    if (pins) this.pin(pins);
    const { live, blend } = this.options;
    this.steps++;
    this.work += this.bodies.length + this.springs.length;
    for (const body of this.bodies) {
      body.previousX = body.x;
      body.previousY = body.y;
      body.fx = (body.restX - body.x) * (live ? 0.115 : 0.01 + 0.025 * blend);
      body.fy = (body.restY - body.y) * (live ? 0.115 : 0.017);
    }
    this.applySprings();
    if (!live && !this.visitNearby(this.range, (a, b) => this.repel(a, b))) return false;
    for (const body of this.bodies) {
      if (pins?.has(body.key)) continue;
      body.vx = DAMPING * (body.vx + body.fx);
      body.vy = DAMPING * (body.vy + body.fy);
      const speed = Math.hypot(body.vx, body.vy);
      if (speed > MAX_SPEED) {
        body.vx *= MAX_SPEED / speed;
        body.vy *= MAX_SPEED / speed;
      }
      body.x += body.vx;
      body.y += body.vy;
    }
    if (!this.visitNearby(this.separation, (a, b) => this.separate(a, b, pins))) return false;
    let motion = 0;
    let error = 0;
    const returning = live && !pins?.size;
    for (const { x, y, previousX, previousY, restX, restY } of this.bodies) {
      motion = Math.max(motion, Math.hypot(x - previousX, y - previousY));
      if (returning) error = Math.max(error, Math.hypot(x - restX, y - restY));
    }
    const quiet = motion < SETTLED_DISTANCE && error < SETTLED_DISTANCE;
    this.quietSteps = quiet ? this.quietSteps + 1 : 0;
    this.settled = this.quietSteps >= 4 || (live && this.steps >= 120);
    return true;
  }

  hasOverlaps() {
    let overlap = false;
    const checked = this.visitNearby(0, (a, b) => {
      overlap ||= Math.abs(a.x - b.x) < (a.rect.w + b.rect.w) / 2
        && Math.abs(a.y - b.y) < (a.rect.h + b.rect.h) / 2;
    });
    return !checked || overlap;
  }
}

function createSimulation<Key>(target: ReadonlyMap<Key, Rect>, start: ReadonlyMap<Key, Rect>, links: readonly Link<Key>[],
  options: PhysicsOptions, previous?: RectangleSimulation<Key>) {
  if (target.size < 2 || target.size > MAX_NODES || links.length > MAX_EDGES || !Number.isFinite(options.gap)
    || options.gap < 0 || [...target.values(), ...start.values()].some(rect => !validRect(rect))) return;
  return new RectangleSimulation(target, start, links, options, previous);
}

export function animateTree<Key>(target: ReadonlyMap<Key, Rect>, start: ReadonlyMap<Key, Rect>, links: readonly Link<Key>[],
  gap: number, previous?: RectangleSimulation<Key>) {
  return createSimulation(target, start, links, { gap, blend: 0, live: true }, previous);
}

/** Compute a stable pose from a deterministic seed without constraining nodes to ranks. */
export function relaxTree(component: readonly LayoutNode[], seed: ReadonlyMap<LayoutNode, Rect>, gap: number, blend = 1) {
  const fallback = () => new Map(seed);
  if (component.length < 2 || component.length > MAX_NODES) return fallback();
  const nodes = [...component].sort((a, b) => a.index - b.index);
  const targets = new Map<LayoutNode, Rect>();
  const links: Link<LayoutNode>[] = [];
  const included = new Set(nodes);
  for (const node of nodes) {
    const rect = seed.get(node);
    if (!rect) return fallback();
    targets.set(node, rect);
    const children = [...new Set(node.children.filter(child => included.has(child)))];
    if (links.length + children.length > MAX_EDGES) return fallback();
    children.sort((a, b) => a.index - b.index);
    for (const child of children) links.push([node, child]);
  }
  const simulation = createSimulation(targets, targets, links, { gap, blend, live: false });
  if (!simulation) return fallback();
  for (let i = 0; i < MAX_SOLVE_STEPS && !simulation.settled; i++) {
    if (!simulation.step() || simulation.work > MAX_SOLVE_WORK) return fallback();
  }
  return simulation.hasOverlaps() ? fallback() : simulation.positions();
}
