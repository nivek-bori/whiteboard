import { describe, expect, it } from 'vitest';
import { parseBoard, parseBoardFile, serializeBoard } from '../../src/shared/board';
import { imageIds, imageInfo, imageLabel, imageSize, maxBoxWidth, needsSips } from '../../src/shared/board-image';
import { gifHeader, jpegHeader, png, webpLossless, webpLossy, webpX } from '../fixtures/image-bytes';

const idA = 'a'.repeat(64);
const idB = 'b'.repeat(64);
const idC = 'c'.repeat(64);

describe('image headers', () => {
  it('reads the size of every supported format', () => {
    expect(imageInfo(png(300, 200))).toEqual({ type: 'png', w: 300, h: 200, finished: false });
    expect(imageInfo(gifHeader(40, 30))).toEqual({ type: 'gif', w: 40, h: 30, finished: true });
    expect(imageInfo(jpegHeader(800, 600))).toEqual({ type: 'jpeg', w: 800, h: 600, finished: true });
    expect(imageInfo(webpX(1000, 500, 0x10))).toEqual({ type: 'webp', w: 1000, h: 500, finished: true });
    expect(imageInfo(webpLossless(321, 123))).toEqual({ type: 'webp', w: 321, h: 123, finished: false });
    expect(imageInfo(webpLossy(640, 480))).toEqual({ type: 'webp', w: 640, h: 480, finished: false });
  });

  it('decides finished bytes from the header alone', () => {
    expect(imageInfo(jpegHeader(4096, 100))?.finished).toBe(true);
    expect(imageInfo(jpegHeader(4097, 100))?.finished).toBe(false);
    expect(imageInfo(jpegHeader(100, 4097))?.finished).toBe(false);
    expect(imageInfo(webpX(5000, 5000, 0x02))?.finished).toBe(true);
    expect(imageInfo(webpX(4096, 10, 0x10))?.finished).toBe(true);
    expect(imageInfo(webpX(4097, 10, 0x10))?.finished).toBe(false);
    expect(imageInfo(webpX(100, 100, 0))?.finished).toBe(false);
    expect(imageInfo(png(1, 1))?.finished).toBe(false);
    expect(imageInfo(gifHeader(9000, 9000))?.finished).toBe(true);
  });

  it('returns null for truncated or unknown input without reading past the end', () => {
    for (const bytes of [png(10, 10), jpegHeader(10, 10), gifHeader(10, 10), webpX(10, 10, 0x10), webpLossless(10, 10), webpLossy(10, 10)]) {
      for (const length of [0, 3, 9, 12, 16, 22, 25, 28]) {
        const info = imageInfo(bytes.subarray(0, Math.min(length, bytes.length - 1)));
        if (info) expect(info.w * info.h).toBeGreaterThan(0);
      }
    }
    expect(imageInfo(png(10, 10).subarray(0, 20))).toBeNull();
    expect(imageInfo(jpegHeader(10, 10).subarray(0, 24))).toBeNull();
    expect(imageInfo(Buffer.from('not an image'))).toBeNull();
    expect(imageInfo(gifHeader(0, 10))).toBeNull();
  });

  it('recognizes input that needs sips', () => {
    const ftyp = (brand: string) => Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from(`ftyp${brand}`, 'latin1'), Buffer.alloc(8)]);
    expect(needsSips(ftyp('heic'))).toBe(true);
    expect(needsSips(ftyp('avif'))).toBe(true);
    expect(needsSips(ftyp('mif1'))).toBe(true);
    expect(needsSips(ftyp('isom'))).toBe(false);
    expect(needsSips(Buffer.from('II*\0rest', 'latin1'))).toBe(true);
    expect(needsSips(Buffer.from('MM\0*rest', 'latin1'))).toBe(true);
    expect(needsSips(png(2, 2))).toBe(false);
  });
});

