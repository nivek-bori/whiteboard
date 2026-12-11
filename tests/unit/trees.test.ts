import { describe, expect, it } from 'vitest';
import {
  BOARD_COORDINATE_LIMIT, emptyBoard, parseBoard, serializeBoard, validateBoard, type Arrow, type Board, type Tree,
} from '../../src/shared/board';
import { addBox, canConnect, connect, removeEntity, updateBox } from '../../src/shared/commands';
import type { Rect } from '../../src/shared/geometry';
import {
  canTreeConnect, groupNodes, layoutTree, layoutTrees, materializeTreePositions, moveNodes, TreeNode, ungroupNodes,
} from '../../src/shared/trees';

function boardWith(ids: readonly string[], arrows: Record<string, Arrow> = {}): Board {
  return {
    ...emptyBoard(),
    boxes: Object.fromEntries(ids.map((id, i) => [id, { x: 100 * i, y: 20 * i, text: id }])),
    arrows,
  };
}

function boxBounds(board: Board): Map<string, Rect> {
  return new Map(Object.entries(board.boxes).map(([id, box]) => [id, { x: box.x, y: box.y, w: 60, h: 24 }]));
}

const branch = (members: string[], x = 100, y = 50): Tree => ({ members, x, y });

describe('tree board format', () => {
  it('keeps legacy JSON canonical and preserves tree member order and opaque tree IDs', () => {
    const board = boardWith(['constructor', 'b', 'c']);
    const legacy = serializeBoard(board);
    expect(serializeBoard(parseBoard(legacy))).toBe(legacy);
    expect(parseBoard(legacy)).not.toHaveProperty('trees');

    const withTrees = { ...board, trees: { toString: branch(['constructor']), A: branch(['c', 'b']) } };
    const canonical = serializeBoard(withTrees);
    const parsed = parseBoard(canonical);
    expect(Object.getPrototypeOf(parsed.trees)).toBeNull();
    expect(Object.keys(parsed.trees!)).toEqual(['A', 'toString']);
    expect(parsed.trees!.A.members).toEqual(['c', 'b']);
    expect(parsed.trees!['toString']).toEqual(branch(['constructor']));
    expect(serializeBoard(parsed)).toBe(canonical);
    expect(() => validateBoard({ ...board, trees: { A: branch(['constructor', 'constructor']) } }))
      .toThrow(/remove duplicate tree members/);
  });

  it('rejects empty groups, missing or shared members, colliding IDs and invalid anchor coordinates', () => {
    const board = boardWith(['a', 'b'], { ab: { from: 'a', to: 'b' } });
    expect(() => validateBoard({ ...board, trees: { A: branch([]) } })).toThrow(/add at least one member/);
    expect(() => validateBoard({ ...board, trees: { A: branch(['missing']) } })).toThrow(/does not exist/);
    expect(() => validateBoard({ ...board, trees: { A: branch(['a']), B: branch(['a', 'b']) } }))
      .toThrow(/already belongs to tree "A"/);
    for (const id of ['a', 'ab']) {
      expect(() => validateBoard({ ...board, trees: { [id]: branch(['b']) } })).toThrow(/distinct tree ID/);
    }
    expect(() => validateBoard({ ...board, trees: { A: branch(['a'], Infinity) } })).toThrow(/expected a finite number/);
    expect(() => validateBoard({ ...board, trees: { A: branch(['a'], 0, 1_000_001) } })).toThrow(/must be <=/);
  });
});

