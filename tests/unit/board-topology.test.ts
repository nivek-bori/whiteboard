import { describe, expect, it } from 'vitest';
import { emptyBoard, parseBoard, parseBoardFile, serializeBoard, validateActiveBoard, type ActiveBoard, type Box,
  type LegacyBoard } from '../../src/shared/board';
import { migrateLegacyBoard, normalizeActiveTopology, preflightTopology, type TopologyResult } from '../../src/shared/board-topology';

const box = (id: string, x = 0): Box => ({ x, y: -17.125, text: id });
const boxes = (...ids: string[]) => Object.fromEntries(ids.map((id, i) => [id, box(id, 100 - i * 20)]));
const graph = (members: string[]) => ({ layout: 'graph' as const, members, x: 7, y: 11 });

function accepted(result: TopologyResult): ActiveBoard {
  if (!result.ok) throw new Error(result.message);
  return result.board;
}

function connect(board: ActiveBoard, id: string, from: string, to: string) {
  return preflightTopology(board, { kind: 'connect', id, arrow: { from, to } });
}

function diamond(): ActiveBoard {
  return {
    schemaVersion: 2,
    boxes: boxes('a', 'b', 'c', 'd', 'e'),
    arrows: {
      ac: { from: 'a', to: 'c' }, ad: { from: 'a', to: 'd' }, ae: { from: 'a', to: 'e' },
      bc: { from: 'b', to: 'c' }, bd: { from: 'b', to: 'd' },
    },
    trees: { grove: {
      layout: 'tree', members: ['a', 'b', 'c', 'd', 'e'], x: 4, y: 5, offsets: { c: { x: -5, y: 7 } },
      order: { roots: ['b', 'a'], children: { a: ['c', 'e', 'd'], b: ['d', 'c'] } },
    } },
  };
}

