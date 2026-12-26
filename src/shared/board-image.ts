import type { Board, Box } from './board';

export interface BoardImage {
  id: string;
  w: number;
  h: number;
}

export type ImageType = 'png' | 'jpeg' | 'gif' | 'webp';

export interface ImageInfo {
  type: ImageType;
  w: number;
  h: number;
  finished: boolean;
}

export const MAX_INPUT_BYTES = 50 * 1024 * 1024;
export const MAX_INPUT_PIXELS = 100_000_000;
export const MAX_INPUT_SIDE = 65_535;
export const MAX_STORED_SIDE = 4096;
export const MAX_IMAGES_PER_ADD = 20;
export const MAX_ADD_BYTES = 100 * 1024 * 1024;
export const MAX_ASPECT_RATIO = 1024;
export const MAX_IMAGE_HEIGHT = 16_384;
export const MAX_EMBEDDED_BASE64 = 256 * 1024 * 1024;
export const INITIAL_IMAGE_SIDE = 480;
export const MIN_IMAGE_WIDTH = 16;
export const MAX_IMAGE_WIDTH = 16_384;
export const MAX_IMAGE_LABEL = 120;
export const imageIdPattern = /^[0-9a-f]{64}$/;

export const imageTypes: Record<ImageType, string> = {
  png: 'image/png', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
};

function u16be(bytes: Uint8Array, at: number) {
  return at + 2 <= bytes.length ? bytes[at] << 8 | bytes[at + 1] : -1;
}

function u16le(bytes: Uint8Array, at: number) {
  return at + 2 <= bytes.length ? bytes[at] | bytes[at + 1] << 8 : -1;
}

function u24le(bytes: Uint8Array, at: number) {
  return at + 3 <= bytes.length ? bytes[at] | bytes[at + 1] << 8 | bytes[at + 2] << 16 : -1;
}

function u32(bytes: Uint8Array, at: number, little: boolean) {
  if (at + 4 > bytes.length) return -1;
  return new DataView(bytes.buffer, bytes.byteOffset + at, 4).getUint32(0, little);
}

function ascii(bytes: Uint8Array, at: number, text: string) {
  if (at + text.length > bytes.length) return false;
  for (let i = 0; i < text.length; i++) if (bytes[at + i] !== text.charCodeAt(i)) return false;
  return true;
}

function sized(type: ImageType, w: number, h: number, finished: boolean): ImageInfo | null {
  return w > 0 && h > 0 ? { type, w, h, finished } : null;
}

function jpegSize(bytes: Uint8Array): ImageInfo | null {
  let at = 2;
  while (at + 1 < bytes.length) {
    if (bytes[at] !== 0xFF) return null;
    while (at + 1 < bytes.length && bytes[at + 1] === 0xFF) at++;
    if (at + 1 >= bytes.length) return null;
    const marker = bytes[at + 1];
    if (marker >= 0xC0 && marker <= 0xCF && marker !== 0xC4 && marker !== 0xC8 && marker !== 0xCC) {
      const h = u16be(bytes, at + 5);
      const w = u16be(bytes, at + 7);
      if (w < 0 || h < 0) return null;
      return sized('jpeg', w, h, Math.max(w, h) <= MAX_STORED_SIDE);
    }
    if (marker === 0xD9 || marker === 0xDA) return null;
    if (marker === 0x01 || (marker >= 0xD0 && marker <= 0xD8)) { at += 2; continue; }
    const length = u16be(bytes, at + 2);
    if (length < 2) return null;
    at += 2 + length;
  }
  return null;
}

function webpSize(bytes: Uint8Array): ImageInfo | null {
  if (ascii(bytes, 12, 'VP8X')) {
    if (bytes.length < 30) return null;
    const flags = bytes[20];
    const w = 1 + u24le(bytes, 24);
    const h = 1 + u24le(bytes, 27);
    const animated = (flags & 2) !== 0;
    const alpha = (flags & 0x10) !== 0;
    return sized('webp', w, h, animated || (alpha && Math.max(w, h) <= MAX_STORED_SIDE));
  }
  if (ascii(bytes, 12, 'VP8L')) {
    if (bytes[20] !== 0x2F) return null;
    const n = u32(bytes, 21, true);
    if (n < 0) return null;
    return sized('webp', (n & 0x3FFF) + 1, ((n >>> 14) & 0x3FFF) + 1, false);
  }
  if (ascii(bytes, 12, 'VP8 ')) {
    if (bytes[23] !== 0x9D || bytes[24] !== 0x01 || bytes[25] !== 0x2A) return null;
    const w = u16le(bytes, 26);
    const h = u16le(bytes, 28);
    if (w < 0 || h < 0) return null;
    return sized('webp', w & 0x3FFF, h & 0x3FFF, false);
  }
  return null;
}

