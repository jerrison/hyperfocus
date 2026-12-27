import { app, nativeTheme, systemPreferences } from 'electron';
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
  newNoticeId,
  runDueLoops,
  toDateKey,
  saveAppSettings,
  saveDesktopSettings,
  saveFocusSettings,
  type AppSettings,
  type CollectionName,
  type DesktopCommand,
  type DesktopSnapshot,
  type DesktopTheme,
  type FocusSettings,
  type LocalStore,
  type NavigatePayload,
  type Notice,
  type ReminderSettings,
  type ReminderWindowData,
  type ShortcutAction,
  type ShortcutMap,
  type SpotlightDayBlock,
  type SpotlightGoalData,
  type SpotlightMode,
  type StorageAdapter,
  type TrayMenuState,
} from '@superfocus/core';
import { IPC } from '../shared/ipc';
import type { DesktopAppInfo, ReminderCommand, TrayState } from '../shared/bridge';
import { FocusEngine } from './focusEngine';
import { ReminderScheduler } from './reminderScheduler';
import { ReminderWindowController } from './reminderWindow';
import { registerDesktopShortcuts, unregisterDesktopShortcuts } from './shortcuts';
import { SpotlightController } from './spotlight';
import { TrayController } from './tray';
import { WidgetController } from './widget';
import { broadcast, getMainWindow, showMainWindow } from './windows';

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
    this.#startLoopScheduler();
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
      screenPermission = systemPreferences.getMediaAccessStatus('screen');
      accessibilityPermission = systemPreferences.isTrustedAccessibilityClient(false);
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
    this.#prevStatus = snapshot.status;
    this.#prevHadSummary = snapshot.summary !== null;
    broadcast(IPC.snapshot, snapshot);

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

  async onStorageChanged(collection: CollectionName): Promise<void> {
    this.#broadcastStoreChanged([collection]);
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
}
