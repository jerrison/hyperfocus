import {
  accrueBudgetUsage,
  budgetClosedApps,
  budgetHeadsUpCandidates,
  budgetStatusForDay,
  extendBudgetLimit,
  forceUnlockBudgetToday,
  getAttentionBudgetDay,
  getAttentionBudgetSettings,
  getToolkitSettings,
  saveAttentionBudgetDay,
  toDateKey,
  unlockBudgetLimitToday,
  type AttentionBudgetDay,
  type AttentionBudgetLimitId,
  type BudgetHeadsUpCandidate,
  type BudgetLimitStatus,
  type ClosedBudgetApp,
  type CollectionName,
  type DateKey,
  type LocalStore,
} from '@superfocus/core';

export const BUDGET_TRACK_INTERVAL_MS = 10_000;
export const BUDGET_MAX_ACCRUAL_GAP_MS = 60_000;
export const BUDGET_IDLE_SECONDS = 300;

export interface BudgetTrackerDeps {
  store: LocalStore;
  now?: () => number;
  idleSeconds?: () => number;
  onStoreChanged?: (collections: CollectionName[]) => void;
  onHeadsUp?: (candidate: BudgetHeadsUpCandidate) => void;
  onReached?: (status: BudgetLimitStatus, appName: string | null) => void;
  tickMs?: number;
  idleThresholdSeconds?: number;
  maxAccrualGapMs?: number;
}

export interface BudgetSnapshot {
  dateKey: DateKey;
  day: AttentionBudgetDay;
  statuses: BudgetLimitStatus[];
  closedApps: ClosedBudgetApp[];
}

function limitHasApp(status: BudgetLimitStatus, bundleId: string): boolean {
  const id = bundleId.toLowerCase();
  return status.limit.items.some((item) => item.kind === 'desktop_app' && item.bundleId.toLowerCase() === id);
}

export class BudgetTracker {
  readonly #deps: BudgetTrackerDeps;
  #front: string | null = null;
  #trackedLimitIds: AttentionBudgetLimitId[] = [];
  #lastTickAt: number | null = null;
  #locked = false;
  #suspended = false;
  #timer: ReturnType<typeof setInterval> | null = null;
  #tickQueued = false;
  #chain: Promise<unknown> = Promise.resolve();

  constructor(deps: BudgetTrackerDeps) {
    this.#deps = deps;
  }

  get front(): string | null {
    return this.#front;
  }

  get tracking(): boolean {
    return this.#trackedLimitIds.length > 0;
  }

