import { writeRichText } from './rich-text';
import type { TreeLayoutMode } from '../../shared/tree-layout-mode';
import type { Board, Box } from '../../shared/board';
import { defaultFont, type BoardFont } from '../../shared/board-style';
import { orderedBoxes } from '../../shared/commands';
import type { Rect } from '../../shared/geometry';
import { layoutTrees } from '../../shared/trees';

export const BOX_COORDINATE_LIMIT = 1_000_000;
export const MIN_BOX_WIDTH = 16;
export const MAX_BOX_WIDTH = 16_384;
export const MAX_TEXT_LENGTH = 32_768;

export type PositionedBox = { id: string; box: Box; rect: Rect };
type Measurement = { text: string; formats?: Box['formats']; font: BoardFont; fixedWidth?: number; maxTextWidth?: number | null; w: number; h: number };
export type BoxLayoutCache = Map<string, Measurement>;

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function displayText(text: string): string {
  const normalized = text.replace(/\r\n?/g, '\n');
  return normalized === '' || normalized.endsWith('\n') ? normalized + '\u200b' : normalized;
}

export function measureBoxes(
  board: Board,
  mirror: HTMLDivElement,
  cache: BoxLayoutCache,
  maxTextWidth?: number | null,
): PositionedBox[] {
  for (const id of cache.keys()) {
    if (!Object.hasOwn(board.boxes, id)) cache.delete(id);
  }

  return orderedBoxes(board).map(([id, box]) => {
    let size = cache.get(id);
    const font = box.font ?? defaultFont;
    if (!size || size.text !== box.text || size.fixedWidth !== box.width || size.font !== font || size.formats !== box.formats || size.maxTextWidth !== maxTextWidth) {
      mirror.classList.toggle('wb-text-fixed', box.width !== undefined || maxTextWidth != null);
      const cap = box.width === undefined ? maxTextWidth : null;
      mirror.style.maxWidth = cap == null ? '' : `${cap}px`;
      mirror.style.minWidth = cap == null ? '' : `${Math.min(16, cap)}px`;
      mirror.dataset.boardFont = font;
      mirror.style.width = box.width === undefined ? 'max-content' : `${box.width}px`;
      if (box.formats?.length) writeRichText(mirror, box, true);
      else mirror.textContent = displayText(box.text);
      const bounds = mirror.getBoundingClientRect();
      size = { text: box.text, formats: box.formats, font, maxTextWidth, fixedWidth: box.width, w: box.width ?? bounds.width, h: bounds.height };
      cache.set(id, size);
    }
    return { id, box, rect: { x: box.x, y: box.y, w: size.w, h: size.h } };
  });
}

export function boxBounds(boxes: readonly PositionedBox[]): ReadonlyMap<string, Rect> {
  return new Map(boxes.map(({ id, rect }) => [id, rect]));
}

export function positionBoxes(board: Board, boxes: PositionedBox[], mode?: TreeLayoutMode): PositionedBox[] {
  if (!board.trees) return boxes;
  const { positions } = layoutTrees(board, boxBounds(boxes), mode);
  return boxes.map((box) => ({ ...box, rect: positions.get(box.id) ?? box.rect }));
}

export function isValidDraftLength(text: string): boolean {
  if (text.length <= MAX_TEXT_LENGTH) return true;
  let codePoints = 0;
  for (const character of text) {
    codePoints += 1;
    if (codePoints > MAX_TEXT_LENGTH) return false;
  }
  return true;
}
