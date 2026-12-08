import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { emptyBoard, parseBoard, serializeBoard, type Board } from '../../src/shared/board';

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
