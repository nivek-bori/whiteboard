import type { TreeLayoutMode } from './tree-layout-mode';
import type { Board, Box } from './board';
import { defaultFont, type BoardFont } from './board-style';
import { layoutTrees } from './trees';
import type { Rect } from './geometry';

function lineColumns(line: string) {
  let columns = 0;
  for (const character of line) {
    columns += character === '\t' ? 4 - columns % 4 : 1;
  }
  return columns;
}

const averageCharacterWidth: Record<BoardFont, number> = { draw: 13, sans: 12, serif: 12, mono: 14.45, times: 11 };

export function estimatedCharacterWidth(font = defaultFont) {
  return averageCharacterWidth[font];
}

function estimateBox(box: Box, maxTextWidth?: number | null) {
  const columns = box.text.split(/\r\n?|\n/).map(lineColumns);
  const characterWidth = estimatedCharacterWidth(box.font);
  const lineHeight = 32.4;
  const limit = box.width ?? maxTextWidth ?? Infinity;
  const wrapAt = Math.max(1, Math.floor(limit / characterWidth));
  let width = 16;
  let lines = 0;
  for (const count of columns) {
    width = Math.max(width, count * characterWidth);
    lines += Math.max(1, Math.ceil(count / wrapAt));
  }
  return { x: box.x, y: box.y, w: box.width ?? Math.min(limit, width), h: lines * lineHeight };
}

/** Approximate text metrics for consumers without the canvas's DOM measurement. */
export function estimateBoardLayout(board: Board, mode?: TreeLayoutMode, maxTextWidth?: number | null) {
  const bounds = new Map<string, Rect>();
  for (const [id, box] of Object.entries(board.boxes)) bounds.set(id, estimateBox(box, maxTextWidth));
  const { positions } = layoutTrees(board, bounds, mode);
  for (const [id, rect] of positions) bounds.set(id, rect);
  return { bounds };
}
