import { contextBridge, ipcRenderer } from 'electron';
import { historyIpc, type HistoryBridge } from './shared/board-history';

declare global { interface Window { boardHistory: HistoryBridge; } }

const bridge: HistoryBridge = {
  list: (token, path) => ipcRenderer.invoke(historyIpc.list, token, path),
  name: (token, name, path) => ipcRenderer.invoke(historyIpc.name, token, name, path),
  preview: (token, id, path) => ipcRenderer.invoke(historyIpc.preview, token, id, path),
  restore: (token, id, path) => ipcRenderer.invoke(historyIpc.restore, token, id, path),
  step: (token, action, path, holdId) => ipcRenderer.invoke(historyIpc.step, token, action, path, holdId),
};
contextBridge.exposeInMainWorld('boardHistory', bridge);