export function imageInfo(bytes: Uint8Array): ImageInfo | null {
  if (bytes[0] === 0x89 && ascii(bytes, 1, 'PNG\r\n\x1A\n')) {
    const w = u32(bytes, 16, false);
    const h = u32(bytes, 20, false);
    return w < 0 || h < 0 ? null : sized('png', w, h, false);
  }
  if (ascii(bytes, 0, 'GIF87a') || ascii(bytes, 0, 'GIF89a')) {
    const w = u16le(bytes, 6);
    const h = u16le(bytes, 8);
    return w < 0 || h < 0 ? null : sized('gif', w, h, true);
  }
  if (ascii(bytes, 0, 'RIFF') && ascii(bytes, 8, 'WEBP')) return webpSize(bytes);
  if (bytes[0] === 0xFF && bytes[1] === 0xD8 && bytes[2] === 0xFF) return jpegSize(bytes);
  return null;
}

const sipsBrands = new Set(['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'mif1', 'msf1', 'avif', 'avis']);

export function needsSips(bytes: Uint8Array): boolean {
  if (ascii(bytes, 4, 'ftyp') && bytes.length >= 12) {
    return sipsBrands.has(String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]));
  }
  return ascii(bytes, 0, 'II*\0') || ascii(bytes, 0, 'MM\0*');
}

export function imageSize(box: Box): { w: number; h: number } | undefined {
  if (!box.image) return undefined;
  const w = box.width ?? box.image.w;
  return { w, h: w * box.image.h / box.image.w };
}

export function maxBoxWidth(box: Box): number {
  if (!box.image) return MAX_IMAGE_WIDTH;
  return Math.min(MAX_IMAGE_WIDTH, Math.max(MIN_IMAGE_WIDTH, MAX_IMAGE_HEIGHT * box.image.w / box.image.h));
}

export function imageIds(board: Board): string[] {
  const ids = new Set<string>();
  const visit = (current: Board) => {
    for (const box of [...Object.values(current.boxes), ...Object.values(current.detached ?? {})]) {
      if (box.image) ids.add(box.image.id);
      if (box.subboard) visit(box.subboard);
    }
  };
  visit(board);
  return [...ids].sort();
}

export function imageLabel(filename: string): string {
  const base = filename.split('/').pop() ?? '';
  const stem = base.replace(/\.[^.]*$/, '').trim();
  return Array.from(stem).slice(0, MAX_IMAGE_LABEL).join('').trim() || 'Image';
}

export function imageAddress(id: string, version = 0) {
  return `whiteboard-image://store/${id}${version ? `?v=${version}` : ''}`;
}

export const boardImageChannels = {
  add: 'board-images:add',
  pending: 'board-images:pending',
  replace: 'board-images:replace',
  replaced: 'board-images:replaced',
  hasPng: 'board-images:has-png',
  cachePng: 'board-images:cache-png',
  read: 'board-images:read',
  fits: 'board-images:fits',
} as const;

export type AddedImage = { id: string; name: string; stored: boolean };
export type ImageAddResult = AddedImage | { error: string };

export interface BoardImagesBridge {
  add(name: string, bytes: Uint8Array): Promise<ImageAddResult>;
  pending(id: string): Promise<Uint8Array | null>;
  replace(id: string, bytes: Uint8Array): Promise<boolean>;
  hasPng(id: string): Promise<boolean>;
  cachePng(id: string, bytes: Uint8Array): Promise<boolean>;
  read(id: string): Promise<Uint8Array | null>;
  fits(document: string, ids: string[]): Promise<boolean>;
  onReplaced(callback: (id: string) => void): () => void;
}

declare global {
  interface Window {
    boardImages: BoardImagesBridge;
  }
}
