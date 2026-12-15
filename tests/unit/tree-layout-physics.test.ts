import { describe, expect, it } from 'vitest';
import type { Rect } from '../../src/shared/geometry';
import { animateTree, relaxTree } from '../../src/shared/tree-layout-physics';
import type { LayoutNode } from '../../src/shared/tree-layout';

const GAP = 63;
type Box = Rect & { rank: number };
type Link = readonly [number, number];

function fixture(boxes: readonly Box[], links: Iterable<Link>) {
  const nodes: LayoutNode[] = boxes.map(({ rank, w, h }, index) => ({ index, rank, w, h, parents: [], children: [] }));
  const seed = new Map(nodes.map((node, i) => {
    const { x, y, w, h } = boxes[i];
    return [node, { x, y, w, h }];
  }));
  for (const [a, b] of links) {
    nodes[a].children.push(nodes[b]);
    nodes[b].parents.push(nodes[a]);
  }
  return { nodes, seed };
}

function branchingFixture() {
  return fixture([
    { rank: 0, x: -35, y: 0, w: 70, h: 30 },
    { rank: 1, x: 600, y: 132, w: 91.5, h: 46 },
    { rank: 1, x: -260, y: 132, w: 270.75, h: 60 },
    { rank: 2, x: 310, y: 280, w: 70, h: 20 },
    { rank: 3, x: -380, y: 411, w: 105, h: 50 },
    { rank: 0, x: -420, y: 0, w: 120, h: 44 },
    { rank: 2, x: -420, y: 280, w: 94, h: 41 },
  ], [[0, 1], [0, 2], [1, 3], [2, 3], [2, 6], [3, 4], [0, 4], [5, 2]]);
}

function checkGeometry(nodes: readonly LayoutNode[], seed: ReadonlyMap<LayoutNode, Rect>, result: ReadonlyMap<LayoutNode, Rect>) {
  expect(result.size).toBe(seed.size);
  for (const [i, node] of nodes.entries()) {
    const { x, y, w, h } = result.get(node)!;
    expect({ w, h }).toEqual({ w: seed.get(node)!.w, h: seed.get(node)!.h });
    expect(Number.isFinite(x) && Number.isFinite(y)).toBe(true);
    for (let j = 0; j < i; j++) {
      const other = result.get(nodes[j])!;
      expect(x >= other.x + other.w || other.x >= x + w || y >= other.y + other.h || other.y >= y + h).toBe(true);
    }
  }
}

function edgeLength(nodes: readonly LayoutNode[], positions: ReadonlyMap<LayoutNode, Rect>) {
  let length = 0;
  for (const parent of nodes) {
    const source = positions.get(parent)!;
    for (const child of parent.children) {
      const target = positions.get(child)!;
      length += Math.hypot(target.x + target.w / 2 - source.x - source.w / 2,
        target.y + target.h / 2 - source.y - source.h / 2);
    }
  }
  return length;
}