describe('image boxes', () => {
  it('derives height and the maximum width from the aspect ratio', () => {
    expect(imageSize({ x: 0, y: 0, text: 'T' })).toBeUndefined();
    expect(imageSize({ x: 0, y: 0, text: 'T', width: 480, image: { id: idA, w: 8064, h: 6048 } })).toEqual({ w: 480, h: 360 });
    expect(imageSize({ x: 0, y: 0, text: 'T', image: { id: idA, w: 300, h: 150 } })).toEqual({ w: 300, h: 150 });
    expect(maxBoxWidth({ x: 0, y: 0, text: 'T' })).toBe(16_384);
    expect(maxBoxWidth({ x: 0, y: 0, text: 'T', image: { id: idA, w: 100, h: 400 } })).toBe(4096);
    expect(maxBoxWidth({ x: 0, y: 0, text: 'T', image: { id: idA, w: 400, h: 100 } })).toBe(16_384);
    expect(maxBoxWidth({ x: 0, y: 0, text: 'T', image: { id: idA, w: 1, h: 2000 } })).toBe(16);
  });

  it('collects sorted unique IDs from nested and detached boards', () => {
    const board = parseBoard(JSON.stringify({
      schemaVersion: 1,
      boxes: {
        a: { x: 0, y: 0, text: 'A', image: { id: idC, w: 1, h: 1 } },
        b: { x: 0, y: 0, text: 'B', image: { id: idA, w: 1, h: 1 }, subboard: {
          schemaVersion: 1, arrows: {},
          boxes: { inner: { x: 0, y: 0, text: 'I', image: { id: idC, w: 2, h: 2 } } },
        } },
      },
      detached: {
        d: { x: 0, y: 0, text: 'D', subboard: {
          schemaVersion: 1, arrows: {},
          boxes: { deep: { x: 0, y: 0, text: 'E', image: { id: idB, w: 2, h: 2 } } },
        } },
      },
      arrows: {},
    }));
    expect(imageIds(board)).toEqual([idA, idB, idC]);
  });

  it('keeps the image reference through a save and rejects a bad one', () => {
    const board = parseBoard(JSON.stringify({ schemaVersion: 1, arrows: {},
      boxes: { p: { x: 1, y: 2, text: 'Lab setup', width: 480, aiProtected: true, image: { h: 6048, w: 8064, id: idA } } } }));
    const saved = JSON.parse(serializeBoard(board));
    expect(saved.boxes.p).toEqual({ x: 1, y: 2, text: 'Lab setup', width: 480, aiProtected: true, image: { id: idA, w: 8064, h: 6048 } });
    expect(Object.keys(saved.boxes.p.image)).toEqual(['id', 'w', 'h']);
    const bad = (image: unknown, width?: number) => () => parseBoard(JSON.stringify({ schemaVersion: 1, arrows: {},
      boxes: { p: { x: 0, y: 0, text: 'P', ...(width ? { width } : {}), image } } }));
    expect(bad({ id: 'A'.repeat(64), w: 1, h: 1 })).toThrow('boxes.p.image.id');
    expect(bad({ id: idA, w: 0, h: 1 })).toThrow('boxes.p.image.w');
    expect(bad({ id: idA, w: 1, h: 1, extra: 1 })).toThrow('unknown field');
    expect(bad({ id: idA, w: 10, h: 1000 }, 200)).toThrow('boxes.p.image: the displayed height exceeds 16384');
    expect(bad({ id: idA, w: 10, h: 1000 }, 160)).not.toThrow();
  });

  it('separates the root images map in files only', () => {
    const text = JSON.stringify({ images: { [idA]: 'data:image/png;base64,AA==' }, schemaVersion: 1, boxes: {}, arrows: {} });
    expect(parseBoardFile(text).images).toEqual({ [idA]: 'data:image/png;base64,AA==' });
    expect(parseBoardFile(text).board.boxes).toEqual({});
    expect(() => parseBoard(text)).toThrow('images: unknown field');
    expect(() => parseBoardFile(JSON.stringify({ images: [], schemaVersion: 1, boxes: {}, arrows: {} }))).toThrow('images: expected an object');
    expect(() => parseBoardFile('{"images":{},"images":{},"schemaVersion":1,"boxes":{},"arrows":{}}')).toThrow('duplicate key');
  });

  it('labels images by file stem', () => {
    expect(imageLabel('/Users/me/Lab setup.HEIC')).toBe('Lab setup');
    expect(imageLabel('')).toBe('Image');
    expect(imageLabel('   .png')).toBe('Image');
    expect(imageLabel('x'.repeat(200) + '.png')).toHaveLength(120);
  });
});
