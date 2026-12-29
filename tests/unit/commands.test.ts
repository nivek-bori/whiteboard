import { describe, expect, it } from 'vitest';
import { emptyBoard, serializeBoard, type Board, type LegacyBoard } from '../../src/shared/board';
import {
  addBox, canConnect, connect, moveNodes, orderedBoxes, redirectArrow, removeEntities, removeEntity,
  setTextWidths, styleSelection, toggleBoxesMark, updateBox,
} from '../../src/shared/commands';

const box = { x: 20, y: 40, text: 'Repeated label' };

function chain() {
  let board: Board = emptyBoard();
  for (const id of ['a', 'b', 'c']) board = addBox(board, id, box);
  board = connect(board, 'ab', 'a', 'b');
  return connect(board, 'bc', 'b', 'c');
}

describe('graph transactions', () => {
  it('adds opaque IDs and assigns the next layer without overflowing', () => {
    let board = addBox(emptyBoard(), 'constructor', box);
    board = addBox(board, 'toString', { ...box, z: Number.MAX_SAFE_INTEGER - 1 });
    board = addBox(board, 'Z', box);
    board = addBox(board, 'A', box);
    expect(board.boxes['constructor']).toEqual({ ...box, z: 1 });
    expect(board.boxes.Z.z).toBe(Number.MAX_SAFE_INTEGER);
    expect(board.boxes.A.z).toBe(Number.MAX_SAFE_INTEGER);
    expect(orderedBoxes(board).map(([id]) => id)).toEqual(['constructor', 'toString', 'A', 'Z']);
  });

  it('updates a box with one new snapshot and keeps its edge records', () => {
    const board = chain();
    const next = updateBox(board, 'b', { text: '  new\nlabel\n', x: 52, width: 150 });
    expect(next.boxes.b).toEqual({ ...board.boxes.b, text: '  new\nlabel\n', x: 52, width: 150 });
    expect(next.arrows).toBe(board.arrows);
    expect(next.boxes.a).toBe(board.boxes.a);
    expect(board.boxes.b.text).toBe(box.text);
    expect(updateBox(next, 'b', { width: undefined }).boxes.b).not.toHaveProperty('width');
  });

  it('changes or removes multiple explicit widths while preserving label data and positions', () => {
    const board = updateBox(chain(), 'b', { width: 170, formats: [{ start: 0, end: 8, bold: true }] });
    const next = setTextWidths(board, new Map<string, number | undefined>([['a', 132], ['b', undefined], ['missing', 80]]));
    expect(next.boxes.a).toEqual({ ...board.boxes.a, width: 132 });
    expect(next.boxes.b).not.toHaveProperty('width');
    expect({ ...next.boxes.b, width: 170 }).toEqual(board.boxes.b);
    expect(next.boxes.b.formats).toBe(board.boxes.b.formats);
    expect(next.boxes.c).toBe(board.boxes.c);
    expect(next.arrows).toBe(board.arrows);
    expect(setTextWidths(next, new Map<string, number | undefined>([['a', 132], ['b', undefined]]))).toBe(next);
  });

  it('leaves cancelled, duplicate and identity operations as the same snapshot', () => {
    const board = chain();
    expect(connect(board, 'unused', 'a', 'b')).toBe(board);
    expect(connect(board, 'unused', 'a', 'a')).toBe(board);
    expect(connect(board, 'unused', 'a', 'constructor')).toBe(board);
    expect(connect(board, 'c', 'c', 'a')).toBe(board);
    expect(addBox(board, 'bc', box)).toBe(board);
    expect(updateBox(board, 'a', { x: box.x })).toBe(board);
    expect(updateBox(board, 'constructor', { x: 0 })).toBe(board);
    expect(removeEntity(board, 'missing')).toBe(board);
    expect(connect(board, 'ba', 'b', 'a').arrows.ba).toEqual({ from: 'b', to: 'a' });
  });

  it('deletes incident edges atomically and retains the complete previous snapshot', () => {
    const board = chain();
    const previous = serializeBoard(board);
    const next = removeEntity(board, 'b');
    expect(Object.keys(next.boxes)).toEqual(['a', 'c']);
    expect(Object.keys(next.arrows)).toEqual([]);
    expect(serializeBoard(board)).toBe(previous);
    const edgeRemoved = removeEntity(board, 'ab');
    expect(edgeRemoved.boxes).toBe(board.boxes);
    expect(Object.keys(edgeRemoved.arrows)).toEqual(['bc']);
  });

  it('rejects invalid changes without modifying the original', () => {
    const board = chain();
    const previous = serializeBoard(board);
    expect(() => addBox(board, 'bad id', box)).toThrow(/use an ID/);
    expect(() => updateBox(board, 'b', { text: '\n ' })).toThrow(/boxes\.b\.text/);
    expect(() => updateBox(board, 'b', { x: 1e308 })).toThrow(/boxes\.b\.x/);
    expect(() => connect(board, 'invalid edge', 'a', 'c')).toThrow(/use an ID/);
    expect(serializeBoard(board)).toBe(previous);
  });
});

