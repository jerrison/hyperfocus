import { afterEach, describe, expect, it } from 'vitest';
import {
  MemoryStorageAdapter,
  createLocalStore,
  emptyDesktopSnapshot,
  executeFocusCommand,
  newBlockId,
  newNoticeId,
  newTaskId,
  reminderDismissKey,
  saveReminderSettings,
  type CollectionName,
  type DesktopCommand,
  type DesktopSnapshot,
  type LocalStore,
  type NavigatePayload,
  type ReminderWindowData,
} from '@superfocus/core';
import { ReminderScheduler } from './reminderScheduler';

const NOW = new Date(2026, 11, 26, 10, 0, 0);

function makeSnapshot(overrides: Partial<DesktopSnapshot> = {}): DesktopSnapshot {
  return { ...emptyDesktopSnapshot('light'), ...overrides };
}

interface Harness {
  store: LocalStore;
  scheduler: ReminderScheduler;
  snapshot: DesktopSnapshot;
  shown: ReminderWindowData[];
  pushed: ReminderWindowData[];
  commands: DesktopCommand[];
  navigations: NavigatePayload[];
  changed: CollectionName[][];
  hidden: () => number;
  setNow: (ms: number) => void;
  setSnapshot: (snapshot: DesktopSnapshot) => void;
}

function createHarness(store = createLocalStore(new MemoryStorageAdapter())): Harness {
  let nowMs = NOW.getTime();
  let hiddenCount = 0;
  const harness: Harness = {
    store,
    scheduler: null as unknown as ReminderScheduler,
    snapshot: makeSnapshot(),
    shown: [],
    pushed: [],
    commands: [],
    navigations: [],
    changed: [],
    hidden: () => hiddenCount,
    setNow: (ms) => {
      nowMs = ms;
    },
    setSnapshot: (snapshot) => {
      harness.snapshot = snapshot;
    },
  };
  harness.scheduler = new ReminderScheduler({
    store,
    getSnapshot: () => harness.snapshot,
    showReminder: (data) => harness.shown.push(data),
    pushReminderData: (data) => harness.pushed.push(data),
    hideReminder: () => {
      hiddenCount += 1;
    },
    onCommand: async (command) => {
      harness.commands.push(command);
      await executeFocusCommand(store, command);
    },
    onNavigate: (payload) => harness.navigations.push(payload),
    onStoreChanged: (collections) => harness.changed.push(collections),
    now: () => nowMs,
  });
  return harness;
}

const schedulers: ReminderScheduler[] = [];
afterEach(() => {
  for (const scheduler of schedulers.splice(0)) scheduler.dispose();
});

function blockSnapshot(blockId: string, startMs: number): DesktopSnapshot {
  return makeSnapshot({
    remainingBlocks: [
      {
        blockId: blockId as never,
        taskId: null,
        taskTitle: 'Deep work',
        goalColor: 'blue',
        startMs,
        endMs: startMs + 60 * 60_000,
        kind: 'task',
        occurrenceDate: '2026-12-26',
      },
    ],
  });
}

