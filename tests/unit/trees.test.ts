import { describe, expect, it } from 'vitest';
import {
  BOARD_COORDINATE_LIMIT, emptyBoard, parseBoard, serializeBoard, validateBoard, type Arrow, type Board, type Tree,
} from '../../src/shared/board';
import { addBox, canConnect, connect, removeEntity, updateBox } from '../../src/shared/commands';
import { clipArrowShaft, segmentIntersectsRect, TREE_ARROW_CLEARANCE, type Point, type Rect } from '../../src/shared/geometry';
import { defaultTreeLayoutMode, treeLayoutBlend, type TreeLayoutStructure } from '../../src/shared/tree-layout-mode';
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

const ranked = (structure: TreeLayoutStructure = 'crossings', spacing = 1) => ({
  engine: 'ranked' as const, blend: treeLayoutBlend(structure), spacing,
});

describe('generic tree layout', () => {
  function genericNode(id: string, w: number, h = 20) {
    return new TreeNode(id, { paint: Symbol(id) }, { x: 0, y: 0, w, h });
  }

  const center = (rect: Rect) => rect.x + rect.w / 2;
  const rightEdge = (rect: Rect) => rect.x + rect.w;

  it('centers compact branches over their children and separates disconnected roots', () => {
    const root = genericNode('root', 90, 34);
    const nodes = [
      root, genericNode('left', 120, 100), genericNode('right', 70),
      genericNode('short', 32), genericNode('wide', 360), genericNode('tip1', 54), genericNode('tip2', 72),
      genericNode('isolated', 200), genericNode('isolatedTip', 260),
    ];
    const edges = [
      { from: 'root', to: 'left' }, { from: 'root', to: 'right' },
      { from: 'left', to: 'short' }, { from: 'left', to: 'wide' },
      { from: 'right', to: 'tip1' }, { from: 'right', to: 'tip2' },
      { from: 'isolated', to: 'isolatedTip' },
    ];
    const anchor = { x: 500, y: 300 };
    const layout = layoutTree(nodes, edges, anchor, ranked('compact'));
    const { placements } = layout;
    const rects = Object.fromEntries(placements.map(({ node, rect }) => [node.id, rect]));
    const { left, right, short, wide, tip1, tip2, isolated, isolatedTip } = rects;
    expect(placements[0].node).toBe(root);
    expect(rects.root).toMatchObject({ w: 90, h: 34, y: anchor.y });
    expect(left.h).toBe(100);
    expect(wide.w).toBe(360);
    expect(center(left)).toBeCloseTo((short.x + rightEdge(wide)) / 2);
    expect(center(right)).toBeCloseTo((tip1.x + rightEdge(tip2)) / 2);
    expect(center(rects.root)).toBeCloseTo((left.x + rightEdge(right)) / 2);
    expect(center(isolated)).toBeCloseTo(center(isolatedTip));
    expect((short.x + rightEdge(isolatedTip)) / 2).toBeCloseTo(anchor.x);

    const leafGap = wide.x - rightEdge(short);
    const branchGap = tip1.x - rightEdge(wide);
    const rootGap = isolatedTip.x - rightEdge(tip2);
    expect(leafGap).toBeGreaterThan(36);
    expect(branchGap).toBeGreaterThan(36);
    expect(rootGap).toBeGreaterThan(leafGap);
    expect(rootGap).toBeLessThan(200);
    expect(short.y - (left.y + left.h)).toBeGreaterThan(36);
    expect(layoutTree(nodes, [...edges].reverse(), anchor, ranked('compact'))).toEqual(layout);
    expect(Object.keys(layout)).toEqual(['placements']);
  });

  it('scales horizontal and vertical gaps linearly while preserving measured box sizes', () => {
    const nodes = ['root', 'a', 'b'].map(id => genericNode(id, 60, 32));
    const edges = [{ from: 'root', to: 'a' }, { from: 'root', to: 'b' }];
    for (const spacing of [0.5, 0.75, 1, 1.25, 1.5]) {
      const { placements } = layoutTree(nodes, edges, { x: 0, y: 0 }, ranked('compact', spacing));
      const [root, a, b] = placements.map(p => p.rect);
      expect(b.x - rightEdge(a)).toBeCloseTo(63 * spacing);
      expect(a.y - root.y - root.h).toBeCloseTo(76 * 1.1 * spacing);
      expect(a.w).toBe(60);
      expect(a.h).toBe(32);
    }
  });

  it('puts the busiest sibling near the middle and gives fan-out more clearance', () => {
    const ids = ['root', 'left', 'right', 'busy', 'a', 'b', 'c'];
    const nodes = ids.map((id) => genericNode(id, 64));
    const edges = [
      ...['left', 'right', 'busy'].map((to) => ({ from: 'root', to })),
      ...['a', 'b', 'c'].map((to) => ({ from: 'busy', to })),
    ];
    const anchor = { x: 73, y: 114 };
    const { placements } = layoutTree(nodes, edges, anchor, ranked());
    const { root, left, right, busy, a } = Object.fromEntries(placements.map(({ node, rect }) => [node.id, rect]));
    expect(center(busy)).toBeCloseTo(center(root));
    expect(center(left)).toBeLessThan(center(busy));
    expect(center(right)).toBeGreaterThan(center(busy));

    const chain = layoutTree(nodes.slice(0, 2), [edges[0]], anchor, ranked()).placements;
    const chainStep = chain[1].rect.y - chain[0].rect.y;
    expect(busy.y - root.y).toBeGreaterThan(chainStep);
    expect(a.y - busy.y).toBeGreaterThan(chainStep);
  });

  it('centers a many-child sibling ahead of a many-parent leaf', () => {
    const ids = ['root', 'otherA', 'otherB', 'otherC', 'busy', 'shared', 'spare', 'tipA', 'tipB'];
    const nodes = ids.map((id) => genericNode(id, 64));
    const edges = [
      ...['busy', 'shared', 'spare'].map((to) => ({ from: 'root', to })),
      ...['otherA', 'otherB', 'otherC'].map((from) => ({ from, to: 'shared' })),
      { from: 'busy', to: 'tipA' }, { from: 'busy', to: 'tipB' },
    ];
    const { placements } = layoutTree(nodes, edges, { x: 0, y: 0 }, ranked('compact'));
    const rects = Object.fromEntries(placements.map(({ node, rect }) => [node.id, rect]));
    expect(center(rects.busy)).toBeCloseTo(center(rects.root));
    expect(center(rects.busy)).toBeGreaterThan(Math.min(center(rects.shared), center(rects.spare)));
    expect(center(rects.busy)).toBeLessThan(Math.max(center(rects.shared), center(rects.spare)));
  });

  it('draws a shared target once and pulls it toward its other parent', () => {
    const nodes = [
      genericNode('root', 40), genericNode('left', 60), genericNode('right', 1500),
      genericNode('shared', 60), genericNode('sibling', 60),
    ];
    const edges = [
      { from: 'root', to: 'left' }, { from: 'root', to: 'right' },
      { from: 'left', to: 'shared' }, { from: 'left', to: 'sibling' },
    ];
    const anchor = { x: 0, y: 0 };
    const unshared = Object.fromEntries(layoutTree(nodes, edges, anchor, ranked()).placements.map(({ node, rect }) => [node.id, rect]));
    const dagEdges = [...edges, { from: 'right', to: 'shared' }];
    const dag = layoutTree(nodes, dagEdges, anchor, ranked());
    const rects = Object.fromEntries(dag.placements.map(({ node, rect }) => [node.id, rect]));
    expect(dag.placements).toHaveLength(nodes.length);
    expect(dag).toEqual(layoutTree(nodes, [...dagEdges].reverse(), anchor, ranked()));
    expect(Math.abs(center(rects.right) - center(rects.shared)))
      .toBeLessThan(Math.abs(center(unshared.right) - center(unshared.shared)));
    for (const parent of [rects.left, rects.right]) expect(rects.shared.y).toBeGreaterThan(parent.y + parent.h);
  });

  it('fills open slots between structural branches and keeps gaps proportional through the distance slider', () => {
    const ids = ['root', 'left', 'leaf', 'chain', 'tip', 'right', ...Array.from({length:12}, (_,i) => 'c'+i)];
    const nodes = ids.map((id,i) => genericNode(id,i > 5 ? 180 : 65,28));
    const siblings = ['left', 'leaf', 'chain', 'right'];
    const edges = [...siblings.map(to => ({from:'root',to})), {from:'chain',to:'tip'},
      ...ids.slice(6).map((to,i) => ({from:i < 6 ? 'left' : 'right',to}))];
    for (const blend of [0,0.5,1]) {
      const row = (spacing: number) => layoutTree(nodes, edges, {x:0,y:0}, ranked(blend, spacing)).placements
        .filter(({node}) => siblings.includes(node.id)).sort((a,b) => a.rect.x - b.rect.x);
      const baseline = row(1);
      const clear = (values: typeof baseline) => values.slice(1).map((entry,i) => entry.rect.x - rightEdge(values[i].rect));
      const gaps = clear(baseline);
      expect(Math.max(...gaps)-Math.min(...gaps)).toBeLessThan(1);
      expect(baseline.slice(1,-1).map(v=>v.node.id).sort()).toEqual(['chain','leaf']);
      for (const spacing of [0.5,0.8,1.2,1.5]) {
        const scaled = row(spacing);
        expect(scaled.map(v=>v.node.id)).toEqual(baseline.map(v=>v.node.id));
        clear(scaled).forEach((gap,i) => expect(gap).toBeCloseTo(gaps[i]*spacing));
      }
    }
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
    const layout = layoutTrees(board, bounds, ranked());
    const { positions } = layout;
    expect(positions.has('outside')).toBe(false);
    expect(Object.keys(layout)).toEqual(['positions']);
    expect(positions.get('a')!.y).toBe(positions.get('isolated')!.y);
    expect(positions.get('b')!.y).toBe(positions.get('c')!.y);
    expect(positions.get('e')!.y).toBeGreaterThan(positions.get('c')!.y + 150);
    expect(positions.get('d')!.y).toBeGreaterThan(positions.get('e')!.y);
    const fewerEdges = removeEntity(board, 'ed');
    const reduced = layoutTrees(fewerEdges, bounds, ranked()).positions;
    expect(reduced.get('d')!.y).toBe(reduced.get('e')!.y);
    expect(reduced.get('d')!.y).toBeGreaterThan(reduced.get('b')!.y + reduced.get('b')!.h);
  });

  const modes = ['compact', 0.35, 0.65, 'crossings'] as const;

  it.each(modes)('leaves room for label clearance between nodes in %s mode', (mode) => {
    const nodes = ['root', 'left', 'right'].map((id) => genericNode(id, 60));
    const edges = ['left', 'right'].map((to) => ({ from: 'root', to }));
    const { placements } = layoutTree(nodes, edges, { x: 0, y: 0 }, ranked(mode));
    const { root, left, right } = Object.fromEntries(placements.map(({ node, rect }) => [node.id, rect]));
    expect(right.x - rightEdge(left)).toBeCloseTo(63);
    expect(left.y - (root.y + root.h)).toBeCloseTo(76 * 1.1);
  });

  it.each(modes)('aligns longest-path ranks across components in %s mode', (mode) => {
    const nodes = [
      genericNode('root', 60, 24), genericNode('tall', 60, 200), genericNode('low', 60, 24),
      genericNode('belowTall', 60, 24), genericNode('belowLow', 60, 24),
      genericNode('otherRoot', 60, 120), genericNode('otherChild', 60, 28), genericNode('otherLeaf', 60, 24),
    ];
    const edges = [
      { from: 'root', to: 'tall' }, { from: 'root', to: 'low' },
      { from: 'tall', to: 'belowTall' }, { from: 'low', to: 'belowLow' },
      { from: 'otherRoot', to: 'otherChild' }, { from: 'otherChild', to: 'otherLeaf' },
      { from: 'root', to: 'belowTall' },
    ];
    const { placements } = layoutTree(nodes, edges, { x: 0, y: 0 }, ranked(mode));
    const rects = Object.fromEntries(placements.map(({ node, rect }) => [node.id, rect]));
    expect(rects.root.y).toBe(rects.otherRoot.y);
    expect(rects.tall.y).toBe(rects.low.y);
    expect(rects.tall.y).toBe(rects.otherChild.y);
    expect(rects.belowTall.y).toBe(rects.belowLow.y);
    expect(rects.belowTall.y).toBe(rects.otherLeaf.y);
    expect(rects.tall.y).toBeCloseTo(120 + 80 * 1.1);
    expect(rects.belowTall.y).toBeCloseTo(rects.tall.y + 200 + 72 * 1.1);
    for (const { from, to } of edges) expect(rects[to].y).toBeGreaterThan(rects[from].y + rects[from].h);
  });

  it('improves different geometric objectives on a multi-parent DAG', () => {
    const sizes = [[120, 168], [100, 72], [80, 120], [60, 168], [80, 24], [100, 120], [100, 120], [80, 120]];
    const nodes = Array.from('abcdefgh', (id, i) => genericNode(id, sizes[i][0], sizes[i][1]));
    const edges = ['ab', 'be', 'bf', 'bg', 'cd', 'ch', 'de', 'fg', 'gh']
      .map(([from, to]) => ({ from, to }));
    const anchor = { x: 73, y: 55 };

    const orientation = (a: Point, b: Point, p: Point) => (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
    function metrics(mode: TreeLayoutStructure) {
      const layout = layoutTree(nodes, edges, anchor, ranked(mode));
      expect(layoutTree(nodes, [...edges].reverse(), anchor, ranked(mode))).toEqual(layout);
      const rects = new Map(layout.placements.map(({ node, rect }) => [node.id, rect]));
      const shafts = edges.map(({ from, to }) => {
        const parent = rects.get(from)!;
        const child = rects.get(to)!;
        expect(child.y).toBeGreaterThan(parent.y + parent.h);
        return clipArrowShaft(parent, child, TREE_ARROW_CLEARANCE, TREE_ARROW_CLEARANCE)!;
      });
      let length = 0;
      let crossings = 0;
      let labelHits = 0;
      for (const [i, { start: a, end: b }] of shafts.entries()) {
        length += Math.hypot(a.x - b.x, a.y - b.y);
        for (const { start: c, end: d } of shafts.slice(0, i)) {
          if (orientation(a, b, c) * orientation(a, b, d) < 0
            && orientation(c, d, a) * orientation(c, d, b) < 0) crossings++;
        }
        const { from, to } = edges[i];
        for (const [id, rect] of rects) {
          if (id !== from && id !== to && segmentIntersectsRect(a, b, rect, 4)) labelHits++;
        }
      }
      const rectangles = [...rects.values()];
      for (const [i, a] of rectangles.entries()) {
        for (const b of rectangles.slice(0, i)) {
          expect(a.y >= b.y + b.h || b.y >= a.y + a.h || a.x >= rightEdge(b) || b.x >= rightEdge(a)).toBe(true);
        }
      }
      return { length, crossings, labelHits, rectangles };
    }

    const [compact, early, middle, late, crossings] = (['compact', 0.15, 0.5, 0.8, 'crossings'] as const).map(metrics);
    expect(middle.length).toBeLessThan(compact.length);
    expect(middle.length).toBeLessThan(crossings.length);
    expect(early.crossings).toBeLessThan(compact.crossings);
    expect(crossings.crossings).toBeLessThan(compact.crossings);
    expect(crossings.labelHits).toBe(0);
    expect(middle.labelHits).toBeGreaterThan(crossings.labelHits);
    expect(new Set([compact, early, middle, late, crossings].map((entry) => JSON.stringify(entry.rectangles))).size).toBe(5);
    for (let percent = 0; percent <= 100; percent++) {
      const { rectangles } = metrics(percent / 100);
      expect(rectangles.map(({ y }) => y)).toEqual(compact.rectangles.map(({ y }) => y));
    }
    expect(defaultTreeLayoutMode).toBe('crossings');
    expect(layoutTree(nodes, edges, anchor)).toEqual(layoutTree(nodes, edges, anchor, 'crossings'));
    expect(layoutTree(nodes, edges, anchor, 1)).toEqual(layoutTree(nodes, edges, anchor, 'crossings'));
    expect(layoutTree(nodes, edges, anchor, 0)).toEqual(layoutTree(nodes, edges, anchor, 'compact'));

    const ids = nodes.map(({ id }) => id);
    const board = boardWith(ids, Object.fromEntries(edges.map((edge) => [edge.from + edge.to, edge])));
    const grouped = { ...board, trees: { example: { ...anchor, members: ids } } };
    const measured = new Map(nodes.map(({ id, bounds }) => [id, bounds]));
    const compactPositions = layoutTrees(grouped, measured, ranked('compact')).positions;
    const crossingPositions = layoutTrees(grouped, measured, ranked()).positions;
    expect(crossingPositions).not.toEqual(compactPositions);
    const materialized = materializeTreePositions(grouped, measured, ranked());
    for (const [id, { x, y }] of crossingPositions) expect(materialized.boxes[id]).toMatchObject({ x, y });
    expect(materializeTreePositions(materialized, measured, ranked())).toBe(materialized);
  });

  it('validates and lays out long chains iteratively', () => {
    const ids = Array.from({ length: 12_000 }, (_, i) => `n${i}`);
    const arrows = Object.fromEntries(ids.slice(1).map((id, i) => [`e${i}`, { from: ids[i], to: id }]));
    const board = boardWith(ids, arrows);
    for (const box of Object.values(board.boxes)) box.x = 0;
    board.trees = { diagram: branch(ids) };
    validateBoard(board);
    expect(canConnect(board, ids.at(-1)!, ids[0])).toBe(false);
    const { positions } = layoutTrees(board, boxBounds(board));
    expect(positions.size).toBe(ids.length);
    expect(new Set(Array.from(positions.values(), center))).toEqual(new Set([100]));
    const first = positions.get(ids[0])!;
    const step = positions.get(ids[1])!.y - first.y;
    expect(positions.get(ids.at(-1)!)!.y).toBeCloseTo(first.y + step * (ids.length - 1), 4);
  });

  it('keeps width linear when one side branches repeatedly', () => {
    const count = 500;
    const nodes = [genericNode('root', 40)];
    const edges: Arrow[] = [];
    for (let i = 0; i < count; i++) {
      const from = i === 0 ? 'root' : `stem${i - 1}`;
      nodes.push(genericNode(`stem${i}`, 40), genericNode(`leaf${i}`, 40));
      edges.push({ from, to: `stem${i}` }, { from, to: `leaf${i}` });
    }
    const { placements } = layoutTree(nodes, edges, { x: 0, y: 0 });
    const right = Math.max(...placements.map(({ rect }) => rightEdge(rect)));
    const left = Math.min(...placements.map(({ rect }) => rect.x));
    expect(right - left).toBeLessThan(150 * (count + 1));
  });

  it('rejects a cycle in a direct generic layout call', () => {
    const nodes = [genericNode('a', 40), genericNode('b', 40)];
    expect(() => layoutTree(nodes, [{ from: 'a', to: 'b' }, { from: 'b', to: 'a' }], { x: 0, y: 0 }))
      .toThrow(/cannot form a cycle/);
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
