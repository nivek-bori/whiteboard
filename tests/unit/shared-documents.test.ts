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

it('loads peer edits without fitting the view even while its own editor is active', () => {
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
  expect(hub.docs.get('original')?.local.board).toEqual(board('Next peer edit'));
  hub.activity('main', 'original', false);
  expect(load).toHaveBeenLastCalledWith(board('Next peer edit'), false);
  expect(hub.docs.get('original')?.local.generation).toBe(2);
});

it('bases an immediate second edit on the synchronous merged response', () => {
  const merged = { ...state('First and peer'), generation: 2, sequence: 4, revision: 1 };
  const update = vi.fn().mockReturnValueOnce(merged);
  vi.stubGlobal('window', { boards: { update } });
  const hub = new Documents(vi.fn());
  const load = vi.fn();
  hub.bind('main', state());
  hub.mountBoard('main', { current: { load } as unknown as CanvasHandle });
  hub.commit('main', 'original', board('First'));
  expect(load).toHaveBeenLastCalledWith(merged.board, false);
  hub.receive({ ...state('Peer'), generation: 1, sequence: 2 });
  hub.commit('main', 'original', board('First and peer!'));
  expect(update.mock.calls[1][0]).toMatchObject({ base: merged.board, token: 'original', generation: 3, revision: 1 });
  expect(hub.live!.local.board).toEqual(board('First and peer!'));
});