describe('tree physics relaxation', () => {
  it('shortens off-axis edges and gives siblings independent vertical coordinates', () => {
    const { nodes, seed } = branchingFixture();
    const seedValues = [...seed.values()].map((rect) => ({ ...rect }));
    const result = relaxTree(nodes, seed, GAP);
    checkGeometry(nodes, seed, result);
    expect(edgeLength(nodes, result)).toBeLessThan(edgeLength(nodes, seed) * 0.7);
    expect([...seed.values()]).toEqual(seedValues);

    expect(Math.abs(result.get(nodes[1])!.y - result.get(nodes[2])!.y)).toBeGreaterThan(2);
    expect(result.get(nodes[1])!.x).toBeGreaterThan(result.get(nodes[2])!.x);
  });

  it('is deterministic across member and edge order and ignores edges outside the component', () => {
    const { nodes, seed } = branchingFixture();
    const first = relaxTree(nodes, seed, GAP);
    const external: LayoutNode = { index: 99, rank: 9, w: 200, h: 40, parents: [nodes[0]], children: [] };
    nodes[0].children.push(external);
    for (const node of nodes) {
      node.parents.reverse();
      node.children.reverse();
    }
    expect(relaxTree([...nodes].reverse(), seed, GAP)).toEqual(first);
  });

  it('separates overlapping measured rectangles in both axes', () => {
    const { nodes, seed } = fixture([
      { rank: 0, x: 0, y: 0, w: 100, h: 30 },
      { rank: 1, x: -18, y: 6, w: 180, h: 40 },
      { rank: 1, x: -42, y: 6, w: 64, h: 85 },
    ], [[0, 1], [0, 2]]);
    const result = relaxTree(nodes, seed, GAP);
    checkGeometry(nodes, seed, result);
    expect(result).not.toEqual(seed);
  });

  it('pins a dragged node, moves its neighbors and settles to the shared target once released', () => {
    const rectangles = new Map([['a', { x: 0, y: 0, w: 70, h: 32 }], ['b', { x: 15, y: 108, w: 90, h: 32 }]]);
    const links = [['a', 'b']] as const;
    const motion = animateTree(rectangles, rectangles, links, GAP)!;
    const pin = { x: 50, y: 30 };
    for (let i = 0; i < 8; i++) expect(motion.step(new Map([['a', pin]]))).toBe(true);
    const during = motion.positions();
    expect(during.get('a')).toMatchObject(pin);
    expect(during.get('b')!.x).toBeGreaterThan(rectangles.get('b')!.x + 5);
    expect(during.get('b')!.y).toBeGreaterThan(rectangles.get('b')!.y + 5);

    const released = animateTree(rectangles, during, links, GAP, motion)!;
    let ticks = 0;
    while (!released.settled && ticks++ < 160) expect(released.step()).toBe(true);
    expect(ticks).toBeGreaterThan(4);
    expect(ticks).toBeLessThan(120);
    for (const [id, target] of rectangles) {
      const current = released.positions().get(id)!;
      expect(Math.hypot(current.x - target.x, current.y - target.y)).toBeLessThan(0.12);
    }
  });

  it('handles wide labels and ordinary labels together in a larger component', () => {
    const boxes: Box[] = [{ rank: 0, x: 0, y: 0, w: 80, h: 35 }];
    const edges: Link[] = [];
    let x = -5000;
    for (let i = 1; i < 111; i++) {
      const w = i === 4 ? 1700.125 : 40.25 + i % 10;
      boxes.push({ rank: 1, x, y: 146.125, w, h: 35.75 + i % 4 });
      edges.push([0, i]);
      x += w + GAP + 4;
    }
    const { nodes, seed } = fixture(boxes, edges);
    const result = relaxTree(nodes, seed, GAP);
    checkGeometry(nodes, seed, result);
    expect(result).not.toEqual(seed);
    expect(relaxTree([...nodes].reverse(), seed, GAP)).toEqual(result);
  });

  it('returns the legal seed when the graph exceeds the deterministic work limit', () => {
    const width = 100;
    const boxes: Box[] = Array.from({ length: 2 * width }, (_, i) => ({
      rank: Number(i >= width), x: (i % width) * 113, y: i < width ? 0 : 150, w: 50, h: 30,
    }));
    const edges: Link[] = [];
    for (let a = 0; a < width; a++) {
      for (let b = width; b < 2 * width; b++) edges.push([a, b]);
    }
    const { nodes, seed } = fixture(boxes, edges);
    const result = relaxTree(nodes, seed, GAP);
    expect([...result].every(([node, rect]) => rect === seed.get(node))).toBe(true);
  });

  it('leaves singleton and 12,000-node chains on the seed path', () => {
    const count = 12_000;
    const boxes: Box[] = Array.from({ length: count }, (_, rank) => ({ rank, x: -35, y: rank * 120, w: 70, h: 30 }));
    const links: Link[] = Array.from({ length: count - 1 }, (_, i) => [i, i + 1]);
    const { nodes, seed } = fixture(boxes, links);
    const result = relaxTree(nodes, seed, GAP);
    expect(result.size).toBe(count);
    expect([...result].every(([node, rect]) => rect === seed.get(node))).toBe(true);
    const singleton = fixture(boxes.slice(0, 1), []);
    expect(relaxTree(singleton.nodes, singleton.seed, GAP)).toEqual(singleton.seed);
  });
});