describe('ReminderScheduler', () => {
  it('shows a block reminder inside the lead window and hides it when the block starts', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    const blockId = newBlockId();
    const harness = createHarness(store);
    schedulers.push(harness.scheduler);
    harness.setSnapshot(blockSnapshot(blockId, NOW.getTime() + 2 * 60_000));

    await harness.scheduler.start();
    expect(harness.shown).toHaveLength(1);
    expect(harness.shown[0]).toMatchObject({
      kind: 'block',
      blockId,
      title: 'Deep work',
      color: 'blue',
      blockKind: 'task',
      leadSeconds: 120,
      sessionRunning: false,
      theme: 'light',
    });

    harness.setSnapshot(blockSnapshot(blockId, NOW.getTime() + 2 * 60_000));
    harness.setSnapshot({ ...harness.snapshot, theme: 'dark' });
    await harness.scheduler.evaluate();
    expect(harness.pushed).toHaveLength(1);
    expect(harness.pushed[0]).toMatchObject({ kind: 'block', theme: 'dark' });

    harness.setNow(NOW.getTime() + 2 * 60_000 + 10 * 60_000);
    await harness.scheduler.evaluate();
    expect(harness.hidden()).toBeGreaterThan(0);
  });

  it('dismisses a block reminder and persists the dismissed key', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    const blockId = newBlockId();
    const startMs = NOW.getTime() + 60_000;
    const harness = createHarness(store);
    schedulers.push(harness.scheduler);
    harness.setSnapshot(blockSnapshot(blockId, startMs));
    await harness.scheduler.start();
    expect(harness.shown).toHaveLength(1);

    await harness.scheduler.handleCommand({ type: 'dismiss', blockId });
    expect(harness.changed.at(-1)).toEqual(['reminderSettings']);
    const settings = await store.reminderSettings.get('reminders');
    expect(settings?.dismissed.keys).toContain(reminderDismissKey(blockId, startMs));

    await harness.scheduler.evaluate();
    expect(harness.shown).toHaveLength(1);
  });

  it('starts focus from a block reminder and navigates for sync blocks', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    const blockId = newBlockId();
    const harness = createHarness(store);
    schedulers.push(harness.scheduler);
    harness.setSnapshot(blockSnapshot(blockId, NOW.getTime() + 60_000));
    await harness.scheduler.start();

    await harness.scheduler.handleCommand({ type: 'start', blockId });
    expect(harness.commands).toContainEqual({ type: 'startBlock', blockId, occurrenceDate: '2026-12-26' });

    const secondId = newBlockId();
    harness.setSnapshot(blockSnapshot(secondId, NOW.getTime() + 60_000));
    await harness.scheduler.evaluate();
    await harness.scheduler.handleCommand({ type: 'openSync', blockId: secondId });
    expect(harness.navigations).toEqual([
      { route: `/?sync=${encodeURIComponent(secondId)}`, type: 'block_reminder' },
    ]);
  });

  it('suppresses the reminder for the block that is currently in focus', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    const blockId = newBlockId();
    const harness = createHarness(store);
    schedulers.push(harness.scheduler);
    harness.setSnapshot(blockSnapshot(blockId, NOW.getTime() + 60_000));
    await harness.scheduler.start();
    expect(harness.shown).toHaveLength(1);

    harness.setSnapshot({
      ...harness.snapshot,
      status: 'active',
      currentTask: {
        id: '',
        blockId,
        title: 'Deep work',
        goalColor: 'blue',
        notes: '',
        subtasks: [],
        hasOtherOpenBlocks: false,
        finishable: false,
      },
    });
    harness.scheduler.onSnapshot(harness.snapshot);
    await harness.scheduler.evaluate();
    expect(harness.hidden()).toBeGreaterThan(0);
  });

  it('queues new notices, opens them in the main window and marks them read', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    const harness = createHarness(store);
    schedulers.push(harness.scheduler);
    await harness.scheduler.start();

    const noticeId = newNoticeId();
    await store.notices.save({
      id: noticeId,
      type: 'meeting_report',
      title: 'Meeting report ready',
      body: 'Your weekly meeting report is ready to review.',
      route: '/focus',
      createdAt: NOW.toISOString(),
      readAt: null,
    });
    await harness.scheduler.evaluate();
    expect(harness.shown).toHaveLength(1);
    expect(harness.shown[0]).toMatchObject({
      kind: 'notice',
      id: noticeId,
      type: 'meeting_report',
      title: 'Meeting report ready',
      ctaLabel: 'View report',
      route: '/focus',
    });

    await harness.scheduler.handleCommand({ type: 'openNotice', noticeId });
    expect(harness.navigations).toEqual([{ route: '/focus', type: 'meeting_report' }]);
    expect(harness.commands).toContainEqual({ type: 'markNoticeRead', noticeId });
    expect((await store.notices.get(noticeId))?.readAt).not.toBeNull();
    expect(harness.hidden()).toBeGreaterThan(0);
  });

  it('lets a block reminder take precedence over a notice and resumes the notice after', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    const harness = createHarness(store);
    schedulers.push(harness.scheduler);
    await harness.scheduler.start();

    const noticeId = newNoticeId();
    await store.notices.save({
      id: noticeId,
      type: 'system',
      title: 'Heads up',
      body: 'Something to know.',
      route: null,
      createdAt: NOW.toISOString(),
      readAt: null,
    });
    await harness.scheduler.evaluate();
    expect(harness.shown.at(-1)).toMatchObject({ kind: 'notice', id: noticeId, ctaLabel: null });

    const blockId = newBlockId();
    harness.setSnapshot(blockSnapshot(blockId, NOW.getTime() + 60_000));
    await harness.scheduler.evaluate();
    expect(harness.shown.at(-1)).toMatchObject({ kind: 'block', blockId });

    await harness.scheduler.handleCommand({ type: 'dismiss', blockId });
    expect(harness.shown.at(-1)).toMatchObject({ kind: 'notice', id: noticeId });
  });

  it('sends a budget heads-up once per day and records a notice', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    const harness = createHarness(store);
    schedulers.push(harness.scheduler);
    await harness.scheduler.start();

    const first = await harness.scheduler.notifyBudgetUsage({
      title: 'Meetings',
      limitMinutes: 60,
      usedMinutes: 56,
    });
    expect(first).toEqual({ sent: true, message: '4 minutes left on Meetings today' });
    expect(harness.shown.at(-1)).toMatchObject({
      kind: 'notice',
      type: 'budget',
      title: 'Heads up',
      body: '4 minutes left on Meetings today',
      ctaLabel: 'Open',
    });
    const notices = await store.notices.list();
    expect(notices).toHaveLength(1);

    const second = await harness.scheduler.notifyBudgetUsage({
      title: 'Meetings',
      limitMinutes: 60,
      usedMinutes: 57,
    });
    expect(second).toEqual({ sent: false, message: null });

    const tooEarly = await harness.scheduler.notifyBudgetUsage({
      title: 'Writing',
      limitMinutes: 60,
      usedMinutes: 40,
    });
    expect(tooEarly).toEqual({ sent: false, message: null });
  });

  it('shows unread notices that were saved before a restart', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    const noticeId = newNoticeId();
    await store.notices.save({
      id: noticeId,
      type: 'budget',
      title: 'Heads up',
      body: '4 minutes left on Meetings today',
      route: '/focus',
      createdAt: NOW.toISOString(),
      readAt: null,
    });
    const harness = createHarness(store);
    schedulers.push(harness.scheduler);
    await harness.scheduler.start();
    expect(harness.shown).toHaveLength(1);
    expect(harness.shown[0]).toMatchObject({ kind: 'notice', id: noticeId, title: 'Heads up' });
  });

  it('keeps reminding about another block of the task in focus', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    const harness = createHarness(store);
    schedulers.push(harness.scheduler);
    const focusedId = newBlockId();
    const otherId = newBlockId();
    const taskId = newTaskId();
    harness.setSnapshot(
      makeSnapshot({
        status: 'active',
        currentTask: {
          id: taskId,
          blockId: focusedId,
          title: 'Deep work',
          goalColor: 'blue',
          notes: '',
          subtasks: [],
          hasOtherOpenBlocks: true,
          finishable: true,
        },
        remainingBlocks: [
          {
            blockId: focusedId,
            taskId,
            taskTitle: 'Deep work',
            goalColor: 'blue',
            startMs: NOW.getTime() + 60_000,
            endMs: NOW.getTime() + 3_600_000,
            kind: 'task',
            occurrenceDate: '2026-12-26',
          },
          {
            blockId: otherId,
            taskId,
            taskTitle: 'Deep work follow-up',
            goalColor: 'blue',
            startMs: NOW.getTime() + 60_000,
            endMs: NOW.getTime() + 3_600_000,
            kind: 'task',
            occurrenceDate: '2026-12-26',
          },
        ],
      }),
    );
    await harness.scheduler.start();
    expect(harness.shown).toHaveLength(1);
    expect(harness.shown[0]).toMatchObject({ kind: 'block', blockId: otherId });
  });

  it('rolls over dismissed keys on a new day', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    await saveReminderSettings(store, { dismissed: { day: '2026-12-25', keys: ['old'] } });
    const blockId = newBlockId();
    const harness = createHarness(store);
    schedulers.push(harness.scheduler);
    harness.setSnapshot(blockSnapshot(blockId, NOW.getTime() + 60_000));
    await harness.scheduler.start();
    expect(harness.shown).toHaveLength(1);
    const settings = await store.reminderSettings.get('reminders');
    expect(settings?.dismissed.day).toBe('2026-12-26');
    expect(settings?.dismissed.keys).toEqual([]);
  });
});
