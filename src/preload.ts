import './preload-board-history';
import './preload-model-picker';
import './preload-board-clipboard';
import './preload-workspace-shell';
import './preload-board-library';
import './preload-codex-chat';
import { contextBridge, ipcRenderer } from 'electron';
import type { IpcRendererEvent } from 'electron';
import { ipc } from './shared/ipc';
import type { BoardBridge } from './shared/ipc';

function subscribe<T>(channel: string, callback: (value: T) => void) {
  const listener = (_event: IpcRendererEvent, value: T) => callback(value);
  ipcRenderer.on(channel, listener);
  return () => { ipcRenderer.removeListener(channel, listener); };
}

const bridge: BoardBridge = {
  setMaxTextWidth: (value) => ipcRenderer.invoke(ipc.setMaxTextWidth, value),
  setTreeLayout: (mode) => ipcRenderer.invoke(ipc.setTreeLayout, mode),
  start: () => ipcRenderer.invoke(ipc.start),
  action: (action, token) => ipcRenderer.invoke(ipc.action, action, token),
  update: (update) => { ipcRenderer.send(ipc.update, update); },
  acknowledgeReload: (response) => { ipcRenderer.send(ipc.reload, response); },
  editorResult: (result) => { ipcRenderer.send(ipc.editorResult, result); },
  nativeEdit: (action) => { ipcRenderer.send(ipc.nativeEdit, action); },
  onState: (callback) => subscribe(ipc.state, callback),
  onEditorRequest: (callback) => subscribe(ipc.editor, callback),
  onEdit: (callback) => subscribe(ipc.edit, callback),
};

contextBridge.exposeInMainWorld('boards', bridge);