  #now(): number {
    return this.#deps.now?.() ?? Date.now();
  }

  #tickMs(): number {
    return this.#deps.tickMs ?? BUDGET_TRACK_INTERVAL_MS;
  }

  #idleThreshold(): number {
    return this.#deps.idleThresholdSeconds ?? BUDGET_IDLE_SECONDS;
  }

  #maxGap(): number {
    return this.#deps.maxAccrualGapMs ?? BUDGET_MAX_ACCRUAL_GAP_MS;
  }

  start(): void {
    if (this.#timer) return;
    this.#timer = setInterval(() => void this.tick(), this.#tickMs());
  }

  stop(): void {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
    this.#trackedLimitIds = [];
    this.#lastTickAt = null;
  }

  setFront(bundleId: string | null): void {
    const next = bundleId ? bundleId.toLowerCase() : null;
    if (next === this.#front) return;
    this.#front = next;
    void this.tick();
  }

  setLocked(locked: boolean): void {
    if (locked === this.#locked) return;
    this.#locked = locked;
    void this.tick();
  }

  setSuspended(suspended: boolean): void {
    if (suspended === this.#suspended) return;
    this.#suspended = suspended;
    void this.tick();
  }

  #run<T>(task: () => Promise<T>): Promise<T> {
    const next = this.#chain.then(task, task);
    this.#chain = next.catch(() => undefined);
    return next;
  }

  tick(): Promise<void> {
    if (this.#tickQueued) return this.#chain.then(() => undefined);
    this.#tickQueued = true;
    return this.#run(async () => {
      this.#tickQueued = false;
      try {
        await this.#tickOnce();
      } catch (error) {
        console.error('[budget] tick failed', error);
      }
    });
  }

  async #tickOnce(): Promise<void> {
    const store = this.#deps.store;
    const nowMs = this.#now();
    const dateKey = toDateKey(new Date(nowMs));
    const [settings, toolkit, storedDay] = await Promise.all([
      getAttentionBudgetSettings(store),
      getToolkitSettings(store),
      getAttentionBudgetDay(store, dateKey),
    ]);
    const enabled = toolkit.extensions.attentionBudget;
    let day = storedDay;
    const idle = this.#deps.idleSeconds?.() ?? 0;
    const counting = enabled && !this.#locked && !this.#suspended && idle < this.#idleThreshold();
    if (counting && this.#trackedLimitIds.length > 0 && this.#lastTickAt !== null) {
      const idleMs = Math.max(idle - this.#idleThreshold(), 0) * 1000;
      const elapsed = Math.min(Math.max(nowMs - idleMs - this.#lastTickAt, 0), this.#maxGap());
      day = accrueBudgetUsage(day, this.#trackedLimitIds, elapsed);
    }
    this.#lastTickAt = nowMs;
    const statuses = budgetStatusForDay(settings, day, dateKey);
    const open = statuses.filter((status) => status.state === 'open' && status.activeToday);
    const front = this.#front;
    this.#trackedLimitIds =
      counting && front ? open.filter((status) => limitHasApp(status, front)).map((status) => status.limit.id) : [];

    const headsUp = enabled ? budgetHeadsUpCandidates(statuses, day) : [];
    if (headsUp.length > 0) {
      day = { ...day, warned: [...day.warned, ...headsUp.map((candidate) => candidate.limitId)] };
    }
    const reachedNow = enabled
      ? statuses.filter((status) => status.state === 'reached' && !day.reached.includes(status.limit.id))
      : [];
    if (reachedNow.length > 0) {
      day = { ...day, reached: [...day.reached, ...reachedNow.map((status) => status.limit.id)] };
    }
    if (day !== storedDay) {
      await saveAttentionBudgetDay(store, day);
      this.#deps.onStoreChanged?.(['attentionBudgetDays']);
    }
    for (const candidate of headsUp) this.#deps.onHeadsUp?.(candidate);
    for (const status of reachedNow) {
      const app = front
        ? status.limit.items.find((item) => item.kind === 'desktop_app' && item.bundleId.toLowerCase() === front)
        : undefined;
      if (app && app.kind === 'desktop_app') this.#deps.onReached?.(status, app.name);
    }
  }

  async snapshot(dateKey: DateKey = toDateKey(new Date(this.#now()))): Promise<BudgetSnapshot> {
    await this.#chain;
    const store = this.#deps.store;
    const [settings, day, toolkit] = await Promise.all([
      getAttentionBudgetSettings(store),
      getAttentionBudgetDay(store, dateKey),
      getToolkitSettings(store),
    ]);
    const statuses = budgetStatusForDay(settings, day, dateKey);
    const closedApps = toolkit.extensions.attentionBudget ? budgetClosedApps(statuses) : [];
    return { dateKey, day, statuses, closedApps };
  }

  extend(limitId: AttentionBudgetLimitId, dateKey: DateKey): Promise<AttentionBudgetDay> {
    return this.#run(async () => {
      const store = this.#deps.store;
      const day = await getAttentionBudgetDay(store, dateKey);
      const next = extendBudgetLimit(day, limitId);
      await saveAttentionBudgetDay(store, next);
      this.#deps.onStoreChanged?.(['attentionBudgetDays']);
      return next;
    });
  }

  unlockToday(
    limitId: AttentionBudgetLimitId,
    dateKey: DateKey,
    reason: string | null,
    now: Date = new Date(),
  ): Promise<AttentionBudgetDay> {
    return this.#run(async () => {
      const store = this.#deps.store;
      const day = await getAttentionBudgetDay(store, dateKey);
      const next = unlockBudgetLimitToday(day, limitId, reason, now);
      await saveAttentionBudgetDay(store, next);
      this.#deps.onStoreChanged?.(['attentionBudgetDays']);
      return next;
    });
  }

  forceUnlock(dateKey: DateKey, now: Date = new Date()): Promise<AttentionBudgetDay> {
    return this.#run(async () => {
      const store = this.#deps.store;
      const [settings, day] = await Promise.all([
        getAttentionBudgetSettings(store),
        getAttentionBudgetDay(store, dateKey),
      ]);
      const next = forceUnlockBudgetToday(settings, day, dateKey, now);
      await saveAttentionBudgetDay(store, next);
      this.#deps.onStoreChanged?.(['attentionBudgetDays']);
      return next;
    });
  }
}
