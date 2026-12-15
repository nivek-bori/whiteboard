import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { parseBoard, serializeBoard, treeChildren, treeDepths } from '../../src/shared/board';
import { estimateBoardLayout } from '../../src/shared/estimated-bounds';
import { getArrowRoutes } from '../../src/renderer/editor/viewport';
import { layoutTrees, materializeTreePositions, moveNodes, ungroupNodes } from '../../src/shared/trees';
import { routeScene } from '../../src/shared/tree-layout-fan';
import type { LayoutNode } from '../../src/shared/tree-layout';
import type { Rect } from '../../src/shared/geometry';

const example = () => parseBoard(readFileSync('examples/field-study.whiteboard', 'utf8'));
const physics = { engine: 'physics', blend: 1, spacing: 1 } as const;

describe('Physics in the shared placement pipeline', () => {
  it('invalidates the geometry cache without changing JSON, honors the anchor and releases members in place', () => {
    const board = example(), json = serializeBoard(board);
    const bounds = estimateBoardLayout(board).bounds;
    const ranked = layoutTrees(board, bounds).positions;
    const result = layoutTrees(board, bounds, physics).positions;
    expect(result).not.toEqual(ranked);
    expect(layoutTrees(board, bounds).positions).toEqual(ranked);
    expect(serializeBoard(board)).toBe(json);
    const saved = materializeTreePositions(board, bounds, physics);
    expect(materializeTreePositions(saved, bounds, physics)).toBe(saved);
    const tree = Object.values(board.trees!)[0];
    const x = tree.members.flatMap(id => { const r = result.get(id)!; return [r.x, r.x + r.w]; });
    expect((Math.min(...x) + Math.max(...x)) / 2).toBeCloseTo(tree.x, 5);
    const moved = layoutTrees(moveNodes(saved, [tree.members[0]], 35, -11), bounds, physics).positions;
    for (const id of tree.members) {
      expect(moved.get(id)!.x).toBeCloseTo(result.get(id)!.x + 35);
      expect(moved.get(id)!.y).toBeCloseTo(result.get(id)!.y - 11);
    }
    const id = tree.members[1];
    expect(ungroupNodes(board, [id], result).boxes[id]).toMatchObject({x:result.get(id)!.x,y:result.get(id)!.y});
  });

  it.each([0, 0.5, 1])('keeps aligned, ordered, routable ranks across spacing changes at blend %s', blend => {
    const board = example(), bounds = estimateBoardLayout(board).bounds;
    const tree = Object.values(board.trees!)[0];
    const depths = treeDepths(treeChildren(tree.members, Object.values(board.arrows)));
    const gaps: number[][] = [];
    let order: string[] | undefined;
    for (const spacing of [0.5, 1, 1.5]) {
      const mode = { ...physics, spacing, blend };
      const placed = layoutTrees(board, bounds, mode).positions;
      const reordered = { ...structuredClone(board), arrows: Object.fromEntries(Object.entries(board.arrows).reverse()) };
      expect(layoutTrees(reordered, bounds, mode).positions).toEqual(placed);
      expect(getArrowRoutes(board, [...placed].map(([id, rect]) => ({id,rect})), 0.1).blocked).toEqual([]);
      const sorted = [...tree.members].sort((a,b) => depths.get(a)! - depths.get(b)! || placed.get(a)!.x - placed.get(b)!.x);
      order ??= sorted;
      expect(sorted).toEqual(order);
      const spaces: number[] = [];
      for (let i = 1; i < sorted.length; i++) {
        const prev = placed.get(sorted[i-1])!, next = placed.get(sorted[i])!;
        if (depths.get(sorted[i]) === depths.get(sorted[i-1])) {
          expect(prev.y).toBe(next.y);
          expect(next.x - prev.x - prev.w).toBeGreaterThanOrEqual(63 * spacing - 1e-5);
          spaces.push((next.x - prev.x - prev.w) / spacing);
        } else expect(next.y).toBeGreaterThan(prev.y + prev.h);
      }
      gaps.push(spaces);
    }
    for (const row of gaps) row.forEach((v, i) => expect(v).toBeCloseTo(gaps[1][i], 4));
  });

  it('invalidates cached routes when an unrelated obstacle moves into and out of a path', () => {
    const nodes: LayoutNode[] = [0, 1, 2, 3].map(index=>({ index, rank:index, w:80, h:32, parents:[], children:[] }));
    const edges = [[nodes[0],nodes[2]]] as const;
    const positions = (obstacle:number, far:number) => new Map<LayoutNode,Rect>(nodes.map((node,i) =>
      [node, { x: [0,obstacle,0,far][i], y:i*120, w:80, h:32 }]));
    const cache = { previous:positions(200,300), paths:new Map() };
    const bends:number[] = [];
    for (const [i, x] of [200,0,0,10,-200,0,200].entries()) {
      const candidate = positions(x, 280 + 5*i);
      const actual = routeScene(candidate, edges, cache);
      expect(actual).toEqual(routeScene(candidate, edges));
      bends.push(actual.turns);
    }
    expect(bends[0]).toBe(0);
    expect(bends[1]).toBeGreaterThan(0);
    expect(bends.at(-1)).toBe(0);
  });
});
