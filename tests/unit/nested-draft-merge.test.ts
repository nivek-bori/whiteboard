import { describe, expect, it } from 'vitest';
import { emptyBoard, type Board } from '../../src/shared/board';
import { assertDraftProtectionAfterTurn, mergeDraft } from '../../src/shared/draft-merge';

const box = (text: string) => ({ x: 0, y: 0, text });

const root = (): Board => ({
  schemaVersion: 1,
  boxes: {
    owner: { ...box('Owner'), z: 3, subboard: {
      schemaVersion: 1,
      boxes: {
        child: { ...box('Child'), subboard: { ...emptyBoard(), boxes: { note: box('Deep note'), sibling: box('Sibling') } } },
        note: box('Inner note'),
      },
      arrows: { edge: { from: 'child', to: 'note' } },
    } },
    note: box('Root note'),
  },
  arrows: { edge: { from: 'owner', to: 'note', color: 'blue' } },
  trees: { group: { x: 10, y: 20, members: ['note'] } },
});

const inner = (board: Board) => board.boxes.owner.subboard!;
const deep = (board: Board) => inner(board).boxes.child.subboard!;

function merge(base: Board, candidate: Board, live: Board): Board {
  const result = mergeDraft(base, candidate, live);
  if (!result.ok) throw new Error(result.error);
  return result.board;
}

describe('nested draft rebase', () => {
  it('merges disjoint children, fields of the same child and independent root edits', () => {
    const base = root();
    const candidate = structuredClone(base);
    const live = structuredClone(base);
    deep(candidate).boxes.note.text = 'AI edits the deep note';
    candidate.boxes.owner.color = 'red';
    deep(live).boxes.note.x = 30;
    deep(live).boxes.sibling.text = 'User edits the sibling';
    live.boxes.note.text = 'User edits the root note';

    const result = merge(base, candidate, live);
    expect(deep(result).boxes.note).toMatchObject({ text: 'AI edits the deep note', x: 30 });
    expect(deep(result).boxes.sibling).toBe(deep(live).boxes.sibling);
    expect(result.boxes.owner).toMatchObject({ text: 'Owner', z: 3, color: 'red' });
    expect(result.boxes.note).toBe(live.boxes.note);
    expect(result.arrows).toBe(live.arrows);
    expect(result.trees).toBe(live.trees);
    expect(deep(base).boxes.note.text).toBe('Deep note');
  });

  it('merges disjoint additions to a new subboard and rejects collisions in that namespace', () => {
    const base = root();
    const candidate = structuredClone(base);
    const live = structuredClone(base);
    candidate.boxes.note.subboard = { ...emptyBoard(), boxes: { note: box('Draft addition') } };
    live.boxes.note.subboard = { ...emptyBoard(), boxes: { other: box('User addition') } };
    expect(merge(base, candidate, live).boxes.note.subboard!.boxes).toEqual({
      note: box('Draft addition'), other: box('User addition'),
    });
    live.boxes.note.subboard.boxes = { note: box('Draft addition') };
    expect(mergeDraft(base, candidate, live)).toMatchObject({
      ok: false, error: expect.stringMatching(/subboard of Box “note”.*Box “note” already exists/),
    });
  });

  it('preserves live identity for matching changes and canonicalizes an emptied subboard', () => {
    const base = root();
    const candidate = structuredClone(base);
    deep(candidate).boxes.note.text = 'Agreed change';
    const live = structuredClone(candidate);
    expect(merge(base, candidate, live)).toBe(live);
    expect(merge(base, structuredClone(base), live)).toBe(live);

    const firstRemoval = structuredClone(base);
    delete deep(firstRemoval).boxes.note;
    const secondRemoval = structuredClone(base);
    delete deep(secondRemoval).boxes.sibling;
    expect(inner(merge(base, firstRemoval, secondRemoval)).boxes.child.subboard).toBeUndefined();
  });

  it('surfaces same-child text conflicts and subboard or owner deletion in either direction', () => {
    const base = root();
    const candidate = structuredClone(base);
    const live = structuredClone(base);
    deep(candidate).boxes.note.text = 'AI text';
    deep(live).boxes.note.text = 'User text';
    expect(mergeDraft(base, candidate, live)).toMatchObject({
      ok: false, error: expect.stringMatching(/subboard of Box “owner”.*subboard of Box “child”.*Box “note”.*text and formats/),
    });

    delete inner(live).boxes.child.subboard;
    for (const [draft, current] of [[candidate, live], [live, candidate]]) {
      expect(mergeDraft(base, draft, current)).toMatchObject({
        ok: false, error: expect.stringMatching(/Box “child”.*subboard.*removed/),
      });
    }
    delete inner(live).boxes.child;
    delete inner(live).arrows.edge;
    expect(mergeDraft(base, candidate, live)).toMatchObject({ ok: false, error: expect.stringContaining('was removed') });
    expect(mergeDraft(base, live, candidate)).toMatchObject({ ok: false, error: expect.stringContaining('was edited') });
  });

});

