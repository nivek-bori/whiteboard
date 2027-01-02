import { describe, expect, it } from 'vitest';
import { BoardFile } from '../../src/main/board-file';
import { WindowEditors } from '../../src/main/window-editors';
import { emptyBoard } from '../../src/shared/board';

const board = (text: string) => ({ ...emptyBoard(), boxes: { a: { x: 0, y: 0, text } } });
const update = (source: BoardFile, active = false) => {
  const { token, revision, generation, activityVersion } = source.snapshot();
  return { token, revision, generation, activityVersion, active };
};

describe('shared window editors', () => {
  it('acknowledges sequential edits once and merges a stale competing board', () => {
    const source = new BoardFile(null, () => {}, board('Initial'));
    const editors = new WindowEditors();
    const original = update(source);
    expect(editors.update(source, 1, { ...original, generation: original.generation + 1, board: board('First edit') })).toBe(true);
    expect(editors.update(source, 2, { ...original, base: board('Initial'), generation: original.generation + 1, board: board('Competing edit') })).toBe(true);
    expect(source.snapshot().board).toEqual(board('First edit\nCompeting edit'));
    const next = update(source);
    expect(editors.update(source, 2, { ...next, generation: next.generation + 1, board: board('Second edit') })).toBe(true);
    expect(source.snapshot().board).toEqual(board('Second edit'));
    source.close();
  });

  it('keeps another window’s active editor registered when a window finishes or detaches', () => {
    const source = new BoardFile(null, () => {}, board('Initial'));
    const editors = new WindowEditors();
    editors.update(source, 1, update(source, true));
    editors.update(source, 2, update(source, true));
    editors.update(source, 1, update(source, false));
    expect(editors.active(source, 1)).toBe(true);
    expect(editors.active(source, 2)).toBe(false);
    expect(source.blocksCodexEdits).toBe(true);
    editors.detach(source, 1);
    expect(source.blocksCodexEdits).toBe(true);
    editors.detach(source, 2);
    expect(source.blocksCodexEdits).toBe(false);
    source.close();
  });

  it('rejects malformed updates without changing the document', () => {
    const source = new BoardFile(null, () => {}, board('Initial'));
    const editors = new WindowEditors();
    expect(() => editors.update(source, 1, { ...update(source), generation: NaN })).toThrow('Invalid editor update');
    expect(source.snapshot().board).toEqual(board('Initial'));
    source.close();
  });
});
