import './preload-board-history';
import './preload-model-picker';
import './preload-board-clipboard';
import './preload-board-images';
import './preload-workspace-shell';
import './preload-board-library';
import './preload-codex-chat';
import './preload-chat-instructions';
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
  start: () => ipcRenderer.invoke(ipc.start),
  startWorkspace: () => ipcRenderer.invoke(ipc.startWorkspace),
  workspaceReady: () => ipcRenderer.invoke(ipc.workspaceReady),
  rememberWorkspace: (layout, beforeUnload = false) => {
    if (beforeUnload) ipcRenderer.sendSync(ipc.rememberWorkspace, layout, true);
    else ipcRenderer.send(ipc.rememberWorkspace, layout);
  },
  onWorkspaceCaptureCancelled: (callback) => subscribe(ipc.workspaceCaptureCancelled, callback),
  action: (action, token) => ipcRenderer.invoke(ipc.action, action, token),
  rename: (paneId, token, name) => ipcRenderer.invoke(ipc.rename, paneId, token, name),
  setTitleEditing: (editing) => { ipcRenderer.send(ipc.titleEditing, editing); },
  transact: (request) => ipcRenderer.invoke(ipc.transaction, request),
  awaitDurability: (request) => ipcRenderer.invoke(ipc.durability, request),
  update: (update) => { ipcRenderer.send(ipc.update, update); },
  acknowledgeReload: (response) => { ipcRenderer.send(ipc.reload, response); },
  editorResult: (result) => { ipcRenderer.send(ipc.editorResult, result); },
  nativeEdit: (action, holdId) => { ipcRenderer.send(ipc.nativeEdit, action, holdId); },
  duplicatePane: (sourcePaneId, paneId) => ipcRenderer.invoke(ipc.duplicatePane, sourcePaneId, paneId),
  focusPane: (paneId) => { ipcRenderer.sendSync(ipc.focusPane, paneId); },
  closePane: (paneId) => ipcRenderer.invoke(ipc.closePane, paneId),
  onState: (callback) => subscribe(ipc.state, callback),
  onPaneReplace: (callback) => subscribe(ipc.paneReplace, callback),
  onEditorRequest: (callback) => subscribe(ipc.editor, callback),
  onEdit: (callback) => subscribe<NativeEdit>(ipc.edit, ({ action, paneId, holdId }) => callback(action, paneId, holdId)),
};

contextBridge.exposeInMainWorld('boards', bridge);
