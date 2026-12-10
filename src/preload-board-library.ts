import { contextBridge, ipcRenderer } from 'electron';
import { boardLibraryIpc, type BoardLibraryBridge } from './shared/board-library';

declare global {
  interface Window {
    boardLibrary: BoardLibraryBridge;
  }
}

const bridge: BoardLibraryBridge = {
  list: () => ipcRenderer.invoke(boardLibraryIpc.list),
  preview: (path) => ipcRenderer.invoke(boardLibraryIpc.preview, path),
  addFolder: () => ipcRenderer.invoke(boardLibraryIpc.addFolder),
  open: (path) => ipcRenderer.invoke(boardLibraryIpc.open, path),
};

contextBridge.exposeInMainWorld('boardLibrary', bridge);
