import { expect, it, vi } from 'vitest';
import { Documents } from '../../src/renderer/documents';
import type { CanvasHandle } from '../../src/renderer/components/Canvas';
import { emptyBoard } from '../../src/shared/board';
import type { WindowState } from '../../src/shared/ipc';
import { firstPane, splitPane } from '../../src/shared/pane-layout';

it('hydrates separate canvas and tool state on one document and captures each live pane', () => {
  const inner = { ...emptyBoard(), boxes: { note: { x: 0, y: 0, text: 'Inner note' } } };
  const board = { ...emptyBoard(), boxes: { owner: { x: 0, y: 0, text: 'Owner', subboard: inner } } };
  const state: WindowState = {
    token: 'document', sequence: 1, revision: 0, generation: 0, activityVersion: 0, board,
    loadKind: 'initial', filename: null, dirty: true, saving: false, diskIssue: null,
    saveError: null, canUndo: false,
  };
  const root = splitPane(splitPane(firstPane, 'main', 'sub', 'right')!, 'main', 'graph', 'bottom')!;
  const hub = new Documents(vi.fn());
  const camera = { x: 118, y: 31, scale: .73 };
  const hiddenChat = { branches: [[]], branch: 0, message: 'Unsent text in hidden chat' };
  const legacy = { chats: [{ document: 'document', state: hiddenChat }] };
  hub.restoreWorkspace({
    layout: { root, active: 'sub', panes: [
      { id: 'main', document: 'document', kind: 'board', camera, selection: ['deleted', 'owner'] },
      { id: 'graph', document: 'document', kind: 'graph', source: 'main', selection: ['owner'] },
      { id: 'sub', document: 'document', kind: 'subwindow', source: 'main', owner: 'owner', selection: ['note'] },
    ], ...legacy },
    states: [state], versions: [], notices: [],
  });
  function canvas(selection: readonly string[]) {
    const handle = {
      load: vi.fn(), focus: vi.fn(), restoreViewState: vi.fn(), getViewState: () => ({ camera, selection }),
    };
    return { handle, port: { current: handle as unknown as CanvasHandle } };
  }
  const main = canvas(['owner']), sub = canvas(['note']);
  hub.mountBoard('main', main.port);
  hub.mountSubwindow('sub', 'owner', sub.port);
  expect(main.handle.load).toHaveBeenCalledWith(board, true);
  expect(main.handle.restoreViewState).toHaveBeenCalledWith({ camera, selection: ['owner'] });
  expect(sub.handle.load).toHaveBeenCalledWith(inner, true);
  expect(sub.handle.restoreViewState).toHaveBeenCalledWith({ camera: undefined, selection: ['note'] });
  const graph = { focus: vi.fn(), restoreViewState: vi.fn(), getViewState: () => ({ camera: { x: .4, y: .5, scale: 2 } }) };
  hub.restorePaneView('graph', graph);
  hub.restorePaneView('graph', graph);
  expect(graph.restoreViewState).toHaveBeenCalledExactlyOnceWith({ camera: undefined, selection: ['owner'] });
  expect(hub.docs.size).toBe(1);
  expect(hub.captureWorkspace(new Map([['graph', graph]]))).toMatchObject({
    root, active: 'sub', panes: [
      { id: 'main', camera, selection: ['owner'] },
      { id: 'graph', kind: 'graph', source: 'main', camera: { x: .4, y: .5, scale: 2 }, selection: ['owner'] },
      { id: 'sub', kind: 'subwindow', owner: 'owner', camera, selection: ['note'] },
    ],
  });
  expect(hub.chatRecord('document', [])).toBeUndefined();
  const doc = hub.ensureChat('document', []);
  doc.savedChat = hiddenChat;
  doc.captureChat = vi.fn(() => ({ ...hiddenChat, message: 'Latest composer text' }));
  expect(hub.captureWorkspace(new Map())).not.toHaveProperty('chats');
  expect(doc.captureChat).not.toHaveBeenCalled();
  expect(doc.savedChat).toBe(hiddenChat);
});

