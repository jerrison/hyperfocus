import { contextBridge, ipcRenderer } from 'electron';
import type { SuperfocusBridge } from '../shared/bridge';
import type { DesktopWindowKind } from '../shared/windows';

const bridge: SuperfocusBridge = {
  platform: process.platform,
  versions: {
    electron: process.versions.electron ?? 'unknown',
    chrome: process.versions.chrome ?? 'unknown',
    node: process.versions.node,
  },
  openWindow: (kind: DesktopWindowKind) =>
    ipcRenderer.invoke('desktop:open-window', kind).then(() => undefined),
  storage: {
    get: (collection, id) => ipcRenderer.invoke('storage:get', collection, id),
    put: (collection, id, value) => ipcRenderer.invoke('storage:put', collection, id, value).then(() => undefined),
    delete: (collection, id) => ipcRenderer.invoke('storage:delete', collection, id).then(() => undefined),
    list: (collection) => ipcRenderer.invoke('storage:list', collection),
    clear: (collection) => ipcRenderer.invoke('storage:clear', collection).then(() => undefined),
  },
};

contextBridge.exposeInMainWorld('superfocus', bridge);
