import { describe, expect, it } from 'vitest';
import { validateBoard, type Board } from '../../src/shared/board';
import { graphColumnGap, graphRowGap, layerGraph, localGraph, type GraphNode } from '../../src/shared/local-graph';

function board(boxes: string[], arrows: Record<string, [string, string]>, trees: Record<string, string[]> = {}): Board {
  return {
    schemaVersion: 1,
    boxes: Object.fromEntries(boxes.map((id, index) => [id, { text: id, x: index * 10, y: index * 5 }])),
    arrows: Object.fromEntries(Object.entries(arrows).map(([id, [from, to]]) => [id, { from, to }])),
    trees: Object.fromEntries(Object.entries(trees).map(([id, members]) => [id, { x: 0, y: 0, members }])),
  };
}
const arrowIds = (graph: Board | null) => Object.keys(graph!.arrows).sort();
const nodeIds = (graph: Board | null) => Object.keys(graph!.boxes).sort();

describe('local graph around selected objects', () => {
  it('seeds from a free box that has an arrow and keeps both ends of a free pair', () => {
    const pair = board(['a', 'b', 'lonely'], { ab: ['a', 'b'] });
    const graph = localGraph(pair, ['a'])!;
    expect(nodeIds(graph)).toEqual(['a', 'b']);
    expect(arrowIds(graph)).toEqual(['ab']);
    expect(graph.trees).toBeUndefined();
    expect(graph.boxes.a).toEqual(pair.boxes.a);
    expect(localGraph(pair, ['lonely'])).toBeNull();
    expect(localGraph(pair, [])).toBeNull();
    expect(localGraph(pair, ['missing'])).toBeNull();
  });

  it('seeds both ends from a selected free arrow', () => {
    const pair = board(['a', 'b', 'c'], { ab: ['a', 'b'], bc: ['b', 'c'] });
    expect(nodeIds(localGraph(pair, ['ab']))).toEqual(['a', 'b', 'c']);
    expect(arrowIds(localGraph(pair, ['ab']))).toEqual(['ab', 'bc']);
  });

  it('shows only one hop of a free chain', () => {
    const chain = board(['a', 'b', 'c', 'd'], { ab: ['a', 'b'], bc: ['b', 'c'], cd: ['c', 'd'] });
    expect(arrowIds(localGraph(chain, ['b']))).toEqual(['ab', 'bc']);
    expect(nodeIds(localGraph(chain, ['b']))).toEqual(['a', 'b', 'c']);
    expect(arrowIds(localGraph(chain, ['a', 'd']))).toEqual(['ab', 'cd']);
  });

  it('terminates on a free cycle and returns every box once', () => {
    const cycle = board(['a', 'b', 'c'], { ab: ['a', 'b'], bc: ['b', 'c'], ca: ['c', 'a'] });
    const graph = localGraph(cycle, ['a'])!;
    expect(nodeIds(graph)).toEqual(['a', 'b', 'c']);
    expect(arrowIds(graph)).toEqual(['ab', 'ca']);
    expect(arrowIds(localGraph(cycle, ['a', 'b']))).toEqual(['ab', 'bc', 'ca']);
  });

});

function sized(ids: string[], w = 100, h = 40) {
  return ids.map(id => ({ id, w, h }));
}

function overlaps(nodes: ReturnType<typeof sized>, positions: Map<string, { x: number; y: number }>) {
  return nodes.some((node, i) => nodes.slice(i + 1).some(other => {
    const a = positions.get(node.id)!;
    const b = positions.get(other.id)!;
    return a.x < b.x + other.w && b.x < a.x + node.w && a.y < b.y + other.h && b.y < a.y + node.h;
  }));
}

