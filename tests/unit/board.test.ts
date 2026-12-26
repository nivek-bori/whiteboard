import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { emptyBoard, parseBoard, serializeBoard, validateBoard, type Board } from '../../src/shared/board';

const sampleBox = { x: 10, y: 20, text: 'A label' };

function fixture(name: string): string {
  return readFileSync(resolve('examples', `${name}.whiteboard`), 'utf8');
}

describe('board files', () => {
  it('loads the actual example and accepts an empty board', () => {
    expect(parseBoard(fixture('two-boxes')).arrows.supports).toEqual({ from: 'evidence', to: 'claim' });
    expect(parseBoard(serializeBoard(emptyBoard()))).toEqual(emptyBoard());
  });

  it('writes canonical root and ASCII entity order while preserving box fields', () => {
    const board = parseBoard(JSON.stringify({
      arrows: { zEdge: { to: 'Apple', from: 'apple' }, AEdge: { from: 'Apple', to: 'apple' } },
      boxes: {
        apple: { text: '  café\n🧪\n', z: 0, width: 36, y: -20, x: 100 },
        Apple: sampleBox,
      },
      schemaVersion: 1,
    }));
    const canonical = serializeBoard(board);
    const model = JSON.parse(canonical);
    expect(Object.keys(model)).toEqual(['schemaVersion', 'boxes', 'arrows']);
    expect(Object.keys(model.boxes)).toEqual(['Apple', 'apple']);
    expect(Object.keys(model.arrows)).toEqual(['AEdge', 'zEdge']);
    expect(canonical).toBe(JSON.stringify(model, null, 2) + '\n');
    expect(parseBoard(canonical)).toEqual(board);
    expect(model.boxes.apple).toEqual({ x: 100, y: -20, text: '  café\n🧪\n', width: 36, z: 0 });
    expect(serializeBoard(parseBoard(JSON.stringify(model)))).toBe(canonical);
  });

  it('treats names inherited by ordinary objects as opaque IDs', () => {
    const board = parseBoard(JSON.stringify({
      schemaVersion: 1,
      boxes: { constructor: sampleBox, toString: sampleBox },
      arrows: { hasOwnProperty: { from: 'constructor', to: 'toString' } },
    }));
    expect(Object.getPrototypeOf(board.boxes)).toBeNull();
    expect(Object.getPrototypeOf(board.arrows)).toBeNull();
    expect(board.boxes['constructor']).toEqual(sampleBox);
    expect(board.boxes['valueOf']).toBeUndefined();
    expect(parseBoard(serializeBoard(board))).toEqual(board);
    expect(() => parseBoard(JSON.stringify({
      ...board,
      arrows: { missing: { from: 'constructor', to: 'valueOf' } },
    }))).toThrow(/arrows\.missing\.to: box "valueOf" does not exist/);
  });

  it.each([
    ['invalid/dangling-endpoint', /arrows\.supports\.to: box "cliam" does not exist/],
    ['invalid/duplicate-key', /boxes\.claim\.text \(line 4, column \d+\): duplicate key/],
    ['invalid/unsupported-version', /schemaVersion: unsupported version/],
    ['invalid/partial-write', /line \d+, column \d+: invalid JSON/],
    ['invalid/out-of-range', /boxes\.claim\.x: must be <= 1000000/],
  ])('rejects the %s fixture with its location and correction', (name, diagnostic) => {
    expect(() => parseBoard(fixture(name))).toThrow(diagnostic);
  });

  it.each([
    ['{"schemaVersion":1,"boxes":{},"b\\u006fxes":{},"arrows":{}}', /boxes .*duplicate key/],
    ['{"schemaVersion":1,"boxes":{},"arrows":{},"extra":[{"x":1,"x":2}]}', /extra\[0\]\.x .*duplicate key/],
    ['{"schemaVersion":1,"boxes":{},"arrows":{},}', /invalid JSON/],
    ['{"schemaVersion":1,"boxes":{},/* invalid */"arrows":{}}', /remove the comment/],
    ['{"schemaVersion":1,"boxes":{"test":{"x":1e309,"y":1,"text":"hi"}},"arrows":{}}', /boxes\.test\.x: expected a finite number/],
    ['{"schemaVersion":1,"boxes":{"__proto__":{"x":1,"y":1,"text":"hi"}},"arrows":{}}', /boxes\["__proto__"\]: use an ID/],
  ])('rejects raw invalid JSON or data (%#)', (text, diagnostic) => {
    expect(() => parseBoard(text)).toThrow(diagnostic);
  });

  it.each([
    [{ x: '1' }, /boxes\.a\.x: expected a finite number/],
    [{ x: Infinity }, /boxes\.a\.x: expected a finite number/],
    [{ y: -1_000_001 }, /boxes\.a\.y: must be >= -1000000/],
    [{ width: 15.99 }, /boxes\.a\.width: must be >= 16/],
    [{ width: 16_385 }, /boxes\.a\.width: must be <= 16384/],
    [{ z: Number.MAX_SAFE_INTEGER + 1 }, /boxes\.a\.z: must be <=/],
    [{ z: 0.5 }, /boxes\.a\.z: must be integer/],
    [{ text: ' \n\t\u00a0' }, /boxes\.a\.text: add at least one non-whitespace character/],
    [{ height: 20 }, /boxes\.a\.height: unknown field/],
  ])('rejects invalid runtime box data (%#)', (fields, diagnostic) => {
    const board = { ...emptyBoard(), boxes: { a: { ...sampleBox, ...fields } } };
    expect(() => serializeBoard(board as Board)).toThrow(diagnostic);
  });

  it('measures text limits in Unicode code points', () => {
    const board = emptyBoard();
    board.boxes.a = { ...sampleBox, text: '🧪'.repeat(32_768) };
    expect(parseBoard(serializeBoard(board)).boxes.a).toEqual(board.boxes.a);
    board.boxes.a.text += 'é';
    expect(() => serializeBoard(board)).toThrow(/shorten the text to at most 32768 Unicode code points/);
  });

  it('requires exactly the document fields', () => {
    expect(() => parseBoard('{"schemaVersion":1,"boxes":{}}')).toThrow(/arrows: required field/);
    expect(() => parseBoard('{"schemaVersion":1,"boxes":{},"arrows":{},"camera":{}}')).toThrow(/camera: unknown field/);
    expect(() => parseBoard('{"schemaVersion":"1","boxes":{},"arrows":{}}')).toThrow(/schemaVersion: expected schemaVersion 1/);
  });

  it('rejects overlapping IDs, self-loops and duplicate ordered edges', () => {
    const board = { ...emptyBoard(), boxes: { a: sampleBox, b: sampleBox } };
    expect(() => serializeBoard({
      ...board, arrows: { a: { from: 'a', to: 'b' } },
    })).toThrow(/arrows\.a: ID is also used by a box/);
    expect(() => serializeBoard({
      ...board, arrows: { e: { from: 'a', to: 'a' } },
    })).toThrow(/arrows\.e\.to: self-loop/);
    expect(() => serializeBoard({
      ...board, arrows: { e: { from: 'a', to: 'b' }, f: { from: 'a', to: 'b' } },
    })).toThrow(/arrows\.f: duplicate ordered edge/);
  });
});

