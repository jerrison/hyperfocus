import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import type {
  ChimePhase,
  ChimeStyle,
  CollectionName,
  DesktopCommand,
  DesktopSnapshot,
  NavigatePayload,
  PrivacyBlocklist,
  ReminderWindowData,
  ShieldCommand,
  ShieldWindowData,
  SpotlightDayBlock,
  SpotlightGoalData,
  SpotlightMode,
  SpotlightOpenedRequest,
} from '@superfocus/core';
import type {
  BlockingBridge,
  ReminderBridge,
  ReminderCommand,
  ShieldBridge,
  SpotlightBridge,
  StorageBridge,
  SuperfocusBridge,
  TrackingBridge,
  WidgetBridge,
} from '../shared/bridge';
import { IPC } from '../shared/ipc';
import type { DesktopWindowKind } from '../shared/windows';

function subscribe<T>(channel: string, callback: (payload: T) => void): () => void {
  const listener = (_event: IpcRendererEvent, payload: T) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => {
    ipcRenderer.removeListener(channel, listener);
  };
}

const storage: StorageBridge = {
  get: (collection, id) => ipcRenderer.invoke('storage:get', collection, id),
  put: (collection, id, value) => ipcRenderer.invoke('storage:put', collection, id, value).then(() => undefined),
  delete: (collection, id) => ipcRenderer.invoke('storage:delete', collection, id).then(() => undefined),
  list: (collection) => ipcRenderer.invoke('storage:list', collection),
  clear: (collection) => ipcRenderer.invoke('storage:clear', collection).then(() => undefined),
};

const widget: WidgetBridge = {
  move: (x, y) => ipcRenderer.invoke(IPC.widgetMove, x, y).then(() => undefined),
  getBounds: () => ipcRenderer.invoke(IPC.widgetGetBounds),
  setWidth: (width) => ipcRenderer.invoke(IPC.widgetSetWidth, width).then(() => undefined),
  resize: (height, slack) => ipcRenderer.invoke(IPC.widgetResize, height, slack).then(() => undefined),
  setMinWidth: (width) => ipcRenderer.invoke(IPC.widgetSetMinWidth, width).then(() => undefined),
  setMiniMode: (on) => ipcRenderer.invoke(IPC.widgetSetMiniMode, on).then(() => undefined),
  setMini: (on) => ipcRenderer.invoke(IPC.widgetSetMini, on).then(() => undefined),
  getMini: () => ipcRenderer.invoke(IPC.widgetGetMini),
  hide: () => ipcRenderer.invoke(IPC.widgetHide).then(() => undefined),
  show: () => ipcRenderer.invoke(IPC.widgetShow).then(() => undefined),
  focus: () => ipcRenderer.invoke(IPC.widgetFocus).then(() => undefined),
  refreshHover: () => ipcRenderer.invoke(IPC.widgetRefreshHover).then(() => undefined),
  onHover: (callback) => subscribe<boolean>(IPC.widgetHover, callback),
  onMiniChanged: (callback) => subscribe<boolean>(IPC.widgetMiniChanged, callback),
};

const spotlight: SpotlightBridge = {
  hide: () => ipcRenderer.invoke(IPC.spotlightHide).then(() => undefined),
  resize: (height, width) => ipcRenderer.invoke(IPC.spotlightResize, height, width).then(() => undefined),
  setPinned: (pinned) => ipcRenderer.invoke(IPC.spotlightSetPinned, pinned).then(() => undefined),
  ready: (openId) => ipcRenderer.invoke(IPC.spotlightReady, openId).then(() => undefined),
  onOpened: (callback) => subscribe<SpotlightOpenedRequest>(IPC.spotlightOpened, callback),
  onHidden: (callback) => subscribe<void>(IPC.spotlightHidden, () => callback()),
  onData: (callback) => subscribe<{ goals: SpotlightGoalData[] }>(IPC.spotlightData, callback),
  onDayBlocks: (callback) =>
    subscribe<{ dateKey: string; blocks: SpotlightDayBlock[] }>(IPC.spotlightDayBlocks, callback),
  requestDayBlocks: (dateKey) => ipcRenderer.invoke(IPC.spotlightRequestDayBlocks, dateKey).then(() => undefined),
  handOffCoach: (payload) => ipcRenderer.invoke(IPC.spotlightHandOffCoach, payload).then(() => undefined),
  navigate: (route) => ipcRenderer.invoke(IPC.spotlightNavigate, route).then(() => undefined),
};

const reminder: ReminderBridge = {
  resize: (size) => ipcRenderer.invoke(IPC.reminderResize, size).then(() => undefined),
  ready: () => ipcRenderer.invoke(IPC.reminderReady).then(() => undefined),
  sendCommand: (command: ReminderCommand) => ipcRenderer.invoke(IPC.reminderCommand, command).then(() => undefined),
  onData: (callback) => subscribe<ReminderWindowData>(IPC.reminderData, callback),
};

