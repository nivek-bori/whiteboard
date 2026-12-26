import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import { boardImageChannels, type BoardImagesBridge } from './shared/board-image';

const bridge: BoardImagesBridge = {
  add: (name, bytes) => ipcRenderer.invoke(boardImageChannels.add, name, bytes),
  pending: (id) => ipcRenderer.invoke(boardImageChannels.pending, id),
  replace: (id, bytes) => ipcRenderer.invoke(boardImageChannels.replace, id, bytes),
  hasPng: (id) => ipcRenderer.invoke(boardImageChannels.hasPng, id),
  cachePng: (id, bytes) => ipcRenderer.invoke(boardImageChannels.cachePng, id, bytes),
  read: (id) => ipcRenderer.invoke(boardImageChannels.read, id),
  fits: (document, ids) => ipcRenderer.invoke(boardImageChannels.fits, document, ids),
  onReplaced: (callback) => {
    const listener = (_event: IpcRendererEvent, id: string) => callback(id);
    ipcRenderer.on(boardImageChannels.replaced, listener);
    return () => { ipcRenderer.removeListener(boardImageChannels.replaced, listener); };
  },
};

contextBridge.exposeInMainWorld('boardImages', bridge);
