import { describe, expect, it } from 'vitest';
import { applyCodexProposal, maxCodexOperations, parseCodexProposal } from '../../src/main/codex-chat-edits';
import { makeCodexPrompt } from '../../src/main/codex-chat-provider';
import type { Board } from '../../src/shared/board';

const request = 'Edit the board';
const box = { kind: 'add-box', id: 'newBox', text: 'New', x: 180, y: 100, width: null };
const arrow = { kind: 'add-arrow', id: 'newArrow', from: 'a', to: 'newBox' };
const board = (): Board => ({
  schemaVersion: 1,
  boxes: {
    a: { x: 0, y: 0, text: 'A', width: 120, z: 5 },
    b: { x: 10, y: 20, text: 'B' },
    c: { x: 30, y: 40, text: 'C' },
    d: { x: 50, y: 60, text: 'D' },
  },
  arrows: { ab: { from: 'a', to: 'b' }, bc: { from: 'b', to: 'c' }, cd: { from: 'c', to: 'd' } },
});

function proposal(operations: unknown[], editRequest: string | null = request) {
  return parseCodexProposal(JSON.stringify({ answer: 'Complete.', editRequest, operations }));
}

describe('Codex board operations', () => {
  it('applies a connected batch and preserves unrelated entities and box properties', () => {
    const original = board();
    Object.freeze(original.boxes.a);
    Object.freeze(original.boxes);
    Object.freeze(original.arrows);
    Object.freeze(original);
    const updated = applyCodexProposal(original, request, proposal([
      box, arrow,
      { kind: 'update-box', id: 'a', text: 'Rewritten', width: null },
      { kind: 'move-box', id: 'a', x: -250, y: 100 },
      { kind: 'redirect-arrow', id: 'ab', from: 'c', to: 'a' },
      { kind: 'remove-box', id: 'b' },
      { kind: 'remove-arrow', id: 'cd' },
    ]));
    expect(updated).toEqual({
      schemaVersion: 1,
      boxes: {
        a: { x: -250, y: 100, text: 'Rewritten', width: 120, z: 5 },
        c: original.boxes.c,
        d: original.boxes.d,
        newBox: { x: 180, y: 100, text: 'New', z: 6 },
      },
      arrows: { ab: { from: 'c', to: 'a' }, newArrow: { from: 'a', to: 'newBox' } },
    });
    expect(updated.boxes.c).toBe(original.boxes.c);
    expect(original).toEqual(board());
  });

  it.each([
    [{ ...box, id: 'ab' }, 'already in use'],
    [{ ...box, id: '__proto__' }, 'invalid ID'],
    [{ ...box, x: 1_000_001 }, 'boxes.newBox.x'],
    [{ ...box, text: ' \t' }, 'boxes.newBox.text'],
    [{ ...box, width: 0 }, 'boxes.newBox.width'],
    [{ ...arrow, to: 'ghost' }, 'does not exist'],
    [{ ...arrow, to: 'a' }, 'itself'],
    [{ ...arrow, to: 'b' }, 'already connects'],
    [{ kind: 'redirect-arrow', id: 'ab', from: 'b', to: 'c' }, 'already connects'],
    [{ kind: 'remove-arrow', id: 'b' }, 'Arrow “b” does not exist'],
  ])('rejects an invalid operation without changing any board entity (%j)', (operation, detail) => {
    const original = board();
    expect(() => applyCodexProposal(original, request, proposal([
      { kind: 'move-box', id: 'a', x: 100, y: 100 }, operation,
    ]))).toThrow(detail);
    expect(original).toEqual(board());
  });

  it('returns the same board for ordinary chat and requires a verbatim authored excerpt for drafts', () => {
    const original = board();
    expect(applyCodexProposal(original, 'Question only', proposal([], null))).toBe(original);
    expect(() => applyCodexProposal(original, 'Question only', proposal([box]))).toThrow('latest message');
    expect(() => applyCodexProposal(original, request, proposal([box], null))).toThrow('latest message');
  });

  it('accepts a draft with an empty answer', () => {
    const edit = { answer: '', editRequest: request, operations: [box] };
    expect(parseCodexProposal(JSON.stringify(edit))).toEqual({ ...edit, operations: [{ ...box, boardPath: [] }] });
  });

  it('reports an empty response with no operations', () => {
    expect(() => parseCodexProposal('{"answer":"","editRequest":null,"operations":[]}')).toThrow('no answer or draft');
  });

  it('rejects a batch with no net change or too many operations', () => {
    expect(() => applyCodexProposal(board(), request, proposal([box, { kind: 'remove-box', id: box.id }]))).toThrow('unchanged');
    expect(() => proposal(Array(maxCodexOperations + 1).fill(box))).toThrow(`more than ${maxCodexOperations}`);
  });

  it.each([
    '{"answer":"One","answer":"Two","editRequest":null,"operations":[]}',
    '{"answer":"Okay","editRequest":null,"operations":[],"unrecognized":true}',
    '{"answer":"I made the edit","editRequest":"Edit","operations":[]}',
    '{"answer":"Okay","editRequest":"Edit","operations":[{"kind":"move-box","id":"x","x":1}]}',
    '{"answer":"Okay","editRequest":"Edit","operations":[{"kind":"move-box","id":"x","x":1e900,"y":0}]}',
  ])('rejects structurally malformed replies', (response) => {
    expect(() => parseCodexProposal(response)).toThrow('invalid structured reply');
  });
});