describe('generic tree layout', () => {
  function genericNode(id: string, w: number, h = 20) {
    return new TreeNode(id, { paint: Symbol(id) }, { x: 0, y: 0, w, h });
  }

  it('keeps the highest-degree center fixed next to a much wider lower-degree member', () => {
    const first = genericNode('first', 16);
    const other = genericNode('other', 300);
    const child = genericNode('child', 50);
    const anchor = { x: 500, y: 300 };
    const { placements, guides } = layoutTree([other, first, child], [{ from: 'first', to: 'child' }], anchor);
    const [highest, lowest] = placements;
    expect(highest.node).toBe(first);
    expect(highest.rect.x + highest.rect.w / 2).toBe(anchor.x);
    expect(lowest.node).toBe(other);
    expect(lowest.rect.x + lowest.rect.w).toBeLessThan(highest.rect.x);
    expect(guides[0].x1 + guides[0].x2).toBe(anchor.x * 2);
    expect(guides[0].x1).toBeLessThan(lowest.rect.x);
  });

  it('preserves degree ranking and tie order by center distance across a wide five-member row', () => {
    const members = [
      genericNode('lowest', 32),
      genericNode('middle', 400),
      genericNode('firstTie', 16, 120),
      genericNode('highest', 24),
      genericNode('secondTie', 16),
    ];
    const children = ['a', 'b', 'c'].map((id) => genericNode(id, 64));
    const edges = [
      ...children.map(({ id }) => ({ from: 'highest', to: id })),
      { from: 'middle', to: 'a' },
      { from: 'middle', to: 'b' },
      { from: 'firstTie', to: 'a' },
      { from: 'secondTie', to: 'c' },
    ];
    const anchor = { x: 73, y: 114 };
    const { placements, guides } = layoutTree([...members, ...children], edges, anchor);
    const root = placements.filter(({ rect }) => rect.y === anchor.y);
    expect(root.map(({ node }) => node.id)).toEqual(['highest', 'middle', 'firstTie', 'secondTie', 'lowest']);
    const distances = root.map(({ rect }) => Math.abs(rect.x + rect.w / 2 - anchor.x));
    expect(distances[0]).toBe(0);
    expect(distances[2]).toBeGreaterThan(distances[1]);
    expect(distances[4]).toBeGreaterThan(distances[3]);
    expect(distances).toEqual([...distances].sort((a, b) => a - b));
    const leftToRight = root.map(({ rect }) => rect).sort((a, b) => a.x - b.x);
    for (let i = 1; i < leftToRight.length; i++) {
      expect(leftToRight[i].x).toBeGreaterThan(leftToRight[i - 1].x + leftToRight[i - 1].w);
    }
    expect(guides[0].y).toBeGreaterThan(anchor.y + 120);
    expect(guides[0].y).toBeLessThan(placements.find(({ node }) => node.id === 'a')!.rect.y);
  });

  it('uses the deepest parent, preserves isolated roots, and ignores arrows outside the tree', () => {
    const board = boardWith(['a', 'b', 'c', 'd', 'e', 'isolated', 'outside'], {
      ab: { from: 'a', to: 'b' }, ac: { from: 'a', to: 'c' }, bd: { from: 'b', to: 'd' },
      ce: { from: 'c', to: 'e' }, ed: { from: 'e', to: 'd' },
      dout: { from: 'd', to: 'outside' }, outa: { from: 'outside', to: 'a' },
    });
    board.trees = { diagram: branch(['a', 'b', 'c', 'd', 'e', 'isolated']) };
    validateBoard(board);

    const bounds = boxBounds(board);
    bounds.set('c', { ...bounds.get('c')!, h: 150 });
    const { positions, guides } = layoutTrees(board, bounds);
    expect(positions.has('outside')).toBe(false);
    expect(guides.map(({ row }) => row)).toEqual([0, 1, 2, 3]);
    expect(new Set(guides.map(({ x1, x2 }) => x1 + x2))).toEqual(new Set([200]));
    expect(positions.get('a')!.y).toBe(positions.get('isolated')!.y);
    expect(positions.get('b')!.y).toBe(positions.get('c')!.y);
    expect(positions.get('e')!.y).toBeGreaterThan(positions.get('c')!.y + 150);
    expect(positions.get('d')!.y).toBeGreaterThan(positions.get('e')!.y);
    const fewerEdges = removeEntity(board, 'ed');
    expect(layoutTrees(fewerEdges, bounds).positions.get('d')!.y).toBe(positions.get('e')!.y);
  });

  it('validates and lays out long chains iteratively', () => {
    const ids = Array.from({ length: 12_000 }, (_, i) => `n${i}`);
    const arrows = Object.fromEntries(ids.slice(1).map((id, i) => [`e${i}`, { from: ids[i], to: id }]));
    const board = boardWith(ids, arrows);
    for (const box of Object.values(board.boxes)) box.x = 0;
    board.trees = { diagram: branch(ids) };
    validateBoard(board);
    expect(canConnect(board, ids.at(-1)!, ids[0])).toBe(false);
    expect(layoutTrees(board, boxBounds(board)).guides.at(-1)?.row).toBe(ids.length - 1);
  });
});

