import { describe, expect, it } from 'vitest';
import type { ActiveBoard } from '../../src/shared/board';
import { componentSelection, connectionMode, nextComponentMode, switchComponentSelection } from '../../src/renderer/editor/component-layout';
import { parseBoard, serializeBoard } from '../../src/shared/board';

function note(id: string, x = 0, y = 0) {
  return { x, y, text: id };
}

const groups: ActiveBoard = {
  schemaVersion: 2,
  boxes: {
    a: note('A'), b: note('B', 100), c: note('C', 200), d: note('D', 300), loose: note('Loose', 400),
  },
  arrows: { ab: { from: 'a', to: 'b' }, cd: { from: 'c', to: 'd' } },
  trees: {
    abTree: { x: 0, y: 0, members: ['a', 'b'], layout: 'tree', order: { roots: ['a'], children: { a: ['b'] } } },
    cdGraph: { x: 200, y: 0, members: ['c', 'd'], layout: 'graph' },
  },
};

describe('editable component selection', () => {
  it('cycles through manual mode without losing poses or connections and round-trips the mode', () => {
    expect([undefined, 'graph', 'tree', 'none'].map(mode => nextComponentMode(mode as 'graph' | 'tree' | 'none' | undefined)))
      .toEqual(['graph', 'tree', 'none', 'graph']);
    const manual = switchComponentSelection(groups, ['a', 'b'], 'none');
    if (!manual.ok) throw new Error(manual.message);
    expect(manual.board.trees!.abTree).toEqual({ x: 0, y: 0, members: ['a', 'b'], layout: 'none' });
    expect(manual.board.boxes).toEqual(groups.boxes);
    expect(manual.board.arrows).toEqual(groups.arrows);
    expect(parseBoard(serializeBoard(manual.board)).trees!.abTree.layout).toBe('none');
    const graph = switchComponentSelection(manual.board, ['a', 'b'], nextComponentMode('none'));
    expect(graph.ok && graph.board.trees!.abTree.layout).toBe('graph');
    expect(switchComponentSelection(manual.board, ['a', 'b', 'c'], 'graph')).toEqual({ ok: true, board: manual.board });
  });
  it('disables the full selection when any touched group is partial and ignores arrow/loose IDs', () => {
    expect(componentSelection(groups, ['a', 'b', 'c', 'cd', 'loose'])).toEqual({ complete: false });
    expect(componentSelection(groups, ['ab', 'cd', 'loose'])).toBeUndefined();
    expect(componentSelection(groups, ['a', 'b', 'cd', 'loose'])).toEqual({
      complete: true, ids: ['abTree'], mode: 'tree',
    });
  });

  it('switches all selected components in one result and preserves the supplied board on a no-op', () => {
    const selection = ['a', 'b', 'c', 'd', 'ab', 'loose'];
    expect(componentSelection(groups, selection)).toEqual({ complete: true, ids: ['abTree', 'cdGraph'], mode: undefined });
    const graph = switchComponentSelection(groups, selection, 'graph');
    expect(graph.ok).toBe(true);
    if (!graph.ok) return;
    expect(graph.board.trees?.abTree.layout).toBe('graph');
    expect(graph.board.trees?.cdGraph.layout).toBe('graph');
    expect(graph.board.boxes).toEqual(groups.boxes);
    expect(graph.board.arrows).toEqual(groups.arrows);
    expect(switchComponentSelection(graph.board, selection, 'graph')).toEqual({ ok: true, board: graph.board });
    const noOp = switchComponentSelection(graph.board, selection, 'graph');
    expect(noOp.ok && noOp.board).toBe(graph.board);
    const tree = switchComponentSelection(graph.board, selection, 'tree');
    expect(tree.ok && tree.board.trees?.cdGraph).toMatchObject({ layout: 'tree', order: { roots: ['c'], children: { c: ['d'] } } });
  });

  it('rejects an entire batch with an actual cycle witness and excludes its downstream box', () => {
    const cyclic: ActiveBoard = {
      ...groups,
      boxes: { ...groups.boxes, e: note('E'), f: note('F') },
      arrows: { ...groups.arrows, de: { from: 'd', to: 'e' }, ec: { from: 'e', to: 'c' }, ef: { from: 'e', to: 'f' } },
      trees: {
        abGraph: { x: 0, y: 0, members: ['a', 'b'], layout: 'graph' },
        cdGraph: { x: 200, y: 0, members: ['c', 'd', 'e', 'f'], layout: 'graph' },
      },
    };
    const snapshot = structuredClone(cyclic);
    expect(switchComponentSelection(cyclic, ['a', 'b', 'c', 'd', 'e', 'f'], 'tree')).toMatchObject({
      ok: false, code: 'cycle', witness: { boxIds: ['c', 'd', 'e', 'c'], arrowIds: ['cd', 'de', 'ec'] },
    });
    expect(cyclic).toEqual(snapshot);
    expect(connectionMode(cyclic, 'a', 'c')).toBe('graph');
  });

  it('uses the resulting source or destination mode for bound connection previews', () => {
    expect(connectionMode(groups, 'a', 'c')).toBe('tree');
    expect(connectionMode(groups, 'c', 'a')).toBe('graph');
    expect(connectionMode(groups, 'loose', 'a')).toBe('tree');
    expect(connectionMode(groups, 'a', 'b')).toBeUndefined();
    const loose: ActiveBoard = { schemaVersion: 2, boxes: { a: note('A'), b: note('B', 100) }, arrows: {} };
    expect(connectionMode(loose, 'a', 'b')).toBe('graph');
  });
});