const shield: ShieldBridge = {
  ready: () => ipcRenderer.invoke(IPC.shieldReady).then(() => undefined),
  resize: (height) => ipcRenderer.invoke(IPC.shieldResize, height).then(() => undefined),
  sendCommand: (command: ShieldCommand) => ipcRenderer.invoke(IPC.shieldCommand, command).then(() => undefined),
  onData: (callback) => subscribe<ShieldWindowData>(IPC.shieldData, callback),
};

const blocking: BlockingBridge = {
  listInstalledApps: () => ipcRenderer.invoke(IPC.blockingListInstalledApps),
  listRunningApps: () => ipcRenderer.invoke(IPC.blockingListRunningApps),
  getStatus: () => ipcRenderer.invoke(IPC.blockingStatus),
  showShield: () => ipcRenderer.invoke(IPC.blockingShowShield),
  applyHosts: () => ipcRenderer.invoke(IPC.blockingApplyHosts),
  removeHosts: () => ipcRenderer.invoke(IPC.blockingRemoveHosts),
  generateExtension: () => ipcRenderer.invoke(IPC.blockingGenerateExtension),
  getWebsiteStatus: () => ipcRenderer.invoke(IPC.blockingWebsiteStatus),
  forceUnlockBudget: () => ipcRenderer.invoke(IPC.blockingForceUnlockBudget),
};

const tracking: TrackingBridge = {
  getPrefs: () => ipcRenderer.invoke(IPC.trackingGetPrefs),
  toggleAutoTracking: () => ipcRenderer.invoke(IPC.trackingToggleAuto),
  setPrivacyBlocklist: (blocklist: PrivacyBlocklist) => ipcRenderer.invoke(IPC.trackingSetPrivacyBlocklist, blocklist),
  listApps: () => ipcRenderer.invoke(IPC.trackingListApps),
  requestScreenRecording: () => ipcRenderer.invoke(IPC.trackingRequestScreen),
  requestAccessibility: () => ipcRenderer.invoke(IPC.trackingRequestAccessibility),
  deleteData: () => ipcRenderer.invoke(IPC.trackingDeleteData).then(() => undefined),
  onUpdated: (callback) => subscribe<void>(IPC.trackingUpdated, () => callback()),
};

const bridge: SuperfocusBridge = {
  platform: process.platform,
  versions: {
    electron: process.versions.electron ?? 'unknown',
    chrome: process.versions.chrome ?? 'unknown',
    node: process.versions.node,
  },
  openWindow: (kind: DesktopWindowKind) => ipcRenderer.invoke(IPC.openWindow, kind).then(() => undefined),
  storage,
  getSnapshot: () => ipcRenderer.invoke(IPC.getSnapshot),
  onSnapshot: (callback) => subscribe<DesktopSnapshot>(IPC.snapshot, callback),
  command: (command: DesktopCommand) => ipcRenderer.invoke(IPC.command, command),
  openSpotlight: (mode: SpotlightMode) => ipcRenderer.invoke(IPC.openSpotlight, mode).then(() => undefined),
  onStoreChanged: (callback) => subscribe<CollectionName>(IPC.storeChanged, callback),
  onNavigate: (callback) => subscribe<NavigatePayload>(IPC.navigate, callback),
  takePendingNavigation: () => ipcRenderer.invoke(IPC.takePendingNavigation),
  rendererReady: () => ipcRenderer.invoke(IPC.rendererReady).then(() => undefined),
  onChime: (callback) => subscribe<{ style: ChimeStyle; phase: ChimePhase }>(IPC.chime, callback),
  notifyBudgetUsage: (input) => ipcRenderer.invoke(IPC.notifyBudgetUsage, input),
  getAppInfo: () => ipcRenderer.invoke(IPC.appInfo),
  setOpenAtLogin: (enabled) => ipcRenderer.invoke(IPC.setOpenAtLogin, enabled),
  setShortcuts: (shortcuts) => ipcRenderer.invoke(IPC.setShortcuts, shortcuts),
  writeExport: (fileName, contents) => ipcRenderer.invoke(IPC.writeExport, fileName, contents),
  openExternal: (url) => ipcRenderer.invoke(IPC.openExternal, url).then(() => undefined),
  widget,
  spotlight,
  reminder,
  shield,
  blocking,
  tracking,
  getTrayState: () => ipcRenderer.invoke(IPC.getTrayState),
  invokeTrayItem: (id) => ipcRenderer.invoke(IPC.invokeTrayItem, id),
};

contextBridge.exposeInMainWorld('superfocus', bridge);
