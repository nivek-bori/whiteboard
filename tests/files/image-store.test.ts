import { execFileSync } from 'node:child_process';
import { chmod, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { imageInfo } from '../../src/shared/board-image';
import {
  addImage, decodeImages, hashImage, lookup, persistImages, putBytes, readImage, useImageFolder,
} from '../../src/main/image-store';
import { jpegHeader, png } from '../fixtures/image-bytes';

describe('image store', () => {
  let directory: string;
  let images: string;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'whiteboard-images-'));
    images = join(directory, 'images');
    useImageFolder(images);
  });

  afterEach(async () => {
    await chmod(images, 0o700).catch(() => {});
    useImageFolder(undefined);
    await rm(directory, { recursive: true, force: true });
  });

  it('stores the same input once under the hash of the original bytes', async () => {
    const input = png(30, 20);
    const first = await addImage(input);
    const second = await addImage(input);
    expect(first).toEqual({ id: hashImage(input), stored: true });
    expect(second).toEqual(first);
    expect(await readdir(images)).toEqual([first.id]);
    expect((await readFile(join(images, first.id))).equals(input)).toBe(true);
  });

  it('lets finished bytes replace unfinished ones, never the reverse', async () => {
    const original = png(40, 30);
    const { id } = await addImage(original);
    expect(lookup(id)?.finished).toBe(false);
    const converted = jpegHeader(40, 30, 50);
    expect(await putBytes(id, converted)).toBe(true);
    expect((await readImage(id))?.equals(converted)).toBe(true);
    expect(await putBytes(id, png(40, 30, 255, 9))).toBe(true);
    expect((await readImage(id))?.equals(converted)).toBe(true);
    expect(await putBytes(id, jpegHeader(40, 30, 99))).toBe(true);
    expect((await readImage(id))?.equals(converted)).toBe(true);
    useImageFolder(images);
    expect(lookup(id)).toMatchObject({ type: 'jpeg', w: 40, h: 30, finished: true, size: converted.length });
  });

  it('keeps bytes in memory when the folder cannot be written and persists them later', async () => {
    await chmod(images, 0o500);
    const input = png(12, 12);
    const result = await addImage(input);
    expect(result.stored).toBe(false);
    expect((await readImage(result.id))?.equals(input)).toBe(true);
    expect(await persistImages([result.id])).toBe(false);
    expect(await readdir(images)).toEqual([]);
    await chmod(images, 0o700);
    expect(await persistImages([result.id])).toBe(true);
    expect(await readdir(images)).toEqual([result.id]);
    expect(await addImage(input)).toEqual({ id: result.id, stored: true });
  });

  it('rejects unsupported data, too many pixels and extreme ratios', async () => {
    await expect(addImage(Buffer.from('plain text'))).rejects.toThrow('supported image');
    await expect(addImage(png(1, 1).fill(0, 16, 24).fill(0x40, 18, 19).fill(0x40, 22, 23))).rejects.toThrow('megapixels');
    const tall = png(1, 1);
    tall.writeUInt32BE(1025, 20);
    await expect(addImage(tall)).rejects.toThrow('too tall');
    await expect(addImage(Buffer.alloc(50 * 1024 * 1024 + 1))).rejects.toThrow('50 MB');
    expect(await readdir(images)).toEqual([]);
  });

  it('refuses bad embedded entries by name', async () => {
    const id = 'a'.repeat(64);
    const data = png(3, 3).toString('base64');
    await expect(decodeImages({ ['A'.repeat(64)]: `data:image/png;base64,${data}` })).rejects.toThrow(`images.${'A'.repeat(64)}: use a lowercase`);
    await expect(decodeImages({ [id]: 42 })).rejects.toThrow(`images.${id}: expected an image data URL`);
    await expect(decodeImages({ [id]: `data:image/png,${data}` })).rejects.toThrow('expected base64');
    await expect(decodeImages({ [id]: `data:image/png;base64,${data}!` })).rejects.toThrow('invalid base64');
    await expect(decodeImages({ [id]: `data:image/png;base64,${Buffer.from('nope').toString('base64')}` })).rejects.toThrow('not a PNG');
    expect(await readdir(images)).toEqual([]);
    await decodeImages({ [id]: `data:image/jpeg;base64,${data}` });
    expect(lookup(id)).toMatchObject({ type: 'png', w: 3, h: 3 });
  });

  it('converts a small HEIC to JPEG without enlarging it', async () => {
    const source = join(directory, 'small.png');
    const heic = join(directory, 'small.heic');
    await writeFile(source, png(400, 300));
    execFileSync('/usr/bin/sips', ['-s', 'format', 'heic', source, '--out', heic], { stdio: 'ignore' });
    const input = await readFile(heic);
    const { id } = await addImage(input);
    expect(id).toBe(hashImage(input));
    expect(imageInfo((await readImage(id))!)).toEqual({ type: 'jpeg', w: 400, h: 300, finished: true });
  });

  it('works from memory alone without a folder', async () => {
    useImageFolder(undefined);
    const input = png(5, 5);
    const { id, stored } = await addImage(input);
    expect(stored).toBe(false);
    expect((await readImage(id))?.equals(input)).toBe(true);
  });
});