const innerBoard = (): Board => ({
  schemaVersion: 1,
  boxes: {
    zed: { x: 5, y: 6, text: 'Inner Z', z: 2, width: 90, color: 'red', font: 'mono', aiProtected: true,
      formats: [{ start: 0, end: 5, bold: true }] },
    ant: { x: 1, y: 2, text: 'Inner A' },
  },
  arrows: { link: { from: 'ant', to: 'zed', color: 'blue' } },
  trees: { grove: { members: ['ant', 'zed'], x: 10, y: 20, offsets: { zed: { x: 3, y: 4 } } } },
});

const owner = (subboard?: Board): Board => ({
  schemaVersion: 1,
  boxes: { owner: { x: 0, y: 0, text: 'Owner', ...(subboard && { subboard }) }, plain: { x: 9, y: 9, text: 'Plain' } },
  arrows: {},
});

function nested(levels: number): Board {
  let board: Board = { schemaVersion: 1, boxes: { leaf: { x: 0, y: 0, text: 'leaf' } }, arrows: {} };
  for (let level = 0; level < levels; level++) {
    board = { schemaVersion: 1, boxes: { owner: { x: 0, y: 0, text: `level ${level}`, subboard: board } }, arrows: {} };
  }
  return board;
}

describe('subboards', () => {
  it('stores subboards as sibling records connected by a stable reference', () => {
    const text = serializeBoard(owner(innerBoard()));
    const model = JSON.parse(text);
    const ref = model.boxes.owner.subboardRef;
    expect(Object.keys(model.boxes.owner)).toEqual(['x', 'y', 'text', 'subboardRef']);
    expect(Object.keys(model.subboards)).toEqual([ref]);
    expect(Object.keys(model.subboards[ref])).toEqual(['schemaVersion', 'boxes', 'arrows', 'trees']);
    expect(Object.keys(model.subboards[ref].boxes)).toEqual(['ant', 'zed']);
    expect(Object.keys(model.subboards[ref].boxes.zed))
      .toEqual(['x', 'y', 'text', 'width', 'z', 'color', 'font', 'aiProtected', 'formats']);
    expect(text).toBe(JSON.stringify(model, null, 2) + '\n');
    const parsed = parseBoard(text);
    expect(parsed.boxes.owner.subboard).toEqual(innerBoard());
    expect(serializeBoard(parsed)).toBe(text);
  });

  it('builds subboards with null-prototype maps at every depth', () => {
    const parsed = parseBoard(serializeBoard(nested(3)));
    let board: Board | undefined = parsed;
    let depth = 0;
    while (board) {
      expect(Object.getPrototypeOf(board.boxes)).toBeNull();
      expect(Object.getPrototypeOf(board.arrows)).toBeNull();
      board = board.boxes.owner?.subboard;
      depth++;
    }
    expect(depth).toBe(4);
  });

  it('builds the nested tree map with a null prototype', () => {
    const { subboard } = parseBoard(serializeBoard(owner(innerBoard()))).boxes.owner;
    expect(Object.getPrototypeOf(subboard!.trees)).toBeNull();
  });

  it('never stores a subboard without boxes', () => {
    const empty = emptyBoard();
    const written = JSON.parse(serializeBoard(owner(empty)));
    expect(written.boxes.owner).toEqual({ x: 0, y: 0, text: 'Owner' });
    const raw = JSON.stringify(owner(empty));
    const parsed = parseBoard(raw);
    expect(Object.keys(parsed.boxes.owner)).toEqual(['x', 'y', 'text']);
    expect(Object.keys(parseBoard(JSON.stringify(owner({ ...empty, trees: undefined }))).boxes.owner)).toEqual(['x', 'y', 'text']);
  });

  it('normalizes an empty subboard away at any depth', () => {
    const inner: Board = { ...nested(0), boxes: { deep: { x: 0, y: 0, text: 'Deep', subboard: emptyBoard() } } };
    const written = JSON.parse(serializeBoard(owner(inner)));
    const ref = written.boxes.owner.subboardRef;
    expect(written.subboards[ref].boxes.deep).toEqual({ x: 0, y: 0, text: 'Deep' });
    const parsed = parseBoard(JSON.stringify(owner(inner)));
    expect(parsed.boxes.owner.subboard!.boxes.deep.subboard).toBeUndefined();
    expect('subboard' in parsed.boxes.owner.subboard!.boxes.deep).toBe(false);
  });

  it('uses a separate ID space and keeps IDs that look like inherited names', () => {
    const inner: Board = {
      schemaVersion: 1,
      boxes: { owner: { x: 1, y: 1, text: 'Same ID' }, constructor: { x: 2, y: 2, text: 'Own key' } },
      arrows: { toString: { from: 'owner', to: 'constructor' } },
    };
    const parsed = parseBoard(serializeBoard(owner(inner)));
    expect(parsed.boxes.owner.subboard!.boxes['constructor'].text).toBe('Own key');
    expect(parsed.boxes.owner.subboard!.arrows['toString']).toEqual({ from: 'owner', to: 'constructor' });
    expect(parsed.boxes.owner.subboard!.boxes['valueOf']).toBeUndefined();
  });

  it('allows eight levels of nesting and rejects the ninth with its path', () => {
    const eight = nested(8);
    expect(parseBoard(serializeBoard(eight))).toEqual(eight);
    const nine = nested(9);
    const path = Array.from({ length: 9 }, () => 'boxes.owner.subboard').join('.');
    expect(() => serializeBoard(nine)).toThrow(new RegExp(`${path.replace(/\./g, '\\.')}: .*at most 8 levels`));
    expect(() => parseBoard(JSON.stringify(nine))).toThrow(/at most 8 levels/);
    expect(() => validateBoard(nine)).toThrow(/at most 8 levels/);
  });

  it('rejects absurd nesting with an error instead of exhausting the stack', () => {
    let text = '{"schemaVersion":1,"boxes":{},"arrows":{}}';
    for (let level = 0; level < 3000; level++) {
      text = `{"schemaVersion":1,"boxes":{"a":{"x":0,"y":0,"text":"A","subboard":${text}}},"arrows":{}}`;
    }
    expect(() => parseBoard(text)).toThrow(Error);
    let value: unknown = { schemaVersion: 1, boxes: {}, arrows: {} };
    for (let level = 0; level < 20_000; level++) {
      value = { schemaVersion: 1, boxes: { a: { x: 0, y: 0, text: 'A', subboard: value } }, arrows: {} };
    }
    expect(() => validateBoard(value)).toThrow(/at most 8 levels/);
  });

  it.each([
    ['arrows.e.to: box "ghost" does not exist', { arrows: { e: { from: 'ant', to: 'ghost' } } }],
    ['arrows.e.to: self-loop', { arrows: { e: { from: 'ant', to: 'ant' } } }],
    ['arrows.f: duplicate ordered edge', { arrows: { e: { from: 'ant', to: 'zed' }, f: { from: 'ant', to: 'zed' } } }],
    ['arrows.ant: ID is also used by a box', { arrows: { ant: { from: 'ant', to: 'zed' } } }],
    ['trees.grove.members[0]: box "ghost" does not exist', { trees: { grove: { members: ['ghost'], x: 0, y: 0 } } }],
    ['trees.ant: ID is also used by a box or arrow', { trees: { ant: { members: ['zed'], x: 0, y: 0 } } }],
    ['trees.grove.offsets.ant: offset must belong to a tree member',
      { trees: { grove: { members: ['zed'], x: 0, y: 0, offsets: { ant: { x: 1, y: 1 } } } } }],
    ['trees.second.members[0]: box "zed" already belongs to tree "grove"',
      { trees: { grove: { members: ['zed'], x: 0, y: 0 }, second: { members: ['zed'], x: 0, y: 0 } } }],
    ['boxes.ant.formats: use ordered, disjoint UTF-16 ranges', { boxes: { ant: { x: 0, y: 0, text: 'Hi', formats: [{ start: 0, end: 9, bold: true }] },
      zed: { x: 0, y: 0, text: 'Z' } } }],
    ['boxes.ant.x: must be <= 1000000', { boxes: { ant: { x: 2_000_000, y: 0, text: 'A' }, zed: { x: 0, y: 0, text: 'Z' } } }],
    ['boxes.ant.height: unknown field', { boxes: { ant: { x: 0, y: 0, text: 'A', height: 1 }, zed: { x: 0, y: 0, text: 'Z' } } }],
    ['camera: unknown field', { camera: {} }],
  ])('applies every board check inside a subboard: %s', (diagnostic, fields) => {
    const inner = { ...innerBoard(), trees: undefined, arrows: {}, ...fields } as Board;
    const board = owner(inner);
    const escaped = `boxes\\.owner\\.subboard\\.${diagnostic.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`;
    expect(() => serializeBoard(board)).toThrow(new RegExp(escaped));
    expect(() => parseBoard(JSON.stringify(board))).toThrow(new RegExp(escaped));
  });

  it('round-trips a grouped directed cycle in a nested board', () => {
    const inner = innerBoard();
    inner.arrows = { forward: { from: 'ant', to: 'zed' }, back: { from: 'zed', to: 'ant' } };
    inner.trees = { grove: { members: ['ant', 'zed'], x: 0, y: 0 } };
    const board = owner(inner);
    expect(parseBoard(serializeBoard(board))).toEqual(board);
  });

  it('round-trips explicit Tree and Graph modes, including cyclic Graphs in nested boards', () => {
    const tree = innerBoard();
    tree.trees!.grove.layout = 'tree';
    const graph = innerBoard();
    graph.trees!.grove.layout = 'graph';
    graph.arrows.back = { from: 'zed', to: 'ant' };
    tree.boxes.zed.subboard = graph;
    const text = serializeBoard(tree);
    expect(parseBoard(text)).toEqual(tree);
    expect(serializeBoard(parseBoard(text))).toBe(text);
  });

  it('round-trips a directed cycle with an inert legacy Tree flag', () => {
    const source: Board = { schemaVersion: 1,
      boxes: { a: { text: 'A', x: 5, y: 10 }, b: { text: 'B', x: 100, y: 200 } },
      arrows: { ab: { from: 'a', to: 'b' }, ba: { from: 'b', to: 'a' } },
      trees: { old: { members: ['a', 'b'], x: 0, y: 0, layout: 'tree' } },
    };
    expect(parseBoard(serializeBoard(source))).toEqual(source);
  });

  it('rejects unknown layout values inside a nested group', () => {
    const inner = innerBoard();
    Object.assign(inner.trees!.grove, { layout: 'ranked' });
    expect(() => parseBoard(JSON.stringify(owner(inner))))
      .toThrow(/boxes\.owner\.subboard\.trees\.grove\.layout: use one of tree, graph/);
  });

  it('rejects an opaque ID that is unsafe inside a subboard', () => {
    const text = '{"schemaVersion":1,"boxes":{"o":{"x":0,"y":0,"text":"O","subboard":{"schemaVersion":1,"boxes":{"__proto__":{"x":1,"y":1,"text":"hi"}},"arrows":{}}}},"arrows":{}}';
    expect(() => parseBoard(text)).toThrow(/boxes\.o\.subboard\.boxes\["__proto__"\]: use an ID/);
  });

  it('rejects duplicate keys and invalid JSON inside a subboard with their locations', () => {
    const duplicate = '{"schemaVersion":1,"boxes":{"o":{"x":0,"y":0,"text":"O","subboard":{"schemaVersion":1,"boxes":{},"arrows":{},"arrows":{}}}},"arrows":{}}';
    expect(() => parseBoard(duplicate)).toThrow(/boxes\.o\.subboard\.arrows \(line 1, column \d+\): duplicate key/);
    expect(() => parseBoard('{"schemaVersion":1,"boxes":{"o":{"x":0,"y":0,"text":"O","subboard":{"schemaVersion":1,"boxes":{},}}},"arrows":{}}'))
      .toThrow(/invalid JSON/);
  });

  it('rejects a subboard that is not a complete board', () => {
    const wrap = (subboard: unknown) => JSON.stringify({ ...owner(), boxes: { o: { x: 0, y: 0, text: 'O', subboard } } });
    expect(() => parseBoard(wrap({ boxes: {}, arrows: {} }))).toThrow(/boxes\.o\.subboard\.schemaVersion: required field/);
    expect(() => parseBoard(wrap({ schemaVersion: 2, boxes: {}, arrows: {} }))).toThrow(/boxes\.o\.subboard\.schemaVersion: unsupported version/);
    expect(() => parseBoard(wrap(null))).toThrow(/boxes\.o\.subboard/);
    expect(() => parseBoard(wrap([]))).toThrow(/boxes\.o\.subboard/);
  });
});
