import { contextBridge, ipcRenderer } from 'electron';
import { modelIpc, type ModelPickerBridge } from './shared/model-choice';

declare global {
  interface Window { modelPicker: ModelPickerBridge; }
}
const bridge: ModelPickerBridge = {
  list: () => ipcRenderer.invoke(modelIpc.list),
  select: choice => ipcRenderer.invoke(modelIpc.select, choice),
};
contextBridge.exposeInMainWorld('modelPicker', bridge);
