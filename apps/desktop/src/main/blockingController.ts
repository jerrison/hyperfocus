import {
  TIMED_UNLOCK_MS,
  addBlockingUnlock,
  blockingHelperArgs,
  budgetLimitForApp,
  createJournalEntry,
  desktopSystem,
  findWindowForApp,
  getAttentionBudgetSettings,
  getToolkitSettings,
  loadBlockingState,
  normalizeUnlockReason,
  pruneBlockingUnlocks,
  toDateKey,
  type BlockingState,
  type BlockingStatusInfo,
  type BudgetLimitStatus,
  type CollectionName,
  type DesktopTheme,
  type InstalledAppInfo,
  type LocalStore,
  type LockWindow,
  type RunningAppInfo,
  type ShieldBudgetData,
  type ShieldCommand,
  type ShieldLockData,
  type ShieldWindowData,
} from '@superfocus/core';
import type { BudgetTracker } from './budgetTracker';
import type { HelperEvent, HelperProcess, HelperRunner } from './helper';
import type { ShieldWindowController } from './shieldWindow';

export interface BlockingControllerDeps {
  store: LocalStore;
  helper: HelperRunner;
  shield: ShieldWindowController;
  budget: BudgetTracker;
  platform: string;
  theme: () => DesktopTheme;
  now?: () => Date;
  onStoreChanged?: (collections: CollectionName[]) => void;
  pauseFocusSession?: () => Promise<void>;
  onBlockingChanged?: () => void;
  tickMs?: number;
}

export const BLOCKING_REFRESH_INTERVAL_MS = 15_000;

const RELEVANT_COLLECTIONS = new Set<CollectionName>([
  'blockingPresets',
  'blockingSettings',
  'blockingUnlocks',
  'attentionBudgetSettings',
  'attentionBudgetDays',
  'topThingSettings',
  'topThingDays',
  'focusSessions',
  'blocks',
  'tasks',
  'settings',
  'toolkitSettings',
]);

const RETRY_DELAY_MS = 15_000;

export class BlockingController {
  readonly #deps: BlockingControllerDeps;
  #shieldHelper: HelperProcess | null = null;
  #shieldKey = '';
  #watchHelper: HelperProcess | null = null;
  #watchKey = '';
  #shown: ShieldWindowData | null = null;
  #refreshing = false;
  #refreshQueued = false;
  #installedApps: InstalledAppInfo[] | null = null;
  #iconCache = new Map<string, string | null>();
  #lastState: BlockingState | null = null;
  #retryTimer: ReturnType<typeof setTimeout> | null = null;
  #tickTimer: ReturnType<typeof setInterval> | null = null;

  constructor(deps: BlockingControllerDeps) {
    this.#deps = deps;
  }

