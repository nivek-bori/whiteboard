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
  useDefault: (token) => ipcRenderer.invoke(codexChatIpc.useDefault, token),
  send: (token, message) => ipcRenderer.invoke(codexChatIpc.send, token, message),
  stop: (token) => ipcRenderer.invoke(codexChatIpc.stop, token),
};

contextBridge.exposeInMainWorld('codexChat', bridge);
