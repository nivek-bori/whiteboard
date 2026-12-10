import { contextBridge, ipcRenderer } from 'electron';
import type { IpcRendererEvent } from 'electron';
import { workspaceShellChannels } from './shared/workspace-shell';
import type { WorkspaceShellBridge } from './shared/workspace-shell';

function subscribe<T>(channel: string, callback: (value: T) => void) {
  const listener = (_event: IpcRendererEvent, value: T) => callback(value);
  ipcRenderer.on(channel, listener);
  return () => { ipcRenderer.removeListener(channel, listener); };
}

const bridge: WorkspaceShellBridge = {
  onToggle: (callback) => subscribe(workspaceShellChannels.toggle, callback),
  getChatShortcut: () => ipcRenderer.invoke(workspaceShellChannels.getChatShortcut),
  setChatShortcut: (accelerator) => ipcRenderer.invoke(workspaceShellChannels.setChatShortcut, accelerator),
  onChatShortcut: (callback) => subscribe(workspaceShellChannels.chatShortcutChanged, callback),
  setShortcutRecording: (recording) => ipcRenderer.invoke(workspaceShellChannels.setShortcutRecording, recording),
};

contextBridge.exposeInMainWorld('workspaceShell', bridge);
