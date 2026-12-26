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
};

contextBridge.exposeInMainWorld('superfocus', bridge);
