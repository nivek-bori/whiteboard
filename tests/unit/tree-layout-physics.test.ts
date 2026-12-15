import { describe, expect, it } from 'vitest';
import type { Rect } from '../../src/shared/geometry';
import { relaxTree } from '../../src/shared/tree-layout-physics';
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
  const rows = new Map<number, LayoutNode[]>();
  expect(result.size).toBe(seed.size);
  for (const node of nodes) {
    const { x, ...dimensions } = result.get(node)!;
    const { x: seedX, ...expected } = seed.get(node)!;
    expect(dimensions).toEqual(expected);
    expect(Number.isFinite(x)).toBe(true);
    const row = rows.get(node.rank) ?? [];
    row.push(node);
    rows.set(node.rank, row);
  }
  for (const row of rows.values()) {
    row.sort((a, b) => seed.get(a)!.x - seed.get(b)!.x);
    let right = -Infinity;
    for (const node of row) {
      const rect = result.get(node)!;
      expect(rect.x - right).toBeGreaterThanOrEqual(GAP);
      right = rect.x + rect.w;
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
  it('shortens off-axis edges while holding seeded label order and exact dimensions and ranks', () => {
    const { nodes, seed } = branchingFixture();
    const seedValues = [...seed.values()].map((rect) => ({ ...rect }));
    const result = relaxTree(nodes, seed, GAP);
    checkGeometry(nodes, seed, result);
    expect(edgeLength(nodes, result)).toBeLessThan(edgeLength(nodes, seed) * 0.7);
    expect([...seed.values()]).toEqual(seedValues);

    const midpoint = (positions: ReadonlyMap<LayoutNode, Rect>) => {
      const rects = [...positions.values()];
      return (Math.min(...rects.map(({ x }) => x)) + Math.max(...rects.map(({ x, w }) => x + w))) / 2;
    };
    expect(midpoint(result)).toBeCloseTo(midpoint(seed), 5);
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

  it('uses rectangle distance to separate nearby labels with open space', () => {
    const { nodes, seed } = fixture([
      { rank: 0, x: -35, y: 0, w: 70, h: 30 },
      { rank: 1, x: -132.5, y: 120, w: 100, h: 40 },
      { rank: 1, x: 32.5, y: 120, w: 100, h: 40 },
    ], [[0, 1], [0, 2]]);
    const result = relaxTree(nodes, seed, GAP);
    checkGeometry(nodes, seed, result);
    // Tension and centering both pull the siblings inward at the seed.
    // The short-range label force must push back against them.
    expect(result.get(nodes[2])!.x - result.get(nodes[1])!.x - nodes[1].w).toBeGreaterThan(65);
  });

  it('handles wide labels and ordinary labels together above the exact-pair threshold', () => {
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
