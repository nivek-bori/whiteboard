export const boardLibraryIpc = {
  list: 'board-library:list',
  refresh: 'board-library:refresh',
  open: 'board-library:open',
} as const;

export interface BoardCatalogEntry {
  path: string;
  filename: string;
  displayPath?: string;
  current?: boolean;
  folder: string;
}

export interface BoardCatalog {
  entries: BoardCatalogEntry[];
  unavailableFolders: string[];
}

export interface BoardLibraryBridge {
  list(): Promise<BoardCatalog>;
  onRefresh(callback: () => void): () => void;
  open(path: string): Promise<boolean>;
}

export function searchBoardCatalog(entries: readonly BoardCatalogEntry[], query: string) {
  const needle = query.trim().normalize('NFC').toLowerCase();
  return entries.filter(({ filename }) => filename.normalize('NFC').toLowerCase().includes(needle));
}
