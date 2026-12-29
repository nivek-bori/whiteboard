import { afterEach, expect, it, vi } from 'vitest';
import { Documents } from '../../src/renderer/documents';
import type { CanvasHandle } from '../../src/renderer/components/Canvas';
import { emptyBoard } from '../../src/shared/board';
import type { WindowState } from '../../src/shared/ipc';
import { firstPane, splitPane } from '../../src/shared/pane-layout';

afterEach(() => vi.unstubAllGlobals());

it('applies accepted AI edits through the chat source view while history follows the active view', () => {
  const result = vi.fn();
  vi.stubGlobal('window', { boards: { editorResult: result } });
  const state: WindowState = {
    token: 'doc', sequence: 1, revision: 0, generation: 0, activityVersion: 0, board: emptyBoard(),
    loadKind: 'initial', filename: null, dirty: false, saving: false, diskIssue: null,
    saveError: null, canUndo: false,
  };
  const hub = new Documents(vi.fn());
  hub.restoreWorkspace({ states: [state], versions: [], notices: [], layout: {
    root: splitPane(splitPane(firstPane, 'main', 'second', 'right')!, 'main', 'chat', 'bottom')!, active: 'chat',
    panes: [{ id: 'main', document: 'doc', kind: 'board' }, { id: 'second', document: 'doc', kind: 'board' },
      { id: 'chat', document: 'doc', kind: 'chat', source: 'second' }],
  } });
  const main = { applyCodexEdit: vi.fn(() => true), applyHistoryEdit: vi.fn(() => true) };
  const second = { applyCodexEdit: vi.fn(() => true), applyHistoryEdit: vi.fn(() => true) };
  hub.ports.set('main', { current: main as unknown as CanvasHandle });
  hub.ports.set('second', { current: second as unknown as CanvasHandle });
  const request = { id: 1, token: 'doc', path: [], revision: 0, generation: 0, board: emptyBoard(), expiresAt: Date.now() + 10_000 };
  hub.handleRequest({ ...request, action: 'apply-codex' });
  expect(second.applyCodexEdit).toHaveBeenCalledOnce();
  expect(main.applyCodexEdit).not.toHaveBeenCalled();
  expect(result).toHaveBeenLastCalledWith({ id: 1, token: 'doc', allowed: true });
  hub.active = 'main';
  hub.handleRequest({ ...request, id: 2, action: 'apply-codex' });
  expect(second.applyCodexEdit).toHaveBeenCalledOnce();
  expect(main.applyCodexEdit).toHaveBeenCalledOnce();
  hub.handleRequest({ ...request, id: 3, action: 'apply-history' });
  expect(main.applyHistoryEdit).toHaveBeenCalledOnce();
  expect(second.applyHistoryEdit).not.toHaveBeenCalled();
});

