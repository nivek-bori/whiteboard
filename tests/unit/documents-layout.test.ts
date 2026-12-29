import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ActiveBoard } from '../../src/shared/board';
import type { EditorTransactionAck, EditorTransactionRequest, WindowState } from '../../src/shared/ipc';
import { splitPane } from '../../src/shared/pane-layout';
import { boardAtPath } from '../../src/shared/subboard';
import type { CanvasHandle } from '../../src/renderer/components/Canvas';
import { Documents } from '../../src/renderer/documents';
import type { LayoutFrame, LayoutRuntime } from '../../src/renderer/editor/layout-runtime';

const child: ActiveBoard = { schemaVersion: 2, boxes: { note: { x: 1, y: 2, text: 'Child' } }, arrows: {} };
const board: ActiveBoard = { schemaVersion: 2, boxes: {
  owner: { x: 0, y: 0, text: 'Owner', subboard: child },
  note: { x: 100, y: 100, text: 'Root' },
}, arrows: {} };

function canvas() {
  let runtime!: LayoutRuntime;
  const editor = {
    attachLayout: vi.fn((value: LayoutRuntime) => { runtime = value; }),
    publishPose: vi.fn((_frame: LayoutFrame) => {}),
    syncCommitted: vi.fn(), endLayoutCapture: vi.fn(),
    load: vi.fn(), finish: vi.fn((_reason?: string) => true), waitForLayoutGesture: vi.fn(),
  };
  return { editor, port: { current: editor as unknown as CanvasHandle }, get runtime() { return runtime; } };
}

function text(board: ActiveBoard, value: string): ActiveBoard {
  return { ...board, boxes: { ...board.boxes, note: { ...board.boxes.note, text: value } } };
}

function fixture(managed = true) {
  let generation = 0;
  let revision = 1;
  const requests: EditorTransactionRequest[] = [];
  const acknowledge = (req: EditorTransactionRequest): EditorTransactionAck => {
    requests.push(req);
    expect(req.expected).toEqual({ revision, generation });
    if (req.kind === 'action' || req.kind === 'layoutPose') generation++;
    const head = { revision, generation };
    const save = { head, token: req.token, checkpointId: String(requests.length) };
    const base = { requestId: req.requestId, status: 'accepted' as const, head, save };
    if (req.kind === 'action') return {
      ...base, kind: 'action', changed: true, ...(req.layout && {
        binding: { ...req.layout, path: req.path, track: JSON.stringify(req.path), frame: generation },
      }),
    };
    if (req.kind === 'layoutPose') return { ...base, kind: req.kind, binding: req.binding, sequence: req.sequence, changed: true };
    if (req.kind === 'layoutSeal') return { ...base, kind: req.kind, layout: req.layout, path: req.path, sequence: req.sequence };
    return { ...base, kind: req.kind };
  };
  const bridge = {
    update: vi.fn(), focusPane: vi.fn(), editorResult: vi.fn(), acknowledgeReload: vi.fn(),
    transact: vi.fn(async (req: EditorTransactionRequest) => acknowledge(req)),
    awaitDurability: vi.fn(async ({ target }) => ({ status: 'durable', target })),
  };
  vi.stubGlobal('window', { boards: bridge });
  vi.stubGlobal('requestAnimationFrame', vi.fn(() => 17));
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  const hub = new Documents(vi.fn());
  const state: WindowState = {
    token: 'doc', board, revision, generation, activityVersion: 0, sequence: 1, loadKind: 'initial',
    filename: 'Example', dirty: false, saving: false, diskIssue: null, saveError: null, canUndo: false,
    ...(managed && { managedLayout: true }),
  };
  hub.bind('main', state);
  const main = canvas();
  hub.mountBoard('main', main.port);
  const finish = (reason: 'save' | 'save-copy' | 'history' = 'save') => hub.handleRequest({
    action: 'finish', reason, token: state.token, id: 8, expiresAt: Date.now() + 5000,
  });
  return { hub, state, bridge, main, finish, requests, acknowledge, external() { return ++revision; } };
}

afterEach(() => vi.unstubAllGlobals());

