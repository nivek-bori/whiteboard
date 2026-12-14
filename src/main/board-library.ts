import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { constants } from 'node:fs';
import { lstat, mkdir, open, readdir, readFile, realpath, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, isAbsolute, join, resolve } from 'node:path';
import { dialog, ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from 'electron';
import { parseBoard, type Board } from '../shared/board';
import { makeBoardMiniature } from '../shared/board-library-preview';
import { boardLibraryIpc, type BoardCatalog, type BoardCatalogEntry, type BoardPreview } from '../shared/board-library';
import type { TreeLayoutMode } from '../shared/tree-layout-mode';

const maxRecent = 100;
const maxPreviewBytes = 2 * 1024 * 1024;
const unavailable: BoardPreview = { kind: 'unavailable' };

interface CatalogProfile {
  recent: string[];
  folders: string[];
}

interface BoardLibraryOptions {
  userData: string;
  window(): BrowserWindow | null;
  trusted(event: IpcMainInvokeEvent): boolean;
  open(path: string): Promise<boolean>;
  layoutMode?(): TreeLayoutMode;
  maxTextWidth?(): number | null;
  current?(): { path: string | null; token: string; generation: number; revision: number; board: Board } | null;
}

export function boardDisplayPath(path: string, home = homedir()) {
  if (path === home) return '~';
  return path.startsWith(home + '/') ? '~' + path.slice(home.length) : path;
}

function currentPreviewKey(doc: { token: string; generation: number; revision: number }) {
  return `current:${doc.token}/${doc.revision}/${doc.generation}`;
}

function catalogEntry(path: string): BoardCatalogEntry {
  const displayPath = boardDisplayPath(path);
  return { path, filename: basename(path), folder: boardDisplayPath(dirname(path)),
    ...(displayPath === path ? {} : { displayPath }) };
}

function profilePaths(paths: unknown): string[] {
  if (!Array.isArray(paths)) return [];
  return [...new Set(paths.filter(
    (path): path is string => typeof path === 'string' && isAbsolute(path) && !path.includes('\0'),
  ).map((path) => resolve(path)))];
}

async function readProfile(path: string): Promise<CatalogProfile> {
  try {
    const data = JSON.parse(await readFile(path, 'utf8')) as Partial<CatalogProfile> | null;
    return {
      recent: profilePaths(data?.recent).slice(0, maxRecent),
      folders: profilePaths(data?.folders),
    };
  } catch {
    return { recent: [], folders: [] };
  }
}

async function writeProfile(path: string, profile: CatalogProfile) {
  const temporary = join(dirname(path), `.board-library-${randomUUID()}.tmp`);
  await mkdir(dirname(path), { recursive: true });
  try {
    await writeFile(temporary, JSON.stringify(profile), { flag: 'wx', mode: 0o600 });
    await rename(temporary, path);
  } finally {
    await unlink(temporary).catch(() => {});
  }
}

async function isCanonical(path: string) {
  return await realpath(path).catch(() => null) === path;
}

async function isMissingBoard(path: string): Promise<boolean> {
  try {
    return (await lstat(path)).isDirectory();
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return code === 'ENOENT' || code === 'ENOTDIR';
  }
}

async function loadPreview(path: string, mode?: TreeLayoutMode, maxTextWidth?: number | null): Promise<BoardPreview> {
  try {
    if (!await isCanonical(path)) return unavailable;

    const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const info = await file.stat();
      if (!info.isFile()) return unavailable;
      if (info.size > maxPreviewBytes) return { kind: 'too-large' };

      // A file can grow after stat. The stream has an inclusive byte limit.
      const chunks: Buffer[] = [];
      let length = 0;
      for await (const chunk of file.createReadStream({ start: 0, end: maxPreviewBytes, autoClose: false })) {
        chunks.push(chunk);
        length += chunk.length;
      }
      if (length > maxPreviewBytes) return { kind: 'too-large' };

      const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(Buffer.concat(chunks, length));
      return { kind: 'ready', miniature: makeBoardMiniature(parseBoard(text), mode, undefined, maxTextWidth) };
    } finally {
      await file.close();
    }
  } catch {
    return unavailable;
  }
}

