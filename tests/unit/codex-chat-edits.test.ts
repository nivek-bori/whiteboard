import { describe, expect, it } from 'vitest';
import { applyCodexProposal, maxCodexOperations, parseCodexProposal } from '../../src/main/codex-chat-edits';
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

  it('returns the same board for ordinary chat, and requires edit evidence in the latest message', () => {
    const original = board();
    expect(applyCodexProposal(original, 'Question only', proposal([], null))).toBe(original);
    expect(() => applyCodexProposal(original, 'Question only', proposal([box]))).toThrow('latest message');
    expect(() => applyCodexProposal(original, request, proposal([box], null))).toThrow('latest message');
  });

  it('accepts a draft with an empty answer', () => {
    const edit = { answer: '', editRequest: request, operations: [box] };
    expect(parseCodexProposal(JSON.stringify(edit))).toEqual(edit);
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

it('handles requested tree grouping, cohort moves, cycle rejection and detaching through Codex', () => {
  const source=board();
  const tree=applyCodexProposal(source,request,proposal([{kind:'group-tree',id:'tree',members:['a','b','c']}]));
  expect(tree.trees?.tree.members).toEqual(['a','b','c']);
  const moved=applyCodexProposal(tree,request,proposal([{kind:'move-box',id:'a',x:50,y:70}]));
  expect(moved.trees!.tree.x-tree.trees!.tree.x).toBeCloseTo(50-tree.boxes.a.x);
  expect(moved.boxes.d).toEqual(source.boxes.d);
  expect(()=>applyCodexProposal(tree,request,proposal([{kind:'add-arrow',id:'ca',from:'c',to:'a'}]))).toThrow(/hierarchy/);
  const detached=applyCodexProposal(tree,request,proposal([{kind:'ungroup-node',id:'b'}]));
  expect(detached.trees?.tree.members).toEqual(['a','c']);
});
