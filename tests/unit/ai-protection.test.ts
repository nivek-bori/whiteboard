import { describe, expect, it } from 'vitest';
import { assertAiEditAllowed, selectionAiProtected, setAiProtection } from '../../src/shared/ai-protection';
import { parseBoard, serializeBoard, type Board } from '../../src/shared/board';
import { updateBox } from '../../src/shared/commands';
import { mergeDraft } from '../../src/shared/draft-merge';
import { estimateBoardLayout } from '../../src/shared/estimated-bounds';
import { applyCodexProposal, type CodexProposal } from '../../src/main/codex-chat-edits';

function example(): Board {
  return { schemaVersion: 1, boxes: {
    root: { x: 0, y: 0, text: 'Root' },
    child: { x: 100, y: 150, text: 'Child' },
    other: { x: 500, y: 0, text: 'Other' },
  }, arrows: { edge: { from: 'root', to: 'child' } } };
}

function routedExample(): Board {
  return {
    schemaVersion: 1,
    boxes: {
      root: { x: 0, y: 0, width: 80, text: 'Root' },
      child: { x: 400, y: 0, width: 80, text: 'Child' },
    },
    arrows: { edge: { from: 'root', to: 'child' } },
    trees: { tree: { x: 0, y: 0, members: ['root'] } },
  };
}

function proposal(...operations: CodexProposal['operations']): CodexProposal {
  return { answer: '', editRequest: 'edit', operations };
}

