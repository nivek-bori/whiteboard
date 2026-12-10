import { mkdir, mkdtemp, readFile, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BrowserWindow, IpcMainInvokeEvent } from 'electron';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initBoardLibrary } from '../../src/main/board-library';
import { boardLibraryIpc, searchBoardCatalog } from '../../src/shared/board-library';

const electron = vi.hoisted(() => ({
  handlers: new Map<string, (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown>(),
  showOpenDialog: vi.fn(),
}));

vi.mock('electron', () => ({
  dialog: { showOpenDialog: electron.showOpenDialog },
  ipcMain: { handle: (channel: string, handler: never) => electron.handlers.set(channel, handler) },
}));

const mainFrame = {} as IpcMainInvokeEvent;
const otherFrame = {} as IpcMainInvokeEvent;
const window = { isDestroyed: () => false } as BrowserWindow;
const blank = '{"schemaVersion":1,"boxes":{},"arrows":{}}';
const diagram = (text: string) => JSON.stringify({
  schemaVersion: 1,
  boxes: { start: { x: 10, y: 15, text }, end: { x: 240, y: 30, text: 'End' } },
  arrows: { edge: { from: 'start', to: 'end' } },
});

describe('board library', () => {
  let root: string;
  let userData: string;
  const open = vi.fn<(path: string) => Promise<boolean>>();
  const init = () => initBoardLibrary({ userData, open, trusted: (event) => event === mainFrame, window: () => window });
  const invoke = <T,>(command: keyof typeof boardLibraryIpc, event = mainFrame, ...args: unknown[]) =>
    Promise.resolve(electron.handlers.get(boardLibraryIpc[command])!(event, ...args)) as Promise<T>;
  const list = () => invoke<Awaited<ReturnType<Window['boardLibrary']['list']>>>('list');
  const choose = (folder: string) => {
    electron.showOpenDialog.mockResolvedValue({ canceled: false, filePaths: [folder] });
    return invoke<Awaited<ReturnType<Window['boardLibrary']['addFolder']>>>('addFolder');
  };

  beforeEach(async () => {
    root = await mkdtemp(join(await realpath(tmpdir()), 'whiteboard-library-'));
    userData = join(root, 'profile');
    electron.handlers.clear();
    electron.showOpenDialog.mockReset();
    open.mockReset().mockResolvedValue(true);
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('stores recent boards in canonical, most-recent-first order and reloads across restarts', async () => {
    const first = join(root, 'First.whiteboard');
    const second = join(root, 'Second.whiteboard');
    const alias = join(root, 'Alias.whiteboard');
    await Promise.all([writeFile(first, blank), writeFile(second, blank)]);
    await symlink(first, alias);
    const library = init();
    library.remember(first);
    library.remember(second);
    library.remember(alias);

    const expected = [
      { path: first, filename: 'First.whiteboard', folder: root },
      { path: second, filename: 'Second.whiteboard', folder: root },
    ];
    expect((await list()).entries).toEqual(expected);

    electron.handlers.clear();
    init();
    expect((await list()).entries).toEqual(expected);
    expect(JSON.parse(await readFile(join(userData, 'board-library.json'), 'utf8'))).toEqual({
      recent: [first, second],
      folders: [],
    });
  });

  it('discovers only files directly inside explicitly chosen folders and preserves duplicate names', async () => {
    const first = join(root, 'first');
    const second = join(root, 'second');
    const nested = join(first, 'nested');
    await Promise.all([mkdir(nested, { recursive: true }), mkdir(second)]);
    const firstCopy = join(first, 'Board 2.whiteboard');
    const secondCopy = join(second, 'Board 2.whiteboard');
    const later = join(first, 'Board 10.WHITEBOARD');
    const hidden = join(nested, 'Hidden.whiteboard');
    await Promise.all([
      writeFile(firstCopy, blank), writeFile(secondCopy, blank), writeFile(later, blank),
      writeFile(hidden, blank), writeFile(join(first, 'Ignore.txt'), blank),
    ]);
    await symlink(hidden, join(first, 'Link.whiteboard'));
    init();

    expect(await list()).toEqual({ entries: [], unavailableFolders: [] });
    expect((await choose(first))?.entries.map(({ path }) => path)).toEqual([firstCopy, later]);
    expect(electron.showOpenDialog).toHaveBeenCalledWith(window, {
      title: 'Add Whiteboard Folder',
      properties: ['openDirectory'],
    });
    const added = await choose(second);
    expect(added?.entries.map(({ path }) => path)).toEqual([firstCopy, secondCopy, later]);
    expect(searchBoardCatalog(added?.entries ?? [], 'bOaRD 2').map(({ folder }) => folder)).toEqual([first, second]);
    expect(searchBoardCatalog(added?.entries ?? [], 'second')).toEqual([]);
    expect(await invoke('open', mainFrame, hidden)).toBe(false);
    expect(await invoke('open', mainFrame, secondCopy)).toBe(true);
    expect(open).toHaveBeenCalledExactlyOnceWith(secondCopy);

    electron.handlers.clear();
    init();
    expect(await list()).toEqual(added);
    await rename(first, join(root, 'removed'));
    expect(await list()).toEqual({
      entries: [{ path: secondCopy, filename: 'Board 2.whiteboard', folder: second }],
      unavailableFolders: [first],
    });
  });

  it('leaves the catalog unchanged when the chooser is canceled', async () => {
    init();
    electron.showOpenDialog.mockResolvedValue({ canceled: true, filePaths: [] });
    expect(await invoke('addFolder')).toBeNull();
    expect((await list()).entries).toEqual([]);
  });

  it('rejects untrusted frames and renderer-supplied paths outside the catalog', async () => {
    const path = join(root, 'Known.whiteboard');
    const unknown = join(root, 'Unknown.whiteboard');
    await Promise.all([writeFile(path, blank), writeFile(unknown, blank)]);
    init().remember(path);
    await list();

    expect(await invoke('list', otherFrame)).toEqual({ entries: [], unavailableFolders: [] });
    expect(await invoke('addFolder', otherFrame)).toBeNull();
    expect(await invoke('preview', otherFrame, path)).toEqual({ kind: 'unavailable' });
    expect(await invoke('preview', mainFrame, unknown)).toEqual({ kind: 'unavailable' });
    expect(await invoke('open', otherFrame, path)).toBe(false);
    expect(await invoke('open', mainFrame, unknown)).toBe(false);
    expect(electron.showOpenDialog).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
  });

  it('rejects a catalog file replaced by a symlink to another path', async () => {
    const path = join(root, 'Changed.whiteboard');
    const target = join(root, 'Other.whiteboard');
    await Promise.all([writeFile(path, blank), writeFile(target, blank)]);
    init().remember(path);
    await list();

    await rm(path);
    await symlink(target, path);
    expect(await invoke('preview', mainFrame, path)).toEqual({ kind: 'unavailable' });
    expect(await invoke('open', mainFrame, path)).toBe(false);
    expect(open).not.toHaveBeenCalled();
  });

  it('reads fresh validated previews, draws their edges and tolerates invalid or missing files', async () => {
    const path = join(root, 'Graph.whiteboard');
    await writeFile(path, diagram('First'));
    init().remember(path);
    await list();

    expect(await invoke('preview', mainFrame, path)).toMatchObject({
      kind: 'ready',
      miniature: {
        boxes: [{ id: 'end', label: 'End' }, { id: 'start', label: 'First' }],
        arrows: [{ id: 'edge' }],
      },
    });
    await writeFile(path, diagram('Updated'));
    expect(await invoke('preview', mainFrame, path)).toMatchObject({
      miniature: { boxes: [{ label: 'End' }, { label: 'Updated' }] },
    });

    await writeFile(path, '{"schemaVersion":1,"boxes":{},"boxes":{},"arrows":{}}');
    expect(await invoke('preview', mainFrame, path)).toEqual({ kind: 'unavailable' });
    await rm(path);
    expect(await invoke('preview', mainFrame, path)).toEqual({ kind: 'unavailable' });
    expect(await invoke('open', mainFrame, path)).toBe(false);
    expect(open).not.toHaveBeenCalled();
    expect((await list()).entries.map((entry) => entry.path)).toEqual([path]);
  });

  it('limits preview size and delegates opening a large board to the document guard', async () => {
    const path = join(root, 'Large.whiteboard');
    await writeFile(path, blank + ' '.repeat(2 * 1024 * 1024));
    init().remember(path);
    await list();

    expect(await invoke('preview', mainFrame, path)).toEqual({ kind: 'too-large' });
    open.mockResolvedValueOnce(false);
    expect(await invoke('open', mainFrame, path)).toBe(false);
    expect(await invoke('open', mainFrame, path)).toBe(true);
    expect(open.mock.calls).toEqual([[path], [path]]);
  });

  it('recovers from a malformed local profile', async () => {
    await mkdir(userData);
    await writeFile(join(userData, 'board-library.json'), '{"folders":');
    init();
    expect(await list()).toEqual({ entries: [], unavailableFolders: [] });
  });
});
