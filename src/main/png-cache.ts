import { app } from 'electron';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { imageIdPattern } from '../shared/board-image';

let folder: string | undefined;

function cacheFolder() {
  folder ??= mkdtempSync(join(app.getPath('temp'), 'whiteboard-png-'));
  return folder;
}

export async function putPng(id: string, bytes: Buffer) {
  if (!imageIdPattern.test(id)) return false;
  let temp: string | undefined;
  try {
    const directory = cacheFolder();
    temp = join(directory, `.${id}-${randomUUID()}.tmp`);
    await writeFile(temp, bytes, { mode: 0o600, flag: 'wx' });
    await rename(temp, join(directory, id));
    return true;
  } catch {
    if (temp) await unlink(temp).catch(() => {});
    return false;
  }
}

export async function getPng(id: string): Promise<Buffer | undefined> {
  if (!folder || !imageIdPattern.test(id)) return undefined;
  try { return await readFile(join(folder, id)); } catch { return undefined; }
}

export function clearPngCache() {
  if (folder) rmSync(folder, { recursive: true, force: true });
  folder = undefined;
}