describe('v2 codec', () => {
  it('preserves both modes, nested versions, formats, detached owners and image references', () => {
    const board = diamond();
    board.boxes.a.subboard = emptyBoard(2);
    board.boxes.b = { ...board.boxes.b, text: 'BC', formats: [
      { start: 0, end: 1, bold: true }, { start: 1, end: 2, bold: true },
    ] };
    board.boxes.e.formats = [];
    const image = { id: 'a'.repeat(64), w: 10, h: 10 };
    board.detached = { former: { ...box('Former'), subboard: {
      schemaVersion: 2, boxes: { ...boxes('a', 'b'), c: { ...box('c'), image } },
      arrows: { ab: { from: 'a', to: 'b' }, bc: { from: 'b', to: 'c' }, ca: { from: 'c', to: 'a' } },
      trees: { net: graph(['a', 'b', 'c']) },
    } } };
    const serialized = serializeBoard(board);
    const images = { [image.id]: 'image data' };
    const read = parseBoardFile(JSON.stringify({ images, ...JSON.parse(serialized) }));
    expect(read.images).toEqual(images);
    expect(read.board).toEqual(board);
    expect(serializeBoard(read.board)).toBe(serialized);
    expect(Object.getPrototypeOf(read.board.boxes)).toBeNull();
    if (read.board.schemaVersion !== 2) throw new Error('Expected v2');
    expect(Object.getPrototypeOf(read.board.trees!.grove.order!.children)).toBeNull();
  });

  it('canonicalizes v2 membership without reordering Tree preferences or legacy members', () => {
    const board = diamond();
    const canonical = serializeBoard(board);
    const component = board.trees!.grove;
    component.members = ['e', 'c', 'b', 'a', 'd'];
    expect(serializeBoard(board)).toBe(canonical);
    expect(component.members).toEqual(['e', 'c', 'b', 'a', 'd']);
    const stored = JSON.parse(canonical).trees.grove;
    expect(stored.members).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(stored.order).toEqual({ roots: ['b', 'a'], children: { a: ['c', 'e', 'd'], b: ['d', 'c'] } });
    const legacy: LegacyBoard = {
      ...emptyBoard(), boxes: boxes('a', 'b'), trees: { grove: { members: ['b', 'a'], x: 0, y: 0 } },
    };
    expect(parseBoard(serializeBoard(legacy)).trees!.grove.members).toEqual(['b', 'a']);
  });

  it('rejects mixed versions in inline and flattened ownership', () => {
    const board = diamond();
    board.boxes.a.subboard = emptyBoard(1);
    expect(() => parseBoard(JSON.stringify(board))).toThrow(/boxes\.a\.subboard\.schemaVersion.*use schemaVersion 2/);
    delete board.boxes.a.subboard;
    board.detached = { former: { ...box('Former'), subboard: emptyBoard(2) } };
    const stored = JSON.parse(serializeBoard(board));
    stored.subboards[stored.detached.former.subboardRef].schemaVersion = 1;
    expect(() => parseBoard(JSON.stringify(stored))).toThrow(/detached\.former\.subboard\.schemaVersion.*use schemaVersion 2/);
    expect(() => validateActiveBoard(emptyBoard())).toThrow(/expected schemaVersion 2/);
  });

  it('rejects ambiguous owner encoding in the flattened format', () => {
    const board = diamond();
    board.boxes.a.subboard = emptyBoard(2);
    const stored = JSON.parse(serializeBoard(board));
    const child = stored.subboards[stored.boxes.a.subboardRef];
    child.subboards = {};
    expect(() => parseBoard(JSON.stringify(stored))).toThrow(/place the reference table on the root board/);
    delete child.subboards;
    stored.boxes.a.subboard = emptyBoard(2);
    expect(() => parseBoard(JSON.stringify(stored))).toThrow(/provide either an inline subboard or a reference/);
  });

  it.each([
    [{}, /add a component/],
    [{ grove: graph(['a', 'b']) }, /list exactly the members/],
    [{ grove: graph(['a']) }, /members/],
    [{ grove: { ...graph(['a', 'b', 'c', 'd', 'e']), order: { roots: ['a', 'b'], children: {} } } }, /remove order/],
    [{ grove: { ...graph(['a', 'b', 'c', 'd', 'e']), layout: 'tree' } }, /order: required field/],
    [{ grove: { ...diamond().trees!.grove, order: { roots: ['a', 'c'], children: { a: ['c', 'd', 'e'], b: ['c', 'd'] } } } },
      /order.roots: list exactly/],
    [{ grove: { ...diamond().trees!.grove, order: { roots: ['a', 'b'], children: { a: ['c', 'd', 'e'], b: ['c'] } } } },
      /order.children.b: list exactly/],
    [{ grove: { ...diamond().trees!.grove, order: { roots: ['a', 'b'],
      children: { a: ['c', 'd', 'e'], b: ['c', 'd'], c: ['d'] } } } }, /remove the list/],
  ])('rejects malformed component or order metadata (%#)', (trees, reason) => {
    expect(() => parseBoard(JSON.stringify({ ...diamond(), trees }))).toThrow(reason);
  });

  it('rejects reverse pairs and Tree cycles without changing the supplied arrows', () => {
    const board = diamond();
    board.arrows.ca = { from: 'c', to: 'a' };
    expect(() => validateActiveBoard(board)).toThrow(/reverse pair/);
    delete board.arrows.ca;
    board.arrows.eb = { from: 'e', to: 'b' };
    board.arrows.ce = { from: 'c', to: 'e' };
    expect(() => validateActiveBoard(board)).toThrow(/directed cycle/);
    expect(Object.keys(board.arrows)).toHaveLength(7);
  });
});

