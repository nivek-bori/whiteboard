import { describe, expect, it } from 'vitest';
import { emptyBoard, parseBoard, serializeBoard, type Board, type LegacyBoard } from '../../src/shared/board';
import { addBox, connect, removeEntity, setTextWidths, styleSelection, updateBox } from '../../src/shared/commands';
import {
  copyFragment, duplicateSelection, encodeFragment, pasteFragment, readClipboardText,
} from '../../src/shared/board-clipboard';
import type { Rect } from '../../src/shared/geometry';
import { boardAtPath, setBoardAtPath, getSubboard, hasSubboard, sameBoard, setSubboard, stripSubboards } from '../../src/shared/subboard';

const inner = (): Board => ({
  schemaVersion: 1,
  boxes: { a: { x: 1, y: 2, text: 'Inner A', formats: [{ start: 0, end: 5, bold: true }] }, b: { x: 3, y: 4, text: 'Inner B' } },
  arrows: { ab: { from: 'a', to: 'b' } },
  trees: { t: { members: ['a', 'b'], x: 0, y: 0, offsets: { b: { x: 5, y: 5 } } } },
});

const board = (subboard?: Board): LegacyBoard => ({
  schemaVersion: 1,
  boxes: {
    owner: { x: 0, y: 0, text: 'Owner', ...(subboard && { subboard }) },
    other: { x: 50, y: 50, text: 'Other' },
  },
  arrows: { link: { from: 'owner', to: 'other' } },
  trees: { grove: { members: ['owner', 'other'], x: 10, y: 10 } },
});

const freeze = <T extends object>(value: T): T => {
  for (const child of Object.values(value)) if (child && typeof child === 'object') freeze(child);
  return Object.freeze(value);
};

