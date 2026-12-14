import { contextBridge, ipcRenderer } from 'electron';
import { codexChatIpc } from './shared/codex-chat';
import type { CodexChatBridge } from './shared/codex-chat';

declare global {
  interface Window {
    codexChat: CodexChatBridge;
  }
}

const bridge: CodexChatBridge = {
  connect: (token) => ipcRenderer.invoke(codexChatIpc.connect, token),
  chooseBinary: (token) => ipcRenderer.invoke(codexChatIpc.chooseBinary, token),
  send: (token, message, options) => ipcRenderer.invoke(codexChatIpc.send, token, message, options),
  stop: (token) => ipcRenderer.invoke(codexChatIpc.stop, token),
  applyDraft: (token, id) => ipcRenderer.invoke(codexChatIpc.applyDraft, token, id),
  discardDraft: (token, id) => ipcRenderer.invoke(codexChatIpc.discardDraft, token, id),
};

contextBridge.exposeInMainWorld('codexChat', bridge);
