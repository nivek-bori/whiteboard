import { contextBridge, ipcRenderer, webFrame } from 'electron';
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
  onSpellingChanged: (callback) => subscribe(workspaceShellChannels.spellingChanged, callback),
  checkSpelling: (words) => {
    if (!Array.isArray(words) || words.length > 64 || words.some(word => typeof word !== 'string' || !word || word.length > 128)) {
      throw new Error('Invalid spelling request.');
    }
    return words.map(word => webFrame.isWordMisspelled(word));
  },
  learnSpelling: (word) => ipcRenderer.invoke(workspaceShellChannels.learnSpelling, word),
  setZen: (zen) => ipcRenderer.invoke(workspaceShellChannels.setZen, zen),
  setTypewriter: (enabled) => ipcRenderer.invoke(workspaceShellChannels.setTypewriter, enabled),
  setTextWidthState: (state) => ipcRenderer.invoke(workspaceShellChannels.setTextWidthState, state),
};

contextBridge.exposeInMainWorld('workspaceShell', bridge);
