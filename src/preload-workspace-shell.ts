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
  getShortcuts: () => ipcRenderer.invoke(workspaceShellChannels.getShortcuts),
  setShortcut: (action, accelerator) => ipcRenderer.invoke(workspaceShellChannels.setShortcut, action, accelerator),
  onShortcuts: (callback) => subscribe(workspaceShellChannels.shortcutsChanged, callback),
  setShortcutRecording: (recording) => ipcRenderer.invoke(workspaceShellChannels.setShortcutRecording, recording),
};

contextBridge.exposeInMainWorld('workspaceShell', bridge);