export function initBoardLibrary({ userData, window, trusted, open: openDocument, layoutMode, maxTextWidth, current }: BoardLibraryOptions) {
  const profilePath = join(userData, 'board-library.json');
  const profile = readProfile(profilePath);
  const filenameOrder = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });
  let permitted = new Set<string>();
  let profileQueue: Promise<unknown> = Promise.resolve();
  let previewQueue: Promise<unknown> = Promise.resolve();

  function withProfile<T>(operation: (stored: CatalogProfile) => Promise<T>): Promise<T> {
    const result = profileQueue.then(async () => operation(await profile));
    profileQueue = result.catch(() => {});
    return result;
  }

  function remember(path: string): void {
    const absolute = resolve(path);
    void withProfile(async (stored) => {
      const canonical = await realpath(absolute).catch(() => absolute);
      if (stored.recent[0] === canonical) return;
      stored.recent = [canonical, ...stored.recent.filter((item) => item !== canonical)].slice(0, maxRecent);
      await writeProfile(profilePath, stored);
    }).catch(() => {});
  }

  function refresh() {
    const target = window();
    if (target && !target.isDestroyed()) target.webContents.send(boardLibraryIpc.refresh);
  }

  async function pruneRecent(stored: CatalogProfile, recent: string[]) {
    if (recent.length === stored.recent.length) return;
    stored.recent = recent;
    await writeProfile(profilePath, stored).catch(() => {
      // Keep the live catalog usable if the local profile cannot be written.
    });
  }

  function pruneIfMissing(path: string): Promise<void> {
    return withProfile(async (stored) => {
      if (!permitted.has(path) || !await isMissingBoard(path)) return;
      await pruneRecent(stored, stored.recent.filter((item) => item !== path));
      permitted.delete(path);
      refresh();
    });
  }

  async function scan(stored: CatalogProfile): Promise<BoardCatalog> {
    const discovered = new Set<string>();
    const unavailableFolders: string[] = [];
    for (const folder of stored.folders) {
      try {
        if (!await isCanonical(folder)) {
          unavailableFolders.push(folder);
          continue;
        }
        for (const child of await readdir(folder, { withFileTypes: true })) {
          if (child.isFile() && extname(child.name).toLowerCase() === '.whiteboard') {
            discovered.add(join(folder, child.name));
          }
        }
      } catch {
        unavailableFolders.push(folder);
      }
    }
    const alphabetical = [...discovered].sort((a, b) =>
      filenameOrder.compare(basename(a), basename(b)) || filenameOrder.compare(a, b) ||
      (a < b ? -1 : a === b ? 0 : 1),
    );
    const candidates = [...new Set([...stored.recent, ...alphabetical])];
    // Recents can outlive their files. Directory listings already check each entry's type.
    const missing = new Set((await Promise.all(stored.recent.map(async (path) =>
      await isMissingBoard(path) ? path : null,
    ))).filter((path) => path !== null));
    await pruneRecent(stored, stored.recent.filter((path) => !missing.has(path)));
    const paths = candidates.filter((path) => !missing.has(path));
    permitted = new Set(paths);
    const doc = current?.();
    const currentPath = doc?.path ? await realpath(doc.path).catch(() => doc.path) : null;
    const entries = paths.filter(path => path !== currentPath).map(catalogEntry);
    if (doc) {
      const key = currentPreviewKey(doc);
      const active = currentPath ? catalogEntry(currentPath)
        : { filename: 'Untitled', path: key, folder: '', displayPath: 'Untitled' };
      entries.unshift({ ...active, currentPreview: key });
    }
    return { entries, unavailableFolders: unavailableFolders.map(path => boardDisplayPath(path)) };
  }

  ipcMain.handle(boardLibraryIpc.list, (event) => {
    if (!trusted(event)) return { entries: [], unavailableFolders: [] };
    return withProfile(scan);
  });

  async function addFolder(): Promise<void> {
    const target = window();
    if (!target || target.isDestroyed()) return;

    const choice = await dialog.showOpenDialog(target, {
      title: 'Add Whiteboard Folder',
      properties: ['openDirectory'],
    });
    if (choice.canceled || !choice.filePaths[0] || target.isDestroyed() || window() !== target) return;
    const folder = await realpath(choice.filePaths[0]);
    if (!(await stat(folder)).isDirectory()) return;

    await withProfile(async (stored) => {
      if (!stored.folders.includes(folder)) {
        const folders = [...stored.folders, folder];
        await writeProfile(profilePath, { ...stored, folders });
        stored.folders = folders;
      }
      refresh();
    });
  }

  ipcMain.handle(boardLibraryIpc.preview, (event, path: unknown) => {
    if (!trusted(event) || typeof path !== 'string') return unavailable;
    if (path.startsWith('current:')) {
      const doc = current?.();
      if (!doc || currentPreviewKey(doc) !== path) return unavailable;
      return { kind: 'ready', miniature: makeBoardMiniature(doc.board, layoutMode?.(), undefined, maxTextWidth?.()) };
    }
    if (!permitted.has(path)) return unavailable;
    const preview = previewQueue.then(async () => {
      if (!permitted.has(path)) return unavailable;
      const result = await loadPreview(path, layoutMode?.(), maxTextWidth?.());
      if (result.kind === 'unavailable') await pruneIfMissing(path);
      return result;
    });
    previewQueue = preview.catch(() => {});
    return preview;
  });

  ipcMain.handle(boardLibraryIpc.open, async (event, path: unknown) => {
    if (!trusted(event) || typeof path !== 'string' || !permitted.has(path)) return false;
    if (!await isCanonical(path) || !(await stat(path).catch(() => null))?.isFile()) {
      await pruneIfMissing(path);
      return false;
    }
    const opened = await openDocument(path);
    if (!opened) await pruneIfMissing(path);
    return opened;
  });

  return { remember, addFolder };
}
