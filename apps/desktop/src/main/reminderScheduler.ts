import {
  budgetHeadsUp,
  desktopNoticeCtaLabel,
  getDesktopSettings,
  getReminderSettings,
  newNoticeId,
  pickReminderCandidate,
  reminderDismissKey,
  rolloverDismissed,
  saveDesktopSettings,
  saveReminderSettings,
  toDateKey,
  type BlockId,
  type BlockReminderData,
  type CollectionName,
  type DesktopCommand,
  type DesktopSnapshot,
  type LocalStore,
  type NavigatePayload,
  type Notice,
  type NoticeReminderData,
  type ReminderSettings,
  type ReminderWindowData,
} from '@superfocus/core';
import type { ReminderCommand } from '../shared/bridge';

export interface ReminderSchedulerDeps {
  store: LocalStore;
  getSnapshot: () => DesktopSnapshot;
  showReminder: (data: ReminderWindowData) => void;
  pushReminderData: (data: ReminderWindowData) => void;
  hideReminder: () => void;
  onCommand: (command: DesktopCommand) => void | Promise<void>;
  onNavigate: (payload: NavigatePayload) => void;
  onStoreChanged?: (collections: CollectionName[]) => void;
  now?: () => number;
}

const NOTICE_LINGER_MS = 10 * 60_000;

export class ReminderScheduler {
  readonly #deps: ReminderSchedulerDeps;
  #settings: ReminderSettings | null = null;
  #dismissed = new Set<string>();
  #dismissedDay = '';
  #shown: { blockId: string; startMs: number } | null = null;
  #lastPushKey = '';
  #blockReminderShowing = false;
  #queue: Notice[] = [];
  #active: { notice: Notice; timer: ReturnType<typeof setTimeout> } | null = null;
  #seenNoticeIds = new Set<string>();
  #timer: ReturnType<typeof setInterval> | null = null;
  #evaluating = false;

  constructor(deps: ReminderSchedulerDeps) {
    this.#deps = deps;
  }