  #now(): Date {
    return this.#deps.now?.() ?? new Date();
  }

  get shown(): ShieldWindowData | null {
    return this.#shown;
  }

  async start(): Promise<void> {
    if (!this.#tickTimer) {
      this.#tickTimer = setInterval(() => void this.refresh(), this.#deps.tickMs ?? BLOCKING_REFRESH_INTERVAL_MS);
    }
    await this.refresh();
  }

  destroy(): void {
    this.#stopShieldHelper();
    this.#stopWatchHelper();
    if (this.#retryTimer) clearTimeout(this.#retryTimer);
    this.#retryTimer = null;
    if (this.#tickTimer) clearInterval(this.#tickTimer);
    this.#tickTimer = null;
    this.#shown = null;
  }

  onSnapshot(): void {
    void this.refresh();
  }

  onStorageChanged(collection: CollectionName): void {
    if (!RELEVANT_COLLECTIONS.has(collection)) return;
    void this.refresh();
  }

  async refresh(): Promise<void> {
    if (this.#refreshing) {
      this.#refreshQueued = true;
      return;
    }
    this.#refreshing = true;
    try {
      await this.#refreshOnce();
    } catch (error) {
      console.error('[blocking] refresh failed', error);
    } finally {
      this.#refreshing = false;
      if (this.#refreshQueued) {
        this.#refreshQueued = false;
        void this.refresh();
      }
    }
  }

  async #refreshOnce(): Promise<void> {
    const store = this.#deps.store;
    const now = this.#now();
    const pruned = await pruneBlockingUnlocks(store, now);
    if (pruned > 0) this.#deps.onStoreChanged?.(['blockingUnlocks']);
    const state = await loadBlockingState(store, now);
    this.#lastState = state;
    const budgetEnabled = (await getToolkitSettings(store)).extensions.attentionBudget;
    const snapshot = await this.#deps.budget.snapshot(toDateKey(now));
    const system = desktopSystem(this.#deps.platform);
    const closedApps = budgetEnabled ? snapshot.closedApps.map((app) => app.bundleId) : [];
    const args = system ? blockingHelperArgs(state.activeWindows, closedApps, system) : { apps: [], allow: null };
    this.#syncShieldHelper(args);
    const budgetSettings = await getAttentionBudgetSettings(store);
    const activeLimitIds = new Set(
      budgetEnabled
        ? snapshot.statuses.filter((status) => status.activeToday).map((status) => status.limit.id)
        : [],
    );
    const watchApps = [
      ...new Set(
        budgetSettings.limits
          .filter((limit) => activeLimitIds.has(limit.id))
          .flatMap((limit) =>
            limit.items.flatMap((item) => (item.kind === 'desktop_app' ? [item.bundleId] : [])),
          ),
      ),
    ].sort();
    this.#syncWatchHelper(watchApps);

    const shown = this.#shown;
    if (shown) {
      if (shown.kind === 'lock') {
        if (!state.activeWindows.some((window) => window.id === shown.window.id)) this.hide();
      } else if (
        !budgetEnabled ||
        !snapshot.statuses.some((status) => status.limit.id === shown.budget.id && status.state === 'reached')
      ) {
        this.hide();
      }
    }
    this.#deps.onBlockingChanged?.();
  }

  #syncShieldHelper(args: { apps: string[]; allow: string[] | null }): void {
    const key = JSON.stringify([args.apps, args.allow]);
    if (this.#shieldHelper && !this.#shieldHelper.stopped && key === this.#shieldKey) return;
    this.#stopShieldHelper();
    this.#shieldKey = key;
    if (args.apps.length === 0 && args.allow === null) return;
    const helperArgs = ['shield', '--apps', args.apps.join(',')];
    if (args.allow !== null) {
      if (args.allow.length === 0) helperArgs.push('--block-all');
      else helperArgs.push('--allow', args.allow.join(','));
    }
    const process = this.#deps.helper.spawnStream(
      helperArgs,
      (event) => this.#handleHelperEvent(event),
      () => {
        if (this.#shieldHelper === process) {
          this.#shieldHelper = null;
          this.#scheduleRetry();
        }
      },
    );
    this.#shieldHelper = process;
  }

  #stopShieldHelper(): void {
    if (!this.#shieldHelper) return;
    this.#shieldHelper.stop();
    this.#shieldHelper = null;
    this.#shieldKey = '';
  }

  #syncWatchHelper(apps: string[]): void {
    const key = apps.join(',');
    if (this.#watchHelper && !this.#watchHelper.stopped && key === this.#watchKey) return;
    this.#stopWatchHelper();
    this.#watchKey = key;
    if (apps.length === 0) return;
    const process = this.#deps.helper.spawnStream(
      ['watch', '--apps', apps.join(',')],
      (event) => {
        if ('front' in event) {
          this.#deps.budget.setFront(typeof event.front === 'string' ? event.front : null);
        }
      },
      () => {
        if (this.#watchHelper === process) {
          this.#watchHelper = null;
          this.#deps.budget.setFront(null);
          this.#scheduleRetry();
        }
      },
    );
    this.#watchHelper = process;
  }

  #stopWatchHelper(): void {
    if (!this.#watchHelper) return;
    this.#watchHelper.stop();
    this.#watchHelper = null;
    this.#watchKey = '';
    this.#deps.budget.setFront(null);
  }

  #scheduleRetry(): void {
    if (this.#retryTimer) return;
    this.#retryTimer = setTimeout(() => {
      this.#retryTimer = null;
      void this.refresh();
    }, RETRY_DELAY_MS);
  }

  #handleHelperEvent(event: HelperEvent): void {
    if (typeof event.blocked === 'string' && event.blocked.length > 0) {
      const name = typeof event.name === 'string' && event.name.length > 0 ? event.name : event.blocked;
      void this.showBlocked(event.blocked, name);
    }
  }

  #lockData(window: LockWindow, appName: string, appIcon: string | null): ShieldLockData {
    return {
      kind: 'lock',
      window: {
        id: window.id,
        kind: window.kind,
        mode: window.mode,
        presetName: window.presetName,
        title: window.title,
        endMs: window.endMs,
      },
      appName,
      appIcon,
      holdSeconds: this.#lastState?.settings.holdSeconds ?? null,
      unlockState: 'idle',
      error: null,
      theme: this.#deps.theme(),
    };
  }

  #budgetData(status: BudgetLimitStatus, dateKey: string, appName: string, appIcon: string | null): ShieldBudgetData {
    return {
      kind: 'budget',
      budget: { id: status.limit.id, localDate: dateKey as ShieldBudgetData['budget']['localDate'], allowedSeconds: status.allowedSeconds },
      appName,
      appIcon,
      holdSeconds: this.#lastState?.settings.holdSeconds ?? null,
      unlockState: 'idle',
      error: null,
      theme: this.#deps.theme(),
    };
  }

  #identity(data: ShieldWindowData): string {
    return data.kind === 'lock' ? `lock:${data.window.id}` : `budget:${data.budget.id}:${data.budget.localDate}`;
  }

  #show(data: ShieldWindowData): void {
    const current = this.#shown;
    const visible = typeof this.#deps.shield.isVisible === 'function' ? this.#deps.shield.isVisible() : true;
    if (current && visible && this.#identity(current) === this.#identity(data)) {
      this.#shown = data;
      this.#deps.shield.focus?.();
      return;
    }
    this.#shown = data;
    this.#deps.shield.show(data);
  }

  hide(): void {
    this.#shown = null;
    this.#deps.shield.hide();
  }

  async showBlocked(bundleId: string, appName: string): Promise<void> {
    const store = this.#deps.store;
    const now = this.#now();
    const state = await loadBlockingState(store, now);
    this.#lastState = state;
    const system = desktopSystem(this.#deps.platform);
    const window = system ? findWindowForApp(state.activeWindows, bundleId, system) : null;
    if (window) {
      const data = this.#lockData(window, appName, this.#cachedIcon(bundleId));
      this.#show(data);
      if (data.appIcon === null) void this.#updateShieldIcon(bundleId, data);
      return;
    }
    if ((await getToolkitSettings(store)).extensions.attentionBudget) {
      const snapshot = await this.#deps.budget.snapshot(toDateKey(now));
      const status = budgetLimitForApp(snapshot.statuses, bundleId);
      if (status) {
        const data = this.#budgetData(status, snapshot.dateKey, appName, this.#cachedIcon(bundleId));
        this.#show(data);
        if (data.appIcon === null) void this.#updateShieldIcon(bundleId, data);
        return;
      }
    }
    if (this.#shown) this.hide();
  }

  async showBudgetReached(status: BudgetLimitStatus, appName: string | null): Promise<void> {
    const store = this.#deps.store;
    const now = this.#now();
    const state = await loadBlockingState(store, now);
    this.#lastState = state;
    const dateKey = toDateKey(now);
    const appItem = status.limit.items.find((item) => item.kind === 'desktop_app');
    const name = appName ?? (appItem && appItem.kind === 'desktop_app' ? appItem.name : status.title);
    const icon = appItem && appItem.kind === 'desktop_app' ? (appItem.icon ?? (await this.#findAppIcon(appItem.bundleId))) : null;
    this.#show(this.#budgetData(status, dateKey, name, icon));
    await this.refresh();
  }

  async showShieldForActive(): Promise<boolean> {
    const store = this.#deps.store;
    const now = this.#now();
    const state = await loadBlockingState(store, now);
    this.#lastState = state;
    const window = state.activeWindows.find((item) => item.kind !== 'focus') ?? state.activeWindows[0] ?? null;
    if (window) {
      const appName =
        window.kind === 'top-thing'
          ? window.mode === 'block'
            ? ((await this.#findAppName(window.desktopApps[0])) ?? window.presetName)
            : window.presetName
          : window.title;
      this.#show(this.#lockData(window, appName, null));
      return true;
    }
    if ((await getToolkitSettings(store)).extensions.attentionBudget) {
      const snapshot = await this.#deps.budget.snapshot(toDateKey(now));
      const closed = snapshot.closedApps[0];
      if (closed) {
        const status = snapshot.statuses.find((item) => item.limit.id === closed.limitId);
        if (status) {
          this.#show(this.#budgetData(status, snapshot.dateKey, closed.name, closed.icon));
          return true;
        }
      }
    }
    return false;
  }

  async handleShieldCommand(command: ShieldCommand): Promise<void> {
    const shown = this.#shown;
    if (!shown) return;
    if (command.type === 'dismiss') {
      this.hide();
      return;
    }
    if (command.type === 'pauseSession') {
      await this.#deps.pauseFocusSession?.();
      this.hide();
      await this.refresh();
      return;
    }
    try {
      if (shown.kind === 'lock') await this.#handleLockCommand(shown, command);
      else await this.#handleBudgetCommand(shown, command);
    } catch (error) {
      console.error('[blocking] unlock failed', error);
      const next: ShieldWindowData = { ...shown, unlockState: 'offline', error: null };
      this.#shown = next;
      this.#deps.shield.push(next);
    }
  }

  async #handleLockCommand(shown: ShieldLockData, command: ShieldCommand): Promise<void> {
    if (shown.window.kind === 'focus') return;
    const store = this.#deps.store;
    const now = this.#now();
    const nowMs = now.getTime();
    if (command.type === 'unlockTimed') {
      const untilMs = Math.min(shown.window.endMs ?? Number.POSITIVE_INFINITY, nowMs + TIMED_UNLOCK_MS);
      const until = Number.isFinite(untilMs) ? new Date(untilMs).toISOString() : null;
      await addBlockingUnlock(store, { windowId: shown.window.id, kind: 'timed', until }, now);
      this.#deps.onStoreChanged?.(['blockingUnlocks']);
      this.hide();
      await this.refresh();
      return;
    }
    if (command.type === 'unlock') {
      const reason = normalizeUnlockReason(command.reason);
      if (reason.length === 0) return;
      const until = shown.window.endMs !== null ? new Date(shown.window.endMs).toISOString() : null;
      await addBlockingUnlock(store, { windowId: shown.window.id, kind: 'reason', until, reason }, now);
      this.#deps.onStoreChanged?.(['blockingUnlocks']);
      await this.#saveUnlockReason(reason, `Unlocked ${shown.window.title}`, now);
      this.hide();
      await this.refresh();
      return;
    }
    if (command.type === 'unlockLocal') {
      const timed = command.timed === true;
      const untilMs = timed
        ? Math.min(shown.window.endMs ?? Number.POSITIVE_INFINITY, nowMs + TIMED_UNLOCK_MS)
        : shown.window.endMs;
      const until = untilMs === null || !Number.isFinite(untilMs) ? null : new Date(untilMs).toISOString();
      await addBlockingUnlock(store, { windowId: shown.window.id, kind: 'local', until, reason: null }, now);
      this.#deps.onStoreChanged?.(['blockingUnlocks']);
      this.hide();
      await this.refresh();
    }
  }

  async #handleBudgetCommand(shown: ShieldBudgetData, command: ShieldCommand): Promise<void> {
    const now = this.#now();
    if (command.type === 'extendBudget') {
      await this.#deps.budget.extend(shown.budget.id, shown.budget.localDate);
      this.hide();
      await this.refresh();
      return;
    }
    if (command.type === 'unlockBudgetToday') {
      const reason = normalizeUnlockReason(command.reason);
      if (reason.length === 0) return;
      await this.#deps.budget.unlockToday(shown.budget.id, shown.budget.localDate, reason, now);
      await this.#saveUnlockReason(reason, `Unlocked ${shown.appName}`, now);
      this.hide();
      await this.refresh();
      return;
    }
    if (command.type === 'unlockLocal') {
      await this.#deps.budget.unlockToday(shown.budget.id, shown.budget.localDate, null, now);
      this.hide();
      await this.refresh();
    }
  }

  async #saveUnlockReason(reason: string, title: string, now: Date): Promise<void> {
    try {
      const entry = createJournalEntry({
        body: reason,
        date: toDateKey(now),
        kind: 'unlockReason',
        title,
        now,
      });
      await this.#deps.store.journalEntries.save(entry);
      this.#deps.onStoreChanged?.(['journalEntries']);
    } catch (error) {
      console.error('[blocking] failed to save unlock reason', error);
    }
  }

  async #findAppName(bundleId: string | undefined): Promise<string | null> {
    if (!bundleId) return null;
    const key = bundleId.toLowerCase();
    const installed = await this.listInstalledApps();
    return installed.find((app) => app.bundleId.toLowerCase() === key)?.name ?? null;
  }

  #cachedIcon(bundleId: string): string | null {
    return this.#iconCache.get(bundleId.toLowerCase()) ?? null;
  }

  async #findAppIcon(bundleId: string): Promise<string | null> {
    const key = bundleId.toLowerCase();
    if (this.#iconCache.has(key)) return this.#iconCache.get(key) ?? null;
    const installed = await this.listInstalledApps();
    const match = installed.find((app) => app.bundleId.toLowerCase() === key);
    const icon = match?.icon ?? null;
    this.#iconCache.set(key, icon);
    return icon;
  }

  async #updateShieldIcon(bundleId: string, data: ShieldLockData | ShieldBudgetData): Promise<void> {
    const icon = await this.#findAppIcon(bundleId);
    if (!icon) return;
    const shown = this.#shown;
    if (!shown || shown.kind !== data.kind || this.#identity(shown) !== this.#identity(data)) return;
    const next: ShieldWindowData = { ...shown, appIcon: icon };
    this.#shown = next;
    this.#deps.shield.push(next);
  }

  async listInstalledApps(): Promise<InstalledAppInfo[]> {
    if (this.#installedApps) return this.#installedApps;
    const apps = await this.#deps.helper.runJson<InstalledAppInfo[]>(['installed-apps'], 30_000);
    if (Array.isArray(apps)) {
      this.#installedApps = apps.filter(
        (app) => app && typeof app.bundleId === 'string' && typeof app.name === 'string',
      );
      return this.#installedApps;
    }
    return [];
  }

  async listRunningApps(): Promise<RunningAppInfo[]> {
    const apps = await this.#deps.helper.runJson<RunningAppInfo[]>(['list-apps']);
    if (!Array.isArray(apps)) return [];
    return apps.filter((app) => app && typeof app.bundleId === 'string' && typeof app.name === 'string');
  }

  getStatus(): BlockingStatusInfo {
    return {
      platform: this.#deps.platform,
      helperAvailable: this.#deps.helper.available(),
      helperPath: this.#deps.helper.path(),
      enforcing: this.#shieldHelper !== null && !this.#shieldHelper.stopped,
      activeWindowCount: this.#lastState?.activeWindows.length ?? 0,
    };
  }
}
