import { contextBridge, ipcRenderer } from 'electron';
import { boardLibraryIpc, type BoardLibraryBridge } from './shared/board-library';

declare global {
  interface Window {
    boardLibrary: BoardLibraryBridge;
  }
}

const bridge: BoardLibraryBridge = {
  list: () => ipcRenderer.invoke(boardLibraryIpc.list),
  onRefresh: (callback) => {
    const listener = () => callback();
    ipcRenderer.on(boardLibraryIpc.refresh, listener);
    return () => { ipcRenderer.removeListener(boardLibraryIpc.refresh, listener); };
  },
  open: (path) => ipcRenderer.invoke(boardLibraryIpc.open, path),
  attach: (path, paneId) => ipcRenderer.invoke(boardLibraryIpc.attach, path, paneId),
};

contextBridge.exposeInMainWorld('boardLibrary', bridge);