describe('explicit legacy activation', () => {
  it('repairs sorted reverse pairs and DFS back edges with stable metadata and coordinates', () => {
    const legacy: LegacyBoard = {
      schemaVersion: 1, boxes: boxes('a', 'b', 'c', 'd', 'e', 'Component1'),
      arrows: {
        yba: { from: 'b', to: 'a' }, ab: { from: 'a', to: 'b' }, bc: { from: 'b', to: 'c' },
        ca: { from: 'c', to: 'a' }, de: { from: 'd', to: 'e' },
      },
      trees: {
        zed: { ...graph(['a', 'd']), offsets: { d: { x: 1, y: 2 } } },
        ant: { members: ['b'], x: 91, y: -39, offsets: { b: { x: 7, y: -4 } } },
      },
    };
    const original = structuredClone(legacy);
    const migrated = migrateLegacyBoard(legacy);
    const reversed = <T>(entries: Record<string, T>) => Object.fromEntries(Object.entries(entries).reverse());
    const permuted = migrateLegacyBoard({
      ...legacy, boxes: reversed(legacy.boxes), arrows: reversed(legacy.arrows), trees: reversed(legacy.trees!),
    });
    expect(migrated).toEqual(permuted);
    expect(JSON.stringify(migrated)).toBe(JSON.stringify(permuted));
    expect(serializeBoard(migrated.board)).toBe(serializeBoard(permuted.board));
    expect(legacy).toEqual(original);
    expect(migrated.board.boxes).toEqual(original.boxes);
    expect(migrated.removedEdges).toEqual([
      { scopePath: [], arrowId: 'yba', reason: 'reverse-pair' },
      { scopePath: [], arrowId: 'ca', reason: 'cycle' },
    ]);
    expect(migrated.board.trees).toEqual({
      ant: {
        members: ['a', 'b', 'c'], x: 91, y: -39, offsets: { b: { x: 7, y: -4 } },
        layout: 'tree', order: { roots: ['a'], children: { a: ['b'], b: ['c'] } },
      },
      zed: {
        members: ['d', 'e'], x: 7, y: 11, offsets: { d: { x: 1, y: 2 } },
        layout: 'tree', order: { roots: ['d'], children: { d: ['e'] } },
      },
    });
  });

  it('converts nested and detached scopes, records their IDs and reserves existing keys', () => {
    const nested: LegacyBoard = {
      schemaVersion: 1, boxes: boxes('a', 'b', 'Component1'),
      arrows: { ab: { from: 'a', to: 'b' }, ba: { from: 'b', to: 'a' } },
    };
    const legacy: LegacyBoard = {
      ...emptyBoard(), boxes: { owner: { ...box('Owner'), subboard: nested } },
      detached: { old: { ...box('Old'), subboard: nested } },
    };
    const result = migrateLegacyBoard(legacy);
    expect(result.removedEdges).toEqual([
      { scopePath: ['owner'], arrowId: 'ba', reason: 'reverse-pair' },
      { scopePath: ['old'], arrowId: 'ba', reason: 'reverse-pair' },
    ]);
    expect(result.board.boxes.owner.subboard?.trees).toHaveProperty('Component2');
    expect(result.board.detached?.old.subboard).toEqual(result.board.boxes.owner.subboard);
    expect(parseBoard(serializeBoard(result.board))).toEqual(result.board);
    expect(() => migrateLegacyBoard(result.board as unknown as LegacyBoard)).toThrow(/expected legacy schemaVersion 1/);
  });

  it('uses iterative DFS for a long cycle', () => {
    const ids = Array.from({ length: 10_000 }, (_, i) => `node${String(i).padStart(5, '0')}`);
    const legacy: LegacyBoard = {
      ...emptyBoard(),
      boxes: Object.fromEntries(ids.map(id => [id, box(id)])),
      arrows: Object.fromEntries(ids.map((id, i) => [`edge${i}`, { from: id, to: ids[(i + 1) % ids.length] }])),
    };
    const result = migrateLegacyBoard(legacy);
    expect(result.removedEdges).toEqual([{ scopePath: [], arrowId: 'edge9999', reason: 'cycle' }]);
    expect(Object.keys(result.board.arrows)).toHaveLength(ids.length - 1);
  });
});

