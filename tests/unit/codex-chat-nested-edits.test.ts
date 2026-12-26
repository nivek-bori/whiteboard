import Ajv from 'ajv';
import { describe, expect, it } from 'vitest';
import {
  applyCodexProposal, codexReplySchema, maxCodexOperations, parseCodexProposal, type CodexProposal,
} from '../../src/main/codex-chat-edits';
import { assertAiEditAllowed, setAiProtection } from '../../src/shared/ai-protection';
import { emptyBoard, serializeBoard, SUBBOARD_MAX_DEPTH, type Board } from '../../src/shared/board';

type Operation = CodexProposal['operations'][number];

const request = 'Edit these boards';
const box = (text: string) => ({ x: 0, y: 0, text });
const addBox = (id: string, boardPath?: string[]): Operation => ({
  kind: 'add-box', id, ...(boardPath === undefined ? {} : { boardPath }), ...box(id), width: null,
});
const response = (operations: unknown[]) => ({ answer: '', editRequest: request, operations });
const apply = (board: Board, ...operations: Operation[]) =>
  applyCodexProposal(board, request, { ...response(operations), operations });

function root(): Board {
  return {
    schemaVersion: 1,
    boxes: {
      owner: { ...box('Owner'), z: 2, color: 'red' },
      other: { ...box('Other'), subboard: { ...emptyBoard(), boxes: { owner: box('Separate namespace') } } },
    },
    arrows: { edge: { from: 'owner', to: 'other' } },
    trees: { group: { x: 5, y: 10, members: ['other'], layout: 'graph' } },
  };
}

describe('scoped Codex operations', () => {
  it('requires paths in every strict schema variant and normalizes missing paths for old replies', () => {
    const validate = new Ajv({ ownProperties: true }).compile(codexReplySchema);
    expect(validate(response([addBox('root')]))).toBe(false);
    expect(validate(response([addBox('root', [])]))).toBe(true);
    expect(validate(response([addBox('child', ['owner'])]))).toBe(true);

    const unscoped = addBox('root');
    const parsed = parseCodexProposal(JSON.stringify(response([unscoped])));
    expect(parsed.operations).toEqual([{ ...unscoped, boardPath: [] }]);
    expect(applyCodexProposal(root(), request, parsed)).toEqual(apply(root(), unscoped));

    const scoped = parseCodexProposal(JSON.stringify(response([addBox('child', ['owner'])])));
    expect(applyCodexProposal(root(), request, scoped).boxes.owner.subboard!.boxes.child.text).toBe('child');
  });

  it('creates a child and grandchild in the staged board while preserving root records and namespaces', () => {
    const before = root();
    const next = apply(before, addBox('owner', ['owner']), addBox('owner', ['owner', 'owner']),
      { kind: 'update-box', id: 'owner', boardPath: ['owner', 'owner'], text: 'Edited grandchild', width: 120 },
      addBox('other', ['owner']), { kind: 'add-arrow', boardPath: ['owner'], id: 'edge', from: 'owner', to: 'other' });

    expect(next.boxes.owner).toMatchObject({
      ...before.boxes.owner,
      subboard: {
        boxes: { owner: { text: 'owner', subboard: { boxes: { owner: { text: 'Edited grandchild', width: 120 } } } } },
        arrows: { edge: { from: 'owner', to: 'other' } },
      },
    });
    expect(next.boxes.other).toBe(before.boxes.other);
    expect(next.arrows).toBe(before.arrows);
    expect(next.trees).toBe(before.trees);
    expect(before.boxes.owner.subboard).toBeUndefined();
  });

  it('allows exactly the supported maximum depth and removes the empty subboard after its last box', () => {
    const path = Array.from({ length: SUBBOARD_MAX_DEPTH }, (_, index) => `b${index}`);
    const operations = path.map((id, index) => addBox(id, path.slice(0, index)));
    const before = apply(emptyBoard(), ...operations);
    const atMax = apply(before, addBox('leaf', path));
    const leafBoard = path.reduce((parent, id) => parent.boxes[id].subboard!, atMax);
    expect(leafBoard.boxes.leaf.text).toBe('leaf');
    const next = apply(atMax, { kind: 'remove-box', id: 'leaf', boardPath: path });
    expect(serializeBoard(next)).toBe(serializeBoard(before));
  });

  it.each([null, 'owner', {}, [1], [''], ['owner space'], ['1owner'], ['__proto__'],
    Array(SUBBOARD_MAX_DEPTH + 1).fill('owner')])('rejects invalid paths (%j)', path => {
    const edit = { ...addBox('child'), boardPath: path };
    expect(() => parseCodexProposal(JSON.stringify(response([edit])))).toThrow('invalid structured reply');
    expect(() => apply(root(), edit as Operation)).toThrow('board path');
  });

  it('rejects inherited paths, entries and owners while accepting valid own-key names', () => {
    const inheritedPath = Object.assign(Object.create({ boardPath: ['owner'] }), addBox('child')) as Operation;
    const inheritedEntry = Array<string>(1);
    Object.setPrototypeOf(inheritedEntry, Object.assign(Object.create(Array.prototype), { 0: 'owner' }));
    const inheritedOwner = root();
    Object.setPrototypeOf(inheritedOwner.boxes, { phantom: box('Inherited') });
    const reservedOwner = root();
    Object.defineProperty(reservedOwner.boxes, 'constructor', { value: box('Own'), enumerable: true });

    expect(() => apply(root(), inheritedPath)).toThrow('board path');
    expect(() => apply(root(), addBox('child', inheritedEntry))).toThrow('invalid owner ID');
    expect(() => apply(inheritedOwner, addBox('child', ['phantom']))).toThrow('does not exist');
    const ownerId: string = 'constructor';
    expect(apply(reservedOwner, addBox('child', [ownerId])).boxes[ownerId].subboard!.boxes.child.text).toBe('child');
    expect(() => parseCodexProposal('{"answer":"","editRequest":"Edit","operations":[{"kind":"remove-box","id":"owner","__proto__":{"boardPath":[]}}]}'))
      .toThrow('invalid structured reply');
  });

  it('rolls back the entire mixed batch when a later owner cannot be resolved', () => {
    const before = root();
    const serialized = serializeBoard(before);
    expect(() => apply(before, addBox('rootAddition'), addBox('child', ['owner']),
      addBox('grandchild', ['owner', 'missing']))).toThrow(/operation 3.*owner \/ missing.*Box “missing” does not exist/);
    expect(() => apply(before, addBox('leaf', ['missing']))).toThrow('Box “missing” does not exist');
    expect(serializeBoard(before)).toBe(serialized);
  });

  it('shares the 32-operation cap across boards and rejects raw replacement and protection fields', () => {
    const operations = Array.from({ length: maxCodexOperations + 1 }, (_, index) =>
      addBox(`add${index}`, index % 2 === 0 ? ['owner'] : []));
    expect(() => parseCodexProposal(JSON.stringify(response(operations)))).toThrow(`more than ${maxCodexOperations}`);
    expect(() => apply(root(), ...operations)).toThrow(`more than ${maxCodexOperations}`);
    for (const edit of [
      { kind: 'replace-board', id: 'owner', boardPath: [], board: emptyBoard() },
      { ...addBox('child', ['owner']), aiProtected: true },
    ]) {
      expect(() => parseCodexProposal(JSON.stringify(response([edit])))).toThrow('invalid structured reply');
    }
  });
});

