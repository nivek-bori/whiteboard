import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { chmodSync, closeSync, fstatSync, mkdirSync, openSync, readFileSync, readSync } from 'node:fs';
import { mkdtemp, open, readFile, rename, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  imageIdPattern, imageInfo, imageTypes, MAX_ASPECT_RATIO, MAX_INPUT_BYTES, MAX_INPUT_PIXELS, MAX_INPUT_SIDE,
  MAX_STORED_SIDE, needsSips, type ImageInfo, type ImageType,
} from '../shared/board-image';

export interface StoredImage {
  type: ImageType;
  w: number;
  h: number;
  size: number;
  finished: boolean;
}

let folder: string | undefined;
const memory = new Map<string, Buffer>();
const known = new Map<string, StoredImage>();
const headerBytes = 256 * 1024;

export function useImageFolder(directory: string | undefined) {
  folder = directory;
  known.clear();
  if (!directory) return;
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  chmodSync(directory, 0o700);
}

export function hashImage(bytes: Uint8Array) {
  return createHash('sha256').update(bytes).digest('hex');
}

function entry(info: ImageInfo, size: number): StoredImage {
  return { type: info.type, w: info.w, h: info.h, size, finished: info.finished };
}

export function checkImage(info: ImageInfo | null): asserts info is ImageInfo {
  if (!info) throw new Error('This file isn’t a supported image.');
  if (info.w > MAX_INPUT_SIDE || info.h > MAX_INPUT_SIDE) throw new Error('This image is wider or taller than 65,535 pixels.');
  if (info.w * info.h > MAX_INPUT_PIXELS) throw new Error('This image has more than 100 megapixels.');
  if (info.h / info.w > MAX_ASPECT_RATIO) throw new Error('This image is too tall for its width.');
}

function run(file: string, args: string[]) {
  return new Promise<string>((resolve, reject) => {
    execFile(file, args, { timeout: 20_000, maxBuffer: 1024 * 1024 }, (error, stdout) => {
      if (error) reject(error);
      else resolve(stdout);
    });
  });
}

