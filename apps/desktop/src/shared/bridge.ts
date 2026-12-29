import type {
  AttentionBudgetDay,
  BlockingStatusInfo,
  ChimePhase,
  ChimeStyle,
  CollectionName,
  DesktopCommand,
  DesktopSnapshot,
  ExtensionGenerateResult,
  HostsApplyResult,
  HostsRemoveResult,
  InstalledAppInfo,
  NavigatePayload,
  ReminderWindowData,
  RunningAppInfo,
  ShieldCommand,
  ShieldWindowData,
  SpotlightDayBlock,
  SpotlightGoalData,
  SpotlightMode,
  SpotlightOpenedRequest,
  TrayMenuItem,
  PrivacyBlocklist,
  TrackingPrefs,
  WebsiteBlockerStatus,
} from '@superfocus/core';
import type { DesktopWindowKind } from './windows';

export interface StorageBridge {
  get(collection: CollectionName, id: string): Promise<unknown | null>;
  put(collection: CollectionName, id: string, value: unknown): Promise<void>;
  delete(collection: CollectionName, id: string): Promise<void>;
  list(collection: CollectionName): Promise<unknown[]>;
  clear(collection: CollectionName): Promise<void>;
}

export type ReminderCommand =
  | { type: 'start' | 'join' | 'openSync' | 'dismiss'; blockId: string }
  | { type: 'openNotice' | 'dismissNotice'; noticeId: string };

export interface WidgetBridge {
  move(x: number, y: number): Promise<void>;
  getBounds(): Promise<{ x: number; y: number; width: number; height: number } | null>;
  setWidth(width: number): Promise<void>;
  resize(height: number, slack?: number): Promise<void>;
  setMinWidth(width: number): Promise<void>;
  setMiniMode(on: boolean): Promise<void>;
  setMini(on: boolean): Promise<void>;
  getMini(): Promise<boolean>;
  hide(): Promise<void>;
  show(): Promise<void>;
  focus(): Promise<void>;
  refreshHover(): Promise<void>;
  onHover(callback: (inside: boolean) => void): () => void;
  onMiniChanged(callback: (mini: boolean) => void): () => void;
}

export interface SpotlightBridge {
  hide(): Promise<void>;
  resize(height: number, width?: number): Promise<void>;
  setPinned(pinned: boolean): Promise<void>;
  ready(openId: number): Promise<void>;
  onOpened(callback: (request: SpotlightOpenedRequest) => void): () => void;
  onHidden(callback: () => void): () => void;
  onData(callback: (data: { goals: SpotlightGoalData[] }) => void): () => void;
  onDayBlocks(callback: (data: { dateKey: string; blocks: SpotlightDayBlock[] }) => void): () => void;
  requestDayBlocks(dateKey: string): Promise<void>;
  handOffCoach(payload: { prompt: string }): Promise<void>;
  navigate(route: string): Promise<void>;
}

export interface ReminderBridge {
  resize(size: { width: number; height: number }): Promise<void>;
  ready(): Promise<void>;
  sendCommand(command: ReminderCommand): Promise<void>;
  onData(callback: (data: ReminderWindowData) => void): () => void;
}

export interface ShieldBridge {
  ready(): Promise<void>;
  resize(height: number): Promise<void>;
  sendCommand(command: ShieldCommand): Promise<void>;
  onData(callback: (data: ShieldWindowData) => void): () => void;
}

export interface BlockingBridge {
  listInstalledApps(): Promise<InstalledAppInfo[]>;
  listRunningApps(): Promise<RunningAppInfo[]>;
  getStatus(): Promise<BlockingStatusInfo>;
  showShield(): Promise<boolean>;
  applyHosts(): Promise<HostsApplyResult>;
  removeHosts(): Promise<HostsRemoveResult>;
  generateExtension(): Promise<ExtensionGenerateResult>;
  getWebsiteStatus(): Promise<WebsiteBlockerStatus>;
  forceUnlockBudget(): Promise<AttentionBudgetDay>;
}

export interface TrackingBridge {
  getPrefs(): Promise<TrackingPrefs>;
  toggleAutoTracking(): Promise<boolean>;
  setPrivacyBlocklist(blocklist: PrivacyBlocklist): Promise<PrivacyBlocklist>;
  listApps(): Promise<RunningAppInfo[]>;
  requestScreenRecording(): Promise<boolean>;
  requestAccessibility(): Promise<boolean>;
  deleteData(): Promise<void>;
  onUpdated(callback: () => void): () => void;
}

export interface TrayState {
  title: string;
  tooltip: string;
  menu: TrayMenuItem[];
  widgetVisible: boolean;
  widgetMini: boolean;
  widgetBounds: { x: number; y: number; width: number; height: number } | null;
  reminderVisible: boolean;
  spotlightVisible: boolean;
  shortcutsRegistered: Record<string, boolean>;
}

export interface DesktopAppInfo {
  platform: string;
  version: string;
  openAtLogin: boolean;
  screenPermission: string;
  accessibilityPermission: boolean;
  shortcutsRegistered: Record<string, boolean>;
}

export interface SuperfocusBridge {
  readonly platform: string;
  readonly versions: {
    readonly electron: string;
    readonly chrome: string;
    readonly node: string;
  };
  openWindow(kind: DesktopWindowKind): Promise<void>;
  readonly storage: StorageBridge;
  getSnapshot(): Promise<DesktopSnapshot>;
  onSnapshot(callback: (snapshot: DesktopSnapshot) => void): () => void;
  command(command: DesktopCommand): Promise<unknown>;
  openSpotlight(mode: SpotlightMode): Promise<void>;
  onStoreChanged(callback: (collection: CollectionName) => void): () => void;
  onNavigate(callback: (payload: NavigatePayload) => void): () => void;
  takePendingNavigation(): Promise<NavigatePayload | null>;
  rendererReady(): Promise<void>;
  onChime(callback: (chime: { style: ChimeStyle; phase: ChimePhase }) => void): () => void;
  notifyBudgetUsage(input: {
    title: string;
    limitMinutes: number;
    usedMinutes: number;
  }): Promise<{ sent: boolean; message: string | null }>;
  getAppInfo(): Promise<DesktopAppInfo>;
  setOpenAtLogin(enabled: boolean): Promise<{ openAtLogin: boolean }>;
  setShortcuts(shortcuts: Record<string, string>): Promise<Record<string, boolean>>;
  writeExport(fileName: string, contents: string): Promise<{ path: string }>;
  openExternal(url: string): Promise<void>;
  readonly widget: WidgetBridge;
  readonly spotlight: SpotlightBridge;
  readonly reminder: ReminderBridge;
  readonly shield: ShieldBridge;
  readonly blocking: BlockingBridge;
  readonly tracking: TrackingBridge;
  getTrayState(): Promise<TrayState>;
  invokeTrayItem(id: string): Promise<boolean>;
}