describe('nested protection arriving during a turn', () => {
  it('reports protection even when a concurrent text conflict would otherwise mask it', () => {
    const base = root();
    const candidate = structuredClone(base);
    const live = structuredClone(base);
    deep(candidate).boxes.note.text = 'Draft text';
    deep(live).boxes.note.text = 'Live text';
    deep(live).boxes.note.aiProtected = true;
    const protectedNote = /protected object “note” in subboard “owner \/ child”/;
    expect(mergeDraft(base, candidate, live)).toMatchObject({ ok: false, protectionConflict: true, error: expect.stringMatching(protectedNote) });
    expect(() => assertDraftProtectionAfterTurn(base, candidate, live)).toThrow(protectedNote);

    deep(candidate).boxes.note.text = deep(base).boxes.note.text;
    deep(candidate).boxes.sibling.text = 'Allowed';
    expect(deep(merge(base, candidate, live)).boxes.note).toBe(deep(live).boxes.note);
    expect(() => assertDraftProtectionAfterTurn(base, candidate, live)).not.toThrow();
  });

  it('blocks deleting an ancestor of either a newly protected or a newly added protected descendant', () => {
    const base = root();
    const candidate = structuredClone(base);
    delete candidate.boxes.owner;
    delete candidate.arrows.edge;
    for (const id of ['note', 'fresh']) {
      const live = structuredClone(base);
      if (id === 'fresh') deep(live).boxes.fresh = box('Added while waiting');
      deep(live).boxes[id].aiProtected = true;
      expect(mergeDraft(base, candidate, live)).toMatchObject({ ok: false, protectionConflict: true });
      expect(() => assertDraftProtectionAfterTurn(base, candidate, live)).toThrow(`protected object “${id}” in subboard “owner / child”`);
    }
  });

  it('blocks geometry changes to a newly protected arrow and allows independent child edits', () => {
    const base = root();
    const candidate = structuredClone(base);
    inner(candidate).boxes.note.x = 100;
    const live = structuredClone(base);
    inner(live).arrows.edge.aiProtected = true;
    expect(() => assertDraftProtectionAfterTurn(base, candidate, live)).toThrow('protected object “note” in subboard “owner”');

    const ownerProtected = structuredClone(base);
    inner(ownerProtected).boxes.child.aiProtected = true;
    deep(candidate).boxes.note.text = 'Nested edit';
    expect(() => assertDraftProtectionAfterTurn(base, candidate, ownerProtected))
      .not.toThrow();
  });

  it.each([
    { level: 'root', scope: (board: Board) => board, location: '' },
    { level: 'nested', scope: deep, location: ' in subboard “owner / child”' },
  ])('checks new protected $level arrows even when a text conflict stops the merge', ({ scope, location }) => {
    const base = root();
    base.boxes.source = { ...box('Root source'), width: 80 };
    deep(base).boxes.source = { ...box('Nested source'), width: 80 };
    scope(base).boxes.conflict = { ...box('Original text'), x: 800, y: 500 };
    scope(base).trees = { ...scope(base).trees, sourceTree: { members: ['source'], x: 0, y: 0 } };
    const candidate = structuredClone(base);
    const live = structuredClone(base);
    scope(candidate).boxes.conflict.text = 'Draft text';
    scope(live).boxes.conflict.text = 'Live text';
    scope(live).boxes.target = { ...box('Added by user'), x: 400, width: 80 };
    scope(live).arrows.freshEdge = { from: 'source', to: 'target', aiProtected: true };

    const otherBoard = scope(candidate) === candidate ? deep(candidate) : candidate;
    otherBoard.boxes.source.x = 20;
    const unrelated = mergeDraft(base, candidate, live);
    expect(unrelated).toEqual({ ok: false, error: expect.stringContaining('conflicting changes to text') });
    expect(() => assertDraftProtectionAfterTurn(base, candidate, live)).not.toThrow();

    const moved = structuredClone(candidate);
    scope(moved).boxes.source.x = 20;
    expect(mergeDraft(base, moved, live)).toMatchObject({ ok: false, protectionConflict: true });
    expect(() => assertDraftProtectionAfterTurn(base, moved, live)).toThrow(`protected object “source”${location}`);

    const removed = structuredClone(candidate);
    delete scope(removed).boxes.source;
    delete scope(removed).trees!.sourceTree;
    expect(() => assertDraftProtectionAfterTurn(base, removed, live)).toThrow(`protected object “source”${location}`);

    scope(candidate).boxes.obstacle = { x: 200, y: -10, width: 50, text: 'Cover\nAgain' };
    expect(() => assertDraftProtectionAfterTurn(base, candidate, live)).toThrow(`protected object “freshEdge”${location}`);
  });
});
