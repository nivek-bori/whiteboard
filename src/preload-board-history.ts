import { contextBridge, ipcRenderer } from 'electron';
import { historyIpc, type HistoryBridge } from './shared/board-history';

declare global { interface Window { boardHistory: HistoryBridge; } }

const bridge: HistoryBridge = {
  list: token => ipcRenderer.invoke(historyIpc.list, token),
  name: (token, name) => ipcRenderer.invoke(historyIpc.name, token, name),
  preview: (token, id) => ipcRenderer.invoke(historyIpc.preview, token, id),
  restore: (token, id) => ipcRenderer.invoke(historyIpc.restore, token, id),
  step: (token, action) => ipcRenderer.invoke(historyIpc.step, token, action),
};
contextBridge.exposeInMainWorld('boardHistory', bridge);