  #now(): number {
    return this.#deps.now?.() ?? Date.now();
  }

  async start(): Promise<void> {
    await this.refreshSettings();
    const notices = await this.#deps.store.notices.list();
    for (const notice of notices) {
      if (notice.readAt !== null) this.#seenNoticeIds.add(notice.id);
    }
    if (!this.#timer) {
      this.#timer = setInterval(() => void this.evaluate(), 1000);
    }
    await this.evaluate();
  }

  dispose(): void {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
    this.#clearActive();
    this.#deps.hideReminder();
  }

  async refreshSettings(): Promise<void> {
    const settings = await getReminderSettings(this.#deps.store);
    this.#settings = settings;
    const today = toDateKey(new Date(this.#now()));
    if (settings.dismissed.day === today) {
      this.#dismissedDay = settings.dismissed.day;
      this.#dismissed = new Set(settings.dismissed.keys);
    } else {
      this.#dismissedDay = today;
      this.#dismissed = new Set();
      await saveReminderSettings(this.#deps.store, { dismissed: { day: today, keys: [] } });
    }
  }

  onPrefsChanged(): void {
    void this.refreshSettings().then(() => this.evaluate());
  }

  onSnapshot(snapshot: DesktopSnapshot): void {
    const currentTask = snapshot.currentTask;
    if (currentTask?.blockId) {
      void this.#dismiss(currentTask.blockId);
    }
    if (currentTask && this.#shown && this.#shown.blockId === currentTask.blockId) {
      this.#shown = null;
      this.#lastPushKey = '';
      this.#deps.hideReminder();
      this.#setBlockReminderShowing(false);
    }
    void this.evaluate();
  }

  async handleCommand(command: ReminderCommand): Promise<void> {
    if ('noticeId' in command) {
      const active = this.#active;
      if (!active || active.notice.id !== command.noticeId) return;
      const notice = active.notice;
      this.#clearActive();
      this.#deps.hideReminder();
      if (command.type === 'openNotice' && notice.route) {
        this.#deps.onNavigate({ route: notice.route, type: notice.type });
      }
      await this.#deps.onCommand({ type: 'markNoticeRead', noticeId: notice.id });
      this.showNext();
      return;
    }
    const shown = this.#shown;
    if (!shown || shown.blockId !== command.blockId) return;
    await this.#dismiss(reminderDismissKey(shown.blockId, shown.startMs));
    if (command.type === 'start') {
      await this.#deps.onCommand({
        type: 'startBlock',
        blockId: shown.blockId as BlockId,
        occurrenceDate: toDateKey(new Date(shown.startMs)),
      });
    } else if (command.type === 'openSync') {
      this.#deps.onNavigate({
        route: `/?sync=${encodeURIComponent(shown.blockId)}`,
        type: 'block_reminder',
      });
    }
    await this.evaluate();
  }

  async evaluate(): Promise<void> {
    if (this.#evaluating) return;
    this.#evaluating = true;
    try {
      const nowMs = this.#now();
      const today = toDateKey(new Date(nowMs));
      if (today !== this.#dismissedDay) {
        this.#dismissedDay = today;
        this.#dismissed = new Set();
        await saveReminderSettings(this.#deps.store, { dismissed: { day: today, keys: [] } });
      }
      if (!this.#settings) await this.refreshSettings();
      const settings = this.#settings;
      const snapshot = this.#deps.getSnapshot();
      const currentTask = snapshot.currentTask;
      const eligibleBlocks = currentTask
        ? snapshot.remainingBlocks.filter((block) => block.blockId !== currentTask.blockId)
        : snapshot.remainingBlocks;
      const candidate =
        settings && settings.enabled
          ? pickReminderCandidate(eligibleBlocks, {
              leadSeconds: settings.leadSeconds,
              nowMs,
              dismissed: this.#dismissed,
            })
          : null;

      if (!candidate) {
        if (this.#shown) {
          this.#shown = null;
          this.#lastPushKey = '';
          this.#deps.hideReminder();
          this.#setBlockReminderShowing(false);
        }
      } else {
        const data: BlockReminderData = {
          kind: 'block',
          blockId: candidate.blockId,
          title: candidate.taskTitle,
          color: candidate.goalColor,
          goalName: null,
          goalIcon: null,
          blockKind: candidate.kind,
          startMs: candidate.startMs,
          leadSeconds: settings?.leadSeconds ?? 120,
          theme: snapshot.theme,
          sessionRunning: snapshot.status !== 'idle',
        };
        const key = JSON.stringify(data);
        if (!this.#shown || this.#shown.blockId !== candidate.blockId) {
          this.#shown = { blockId: candidate.blockId, startMs: candidate.startMs };
          this.#lastPushKey = key;
          this.#setBlockReminderShowing(true);
          this.#deps.showReminder(data);
        } else if (key !== this.#lastPushKey) {
          this.#lastPushKey = key;
          this.#shown = { blockId: candidate.blockId, startMs: candidate.startMs };
          this.#deps.pushReminderData(data);
        }
      }

      await this.#pollNotices();
    } finally {
      this.#evaluating = false;
    }
  }

  async notifyBudgetUsage(input: {
    title: string;
    limitMinutes: number;
    usedMinutes: number;
  }): Promise<{ sent: boolean; message: string | null }> {
    if (
      typeof input?.title !== 'string' ||
      input.title.trim().length === 0 ||
      !Number.isFinite(input.limitMinutes) ||
      !Number.isFinite(input.usedMinutes)
    ) {
      return { sent: false, message: null };
    }
    const nowMs = this.#now();
    const today = toDateKey(new Date(nowMs));
    const desktopSettings = await getDesktopSettings(this.#deps.store);
    const current = rolloverDismissed(desktopSettings.budgetHeadsUp, today);
    const result = budgetHeadsUp({
      title: input.title,
      limitMinutes: input.limitMinutes,
      usedMinutes: input.usedMinutes,
      warned: new Set(current.keys),
    });
    if (!result) return { sent: false, message: null };
    await saveDesktopSettings(this.#deps.store, {
      budgetHeadsUp: { day: today, keys: [...current.keys, result.key] },
    });
    const notice: Notice = {
      id: newNoticeId(),
      type: 'budget',
      title: 'Heads up',
      body: result.message,
      route: '/focus',
      createdAt: new Date(nowMs).toISOString(),
      readAt: null,
    };
    await this.#deps.store.notices.save(notice);
    this.#deps.onStoreChanged?.(['notices', 'desktopSettings']);
    this.#seenNoticeIds.add(notice.id);
    this.enqueueNotice(notice);
    return { sent: true, message: result.message };
  }

  enqueueNotice(notice: Notice): void {
    if (this.#queue.some((queued) => queued.id === notice.id) || this.#active?.notice.id === notice.id) return;
    this.#queue.push(notice);
    this.showNext();
  }

  showNext(): void {
    if (this.#active || this.#blockReminderShowing) return;
    const notice = this.#queue.shift();
    if (!notice) return;
    const snapshot = this.#deps.getSnapshot();
    const data: NoticeReminderData = {
      kind: 'notice',
      id: notice.id,
      type: notice.type,
      title: notice.title,
      body: notice.body,
      ctaLabel: desktopNoticeCtaLabel(notice.type, notice.route),
      route: notice.route,
      theme: snapshot.theme,
    };
    this.#active = {
      notice,
      timer: setTimeout(() => {
        this.#clearActive();
        this.#deps.hideReminder();
        this.showNext();
      }, NOTICE_LINGER_MS),
    };
    this.#deps.showReminder(data);
  }

  async #pollNotices(): Promise<void> {
    const notices = await this.#deps.store.notices.list();
    if (this.#active) {
      const current = notices.find((notice) => notice.id === this.#active?.notice.id);
      if (current && current.readAt !== null) {
        this.#clearActive();
        this.#deps.hideReminder();
        this.showNext();
      }
    }
    const fresh = notices
      .filter((notice) => notice.readAt === null && !this.#seenNoticeIds.has(notice.id))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
    for (const notice of fresh) {
      this.#seenNoticeIds.add(notice.id);
      this.enqueueNotice(notice);
    }
  }

  async #dismiss(key: string): Promise<void> {
    const today = toDateKey(new Date(this.#now()));
    if (today !== this.#dismissedDay) {
      this.#dismissedDay = today;
      this.#dismissed = new Set();
    }
    if (this.#dismissed.has(key)) return;
    this.#dismissed.add(key);
    await saveReminderSettings(this.#deps.store, {
      dismissed: { day: this.#dismissedDay, keys: [...this.#dismissed] },
    });
    this.#deps.onStoreChanged?.(['reminderSettings']);
  }

  #setBlockReminderShowing(showing: boolean): void {
    if (this.#blockReminderShowing === showing) return;
    this.#blockReminderShowing = showing;
    if (showing) {
      if (this.#active) {
        this.#queue.unshift(this.#active.notice);
        this.#clearActive();
      }
      return;
    }
    this.showNext();
  }

  #clearActive(): void {
    if (!this.#active) return;
    clearTimeout(this.#active.timer);
    this.#active = null;
  }
}
