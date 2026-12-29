import type { MobileIntent, MobileReminder, MobileReportNotification, WidgetSnapshot } from '@superfocus/core';

export type NativePlatform = 'ios' | 'android' | 'web';

export interface NativePermissionStatus {
  accessibility: boolean;
  overlay: boolean;
  notifications: boolean;
  exactAlarm: boolean;
  microphone: boolean;
  camera: boolean;
  batteryUnrestricted: boolean;
  screenTime: boolean;
  screenTimeAvailable: boolean;
}

export interface NativeBlockingSelection {
  apps: number;
  categories: number;
  webDomains: number;
  available: boolean;
  authorized: boolean;
}

export interface NativeLiveActivityState {
  status: 'idle' | 'running' | 'paused';
  title: string | null;
  goalColor: string | null;
  elapsedMs: number;
  chronometerBase: number | null;
  paused: boolean;
}

export interface NativeInstalledApp {
  packageName: string;
  label: string;
  icon?: string | null;
  system?: boolean;
}

export interface NativeBlockingConfig {
  enabled: boolean;
  mode: 'block' | 'allow';
  packages: string[];
  focusActive: boolean;
  focusLabel: string | null;
  focusGoalColor: string | null;
  sessionStartedAt: number | null;
  paused: boolean;
}

export interface NativeSpeechResult {
  text: string;
  isFinal?: boolean;
}

export interface NativeOcrResult {
  text: string;
  available: boolean;
}

export interface NativeListenerHandle {
  remove: () => Promise<void> | void;
}

export interface MobileNative {
  isNative: boolean;
  platform: NativePlatform;
  getStatus(): Promise<NativePermissionStatus>;
  openSettings(target: 'accessibility' | 'overlay' | 'notifications' | 'exactAlarm' | 'screenTime' | 'appDetails'): Promise<void>;
  requestPermissions(options?: { notifications?: boolean; microphone?: boolean; camera?: boolean; screenTime?: boolean }): Promise<NativePermissionStatus>;
  getInstalledApps(): Promise<NativeInstalledApp[]>;
  getBlockingSelection(): Promise<NativeBlockingSelection>;
  presentAppPicker(): Promise<NativeBlockingSelection>;
  clearBlockingSelection(): Promise<void>;
  setBlockingConfig(config: NativeBlockingConfig): Promise<void>;
  updateWidgets(snapshot: WidgetSnapshot): Promise<void>;
  updateLiveActivity(state: NativeLiveActivityState): Promise<void>;
  scheduleReminders(reminders: MobileReminder[], blockIds: string[], options?: { hideDetails?: boolean }): Promise<void>;
  scheduleReportNotifications(notifications: MobileReportNotification[]): Promise<void>;
  getLaunchIntent(): Promise<MobileIntent | null>;
  vibrate(ms?: number): Promise<void>;
  exitApp(): Promise<void>;
  getAppInfo(): Promise<{ versionName: string; versionCode: number }>;
  setSystemBars(options: { dark: boolean }): Promise<void>;
  saveExportFile(fileName: string, content: string): Promise<string>;
  recognizeText(dataUrl: string): Promise<NativeOcrResult>;
  speechAvailable(): Promise<boolean>;
  startSpeech(options?: { language?: string }): Promise<void>;
  stopSpeech(): Promise<void>;
  addListener(event: string, listener: (data: unknown) => void): Promise<NativeListenerHandle>;
}

interface CapacitorPluginLike {
  getStatus?: () => Promise<Partial<NativePermissionStatus>>;
  openSettings?: (options: { target: string }) => Promise<void>;
  requestPermissions?: (options?: { notifications?: boolean; microphone?: boolean; camera?: boolean; screenTime?: boolean }) => Promise<Partial<NativePermissionStatus>>;
  getInstalledApps?: () => Promise<NativeInstalledApp[] | { apps?: NativeInstalledApp[] }>;
  getBlockingSelection?: () => Promise<Partial<NativeBlockingSelection>>;
  presentAppPicker?: () => Promise<Partial<NativeBlockingSelection>>;
  clearBlockingSelection?: () => Promise<void>;
  setBlockingConfig?: (options: NativeBlockingConfig) => Promise<void>;
  updateWidgets?: (options: { snapshot: WidgetSnapshot }) => Promise<void>;
  updateLiveActivity?: (options: NativeLiveActivityState) => Promise<void>;
  scheduleReminders?: (options: { reminders: MobileReminder[]; blockIds: string[]; hideDetails?: boolean }) => Promise<void>;
  scheduleReportNotifications?: (options: { notifications: MobileReportNotification[] }) => Promise<void>;
  getLaunchIntent?: () => Promise<MobileIntent | null>;
  vibrate?: (options?: { ms?: number }) => Promise<void>;
  exitApp?: () => Promise<void>;
  getAppInfo?: () => Promise<{ versionName?: string; versionCode?: number }>;
  setSystemBars?: (options: { dark: boolean }) => Promise<void>;
  saveExportFile?: (options: { fileName: string; content: string }) => Promise<{ path?: string } | string>;
  recognizeText?: (options: { dataUrl: string }) => Promise<{ text?: string; available?: boolean }>;
  speechAvailable?: () => Promise<{ available: boolean }>;
  startSpeech?: (options?: { language?: string }) => Promise<void>;
  stopSpeech?: () => Promise<void>;
  addListener?: (event: string, listener: (data: unknown) => void) => Promise<NativeListenerHandle> | NativeListenerHandle;
}