describe('subboard lens', () => {
  it('gets the owner subboard or a fresh empty board', () => {
    const owned = board(inner());
    expect(getSubboard(owned, 'owner')).toBe(owned.boxes.owner.subboard);
    expect(getSubboard(owned, 'other')).toEqual(emptyBoard());
    expect(getSubboard(owned, 'missing')).toEqual(emptyBoard());
    expect(getSubboard(owned, 'toString')).toEqual(emptyBoard());
    expect(getSubboard(owned, 'other')).not.toBe(getSubboard(owned, 'other'));
    expect(Object.getPrototypeOf(getSubboard(owned, 'other').boxes)).toBeNull();
  });

  it('uses the root version in missing scopes and detached empty owners', () => {
    const root = emptyBoard(2);
    root.boxes.owner = { x: 0, y: 0, text: 'Owner' };
    expect(boardAtPath(root, ['owner', 'missing'])).toEqual(emptyBoard(2));
    const removed = setBoardAtPath(root, [], emptyBoard(2), new Set(['owner']));
    expect(removed.detached?.owner.subboard).toEqual(emptyBoard(2));
    expect(() => setBoardAtPath(root, [], emptyBoard(1))).toThrow(/expected schemaVersion 2/);
    expect(() => setSubboard(root, 'owner', emptyBoard(1))).toThrow(/boxes.owner.subboard.schemaVersion/);
  });

  it('reports whether a box owns a non-empty subboard', () => {
    expect(hasSubboard(board(inner()).boxes.owner)).toBe(true);
    expect(hasSubboard(board().boxes.owner)).toBe(false);
    expect(hasSubboard({ x: 0, y: 0, text: 'A', subboard: emptyBoard() })).toBe(false);
    expect(hasSubboard(undefined)).toBe(false);
  });

  it('adds a subboard to a new owner box without touching anything else', () => {
    const original = freeze(board());
    const next = setSubboard(original, 'owner', inner());
    expect(next).not.toBe(original);
    expect(next.boxes.owner.subboard).toEqual(inner());
    expect(next.boxes.owner).not.toBe(original.boxes.owner);
    expect(next.boxes.other).toBe(original.boxes.other);
    expect(next.arrows).toBe(original.arrows);
    expect(next.trees).toBe(original.trees);
    expect(original.boxes.owner.subboard).toBeUndefined();
  });

  it('replaces an existing subboard', () => {
    const original = freeze(board(inner()));
    const edited = inner();
    edited.boxes.a = { ...edited.boxes.a, text: 'Edited' };
    const next = setSubboard(original, 'owner', edited);
    expect(next.boxes.owner.subboard!.boxes.a.text).toBe('Edited');
    expect(original.boxes.owner.subboard!.boxes.a.text).toBe('Inner A');
  });

  it('returns the same board when the owner is missing or the subboard is deep-equal', () => {
    const original = board(inner());
    expect(setSubboard(original, 'missing', inner())).toBe(original);
    expect(setSubboard(original, 'toString', inner())).toBe(original);
    expect(setSubboard(original, 'owner', inner())).toBe(original);
    expect(setSubboard(original, 'owner', original.boxes.owner.subboard!)).toBe(original);
    const parsed = parseBoard(serializeBoard(original));
    expect(setSubboard(original, 'owner', parsed.boxes.owner.subboard!)).toBe(original);
    expect(setSubboard(parsed, 'owner', JSON.parse(JSON.stringify(inner())))).toBe(parsed);
  });

  it('removes the field when the subboard has no boxes', () => {
    const original = freeze(board(inner()));
    const next = setSubboard(original, 'owner', emptyBoard());
    expect(next).not.toBe(original);
    expect('subboard' in next.boxes.owner).toBe(false);
    expect(next.boxes.other).toBe(original.boxes.other);
    const none = board();
    expect(setSubboard(none, 'owner', emptyBoard())).toBe(none);
  });

  it('treats a change anywhere in the subboard as a change', () => {
    const original = board(inner());
    const variants: Array<(sub: Board) => void> = [
      (sub) => { sub.boxes.a = { ...sub.boxes.a, x: 99 }; },
      (sub) => { sub.boxes.a = { ...sub.boxes.a, formats: [{ start: 0, end: 5, italic: true }] }; },
      (sub) => { delete sub.arrows.ab; },
      (sub) => { delete sub.trees; },
      (sub) => { sub.trees!.t = { ...sub.trees!.t, offsets: { b: { x: 6, y: 5 } } }; },
      (sub) => { sub.boxes.a = { ...sub.boxes.a, subboard: board(inner()) }; },
    ];
    for (const edit of variants) {
      const sub = inner();
      edit(sub);
      expect(setSubboard(original, 'owner', sub)).not.toBe(original);
    }
  });

  it('keeps the whole document valid', () => {
    const original = board();
    const broken = inner();
    broken.arrows.ab = { from: 'a', to: 'ghost' };
    expect(() => setSubboard(original, 'owner', broken)).toThrow(/boxes\.owner\.subboard\.arrows\.ab\.to/);
  });
});

describe('sameBoard', () => {
  it('compares structure, not identity, prototypes or key order', () => {
    const left = board(inner());
    const right = parseBoard(serializeBoard(left));
    expect(Object.getPrototypeOf(right.boxes)).toBeNull();
    expect(sameBoard(left, left)).toBe(true);
    expect(sameBoard(left, right)).toBe(true);
    expect(sameBoard(left, JSON.parse(JSON.stringify(left)))).toBe(true);
    const reordered: Board = { ...left, boxes: { other: left.boxes.other, owner: left.boxes.owner } };
    expect(sameBoard(left, reordered)).toBe(true);
  });

  it('ignores undefined-valued fields, which serialize as absent', () => {
    const left = board(inner());
    const right = board(inner());
    right.boxes.other = { ...right.boxes.other, width: undefined, subboard: undefined };
    expect(sameBoard(left, right)).toBe(true);
  });

  it('detects differences in every part of a board', () => {
    const base = board(inner());
    const changed: Board[] = [
      { ...base, boxes: { ...base.boxes, other: { ...base.boxes.other, text: 'Changed' } } },
      { ...base, boxes: { owner: base.boxes.owner } },
      { ...base, arrows: {} },
      { ...base, arrows: { link: { from: 'other', to: 'owner' } } },
      { ...base, trees: undefined },
      { ...base, trees: { grove: { members: ['other', 'owner'], x: 10, y: 10 } } },
      board(),
      board({ ...inner(), boxes: { ...inner().boxes, c: { x: 0, y: 0, text: 'C' } } }),
    ];
    for (const other of changed) expect(sameBoard(base, other)).toBe(false);
  });

  it('accepts a missing board on either side', () => {
    expect(sameBoard(undefined, undefined)).toBe(true);
    expect(sameBoard(undefined, board())).toBe(false);
    expect(sameBoard(board(), undefined)).toBe(false);
  });
});

