import { contextBridge, ipcRenderer } from 'electron';
import { codexChatIpc } from './shared/codex-chat';
import type { CodexChatBridge, CodexWebProgress } from './shared/codex-chat';

declare global {
  interface Window {
    codexChat: CodexChatBridge;
  }
}

const bridge: CodexChatBridge = {
  connect: (token) => ipcRenderer.invoke(codexChatIpc.connect, token),
  chooseBinary: (token) => ipcRenderer.invoke(codexChatIpc.chooseBinary, token),
  send: (token, message, options) => ipcRenderer.invoke(codexChatIpc.send, token, message, options),
  onWebProgress: (listener) => {
    const receive = (_event: unknown, progress: CodexWebProgress) => listener(progress);
    ipcRenderer.on(codexChatIpc.webProgress, receive);
    return () => { ipcRenderer.removeListener(codexChatIpc.webProgress, receive); };
  },
  stop: (token, boardPath) => ipcRenderer.invoke(codexChatIpc.stop, token, boardPath),
  applyDraft: (token, id, boardPath) => ipcRenderer.invoke(codexChatIpc.applyDraft, token, id, boardPath),
  discardDraft: (token, id, boardPath) => ipcRenderer.invoke(codexChatIpc.discardDraft, token, id, boardPath),
};

contextBridge.exposeInMainWorld('codexChat', bridge);