describe('managed document layout wiring', () => {
  it('leaves schema 2 inactive without advertised management', () => {
    const { hub, state, main, bridge } = fixture(false);
    hub.commit('main', state.token, text(board, 'Legacy v2 model action'));
    expect(main.editor.attachLayout).not.toHaveBeenCalled();
    expect(bridge.transact).not.toHaveBeenCalled();
    expect(bridge.update).toHaveBeenCalledOnce();
  });

  it('shares exact pose and cancellation across duplicate panes without reloading either', async () => {
    const { hub, state, main, bridge } = fixture();
    const duplicate = canvas();
    hub.root = splitPane(hub.root, 'main', 'duplicate', 'right')!;
    hub.bind('duplicate', state);
    const unmount = hub.mountBoard('duplicate', duplicate.port)!;
    expect(duplicate.runtime).toBe(main.runtime);
    const initial = duplicate.editor.publishPose.mock.lastCall![0];
    expect(main.runtime.begin('main', ['note'])).toBe(true);
    expect(main.runtime.pin('main', { note: { x: 137.25, y: 72.5 } })).toBe(true);
    expect(duplicate.editor.publishPose.mock.lastCall![0].positions.note).toEqual({ x: 137.25, y: 72.5 });
    unmount();
    expect(main.runtime.status).toBe('held');
    expect(main.runtime.cancel('main')).toBe(true);
    expect(main.editor.publishPose.mock.lastCall![0]).toEqual(initial);
    expect(main.editor.load).toHaveBeenCalledOnce();
    expect(duplicate.editor.load).toHaveBeenCalledOnce();
    expect(bridge.transact).not.toHaveBeenCalled();
  });

  it('keeps queued native values and scoped boards separate across an outstanding acceptance', async () => {
    const { hub, state, main, bridge, finish, requests, acknowledge } = fixture();
    const sub = canvas();
    const childPath = ['owner'];
    hub.root = splitPane(hub.root, 'main', 'sub', 'right')!;
    hub.bind('sub', state);
    expect(hub.bindSubwindow('sub', 'main', childPath)).toBe(true);
    hub.mountSubwindow('sub', childPath, sub.port);
    let allow!: () => void;
    const waiting = new Promise<void>(resolve => { allow = resolve; });
    bridge.transact.mockImplementationOnce(async req => {
      await waiting;
      return acknowledge(req);
    });
    const first = text(board, 'R');
    const second = text(first, 'Re');
    hub.commit('main', state.token, first, 'native', board);
    await vi.waitFor(() => expect(bridge.transact).toHaveBeenCalledOnce());
    hub.commit('main', state.token, second, 'native', first);
    hub.finishTextEdit('main', state.token, 'native');
    hub.commitSubwindow('sub', state.token, childPath, sub.port, text(child, 'Nested'), undefined, child);
    expect(hub.live?.local.board.boxes.note.text).toBe('Re');
    expect(hub.live?.local.generation).toBe(0);
    allow();
    await finish();
    const actions = requests.filter(request => request.kind === 'action');
    expect(actions.map(request => [request.path, request.expected.generation, request.board.boxes.note.text])).toEqual([
      [[], 0, 'R'], [[], 1, 'Re'], [childPath, 2, 'Nested'],
    ]);
    expect(requests.filter(request => request.kind === 'textFinish')).toHaveLength(1);
    expect(boardAtPath(hub.live!.local.board, childPath).boxes.note.text).toBe('Nested');
    expect(hub.live?.local.board.boxes.note.text).toBe('Re');
    expect(bridge.editorResult).toHaveBeenCalledWith(expect.objectContaining({ allowed: true }));
    expect(main.editor.load).toHaveBeenCalledOnce();
    expect(sub.editor.load).toHaveBeenCalledOnce();
    expect(bridge.update).not.toHaveBeenCalled();
  });

  it('preserves live and detached owner subboards when sending a managed topology action', async () => {
    const { hub, state, finish, requests } = fixture();
    const nested: ActiveBoard = { ...child, boxes: { note: { ...child.boxes.note, subboard: child } } };
    const inserted: ActiveBoard = {
      ...board,
      boxes: { ...board.boxes, pasted: { x: 220, y: 10, width: 92, text: 'Pasted', subboard: nested } },
      detached: { retained: { x: 300, y: 10, text: 'Retained', subboard: child } },
    };
    hub.commit('main', state.token, inserted, undefined, board);
    await finish();
    const action = requests.find(request => request.kind === 'action');
    expect(action?.layout).toBeDefined();
    expect(action?.board.boxes.pasted).toEqual(inserted.boxes.pasted);
    expect(action?.board.detached).toEqual(inserted.detached);
    expect(boardAtPath(hub.live!.local.board, ['pasted', 'note'])).toEqual(child);
    expect(boardAtPath(hub.live!.local.board, ['retained'])).toEqual(child);
  });

  it('pins the first native text node while topology settlement moves its neighbor', async () => {
    const { hub, state, main, bridge, finish, requests } = fixture();
    const typed: ActiveBoard = { ...board, boxes: { ...board.boxes, typed: { x: 10, y: 0, text: 'First input' } } };
    hub.commit('main', state.token, typed, 'new-text', board, new Map([['typed', { w: 40, h: 24 }]]));
    await vi.waitFor(() => expect(bridge.transact).toHaveBeenCalledOnce());
    main.runtime.advance(1 / 120);
    const frame = main.editor.publishPose.mock.lastCall![0];
    expect(frame.positions.typed).toEqual({ x: 10, y: 0 });
    expect(frame.positions.owner).not.toEqual({ x: 0, y: 0 });
    await finish();
    const action = requests.find(request => request.kind === 'action');
    expect(action?.textEdit).toEqual({ id: 'new-text', phase: 'update' });
    expect(hub.live!.local.board.boxes.typed).toEqual(typed.boxes.typed);
  });

  it('keeps a newer external notification and rebases queued typing after rejecting it', async () => {
    const { hub, state, main, bridge, finish, requests, acknowledge, external } = fixture();
    let deliver!: () => void;
    const delayed = new Promise<void>(resolve => { deliver = resolve; });
    bridge.transact.mockImplementationOnce(async req => {
      const ack = acknowledge(req);
      await delayed;
      return ack;
    });
    const first = text(board, 'R');
    const second = text(first, 'Re');
    hub.commit('main', state.token, first, 'native', board);
    await vi.waitFor(() => expect(bridge.transact).toHaveBeenCalledOnce());
    hub.commit('main', state.token, second, 'native', first);
    hub.receive({ ...state, sequence: 2, revision: external(), generation: 1, loadKind: 'external', board: text(board, 'Disk') });
    deliver();
    await finish();
    expect(requests.filter(request => request.kind === 'reloadResolution')).toEqual([
      expect.objectContaining({ acceptExternal: false, expected: { revision: 2, generation: 1 } }),
    ]);
    expect(requests.filter(request => request.kind === 'action').map(request => request.board.boxes.note.text)).toEqual(['R', 'Re']);
    expect(hub.live?.local).toMatchObject({ revision: 2, generation: 2, board: { boxes: { note: { text: 'Re' } } } });
    expect(main.editor.load).toHaveBeenCalledOnce();
    expect(bridge.acknowledgeReload).not.toHaveBeenCalled();
    expect(bridge.editorResult).toHaveBeenCalledWith(expect.objectContaining({ allowed: true }));
  });

  it('seals Save As while held without awaiting durability at the old destination', async () => {
    const { main, bridge, finish, requests } = fixture();
    bridge.awaitDurability.mockRejectedValue(new Error('The old file changed on disk'));
    expect(main.runtime.begin('main', ['note'], 'geometry')).toBe(true);
    const resized = { ...board, boxes: { ...board.boxes, note: { ...board.boxes.note, width: 77 } } };
    expect(main.runtime.pin('main', { note: { x: 146, y: 112 } }, resized, new Map([['note', { w: 77, h: 34 }]]))).toBe(true);
    main.editor.finish.mockImplementationOnce(reason => reason === 'save' && main.runtime.release('main'));
    await finish('save-copy');
    const actions = requests.filter(request => request.kind === 'action');
    expect(actions).toHaveLength(1);
    expect(actions[0].board.boxes.note).toMatchObject({ x: 146, y: 112, width: 77 });
    expect(requests.at(-1)?.kind).toBe('layoutSeal');
    expect(bridge.awaitDurability).not.toHaveBeenCalled();
    expect(bridge.editorResult).toHaveBeenCalledWith(expect.objectContaining({ allowed: true }));
  });

  it('seals and awaits one durable result when Save completes the held gesture', async () => {
    const { main, bridge, finish, requests } = fixture();
    expect(main.runtime.begin('main', ['note'])).toBe(true);
    expect(main.runtime.pin('main', { note: { x: 146, y: 112 } })).toBe(true);
    main.editor.finish.mockImplementationOnce(reason => reason === 'save' && main.runtime.release('main'));
    await finish();
    const actions = requests.filter(request => request.kind === 'action');
    expect(actions).toHaveLength(1);
    expect(actions[0].board.boxes.note).toMatchObject({ x: 146, y: 112 });
    expect(requests.at(-1)?.kind).toBe('layoutSeal');
    expect(bridge.awaitDurability).toHaveBeenCalled();
    expect(bridge.editorResult).toHaveBeenCalledWith(expect.objectContaining({ allowed: true }));
    expect(main.runtime.release('main')).toBe(false);
  });
});
