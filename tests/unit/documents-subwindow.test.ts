import { afterEach, describe, expect, it, vi } from 'vitest';
import { emptyBoard, type Board } from '../../src/shared/board';
import type { EditorCommand, WindowState } from '../../src/shared/ipc';
import { splitPane } from '../../src/shared/pane-layout';
import type { CanvasHandle } from '../../src/renderer/components/Canvas';
import { Documents, paneTitle } from '../../src/renderer/documents';

const inner: Board = {
  schemaVersion: 1, boxes: { same: { x: 40, y: 80, text: 'Inner note' } }, arrows: {},
};
const board: Board = {
  schemaVersion: 1,
  boxes: { same: { x: 0, y: 0, text: 'Outer owner\nDetails', subboard: inner }, other: { x: 10, y: 10, text: 'Other' } },
  arrows: { arrow: { from: 'same', to: 'other' } },
};

function canvas() {
  const editor = {
    load: vi.fn(), syncSubboard: vi.fn(), finish: vi.fn(() => true), isPointerActive: vi.fn(() => false),
    applyHistoryEdit: vi.fn((_next: Board) => true), applyCodexEdit: vi.fn((_next: Board) => true),
  };
  return { editor, port: { current: editor as unknown as CanvasHandle } };
}

function fixture(outer = board) {
  const bridge = { update: vi.fn(), focusPane: vi.fn(), acknowledgeReload: vi.fn(), editorResult: vi.fn() };
  vi.stubGlobal('window', { boards: bridge });
  const hub = new Documents(vi.fn());
  const state: WindowState = {
    token: 'document', sequence: 1, revision: 1, generation: 0, activityVersion: 0, board: outer,
    loadKind: 'initial', filename: 'Board', dirty: false, saving: false, diskIssue: null,
    saveError: null, canUndo: false,
  };
  hub.bind('main', state);
  hub.select('main', ['same']);
  hub.root = splitPane(hub.root, 'main', 'sub', 'right')!;
  hub.bind('sub', state);
  expect(hub.bindSubwindow('sub', 'main')).toBe(true);
  const parent = canvas(), child = canvas();
  hub.ports.set('main', parent.port);
  const unmount = hub.mountSubwindow('sub', 'same', child.port);
  hub.focus('sub');
  const send = (command: EditorCommand) => hub.handleRequest({ ...command, id: 1, token: state.token, expiresAt: Date.now()+1000 });
  return { hub, state, bridge, parent, child, unmount, send };
}

afterEach(() => vi.unstubAllGlobals());

