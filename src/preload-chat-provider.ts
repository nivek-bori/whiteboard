import { contextBridge, ipcRenderer } from 'electron';
import { chatProviderIpc, type ChatProvider, type ChatProviderBridge } from './shared/chat-provider';

const bridge: ChatProviderBridge = {
  get: () => ipcRenderer.invoke(chatProviderIpc.get),
  set: (provider) => ipcRenderer.invoke(chatProviderIpc.set, provider),
  onChange: listener => {
    const handle = (_event: Electron.IpcRendererEvent, provider: ChatProvider) => listener(provider);
    ipcRenderer.on(chatProviderIpc.changed, handle);
    return () => { ipcRenderer.removeListener(chatProviderIpc.changed, handle); };
  },
};

contextBridge.exposeInMainWorld('chatProvider', bridge);
