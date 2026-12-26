import { contextBridge, ipcRenderer } from 'electron';
import { chatInstructionsIpc, type ChatInstructionsBridge } from './shared/chat-instructions';

const bridge: ChatInstructionsBridge = {
  get: () => ipcRenderer.invoke(chatInstructionsIpc.get),
  set: (instructions) => ipcRenderer.invoke(chatInstructionsIpc.set, instructions),
};

contextBridge.exposeInMainWorld('chatInstructions', bridge);
