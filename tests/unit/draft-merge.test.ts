import { describe, expect, it } from 'vitest';
import { parseBoard, serializeBoard, type Board } from '../../src/shared/board';
import { assertDraftProtectionAfterTurn, mergeDraft } from '../../src/shared/draft-merge';
import { setAiProtection } from '../../src/shared/ai-protection';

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

  it('merges edits independently of legacy metadata and prunes deleted member references', () => {
    const base = board();
    base.trees = { legacy: { members: ['a', 'b'], x: 100, y: 100, layout: 'tree' } };
    const live = structuredClone(base);
    live.boxes.b.x = 900;
    const candidate = structuredClone(base);
    delete candidate.boxes.a;
    candidate.trees!.legacy.members = ['b'];
    expect(mergeDraft(base, candidate, live)).toMatchObject({
      ok: true, board: { boxes: { b: { x: 900 } }, trees: { legacy: { members: ['b'] } } },
    });
  });
});

describe('draft merge and subwindows', () => {
  const sub = (text: string): Board => ({
    schemaVersion: 1, boxes: { inner: { x: 0, y: 0, text } }, arrows: {},
  });
  const withSubboard = (text = 'Original inner'): Board => {
    const base = board();
    base.boxes.a = { ...base.boxes.a, subboard: sub(text) };
    return base;
  };
  const merged = (result: ReturnType<typeof mergeDraft>) => {
    if (!result.ok) throw new Error(result.error);
    return result.board;
  };

  it('keeps the latest committed subboard when the draft edits other fields of the owner', () => {
    const base = withSubboard();
    const candidate: Board = { ...base, boxes: { ...base.boxes, a: { ...base.boxes.a, text: 'Draft A', x: 30 } } };
    const live: Board = { ...base, boxes: { ...base.boxes, a: { ...base.boxes.a, subboard: sub('Edited meanwhile') } } };
    const result = merged(mergeDraft(base, candidate, live));
    expect(result.boxes.a).toMatchObject({ text: 'Draft A', x: 30 });
    expect(result.boxes.a.subboard).toBe(live.boxes.a.subboard);
  });

  it('keeps a concurrent layout change in a subwindow', () => {
    const base = board();
    const inner = board();
    inner.trees = { tree: { x: 0, y: 0, members: ['a', 'b'], layout: 'tree' } };
    base.boxes.a.subboard = inner;
    const candidate: Board = { ...base, boxes: { ...base.boxes, a: { ...base.boxes.a, text: 'Draft A' } } };
    const live = structuredClone(base);
    live.boxes.a.subboard!.trees!.tree.layout = 'graph';
    const result = merged(mergeDraft(base, candidate, live));
    expect(result.boxes.a.text).toBe('Draft A');
    expect(result.boxes.a.subboard!.trees!.tree.layout).toBe('graph');
  });

  it('keeps a subboard created while a draft is pending, whatever the draft edits', () => {
    const base = board();
    const candidate: Board = { ...base, boxes: { ...base.boxes, a: { ...base.boxes.a, text: 'Draft A' } } };
    const live: Board = { ...base, boxes: { ...base.boxes, a: { ...base.boxes.a, subboard: sub('Created meanwhile') } } };
    expect(merged(mergeDraft(base, candidate, live)).boxes.a.subboard).toBe(live.boxes.a.subboard);
    const other: Board = { ...base, boxes: { ...base.boxes, b: { ...base.boxes.b, text: 'Draft B' } } };
    const result = merged(mergeDraft(base, other, live));
    expect(result.boxes.a).toBe(live.boxes.a);
    expect(result.boxes.b.text).toBe('Draft B');
  });

  it('keeps live subboard edits when the draft only adds objects or touches other boxes', () => {
    const base = withSubboard();
    const candidate: Board = { ...base, boxes: { ...base.boxes, fresh: { x: 1, y: 1, text: 'Fresh' } },
      arrows: { ab: { from: 'a', to: 'b' } } };
    const live: Board = { ...base, boxes: { ...base.boxes, a: { ...base.boxes.a, subboard: sub('Live edit') } } };
    const result = merged(mergeDraft(base, candidate, live));
    expect(result.boxes.a).toBe(live.boxes.a);
    expect(result.boxes.fresh.text).toBe('Fresh');
    expect(result.arrows.ab).toEqual({ from: 'a', to: 'b' });
    expect(merged(mergeDraft(base, candidate, base)).boxes.a).toBe(base.boxes.a);
  });

  it('merges both ways when the draft and the user changed different fields of the same owner', () => {
    const base = withSubboard();
    const draftSide: Board = { ...base, boxes: { ...base.boxes, a: { ...base.boxes.a, color: 'red' } } };
    const userSide: Board = { ...base, boxes: { ...base.boxes, a: { ...base.boxes.a, subboard: sub('User edit') } } };
    const result = merged(mergeDraft(base, draftSide, userSide));
    expect(result.boxes.a.color).toBe('red');
    expect(result.boxes.a.subboard!.boxes.inner.text).toBe('User edit');
  });

  it('compares subboards structurally, not by identity or prototype', () => {
    const base = withSubboard();
    const live = parseBoard(serializeBoard(base));
    const removal: Board = { ...base, boxes: { a: base.boxes.a, c: base.boxes.c } };
    expect(mergeDraft(base, removal, live)).toMatchObject({ ok: true });
    const candidate: Board = { ...base, boxes: { ...base.boxes, b: { ...base.boxes.b, text: 'Draft B' } } };
    expect(merged(mergeDraft(base, candidate, live)).boxes.a).toBe(live.boxes.a);
    const ownerRemoval: Board = { ...base, boxes: { b: base.boxes.b, c: base.boxes.c } };
    expect(merged(mergeDraft(base, ownerRemoval, live)).boxes.a).toBeUndefined();
  });

  it('never deletes a subboard created or edited after the draft removed its owner', () => {
    const base = board();
    const candidate: Board = { ...base, boxes: { b: base.boxes.b, c: base.boxes.c } };
    const live: Board = { ...base, boxes: { ...base.boxes, a: { ...base.boxes.a, subboard: sub('Created meanwhile') } } };
    expect(mergeDraft(base, candidate, live)).toMatchObject({
      ok: false, error: expect.stringContaining('edited after the draft removed it'),
    });
    expect(mergeDraft(base, candidate, base)).toMatchObject({ ok: true });
  });

  it('merges drafts that change, add or remove an unprotected subboard', () => {
    const base = withSubboard();
    const changes: Board[] = [
      { ...base, boxes: { ...base.boxes, a: { ...base.boxes.a, subboard: sub('Draft rewrite') } } },
      { ...base, boxes: { ...base.boxes, b: { ...base.boxes.b, subboard: sub('Draft addition') } } },
      { ...base, boxes: { ...base.boxes, a: { x: 0, y: 0, text: 'A' } } },
      { ...base, boxes: { b: base.boxes.b, c: base.boxes.c } },
    ];
    for (const candidate of changes) {
      expect(mergeDraft(base, candidate, base)).toEqual({ ok: true, board: candidate });
    }
  });

  it('does not report a protection conflict for a concurrent subboard edit', () => {
    const base = setAiProtection(withSubboard(), ['b'], true);
    const candidate: Board = { ...base, boxes: { ...base.boxes, c: { ...base.boxes.c, text: 'Draft C' } } };
    const live: Board = { ...base, boxes: { ...base.boxes, a: { ...base.boxes.a, subboard: sub('Live edit') } } };
    expect(merged(mergeDraft(base, candidate, live)).boxes.a).toBe(live.boxes.a);
    expect(() => assertDraftProtectionAfterTurn(base, candidate, live)).not.toThrow();
  });
});

describe('image fields in drafts', () => {
  it('keeps the image through a merge and treats a changed image as a conflict field', () => {
    const image = { id: 'a'.repeat(64), w: 40, h: 30 };
    const base: Board = { schemaVersion: 1, boxes: { p: { x: 0, y: 0, text: 'P', width: 80, image } }, arrows: {} };
    const candidate: Board = { ...base, boxes: { p: { ...base.boxes.p, x: 50 } } };
    const live: Board = { ...base, boxes: { p: { ...base.boxes.p, y: 70 } } };
    const merged = mergeDraft(base, candidate, live);
    expect(merged.ok && merged.board.boxes.p).toEqual({ x: 50, y: 70, text: 'P', width: 80, image });
    const swapped: Board = { ...base, boxes: { p: { ...base.boxes.p, image: { ...image, id: 'b'.repeat(64) } } } };
    const changed: Board = { ...base, boxes: { p: { ...base.boxes.p, image: { ...image, id: 'c'.repeat(64) } } } };
    expect(mergeDraft(base, swapped, changed).ok).toBe(false);
    expect(mergeDraft(base, swapped, live)).toMatchObject({ ok: true, board: { boxes: { p: { image: { id: 'b'.repeat(64) } } } } });
  });
});