describe('recursive AI protection', () => {
  it('allows an edit in a separate board below a protected ancestor', () => {
    const before = apply(root(), addBox('inner', ['owner']));
    const nested = before.boxes.owner.subboard!;
    before.boxes.owner.subboard = setAiProtection(nested, ['inner'], true);
    expect(apply(before, addBox('leaf', ['owner', 'inner'])).boxes.owner.subboard?.boxes.inner.subboard?.boxes.leaf)
      .toBeDefined();
    expect(apply(setAiProtection(before, ['owner'], true), addBox('leaf', ['owner'])).boxes.owner.subboard?.boxes.leaf)
      .toBeDefined();
  });

  it('protects descendants, their connections and their containing owners', () => {
    const before = apply(root(), addBox('inner', ['owner']), addBox('leaf', ['owner', 'inner']),
      addBox('peer', ['owner', 'inner']));
    const child = before.boxes.owner.subboard!.boxes.inner;
    child.subboard = setAiProtection(child.subboard!, ['leaf'], true);
    const path = ['owner', 'inner'];
    for (const edit of [
      { kind: 'remove-box', id: 'owner' },
      { kind: 'remove-box', id: 'inner', boardPath: ['owner'] },
      { kind: 'move-box', id: 'leaf', boardPath: path, x: 50, y: 0 },
    ] satisfies Operation[]) {
      expect(() => apply(before, edit)).toThrow(/protected object “leaf” in subboard “owner \/ inner”/);
    }
    expect(() => apply(before, { kind: 'add-arrow', id: 'wire', boardPath: path, from: 'peer', to: 'leaf' }))
      .toThrow(/protected object “wire” in subboard “owner \/ inner”/);
    expect(apply(before, { kind: 'move-box', id: 'peer', boardPath: path, x: 100, y: 0 })
      .boxes.owner.subboard!.boxes.inner.subboard!.boxes.peer.x).toBe(100);

    const cleared = structuredClone(before);
    delete cleared.boxes.owner.subboard!.boxes.inner.subboard!.boxes.leaf.aiProtected;
    expect(() => assertAiEditAllowed(before, cleared)).toThrow('protected object “leaf”');
    expect(() => assertAiEditAllowed(cleared, before)).toThrow('protected object “leaf”');
  });

  it('estimates nested protected arrow routes and keeps root measurements in the root namespace', () => {
    const before = root();
    before.boxes.owner.subboard = {
      schemaVersion: 1,
      boxes: {
        owner: { ...box('Source'), width: 80 },
        other: { ...box('Target'), x: 400, width: 80 },
      },
      arrows: { edge: { from: 'owner', to: 'other', aiProtected: true } },
      trees: { group: { x: 0, y: 0, members: ['owner'] } },
    };
    const edit: Operation = { kind: 'add-box', boardPath: ['owner'], id: 'cover', text: 'Cover\nAgain', x: 200, y: -10, width: 50 };
    const error = /protected object “edge” in subboard “owner”/;
    expect(() => apply(before, edit)).toThrow(error);
    expect(() => apply(before, { kind: 'style-arrow', id: 'edge', boardPath: ['owner'], color: 'blue' })).toThrow(error);
    const bounds = new Map([['owner', { x: 20, y: 30, w: 20, h: 20 }]]);
    const options = { measuredBounds: { before: bounds, after: bounds, scale: 2 } };
    const safe = apply(before, { ...edit, y: 500 });
    const unprotected = structuredClone(before);
    delete unprotected.boxes.owner.subboard!.arrows.edge.aiProtected;
    const rerouted = apply(unprotected, edit);
    rerouted.boxes.owner.subboard!.arrows.edge.aiProtected = true;
    expect(() => assertAiEditAllowed(before, safe, options)).not.toThrow();
    expect(() => assertAiEditAllowed(before, rerouted, options)).toThrow(error);
  });
});