describe('subwindow board routing', () => {
  it('keeps its owner link after selection changes and can open a child scope', () => {
    const nested: Board = {
      ...board,
      boxes: { ...board.boxes, same: { ...board.boxes.same, subboard: {
        schemaVersion: 1, boxes: { child: { x: 2, y: 3, text: 'Child owner' } }, arrows: {},
      } } },
    };
    const { hub } = fixture(nested);
    hub.select('main', ['other']);
    expect(hub.bindings.get('sub')?.ownerPath).toEqual(['same']);
    hub.bind('child', { ...hub.docs.get('document')!.state, sequence: 2 });
    expect(hub.bindSubwindow('child', 'sub', ['same', 'child'])).toBe(true);
    expect(hub.bindings.get('child')?.ownerPath).toEqual(['same', 'child']);
  });

  it('returns selected chat context from its bound whiteboard scope', () => {
    const { hub } = fixture();
    hub.bindings.set('chat', { token: 'document', tool: 'chat', source: 'sub', targetPath: ['same'] });
    hub.select('sub', ['same']);
    hub.focus('chat');
    hub.bindings.get('chat')!.selection = ['same'];
    expect(hub.selectedChatContext()).toMatchObject({ boardPath: ['same'], mentions: [{ label: 'Inner note' }] });
  });

  it('sends text-session markers per update without leaking them into later document edits', () => {
    const { hub, bridge, state } = fixture();
    const edited = { ...board, boxes: { ...board.boxes, other: { ...board.boxes.other, text: 'Live typing' } } };
    hub.commit('main', state.token, edited, 'typing-session');
    expect(bridge.update).toHaveBeenLastCalledWith(expect.objectContaining({
      board: edited, textEdit: { id: 'typing-session', phase: 'update' },
    }));
    expect(hub.live!.local).not.toHaveProperty('textEdit');
    hub.finishTextEdit('main', state.token, 'typing-session');
    expect(bridge.update).toHaveBeenLastCalledWith(expect.objectContaining({
      generation: 1, textEdit: { id: 'typing-session', phase: 'finish' },
    }));
    expect(bridge.update.mock.calls.at(-1)![0]).not.toHaveProperty('board');
    hub.commit('main', state.token, board);
    expect(bridge.update.mock.calls.at(-1)![0]).not.toHaveProperty('textEdit');
  });

  it('sends a subwindow typing marker with its enclosing document and finishes the same session', () => {
    const { hub, bridge, state, child } = fixture();
    expect(hub.commitSubwindow('sub', state.token, 'same', child.port, emptyBoard(), 'inner-typing')).toBe(true);
    expect(bridge.update).toHaveBeenLastCalledWith(expect.objectContaining({
      board: hub.live!.local.board, textEdit: { id: 'inner-typing', phase: 'update' },
    }));
    hub.finishTextEdit('sub', state.token, 'inner-typing');
    expect(bridge.update).toHaveBeenLastCalledWith(expect.objectContaining({
      token: state.token, textEdit: { id: 'inner-typing', phase: 'finish' },
    }));
    expect(hub.live!.local).not.toHaveProperty('textEdit');
  });

  it('publishes only the enclosing board and updates parent metadata without loading either editor', () => {
    const { hub, bridge, parent, child, state } = fixture();
    expect(hub.ids(state.token)).toEqual(['main']);
    expect(hub.editor()).toBe(child.port.current);
    expect(bridge.focusPane).toHaveBeenLastCalledWith('sub');
    expect(child.editor.load).toHaveBeenCalledWith(inner, true);
    expect(hub.commitSubwindow('sub', state.token, 'same', child.port, emptyBoard())).toBe(true);
    const next = hub.live!.local.board;
    expect(next.boxes.same).toEqual({ x: 0, y: 0, text: 'Outer owner\nDetails' });
    expect(next.boxes.other).toBe(board.boxes.other);
    expect(next.arrows).toBe(board.arrows);
    expect(bridge.update).toHaveBeenCalledOnce();
    expect(bridge.update).toHaveBeenCalledWith(expect.objectContaining({ board: next, generation: 1 }));
    expect(parent.editor.syncSubboard).toHaveBeenCalledWith('same', undefined, next);
    expect(parent.editor.load).not.toHaveBeenCalled();
    expect(child.editor.load).toHaveBeenCalledTimes(1);
    hub.commit('sub', state.token, inner);
    expect(hub.live!.local.board).toBe(next);
  });

  it('syncs edits between child panes and keeps the remaining view editable after closing either pane', () => {
    const { hub, state, child } = fixture();
    hub.root = splitPane(hub.root, 'sub', 'second', 'bottom')!;
    hub.bind('second', state);
    expect(hub.bindSubwindow('second', 'main', ['same'])).toBe(true);
    const second = canvas();
    hub.mountSubwindow('second', ['same'], second.port);
    expect(second.editor.load).toHaveBeenCalledWith(inner, true);

    const edit = (text: string): Board => ({
      ...inner, boxes: { same: { ...inner.boxes.same, text } },
    });
    const firstEdit = edit('Edited in the second pane');
    expect(hub.commitSubwindow('second', state.token, ['same'], second.port, firstEdit)).toBe(true);
    expect(child.editor.load).toHaveBeenLastCalledWith(firstEdit, false);

    const secondEdit = edit('Edited in the first pane');
    expect(hub.commitSubwindow('sub', state.token, ['same'], child.port, secondEdit)).toBe(true);
    expect(second.editor.load).toHaveBeenLastCalledWith(secondEdit, false);
    hub.remove('sub');
    expect(hub.editor('sub')).toBeNull();
    expect(hub.editor('second')).toBe(second.port.current);

    const lastEdit = edit('Still editable after closing the first pane');
    expect(hub.commitSubwindow('second', state.token, ['same'], second.port, lastEdit)).toBe(true);
    expect(hub.docs.get(state.token)?.local.board.boxes.same.subboard).toEqual(lastEdit);
  });

  it('routes history and Codex requests to the real board, and only reloads changed subboard data', () => {
    const { hub, bridge, parent, child, state, send } = fixture();
    const renamed = structuredClone(board);
    renamed.boxes.same.text = 'Renamed owner';
    parent.editor.applyCodexEdit.mockImplementation(next => {
      hub.commit('main', state.token, next);
      return true;
    });
    send({ action: 'apply-codex', path: [], revision: 1, generation: 0, board: renamed });
    expect(parent.editor.applyCodexEdit).toHaveBeenCalledWith(renamed);
    expect(child.editor.applyCodexEdit).not.toHaveBeenCalled();
    expect(child.editor.load).toHaveBeenCalledTimes(1);
    expect(paneTitle(hub.bindings.get('sub')!, state, hub.live!.local.board)).toBe('Board/"Renamed owner"');

    child.editor.applyHistoryEdit.mockImplementation(next => hub.commitSubwindow('sub', state.token, 'same', child.port, next));
    send({ action: 'apply-history', path: ['same'], revision: 1, generation: 1, board: emptyBoard() });
    expect(child.editor.applyHistoryEdit).toHaveBeenCalledWith(emptyBoard());
    expect(parent.editor.applyHistoryEdit).not.toHaveBeenCalled();
    expect(hub.live!.local.board.boxes.same).toMatchObject({ text: 'Renamed owner' });
    expect(hub.live!.local.board.boxes.same.subboard).toBeUndefined();
    expect(child.editor.load).toHaveBeenCalledTimes(1);
    expect(bridge.editorResult).toHaveBeenLastCalledWith({ id: 1, token: state.token, allowed: true });
  });

  it('never labels a local edit as based on an external version the active editor declined', () => {
    const { hub, state, bridge } = fixture();
    hub.activity('main', state.token, true);
    hub.receive({ ...state, sequence: 2, revision: 2, loadKind: 'external', board: emptyBoard() });
    expect(bridge.acknowledgeReload).toHaveBeenCalledWith(expect.objectContaining({ accepted: false, revision: 2 }));
    hub.commit('main', state.token, { ...board, boxes: { ...board.boxes, note: { x: 1, y: 2, text: 'Local' } } });
    expect(bridge.update).toHaveBeenLastCalledWith(expect.objectContaining({ revision: state.revision }));
  });

  it('keeps editing the original file when main confirms it restored the declined board', () => {
    const { hub, state, bridge, parent } = fixture();
    hub.activity('main', state.token, true);
    const offer = { ...state, sequence: 2, revision: 2, loadKind: 'external' as const, board: emptyBoard() };
    hub.receive(offer);
    hub.receive({ ...offer, sequence: 3, board, diskIssue: { kind: 'conflict', message: 'Local edit in progress' } });
    expect(parent.editor.load).not.toHaveBeenCalled();
    hub.commit('main', state.token, { ...board, boxes: { ...board.boxes, note: { x: 1, y: 2, text: 'Local' } } });
    expect(bridge.update).toHaveBeenLastCalledWith(expect.objectContaining({ revision: offer.revision }));
  });

  it('catches up when an active editor finishes after another window already accepted the reload', () => {
    const { hub, state, parent } = fixture();
    hub.activity('main', state.token, true);
    hub.receive({ ...state, sequence: 2, revision: 2, loadKind: 'external', board: emptyBoard() });
    expect(parent.editor.load).not.toHaveBeenCalled();
    hub.activity('main', state.token, false);
    expect(parent.editor.load).toHaveBeenCalledWith(emptyBoard(), false);
  });

  it('restores a declined external offer to the idle window even at the same generation', () => {
    const { hub, state, parent } = fixture();
    const offer = { ...state, sequence: 2, revision: 2, loadKind: 'external' as const, board: emptyBoard() };
    hub.receive(offer);
    hub.receive({ ...offer, sequence: 3, board, diskIssue: { kind: 'conflict', message: 'Local edit in progress' } });
    expect(parent.editor.load).toHaveBeenLastCalledWith(board, false);
  });

  it('loads external contents through the appropriate ports and keeps a deleted owner pane independent', () => {
    const { hub, state, parent, child } = fixture();
    const rewritten = structuredClone(board);
    rewritten.boxes.same.subboard!.boxes.same.text = 'From disk';
    hub.receive({ ...state, sequence: 2, revision: 2, loadKind: 'external', board: rewritten });
    expect(parent.editor.load).toHaveBeenCalledWith(rewritten, false);
    expect(child.editor.load).toHaveBeenLastCalledWith(rewritten.boxes.same.subboard, false);
    const removed = { ...board, boxes: { other: board.boxes.other }, arrows: {} };
    hub.receive({ ...state, sequence: 3, revision: 3, loadKind: 'external', board: removed });
    expect(hub.bindings.get('sub')?.ownerPath).toEqual(['same']);
    expect(hub.editor('sub')).toBe(child.port.current);
    expect(child.editor.load).toHaveBeenLastCalledWith(emptyBoard(), false);
  });

  it('applies scoped drafts through a detached canvas and reattaches its edited contents on root undo', () => {
    const { hub, state, child, parent, send, bridge } = fixture();
    const removed = { ...board, boxes: { other: board.boxes.other }, arrows: {} };
    hub.commit('main', state.token, removed);
    expect(hub.live!.local.board.detached?.same.subboard).toBe(inner);
    expect(child.editor.load).toHaveBeenCalledTimes(1);
    const edited = { ...inner, boxes: { same: { ...inner.boxes.same, text: 'Edited after deletion' } } };
    child.editor.applyCodexEdit.mockImplementation(next => hub.commitSubwindow('sub', state.token, 'same', child.port, next));
    send({ action: 'apply-codex', path: ['same'], revision: 1, generation: 1, board: edited });
    expect(child.editor.applyCodexEdit).toHaveBeenCalledWith(edited);
    expect(parent.editor.applyCodexEdit).not.toHaveBeenCalled();
    expect(bridge.editorResult).toHaveBeenLastCalledWith(expect.objectContaining({ allowed: true }));
    parent.editor.applyHistoryEdit.mockImplementation(next => {
      hub.commit('main', state.token, next);
      return true;
    });
    send({ action: 'apply-history', path: [], revision: 1, generation: 2, board });
    expect(hub.live!.local.board.boxes.same.subboard).toBe(edited);
    expect(hub.live!.local.board.detached).toBeUndefined();
  });

  it('retains the label and edit target for an open empty child after owner deletion', () => {
    const { subboard: _empty, ...owner } = board.boxes.same;
    const { hub, state, child } = fixture({ ...board, boxes: { ...board.boxes, same: owner } });
    const removed = { ...board, boxes: { other: board.boxes.other }, arrows: {} };
    hub.commit('main', state.token, removed);
    const pane = hub.bindings.get('sub')!;
    expect(paneTitle(pane, state, hub.live!.local.board)).toBe('Board/"Outer owner"');
    expect(hub.live!.local.board.detached?.same.subboard).toEqual(emptyBoard());
    expect(hub.commitSubwindow('sub', state.token, 'same', child.port, inner)).toBe(true);
    expect(hub.live!.local.board.detached?.same.subboard).toBe(inner);
  });

  it('keeps each pane’s graph selection in its own scope', () => {
    const { hub } = fixture();
    hub.bindings.set('root-graph', { token: 'document', tool: 'graph', source: 'main', targetPath: [], selection: ['other'] });
    hub.bindings.set('child-graph', { token: 'document', tool: 'graph', source: 'sub', targetPath: ['same'] });
    hub.select('sub', ['same']);
    expect(hub.bindings.get('child-graph')?.selection).toEqual(['same']);
    expect(hub.bindings.get('root-graph')?.selection).toEqual(['other']);
  });

  it('finishes subwindow edits on document requests and rejects switching away mid-edit', () => {
    const { hub, state, bridge, child, send, unmount } = fixture();
    hub.subwindowActivity('sub', state.token, child.port, true);
    hub.select('main', ['other']);
    expect(hub.bindings.get('sub')?.owner).toBe('same');
    send({ action: 'apply-history', path: [], revision: 1, generation: 0, board });
    expect(bridge.editorResult).toHaveBeenLastCalledWith(expect.objectContaining({ allowed: false }));
    child.editor.isPointerActive.mockReturnValue(true);
    send({ action: 'allow-use-disk' });
    expect(bridge.editorResult).toHaveBeenLastCalledWith(expect.objectContaining({ allowed: false }));
    child.editor.finish.mockImplementation(() => {
      hub.subwindowActivity('sub', state.token, child.port, false);
      return true;
    });
    send({ action: 'finish' });
    expect(child.editor.finish).toHaveBeenCalledOnce();
    expect(bridge.editorResult).toHaveBeenLastCalledWith(expect.objectContaining({ allowed: true }));
    expect(hub.bindings.get('sub')?.owner).toBe('same');
    hub.select('main', ['same']);
    const reopened = canvas();
    hub.mountSubwindow('sub', 'same', reopened.port);
    unmount?.();
    expect(hub.commitSubwindow('sub', state.token, 'same', child.port, emptyBoard())).toBe(false);
    expect(hub.editor('sub')).toBe(reopened.port.current);
    expect(hub.live?.local.board).toBe(board);
  });

  it('keeps its owner across selection changes and lets its board view survive replacement', () => {
    const { hub, state } = fixture();
    for (const ids of [[], ['same', 'other'], ['arrow']]) {
      hub.select('main', ids);
      expect(hub.bindings.get('sub')?.owner).toBe('same');
    }
    expect(paneTitle(hub.bindings.get('sub')!, state)).toBe('Board/"Outer owner"');
    expect(hub.subwindowForSource('main')).toBe('sub');
    expect(hub.replaceable('main', { pane: 'sub' })).toBe(false);
    hub.docs.get(state.token)!.state = { ...state, dirty: true };
    expect(hub.replaceable('main')).toBe(true);
  });

  it('keeps a subwindow bound to its original source and owner after selection changes', () => {
    const { hub, state, child } = fixture();
    hub.root = splitPane(hub.root, 'main', 'second', 'bottom')!;
    hub.bind('second', state);
    hub.bind('unrelated', { ...state, token: 'other-document' });

    hub.subwindowActivity('sub', state.token, child.port, true);
    hub.select('second', ['other']);
    expect(hub.subwindowForSource('main')).toBe('sub');
    expect(hub.subwindowForSource('second')).toBeUndefined();
    expect(hub.bindings.get('sub')?.owner).toBe('same');
    expect(hub.editor('sub')).toBe(child.port.current);

    hub.subwindowActivity('sub', state.token, child.port, false);
    expect(hub.bindings.get('sub')?.owner).toBe('same');
    hub.select('unrelated', ['same']);
    expect(hub.bindings.get('sub')?.owner).toBe('same');
    expect(hub.subwindowForSource('second')).toBeUndefined();

    hub.select('main', ['arrow']);
    expect(hub.bindings.get('sub')?.owner).toBe('same');
    hub.select('main', ['same']);
    expect(hub.bindings.get('sub')?.owner).toBe('same');
    expect(hub.subwindowForSource('main')).toBe('sub');
  });
});