describe('stripSubboards', () => {
  it('removes the subboard from every box without mutating the input', () => {
    const original = freeze(board(inner()));
    const stripped = stripSubboards(original);
    expect(stripped.boxes.owner).toEqual({ x: 0, y: 0, text: 'Owner' });
    expect('subboard' in stripped.boxes.owner).toBe(false);
    expect(stripped.boxes.other).toBe(original.boxes.other);
    expect(stripped.arrows).toBe(original.arrows);
    expect(stripped.trees).toBe(original.trees);
    expect(original.boxes.owner.subboard).toBeDefined();
    expect(JSON.stringify(stripped)).not.toContain('Inner A');
  });

  it('returns the same board when nothing needs stripping', () => {
    const plain = board();
    expect(stripSubboards(plain)).toBe(plain);
  });
});

describe('commands keep and compare subboards', () => {
  const two = (): Board => {
    const original = board(inner());
    original.boxes.other = { ...original.boxes.other, subboard: { ...inner(), boxes: { z: { x: 0, y: 0, text: 'Other inner' } },
      arrows: {}, trees: undefined } };
    delete original.trees;
    return original;
  };

  it('addBox keeps every existing subboard and accepts a box that carries one', () => {
    const original = freeze(two());
    const added = addBox(original, 'fresh', { x: 5, y: 5, text: 'Fresh' });
    expect(added.boxes.owner).toBe(original.boxes.owner);
    expect(added.boxes.other).toBe(original.boxes.other);
    const carrying = addBox(original, 'carry', { x: 5, y: 5, text: 'Carry', subboard: inner() });
    expect(carrying.boxes.carry.subboard).toEqual(inner());
    expect(carrying.boxes.carry.z).toBeDefined();
  });

  it.each([
    ['text and format remapping', { text: 'Owner renamed' }],
    ['position', { x: 40, y: 60 }],
    ['width', { width: 200 }],
    ['layer', { z: 9 }],
    ['color and font', { color: 'red', font: 'mono' }],
    ['AI protection', { aiProtected: true }],
  ] as const)('updateBox keeps the subboard through a %s change', (_name, patch) => {
    const original = freeze(two());
    const updated = updateBox(original, 'owner', patch);
    expect(updated).not.toBe(original);
    expect(updated.boxes.owner.subboard).toBe(original.boxes.owner.subboard);
  });

  it('updateBox treats a subboard patch as a real change even when nothing else differs', () => {
    const original = freeze(two());
    const edited = inner();
    edited.boxes.a = { ...edited.boxes.a, x: 77 };
    const updated = updateBox(original, 'owner', { subboard: edited });
    expect(updated).not.toBe(original);
    expect(updated.boxes.owner.subboard!.boxes.a.x).toBe(77);
    expect(original.boxes.owner.subboard!.boxes.a.x).toBe(1);
    expect(updated.boxes.other).toBe(original.boxes.other);
  });

  it('updateBox is a no-op for a structurally equal subboard and removes an absent or empty one', () => {
    const original = two();
    expect(updateBox(original, 'owner', { subboard: inner() })).toBe(original);
    expect(updateBox(original, 'owner', { subboard: parseBoard(serializeBoard(original)).boxes.owner.subboard })).toBe(original);
    for (const subboard of [undefined, emptyBoard()]) {
      const removed = updateBox(original, 'owner', { subboard });
      expect(removed).not.toBe(original);
      expect('subboard' in removed.boxes.owner).toBe(false);
      expect(removed.boxes.other).toBe(original.boxes.other);
    }
    const none = board();
    expect(updateBox(none, 'owner', { subboard: emptyBoard() })).toBe(none);
  });

  it('updateBox applies a subboard change together with a tree member move', () => {
    const original = two();
    original.trees = { grove: { members: ['owner', 'other'], x: 10, y: 10 } };
    const edited = inner();
    edited.boxes.a = { ...edited.boxes.a, x: 77 };
    const updated = updateBox(original, 'owner', { x: 20, y: 30, subboard: edited });
    expect(updated.boxes.owner.subboard!.boxes.a.x).toBe(77);
    expect(updated.boxes.owner).toMatchObject({ x: 20, y: 30 });
    expect(updated.trees).toBe(original.trees);
  });

  it('styleSelection, setTextWidths and connect keep subboards', () => {
    const original = freeze(two());
    const styled = styleSelection(original, ['owner', 'other'], { color: 'red', font: 'serif' });
    expect(styled.boxes.owner.color).toBe('red');
    expect(styled.boxes.owner.subboard).toBe(original.boxes.owner.subboard);
    expect(styled.boxes.other.subboard).toBe(original.boxes.other.subboard);
    const widened = setTextWidths(original, new Map([['owner', 150], ['other', undefined]]));
    expect(widened.boxes.owner.width).toBe(150);
    expect(widened.boxes.owner.subboard).toBe(original.boxes.owner.subboard);
    const narrowed = setTextWidths(widened, new Map([['owner', undefined]]));
    expect(narrowed.boxes.owner.subboard).toBe(original.boxes.owner.subboard);
    const reversed = connect(original, 'back', 'other', 'owner');
    expect(reversed.boxes.owner).toBe(original.boxes.owner);
  });

  it('removeEntity drops an owner with its subboard and keeps everyone else', () => {
    const original = freeze(two());
    const removed = removeEntity(original, 'owner');
    expect(removed.boxes.owner).toBeUndefined();
    expect(removed.boxes.other).toBe(original.boxes.other);
    expect(JSON.stringify(removed)).not.toContain('Inner A');
    const arrowRemoved = removeEntity(original, 'link');
    expect(arrowRemoved.boxes.owner).toBe(original.boxes.owner);
    expect(removeEntity(original, 'other').boxes.owner).toBe(original.boxes.owner);
  });
});

