import { chmod, mkdir, mkdtemp, readFile, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BrowserWindow, IpcMainInvokeEvent } from 'electron';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { boardDisplayPath, initBoardLibrary } from '../../src/main/board-library';
import { parseBoard } from '../../src/shared/board';
import { boardLibraryIpc, searchBoardCatalog } from '../../src/shared/board-library';
import { makeBoardMiniature } from '../../src/shared/board-library-preview';
import type { TreeLayoutMode } from '../../src/shared/tree-layout-mode';

const electron = vi.hoisted(() => ({
  handlers: new Map<string, (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown>(),
  showOpenDialog: vi.fn(),
  send: vi.fn(),
}));

vi.mock('electron', () => ({
  dialog: { showOpenDialog: electron.showOpenDialog },
  ipcMain: { handle: (channel: string, handler: never) => electron.handlers.set(channel, handler) },
}));

const mainFrame = {} as IpcMainInvokeEvent;
const otherFrame = {} as IpcMainInvokeEvent;
const window = { isDestroyed: () => false, webContents: { send: electron.send } } as unknown as BrowserWindow;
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
  const init = (layoutMode?: () => TreeLayoutMode) =>
    initBoardLibrary({ userData, open, trusted: (event) => event === mainFrame, window: () => window, layoutMode });
  const invoke = <T,>(command: keyof typeof boardLibraryIpc, event = mainFrame, ...args: unknown[]) =>
    Promise.resolve(electron.handlers.get(boardLibraryIpc[command])!(event, ...args)) as Promise<T>;
  const list = () => invoke<Awaited<ReturnType<Window['boardLibrary']['list']>>>('list');
  const choose = async (library: ReturnType<typeof initBoardLibrary>, folder: string) => {
    electron.showOpenDialog.mockResolvedValue({ canceled: false, filePaths: [folder] });
    await library.addFolder();
    return list();
  };

  beforeEach(async () => {
    root = await mkdtemp(join(await realpath(tmpdir()), 'whiteboard-library-'));
    userData = join(root, 'profile');
    electron.handlers.clear();
    electron.showOpenDialog.mockReset();
    electron.send.mockClear();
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

  it('shows the active unsaved board without persisting a recent path', async () => {
    const board = parseBoard(diagram('Unsaved'));
    initBoardLibrary({ userData, open, window: () => window, trusted: () => true,
      current: () => ({ path: null, token: 'doc', generation: 1, revision: 3, board }) });
    const { entries } = await list();
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ filename: 'Untitled', folder: '', displayPath: 'Untitled' });
    expect(await invoke('preview', mainFrame, entries[0].currentPreview)).toMatchObject({ kind: 'ready' });
    expect(await invoke('preview', mainFrame, 'current:old/3/1')).toEqual({ kind: 'unavailable' });
  });

  it('abbreviates only the actual home path or its descendants', () => {
    const home = '/Users/tester';
    expect(boardDisplayPath(home, home)).toBe('~');
    expect(boardDisplayPath(home + '/Boards/One.whiteboard', home)).toBe('~/Boards/One.whiteboard');
    expect(boardDisplayPath('/Users/tester2/Boards', home)).toBe('/Users/tester2/Boards');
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
    const library = init();

    expect(await list()).toEqual({ entries: [], unavailableFolders: [] });
    expect((await choose(library, first)).entries.map(({ path }) => path)).toEqual([firstCopy, later]);
    expect(electron.showOpenDialog).toHaveBeenCalledWith(window, {
      title: 'Add Whiteboard Folder',
      properties: ['openDirectory'],
    });
    expect(electron.send).toHaveBeenLastCalledWith(boardLibraryIpc.refresh);
    const added = await choose(library, second);
    expect(added.entries.map(({ path }) => path)).toEqual([firstCopy, secondCopy, later]);
    expect(searchBoardCatalog(added.entries, 'bOaRD 2').map(({ folder }) => folder)).toEqual([first, second]);
    expect(searchBoardCatalog(added.entries, 'second')).toEqual([]);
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
    const library = init();
    electron.showOpenDialog.mockResolvedValue({ canceled: true, filePaths: [] });
    await library.addFolder();
    expect(electron.send).not.toHaveBeenCalled();
    expect((await list()).entries).toEqual([]);
  });

  it('rejects untrusted frames and renderer-supplied paths outside the catalog', async () => {
    const path = join(root, 'Known.whiteboard');
    const unknown = join(root, 'Unknown.whiteboard');
    await Promise.all([writeFile(path, blank), writeFile(unknown, blank)]);
    init().remember(path);
    await list();

    expect(await invoke('list', otherFrame)).toEqual({ entries: [], unavailableFolders: [] });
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

  it('reads fresh validated previews, retains malformed files and prunes deleted files', async () => {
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
    expect((await list()).entries.map((entry) => entry.path)).toEqual([path]);
    expect(electron.send).not.toHaveBeenCalled();
    await rm(path);
    expect(await invoke('preview', mainFrame, path)).toEqual({ kind: 'unavailable' });
    expect(electron.send).toHaveBeenCalledExactlyOnceWith(boardLibraryIpc.refresh);
    expect(await invoke('open', mainFrame, path)).toBe(false);
    expect(open).not.toHaveBeenCalled();
    expect((await list()).entries).toEqual([]);
    expect(JSON.parse(await readFile(join(userData, 'board-library.json'), 'utf8')).recent).toEqual([]);
  });

  it('prunes missing recents on listing and a board replaced by a directory on open', async () => {
    const missing = join(root, 'Missing.whiteboard');
    const replaced = join(root, 'Replaced.whiteboard');
    await Promise.all([writeFile(missing, blank), writeFile(replaced, blank)]);
    const library = init();
    library.remember(missing);
    library.remember(replaced);
    expect((await list()).entries).toHaveLength(2);

    await rm(missing);
    expect((await list()).entries.map((entry) => entry.path)).toEqual([replaced]);
    await rm(replaced);
    await mkdir(replaced);
    expect(await invoke('open', mainFrame, replaced)).toBe(false);
    expect(open).not.toHaveBeenCalled();
    expect(electron.send).toHaveBeenCalledExactlyOnceWith(boardLibraryIpc.refresh);
    expect((await list()).entries).toEqual([]);
    expect(JSON.parse(await readFile(join(userData, 'board-library.json'), 'utf8')).recent).toEqual([]);
  });

  it.skipIf(process.getuid?.() === 0 || process.platform === 'win32')('retains recents when filesystem access is denied', async () => {
    const folder = join(root, 'Restricted');
    const path = join(folder, 'Board.whiteboard');
    await mkdir(folder);
    await writeFile(path, blank);
    init().remember(path);
    await list();

    await chmod(folder, 0o000);
    try {
      expect((await list()).entries.map((entry) => entry.path)).toEqual([path]);
      expect(await invoke('preview', mainFrame, path)).toEqual({ kind: 'unavailable' });
      expect(await invoke('open', mainFrame, path)).toBe(false);
      expect(electron.send).not.toHaveBeenCalled();
    } finally {
      await chmod(folder, 0o700);
    }
    expect((await list()).entries.map((entry) => entry.path)).toEqual([path]);
    expect(await invoke('preview', mainFrame, path)).toMatchObject({ kind: 'ready' });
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

  it('uses the current layout preference for each board preview', async () => {
    const path = join(root, 'Tree.whiteboard');
    const board = parseBoard(await readFile(join(process.cwd(), 'examples/field-study.whiteboard'), 'utf8'));
    await writeFile(path, JSON.stringify(board));
    let mode: TreeLayoutMode = 'compact';
    init(() => mode).remember(path);
    await list();

    const compact = makeBoardMiniature(board, 'compact');
    const blended = makeBoardMiniature(board, 0.9);
    expect(blended).not.toEqual(compact);
    expect(await invoke('preview', mainFrame, path)).toEqual({ kind: 'ready', miniature: compact });
    mode = 0.9;
    expect(await invoke('preview', mainFrame, path)).toEqual({ kind: 'ready', miniature: blended });
  });

  it('recovers from a malformed local profile', async () => {
    await mkdir(userData);
    await writeFile(join(userData, 'board-library.json'), '{"folders":');
    init();
    expect(await list()).toEqual({ entries: [], unavailableFolders: [] });
  });
});
