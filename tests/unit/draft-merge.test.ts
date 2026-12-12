import { describe, expect, it } from 'vitest';
import type { Board } from '../../src/shared/board';
import { mergeDraft } from '../../src/shared/draft-merge';

const board = (): Board => ({
  schemaVersion: 1,
  boxes: {
    a: { x: 0, y: 0, text: 'A' },
    b: { x: 75, y: 25, text: 'B' },
    c: { x: 100, y: 50, text: 'C' },
  },
  arrows: {},
});

describe('draft merge', () => {
  it('preserves independent fields, additions and the original records', () => {
    const base = board();
    const candidate: Board = {
      ...base,
      boxes: { ...base.boxes, a: { ...base.boxes.a, x: 10, text: 'Draft A' } },
      arrows: { ab: { from: 'a', to: 'b' } },
    };
    const live: Board = { ...base, boxes: {
      ...base.boxes,
      a: { ...base.boxes.a, y: 20, color: 'red' },
      constructor: { x: 10, y: 0, text: 'Own key' },
    } };
    expect(mergeDraft(base, candidate, live)).toEqual({
      ok: true,
      board: { ...candidate, boxes: { ...live.boxes, a: { ...live.boxes.a, x: 10, text: 'Draft A' } } },
    });
    expect(base.boxes.a).toEqual({ x: 0, y: 0, text: 'A' });
    expect(candidate.boxes.a.y).toBe(0);
    expect(live.boxes.a.x).toBe(0);
  });

  it('removes optional fields while preserving structural and style edits to other fields', () => {
    const base = board();
    base.boxes.a.width = 120;
    base.arrows.edge = { from: 'a', to: 'b', color: 'red' };
    const candidate: Board = { ...base, boxes: { ...base.boxes, a: { x: 0, y: 0, text: 'A' } },
      arrows: { edge: { from: 'a', to: 'c', color: 'red' } } };
    const live: Board = { ...base, arrows: { edge: { ...base.arrows.edge, color: 'blue' } } };
    expect(mergeDraft(base, candidate, live)).toEqual({
      ok: true, board: { ...candidate, arrows: { edge: { from: 'a', to: 'c', color: 'blue' } } },
    });
  });

  it('rejects concurrent deletion and modification in either order', () => {
    const base = board();
    const removed: Board = { ...base, boxes: { b: base.boxes.b, c: base.boxes.c } };
    const edited: Board = { ...base, boxes: { ...base.boxes, a: { ...base.boxes.a, text: 'Edited' } } };
    expect(mergeDraft(base, removed, edited)).toMatchObject({ ok: false, error: expect.stringContaining('was edited') });
    expect(mergeDraft(base, edited, removed)).toMatchObject({ ok: false, error: expect.stringContaining('was removed') });
  });

  it('rejects concurrent IDs even for identical additions and across entity kinds', () => {
    const base = board();
    const addition: Board = { ...base, arrows: { newId: { from: 'a', to: 'b' } } };
    const live: Board = { ...base, boxes: { ...base.boxes, newId: { x: 0, y: 0, text: 'Live' } } };
    expect(mergeDraft(base, addition, addition)).toMatchObject({ ok: false, error: expect.stringContaining('already exists') });
    expect(mergeDraft(base, addition, live)).toMatchObject({ ok: false, error: expect.stringContaining('ID is also used') });
  });

  it('rejects newly incident arrows on a removed box and removed endpoints of new arrows', () => {
    const base = board();
    base.arrows.ab = { from: 'a', to: 'b' };
    const removed: Board = { ...base, boxes: { b: base.boxes.b, c: base.boxes.c }, arrows: {} };
    const added: Board = { ...base, arrows: { ...base.arrows, ca: { from: 'c', to: 'a' } } };
    for (const result of [mergeDraft(base, removed, added), mergeDraft(base, added, removed)]) {
      expect(result).toMatchObject({ ok: false, error: expect.stringContaining('arrows.ca.to') });
    }
  });

  it('rejects duplicate edges and two redirects with different destinations', () => {
    const base = board();
    const candidate: Board = { ...base, arrows: { ab: { from: 'a', to: 'b' } } };
    const duplicate: Board = { ...base, arrows: { other: { from: 'a', to: 'b' } } };
    expect(mergeDraft(base, candidate, duplicate)).toMatchObject({
      ok: false, error: expect.stringContaining('duplicate ordered edge'),
    });
    const draftRedirect: Board = { ...base, arrows: { ab: { from: 'a', to: 'c' } } };
    const liveRedirect: Board = { ...base, arrows: { ab: { from: 'c', to: 'b' } } };
    expect(mergeDraft(candidate, draftRedirect, liveRedirect)).toMatchObject({
      ok: false, error: expect.stringContaining('conflicting changes to from and to'),
    });
  });

  it('rejects cycles introduced by individually valid tree edge edits', () => {
    const base = board();
    base.trees = { tree: { x: 0, y: 0, members: ['a', 'b', 'c'] } };
    base.arrows.ab = { from: 'a', to: 'b' };
    const candidate: Board = { ...base, arrows: { ...base.arrows, bc: { from: 'b', to: 'c' } } };
    const live: Board = { ...base, arrows: { ...base.arrows, ca: { from: 'c', to: 'a' } } };
    expect(mergeDraft(base, candidate, live)).toMatchObject({ ok: false, error: expect.stringContaining('cycle') });
  });

  it('rejects a competing tree assignment and a position change hidden by a new group', () => {
    const base = board();
    const candidate: Board = { ...base, trees: { draft: { members: ['a', 'b'], x: 0, y: 0 } } };
    const live: Board = { ...base, trees: { live: { members: ['b', 'c'], x: 10, y: 0 } } };
    expect(mergeDraft(base, candidate, live)).toMatchObject({ ok: false, error: expect.stringContaining('already belongs') });
    const moved: Board = { ...base, boxes: { ...base.boxes, b: { ...base.boxes.b, x: 500 } } };
    expect(mergeDraft(base, candidate, moved)).toMatchObject({
      ok: false, error: expect.stringContaining('changed position or size'),
    });
    expect(mergeDraft(base, moved, candidate)).toMatchObject({ ok: false });
  });

  it('rejects arrow changes that unexpectedly become internal to a tree', () => {
    const base = board();
    const candidate: Board = { ...base, arrows: { ab: { from: 'a', to: 'b' } } };
    const live: Board = { ...base, trees: { tree: { x: 0, y: 0, members: ['a', 'b'] } } };
    expect(mergeDraft(base, candidate, live)).toMatchObject({
      ok: false, error: expect.stringContaining('tree relationship of its endpoints changed'),
    });
  });

  it('rejects detaching a member into a stale position but preserves unrelated style changes', () => {
    const base = board();
    base.trees = { tree: { x: 0, y: 0, members: ['a', 'b'] } };
    const candidate: Board = { ...base, trees: { tree: { ...base.trees.tree, members: ['a'] } } };
    const resized: Board = { ...base, boxes: { ...base.boxes, a: { ...base.boxes.a, width: 200 } } };
    expect(mergeDraft(base, candidate, resized)).toMatchObject({
      ok: false, error: expect.stringContaining('changed layout while a member was detached'),
    });
    const recolored: Board = { ...base, boxes: { ...base.boxes, a: { ...base.boxes.a, color: 'red' } } };
    expect(mergeDraft(base, candidate, recolored)).toEqual({
      ok: true, board: { ...candidate, boxes: recolored.boxes },
    });
  });
});