const EMPTY_STATUS: NativePermissionStatus = {
  accessibility: false,
  overlay: false,
  notifications: false,
  exactAlarm: false,
  microphone: false,
  camera: false,
  batteryUnrestricted: false,
  screenTime: false,
  screenTimeAvailable: false,
};

const EMPTY_SELECTION: NativeBlockingSelection = {
  apps: 0,
  categories: 0,
  webDomains: 0,
  available: false,
  authorized: false,
};

function normalizeStatus(raw: Partial<NativePermissionStatus> | undefined): NativePermissionStatus {
  return { ...EMPTY_STATUS, ...(raw ?? {}) };
}

function normalizeSelection(raw: Partial<NativeBlockingSelection> | undefined): NativeBlockingSelection {
  return { ...EMPTY_SELECTION, ...(raw ?? {}) };
}

function capacitorPlugin(): CapacitorPluginLike | null {
  if (typeof window === 'undefined') return null;
  const cap = (window as unknown as { Capacitor?: { Plugins?: Record<string, unknown> } }).Capacitor;
  const plugin = cap?.Plugins?.SuperfocusNative as CapacitorPluginLike | undefined;
  return plugin ?? null;
}

function capacitorPlatform(): NativePlatform {
  if (typeof window === 'undefined') return 'web';
  const cap = (window as unknown as { Capacitor?: { getPlatform?: () => string } }).Capacitor;
  const platform = cap?.getPlatform?.();
  if (platform === 'ios' || platform === 'android') return platform;
  return 'web';
}

function wrapCapacitorPlugin(plugin: CapacitorPluginLike): MobileNative {
  return {
    isNative: true,
    platform: capacitorPlatform(),
    async getStatus() {
      return normalizeStatus(await plugin.getStatus?.());
    },
    async openSettings(target) {
      await plugin.openSettings?.({ target });
    },
    async requestPermissions(options) {
      return normalizeStatus(await plugin.requestPermissions?.(options));
    },
    async getInstalledApps() {
      const raw = await plugin.getInstalledApps?.();
      if (Array.isArray(raw)) return raw;
      return raw?.apps ?? [];
    },
    async getBlockingSelection() {
      return normalizeSelection(await plugin.getBlockingSelection?.());
    },
    async presentAppPicker() {
      return normalizeSelection(await plugin.presentAppPicker?.());
    },
    async clearBlockingSelection() {
      await plugin.clearBlockingSelection?.();
    },
    async setBlockingConfig(config) {
      await plugin.setBlockingConfig?.(config);
    },
    async updateWidgets(snapshot) {
      await plugin.updateWidgets?.({ snapshot });
    },
    async updateLiveActivity(state) {
      await plugin.updateLiveActivity?.(state);
    },
    async scheduleReminders(reminders, blockIds, options) {
      await plugin.scheduleReminders?.({ reminders, blockIds, hideDetails: options?.hideDetails });
    },
    async scheduleReportNotifications(notifications) {
      await plugin.scheduleReportNotifications?.({ notifications });
    },
    async getLaunchIntent() {
      return (await plugin.getLaunchIntent?.()) ?? null;
    },
    async vibrate(ms) {
      await plugin.vibrate?.({ ms });
    },
    async exitApp() {
      await plugin.exitApp?.();
    },
    async getAppInfo() {
      const info = await plugin.getAppInfo?.();
      return { versionName: info?.versionName ?? '', versionCode: info?.versionCode ?? 0 };
    },
    async setSystemBars(options) {
      await plugin.setSystemBars?.(options);
    },
    async saveExportFile(fileName, content) {
      const result = await plugin.saveExportFile?.({ fileName, content });
      if (typeof result === 'string') return result;
      return result?.path ?? fileName;
    },
    async recognizeText(dataUrl) {
      if (!plugin.recognizeText) return { text: '', available: false };
      const result = await plugin.recognizeText({ dataUrl });
      return {
        text: typeof result?.text === 'string' ? result.text : '',
        available: result?.available !== false,
      };
    },
    async speechAvailable() {
      return Boolean((await plugin.speechAvailable?.())?.available);
    },
    async startSpeech(options) {
      await plugin.startSpeech?.(options);
    },
    async stopSpeech() {
      await plugin.stopSpeech?.();
    },
    async addListener(event, listener) {
      const handle = await Promise.resolve(plugin.addListener?.(event, listener));
      return {
        remove: async () => {
          await handle?.remove?.();
        },
      };
    },
  };
}

type SpeechRecognitionResult = ArrayLike<{ transcript: string }> & { isFinal?: boolean };

