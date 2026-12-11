import type { ArrowGeometry, Rect } from './geometry';

export const boardLibraryIpc = {
  list: 'board-library:list',
  preview: 'board-library:preview',
  addFolder: 'board-library:add-folder',
  open: 'board-library:open',
} as const;

export interface BoardCatalogEntry {
  path: string;
  filename: string;
  folder: string;
}

export interface BoardCatalog {
  entries: BoardCatalogEntry[];
  unavailableFolders: string[];
}

export interface PreviewBox extends Rect {
  id: string;
  label: string;
  lines: string[];
  fontSize: number;
}

export interface BoardMiniature {
  lines?: { x1: number; x2: number; y: number }[];
  boxes: PreviewBox[];
  arrows: (ArrowGeometry & { id: string })[];
}

export type BoardPreview =
  | { kind: 'ready'; miniature: BoardMiniature }
  | { kind: 'unavailable' }
  | { kind: 'too-large' };

export interface BoardLibraryBridge {
  list(): Promise<BoardCatalog>;
  preview(path: string): Promise<BoardPreview>;
  addFolder(): Promise<BoardCatalog | null>;
  open(path: string): Promise<boolean>;
}

export const previewSize = { width: 240, height: 144 };

export function searchBoardCatalog(entries: readonly BoardCatalogEntry[], query: string) {
  const needle = query.trim().normalize('NFC').toLowerCase();
  return entries.filter(({ filename }) => filename.normalize('NFC').toLowerCase().includes(needle));
}
