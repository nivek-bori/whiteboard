import type { Board, Box } from './board';
import { orderedBoxes } from './commands';
import { clipArrow } from './geometry';

import { previewSize, type BoardMiniature, type PreviewBox } from './board-library';

function lineColumns(line: string) {
  let columns = 0;
  for (const character of line) {
    columns += character === '\t' ? 4 - columns % 4 : 1;
  }
  return columns;
}

function estimateBox(box: Box) {
  const columns = box.text.split(/\r\n?|\n/).map(lineColumns);
  const characterWidth = 13;
  const lineHeight = 32.4;
  const wrapAt = box.width === undefined ? Infinity : Math.max(1, Math.floor(box.width / characterWidth));
  let width = 16;
  let lines = 0;
  for (const count of columns) {
    width = Math.max(width, count * characterWidth);
    lines += Math.max(1, Math.ceil(count / wrapAt));
  }
  return { x: box.x, y: box.y, w: box.width ?? width, h: lines * lineHeight };
}

export function makeBoardMiniature(board: Board): BoardMiniature {
  const ordered = orderedBoxes(board);
  if (ordered.length === 0) return { boxes: [], arrows: [] };

  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  const boxes: PreviewBox[] = [];
  const sampleCount = Math.min(ordered.length, 80);
  const sampleInterval = (ordered.length - 1) / Math.max(1, sampleCount - 1);

  for (const [index, [id, box]] of ordered.entries()) {
    const rect = estimateBox(box);
    left = Math.min(left, rect.x);
    top = Math.min(top, rect.y);
    right = Math.max(right, rect.x + rect.w);
    bottom = Math.max(bottom, rect.y + rect.h);
    if (index === Math.round(boxes.length * sampleInterval)) {
      const label = box.text.trim().split(/\r\n?|\n/, 1)[0];
      const lines: string[] = [];
      const wrap = box.width === undefined ? 96 : Math.max(1, Math.floor(box.width / 13));
      for (const line of box.text.replace(/\r\n?/g, '\n').split('\n', 4)) {
        const characters = Array.from(line.slice(0, 384));
        for (let i = 0; i < Math.max(characters.length, 1) && lines.length < 4; i += wrap) {
          lines.push(characters.slice(i, i + Math.min(wrap, 96)).join(''));
        }
        if (lines.length === 4) break;
      }
      boxes.push({ ...rect, id, label: [...label.slice(0, 64)].slice(0, 24).join(''), lines, fontSize: 24 });
    }
  }

  const margin = 14;
  const width = right - left;
  const height = bottom - top;
  const scale = Math.min(1.25, (previewSize.width - 2 * margin) / width, (previewSize.height - 2 * margin) / height);
  const offsetX = (previewSize.width - width * scale) / 2;
  const offsetY = (previewSize.height - height * scale) / 2;
  const positioned = boxes.map(({ x, y, w, h, ...box }) => ({
    ...box,
    fontSize: box.fontSize * scale,
    x: (x - left) * scale + offsetX,
    y: (y - top) * scale + offsetY,
    w: w * scale,
    h: h * scale,
  }));

  const byId = new Map(positioned.map((box) => [box.id, box]));
  const arrows: BoardMiniature['arrows'] = [];
  for (const [id, { from, to }] of Object.entries(board.arrows)) {
    if (arrows.length >= 120) break;
    const start = byId.get(from);
    const end = byId.get(to);
    if (!start || !end) continue;
    const arrow = clipArrow(start, end);
    if (arrow) arrows.push({ id, ...arrow });
  }

  return { boxes: positioned, arrows };
}
