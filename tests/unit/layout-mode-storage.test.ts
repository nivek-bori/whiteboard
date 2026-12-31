import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { BoardHistory } from '../../src/main/board-history';
import { parseBoard, serializeBoard, type ActiveBoard } from '../../src/shared/board';
import { copyFragment, duplicateSelection, pasteFragment } from '../../src/shared/board-clipboard';
import { normalizeActiveTopology, preflightTopology } from '../../src/shared/board-topology';
import { mergeDraft } from '../../src/shared/draft-merge';
import { scopeReducer } from '../../src/renderer/editor/document-mutations';

const board: ActiveBoard = {
  schemaVersion: 2,
  boxes: Object.fromEntries(['a', 'b', 'c', 'd'].map((id, i) => [id, { x: i * 100, y: 0, text: id }])),
  arrows: { ab: { from: 'a', to: 'b' }, bc: { from: 'b', to: 'c' }, cd: { from: 'c', to: 'd' } },
  trees: { t: { members: ['a', 'b', 'c', 'd'], layout: 'none', x: 0, y: 0 } },
};

test('manual components preserve mode through split, reconnection, clipboard and legacy rejection', () => {
  const split = normalizeActiveTopology({ ...board, arrows: { ab: board.arrows.ab, cd: board.arrows.cd } });
  if (!split.ok) throw new Error(split.message);
  expect(Object.values(split.board.trees!).map(group => group.layout)).toEqual(['none', 'none']);
  const joined = preflightTopology(split.board, { kind: 'connect', id: 'bc', arrow: board.arrows.bc });
  if (!joined.ok) throw new Error(joined.message);
  expect(Object.values(joined.board.trees!)).toHaveLength(1);
  expect(Object.values(joined.board.trees!)[0].layout).toBe('none');
  const bounds = new Map(Object.entries(board.boxes).map(([id, box]) => [id, { ...box, w: 40, h: 40 }]));
  const fragment = copyFragment(board, Object.keys(board.boxes), bounds)!;
  for (const result of [pasteFragment(board, fragment, { x: 0, y: 300 }), duplicateSelection(board, Object.keys(board.boxes), bounds)]) {
    const restored = parseBoard(serializeBoard(result.board));
    expect(Object.values(restored.trees!).map(group => group.layout)).toEqual(['none', 'none']);
    expect(Object.keys(restored.arrows)).toHaveLength(6);
  }
  expect(() => parseBoard(JSON.stringify({ ...board, schemaVersion: 1 }))).toThrow();
});

test('draft and document merges preserve None with independent live edits', () => {
  const graph: ActiveBoard = { ...board, trees: { t: { ...board.trees!.t, layout: 'graph', order: undefined } } };
  const live = { ...graph, boxes: { ...graph.boxes, a: { ...graph.boxes.a, text: 'Live text', x: 25 } } };
  const merged = mergeDraft(graph, board, live);
  expect(merged).toMatchObject({ ok: true, board: { trees: { t: { layout: 'none' } }, boxes: { a: { text: 'Live text', x: 25 } } } });
  expect(scopeReducer(graph, board)(live)).toMatchObject({ trees: { t: { layout: 'none' } }, boxes: { a: { text: 'Live text', x: 25 } } });
});

test('history reopens manual mode with exact poses and supports Undo and Redo', () => {
  const dir = mkdtempSync(join(tmpdir(), 'whiteboard-manual-history-'));
  const file = join(dir, 'board.whiteboard');
  const graph: ActiveBoard = { ...board, trees: { t: { ...board.trees!.t, layout: 'graph', order: undefined } } };
  let history = new BoardHistory(dir, file, graph);
  try {
    history.record(board);
    history.close();
    history = new BoardHistory(dir, file, board);
    expect(history.currentBoard).toEqual(board);
    const undo = history.plan('undo')!;
    expect(undo.board).toEqual(graph);
    history.move(undo);
    const redo = history.plan('redo')!;
    expect(redo.board).toEqual(board);
    history.move(redo);
    expect(history.currentBoard).toEqual(board);
  } finally {
    history.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
