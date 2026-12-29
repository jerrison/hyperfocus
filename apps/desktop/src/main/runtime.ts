import { app, nativeTheme, powerMonitor, systemPreferences } from 'electron';
import {
  createLocalStore,
  defaultAppSettings,
  defaultFocusSettings,
  defaultPomodoroPreference,
  defaultReminderSettings,
  defaultShortcuts,
  effectiveShortcuts,
  expandBlocks,
  getAppSettings,
  getDesktopSettings,
  getFocusSettings,
  getReminderSettings,
  getToolkitSettings,
  newNoticeId,
  runDueLoops,
  toDateKey,
  saveAppSettings,
  saveDesktopSettings,
  saveFocusSettings,
  saveToolkitSettings,
  type AppSettings,
  type AttentionBudgetDay,
  type BlockingStatusInfo,
  type BudgetHeadsUpCandidate,
  type CollectionName,
  type DesktopCommand,
  type DesktopSnapshot,
  type DesktopTheme,
  type ExtensionGenerateResult,
  type FocusSettings,
  type HostsApplyResult,
  type HostsRemoveResult,
  type InstalledAppInfo,
  type LocalStore,
  type NavigatePayload,
  type Notice,
  type ReminderSettings,
  type ReminderWindowData,
  type RunningAppInfo,
  type ShieldCommand,
  type ShortcutAction,
  type ShortcutMap,
  type SpotlightDayBlock,
  type SpotlightGoalData,
  type SpotlightMode,
  type StorageAdapter,
  type TrayMenuState,
  type WebsiteBlockerStatus,
} from '@superfocus/core';
import { IPC } from '../shared/ipc';
import type { DesktopAppInfo, ReminderCommand, TrayState } from '../shared/bridge';
import { BlockingController } from './blockingController';
import { BudgetTracker } from './budgetTracker';
import { FocusEngine } from './focusEngine';
import { NativeHelperRunner } from './helper';
import { ReminderScheduler } from './reminderScheduler';
import { ReminderWindowController } from './reminderWindow';
import { registerDesktopShortcuts, unregisterDesktopShortcuts } from './shortcuts';
import { ShieldWindowController } from './shieldWindow';
import { SpotlightController } from './spotlight';
import { TrackingCapture } from './trackingCapture';
import { TrayController } from './tray';
import { WebsiteBlocker } from './websiteBlocker';
import { WidgetController } from './widget';
import { broadcast, getMainWindow, showMainWindow } from './windows';

function envPositiveInt(name: string): number | undefined {
  const raw = process.env[name];
  if (!raw) return undefined;
  const value = Number.parseInt(raw, 10);
  return Number.isFinite(value) && value > 0 ? value : undefined;
}

const SETTINGS_COMMANDS = new Set<DesktopCommand['type']>([
  'setPomodoro',
  'toggleBlockReminders',
  'toggleAutoShow',
  'toggleWidgetMini',
  'setUpdateBlockTimes',
  'setChimeStyle',
  'setReminderLead',
  'dismissReminder',
]);

export class DesktopRuntime {
  readonly #store: LocalStore;
  readonly #widget = new WidgetController();
  readonly #spotlight = new SpotlightController();
  readonly #reminderWindow: ReminderWindowController;
  readonly #tray: TrayController;
  readonly #engine: FocusEngine;
  readonly #scheduler: ReminderScheduler;
  readonly #helper = new NativeHelperRunner();
  readonly #shieldWindow = new ShieldWindowController();
  readonly #budget: BudgetTracker;
  readonly #blocking: BlockingController;
  readonly #websiteBlocker: WebsiteBlocker;
  readonly #tracking: TrackingCapture;
  #powerListeners: Array<() => void> = [];
  #prevSessionId: DesktopSnapshot['sessionId'] = null;
  #focusSettings: FocusSettings = defaultFocusSettings;
  #reminderSettings: ReminderSettings = defaultReminderSettings;
  #appSettings: AppSettings = defaultAppSettings;
  #receivedAt = Date.now();
  #pendingNavigate: NavigatePayload | null = null;
  #rendererReady = false;
  #shortcutsRegistered: Record<string, boolean> = {};
  #appliedOpenAtLogin: boolean | null = null;
  #shortcuts: ShortcutMap = defaultShortcuts(process.platform === 'darwin');
  #loopTimer: ReturnType<typeof setInterval> | null = null;
  #loopRunning = false;
  #started = false;
  #userHidden = false;
  #prevStatus: DesktopSnapshot['status'] = 'idle';
  #prevHadSummary = false;
  #extensionTimer: ReturnType<typeof setTimeout> | null = null;
  #firstSnapshot = true;