describe('clipboard carries subboards', () => {
  const bounds = new Map<string, Rect>();
  const source = (): Board => {
    const original = board(inner());
    delete original.trees;
    original.boxes.other = { ...original.boxes.other, subboard: { ...emptyBoard(), boxes: { a: { x: 0, y: 0, text: 'Other inner' } } } };
    return original;
  };

  it('copyFragment, pasteFragment and duplicateSelection keep the subboard on the box copy', () => {
    const original = freeze(source());
    const fragment = copyFragment(original, ['owner'], bounds)!;
    expect(fragment.boxes.owner.subboard).toBe(original.boxes.owner.subboard);
    const pasted = pasteFragment(original, fragment, { x: 300, y: 300 });
    expect(pasted.ids).toHaveLength(1);
    const copy = pasted.board.boxes[pasted.ids[0]];
    expect(copy.subboard).toEqual(inner());
    expect(copy.subboard!.boxes.a).toEqual(inner().boxes.a);
    expect(Object.keys(copy.subboard!.boxes)).toEqual(Object.keys(inner().boxes));
    expect(pasted.board.boxes.owner).toBe(original.boxes.owner);
    const duplicated = duplicateSelection(original, ['owner', 'other'], bounds);
    const copies = duplicated.ids.filter((id) => duplicated.board.boxes[id]);
    expect(copies).toHaveLength(2);
    const texts = copies.map((id) => duplicated.board.boxes[id].subboard!.boxes.a.text).sort();
    expect(texts).toEqual(['Inner A', 'Other inner']);
  });

  it('pasting twice yields independent owners whose inner IDs are not remapped', () => {
    const original = source();
    const fragment = copyFragment(original, ['owner'], bounds)!;
    const first = pasteFragment(original, fragment, { x: 10, y: 10 });
    const second = pasteFragment(first.board, fragment, { x: 20, y: 20 });
    const copies = [first.ids[0], second.ids[0]].map((id) => second.board.boxes[id]);
    expect(copies[0].subboard).toEqual(copies[1].subboard);
    expect(Object.keys(copies[0].subboard!.boxes)).toEqual(['a', 'b']);
    expect(copies[0].subboard!.arrows.ab).toEqual({ from: 'a', to: 'b' });
    expect(serializeBoard(second.board)).toContain('Inner A');
  });

  it('survives the clipboard text round trip, including a subboard inside a subboard', () => {
    const original = source();
    original.boxes.owner = { ...original.boxes.owner, subboard: { ...inner(), boxes: {
      ...inner().boxes, a: { ...inner().boxes.a, subboard: { ...emptyBoard(), boxes: { leaf: { x: 0, y: 0, text: 'Leaf' } } } },
    } } };
    const fragment = copyFragment(original, ['owner', 'other'], bounds)!;
    const read = readClipboardText(encodeFragment(fragment));
    expect(read.kind).toBe('fragment');
    if (read.kind !== 'fragment') return;
    expect(read.board.boxes.owner.subboard).toEqual(original.boxes.owner.subboard);
    expect(Object.getPrototypeOf(read.board.boxes.owner.subboard!.boxes)).toBeNull();
    const pasted = pasteFragment(board(), read.board, { x: 0, y: 0 });
    expect(pasted.ids).toHaveLength(3);
    const ownerCopy = pasted.board.boxes[pasted.ids.find((id) => pasted.board.boxes[id]?.text === 'Owner')!];
    expect(ownerCopy.subboard!.boxes.a.subboard!.boxes.leaf.text).toBe('Leaf');
  });
});

