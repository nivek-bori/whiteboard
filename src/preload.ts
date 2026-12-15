import './preload-board-history';
import './preload-model-picker';
import './preload-board-clipboard';
import './preload-workspace-shell';
import './preload-board-library';
import './preload-codex-chat';
import { contextBridge, ipcRenderer } from 'electron';
import type { IpcRendererEvent } from 'electron';
import { ipc } from './shared/ipc';
import type { BoardBridge, NativeEdit } from './shared/ipc';

function subscribe<T>(channel: string, callback: (value: T) => void) {
  const listener = (_event: IpcRendererEvent, value: T) => callback(value);
  ipcRenderer.on(channel, listener);
  return () => { ipcRenderer.removeListener(channel, listener); };
}

const bridge: BoardBridge = {
  setTreeLayout: (mode) => ipcRenderer.invoke(ipc.setTreeLayout, mode),
  start: () => ipcRenderer.invoke(ipc.start),
  action: (action, token) => ipcRenderer.invoke(ipc.action, action, token),
  update: (update) => { ipcRenderer.send(ipc.update, update); },
  acknowledgeReload: (response) => { ipcRenderer.send(ipc.reload, response); },
  editorResult: (result) => { ipcRenderer.send(ipc.editorResult, result); },
  nativeEdit: (action) => { ipcRenderer.send(ipc.nativeEdit, action); },
  duplicatePane: (sourcePaneId, paneId) => ipcRenderer.invoke(ipc.duplicatePane, sourcePaneId, paneId),
  focusPane: (paneId) => { ipcRenderer.sendSync(ipc.focusPane, paneId); },
  closePane: (paneId) => ipcRenderer.invoke(ipc.closePane, paneId),
  onState: (callback) => subscribe(ipc.state, callback),
  onPaneReplace: (callback) => subscribe(ipc.paneReplace, callback),
  onEditorRequest: (callback) => subscribe(ipc.editor, callback),
  onEdit: (callback) => subscribe<NativeEdit>(ipc.edit, ({ action, paneId }) => callback(action, paneId)),
};

contextBridge.exposeInMainWorld('boards', bridge);
