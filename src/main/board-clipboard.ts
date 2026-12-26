import { clipboard, ClipboardItem, ipcMain, type IpcMainInvokeEvent } from 'electron';
import { readFile, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { validateBoard } from '../shared/board';
import {
  boardClipboardChannels, encodeFragment, isClipboardSizeAllowed, readClipboardText, type BoardClipboardRead,
} from '../shared/board-clipboard';
import { imageIdPattern, MAX_ADD_BYTES, MAX_IMAGES_PER_ADD, MAX_INPUT_BYTES, type AddedImage } from '../shared/board-image';
import { addInput } from './board-images';
import { getPng } from './png-cache';

const fragmentType = 'electron application/osclipboard;format="local.whiteboard.fragment"';
const textType = 'text/plain';
const uriListType = 'text/uri-list';
const pngType = 'image/png';
const imageFile = /\.(png|jpe?g|webp|gif|heic|heif|avif|tiff?)$/i;

interface BoardClipboardOptions {
  trusted(event: IpcMainInvokeEvent): boolean;
}

async function readText(item: Electron.ClipboardItem, type: string) {
  const data = await item.getType(type);
  if (!(data instanceof Blob) || !isClipboardSizeAllowed(data.size)) return undefined;
  return new TextDecoder('utf-8', { fatal: true }).decode(await data.arrayBuffer());
}

function filePaths(list: string) {
  const paths: string[] = [];
  for (const line of list.split(/\r?\n/)) {
    const entry = line.trim();
    if (!entry || entry.startsWith('#') || !entry.startsWith('file:')) continue;
    try { paths.push(fileURLToPath(entry)); } catch { continue; }
  }
  return paths;
}

async function addFiles(paths: string[]): Promise<BoardClipboardRead> {
  const images: AddedImage[] = [];
  let skipped = 0;
  let total = 0;
  for (const path of paths) {
    if (images.length >= MAX_IMAGES_PER_ADD) { skipped++; continue; }
    try {
      const { size } = await stat(path);
      if (size > MAX_INPUT_BYTES || total + size > MAX_ADD_BYTES) { skipped++; continue; }
      const added = await addInput(path, await readFile(path));
      if ('error' in added) { skipped++; continue; }
      total += size;
      images.push(added);
    } catch {
      skipped++;
    }
  }
  return { kind: 'images', images, skipped };
}

export function initBoardClipboard({ trusted }: BoardClipboardOptions) {
  ipcMain.handle(boardClipboardChannels.read, async (event): Promise<BoardClipboardRead> => {
    if (!trusted(event)) throw new Error('Whiteboard renderer unavailable.');
    try {
      const items = await clipboard.read();
      const find = (type: string) => items.find((item) => item.types.includes(type));
      const custom = find(fragmentType);
      if (custom) {
        const text = await readText(custom, fragmentType);
        return text === undefined ? { kind: 'empty' } : readClipboardText(text, true);
      }
      const uris = find(uriListType);
      if (uris) {
        const list = await uris.getType(uriListType);
        const paths = list instanceof Blob ? filePaths(await list.text()).filter((path) => imageFile.test(path)) : [];
        if (paths.length) return addFiles(paths);
      }
      const plain = find(textType);
      if (plain) {
        const text = await readText(plain, textType);
        const read = text === undefined ? undefined : readClipboardText(text);
        if (read && read.kind !== 'empty') return read;
      }
      const picture = find(pngType);
      if (picture) {
        const data = await picture.getType(pngType);
        if (data instanceof Blob && data.size > 0 && data.size <= MAX_INPUT_BYTES) {
          const added = await addInput('', Buffer.from(await data.arrayBuffer()));
          return 'error' in added ? { kind: 'images', images: [], skipped: 1 } : { kind: 'images', images: [added], skipped: 0 };
        }
        return { kind: 'images', images: [], skipped: 1 };
      }
    } catch { /* Clipboard content may be unavailable or malformed. */ }
    return { kind: 'empty' };
  });

  ipcMain.handle(boardClipboardChannels.write, async (event, fragment: unknown, text: unknown, pngId: unknown): Promise<boolean> => {
    if (!trusted(event)) throw new Error('Whiteboard renderer unavailable.');
    try {
      if (typeof text !== 'string') return false;
      const items: Record<string, string | Blob> = {};
      if (fragment !== null) {
        validateBoard(fragment);
        if (!Object.keys(fragment.boxes).length) return false;
        const payload = encodeFragment(fragment);
        if (!isClipboardSizeAllowed(Buffer.byteLength(payload)) ||
          (text !== '' && !isClipboardSizeAllowed(Buffer.byteLength(text)))) return false;
        items[fragmentType] = payload;
        const png = typeof pngId === 'string' && imageIdPattern.test(pngId) ? await getPng(pngId) : undefined;
        if (png) items[pngType] = new Blob([new Uint8Array(png)], { type: pngType });
        else if (text !== '') items[textType] = text;
      } else {
        if (!text.trim() || !isClipboardSizeAllowed(Buffer.byteLength(text))) return false;
        items[textType] = text;
      }
      await clipboard.write([new ClipboardItem(items)]);
      return true;
    } catch {
      return false;
    }
  });
}
