import { contextBridge, ipcRenderer } from 'electron';
import type { ReaderAPI } from '../shared/types';
const api: ReaderAPI = {
  list: () => ipcRenderer.invoke('reader:list'),
  settings: () => ipcRenderer.invoke('reader:settings'),
  saveSettings: (s) => ipcRenderer.invoke('reader:saveSettings', s),
  chooseFile: () => ipcRenderer.invoke('reader:chooseFile'),
  preview: (token, encoding) =>
    ipcRenderer.invoke('reader:preview', token, encoding),
  cancelDraft: (token) => ipcRenderer.invoke('reader:cancelDraft', token),
  confirmImport: (token, encoding) =>
    ipcRenderer.invoke('reader:confirmImport', token, encoding),
  prepareEncoding: (id) => ipcRenderer.invoke('reader:prepareEncoding', id),
  open: (id) => ipcRenderer.invoke('reader:open', id),
  saveProgress: (input) => ipcRenderer.invoke('reader:saveProgress', input),
  remove: (id) => ipcRenderer.invoke('reader:remove', id),
  onFlush: (callback) => {
    const listener = () => {
      void callback().finally(() => ipcRenderer.send('reader:flushed'));
    };
    ipcRenderer.on('reader:flush', listener);
    return () => ipcRenderer.removeListener('reader:flush', listener);
  },
};
contextBridge.exposeInMainWorld('reader', api);