export async function sips(input: Buffer, max: number): Promise<Buffer> {
  const directory = await mkdtemp(join(tmpdir(), 'whiteboard-sips-'));
  try {
    const source = join(directory, 'input');
    const output = join(directory, 'output.jpg');
    await writeFile(source, input, { mode: 0o600 });
    const report = await run('/usr/bin/sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', source]);
    const w = Number(/pixelWidth:\s*(\d+)/.exec(report)?.[1]);
    const h = Number(/pixelHeight:\s*(\d+)/.exec(report)?.[1]);
    if (!(w > 0) || !(h > 0)) throw new Error('This file isn’t a supported image.');
    if (w > MAX_INPUT_SIDE || h > MAX_INPUT_SIDE || w * h > MAX_INPUT_PIXELS) {
      throw new Error('This image has more than 100 megapixels.');
    }
    await run('/usr/bin/sips', ['-s', 'format', 'jpeg', ...(Math.max(w, h) > max ? ['-Z', String(max)] : []), source, '--out', output]);
    return await readFile(output);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function writeToFolder(id: string, bytes: Buffer) {
  if (!folder) throw new Error('No image folder.');
  const temp = join(folder, `.${id}-${randomUUID()}.tmp`);
  try {
    const handle = await open(temp, 'wx', 0o600);
    try {
      await handle.writeFile(bytes);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(temp, join(folder, id));
  } catch (error) {
    await unlink(temp).catch(() => {});
    throw error;
  }
}

export function lookup(id: string): StoredImage | undefined {
  const cached = known.get(id);
  if (cached) return cached;
  const held = memory.get(id);
  if (held) {
    const info = imageInfo(held);
    if (!info) return undefined;
    known.set(id, entry(info, held.length));
    return known.get(id);
  }
  if (!folder || !imageIdPattern.test(id)) return undefined;
  let descriptor: number | undefined;
  try {
    descriptor = openSync(join(folder, id), 'r');
    const size = fstatSync(descriptor).size;
    const header = Buffer.alloc(Math.min(size, headerBytes));
    readSync(descriptor, header, 0, header.length, 0);
    const info = imageInfo(header) ?? (size > header.length ? imageInfo(readFileSync(join(folder, id))) : null);
    if (!info) return undefined;
    known.set(id, entry(info, size));
    return known.get(id);
  } catch {
    return undefined;
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
  }
}

export async function readImage(id: string): Promise<Buffer | undefined> {
  const held = memory.get(id);
  if (held) return held;
  if (!folder || !imageIdPattern.test(id)) return undefined;
  try {
    const bytes = await readFile(join(folder, id));
    const info = imageInfo(bytes);
    if (!info) throw new Error('Unreadable image.');
    known.set(id, entry(info, bytes.length));
    return bytes;
  } catch {
    known.delete(id);
    return undefined;
  }
}

export async function putBytes(id: string, bytes: Buffer): Promise<boolean> {
  const info = imageInfo(bytes);
  checkImage(info);
  const existing = lookup(id);
  if (existing && !(info.finished && !existing.finished)) return !memory.has(id);
  known.set(id, entry(info, bytes.length));
  try {
    await writeToFolder(id, bytes);
    memory.delete(id);
    return true;
  } catch {
    memory.set(id, bytes);
    return false;
  }
}

export async function addImage(input: Buffer): Promise<{ id: string; stored: boolean }> {
  if (input.length > MAX_INPUT_BYTES) throw new Error('This image is larger than 50 MB.');
  const id = hashImage(input);
  if (lookup(id) && await readImage(id)) return { id, stored: !memory.has(id) };
  const bytes = needsSips(input) ? await sips(input, MAX_STORED_SIDE) : input;
  checkImage(imageInfo(bytes));
  return { id, stored: await putBytes(id, bytes) };
}

export async function persistImages(ids: readonly string[]): Promise<boolean> {
  let remaining = false;
  for (const id of ids) {
    const bytes = memory.get(id);
    if (!bytes) continue;
    try {
      await writeToFolder(id, bytes);
      memory.delete(id);
    } catch {
      remaining = true;
    }
  }
  return !remaining;
}

const base64Pattern = /^[A-Za-z0-9+/]*={0,2}$/;

export async function decodeImages(images: Record<string, unknown>): Promise<Map<string, boolean>> {
  const decoded: [string, Buffer][] = [];
  const finished = new Map<string, boolean>();
  for (const [id, value] of Object.entries(images)) {
    const fail = (reason: string) => new Error(`images.${id}: ${reason}`);
    if (!imageIdPattern.test(id)) throw fail('use a lowercase SHA-256 hex image ID');
    if (typeof value !== 'string' || !value.startsWith('data:image/')) throw fail('expected an image data URL');
    const marker = value.indexOf(';base64,');
    if (marker < 0) throw fail('expected base64 image data');
    const data = value.slice(marker + 8);
    if (data.length % 4 !== 0 || !base64Pattern.test(data)) throw fail('invalid base64');
    const bytes = Buffer.from(data, 'base64');
    const info = imageInfo(bytes);
    if (!info) throw fail('not a PNG, JPEG, WebP or GIF image');
    try { checkImage(info); } catch (error) { throw fail((error as Error).message); }
    decoded.push([id, bytes]);
    finished.set(id, info.finished);
  }
  for (const [id, bytes] of decoded) await putBytes(id, bytes);
  return finished;
}

export function base64Length(size: number) {
  return Math.ceil(size / 3) * 4;
}

export function embeddedSize(ids: readonly string[]) {
  let total = 0;
  for (const id of ids) {
    const image = lookup(id);
    if (image) total += base64Length(image.size);
  }
  return total;
}

export function dataUrlPrefix(type: ImageType) {
  return `data:${imageTypes[type]};base64,`;
}