it('keeps child chat state after its source closes without adopting the root canvas', () => {
  const board = emptyBoard();
  const child = emptyBoard();
  child.boxes.note = { x: 0, y: 0, text: 'Child context' };
  board.boxes.note = { x: 0, y: 0, text: 'Root context' };
  board.boxes.owner = { x: 0, y: 0, text: 'Owner', subboard: child };
  const state: WindowState = {
    token: 'document', sequence: 1, revision: 0, generation: 0, activityVersion: 0, board,
    loadKind: 'initial', filename: 'Chat study.whiteboard', dirty: false, saving: false, diskIssue: null,
    saveError: null, canUndo: false,
  };
  const root = splitPane(splitPane(splitPane(firstPane, 'main', 'child', 'right')!,
    'main', 'chat-root', 'bottom')!, 'child', 'chat-child', 'bottom')!;
  const hub = new Documents(vi.fn());
  hub.restoreWorkspace({
    layout: { root, active: 'main', panes: [
      { id: 'main', document: 'document', kind: 'board' },
      { id: 'child', document: 'document', kind: 'subwindow', ownerPath: ['owner'] },
      { id: 'chat-root', document: 'document', kind: 'chat' },
      { id: 'chat-child', document: 'document', kind: 'chat', targetPath: ['owner'], source: 'main', selection: ['note'] },
    ] },
    states: [state], versions: [], notices: [],
  });
  expect(hub.chatId(state.token, [])).toBe('chat-root');
  expect(hub.chatId(state.token, ['owner'])).toBe('chat-child');
  expect(hub.chatSource(state.token, ['owner'])).toBe('child');
  const rootChat = hub.chatRecord(state.token, [])!;
  const childChat = hub.chatRecord(state.token, ['owner'])!;
  childChat.savedChat = { branches: [[]], branch: 0, message: 'Child composer' };
  hub.release('child');
  hub.active = 'chat-child';
  expect(hub.chatSource(state.token, ['owner'])).toBeUndefined();
  const context = hub.selectedChatContext()!;
  expect(context.mentions).toMatchObject([{ id: 'note', label: 'Child context' }]);
  hub.insertChatContext(state.token, ['owner'], context.mentions);
  expect(rootChat.contextInsertions).toBeUndefined();
  expect(childChat.contextInsertions).toHaveLength(1);
  hub.release('chat-child');
  expect(hub.ensureChat(state.token, ['owner'])).toBe(childChat);
  expect(childChat.savedChat.message).toBe('Child composer');
});

it('captures and exits a historical preview with the original detached child scope', () => {
  vi.stubGlobal('window', { boards: { focusPane: vi.fn() } });
  try {
    const child = { ...emptyBoard(), boxes: { note: { x: 0, y: 0, text: 'Current child' } } };
    const board = { ...emptyBoard(), detached: { owner: { x: 0, y: 0, text: 'Owner', subboard: child } } };
    const state: WindowState = {
      token: 'document', sequence: 1, revision: 0, generation: 0, activityVersion: 0, board,
      loadKind: 'initial', filename: null, dirty: false, saving: false, diskIssue: null,
      saveError: null, canUndo: false,
    };
    const hub = new Documents(vi.fn());
    const preview = { ...emptyBoard(), boxes: { note: { x: 0, y: 0, text: 'Earlier child' } } };
    const version = { id: 1, frame: 1 };
    hub.restoreWorkspace({
      states: [state], versions: [{ pane: 'main', name: 'Earlier', board: preview }], notices: [],
      layout: { root: firstPane, active: 'main', panes: [
        { id: 'main', document: state.token, kind: 'version', ownerPath: ['owner'], version },
      ] },
    });
    expect(hub.bindings.get('main')?.snapshot).toMatchObject({ board: preview, ownerPath: ['owner'] });
    expect(hub.captureWorkspace(new Map()).panes).toMatchObject([{ kind: 'version', ownerPath: ['owner'], version }]);
    hub.showBoard('main');
    const handle = { load: vi.fn() };
    hub.mountSubwindow('main', ['owner'], { current: handle as unknown as CanvasHandle });
    expect(handle.load).toHaveBeenCalledWith(child, true);
    expect(hub.captureWorkspace(new Map()).panes).toMatchObject([{ kind: 'subwindow', ownerPath: ['owner'] }]);
  } finally {
    vi.unstubAllGlobals();
  }
});