it('collects fresh selected objects from the active board or its Chat source', () => {
  const board = emptyBoard();
  board.boxes.a = { x: 0, y: 0, text: 'A long label\nAnother line' };
  board.boxes.b = { x: 0, y: 0, text: 'Target', subboard: {
    ...emptyBoard(), boxes: { nested: { x: 0, y: 0, text: 'Nested box' } },
  } };
  board.arrows.edge = { from: 'a', to: 'b' };
  const state: WindowState = {
    token: 'doc', sequence: 1, revision: 0, generation: 0, activityVersion: 0, board,
    loadKind: 'initial', filename: null, dirty: false, saving: false, diskIssue: null,
    saveError: null, canUndo: false,
  };
  const hub = new Documents(vi.fn());
  hub.restoreWorkspace({ states: [state], versions: [], notices: [], layout: {
    root: splitPane(splitPane(firstPane, 'main', 'second', 'right')!, 'main', 'chat', 'bottom')!, active: 'chat',
    panes: [{ id: 'main', document: 'doc', kind: 'board', selection: ['b'] },
      { id: 'second', document: 'doc', kind: 'board', selection: ['a', 'edge'] },
      { id: 'chat', document: 'doc', kind: 'chat', source: 'second' }],
  } });
  const finish = vi.fn(() => {
    hub.bindings.get('second')!.selection = ['a', 'edge', 'edge', 'nested', 'missing'];
    return true;
  });
  hub.ports.set('second', { current: { finish } as unknown as CanvasHandle });
  hub.ports.set('main', { current: { finish: () => true } as unknown as CanvasHandle });

  const fromChat = hub.selectedChatContext()!;
  expect(finish).toHaveBeenCalledOnce();
  expect(fromChat).toMatchObject({ source: 'second', token: 'doc', mentions: [
    { id: 'a', label: 'A long label' }, { id: 'edge', label: 'A long label → Target' },
  ] });
  expect(new Set(fromChat.mentions.map(mention => mention.token)).size).toBe(2);
  finish.mockReturnValueOnce(false);
  expect(hub.selectedChatContext()).toBeUndefined();
  hub.active = 'main';
  expect(hub.selectedChatContext()?.mentions).toMatchObject([{ id: 'b', label: 'Target' }]);
  hub.bindings.set('main', { token: 'doc', tool: 'subwindow', owner: 'b', selection: ['a'] });
  expect(hub.selectedChatContext()).toBeUndefined();

  hub.insertChatContext('doc', [], fromChat.mentions.slice(0, 1));
  hub.insertChatContext('doc', [], fromChat.mentions.slice(1));
  const queue = hub.chatRecord('doc', [])!.contextInsertions!;
  expect(queue.map(entry => entry.mentions[0].id)).toEqual(['a', 'edge']);
  hub.acknowledgeChatContext('doc', [], queue[1].key);
  expect(queue).toHaveLength(2);
  hub.acknowledgeChatContext('doc', [], queue[0].key);
  expect(queue.map(entry => entry.mentions[0].id)).toEqual(['edge']);
});

it('clears inactive pane selections without losing Chat source context or the local graph projection', () => {
  vi.stubGlobal('window', { boards: { focusPane: vi.fn() } });
  const hub = new Documents(vi.fn());
  const board = emptyBoard();
  board.boxes.a = { x: 0, y: 0, text: 'Selected context' };
  const state: WindowState = {
    token: 'doc', sequence: 1, revision: 0, generation: 0, activityVersion: 0, board,
    loadKind: 'initial', filename: null, dirty: false, saving: false, diskIssue: null,
    saveError: null, canUndo: false,
  };
  hub.bind('main', state);
  hub.bindings.get('main')!.selection = ['a'];
  hub.bindings.set('second', { token: 'doc', selection: ['a'], viewState: { selection: ['a'] } });
  hub.bindings.set('chat', { token: 'doc', tool: 'chat', source: 'main' });
  hub.bindings.set('graph', { token: 'doc', tool: 'graph', source: 'main', selection: ['a'] });
  const main = { clearSelection: vi.fn(), finish: () => true };
  const second = { clearSelection: vi.fn() };
  hub.ports.set('main', { current: main as unknown as CanvasHandle });
  hub.ports.set('second', { current: second as unknown as CanvasHandle });
  hub.focus('chat');
  expect(main.clearSelection).toHaveBeenCalledOnce();
  expect(second.clearSelection).toHaveBeenCalledOnce();
  expect(hub.bindings.get('main')!.selection).toEqual([]);
  expect(hub.bindings.get('second')!.viewState!.selection).toEqual([]);
  expect(hub.bindings.get('graph')!.selection).toEqual(['a']);
  expect(hub.selectedChatContext()?.mentions.map(item => item.id)).toEqual(['a']);
  hub.focus('chat');
  expect(main.clearSelection).toHaveBeenCalledOnce();
  hub.focus('second');
  expect(second.clearSelection).toHaveBeenCalledOnce();
  expect(main.clearSelection).toHaveBeenCalledTimes(2);
});

