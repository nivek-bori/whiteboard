import { describe, expect, it } from 'vitest';
import { Documents, type Binding } from '../../src/renderer/documents';
import { emptyBoard } from '../../src/shared/board';
import { splitPane, firstPane, type Layout } from '../../src/shared/pane-layout';

function hub(panes: Record<string, Binding>, dirty: Record<string, boolean> = {}) {
  const documents = new Documents(() => {});
  const [first, ...rest] = Object.keys(panes);
  let root: Layout = { ...firstPane, id: first };
  for (const id of rest) root = splitPane(root, first, id, 'right') ?? root;
  documents.root = root;
  for (const [id, binding] of Object.entries(panes)) {
    if (!documents.docs.has(binding.token)) {
      documents.bind(id, {
        token: binding.token, revision: 0, generation: 0, activityVersion: 0, sequence: 0,
        board: emptyBoard(), loadKind: 'initial', dirty: dirty[binding.token] ?? false, filename: null,
        saving: false, diskIssue: null, saveError: null, canUndo: false,
      });
    }
    documents.bindings.set(id, binding);
  }
  return documents;
}

describe('replacing a pane through the ⌘W path', () => {
  it('allows replacing a pane of a clean document', () => {
    const documents = hub({ one: { token: 'a' }, two: { token: 'b' } });
    expect(documents.replaceable('two')).toBe(true);
    expect(documents.replaceable('absent')).toBe(false);
  });

  it('refuses the last view of a document with unsaved changes, but not when another view remains', () => {
    const alone = hub({ one: { token: 'a' }, two: { token: 'b' } }, { b: true });
    expect(alone.replaceable('two')).toBe(false);
    expect(alone.replaceable('one')).toBe(true);
    const shared = hub({ one: { token: 'b' }, two: { token: 'b' } }, { b: true });
    expect(shared.replaceable('two')).toBe(true);
  });

  it('counts the dragged pane as another view of the target’s document', () => {
    const documents = hub({ one: { token: 'b' }, two: { token: 'b' } }, { b: true });
    documents.bindings.delete('one');
    expect(documents.replaceable('two',{ pane: 'one' })).toBe(false);
    documents.bindings.set('one', { token: 'b' });
    expect(documents.replaceable('two',{ pane: 'one' })).toBe(true);
  });

  it('keeps a tool pane off the board it is attached to', () => {
    const documents = hub({ board: { token: 'a' }, other: { token: 'a' }, chat: { token: 'a', tool: 'chat', source: 'board' } });
    expect(documents.replaceable('board', { tool: { token: 'a', source: 'board' } })).toBe(false);
    expect(documents.replaceable('other', { tool: { token: 'a', source: 'board' } })).toBe(true);
    expect(documents.replaceable('board', { pane: 'chat' })).toBe(false);
    expect(documents.replaceable('other', { pane: 'chat' })).toBe(true);
  });

  it('keeps a tool pane off the last board pane of its document even when the recorded source is gone', () => {
    const documents = hub({ board: { token: 'a' }, chat: { token: 'a', tool: 'chat', source: 'gone' }, elsewhere: { token: 'b' } });
    expect(documents.replaceable('board', { pane: 'chat' })).toBe(false);
    expect(documents.replaceable('elsewhere', { pane: 'chat' })).toBe(true);
    expect(documents.replaceable('chat', { tool: { token: 'a', source: 'board' } })).toBe(true);
  });

  it('lets a tool replace a version preview of the same document and a board replace a tool pane', () => {
    const snapshot = { token: 'a', id: 1, name: 'v', frame: 1, board: { schemaVersion: 1, boxes: {}, arrows: {} } } as const;
    const documents = hub({ board: { token: 'a' }, version: { token: 'a', snapshot }, chat: { token: 'a', tool: 'chat', source: 'board' } });
    expect(documents.replaceable('version', { tool: { token: 'a', source: 'board' } })).toBe(true);
    expect(documents.replaceable('chat', { pane: 'board' })).toBe(true);
  });

  it('only counts board panes that are placed in the layout', () => {
    const documents = hub({ board: { token: 'a' }, other: { token: 'b' } });
    documents.bindings.set('pending', { token: 'a' });
    expect(documents.ids('a')).toEqual(['board']);
    expect(documents.replaceable('board', { tool: { token: 'a', source: 'x' } })).toBe(false);
  });

  it('release forgets the binding, port and document of the last view only', () => {
    const documents = hub({ one: { token: 'a' }, two: { token: 'a' }, three: { token: 'b' } });
    documents.ports.set('one', { current: null });
    documents.release('one');
    expect(documents.bindings.has('one')).toBe(false);
    expect(documents.ports.has('one')).toBe(false);
    expect(documents.docs.has('a')).toBe(true);
    documents.release('two');
    expect(documents.docs.has('a')).toBe(false);
    expect(documents.docs.has('b')).toBe(true);
    expect(() => documents.release('missing')).not.toThrow();
  });
});
