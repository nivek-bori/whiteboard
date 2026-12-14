import type { FormatRun } from './inline-format';
import type { ArrowGeometry, Rect } from './geometry';
import type { BoardColor, BoardStyle } from './board-style';

export const boardLibraryIpc = {
  list: 'board-library:list',
  preview: 'board-library:preview',
  refresh: 'board-library:refresh',
  open: 'board-library:open',
} as const;

export interface BoardCatalogEntry {
  path: string;
  filename: string;
  displayPath?: string;
  /** A session-scoped key for rendering the open document from memory. */
  currentPreview?: string;
  folder: string;
}

export interface BoardCatalog {
  entries: BoardCatalogEntry[];
  unavailableFolders: string[];
}

export interface PreviewBox extends Rect, BoardStyle {
  id: string;
  label: string;
  lines: string[];
  lineFormats?: FormatRun[][];
  fontSize: number;
  labelPadding?: number;
}

export interface BoardMiniature {
  boxes: PreviewBox[];
  arrows: (ArrowGeometry & { id: string; color?: BoardColor })[];
}

export type BoardPreview =
  | { kind: 'ready'; miniature: BoardMiniature }
  | { kind: 'unavailable' }
  | { kind: 'too-large' };

export interface BoardLibraryBridge {
  list(): Promise<BoardCatalog>;
  preview(path: string): Promise<BoardPreview>;
  onRefresh(callback: () => void): () => void;
  open(path: string): Promise<boolean>;
}

export const previewSize = { width: 240, height: 144 };
export const previewArrowStrokeWidth = 1.2;

export function searchBoardCatalog(entries: readonly BoardCatalogEntry[], query: string) {
  const needle = query.trim().normalize('NFC').toLowerCase();
  return entries.filter(({ filename }) => filename.normalize('NFC').toLowerCase().includes(needle));
}