it('preflights an open subwindow without committing it before the root AI edit', () => {
  const result = vi.fn();
  vi.stubGlobal('window', { boards: { editorResult: result } });
  const child = { ...emptyBoard(), boxes: { nested: { x: 0, y: 0, text: 'Nested' } } };
  const board = { ...emptyBoard(), boxes: { owner: { x: 0, y: 0, text: 'Owner', subboard: child } } };
  const state: WindowState = {
    token: 'doc', sequence: 1, revision: 0, generation: 0, activityVersion: 0, board,
    loadKind: 'initial', filename: null, dirty: false, saving: false, diskIssue: null,
    saveError: null, canUndo: false,
  };
  const hub = new Documents(vi.fn());
  hub.bind('main', state);
  hub.root = splitPane(firstPane, 'main', 'sub', 'right')!;
  hub.bindings.set('sub', { token: 'doc', tool: 'subwindow', source: 'main', owner: 'owner' });
  const root = { canApplyCodexEdit: vi.fn(() => true), applyCodexEdit: vi.fn(() => true) };
  const nested = { canApplyCodexEdit: vi.fn(() => false), applyCodexEdit: vi.fn() };
  hub.ports.set('main', { current: root as unknown as CanvasHandle });
  hub.ports.set('sub', { current: nested as unknown as CanvasHandle });
  const request = { id: 1, token: 'doc', path: [], action: 'apply-codex' as const, revision: 0, generation: 0, board, expiresAt: Date.now() + 10_000 };
  hub.handleRequest(request);
  expect(nested.canApplyCodexEdit).toHaveBeenCalledWith(child);
  expect(result).toHaveBeenLastCalledWith({ id: 1, token: 'doc', allowed: false });
  expect(root.applyCodexEdit).not.toHaveBeenCalled();
  nested.canApplyCodexEdit.mockReturnValue(true);
  hub.handleRequest({ ...request, id: 2 });
  expect(result).toHaveBeenLastCalledWith({ id: 2, token: 'doc', allowed: true });
  expect(root.applyCodexEdit).toHaveBeenCalledOnce();
  expect(nested.applyCodexEdit).not.toHaveBeenCalled();
});

it('rejects schema downgrades before an editor replacement or external reload can publish', () => {
  const editorResult = vi.fn();
  const acknowledgeReload = vi.fn();
  const update = vi.fn();
  vi.stubGlobal('window', { boards: { editorResult, acknowledgeReload, update } });
  const activeBoard = emptyBoard(2);
  activeBoard.boxes.a = { x: 0, y: 0, text: 'A' };
  const state: WindowState = {
    token: 'doc', sequence: 1, revision: 0, generation: 0, activityVersion: 0, board: activeBoard,
    loadKind: 'initial', filename: null, dirty: false, saving: false, diskIssue: null,
    saveError: null, canUndo: false,
  };
  const hub = new Documents(vi.fn());
  hub.bind('main', state);
  const editor = { applyCodexEdit: vi.fn(), applyHistoryEdit: vi.fn(), load: vi.fn() };
  hub.ports.set('main', { current: editor as unknown as CanvasHandle });
  const legacy = emptyBoard(1);
  const request = { id: 1, token: 'doc', path: [], revision: 0, generation: 0, board: legacy, expiresAt: Date.now() + 10_000 };
  hub.handleRequest({ ...request, action: 'apply-codex' });
  expect(editorResult).toHaveBeenLastCalledWith({ id: 1, token: 'doc', allowed: false });
  hub.handleRequest({ ...request, id: 2, action: 'apply-history' });
  expect(editorResult).toHaveBeenLastCalledWith({ id: 2, token: 'doc', allowed: false });
  hub.commit('main', 'doc', legacy);
  hub.receive({ ...state, sequence: 2, revision: 1, loadKind: 'external', board: legacy });
  expect(acknowledgeReload).toHaveBeenCalledWith(expect.objectContaining({ accepted: false, board: activeBoard }));
  expect(hub.live?.local.board).toBe(activeBoard);
  expect(hub.live?.state.board).toBe(activeBoard);
  expect(update).not.toHaveBeenCalled();
  expect(editor.applyCodexEdit).not.toHaveBeenCalled();
  expect(editor.applyHistoryEdit).not.toHaveBeenCalled();
  expect(editor.load).not.toHaveBeenCalled();
});