  constructor(storage: StorageAdapter) {
    this.#store = createLocalStore(storage);
    this.#reminderWindow = new ReminderWindowController(() =>
      this.#widget.isVisible() ? this.#widget.getBounds() : null,
    );
    this.#engine = new FocusEngine({
      store: this.#store,
      theme: () => this.#theme(),
      widgetVisible: () => this.#widget.isVisible(),
      onSnapshot: (snapshot) => this.#handleSnapshot(snapshot),
      onChime: (chime) => broadcast(IPC.chime, chime),
      onStoreChanged: (collections) => this.#broadcastStoreChanged(collections),
      onWidgetCommand: (command) => this.#handleWidgetCommand(command),
      onOpenSpotlight: (mode) => this.#spotlight.toggle(mode),
      onOpenMain: () => showMainWindow(),
      onQuit: () => app.quit(),
      resolveSummaryOwner: (command) => {
        if (command.type === 'finish' && command.origin === 'widget') return 'widget';
        const main = getMainWindow();
        const visible = Boolean(main && main.isVisible() && !main.isMinimized());
        return visible ? 'main' : 'widget';
      },
    });
    this.#scheduler = new ReminderScheduler({
      store: this.#store,
      getSnapshot: () => this.#engine.snapshot,
      showReminder: (data) => this.#reminderWindow.show(data),
      pushReminderData: (data) => this.#reminderWindow.pushData(data),
      hideReminder: () => this.#reminderWindow.hide(),
      onCommand: async (command) => {
        await this.handleCommand(command);
      },
      onNavigate: (payload) => this.sendNavigate(payload),
      onStoreChanged: (collections) => this.#broadcastStoreChanged(collections),
    });
    this.#tray = new TrayController({
      getSnapshot: () => this.#engine.snapshot,
      getReceivedAt: () => this.#receivedAt,
      getMenuState: () => this.#trayMenuState(),
      onCommand: async (command) => {
        await this.handleCommand(command);
      },
      onOpenMain: () => showMainWindow(),
    });
    this.#budget = new BudgetTracker({
      store: this.#store,
      idleSeconds: () => powerMonitor.getSystemIdleTime(),
      tickMs: envPositiveInt('SUPERFOCUS_BUDGET_TICK_MS'),
      idleThresholdSeconds: envPositiveInt('SUPERFOCUS_BUDGET_IDLE_SECONDS'),
      onStoreChanged: (collections) => this.#broadcastStoreChanged(collections),
      onHeadsUp: (candidate) => void this.#handleBudgetHeadsUp(candidate),
      onReached: (status, appName) => void this.#blocking.showBudgetReached(status, appName),
    });
    this.#blocking = new BlockingController({
      store: this.#store,
      helper: this.#helper,
      shield: this.#shieldWindow,
      budget: this.#budget,
      platform: process.platform,
      theme: () => this.#theme(),
      onStoreChanged: (collections) => this.#broadcastStoreChanged(collections),
      pauseFocusSession: async () => {
        try {
          await this.handleCommand({ type: 'pause' });
        } catch {
          // No active session to pause.
        }
      },
      onBlockingChanged: () => this.#tray.update(),
      tickMs: envPositiveInt('SUPERFOCUS_BLOCKING_TICK_MS'),
    });
    this.#websiteBlocker = new WebsiteBlocker({
      store: this.#store,
      userDataDir: app.getPath('userData'),
      platform: process.platform,
      env: process.env,
      onStoreChanged: (collections) => this.#broadcastStoreChanged(collections),
    });
    this.#tracking = new TrackingCapture({
      userDataDir: app.getPath('userData'),
      helper: this.#helper,
      store: this.#store,
      platform: process.platform,
      env: process.env,
      permissions: () => this.#trackingPermissions(),
      getAutoTracking: async () => (await getToolkitSettings(this.#store)).extensions.realityTracking,
      setAutoTracking: async (enabled) => {
        const current = await getToolkitSettings(this.#store);
        await saveToolkitSettings(this.#store, {
          extensions: { ...current.extensions, realityTracking: enabled },
        });
        this.#broadcastStoreChanged(['toolkitSettings']);
      },
      promptAccessibility: () => {
        const forced = process.env['SUPERFOCUS_TRACKING_FORCE_PERMISSIONS'];
        if (forced === 'granted') return true;
        if (forced === 'denied') return false;
        try {
          return systemPreferences.isTrustedAccessibilityClient(true);
        } catch {
          return false;
        }
      },
      onStoreChanged: (collections) => this.#broadcastStoreChanged(collections),
      onCaptureStalled: (info) => {
        console.error('[trackingCapture] capture stalled', info);
      },
      onPrefsChanged: () => {
        const win = getMainWindow();
        if (win && !win.isDestroyed()) win.webContents.send(IPC.trackingUpdated);
      },
    });
  }

  get store(): LocalStore {
    return this.#store;
  }

  get snapshot(): DesktopSnapshot {
    return this.#engine.snapshot;
  }

  async start(): Promise<void> {
    if (this.#started) return;
    this.#started = true;
    getMainWindow()?.on('closed', () => {
      this.#rendererReady = false;
    });
    await this.#refreshSettings();
    this.#widget.ensure();
    this.#tray.start();
    this.#shortcuts = effectiveShortcuts(this.#appSettings, process.platform === 'darwin');
    this.#registerShortcuts();
    this.#applyOpenAtLogin(this.#appSettings.desktop.openAtLogin);
    await this.#scheduler.start();
    await this.#engine.start();
    await this.#primeNotifications();
    await this.#pushSpotlightData();
    const websiteStart = this.#websiteBlocker.start().catch((error: unknown) => {
      console.error('[website-blocker] start failed', error);
    });
    this.#budget.start();
    await this.#blocking.start();
    this.#wirePowerMonitor();
    try {
      if (powerMonitor.getSystemIdleState(60) === 'locked') this.#tracking.setLocked(true);
    } catch {
      // Some platforms do not expose lock state.
    }
    await this.#tracking.start();
    this.#startLoopScheduler();
    await websiteStart;
    nativeTheme.on('updated', () => {
      void this.#engine.refresh();
    });
  }

  stop(): void {
    if (this.#loopTimer) {
      clearInterval(this.#loopTimer);
      this.#loopTimer = null;
    }
    this.#engine.stop();
    this.#scheduler.dispose();
    this.#tray.stop();
    unregisterDesktopShortcuts();
    this.#widget.destroy();
    this.#spotlight.destroy();
    this.#reminderWindow.destroy();
    if (this.#extensionTimer) clearTimeout(this.#extensionTimer);
    this.#extensionTimer = null;
    this.#blocking.destroy();
    this.#budget.stop();
    this.#tracking.stop();
    void this.#websiteBlocker.stop();
    this.#shieldWindow.destroy();
    for (const remove of this.#powerListeners) remove();
    this.#powerListeners = [];
  }

  #trackingPermissions(): { screenGranted: boolean; axGranted: boolean } {
    const forced = process.env['SUPERFOCUS_TRACKING_FORCE_PERMISSIONS'];
    if (forced === 'granted') return { screenGranted: true, axGranted: true };
    if (forced === 'denied') return { screenGranted: false, axGranted: false };
    if (process.platform === 'win32') return { screenGranted: true, axGranted: true };
    try {
      return {
        screenGranted: systemPreferences.getMediaAccessStatus('screen') === 'granted',
        axGranted: systemPreferences.isTrustedAccessibilityClient(false),
      };
    } catch {
      return { screenGranted: false, axGranted: false };
    }
  }

  #wirePowerMonitor(): void {
    const onLock = (): void => {
      this.#budget.setLocked(true);
      this.#tracking.setLocked(true);
    };
    const onUnlock = (): void => {
      this.#budget.setLocked(false);
      this.#tracking.setLocked(false);
    };
    const onSuspend = (): void => {
      this.#budget.setSuspended(true);
      this.#tracking.setSuspended(true);
    };
    const onResume = (): void => {
      this.#budget.setSuspended(false);
      this.#tracking.setSuspended(false);
      void this.#blocking.refresh();
    };
    powerMonitor.on('lock-screen', onLock);
    powerMonitor.on('unlock-screen', onUnlock);
    powerMonitor.on('suspend', onSuspend);
    powerMonitor.on('resume', onResume);
    this.#powerListeners = [
      () => powerMonitor.off('lock-screen', onLock),
      () => powerMonitor.off('unlock-screen', onUnlock),
      () => powerMonitor.off('suspend', onSuspend),
      () => powerMonitor.off('resume', onResume),
    ];
  }

  async #handleBudgetHeadsUp(candidate: BudgetHeadsUpCandidate): Promise<void> {
    const notice: Notice = {
      id: newNoticeId(),
      type: 'system',
      title: candidate.title,
      body: candidate.message,
      route: '/focus',
      createdAt: new Date().toISOString(),
      readAt: null,
    };
    await this.#store.notices.save(notice);
    this.#broadcastStoreChanged(['notices']);
  }

  #registerShortcuts(): void {
    unregisterDesktopShortcuts();
    this.#shortcutsRegistered = registerDesktopShortcuts(
      {
        newTask: () => this.#spotlight.toggle('task'),
        newJournalEntry: () => this.#spotlight.toggle('journal'),
        askCoach: () => this.#spotlight.toggle('coach'),
        toggleWidget: () => this.toggleWidget(),
        showMain: () => showMainWindow(),
      },
      this.#shortcuts,
    );
  }

  #applyOpenAtLogin(enabled: boolean): void {
    if (!app.isPackaged) return;
    if (this.#appliedOpenAtLogin === enabled) return;
    try {
      app.setLoginItemSettings({ openAtLogin: enabled });
      this.#appliedOpenAtLogin = enabled;
    } catch {
      // Login items are best effort; the setting still persists locally.
    }
  }

  #startLoopScheduler(): void {
    if (this.#loopTimer) return;
    void this.#runDueLoops();
    this.#loopTimer = setInterval(() => void this.#runDueLoops(), 60_000);
  }

  async #runDueLoops(): Promise<void> {
    if (this.#loopRunning) return;
    this.#loopRunning = true;
    try {
      const results = await runDueLoops(this.#store);
      if (results.length === 0) return;
      for (const result of results) {
        if (result.run.status === 'failed') continue;
        const firstLine = result.run.summary.split('\n')[0] ?? result.run.summary;
        const notice: Notice = {
          id: newNoticeId(),
          type: 'coach_reminder',
          title: result.loop.name,
          body: firstLine.length > 140 ? `${firstLine.slice(0, 139)}…` : firstLine,
          route: '/coach',
          createdAt: new Date().toISOString(),
          readAt: null,
        };
        await this.#store.notices.save(notice);
      }
      this.#broadcastStoreChanged(['loops', 'loopRuns', 'coachThreads', 'coachMessages', 'notices']);
    } catch {
      // Loop scheduling is best effort and never interrupts focus.
    } finally {
      this.#loopRunning = false;
    }
  }

  async applyShortcuts(overrides: Record<string, string>): Promise<Record<string, boolean>> {
    await saveAppSettings(this.#store, {
      desktop: { ...this.#appSettings.desktop, shortcuts: overrides },
    });
    await this.#refreshSettings();
    this.#shortcuts = effectiveShortcuts(this.#appSettings, process.platform === 'darwin');
    this.#registerShortcuts();
    this.#broadcastStoreChanged(['appSettings']);
    return this.#shortcutsRegistered;
  }

  async setOpenAtLogin(enabled: boolean): Promise<{ openAtLogin: boolean }> {
    await saveAppSettings(this.#store, {
      desktop: { ...this.#appSettings.desktop, openAtLogin: enabled },
    });
    await this.#refreshSettings();
    this.#applyOpenAtLogin(enabled);
    this.#broadcastStoreChanged(['appSettings']);
    return { openAtLogin: enabled };
  }

  getAppInfo(): DesktopAppInfo {
    let screenPermission = 'unknown';
    let accessibilityPermission = false;
    try {
      const permissions = this.#trackingPermissions();
      const forced = process.env['SUPERFOCUS_TRACKING_FORCE_PERMISSIONS'];
      screenPermission =
        forced === 'granted'
          ? 'granted'
          : forced === 'denied'
            ? 'denied'
            : permissions.screenGranted
              ? 'granted'
              : systemPreferences.getMediaAccessStatus('screen');
      accessibilityPermission = permissions.axGranted;
    } catch {
      // Permission probes are unavailable on some platforms.
    }
    return {
      platform: process.platform,
      version: app.getVersion(),
      openAtLogin: this.#appSettings.desktop.openAtLogin,
      screenPermission,
      accessibilityPermission,
      shortcutsRegistered: this.#shortcutsRegistered,
    };
  }

  getShortcutsRegistered(): Record<ShortcutAction, boolean> {
    return this.#shortcutsRegistered as Record<ShortcutAction, boolean>;
  }

  #theme(): DesktopTheme {
    return nativeTheme.shouldUseDarkColors ? 'dark' : 'light';
  }

  async #refreshSettings(): Promise<void> {
    const [focusSettings, reminderSettings, appSettings] = await Promise.all([
      getFocusSettings(this.#store),
      getReminderSettings(this.#store),
      getAppSettings(this.#store),
    ]);
    this.#focusSettings = focusSettings;
    this.#reminderSettings = reminderSettings;
    this.#appSettings = appSettings;
  }

  #trayMenuState(): TrayMenuState {
    return {
      pomodoro: this.#focusSettings.pomodoro ?? defaultPomodoroPreference,
      blockReminders: this.#reminderSettings.enabled,
      autoShowWidget: this.#focusSettings.autoShowWidget,
      widgetMini: this.#focusSettings.widgetMini,
      widgetVisible: this.#widget.isVisible(),
      appName: app.getName(),
      version: app.getVersion(),
      isMac: process.platform === 'darwin',
    };
  }

  #handleSnapshot(snapshot: DesktopSnapshot): void {
    this.#receivedAt = Date.now();
    const wasRunning = this.#prevStatus !== 'idle';
    const hadSummary = this.#prevHadSummary;
    const running = snapshot.status !== 'idle';
    if (this.#firstSnapshot) {
      this.#firstSnapshot = false;
    } else if (!wasRunning && running) {
      this.#userHidden = false;
    }
    const sessionChanged = snapshot.sessionId !== this.#prevSessionId;
    const statusChanged = snapshot.status !== this.#prevStatus;
    const sessionEnded = wasRunning && (!running || sessionChanged);
    if (sessionEnded) {
      void this.#tracking.flushPartialChunk().catch((error: unknown) => {
        console.error('[trackingCapture] session flush failed', error);
      });
    }
    this.#prevStatus = snapshot.status;
    this.#prevSessionId = snapshot.sessionId;
    this.#prevHadSummary = snapshot.summary !== null;
    broadcast(IPC.snapshot, snapshot);
    if (sessionChanged || statusChanged || wasRunning !== running) this.#blocking.onSnapshot();

    let visibilityChanged = false;
    if (running) {
      if (this.#focusSettings.autoShowWidget && !this.#userHidden && !this.#widget.isVisible()) {
        this.#widget.show();
        visibilityChanged = true;
      }
    } else if (snapshot.summary) {
      if (snapshot.summaryOwner === 'widget') {
        if (!this.#widget.isVisible()) {
          this.#widget.show();
          visibilityChanged = true;
        }
      } else if (this.#widget.isVisible()) {
        this.#widget.hide();
        visibilityChanged = true;
      }
    } else if (this.#widget.isVisible() && (wasRunning || hadSummary)) {
      this.#widget.hide();
      visibilityChanged = true;
    }
    if (visibilityChanged) {
      queueMicrotask(() => void this.#engine.refresh());
    }
    this.#tray.update();
    this.#scheduler.onSnapshot(snapshot);
  }

  async #handleWidgetCommand(command: DesktopCommand): Promise<void> {
    if (command.type === 'hideWidget') {
      this.#widget.hide();
      this.#userHidden = true;
    } else if (command.type === 'showWidget') {
      this.#widget.show();
      this.#userHidden = false;
    } else if (command.type === 'toggleWidget') {
      this.toggleWidget();
    }
    this.#tray.update();
  }

  toggleWidget(): void {
    if (this.#widget.isVisible()) {
      this.#widget.hide();
      this.#userHidden = true;
    } else {
      this.#widget.show();
      this.#userHidden = false;
    }
    this.#tray.update();
  }

  async handleCommand(command: DesktopCommand): Promise<unknown> {
    if (command.type === 'openSpotlight') {
      this.#spotlight.toggle(command.mode);
      return { changed: false, events: [] };
    }
    if (command.type === 'openMain') {
      showMainWindow();
      return { changed: false, events: [] };
    }
    if (command.type === 'quit') {
      app.quit();
      return { changed: false, events: [] };
    }
    const previousSettings = this.#focusSettings;
    const result = await this.#engine.handleCommand(command);
    if (SETTINGS_COMMANDS.has(command.type)) {
      await this.#refreshSettings();
      this.#applyFocusSettingsEffects(previousSettings);
      if (
        command.type === 'toggleBlockReminders' ||
        command.type === 'setReminderLead' ||
        command.type === 'dismissReminder'
      ) {
        this.#scheduler.onPrefsChanged();
      }
      await this.#engine.refresh();
    }
    return result;
  }

  #applyFocusSettingsEffects(previous: FocusSettings): void {
    if (previous.widgetMini !== this.#focusSettings.widgetMini) {
      this.#widget.getWindow()?.webContents.send(IPC.widgetMiniChanged, this.#focusSettings.widgetMini);
    }
    if (previous.autoShowWidget !== this.#focusSettings.autoShowWidget) {
      if (this.#focusSettings.autoShowWidget && this.#engine.snapshot.status !== 'idle' && !this.#widget.isVisible()) {
        this.#userHidden = false;
        this.#widget.show();
      } else if (!this.#focusSettings.autoShowWidget && this.#widget.isVisible()) {
        this.#userHidden = true;
        this.#widget.hide();
      }
    }
  }

  async handleReminderCommand(command: ReminderCommand): Promise<void> {
    await this.#scheduler.handleCommand(command);
  }

  reminderResize(size: { width: number; height: number }): void {
    this.#reminderWindow.resize(size);
  }

  reminderReady(): void {
    this.#reminderWindow.resend();
  }

  async setWidgetMini(on: boolean): Promise<void> {
    await saveFocusSettings(this.#store, { widgetMini: on });
    await this.#refreshSettings();
    this.#widget.getWindow()?.webContents.send(IPC.widgetMiniChanged, on);
    this.#broadcastStoreChanged(['focusSettings']);
    await this.#engine.refresh();
  }

  async notifyBudgetUsage(input: {
    title: string;
    limitMinutes: number;
    usedMinutes: number;
  }): Promise<{ sent: boolean; message: string | null }> {
    return this.#scheduler.notifyBudgetUsage(input);
  }

  #scheduleExtensionRefresh(): void {
    if (this.#extensionTimer) clearTimeout(this.#extensionTimer);
    this.#extensionTimer = setTimeout(() => {
      this.#extensionTimer = null;
      void this.#websiteBlocker.generateExtension().catch((error: unknown) => {
        console.error('[website-blocker] extension refresh failed', error);
      });
    }, 500);
  }

  async onStorageChanged(collection: CollectionName): Promise<void> {
    this.#broadcastStoreChanged([collection]);
    this.#blocking.onStorageChanged(collection);
    if (
      collection === 'blockingPresets' ||
      collection === 'attentionBudgetSettings' ||
      collection === 'toolkitSettings'
    ) {
      this.#scheduleExtensionRefresh();
    }
    if (collection === 'toolkitSettings') {
      void this.#budget.tick();
      void this.#tracking.sync();
    }
    if (collection === 'desktopSettings') {
      await this.#tracking.reloadSettings();
    }
    if (collection === 'goals' || collection === 'blocks' || collection === 'tasks') {
      await this.#pushSpotlightData();
    }
    if (collection === 'appSettings') {
      const previousShortcuts = this.#shortcuts;
      await this.#refreshSettings();
      const nextShortcuts = effectiveShortcuts(this.#appSettings, process.platform === 'darwin');
      if (JSON.stringify(previousShortcuts) !== JSON.stringify(nextShortcuts)) {
        this.#shortcuts = nextShortcuts;
        this.#registerShortcuts();
      }
      this.#applyOpenAtLogin(this.#appSettings.desktop.openAtLogin);
    }
    if (
      collection === 'focusSessions' ||
      collection === 'blocks' ||
      collection === 'tasks' ||
      collection === 'subtasks' ||
      collection === 'goals' ||
      collection === 'musicSettings' ||
      collection === 'focusSettings' ||
      collection === 'reminderSettings' ||
      collection === 'desktopSettings' ||
      collection === 'notices'
    ) {
      const previousSettings = this.#focusSettings;
      await this.#refreshSettings();
      this.#applyFocusSettingsEffects(previousSettings);
      await this.#engine.refresh();
    }
  }

  #broadcastStoreChanged(collections: CollectionName[]): void {
    for (const collection of collections) broadcast(IPC.storeChanged, collection);
  }

  async #primeNotifications(): Promise<void> {
    const settings = await getDesktopSettings(this.#store);
    if (settings.notificationPermissionPrimed) return;
    await saveDesktopSettings(this.#store, { notificationPermissionPrimed: true });
    const notice: Notice = {
      id: newNoticeId(),
      type: 'system',
      title: 'Reminders are on',
      body: 'Superfocus will nudge you before blocks start. Change this any time in Focus settings.',
      route: '/focus',
      createdAt: new Date().toISOString(),
      readAt: null,
    };
    await this.#store.notices.save(notice);
    this.#broadcastStoreChanged(['notices', 'desktopSettings']);
    await this.#scheduler.evaluate();
  }

  async #pushSpotlightData(): Promise<void> {
    const goals = await this.#store.goals.list();
    const data: { goals: SpotlightGoalData[] } = {
      goals: goals.map((goal) => ({ id: goal.id, name: goal.name, color: goal.color, archived: goal.archived })),
    };
    this.#spotlight.setData(data);
    await this.requestSpotlightDayBlocks(toDateKey(new Date()));
  }

  async requestSpotlightDayBlocks(dateKey: string): Promise<void> {
    const [blocks, goals] = await Promise.all([this.#store.blocks.list(), this.#store.goals.list()]);
    const goalColor = new Map(goals.map((goal) => [goal.id, goal.color]));
    const archivedGoalIds = new Set(goals.filter((goal) => goal.archived).map((goal) => goal.id));
    const occurrences = expandBlocks([...blocks], dateKey, dateKey).filter(
      (occurrence) =>
        !occurrence.block.isCompleted &&
        !occurrence.block.isAllDay &&
        occurrence.block.type !== 'protected' &&
        !(occurrence.block.goalId && archivedGoalIds.has(occurrence.block.goalId)),
    );
    const data: SpotlightDayBlock[] = occurrences.map((occurrence) => ({
      id: occurrence.block.id,
      title: occurrence.block.title,
      startTime: occurrence.startTime,
      endTime: occurrence.endTime,
      goalColor: occurrence.block.goalId ? (goalColor.get(occurrence.block.goalId) ?? null) : null,
    }));
    this.#spotlight.sendDayBlocks({ dateKey, blocks: data });
  }

  sendNavigate(payload: NavigatePayload): void {
    const window = showMainWindow();
    this.#pendingNavigate = payload;
    if (!this.#rendererReady || window.webContents.isLoading()) return;
    this.#pendingNavigate = null;
    window.webContents.send(IPC.navigate, payload);
  }

  markRendererReady(): void {
    this.#rendererReady = true;
  }

  takePendingNavigation(): NavigatePayload | null {
    const payload = this.#pendingNavigate;
    this.#pendingNavigate = null;
    return payload;
  }

  openSpotlight(mode: SpotlightMode): void {
    this.#spotlight.show(mode);
  }

  hideSpotlight(): void {
    this.#spotlight.hide();
  }

  resizeSpotlight(height: number, width?: number): void {
    this.#spotlight.resize(height, width);
  }

  setSpotlightPinned(pinned: boolean): void {
    this.#spotlight.setPinned(pinned);
  }

  readySpotlight(openId: number): void {
    this.#spotlight.ready(openId);
  }

  handOffCoach(payload: { prompt: string }): void {
    this.sendNavigate({ route: '/coach', handoff: { prompt: payload.prompt }, type: 'coach' });
  }

  spotlightNavigate(route: string): void {
    this.sendNavigate({ route, type: 'spotlight' });
  }

  get tracking(): TrackingCapture {
    return this.#tracking;
  }

  get widget(): WidgetController {
    return this.#widget;
  }

  get tray(): TrayController {
    return this.#tray;
  }

  getTrayState(): TrayState {
    const state = this.#tray.getState();
    return {
      title: state.title,
      tooltip: state.tooltip,
      menu: state.menu,
      widgetVisible: this.#widget.isVisible(),
      widgetMini: this.#focusSettings.widgetMini,
      widgetBounds: this.#widget.getBounds(),
      reminderVisible: this.#reminderWindow.isVisible(),
      spotlightVisible: this.#spotlight.isVisible(),
      shortcutsRegistered: this.#shortcutsRegistered,
    };
  }

  async invokeTrayItem(id: string): Promise<boolean> {
    return this.#tray.invokeItem(id);
  }

  getMainWindow(): ReturnType<typeof getMainWindow> {
    return getMainWindow();
  }

  reminderData(data: ReminderWindowData): void {
    this.#reminderWindow.pushData(data);
  }

  shieldReady(): void {
    this.#shieldWindow.ready();
  }

  shieldResize(height: number): void {
    this.#shieldWindow.resize(height);
  }

  async handleShieldCommand(command: ShieldCommand): Promise<void> {
    await this.#blocking.handleShieldCommand(command);
  }

  listInstalledApps(): Promise<InstalledAppInfo[]> {
    return this.#blocking.listInstalledApps();
  }

  listRunningApps(): Promise<RunningAppInfo[]> {
    return this.#blocking.listRunningApps();
  }

  getBlockingStatus(): BlockingStatusInfo {
    return this.#blocking.getStatus();
  }

  showShieldForActive(): Promise<boolean> {
    return this.#blocking.showShieldForActive();
  }

  applyHosts(): Promise<HostsApplyResult> {
    return this.#websiteBlocker.applyHosts();
  }

  removeHosts(): Promise<HostsRemoveResult> {
    return this.#websiteBlocker.removeHosts();
  }

  generateExtension(): Promise<ExtensionGenerateResult> {
    return this.#websiteBlocker.generateExtension();
  }

  getWebsiteStatus(): Promise<WebsiteBlockerStatus> {
    return this.#websiteBlocker.status();
  }

  async forceUnlockBudget(): Promise<AttentionBudgetDay> {
    const day = await this.#budget.forceUnlock(toDateKey(new Date()));
    await this.#blocking.refresh();
    return day;
  }
}
