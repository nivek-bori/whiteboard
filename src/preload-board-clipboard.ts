import { contextBridge, ipcRenderer } from 'electron';
import { boardClipboardChannels, type BoardClipboardBridge } from './shared/board-clipboard';

const bridge: BoardClipboardBridge = {
  read: () => ipcRenderer.invoke(boardClipboardChannels.read),
  write: (fragment, text, pngId) => ipcRenderer.invoke(boardClipboardChannels.write, fragment, text, pngId),
};

contextBridge.exposeInMainWorld('boardClipboard', bridge);