describe('AI object protection', () => {
  it('round trips protected nodes and arrows and keeps human edits available', () => {
    const original = example();
    const protectedBoard = setAiProtection(original, ['root', 'edge'], true);
    expect(selectionAiProtected(protectedBoard, ['root', 'edge'])).toBe(true);
    expect(selectionAiProtected(protectedBoard, ['root', 'child'])).toBe(false);
    expect(selectionAiProtected(protectedBoard, [])).toBe(false);
    expect(parseBoard(serializeBoard(protectedBoard))).toEqual(protectedBoard);
    expect(updateBox(protectedBoard, 'root', { text: 'Human edit' }).boxes.root.text).toBe('Human edit');
    expect(original.boxes.root.aiProtected).toBeUndefined();
    expect(setAiProtection(protectedBoard, ['root', 'edge'], true)).toBe(protectedBoard);
    expect(setAiProtection(protectedBoard, ['root', 'edge'], false)).toEqual(original);
    expect(updateBox(original, 'root', { aiProtected: true }).boxes.root.aiProtected).toBe(true);
  });

  it.each([
    (board: Board) => { board.boxes.root.text = 'Changed'; },
    (board: Board) => { board.boxes.root.x = 50; },
    (board: Board) => { board.boxes.root.color = 'red'; },
    (board: Board) => { delete board.boxes.root; delete board.arrows.edge; },
    (board: Board) => { delete board.boxes.root.aiProtected; },
    (board: Board) => { board.arrows.new = { from: 'other', to: 'root' }; },
    (board: Board) => { board.arrows.edge.to = 'other'; },
    (board: Board) => { delete board.arrows.edge; },
  ])('rejects direct and connection edits to protected nodes', change => {
    const original = setAiProtection(example(), ['root'], true);
    const candidate = structuredClone(original);
    change(candidate);
    expect(() => assertAiEditAllowed(original, candidate)).toThrow('AI cannot modify protected');
  });

  it('permits unrelated changes and forbids AI changing protection flags', () => {
    const original = setAiProtection(example(), ['root'], true);
    const candidate = structuredClone(original);
    candidate.boxes.other.text = 'Allowed';
    candidate.boxes.new = { x: 900, y: 200, text: 'New' };
    expect(() => assertAiEditAllowed(original, candidate)).not.toThrow();
    candidate.boxes.new.aiProtected = true;
    expect(() => assertAiEditAllowed(original, candidate)).toThrow('AI cannot modify protected');
  });

  it('protects arrow endpoints from movement, resizing and removal', () => {
    const original = setAiProtection(example(), ['edge'], true);
    for (const patch of [{ x: 3 }, { width: 400 }, { text: 'Changed label size' }]) {
      const candidate = structuredClone(original);
      Object.assign(candidate.boxes.child, patch);
      expect(() => assertAiEditAllowed(original, candidate)).toThrow('AI cannot modify protected');
    }
    const color = structuredClone(original);
    color.boxes.child.color = 'green';
    expect(() => assertAiEditAllowed(original, color)).not.toThrow();
    color.arrows.edge.color = 'red';
    expect(() => assertAiEditAllowed(original, color)).toThrow('AI cannot modify protected');
  });

  it('rejects blocking or rerouting a protected arrow while allowing unrelated boxes', () => {
    const base = routedExample();
    const protectedBoard = setAiProtection(base, ['edge'], true);
    const cover = { kind: 'add-box' as const, id: 'cover', x: -60, y: -10, width: 150, text: 'Cover\nAgain' };
    const detour = { ...cover, x: 200, width: 50 };
    for (const obstacle of [cover, detour]) {
      expect(() => applyCodexProposal(protectedBoard, 'edit', proposal(obstacle))).toThrow('protected object “edge”');
      const candidate = applyCodexProposal(base, 'edit', proposal(obstacle));
      expect(mergeDraft(base, candidate, protectedBoard)).toMatchObject({
        ok: false, error: expect.stringContaining('protected object “edge”'),
      });
    }
    const withObstacle = applyCodexProposal(base, 'edit', proposal(detour));
    expect(() => applyCodexProposal(setAiProtection(withObstacle, ['edge'], true), 'edit',
      proposal({ kind: 'remove-box', id: 'cover' }))).toThrow('protected object “edge”');
    expect(applyCodexProposal(protectedBoard, 'edit', proposal({ ...cover, y: 500 })).boxes.cover.y).toBe(500);
  });

  it('checks supplied renderer bounds, including actual measurements of unrelated obstacles', () => {
    const base = setAiProtection(routedExample(), ['edge'], true);
    const after = applyCodexProposal(base, 'edit', proposal({
      kind: 'add-box', id: 'obstacle', x: -60, y: -150, width: 150, text: 'Narrow estimate',
    }));
    const beforeBounds = estimateBoardLayout(base).bounds;
    const afterBounds = estimateBoardLayout(after).bounds;
    const measuredBounds = { before: beforeBounds, after: afterBounds, scale: 0.2 };
    expect(() => assertAiEditAllowed(base, after, { measuredBounds })).not.toThrow();
    afterBounds.set('obstacle', { ...afterBounds.get('obstacle')!, h: 300 });
    expect(() => assertAiEditAllowed(base, after, { measuredBounds })).toThrow('protected object “edge”');
    afterBounds.delete('obstacle');
    expect(() => assertAiEditAllowed(base, after, { measuredBounds })).toThrow('measuring every box');
  });

  it('allows underline on an unprotected endpoint if its geometry stays unchanged', () => {
    const base = routedExample();
    const live = setAiProtection(base, ['edge'], true);
    const underline = proposal({ kind: 'format-range', id: 'child', start: 0, end: 5, mark: 'underline', enabled: true });
    const candidate = applyCodexProposal(base, 'edit', underline);
    expect(applyCodexProposal(live, 'edit', underline).boxes.child.formats).toEqual(candidate.boxes.child.formats);
    expect(mergeDraft(base, candidate, live).ok).toBe(true);
    const measuredBefore = estimateBoardLayout(live).bounds;
    const underlined = applyCodexProposal(live, 'edit', underline);
    const measuredAfter = estimateBoardLayout(underlined).bounds;
    expect(() => assertAiEditAllowed(live, underlined, {
      measuredBounds: { before: measuredBefore, after: measuredAfter, scale: 1 },
    })).not.toThrow();
    measuredAfter.set('child', { ...measuredAfter.get('child')!, h: 100 });
    expect(() => assertAiEditAllowed(live, underlined, {
      measuredBounds: { before: measuredBefore, after: measuredAfter, scale: 1 },
    })).toThrow('protected object “child”');
    expect(() => applyCodexProposal(setAiProtection(live, ['child'], true), 'edit', underline)).toThrow('protected');
  });

  it('allows an unrelated legacy group member to change without moving a protected node', () => {
    const source = setAiProtection(example(), ['root'], true);
    source.trees = { legacy: { x: 20, y: 30, members: ['root', 'other'] } };
    expect(() => assertAiEditAllowed(source, updateBox(source, 'other', { width: 500, x: 900 }))).not.toThrow();
  });

  it('rejects stale drafts after protection changes, including a whole-board candidate', () => {
    const base = example();
    const candidate = updateBox(base, 'root', { text: 'AI edit' });
    const live = setAiProtection(base, ['root'], true);
    expect(mergeDraft(base, candidate, live)).toMatchObject({ ok: false, error: expect.stringContaining('protected') });
    const unrelated = updateBox(base, 'other', { color: 'blue' });
    expect(mergeDraft(base, unrelated, live)).toMatchObject({ ok: true, board: { boxes: {
      root: { aiProtected: true }, other: { color: 'blue' },
    } } });
    expect(mergeDraft(live, setAiProtection(live, ['root'], false), live)).toMatchObject({ ok: false });
  });

  it('rejects AI batches atomically and rejects intermediate protected edits', () => {
    const base = setAiProtection(example(), ['root'], true);
    const proposal: CodexProposal = { answer: '', editRequest: 'edit', operations: [
      { kind: 'style-box', id: 'other', color: 'blue', font: null },
      { kind: 'move-box', id: 'root', x: 100, y: 100 },
      { kind: 'move-box', id: 'root', x: 0, y: 0 },
    ] };
    expect(() => applyCodexProposal(base, 'edit', proposal)).toThrow('protected');
    expect(base.boxes.other.color).toBeUndefined();
    expect(base.boxes.root.x).toBe(0);
  });
});

