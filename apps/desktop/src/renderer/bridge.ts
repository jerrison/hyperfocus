import { createLocalStore, type LocalStore } from '@superfocus/core';
import { createBridgeStorageAdapter, type DesktopBridge } from '@superfocus/ui';
import type { SuperfocusBridge } from '../shared/bridge';

export function desktopBridgeFromPreload(preload: SuperfocusBridge | undefined): DesktopBridge | undefined {
  if (!preload) return undefined;
  return {
    platform: preload.platform,
    openWindow: (kind) => preload.openWindow(kind),
    getSnapshot: () => preload.getSnapshot(),
    onSnapshot: (callback) => preload.onSnapshot(callback),
    command: (command) => preload.command(command),
    openSpotlight: (mode) => preload.openSpotlight(mode),
    onStoreChanged: (callback) => preload.onStoreChanged(callback),
    onNavigate: (callback) => preload.onNavigate(callback),
    takePendingNavigation: () => preload.takePendingNavigation(),
    rendererReady: () => preload.rendererReady(),
    onChime: (callback) => preload.onChime(callback),
    notifyBudgetUsage: (input) => preload.notifyBudgetUsage(input),
    getAppInfo: () => preload.getAppInfo(),
    setOpenAtLogin: (enabled) => preload.setOpenAtLogin(enabled),
    setShortcuts: (shortcuts) => preload.setShortcuts(shortcuts),
    writeExport: (fileName, contents) => preload.writeExport(fileName, contents),
    openExternal: (url) => preload.openExternal(url),
    widget: preload.widget,
    spotlight: preload.spotlight,
    reminder: preload.reminder,
    shield: preload.shield,
    blocking: preload.blocking,
    tracking: preload.tracking,
  };
}

export function rendererStoreFromPreload(preload: SuperfocusBridge | undefined): LocalStore | undefined {
  if (!preload) return undefined;
  return createLocalStore(createBridgeStorageAdapter(preload.storage));
}