it('round-trips nested detached owners and reattaches their latest contents', () => {
  const initial = board(board(inner()));
  const detached = setBoardAtPath(initial, [], removeEntity(initial, 'owner'));
  const childPath = ['owner'];
  const grandchildPath = ['owner', 'owner'];
  const child = boardAtPath(detached, childPath);
  const bothDetached = setBoardAtPath(detached, childPath, removeEntity(child, 'owner'));
  const edited = setBoardAtPath(bothDetached, grandchildPath, updateBox(inner(), 'a', { text: 'Changed' }));
  const stored = JSON.parse(serializeBoard(edited));
  expect(stored.detached.owner.subboardRef).toEqual(expect.any(String));
  const reopened = parseBoard(JSON.stringify(stored));
  expect(boardAtPath(reopened, grandchildPath).boxes.a.text).toBe('Changed');
  const attached = setBoardAtPath(reopened, [], initial);
  expect(attached.detached).toBeUndefined();
  const bothAttached = setBoardAtPath(attached, childPath, child);
  expect(bothAttached.boxes.owner.subboard?.detached).toBeUndefined();
  expect(boardAtPath(bothAttached, grandchildPath).boxes.a.text).toBe('Changed');
});

it('keeps the label and path of an open empty child after deleting and saving its owner', () => {
  const initial = board();
  const removed = setBoardAtPath(initial, [], removeEntity(initial, 'owner'), new Set(['owner']));
  const reopened = parseBoard(serializeBoard(removed));
  expect(reopened.detached?.owner).toMatchObject({ text: 'Owner', subboard: emptyBoard() });
  const edited = setBoardAtPath(reopened, ['owner'], inner());
  const emptied = setBoardAtPath(edited, ['owner'], emptyBoard());
  expect(parseBoard(serializeBoard(emptied))).toEqual(reopened);
});
