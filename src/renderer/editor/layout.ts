import { listDisplayBox, writeRichText } from './rich-text';
import { hangingIndent, hangProperties, type HangStyle } from './hanging-indent';
import type { Board, Box } from '../../shared/board';
import { defaultFont, type BoardFont } from '../../shared/board-style';
import { orderedBoxes } from '../../shared/commands';
import { imageSize } from '../../shared/board-image';
import type { Rect } from '../../shared/geometry';

export const BOX_COORDINATE_LIMIT = 1_000_000;
export const MIN_BOX_WIDTH = 16;
export const MAX_BOX_WIDTH = 16_384;
export const MAX_TEXT_LENGTH = 32_768;

export type PositionedBox = { id: string; box: Box; rect: Rect; hang?: HangStyle; minWidth?: number };
type Measurement = { text: string; formats?: Box['formats']; font: BoardFont; tabSize: number; fixedWidth?: number; w: number; h: number; hang?: HangStyle; minWidth?: number };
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
  tabSize = 4,
): PositionedBox[] {
  for (const id of cache.keys()) {
    if (!Object.hasOwn(board.boxes, id)) cache.delete(id);
  }

  return orderedBoxes(board).map(([id, box]) => {
    const image = imageSize(box);
    if (image) return { id, box, rect: { x: box.x, y: box.y, ...image } };
    let size = cache.get(id);
    const font = box.font ?? defaultFont;
    if (!size || size.text !== box.text || size.fixedWidth !== box.width || size.font !== font || size.formats !== box.formats || size.tabSize !== tabSize) {
      mirror.classList.toggle('wb-text-fixed', box.width !== undefined);
      mirror.style.maxWidth = '';
      mirror.style.minWidth = '';
      mirror.dataset.boardFont = font;
      mirror.style.width = box.width === undefined ? 'max-content' : `${box.width}px`;
      mirror.style.tabSize = String(tabSize);
      const display = listDisplayBox(box);
      const hang = hangingIndent(mirror, display);
      for (const name of hangProperties) mirror.style.setProperty(name, hang?.style?.[name] ?? '');
      if (display.formats?.length) writeRichText(mirror, display, true);
      else mirror.textContent = displayText(display.text);
      const bounds = mirror.getBoundingClientRect();
      size = { text: box.text, formats: box.formats, font, tabSize, fixedWidth: box.width, w: hang?.width ?? box.width ?? bounds.width, h: bounds.height, hang: hang?.style, minWidth: hang && Math.max(MIN_BOX_WIDTH, hang.minWidth) };
      cache.set(id, size);
    }
    return { id, box, rect: { x: box.x, y: box.y, w: size.w, h: size.h }, hang: size.hang, minWidth: size.minWidth };
  });
}

export function boxBounds(boxes: readonly PositionedBox[]): ReadonlyMap<string, Rect> {
  return new Map(boxes.map(({ id, rect }) => [id, rect]));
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