type SpeechRecognitionLike = {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: { results: ArrayLike<SpeechRecognitionResult>; resultIndex: number }) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
};

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function speechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const scope = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return scope.SpeechRecognition ?? scope.webkitSpeechRecognition ?? null;
}

function createWebNative(): MobileNative {
  const listeners = new Map<string, Set<(data: unknown) => void>>();
  let recognition: SpeechRecognitionLike | null = null;
  let consumedSearch = false;

  const emit = (event: string, data: unknown) => {
    for (const listener of listeners.get(event) ?? []) listener(data);
  };

  const status = async (): Promise<NativePermissionStatus> => ({
    ...EMPTY_STATUS,
    notifications: typeof Notification !== 'undefined' && Notification.permission === 'granted',
  });

  return {
    isNative: false,
    platform: 'web',
    getStatus: status,
    async openSettings() {
      return undefined;
    },
    async requestPermissions(options) {
      if (options?.notifications && typeof Notification !== 'undefined' && Notification.permission === 'default') {
        try {
          await Notification.requestPermission();
        } catch {
          // Permission prompts can be unavailable in embedded browsers.
        }
      }
      return status();
    },
    async getInstalledApps() {
      return [];
    },
    async getBlockingSelection() {
      return { ...EMPTY_SELECTION };
    },
    async presentAppPicker() {
      return { ...EMPTY_SELECTION };
    },
    async clearBlockingSelection() {
      return undefined;
    },
    async setBlockingConfig() {
      return undefined;
    },
    async updateWidgets() {
      return undefined;
    },
    async updateLiveActivity() {
      return undefined;
    },
    async scheduleReminders() {
      return undefined;
    },
    async scheduleReportNotifications() {
      return undefined;
    },
    async getLaunchIntent() {
      if (consumedSearch || typeof window === 'undefined') return null;
      consumedSearch = true;
      const params = new URLSearchParams(window.location.search);
      const share = params.get('share');
      if (share) return { action: 'share', text: share };
      const blockId = params.get('block');
      if (blockId) return { action: 'openBlock', blockId, occurrenceDate: params.get('date') };
      const tab = params.get('tab');
      if (tab) return { action: 'openTab', tab };
      const url = params.get('url');
      if (url) return { url };
      return null;
    },
    async vibrate(ms) {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate(ms ?? 20);
      }
    },
    async exitApp() {
      return undefined;
    },
    async getAppInfo() {
      return { versionName: 'web', versionCode: 0 };
    },
    async setSystemBars() {
      return undefined;
    },
    async saveExportFile(fileName, content) {
      if (typeof document !== 'undefined') {
        const blob = new Blob([content], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = fileName;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        URL.revokeObjectURL(url);
      }
      return fileName;
    },
    async recognizeText() {
      return { text: '', available: false };
    },
    async speechAvailable() {
      return speechRecognitionCtor() !== null;
    },
    async startSpeech(options) {
      const Ctor = speechRecognitionCtor();
      if (!Ctor) {
        emit('speechError', { message: 'Speech recognition is not available in this browser.' });
        emit('speechEnd', {});
        return;
      }
      recognition?.stop();
      const instance = new Ctor();
      instance.continuous = true;
      instance.interimResults = true;
      instance.lang =
        options?.language && options.language !== 'auto'
          ? options.language
          : (typeof navigator !== 'undefined' && navigator.language) || 'en-US';
      instance.onresult = (event) => {
        let interim = '';
        let finalText = '';
        for (let index = event.resultIndex; index < event.results.length; index += 1) {
          const result = event.results[index];
          const transcript = result?.[0]?.transcript ?? '';
          if (!transcript) continue;
          if (result?.isFinal) finalText += transcript;
          else interim += transcript;
        }
        if (finalText.trim()) emit('speechResult', { text: finalText.trim(), isFinal: true });
        if (interim.trim()) emit('speechPartial', { text: interim.trim(), isFinal: false });
      };
      instance.onerror = (event) => {
        emit('speechError', { message: event.error ?? 'Speech recognition failed.' });
      };
      instance.onend = () => {
        emit('speechEnd', {});
      };
      recognition = instance;
      try {
        instance.start();
      } catch {
        emit('speechError', { message: 'Speech recognition could not start.' });
        emit('speechEnd', {});
      }
    },
    async stopSpeech() {
      recognition?.stop();
      recognition = null;
    },
    async addListener(event, listener) {
      const set = listeners.get(event) ?? new Set();
      set.add(listener);
      listeners.set(event, set);
      return {
        remove: async () => {
          set.delete(listener);
        },
      };
    },
  };
}

let webNative: MobileNative | null = null;

export function getNative(): MobileNative {
  const plugin = capacitorPlugin();
  if (plugin) return wrapCapacitorPlugin(plugin);
  if (!webNative) webNative = createWebNative();
  return webNative;
}

export function haptic(ms = 10): void {
  void getNative()
    .vibrate(ms)
    .catch(() => undefined);
}

export function resetNativeForTests(): void {
  webNative = null;
}