describe('tree transactions', () => {
  it('extends and merges entire groups while reusing the first existing ID and anchor', () => {
    const board = boardWith(['a', 'b', 'c', 'd', 'e']);
    const bounds = boxBounds(board);
    const first = groupNodes(board, ['a', 'b'], 'first', bounds);
    expect(first.trees?.first).toEqual(branch(['a', 'b'], 80, 0));
    const second = groupNodes(first, ['c', 'd'], 'second', bounds);
    const merged = groupNodes(second, ['e', 'b', 'c', 'e', 'missing'], 'unused', bounds);
    expect(merged.trees).toEqual({ first: branch(['a', 'b', 'c', 'd', 'e'], 80, 0) });
    expect(groupNodes(merged, ['b', 'd'], 'unused', bounds)).toBe(merged);
    expect(second.trees?.second.members).toEqual(['c', 'd']);
  });

  it('rejects a new internal cycle atomically and allows cross-tree cycles', () => {
    const board = boardWith(['a', 'b', 'c'], { ab: { from: 'a', to: 'b' }, bc: { from: 'b', to: 'c' } });
    const bounds = boxBounds(board);
    const tree = groupNodes(board, ['a', 'b'], 'diagram', bounds);
    expect(canTreeConnect(tree, 'b', 'a')).toBe(false);
    expect(connect(tree, 'ba', 'b', 'a')).toBe(tree);
    expect(canTreeConnect(tree, 'a', 'b')).toBe(true);
    expect(canConnect(tree, 'a', 'b')).toBe(false);
    expect(connect(tree, 'diagram', 'c', 'a')).toBe(tree);
    expect(addBox(tree, 'diagram', { x: 0, y: 0, text: 'collision' })).toBe(tree);

    const crossTree = connect(tree, 'ca', 'c', 'a');
    expect(crossTree.trees).toBe(tree.trees);
    expect(crossTree.arrows.ca).toEqual({ from: 'c', to: 'a' });
    const prior = serializeBoard(crossTree);
    expect(() => groupNodes(crossTree, ['a', 'c'], 'unused', bounds)).toThrow(/cannot form a cycle/);
    expect(serializeBoard(crossTree)).toBe(prior);
  });

  it('materializes effective positions and releases members in place while pruning empty groups', () => {
    const plain = boardWith(['a', 'b'], { ab: { from: 'a', to: 'b' } });
    const board = groupNodes(plain, ['a', 'b'], 'diagram', boxBounds(plain));
    const measured = boxBounds(board);
    const layout = layoutTrees(board, measured);
    const materialized = materializeTreePositions(board, measured);
    expect(materialized.boxes.b).toMatchObject({ x: layout.positions.get('b')!.x, y: layout.positions.get('b')!.y });
    expect(materializeTreePositions(materialized, measured)).toBe(materialized);
    expect(board.boxes).toBe(plain.boxes);

    const released = ungroupNodes(board, ['b'], layout.positions);
    expect(released.boxes.b).toEqual(materialized.boxes.b);
    expect(released.trees!.diagram.members).toEqual(['a']);
    expect(released.arrows).toBe(board.arrows);

    const removed = removeEntity(released, 'a');
    expect(removed).not.toHaveProperty('trees');
    expect(removed.arrows).toEqual({});
    expect(released.trees!.diagram.members).toEqual(['a']);
    expect(ungroupNodes(released, ['a'], layout.positions)).not.toHaveProperty('trees');
  });

  it('clamps persisted positions without changing derived geometry at the coordinate limit', () => {
    const limit = BOARD_COORDINATE_LIMIT;
    const board = boardWith(['a', 'b'], { ab: { from: 'a', to: 'b' } });
    board.trees = { diagram: branch(['a', 'b'], -limit, limit) };
    const measured = boxBounds(board);
    const { positions } = layoutTrees(board, measured);
    expect(positions.get('b')!.x).toBeLessThan(-limit);
    expect(positions.get('b')!.y).toBeGreaterThan(limit);
    const snapshot = materializeTreePositions(board, measured);
    expect(snapshot.boxes.b).toMatchObject({ x: -limit, y: limit });
    expect(layoutTrees(snapshot, boxBounds(snapshot)).positions).toEqual(positions);
    expect(ungroupNodes(board, ['b'], positions).boxes.b).toEqual(snapshot.boxes.b);
    validateBoard(snapshot);
  });

  it('keeps clamped moves schema-valid when adding a fractional coordinate rounds up', () => {
    const limit = BOARD_COORDINATE_LIMIT;
    const board = boardWith(['a']);
    const start = -limit + 2 / 71;
    board.boxes.a.x = start;
    board.trees = { diagram: branch(['a'], start) };
    const moved = moveNodes(board, ['a'], limit * 2, 0);
    expect(moved.boxes.a.x).toBe(limit);
    expect(moved.trees?.diagram.x).toBe(limit);
    validateBoard(moved);
  });

  it('translates each selected tree and standalone node once using a shared clamped delta', () => {
    const limit = BOARD_COORDINATE_LIMIT;
    const board = boardWith(['a', 'b', 'c', 'd']);
    board.trees = { diagram: branch(['a', 'b'], limit - 20, 0) };
    board.boxes.c.x = limit - 8;
    const moved = moveNodes(board, ['a', 'b', 'c', 'c'], 100, 10);
    expect(moved.trees!.diagram).toEqual(branch(['a', 'b'], limit - 12, 10));
    expect(moved.boxes.a).toMatchObject({ x: 8, y: 10 });
    expect(moved.boxes.b).toMatchObject({ x: 108, y: 30 });
    expect(moved.boxes.c).toMatchObject({ x: limit, y: 50 });
    expect(moved.boxes.d).toBe(board.boxes.d);
    expect(moveNodes(moved, ['c'], 1, 0)).toBe(moved);
    expect(moveNodes(board, ['a'], Infinity, 0)).toBe(board);
    expect(moveNodes(board, ['diagram'], 8, 10)).toBe(board);

    const codexMove = updateBox(board, 'a', { x: 14, y: 6 });
    expect(codexMove.trees!.diagram).toEqual(branch(['a', 'b'], limit - 6, 6));
    expect(codexMove.boxes.b).toMatchObject({ x: 114, y: 26 });
    const resize = updateBox(board, 'a', { x: 4, width: 28 });
    expect(resize.trees).toBe(board.trees);
    expect(resize.boxes.b).toBe(board.boxes.b);
    expect(resize.boxes.a).toMatchObject({ x: 4, width: 28 });
  });
});