it('keeps legacy metadata inert during ordinary move, connect and delete', () => {
  const source = { ...chain() as LegacyBoard, trees: { legacy: {
    members: ['a', 'b'], x: 80, y: 60, layout: 'tree' as const, offsets: { a: { x: 10, y: 20 } },
  } } };
  const moved = moveNodes(source, ['a'], 10, -20);
  expect(moved.boxes.a).toMatchObject({ x: 30, y: 20 });
  expect(moved.boxes.b).toBe(source.boxes.b);
  expect(moved.trees).toBe(source.trees);
  const linked = connect(moved, 'ba', 'b', 'a');
  expect(linked.arrows.ba).toEqual({ from: 'b', to: 'a' });
  const removed = removeEntity(linked, 'a');
  expect(removed.boxes.b).toBe(source.boxes.b);
  expect(removed.arrows).toEqual({ bc: { from: 'b', to: 'c' } });
  expect(removed.trees?.legacy).toEqual({ ...source.trees.legacy, members: ['b'], offsets: {} });
});

describe('image boxes', () => {
  const photo = { x: 0, y: 0, text: 'Photo', width: 200, image: { id: 'd'.repeat(64), w: 400, h: 300 } };

  it('keeps and compares the image reference', () => {
    const board = addBox(emptyBoard(), 'p', photo);
    expect(updateBox(board, 'p', { image: { id: 'd'.repeat(64), w: 400, h: 300 } })).toBe(board);
    const moved = updateBox(board, 'p', { x: 5, text: 'Renamed' });
    expect(moved.boxes.p.image).toEqual(photo.image);
    expect(JSON.parse(serializeBoard(moved)).boxes.p.image).toEqual(photo.image);
    const replaced = updateBox(board, 'p', { image: { id: 'c'.repeat(64), w: 400, h: 300 } });
    expect(replaced).not.toBe(board);
    expect(replaced.boxes.p.image?.id).toBe('c'.repeat(64));
    expect('image' in updateBox(board, 'p', { image: undefined }).boxes.p).toBe(false);
  });

  it('leaves images out of color, font, width and text marks', () => {
    let board = addBox(addBox(emptyBoard(), 'p', photo), 't', { x: 0, y: 400, text: 'Text' });
    board = styleSelection(board, ['p', 't'], { color: 'red', font: 'mono' });
    expect(board.boxes.p).not.toHaveProperty('color');
    expect(board.boxes.p).not.toHaveProperty('font');
    expect(board.boxes.t).toMatchObject({ color: 'red', font: 'mono' });
    expect(setTextWidths(board, new Map([['p', undefined]])).boxes.p.width).toBe(200);
    const marked = toggleBoxesMark(board, ['p', 't'], 'bold');
    expect(marked.boxes.p).not.toHaveProperty('formats');
    expect(marked.boxes.t.formats).toEqual([{ start: 0, end: 4, bold: true }]);
    expect(toggleBoxesMark(board, ['p'], 'bold')).toBe(board);
  });
});

describe('schema-v2 native graph transactions', () => {
  it('shares Graph cycle, reverse pair, and deletion rules between preview and editing', () => {
    let active: Board = emptyBoard(2);
    for (const id of ['a', 'b', 'c']) active = addBox(active, id, box);
    active = connect(active, 'ab', 'a', 'b');
    active = connect(active, 'bc', 'b', 'c');
    expect(canConnect(active, 'c', 'a')).toBe(true);
    const cycle = connect(active, 'ca', 'c', 'a');
    expect(cycle.trees).toMatchObject({ Component1: { layout: 'graph' } });
    expect(canConnect(cycle, 'b', 'a')).toBe(false);
    expect(connect(cycle, 'ba', 'b', 'a')).toBe(cycle);
    expect(redirectArrow(cycle, 'ca', 'b', 'a')).toBe(cycle);
    const reduced = removeEntities(cycle, ['ab', 'c']);
    expect(reduced).toEqual({ schemaVersion: 2, boxes: { a: active.boxes.a, b: active.boxes.b }, arrows: {} });
  });
});
