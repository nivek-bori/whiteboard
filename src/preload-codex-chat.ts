import { contextBridge, ipcRenderer } from 'electron';
import { codexChatIpc } from './shared/codex-chat';
import type { CodexChatBridge } from './shared/codex-chat';

declare global {
  interface Window {
    codexChat: CodexChatBridge;
  }
}

const bridge: CodexChatBridge = {
  listRegions: (token) => ipcRenderer.invoke(codexChatIpc.listRegions, token),
  deleteRegion: (token, id) => ipcRenderer.invoke(codexChatIpc.deleteRegion, token, id),
  openRegion: (token, anchor) => ipcRenderer.invoke(codexChatIpc.openRegion, token, anchor),
  activateRegion: (token, id) => ipcRenderer.invoke(codexChatIpc.activateRegion, token, id),
  updateRegionAnchor: (token, id, anchor) => ipcRenderer.invoke(codexChatIpc.updateRegionAnchor, token, id, anchor),
  sendRegion: (token, id, message) => ipcRenderer.invoke(codexChatIpc.sendRegion, token, id, message),
  connect: (token) => ipcRenderer.invoke(codexChatIpc.connect, token),
  chooseBinary: (token) => ipcRenderer.invoke(codexChatIpc.chooseBinary, token),
  send: (token, message) => ipcRenderer.invoke(codexChatIpc.send, token, message),
  stop: (token, id) => ipcRenderer.invoke(codexChatIpc.stop, token, id),
  applyDraft: (token, id, threadId) => ipcRenderer.invoke(codexChatIpc.applyDraft, token, id, threadId),
  discardDraft: (token, id, threadId) => ipcRenderer.invoke(codexChatIpc.discardDraft, token, id, threadId),
};

contextBridge.exposeInMainWorld('codexChat', bridge);