describe('Codex operations and subwindows', () => {
  const sub = (text: string): Board => ({
    schemaVersion: 1, boxes: { inner: { x: 0, y: 0, text, subboard: {
      schemaVersion: 1, boxes: { leaf: { x: 0, y: 0, text: `${text} leaf` } }, arrows: {} } } }, arrows: {},
  });
  const owned = (): Board => {
    const result = board();
    result.boxes.a = { ...result.boxes.a, subboard: sub('Secret A') };
    result.boxes.c = { ...result.boxes.c, subboard: sub('Secret C') };
    return result;
  };

  it.each([
    [{ kind: 'update-box', id: 'a', text: 'Rewritten', width: 200 }],
    [{ kind: 'style-box', id: 'a', font: 'mono', color: 'red' }],
    [{ kind: 'resize-box', id: 'a', width: 300 }],
    [{ kind: 'set-layer', id: 'a', z: 50 }],
    [{ kind: 'replace-range', id: 'a', start: 0, end: 1, text: 'Alpha' }],
    [{ kind: 'format-range', id: 'a', start: 0, end: 1, mark: 'bold', enabled: true }],
    [{ kind: 'move-box', id: 'a', x: 400, y: 400 }],
    [{ kind: 'remove-box', id: 'b' }],
    [{ kind: 'add-arrow', id: 'ac', from: 'a', to: 'c' }],
    [{ kind: 'redirect-arrow', id: 'ab', from: 'a', to: 'd' }],
    [{ kind: 'remove-arrow', id: 'bc' }],
    [{ ...box }],
  ])('keeps the subboard of every touched box (%j)', (operation) => {
    const original = owned();
    Object.freeze(original.boxes.a.subboard);
    const updated = applyCodexProposal(original, request, proposal([operation]));
    expect(updated.boxes.a.subboard).toBe(original.boxes.a.subboard);
    expect(updated.boxes.c.subboard).toBe(original.boxes.c.subboard);
  });

  it('keeps subboards and legacy metadata through ordinary operations', () => {
    const original = owned();
    original.trees = { legacy: { members: ['a', 'b', 'c'], x: 0, y: 0, layout: 'tree' } };
    const moved = applyCodexProposal(original, request, proposal([
      { kind: 'move-box', id: 'a', x: 50, y: 70 }, { kind: 'update-box', id: 'c', text: 'Changed C', width: null },
      box, arrow,
    ]));
    expect(moved.boxes.a.subboard).toBe(original.boxes.a.subboard);
    expect(moved.boxes.c.subboard).toBe(original.boxes.c.subboard);
    expect(moved.boxes.c.text).toBe('Changed C');
    expect(moved.trees).toBe(original.trees);
  });

  it.each([
    [{ kind: 'remove-box', id: 'a' }],
    [{ kind: 'remove-box', id: 'c' }],
  ])('removes an owner with an unprotected subboard (%j)', (operation) => {
    const original = owned();
    const result = applyCodexProposal(original, request, proposal([operation]));
    expect(result.boxes[operation.id]).toBeUndefined();
    expect(original).toEqual(owned());
  });

  it('excludes descendant contents from prompts and conflicting draft context', () => {
    const original = owned();
    const prompt = makeCodexPrompt(original, [], 'What is in box a?')!;
    expect(prompt).toContain('"text":"A"');
    expect(prompt).not.toContain(JSON.stringify(original));
    const candidate = applyCodexProposal(original, request, proposal([box]));
    const conflict = makeCodexPrompt(original, [], 'Edit', {
      kind: 'conflict', error: 'conflict', prior: { id: 'draft', color: 'blue', base: original, candidate },
    } as never)!;
    expect(conflict).not.toContain(JSON.stringify(original));
    expect(conflict).not.toContain(JSON.stringify(candidate));
    expect(original.boxes.a.subboard).toBeDefined();
  });

  it('ignores descendant sizes when counting the prompt size', () => {
    const original = board();
    original.boxes.a = { ...original.boxes.a, subboard: { schemaVersion: 1, boxes: {
      big: { x: 0, y: 0, text: 'x'.repeat(200 * 1024) } }, arrows: {} } };
    expect(makeCodexPrompt(original, [], 'Question')).not.toBeNull();
  });
});