describe('v2 topology preflight', () => {
  it('defaults ordinary connections to Graph and reports real Tree cycle witnesses', () => {
    const initial: ActiveBoard = { ...emptyBoard(2), boxes: boxes('a', 'b', 'c') };
    const ab = accepted(connect(initial, 'ab', 'a', 'b'));
    expect(ab.trees?.Component1).toMatchObject({ layout: 'graph', members: ['a', 'b'] });
    const abc = accepted(connect(ab, 'bc', 'b', 'c'));
    const tree = accepted(preflightTopology(abc, { kind: 'set-mode', id: 'Component1', layout: 'tree' }));
    const rejection = connect(tree, 'ca', 'c', 'a');
    expect(rejection).toMatchObject({
      ok: false, code: 'cycle', witness: { boxIds: ['a', 'b', 'c', 'a'], arrowIds: ['ab', 'bc', 'ca'] },
    });
    expect(Object.keys(tree.arrows)).toEqual(['ab', 'bc']);
    expect(connect(abc, 'ba', 'b', 'a')).toMatchObject({ ok: false, code: 'reverse-pair' });
    const cyclicGraph = accepted(connect(abc, 'ca', 'c', 'a'));
    expect(preflightTopology(cyclicGraph, { kind: 'set-mode', id: 'Component1', layout: 'tree' })).toMatchObject(rejection);
  });

  it('handles merge direction, ordinary inheritance and ambiguous bulk merges', () => {
    const initial = diamond();
    Object.assign(initial.boxes, boxes('f', 'g', 'h'));
    initial.arrows.fg = { from: 'f', to: 'g' };
    initial.trees!.net = graph(['f', 'g']);
    const toGraph = accepted(connect(initial, 'ga', 'g', 'a'));
    expect(Object.keys(toGraph.trees!)).toEqual(['net']);
    expect(toGraph.trees!.net).not.toHaveProperty('order');
    const toTree = accepted(connect(initial, 'af', 'a', 'f'));
    expect(Object.keys(toTree.trees!)).toEqual(['grove']);
    expect(toTree.trees!.grove.order!.children.b).toEqual(['d', 'c']);
    const inherit = accepted(connect(initial, 'ha', 'h', 'a'));
    expect(inherit.trees!.grove.layout).toBe('tree');
    expect(normalizeActiveTopology({ ...initial, arrows: { ...initial.arrows, af: { from: 'a', to: 'f' } } }))
      .toMatchObject({ ok: false, code: 'mode-conflict' });
  });

  it('redirects by replacing the edge in the same candidate and keeps the source component ID', () => {
    const initial: ActiveBoard = {
      schemaVersion: 2, boxes: boxes('a', 'b', 'c', 'd'),
      arrows: { ab: { from: 'a', to: 'b' }, bc: { from: 'b', to: 'c', color: 'red' }, cd: { from: 'c', to: 'd' } },
      trees: { grove: { ...graph(['a', 'b', 'c', 'd']), layout: 'tree',
        order: { roots: ['a'], children: { a: ['b'], b: ['c'], c: ['d'] } } } },
    };
    const redirected = accepted(preflightTopology(initial, { kind: 'redirect', id: 'bc', from: 'c', to: 'b' }));
    expect(redirected.arrows.bc).toEqual({ from: 'c', to: 'b', color: 'red' });
    expect(redirected.trees!.grove.order).toEqual({ roots: ['c', 'a'], children: { a: ['b'], c: ['d', 'b'] } });
    const rejected = preflightTopology(initial, { kind: 'redirect', id: 'bc', from: 'b', to: 'a' });
    expect(rejected).toMatchObject({ ok: false, code: 'reverse-pair' });
    expect(initial.arrows.bc).toEqual({ from: 'b', to: 'c', color: 'red' });
  });

  it('preserves an old ID on the smallest surviving group and detaches deleted owners', () => {
    const initial: ActiveBoard = {
      schemaVersion: 2, boxes: { ...boxes('a', 'b', 'c', 'd', 'e'), owner: { ...box('Owner'), subboard: emptyBoard(2) } },
      arrows: { ab: { from: 'a', to: 'b' }, ao: { from: 'a', to: 'owner' }, oc: { from: 'owner', to: 'c' },
        cd: { from: 'c', to: 'd' }, oe: { from: 'owner', to: 'e' } },
      trees: { old: graph(['a', 'b', 'c', 'd', 'e', 'owner']) },
    };
    const next = accepted(preflightTopology(initial, { kind: 'remove', ids: ['owner'] }));
    expect(next.trees).toEqual({ old: graph(['a', 'b']), Component1: graph(['c', 'd']) });
    expect(Object.keys(next.boxes)).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(next.detached?.owner).toBe(initial.boxes.owner);
    expect(Object.keys(next.arrows)).toEqual(['ab', 'cd']);
  });
});
