import { contextBridge, ipcRenderer } from 'electron';
import type { IpcRendererEvent } from 'electron';
import { workspaceShellChannels } from './shared/workspace-shell';
import type { WorkspaceShellBridge } from './shared/workspace-shell';

function subscribe<T extends unknown[]>(channel: string, callback: (...args: T) => void) {
  const listener = (_event: IpcRendererEvent, ...args: T) => callback(...args);
  ipcRenderer.on(channel, listener);
  return () => { ipcRenderer.removeListener(channel, listener); };
}

const bridge: WorkspaceShellBridge = {
  onToggle: (callback) => subscribe(workspaceShellChannels.toggle, callback),
  onShortcutConsumed: (callback) => subscribe(workspaceShellChannels.shortcutConsumed, callback),
  getShortcuts: () => ipcRenderer.invoke(workspaceShellChannels.getShortcuts),
  setShortcut: (action, accelerator) => ipcRenderer.invoke(workspaceShellChannels.setShortcut, action, accelerator),
  onShortcuts: (callback) => subscribe(workspaceShellChannels.shortcutsChanged, callback),
  setShortcutRecording: (recording) => ipcRenderer.invoke(workspaceShellChannels.setShortcutRecording, recording),
  nativeEdit: (action) => ipcRenderer.invoke(workspaceShellChannels.nativeEdit, action),
  onSpellingContext: (callback) => subscribe(workspaceShellChannels.spellingContext, callback),
  learnSpelling: (contextId) => ipcRenderer.invoke(workspaceShellChannels.learnSpelling, contextId),
  requestSpellingContext: (x, y) => ipcRenderer.invoke(workspaceShellChannels.requestSpellingContext, x, y),
  setZen: (zen) => ipcRenderer.invoke(workspaceShellChannels.setZen, zen),
  setTypewriter: (enabled) => ipcRenderer.invoke(workspaceShellChannels.setTypewriter, enabled),
  setTextWidthState: (state) => ipcRenderer.invoke(workspaceShellChannels.setTextWidthState, state),
};

contextBridge.exposeInMainWorld('workspaceShell', bridge);
