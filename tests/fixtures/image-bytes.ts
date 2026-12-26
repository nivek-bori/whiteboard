import { crc32, deflateSync } from 'node:zlib';

function chunk(type: string, data: Buffer) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

export function png(w: number, h: number, alpha = 255, seed = 0) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(w, 0);
  header.writeUInt32BE(h, 4);
  header[8] = 8;
  header[9] = 6;
  const rows: Buffer[] = [];
  for (let y = 0; y < h; y++) {
    const row = Buffer.alloc(1 + w * 4);
    for (let x = 0; x < w; x++) {
      row[1 + x * 4] = (x * 7 + seed) & 255;
      row[2 + x * 4] = (y * 5 + seed) & 255;
      row[3 + x * 4] = (x + y + seed) & 255;
      row[4 + x * 4] = alpha;
    }
    rows.push(row);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.concat(rows))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

export function jpegHeader(w: number, h: number, padding = 0) {
  const app0 = Buffer.from([0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46, 0x00, 1, 1, 0, 0, 1, 0, 1, 0, 0]);
  const sof = Buffer.from([0xFF, 0xFF, 0xC0, 0x00, 0x11, 8, h >> 8, h & 255, w >> 8, w & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]);
  return Buffer.concat([Buffer.from([0xFF, 0xD8]), app0, sof, Buffer.alloc(padding, 0x55), Buffer.from([0xFF, 0xD9])]);
}

export function gifHeader(w: number, h: number) {
  const bytes = Buffer.alloc(13);
  bytes.write('GIF89a', 0, 'latin1');
  bytes.writeUInt16LE(w, 6);
  bytes.writeUInt16LE(h, 8);
  return bytes;
}

function riff(body: Buffer) {
  const head = Buffer.alloc(12);
  head.write('RIFF', 0, 'latin1');
  head.writeUInt32LE(body.length + 4, 4);
  head.write('WEBP', 8, 'latin1');
  return Buffer.concat([head, body]);
}

export function webpX(w: number, h: number, flags: number) {
  const body = Buffer.alloc(18);
  body.write('VP8X', 0, 'latin1');
  body.writeUInt32LE(10, 4);
  body[8] = flags;
  body.writeUIntLE(w - 1, 12, 3);
  body.writeUIntLE(h - 1, 15, 3);
  return riff(body);
}

export function webpLossless(w: number, h: number) {
  const body = Buffer.alloc(13);
  body.write('VP8L', 0, 'latin1');
  body.writeUInt32LE(5, 4);
  body[8] = 0x2F;
  body.writeUInt32LE(((h - 1) << 14 | (w - 1)) >>> 0, 9);
  return riff(body);
}

export function webpLossy(w: number, h: number) {
  const body = Buffer.alloc(18);
  body.write('VP8 ', 0, 'latin1');
  body.writeUInt32LE(10, 4);
  body[11] = 0x9D;
  body[12] = 0x01;
  body[13] = 0x2A;
  body.writeUInt16LE(w, 14);
  body.writeUInt16LE(h, 16);
  return riff(body);
}
