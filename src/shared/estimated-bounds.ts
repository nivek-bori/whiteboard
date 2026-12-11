import type { Board, Box } from './board';
import { layoutTrees } from './trees';
import type { Rect } from './geometry';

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

/** Approximate text metrics for consumers without the canvas's DOM measurement. */
export function estimateBoardLayout(board: Board) {
  const bounds = new Map<string, Rect>();
  for (const [id, box] of Object.entries(board.boxes)) bounds.set(id, estimateBox(box));
  const { positions, guides } = layoutTrees(board, bounds);
  for (const [id, rect] of positions) bounds.set(id, rect);
  return { bounds, guides };
}
