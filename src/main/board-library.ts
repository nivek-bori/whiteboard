import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { mkdir, open, readdir, readFile, realpath, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, isAbsolute, join, resolve } from 'node:path';
import { dialog, ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from 'electron';
import { parseBoard } from '../shared/board';
import { makeBoardMiniature } from '../shared/board-library-preview';
import { boardLibraryIpc, type BoardCatalog, type BoardPreview } from '../shared/board-library';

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

async function loadPreview(path: string): Promise<BoardPreview> {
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
      return { kind: 'ready', miniature: makeBoardMiniature(parseBoard(text)) };
    } finally {
      await file.close();
    }
  } catch {
    return unavailable;
  }
}

export function initBoardLibrary({ userData, window, trusted, open: openDocument }: BoardLibraryOptions) {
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
    const paths = [...new Set([...stored.recent, ...alphabetical])];
    permitted = new Set(paths);
    return {
      entries: paths.map((path) => ({ path, filename: basename(path), folder: dirname(path) })),
      unavailableFolders,
    };
  }

  ipcMain.handle(boardLibraryIpc.list, (event) => {
    if (!trusted(event)) return { entries: [], unavailableFolders: [] };
    return withProfile(scan);
  });

  ipcMain.handle(boardLibraryIpc.addFolder, async (event) => {
    if (!trusted(event)) return null;
    const target = window();
    if (!target || target.isDestroyed()) return null;

    const choice = await dialog.showOpenDialog(target, {
      title: 'Add Whiteboard Folder',
      properties: ['openDirectory'],
    });
    if (choice.canceled || !choice.filePaths[0] || !trusted(event)) return null;
    const folder = await realpath(choice.filePaths[0]);
    if (!(await stat(folder)).isDirectory()) return null;

    return withProfile(async (stored) => {
      if (!stored.folders.includes(folder)) {
        const folders = [...stored.folders, folder];
        await writeProfile(profilePath, { ...stored, folders });
        stored.folders = folders;
      }
      return scan(stored);
    });
  });

  ipcMain.handle(boardLibraryIpc.preview, (event, path: unknown) => {
    if (!trusted(event) || typeof path !== 'string' || !permitted.has(path)) return unavailable;
    const preview = previewQueue.then(() => loadPreview(path));
    previewQueue = preview.catch(() => {});
    return preview;
  });

  ipcMain.handle(boardLibraryIpc.open, async (event, path: unknown) => {
    if (!trusted(event) || typeof path !== 'string' || !permitted.has(path) || !await isCanonical(path)) {
      return false;
    }
    if (!(await stat(path).catch(() => null))?.isFile()) return false;
    return openDocument(path);
  });

  return { remember };
}
