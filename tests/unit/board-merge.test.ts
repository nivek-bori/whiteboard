import { describe, expect, it } from 'vitest';
import { parseBoard, serializeBoard, validateBoard, type Board } from '../../src/shared/board';
import { appOverFile, laterWindow, mergeBoards } from '../../src/shared/board-merge';
import { sameBoard } from '../../src/shared/subboard';

function board(value: Partial<Board> & Pick<Board, 'boxes'>): Board {
  return parseBoard(JSON.stringify({ schemaVersion: 1, arrows: {}, ...value }));
}

function edit(source: Board, change: (draft: Board) => void): Board {
  const draft = structuredClone(source);
  change(draft);
  return parseBoard(JSON.stringify(draft));
}

const base = board({
  boxes: {
    claim: { x: 0, y: 0, text: 'What changed?' },
    evidence: { x: 300, y: 0, text: 'Two observations', color: 'blue' },
    note: { x: 0, y: 200, text: 'Comments:\n' },
  },
  arrows: { supports: { from: 'evidence', to: 'claim' } },
});

describe('three-way board merge', () => {
  it('returns the changed side untouched when the other side did nothing', () => {
    const changed = edit(base, draft => { draft.boxes.claim.text = 'What changed today?'; });
    expect(mergeBoards(base, base, changed, appOverFile)).toBe(changed);
    expect(mergeBoards(base, changed, base, appOverFile)).toBe(changed);
    expect(mergeBoards(base, changed, structuredClone(changed), appOverFile)).toBe(changed);
  });

  it('combines edits to different objects and different properties of one object', () => {
    const ours = edit(base, draft => { draft.boxes.claim.x = 40; draft.boxes.note.text = 'Comments:\nMe: yes'; });
    const theirs = edit(base, draft => {
      draft.boxes.claim.color = 'red';
      draft.boxes.added = { x: 600, y: 0, text: 'New card' };
      draft.arrows.more = { from: 'added', to: 'claim' };
    });
    const merged = mergeBoards(base, ours, theirs, appOverFile);
    expect(merged.boxes.claim).toMatchObject({ x: 40, color: 'red' });
    expect(merged.boxes.note.text).toBe('Comments:\nMe: yes');
    expect(merged.boxes.added.text).toBe('New card');
    expect(merged.arrows.more).toEqual({ from: 'added', to: 'claim' });
  });

  it('merges text typed in the same box by both sides', () => {
    const ours = edit(base, draft => { draft.boxes.note.text = 'Comments:\nMe: ship it'; });
    const theirs = edit(base, draft => { draft.boxes.note.text = 'Status: reviewed\nComments:\n'; });
    expect(mergeBoards(base, ours, theirs, appOverFile).boxes.note.text).toBe('Status: reviewed\nComments:\nMe: ship it');
  });

  it('lets the preferred side win the same property and keeps a position whole', () => {
    const ours = edit(base, draft => { draft.boxes.claim.x = 40; draft.boxes.claim.color = 'green'; });
    const theirs = edit(base, draft => { draft.boxes.claim.x = 90; draft.boxes.claim.y = 70; draft.boxes.claim.color = 'red'; });
    expect(mergeBoards(base, ours, theirs, appOverFile).boxes.claim).toMatchObject({ x: 40, y: 0, color: 'green' });
    expect(mergeBoards(base, ours, theirs, laterWindow).boxes.claim).toMatchObject({ x: 90, y: 70, color: 'red' });
  });

  it('keeps a box the app edited when a file write deletes it', () => {
    const ours = edit(base, draft => { draft.boxes.note.text = 'Comments:\nMe: keep this'; });
    const theirs = edit(base, draft => { delete draft.boxes.note; });
    expect(mergeBoards(base, ours, theirs, appOverFile).boxes.note.text).toBe('Comments:\nMe: keep this');
  });

  it('removes an untouched box that a file write deletes', () => {
    const ours = edit(base, draft => { draft.boxes.claim.x = 5; });
    const theirs = edit(base, draft => { delete draft.boxes.note; });
    expect(mergeBoards(base, ours, theirs, appOverFile).boxes.note).toBeUndefined();
  });

  it('keeps a box deleted in the app deleted even when a file write edited it or pointed an arrow at it', () => {
    const ours = edit(base, draft => { delete draft.boxes.note; });
    const edited = edit(base, draft => { draft.boxes.note.text = 'Comments:\nAgent: updated'; });
    expect(mergeBoards(base, ours, edited, appOverFile).boxes.note).toBeUndefined();
    const connected = edit(base, draft => { draft.arrows.link = { from: 'claim', to: 'note' }; });
    const merged = mergeBoards(base, ours, connected, appOverFile);
    expect(merged.boxes.note).toBeUndefined();
    expect(merged.arrows.link).toBeUndefined();
  });

  it('brings back a box the file write deleted when the app drew an arrow to it', () => {
    const ours = edit(base, draft => { draft.arrows.link = { from: 'claim', to: 'note' }; });
    const theirs = edit(base, draft => { delete draft.boxes.note; });
    const merged = mergeBoards(base, ours, theirs, appOverFile);
    expect(merged.boxes.note.text).toBe('Comments:\n');
    expect(merged.arrows.link).toEqual({ from: 'claim', to: 'note' });
  });

  it('lets a deletion in either window beat the other window’s edit', () => {
    const edited = edit(base, draft => { draft.boxes.note.text = 'Comments:\nmore'; });
    const deleted = edit(base, draft => { delete draft.boxes.note; });
    expect(mergeBoards(base, edited, deleted, laterWindow).boxes.note).toBeUndefined();
    expect(mergeBoards(base, deleted, edited, laterWindow).boxes.note).toBeUndefined();
  });

  it('keeps one arrow when both sides connect the same pair', () => {
    const ours = edit(base, draft => { draft.arrows.mine = { from: 'claim', to: 'note' }; });
    const theirs = edit(base, draft => { draft.arrows.theirs = { from: 'claim', to: 'note', color: 'red' }; });
    const merged = mergeBoards(base, ours, theirs, appOverFile);
    expect(Object.keys(merged.arrows).sort()).toEqual(['mine', 'supports']);
  });

  it('renames an added arrow whose ID the other side gave to a box', () => {
    const ours = edit(base, draft => { draft.boxes.fresh = { x: 1, y: 1, text: 'Box' }; });
    const theirs = edit(base, draft => { draft.arrows.fresh = { from: 'claim', to: 'note' }; });
    const merged = mergeBoards(base, ours, theirs, appOverFile);
    expect(merged.boxes.fresh.text).toBe('Box');
    expect(merged.arrows.fresh_2).toEqual({ from: 'claim', to: 'note' });
  });

  it('merges the same new ID added by both sides', () => {
    const ours = edit(base, draft => { draft.boxes.card = { x: 10, y: 10, text: 'Plan' }; });
    const theirs = edit(base, draft => { draft.boxes.card = { x: 10, y: 10, text: 'Plan', color: 'red' }; });
    expect(mergeBoards(base, ours, theirs, appOverFile).boxes.card).toEqual({ x: 10, y: 10, text: 'Plan', color: 'red' });
  });

  it('merges nested boards by the same rules', () => {
    const nested = edit(base, draft => {
      draft.boxes.claim.subboard = { schemaVersion: 1, boxes: { inner: { x: 0, y: 0, text: 'Inner' }, other: { x: 9, y: 9, text: 'Other' } }, arrows: {} };
    });
    const ours = edit(nested, draft => { draft.boxes.claim.subboard!.boxes.inner.text = 'Inner local'; });
    const theirs = edit(nested, draft => { draft.boxes.claim.subboard!.boxes.other.x = 50; });
    const merged = mergeBoards(nested, ours, theirs, appOverFile);
    expect(merged.boxes.claim.subboard!.boxes.inner.text).toBe('Inner local');
    expect(merged.boxes.claim.subboard!.boxes.other.x).toBe(50);
  });

  it('keeps both versions when deletions overlap at a space', () => {
    const start = board({ boxes: { a: { x: 0, y: 0, text: 'one two' } } });
    const ours = edit(start, draft => { draft.boxes.a.text = 'one'; });
    const theirs = edit(start, draft => { draft.boxes.a.text = 'two'; });
    expect(mergeBoards(start, ours, theirs, appOverFile).boxes.a.text).toBe('one\ntwo');
  });

  it('keeps both complete labels in adjacent boxes above the per-label limit', () => {
    const ours = edit(base, draft => { draft.boxes.note.text = 'A'.repeat(20_000); });
    const theirs = edit(base, draft => { draft.boxes.note.text = 'B'.repeat(20_000); });
    const merged = mergeBoards(base, ours, theirs, appOverFile);
    expect(merged.boxes.note.text).toBe(ours.boxes.note.text);
    expect(merged.boxes.note_2.text).toBe(theirs.boxes.note.text);
    expect(merged.boxes.note_2.x).toBeGreaterThan(merged.boxes.note.x);
    expect(mergeBoards(base, merged, theirs, appOverFile)).toEqual(merged);
    validateBoard(merged);
  });

  it('stays valid and converges for random concurrent edits', () => {
    let state = 12345;
    const next = () => { state = (Math.imul(state, 1103515245) + 12345) >>> 0; return state / 0x100000000; };
    const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
    const choose = <T,>(items: readonly T[]) => items[Math.floor(next() * items.length)];
    function mutate(source: Board): Board {
      return edit(source, draft => {
        for (let step = 0; step < 1 + Math.floor(next() * 4); step++) {
          const id = choose(ids);
          const action = next();
          if (action < 0.25) {
            if (draft.boxes[id]) {
              delete draft.boxes[id];
              for (const [arrowId, arrow] of Object.entries(draft.arrows)) if (arrow.from === id || arrow.to === id) delete draft.arrows[arrowId];
            } else if (!draft.arrows[id]) draft.boxes[id] = { x: Math.floor(next() * 500), y: 0, text: choose(['new', 'fresh text', 'x']) };
          } else if (action < 0.5 && draft.boxes[id]) {
            draft.boxes[id].text = draft.boxes[id].text + choose([' more', '\nline', '!']);
            delete draft.boxes[id].formats;
          } else if (action < 0.65 && draft.boxes[id]) {
            draft.boxes[id].x = Math.floor(next() * 500);
          } else if (action < 0.8 && draft.boxes[id]) {
            draft.boxes[id].color = choose(['red', 'blue', 'green'] as const);
          } else {
            const from = choose(ids);
            const to = choose(ids);
            const arrowId = 'r' + Math.floor(next() * 4);
            const taken = Object.values(draft.arrows).some(arrow => arrow.from === from && arrow.to === to);
            if (from !== to && draft.boxes[from] && draft.boxes[to] && !taken && !draft.boxes[arrowId]) draft.arrows[arrowId] = { from, to };
          }
        }
      });
    }
    for (let round = 0; round < 500; round++) {
      const start = mutate(mutate(board({ boxes: { a: { x: 0, y: 0, text: 'alpha' }, b: { x: 100, y: 0, text: 'beta' } } })));
      const ours = mutate(start);
      const theirs = mutate(start);
      for (const policy of [appOverFile, laterWindow]) {
        const merged = mergeBoards(start, ours, theirs, policy);
        validateBoard(merged);
        parseBoard(serializeBoard(merged));
        expect(sameBoard(mergeBoards(ours, ours, merged, policy), merged)).toBe(true);
        expect(sameBoard(mergeBoards(theirs, merged, merged, policy), merged)).toBe(true);
        expect(sameBoard(mergeBoards(merged, merged, merged, policy), merged)).toBe(true);
      }
    }
  });
});
