import type { Board } from './board';
import { splitsSurrogate } from './inline-format';

export type RegionAnchor =
  | { kind: 'objects'; ids: string[] }
  | { kind: 'text'; boxId: string; start: number; end: number; quote: string };

const boardId = /^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/;
const isId = (id: unknown): id is string => typeof id === 'string' && boardId.test(id);

export function validRegionAnchor(value: unknown): value is RegionAnchor {
  if (!value || typeof value !== 'object') return false;
  const anchor = value as Record<string, unknown>;
  if (anchor.kind === 'objects') {
    return Array.isArray(anchor.ids) && anchor.ids.length > 0 && Array.from(anchor.ids).every(isId)
      && new Set(anchor.ids).size === anchor.ids.length;
  }
  return anchor.kind === 'text' && isId(anchor.boxId)
    && typeof anchor.start === 'number' && Number.isSafeInteger(anchor.start) && anchor.start >= 0
    && typeof anchor.end === 'number' && Number.isSafeInteger(anchor.end) && anchor.end > anchor.start
    && typeof anchor.quote === 'string' && anchor.quote.length === anchor.end - anchor.start;
}

export function existingRegion(board: Board, anchor: RegionAnchor): boolean {
  if (anchor.kind === 'objects') return anchor.ids.every(id => Object.hasOwn(board.boxes, id) || Object.hasOwn(board.arrows, id));
  if (!anchor.quote || !Object.hasOwn(board.boxes, anchor.boxId)) return false;
  const { text } = board.boxes[anchor.boxId];
  return text.slice(anchor.start, anchor.end) === anchor.quote &&
    !splitsSurrogate(text, anchor.start) && !splitsSurrogate(text, anchor.end);
}

export function sameRegion(a: RegionAnchor, b: RegionAnchor): boolean {
  if (a.kind === 'text' && b.kind === 'text') {
    return a.boxId === b.boxId && a.start === b.start && a.end === b.end && a.quote === b.quote;
  }
  if (a.kind !== 'objects' || b.kind !== 'objects' || a.ids.length !== b.ids.length) return false;
  const members = new Set(a.ids);
  return b.ids.every(id => members.has(id));
}
