import { afterEach, expect, it, vi } from 'vitest';
import { Documents } from '../../src/renderer/documents';
import { emptyBoard } from '../../src/shared/board';
import type { WindowState } from '../../src/shared/ipc';
import type { CanvasHandle } from '../../src/renderer/components/Canvas';

const board = (text: string) => ({ ...emptyBoard(), boxes: { a: { x: 0, y: 0, text } } });
const state = (text = 'Initial'): WindowState => ({ token: 'original', sequence: 1, revision: 0, generation: 0,
  activityVersion: 0, board: board(text), loadKind: 'initial', filename: 'Shared.whiteboard', dirty: false,
  saving: false, diskIssue: null, saveError: null, canUndo: false });

afterEach(() => vi.unstubAllGlobals());

it('loads peer edits without fitting the view and defers them while its own editor is active', () => {
  const update = vi.fn();
  vi.stubGlobal('window', { boards: { update } });
  const hub = new Documents(vi.fn());
  const load = vi.fn();
  hub.bind('main', state());
  hub.mountBoard('main', { current: { load } as unknown as CanvasHandle });
  hub.receive({ ...state('From another window'), generation: 1, sequence: 2 });
  expect(load).toHaveBeenLastCalledWith(board('From another window'), false);
  hub.activity('main', 'original', true);
  hub.receive({ ...state('Next peer edit'), generation: 2, sequence: 3 });
  expect(hub.docs.get('original')?.local.board).toEqual(board('From another window'));
  hub.activity('main', 'original', false);
  expect(load).toHaveBeenLastCalledWith(board('Next peer edit'), false);
  expect(hub.docs.get('original')?.local.generation).toBe(2);
});

it('routes an immediate second commit to the preserved copy before asynchronous replacement arrives', () => {
  const copy: WindowState = { ...state('First stale edit'), token: 'copy', filename: null, generation: 1, sequence: 5, replacedPane: 'main' };
  const update = vi.fn().mockReturnValueOnce(copy).mockReturnValueOnce({ ...copy, board: board('Second immediate edit'), generation: 2, sequence: 6 });
  vi.stubGlobal('window', { boards: { update } });
  const hub = new Documents(vi.fn());
  hub.bind('main', state());
  hub.commit('main', 'original', board('First stale edit'));
  hub.commit('main', 'original', board('Second immediate edit'));
  expect(update.mock.calls.map(([message]) => message.token)).toEqual(['original', 'copy']);
  expect(hub.bindings.get('main')?.token).toBe('copy');
  expect(hub.docs.get('copy')?.local.board).toEqual(board('Second immediate edit'));
  hub.receive(copy);
  expect(hub.docs.get('copy')?.local.board).toEqual(board('Second immediate edit'));
});

it('restores the original peer state and clears activity when a conflicting pane remounts as a copy', () => {
  const original = state();
  const peer = { ...state('Peer edit'), generation: 1, sequence: 3 };
  const copy = { ...state('Stale edit'), token: 'copy', filename: null, generation: 1, sequence: 4,
    replacedPane: 'main', replacedState: peer };
  const update = vi.fn(message => message.board?.boxes.a.text === 'Stale edit' ? copy : null);
  vi.stubGlobal('window', { boards: { update } });
  const hub = new Documents(vi.fn());
  const load = vi.fn();
  hub.bind('main', original);
  hub.bind('duplicate', original);
  hub.ports.set('duplicate', { current: { load } as unknown as CanvasHandle });
  hub.activity('main', 'original', true);
  hub.commit('main', 'original', board('Stale edit'));
  expect(hub.docs.get('original')?.local.active).toBe(false);
  expect(hub.docs.get('original')?.local.board).toEqual(board('Peer edit'));
  expect(hub.docs.get('original')?.local.generation).toBe(1);
  hub.mountBoard('main', { current: { load: vi.fn() } as unknown as CanvasHandle });
  expect(hub.docs.get('copy')?.local.active).toBe(false);
  expect(update.mock.calls.some(([message]) => message.token === 'copy' && message.active === false)).toBe(true);
  const next = structuredClone(hub.docs.get('original')!.local.board);
  next.boxes.a.x = 20;
  hub.commit('duplicate', 'original', next);
  expect(update.mock.lastCall?.[0]).toMatchObject({ token: 'original', generation: 2, board: { boxes: { a: { text: 'Peer edit', x: 20 } } } });
});
