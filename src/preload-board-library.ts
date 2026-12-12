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
  onRefresh: (callback) => {
    const listener = () => callback();
    ipcRenderer.on(boardLibraryIpc.refresh, listener);
    return () => { ipcRenderer.removeListener(boardLibraryIpc.refresh, listener); };
  },
  open: (path) => ipcRenderer.invoke(boardLibraryIpc.open, path),
};

contextBridge.exposeInMainWorld('boardLibrary', bridge);
