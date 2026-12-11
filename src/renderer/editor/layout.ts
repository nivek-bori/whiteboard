import type { Board, Box } from '../../shared/board';
import { orderedBoxes } from '../../shared/commands';
import type { Rect } from '../../shared/geometry';
import { layoutTrees } from '../../shared/trees';

export const BOX_COORDINATE_LIMIT = 1_000_000;
export const MIN_BOX_WIDTH = 16;
export const MAX_BOX_WIDTH = 16_384;
export const MAX_TEXT_LENGTH = 32_768;

export type PositionedBox = { id: string; box: Box; rect: Rect };
type TreeLayout = ReturnType<typeof layoutTrees>;
export type CanvasLayout = { boxes: PositionedBox[]; guides: TreeLayout['guides'] };
type Measurement = { text: string; fixedWidth?: number; w: number; h: number };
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
): PositionedBox[] {
  for (const id of cache.keys()) {
    if (!Object.hasOwn(board.boxes, id)) cache.delete(id);
  }

  return orderedBoxes(board).map(([id, box]) => {
    let size = cache.get(id);
    if (!size || size.text !== box.text || size.fixedWidth !== box.width) {
      mirror.classList.toggle('wb-text-fixed', box.width !== undefined);
      mirror.style.width = box.width === undefined ? 'max-content' : `${box.width}px`;
      mirror.textContent = displayText(box.text);
      const bounds = mirror.getBoundingClientRect();
      size = { text: box.text, fixedWidth: box.width, w: box.width ?? bounds.width, h: bounds.height };
      cache.set(id, size);
    }
    return { id, box, rect: { x: box.x, y: box.y, w: size.w, h: size.h } };
  });
}

export function boxBounds(boxes: readonly PositionedBox[]): ReadonlyMap<string, Rect> {
  return new Map(boxes.map(({ id, rect }) => [id, rect]));
}

export function positionBoxes(board: Board, boxes: PositionedBox[]): CanvasLayout {
  if (!board.trees) return { boxes, guides: [] };
  const { positions, guides } = layoutTrees(board, boxBounds(boxes));
  return {
    boxes: boxes.map((box) => ({ ...box, rect: positions.get(box.id) ?? box.rect })),
    guides,
  };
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