describe('Codex edits on image boxes', () => {
  const picture = (): Board => ({
    schemaVersion: 1,
    boxes: {
      a: { x: 0, y: 0, text: 'A' },
      p: { x: 100, y: 0, text: 'Photo', width: 120, image: { id: 'e'.repeat(64), w: 300, h: 200 } },
    },
    arrows: {},
  });

  it('moves, resizes, layers, connects and removes an allowed image', () => {
    const updated = applyCodexProposal(picture(), request, proposal([
      { kind: 'move-box', id: 'p', x: 40, y: 50 },
      { kind: 'resize-box', id: 'p', width: 240 },
      { kind: 'set-layer', id: 'p', z: 3 },
      { kind: 'add-arrow', id: 'ap', from: 'a', to: 'p' },
      { kind: 'update-box', id: 'p', text: null, width: 200 },
    ]));
    expect(updated.boxes.p).toEqual({ x: 40, y: 50, text: 'Photo', width: 200, z: 3, image: { id: 'e'.repeat(64), w: 300, h: 200 } });
    expect(applyCodexProposal(picture(), request, proposal([{ kind: 'remove-box', id: 'p' }])).boxes.p).toBeUndefined();
  });

  it('rejects label and text style changes on an image', () => {
    for (const operation of [
      { kind: 'style-box', id: 'p', font: 'sans', color: null },
      { kind: 'replace-range', id: 'p', start: 0, end: 5, text: 'Other' },
      { kind: 'format-range', id: 'p', start: 0, end: 5, mark: 'bold', enabled: true },
      { kind: 'update-box', id: 'p', text: 'Renamed', width: null },
    ]) {
      expect(() => applyCodexProposal(picture(), request, proposal([operation])))
        .toThrow('This box is an image. Its label and text style can’t be changed.');
    }
  });
});

describe('schema-v2 Codex topology', () => {
  it('keeps a Graph cycle and rejects the final reverse edge without publishing earlier operations', () => {
    const { boxes } = board();
    const original: Board = { schemaVersion: 2, boxes, arrows: {} };
    const cycle = [
      { kind: 'add-arrow', id: 'ab', from: 'a', to: 'b' },
      { kind: 'add-arrow', id: 'bc', from: 'b', to: 'c' },
      { kind: 'add-arrow', id: 'ca', from: 'c', to: 'a' },
    ];
    expect(applyCodexProposal(original, request, proposal(cycle))).toMatchObject({
      schemaVersion: 2, arrows: { ca: { from: 'c', to: 'a' } },
      trees: { Component1: { layout: 'graph', members: ['a', 'b', 'c'] } },
    });
    expect(() => applyCodexProposal(original, request, proposal([
      ...cycle, { kind: 'add-arrow', id: 'ba', from: 'b', to: 'a' },
    ]))).toThrow(/operation 4.*reverse pair/);
    expect(original).toEqual({ schemaVersion: 2, boxes, arrows: {} });
  });

  it('reports a Tree cycle witness and creates missing subboards in the root version', () => {
    const { boxes, arrows } = board();
    const original: Board = {
      schemaVersion: 2, boxes, arrows,
      trees: { t: { layout: 'tree', members: ['a', 'b', 'c', 'd'], x: 0, y: 0,
        order: { roots: ['a'], children: { a: ['b'], b: ['c'], c: ['d'] } } } },
    };
    expect(() => applyCodexProposal(original, request, proposal([
      { kind: 'add-arrow', id: 'ca', from: 'c', to: 'a' },
    ]))).toThrow('a → b → c → a');
    expect(applyCodexProposal(original, request, proposal([{ ...box, boardPath: ['a'] }]))
      .boxes.a.subboard).toMatchObject({ schemaVersion: 2, boxes: { newBox: { text: 'New' } } });
  });

  it('keeps the mode selected by the explicit operation order and rejects an unordered proposal', () => {
    const { boxes } = board();
    const original: Board = {
      schemaVersion: 2, boxes: { ...boxes, e: { x: 0, y: 90, text: 'E' } },
      arrows: { ab: { from: 'a', to: 'b' }, cd: { from: 'c', to: 'd' } },
      trees: {
        t: { layout: 'tree', members: ['a', 'b'], x: 0, y: 0, order: { roots: ['a'], children: { a: ['b'] } } },
        g: { layout: 'graph', members: ['c', 'd'], x: 0, y: 0 },
      },
    };
    const first = { kind: 'add-arrow', id: 'ea', from: 'e', to: 'a' };
    const second = { kind: 'add-arrow', id: 'ec', from: 'e', to: 'c' };
    expect(applyCodexProposal(original, request, proposal([first, second])).trees).toMatchObject({ t: { layout: 'tree' } });
    expect(applyCodexProposal(original, request, proposal([second, first])).trees).toMatchObject({ g: { layout: 'graph' } });
    expect(() => parseCodexProposal(JSON.stringify({
      answer: 'Complete.', editRequest: request, operations: { first, second },
    }))).toThrow('invalid structured reply');
  });
});
