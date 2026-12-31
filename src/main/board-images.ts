import { app, ipcMain, protocol, type BrowserWindow, type IpcMainInvokeEvent } from 'electron';
import { join } from 'node:path';
import {
  boardImageChannels, imageIdPattern, imageIds, imageInfo, imageLabel, imageTypes, MAX_EMBEDDED_BASE64, MAX_INPUT_BYTES,
  MAX_STORED_SIDE, type ImageAddResult,
} from '../shared/board-image';
import type { BoardFile } from './board-file';
import { addImage, base64Length, embeddedSize, lookup, putBytes, readImage, useImageFolder } from './image-store';
import { clearPngCache, getPng, putPng } from './png-cache';

interface BoardImagesOptions {
  trusted(event: IpcMainInvokeEvent): boolean;
  windows(): BrowserWindow[];
  documents(): BoardFile[];
}

function errorText(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

export async function addInput(name: string, bytes: Buffer): Promise<ImageAddResult> {
  try {
    const { id, stored } = await addImage(bytes);
    const info = imageInfo(bytes);
    if (info?.type === 'png' && Math.max(info.w, info.h) <= MAX_STORED_SIDE) await putPng(id, bytes);
    return { id, name: imageLabel(name), stored };
  } catch (error) {
    return { error: errorText(error) };
  }
}

function validId(id: unknown): id is string {
  return typeof id === 'string' && imageIdPattern.test(id);
}

function validBytes(bytes: unknown): bytes is Uint8Array {
  return bytes instanceof Uint8Array && bytes.length > 0 && bytes.length <= MAX_INPUT_BYTES;
}

function buffer(bytes: Uint8Array) {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length);
}

export function initBoardImages({ trusted, windows, documents }: BoardImagesOptions) {
  useImageFolder(join(app.getPath('userData'), 'images'));
  app.on('will-quit', clearPngCache);

  protocol.handle('whiteboard-image', async request => {
    const url = new URL(request.url);
    const id = url.pathname.slice(1);
    const bytes = url.host === 'store' && imageIdPattern.test(id) ? await readImage(id) : undefined;
    const info = bytes && imageInfo(bytes);
    if (!bytes || !info) return new Response(null, { status: 404 });
    return new Response(new Uint8Array(bytes), {
      headers: { 'Content-Type': imageTypes[info.type], 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' },
    });
  });

  function check(event: IpcMainInvokeEvent) {
    if (!trusted(event)) throw new Error('Whiteboard renderer unavailable.');
  }

  ipcMain.handle(boardImageChannels.add, async (event, name: unknown, bytes: unknown): Promise<ImageAddResult> => {
    check(event);
    if (typeof name !== 'string' || !validBytes(bytes)) return { error: 'This file isn’t a supported image.' };
    return addInput(name, buffer(bytes));
  });

  ipcMain.handle(boardImageChannels.pending, async (event, id: unknown) => {
    check(event);
    if (!validId(id)) return null;
    const bytes = await readImage(id);
    return bytes && !imageInfo(bytes)?.finished ? bytes : null;
  });

  ipcMain.handle(boardImageChannels.replace, async (event, id: unknown, bytes: unknown) => {
    check(event);
    if (!validId(id) || !validBytes(bytes)) return false;
    const replacement = buffer(bytes);
    if (!imageInfo(replacement)?.finished) return false;
    const current = lookup(id);
    const growth = base64Length(replacement.length) - (current ? base64Length(current.size) : 0);
    for (const source of documents()) {
      const ids = imageIds(source.snapshot().board);
      if (ids.includes(id) && embeddedSize(ids) + growth > MAX_EMBEDDED_BASE64) return false;
    }
    try { await putBytes(id, replacement); } catch { return false; }
    for (const target of windows()) {
      if (!target.isDestroyed()) target.webContents.send(boardImageChannels.replaced, id);
    }
    for (const source of documents()) source.imagesChanged(id);
    return true;
  });

  ipcMain.handle(boardImageChannels.hasPng, async (event, id: unknown) => {
    check(event);
    return validId(id) && !!await getPng(id);
  });

  ipcMain.handle(boardImageChannels.cachePng, async (event, id: unknown, bytes: unknown) => {
    check(event);
    if (!validId(id) || !validBytes(bytes)) return false;
    const info = imageInfo(bytes);
    if (info?.type !== 'png' || Math.max(info.w, info.h) > MAX_STORED_SIDE) return false;
    return putPng(id, buffer(bytes));
  });

  ipcMain.handle(boardImageChannels.read, async (event, id: unknown) => {
    check(event);
    return validId(id) ? await readImage(id) ?? null : null;
  });

  ipcMain.handle(boardImageChannels.fits, async (event, token: unknown, ids: unknown) => {
    check(event);
    if (!Array.isArray(ids) || !ids.every(validId)) return false;
    const source = documents().find(document => document.token === token);
    const all = new Set([...(source ? imageIds(source.snapshot().board) : []), ...ids]);
    return embeddedSize([...all]) <= MAX_EMBEDDED_BASE64;
  });
}