describe('AI and subwindows', () => {
  const inner = (): Board => ({
    schemaVersion: 1,
    boxes: { note: { x: 1, y: 2, text: 'Private inner note' }, deep: { x: 3, y: 4, text: 'Deeper', subboard: {
      schemaVersion: 1, boxes: { leaf: { x: 0, y: 0, text: 'Leaf' } }, arrows: {} } } },
    arrows: {},
  });
  function withSubboard(): Board {
    const board = example();
    board.boxes.root = { ...board.boxes.root, subboard: inner() };
    return board;
  }

  it('allows edits that leave every subboard untouched, including equal copies of it', () => {
    const original = withSubboard();
    const candidate = structuredClone(original);
    candidate.boxes.root.text = 'Renamed owner';
    candidate.boxes.root.x = 40;
    candidate.boxes.other.text = 'Allowed';
    candidate.boxes.fresh = { x: 700, y: 0, text: 'Fresh' };
    expect(() => assertAiEditAllowed(original, candidate)).not.toThrow();
    const reparsed = parseBoard(serializeBoard(original));
    expect(() => assertAiEditAllowed(original, reparsed)).not.toThrow();
    expect(() => assertAiEditAllowed(reparsed, original)).not.toThrow();
  });

  it.each([
    ['edits a box inside the subboard', (board: Board) => { board.boxes.root.subboard!.boxes.note.text = 'Edited'; }],
    ['edits a nested subboard', (board: Board) => { board.boxes.root.subboard!.boxes.deep.subboard!.boxes.leaf.x = 5; }],
    ['adds a box to the subboard', (board: Board) => { board.boxes.root.subboard!.boxes.extra = { x: 0, y: 0, text: 'Extra' }; }],
    ['removes the subboard field', (board: Board) => { delete board.boxes.root.subboard; }],
    ['replaces the subboard with another board', (board: Board) => {
      board.boxes.root.subboard = { schemaVersion: 1, boxes: { n: { x: 0, y: 0, text: 'N' } }, arrows: {} };
    }],
    ['adds a subboard to another box', (board: Board) => {
      board.boxes.other.subboard = { schemaVersion: 1, boxes: { n: { x: 0, y: 0, text: 'N' } }, arrows: {} };
    }],
    ['removes the owner and its subboard', (board: Board) => { delete board.boxes.root; delete board.arrows.edge; }],
  ])('allows an unprotected edit that %s', (_name, change) => {
    const original = withSubboard();
    const candidate = structuredClone(original);
    change(candidate);
    expect(() => assertAiEditAllowed(original, candidate)).not.toThrow();
  });

  it('allows independent edits below a protected owner and still guards protected child objects', () => {
    const original = setAiProtection(withSubboard(), ['root'], true);
    const candidate = structuredClone(original);
    candidate.boxes.root.subboard!.boxes.note.text = 'Edited';
    expect(() => assertAiEditAllowed(original, candidate)).not.toThrow();
    candidate.boxes.root.text = 'Protected owner';
    expect(() => assertAiEditAllowed(original, candidate)).toThrow('protected object “root”');

    const root = original.boxes.root;
    const detached: Board = { schemaVersion: 1, boxes: {}, arrows: {}, detached: { root } };
    const edited = structuredClone(detached);
    edited.detached!.root.subboard!.boxes.note.text = 'Edited';
    expect(() => assertAiEditAllowed(detached, edited)).not.toThrow();
    root.subboard!.boxes.note.aiProtected = true;
    edited.detached!.root.subboard!.boxes.note.aiProtected = true;
    expect(() => assertAiEditAllowed(detached, edited)).toThrow('protected object “note” in subboard “root”');
  });

  it('keeps subboards through protection changes and round trips protected owners', () => {
    const original = withSubboard();
    const protectedBoard = setAiProtection(original, ['root'], true);
    expect(protectedBoard.boxes.root.subboard).toBe(original.boxes.root.subboard);
    expect(setAiProtection(protectedBoard, ['root'], false).boxes.root.subboard).toBe(original.boxes.root.subboard);
    expect(parseBoard(serializeBoard(protectedBoard))).toEqual(protectedBoard);
  });
});

describe('protected images', () => {
  const image = { id: 'a'.repeat(64), w: 40, h: 30 };
  const board = (protect: boolean): Board => ({
    schemaVersion: 1, arrows: {},
    boxes: { p: { x: 0, y: 0, text: 'P', width: 80, image, ...(protect ? { aiProtected: true } : {}) } },
  });

  it('treats a changed image on a protected box as a layout change', () => {
    const changed = updateBox(board(true), 'p', { image: { ...image, h: 60 } });
    expect(() => assertAiEditAllowed(board(true), changed)).toThrow('protected object “p”');
    expect(() => assertAiEditAllowed(board(false), updateBox(board(false), 'p', { image: { ...image, h: 60 } }))).not.toThrow();
    expect(estimateBoardLayout(board(false)).bounds.get('p')).toEqual({ x: 0, y: 0, w: 80, h: 60 });
  });
});
