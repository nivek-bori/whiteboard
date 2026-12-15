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
const ranked = { ...physics, engine: 'ranked' } as const;

describe('Physics in the shared placement pipeline', () => {
  it('invalidates the geometry cache without changing JSON, honors the anchor and releases members in place', () => {
    const board = example(), json = serializeBoard(board);
    const bounds = estimateBoardLayout(board).bounds;
    const rows = layoutTrees(board, bounds, ranked).positions;
    const result = layoutTrees(board, bounds, physics).positions;
    expect(result).not.toEqual(rows);
    expect(layoutTrees(board, bounds, ranked).positions).toEqual(rows);
    expect(layoutTrees(board, bounds).positions).toEqual(result);
    expect(serializeBoard(board)).toBe(json);
    const saved = materializeTreePositions(board, bounds, physics);
    expect(materializeTreePositions(saved, bounds, physics)).toBe(saved);
    const tree = Object.values(board.trees!)[0];
    const x = tree.members.flatMap(id => { const r = result.get(id)!; return [r.x, r.x + r.w]; });
    expect((Math.min(...x) + Math.max(...x)) / 2).toBeCloseTo(tree.x, 5);
    expect(Math.min(...tree.members.map(id => result.get(id)!.y))).toBeCloseTo(tree.y, 5);
    const moved = layoutTrees(moveNodes(saved, [tree.members[0]], 35, -11), bounds, physics).positions;
    for (const id of tree.members) {
      expect(moved.get(id)!.x).toBeCloseTo(result.get(id)!.x + 35);
      expect(moved.get(id)!.y).toBeCloseTo(result.get(id)!.y - 11);
    }
    const id = tree.members[1];
    expect(ungroupNodes(board, [id], result).boxes[id]).toMatchObject({x:result.get(id)!.x,y:result.get(id)!.y});
  });

  it.each([0, 0.5, 1])('keeps routable, non-overlapping labels across spacing changes at blend %s', blend => {
    const board = example(), bounds = estimateBoardLayout(board).bounds;
    const tree = Object.values(board.trees!)[0];
    const depths = treeDepths(treeChildren(tree.members, Object.values(board.arrows)));
    const spans: number[] = [];
    for (const spacing of [0.5, 1, 1.5]) {
      const mode = { ...physics, spacing, blend };
      const placed = layoutTrees(board, bounds, mode).positions;
      const reordered = { ...structuredClone(board), arrows: Object.fromEntries(Object.entries(board.arrows).reverse()) };
      expect(layoutTrees(reordered, bounds, mode).positions).toEqual(placed);
      expect(getArrowRoutes(board, [...placed].map(([id, rect]) => ({ id, rect })), 0.1).blocked).toEqual([]);
      const positions = tree.members.map(id => placed.get(id)!);
      let irregular = false;
      for (const [i, first] of positions.entries()) {
        for (let j = 0; j < i; j++) {
          const second = positions[j];
          expect(first.x + first.w <= second.x || second.x + second.w <= first.x
            || first.y + first.h <= second.y || second.y + second.h <= first.y).toBe(true);
          irregular ||= depths.get(tree.members[i]) === depths.get(tree.members[j]) && Math.abs(first.y - second.y) > 2;
        }
      }
      expect(irregular).toBe(true);
      spans.push(Math.max(...positions.map(rect => rect.y + rect.h)) - Math.min(...positions.map(rect => rect.y)));
    }
    expect(spans[0]).toBeLessThan(spans[1]);
    expect(spans[1]).toBeLessThan(spans[2]);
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
