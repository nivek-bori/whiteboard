import { imageAddress, MAX_STORED_SIDE } from '../../shared/board-image';

type Output = 'image/png' | 'image/jpeg' | 'image/webp';

const versions = new Map<string, number>();
const listeners = new Map<string, Set<(address: string) => void>>();
const settling = new Map<string, Promise<void>>();
const pngs = new Map<string, Promise<boolean>>();
const failed = new Set<string>();
const fresh = new Set<string>();
let queue: Promise<unknown> = Promise.resolve();
let subscribed = false;

function serial<T>(task: () => Promise<T>): Promise<T> {
  const next = queue.then(task, task);
  queue = next.catch(() => {});
  return next;
}

function subscribe() {
  if (subscribed || !window.boardImages) return;
  subscribed = true;
  window.boardImages.onReplaced(id => {
    const version = (versions.get(id) ?? 0) + 1;
    versions.set(id, version);
    for (const listener of listeners.get(id) ?? []) listener(imageAddress(id, version));
  });
}

export function currentAddress(id: string) {
  subscribe();
  return imageAddress(id, versions.get(id) ?? 0);
}

export function onImageReplaced(id: string, listener: (address: string) => void) {
  subscribe();
  const set = listeners.get(id) ?? new Set();
  set.add(listener);
  listeners.set(id, set);
  return () => {
    set.delete(listener);
    if (!set.size) listeners.delete(id);
  };
}

export function markNewImages(ids: readonly string[]) {
  for (const id of ids) fresh.add(id);
}

async function hasTransparency(bitmap: ImageBitmap) {
  const scale = Math.min(1, 256 / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));
  const small = await createImageBitmap(bitmap, { resizeWidth: w, resizeHeight: h, resizeQuality: 'medium' });
  try {
    const canvas = new OffscreenCanvas(w, h);
    const context = canvas.getContext('2d', { willReadFrequently: true })!;
    context.drawImage(small, 0, 0);
    const data = context.getImageData(0, 0, w, h).data;
    for (let i = 3; i < data.length; i += 4) if (data[i] < 255) return true;
    return false;
  } finally {
    small.close();
  }
}

async function encode(bytes: Uint8Array, output: Output | 'stored'): Promise<Uint8Array> {
  let bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)]));
  try {
    const longest = Math.max(bitmap.width, bitmap.height);
    if (longest > MAX_STORED_SIDE) {
      const scale = MAX_STORED_SIDE / longest;
      const resized = await createImageBitmap(bitmap, {
        resizeWidth: Math.max(1, Math.round(bitmap.width * scale)),
        resizeHeight: Math.max(1, Math.round(bitmap.height * scale)),
        resizeQuality: 'high',
      });
      bitmap.close();
      bitmap = resized;
    }
    const type = output === 'stored' ? await hasTransparency(bitmap) ? 'image/webp' : 'image/jpeg' : output;
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    canvas.getContext('bitmaprenderer')!.transferFromImageBitmap(bitmap);
    const blob = await canvas.convertToBlob({ type, quality: 0.92 });
    if (blob.type !== type) throw new Error(`This Mac couldn’t make ${type}.`);
    return new Uint8Array(await blob.arrayBuffer());
  } finally {
    bitmap.close();
  }
}

async function makePng(id: string) {
  if (await window.boardImages.hasPng(id)) return true;
  const bytes = await window.boardImages.read(id);
  if (!bytes) return false;
  return window.boardImages.cachePng(id, await encode(bytes, 'image/png'));
}

export function ensurePng(id: string): Promise<boolean> {
  const existing = pngs.get(id);
  if (existing) return existing;
  const task = serial(() => makePng(id)).catch(() => false).then(made => {
    if (!made) pngs.delete(id);
    return made;
  });
  pngs.set(id, task);
  return task;
}

export function settleImage(id: string): Promise<void> {
  if (failed.has(id) || !window.boardImages) return Promise.resolve();
  const existing = settling.get(id);
  if (existing) return existing;
  const task = serial(async () => {
    if (fresh.delete(id)) await makePng(id).catch(() => false);
    const bytes = await window.boardImages.pending(id);
    if (!bytes) return;
    if (!await window.boardImages.replace(id, await encode(bytes, 'stored'))) failed.add(id);
  }).catch(() => { failed.add(id); });
  settling.set(id, task);
  return task;
}