describe('layerGraph', () => {
  it('puts each node one row below its longest chain of parents', () => {
    const nodes = sized(['a', 'b', 'c', 'd']);
    const { positions } = layerGraph(nodes, [['a', 'b'], ['b', 'c'], ['a', 'c'], ['a', 'd']]);
    const row = (id: string) => positions.get(id)!.y;
    expect(row('a')).toBe(0);
    expect(row('b')).toBe(row('a') + 40 + graphRowGap);
    expect(row('d')).toBe(row('b'));
    expect(row('c')).toBe(row('b') + 40 + graphRowGap);
    expect(overlaps(nodes, positions)).toBe(false);
  });

  it('centers each row on the widest one with the column gap between neighbours', () => {
    const nodes = [...sized(['top'], 60), ...sized(['left', 'right'], 100)];
    const { positions, width, height } = layerGraph(nodes, [['top', 'left'], ['top', 'right']]);
    expect(width).toBe(100 * 2 + graphColumnGap);
    expect(positions.get('left')!.x).toBe(0);
    expect(positions.get('right')!.x).toBe(100 + graphColumnGap);
    expect(positions.get('top')!.x).toBe((width - 60) / 2);
    expect(height).toBe(40 * 2 + graphRowGap);
  });

  it('places every node of a cycle exactly once without overlap', () => {
    const nodes = sized(['a', 'b', 'c']);
    const { positions } = layerGraph(nodes, [['a', 'b'], ['b', 'c'], ['c', 'a']]);
    expect([...positions.keys()].sort()).toEqual(['a', 'b', 'c']);
    expect(overlaps(nodes, positions)).toBe(false);
    expect(new Set([...positions.values()].map(({ y }) => y)).size).toBe(3);
  });

  it('survives self edges, duplicate edges, unknown ids and two-node cycles', () => {
    const nodes = sized(['a', 'b']);
    const { positions } = layerGraph(nodes, [['a', 'a'], ['a', 'b'], ['a', 'b'], ['b', 'a'], ['a', 'ghost'], ['ghost', 'b']]);
    expect(positions.size).toBe(2);
    expect(overlaps(nodes, positions)).toBe(false);
  });

  it('packs separate components left to right with the column gap and top-aligned rows', () => {
    const nodes = [...sized(['a', 'b']), ...sized(['x']), ...sized(['y', 'z'], 80, 90)];
    const { positions, width } = layerGraph(nodes, [['a', 'b'], ['y', 'z']]);
    expect(positions.get('a')!.x).toBe(0);
    expect(positions.get('x')!.x).toBe(100 + graphColumnGap);
    expect(positions.get('y')!.x).toBe(2 * (100 + graphColumnGap));
    expect(positions.get('a')!.y).toBe(0);
    expect(positions.get('x')!.y).toBe(0);
    expect(positions.get('y')!.y).toBe(0);
    expect(width).toBe(2 * (100 + graphColumnGap) + 80);
    expect(overlaps(nodes, positions)).toBe(false);
  });

  it('vertically centers short nodes within a taller row', () => {
    const nodes = [{ id: 'tall', w: 50, h: 100 }, { id: 'short', w: 50, h: 20 }];
    const { positions } = layerGraph(nodes, []);
    expect(positions.get('tall')!.y).toBe(0);
    expect(positions.get('short')!.y).toBe(0);
    const stacked = layerGraph(nodes, [['tall', 'short']]);
    expect(stacked.positions.get('short')!.y).toBe(100 + graphRowGap);
  });

  it('handles no nodes and does not mutate its inputs', () => {
    expect(layerGraph([], []).positions.size).toBe(0);
    expect(layerGraph([], [])).toMatchObject({ width: 0, height: 0 });
    const nodes = sized(['a', 'b']);
    const edges = [['a', 'b']] as const;
    layerGraph(nodes, edges);
    expect(nodes).toEqual(sized(['a', 'b']));
    expect(edges).toEqual([['a', 'b']]);
  });

  it('keeps a large dense cyclic graph free of overlap', () => {
    const ids = Array.from({ length: 40 }, (_, index) => 'n' + index);
    const nodes = ids.map((id, index) => ({ id, w: 40 + index % 7 * 11, h: 20 + index % 5 * 9 }));
    const edges = ids.flatMap((id, index) => [[id, ids[(index + 1) % 40]], [id, ids[(index * 7 + 3) % 40]]] as [string, string][]);
    const { positions } = layerGraph(nodes, edges);
    expect(positions.size).toBe(40);
    expect(overlaps(nodes, positions)).toBe(false);
  });
});

it('projects an active board and its nested owners without inventing a legacy board', () => {
  const original: Board = {
    ...board(['a', 'b', 'c', 'd'], { ab: ['a', 'b'], bc: ['b', 'c'], cd: ['c', 'd'] }),
    schemaVersion: 2, trees: { t: { layout: 'tree', members: ['a', 'b', 'c', 'd'], x: 0, y: 0,
      order: { roots: ['a'], children: { a: ['b'], b: ['c'], c: ['d'] } } } },
  };
  original.boxes.b.subboard = { schemaVersion: 2, boxes: { leaf: { x: 0, y: 0, text: 'Leaf' } }, arrows: {} };
  const projected = localGraph(original, ['b'])!;
  expect(projected).toMatchObject({ schemaVersion: 2, trees: { t: { layout: 'tree',
    members: ['a', 'b', 'c'], order: { children: { a: ['b'], b: ['c'] } } } } });
  expect(() => validateBoard(projected)).not.toThrow();
});
