import { describe, expect, it } from 'vitest';
import {
  blockSchema,
  focusSessionSchema,
  goalSchema,
  taskSchema,
  type Block,
  type FocusSession,
  type Goal,
  type Task,
} from './domain';
import { timestampFor } from './date';
import { newBlockId, newFocusSessionId, newGoalId, newTaskId } from './ids';
import {
  buildReminderSchedule,
  buildWidgetSnapshot,
  getMobileSettings,
  isAppBlockedByMobileSettings,
  isExemptMobilePackage,
  isInQuietHours,
  mobileBlockUrl,
  mobileShareUrl,
  resolveMobileIntent,
  saveMobileSettings,
} from './mobile';
import { MemoryStorageAdapter } from './storage';
import { createLocalStore } from './store';

const NOW = new Date('2026-12-27T10:00:00.000Z');

function goal(overrides: Partial<Goal> = {}): Goal {
  return goalSchema.parse({
    id: newGoalId(),
    name: 'Studio',
    kind: 'season',
    color: 'blue',
    icon: 'target',
    archived: false,
    completedAt: null,
    order: 0,
    createdAt: NOW.toISOString(),
    ...overrides,
  });
}

function task(overrides: Partial<Task> = {}): Task {
  return taskSchema.parse({
    id: newTaskId(),
    title: 'Task',
    notes: '',
    goalId: null,
    milestoneId: null,
    estimatedMinutes: null,
    deadline: null,
    plannedFor: null,
    plannedOrder: null,
    isHabit: false,
    recurrence: null,
    completedAt: null,
    order: 0,
    createdAt: NOW.toISOString(),
    ...overrides,
  });
}

function block(overrides: Partial<Block> = {}): Block {
  return blockSchema.parse({
    id: newBlockId(),
    title: 'Deep work',
    notes: '',
    type: 'task',
    startTime: '2026-12-27T11:00:00.000Z',
    endTime: '2026-12-27T12:00:00.000Z',
    goalId: null,
    taskId: null,
    isCompleted: false,
    isAllDay: false,
    ritual: null,
    recurrence: null,
    ...overrides,
  });
}

function session(overrides: Partial<FocusSession> = {}): FocusSession {
  return focusSessionSchema.parse({
    id: newFocusSessionId(),
    blockId: null,
    taskId: null,
    status: 'ended',
    startedAt: '2026-12-27T08:00:00.000Z',
    plannedDurationMs: 3_600_000,
    pauses: [],
    endedAt: '2026-12-27T09:00:00.000Z',
    actualFocusDurationMs: 3_000_000,
    focusQuality: 80,
    ...overrides,
  });
}

describe('mobile settings', () => {
  it('defaults to blocking off, notifications on with a 2 minute lead', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    const settings = await getMobileSettings(store);
    expect(settings.blocking.enabled).toBe(false);
    expect(settings.blocking.mode).toBe('block');
    expect(settings.blocking.apps).toEqual([]);
    expect(settings.blocking.selection).toEqual({ apps: 0, categories: 0, webDomains: 0 });
    expect(settings.notifications).toEqual({
      enabled: true,
      leadSeconds: 120,
      quietHours: { enabled: false, startMinutes: 1320, endMinutes: 420 },
      hideDetails: true,
      reportNotifications: false,
    });
    expect(settings.widgets.enabled).toBe(true);
  });

  it('saves nested patches and keeps the other sections', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    await saveMobileSettings(store, {
      blocking: { enabled: true, apps: [{ packageName: 'com.instagram.android', label: 'Instagram' }] },
    });
    const next = await saveMobileSettings(store, { notifications: { leadSeconds: 300 } });
    expect(next.blocking.enabled).toBe(true);
    expect(next.blocking.apps).toEqual([{ packageName: 'com.instagram.android', label: 'Instagram' }]);
    expect(next.notifications).toEqual({
      enabled: true,
      leadSeconds: 300,
      quietHours: { enabled: false, startMinutes: 1320, endMinutes: 420 },
      hideDetails: true,
      reportNotifications: false,
    });
    expect(await getMobileSettings(store)).toEqual(next);
  });

  it('saves quiet hours, lock-screen privacy and the iOS Screen Time selection counts', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    const next = await saveMobileSettings(store, {
      notifications: { quietHours: { enabled: true, startMinutes: 1380, endMinutes: 390 }, hideDetails: true },
      blocking: { selection: { apps: 3, categories: 1, webDomains: 0 } },
    });
    expect(next.notifications.quietHours).toEqual({ enabled: true, startMinutes: 1380, endMinutes: 390 });
    expect(next.notifications.hideDetails).toBe(true);
    expect(next.blocking.selection).toEqual({ apps: 3, categories: 1, webDomains: 0 });
  });
});

describe('mobile app blocking rules', () => {
  const settings = {
    blocking: {
      enabled: true,
      mode: 'block' as const,
      apps: [
        { packageName: 'com.instagram.android', label: 'Instagram' },
        { packageName: 'com.twitter.android', label: 'X' },
      ],
      selection: { apps: 0, categories: 0, webDomains: 0 },
      lockDuringFocus: true,
    },
  };

  it('blocks listed apps in block mode and ignores unlisted ones', () => {
    expect(isAppBlockedByMobileSettings(settings, 'com.instagram.android')).toBe(true);
    expect(isAppBlockedByMobileSettings(settings, 'com.spotify.music')).toBe(false);
  });

  it('blocks everything not listed in allow mode, but nothing when the allow list is empty', () => {
    const allow = { blocking: { ...settings.blocking, mode: 'allow' as const } };
    expect(isAppBlockedByMobileSettings(allow, 'com.instagram.android')).toBe(false);
    expect(isAppBlockedByMobileSettings(allow, 'com.spotify.music')).toBe(true);
    const empty = { blocking: { ...allow.blocking, apps: [] } };
    expect(isAppBlockedByMobileSettings(empty, 'com.spotify.music')).toBe(false);
  });

  it('never blocks itself or system packages', () => {
    expect(isAppBlockedByMobileSettings(settings, 'me.superfocus.clone')).toBe(false);
    expect(isAppBlockedByMobileSettings(settings, 'com.android.systemui')).toBe(false);
    expect(isAppBlockedByMobileSettings(settings, 'com.android.settings')).toBe(false);
    expect(isExemptMobilePackage('com.android.launcher3')).toBe(true);
    expect(isExemptMobilePackage('com.android.permissioncontroller')).toBe(true);
    expect(isExemptMobilePackage('com.android.intentresolver')).toBe(true);
    expect(isExemptMobilePackage('com.spotify.music')).toBe(false);
  });

  it('does nothing when blocking is off', () => {
    const off = { blocking: { ...settings.blocking, enabled: false } };
    expect(isAppBlockedByMobileSettings(off, 'com.instagram.android')).toBe(false);
  });
});

describe('mobile reminder schedule', () => {
  it('returns nothing when disabled', () => {
    const reminders = buildReminderSchedule({
      blocks: [block()],
      from: new Date('2026-12-27T10:00:00.000Z'),
      leadSeconds: 120,
      enabled: false,
    });
    expect(reminders).toEqual([]);
  });

  it('schedules upcoming blocks with the lead time and skips past, all-day, protected and completed blocks', () => {
    const from = new Date(timestampFor('2026-12-27', 10 * 60));
    const blocks = [
      block({ title: 'Upcoming', startTime: timestampFor('2026-12-27', 11 * 60), endTime: timestampFor('2026-12-27', 12 * 60) }),
      block({ title: 'Too soon', startTime: timestampFor('2026-12-27', 10 * 60 + 1), endTime: timestampFor('2026-12-27', 10 * 60 + 30) }),
      block({ title: 'All day', isAllDay: true, startTime: timestampFor('2026-12-27', 0), endTime: timestampFor('2026-12-28', 0) }),
      block({ title: 'Protected', type: 'protected', startTime: timestampFor('2026-12-27', 13 * 60), endTime: timestampFor('2026-12-27', 14 * 60) }),
      block({ title: 'Done', isCompleted: true, startTime: timestampFor('2026-12-27', 15 * 60), endTime: timestampFor('2026-12-27', 16 * 60) }),
      block({ title: 'Tomorrow', startTime: timestampFor('2026-12-28', 9 * 60), endTime: timestampFor('2026-12-28', 10 * 60) }),
    ];
    const reminders = buildReminderSchedule({ blocks, from, leadSeconds: 120, enabled: true });
    expect(reminders.map((reminder) => reminder.title)).toEqual(['Upcoming', 'Tomorrow']);
    expect(reminders[0]?.atMs).toBe(Date.parse(timestampFor('2026-12-27', 11 * 60)) - 120_000);
    expect(reminders[0]?.body).toBe('Starts in 2 minutes · 11:00');
    expect(reminders[0]?.occurrenceDate).toBe('2026-12-27');
    expect(reminders[0]?.startMinutes).toBe(11 * 60);
    expect(reminders[0]?.leadSeconds).toBe(120);
    expect(reminders[0]?.recurrence).toBeNull();
    expect(reminders[0]?.seriesStartDate).toBe('2026-12-27');
    expect(reminders[0]?.clock24).toBe(true);
    expect(reminders[1]?.atMs).toBe(Date.parse(timestampFor('2026-12-28', 9 * 60)) - 120_000);
  });

  it('includes non-recurring blocks beyond the recurring horizon', () => {
    const from = new Date(timestampFor('2026-12-27', 10 * 60));
    const far = block({
      title: 'Far future',
      startTime: timestampFor('2027-01-10', 9 * 60),
      endTime: timestampFor('2027-01-10', 10 * 60),
    });
    const reminders = buildReminderSchedule({ blocks: [far], from, leadSeconds: 120, enabled: true });
    expect(reminders.map((reminder) => reminder.title)).toEqual(['Far future']);
    expect(reminders[0]?.occurrenceDate).toBe('2027-01-10');
  });

  it('keeps the next occurrence of a recurring block beyond the horizon', () => {
    const from = new Date(timestampFor('2026-12-29', 10 * 60));
    const weekly = block({
      title: 'Weekly review',
      type: 'event',
      startTime: timestampFor('2026-12-21', 9 * 60),
      endTime: timestampFor('2026-12-21', 10 * 60),
      recurrence: 'FREQ=WEEKLY;BYDAY=MO',
    });
    const reminders = buildReminderSchedule({ blocks: [weekly], from, leadSeconds: 0, enabled: true });
    expect(reminders.map((reminder) => reminder.occurrenceDate)).toEqual(['2027-01-04']);
  });

  it('skips reminders that fall inside quiet hours, including overnight windows', () => {
    const from = new Date(timestampFor('2026-12-27', 20 * 60));
    const blocks = [
      block({ title: 'Late', startTime: timestampFor('2026-12-27', 22 * 60 + 30), endTime: timestampFor('2026-12-27', 23 * 60) }),
      block({ title: 'Early', startTime: timestampFor('2026-12-28', 6 * 60 + 30), endTime: timestampFor('2026-12-28', 7 * 60) }),
      block({ title: 'Morning', startTime: timestampFor('2026-12-28', 9 * 60), endTime: timestampFor('2026-12-28', 10 * 60) }),
      block({ title: 'Evening', startTime: timestampFor('2026-12-28', 21 * 60), endTime: timestampFor('2026-12-28', 22 * 60) }),
    ];
    const quietHours = { enabled: true, startMinutes: 22 * 60, endMinutes: 7 * 60 };
    const reminders = buildReminderSchedule({ blocks, from, leadSeconds: 120, enabled: true, quietHours });
    expect(reminders.map((reminder) => reminder.title)).toEqual(['Morning', 'Evening']);
    expect(isInQuietHours(Date.parse(timestampFor('2026-12-27', 22 * 60)), quietHours)).toBe(true);
    expect(isInQuietHours(Date.parse(timestampFor('2026-12-28', 6 * 60 + 59)), quietHours)).toBe(true);
    expect(isInQuietHours(Date.parse(timestampFor('2026-12-28', 7 * 60)), quietHours)).toBe(false);
    expect(isInQuietHours(Date.parse(timestampFor('2026-12-28', 12 * 60)), { enabled: true, startMinutes: 12 * 60, endMinutes: 14 * 60 })).toBe(true);
    expect(isInQuietHours(Date.parse(timestampFor('2026-12-28', 14 * 60)), { enabled: true, startMinutes: 12 * 60, endMinutes: 14 * 60 })).toBe(false);
    expect(isInQuietHours(Date.parse(timestampFor('2026-12-28', 12 * 60)), { enabled: false, startMinutes: 12 * 60, endMinutes: 14 * 60 })).toBe(false);
    expect(isInQuietHours(Date.parse(timestampFor('2026-12-28', 12 * 60)), { enabled: true, startMinutes: 12 * 60, endMinutes: 12 * 60 })).toBe(false);
  });

  it('expands recurring blocks and respects the horizon', () => {
    const from = new Date(timestampFor('2026-12-27', 10 * 60));
    const daily = block({
      title: 'Lunch',
      type: 'event',
      startTime: timestampFor('2026-12-27', 12 * 60),
      endTime: timestampFor('2026-12-27', 13 * 60),
      recurrence: 'FREQ=DAILY',
    });
    const reminders = buildReminderSchedule({ blocks: [daily], from, leadSeconds: 0, enabled: true, horizonHours: 24 });
    expect(reminders.map((reminder) => reminder.occurrenceDate)).toEqual(['2026-12-27']);
    const twoDays = buildReminderSchedule({ blocks: [daily], from, leadSeconds: 0, enabled: true, horizonHours: 48 });
    expect(twoDays.map((reminder) => reminder.occurrenceDate)).toEqual(['2026-12-27', '2026-12-28']);
    expect(twoDays[0]?.body).toBe('Starts now · 12:00');
    expect(twoDays[0]?.recurrence).toBe('FREQ=DAILY');
    expect(twoDays[0]?.seriesStartDate).toBe('2026-12-27');
  });
});

describe('mobile widget snapshot', () => {
  it('builds schedule, progress, habits and the habit grid from the store data', () => {
    const studio = goal({ name: 'Studio', color: 'blue' });
    const health = goal({ name: 'Health', kind: 'support', color: 'orange' });
    const run = task({
      title: 'Morning run',
      goalId: health.id,
      isHabit: true,
      completionDates: ['2026-12-25', '2026-12-26', '2026-12-27'],
      completedAt: '2026-12-27T07:00:00.000Z',
      order: 0,
    });
    const read = task({ title: 'Read', goalId: health.id, isHabit: true, completionDates: ['2026-12-26'], order: 1 });
    const deepWork = block({
      title: 'Deep work',
      goalId: studio.id,
      startTime: timestampFor('2026-12-27', 11 * 60),
      endTime: timestampFor('2026-12-27', 12 * 60),
    });
    const doneBlock = block({
      title: 'Inbox zero',
      goalId: studio.id,
      startTime: timestampFor('2026-12-27', 8 * 60),
      endTime: timestampFor('2026-12-27', 9 * 60),
      isCompleted: true,
    });
    const snapshot = buildWidgetSnapshot({
      todayKey: '2026-12-27',
      now: new Date(timestampFor('2026-12-27', 10 * 60 + 30)),
      blocks: [deepWork, doneBlock],
      tasks: [run, read],
      goals: [studio, health],
      focusSessions: [
        session({ blockId: deepWork.id, actualFocusDurationMs: 1_800_000, focusQuality: 80 }),
        session({ blockId: doneBlock.id, actualFocusDurationMs: 1_200_000, focusQuality: 60 }),
      ],
    });
    expect(snapshot.enabled).toBe(true);
    expect(snapshot.schedule.items.map((item) => item.title)).toEqual(['Inbox zero', 'Deep work']);
    expect(snapshot.schedule.next?.title).toBe('Deep work');
    expect(snapshot.schedule.next?.timeLabel).toBe('11:00');
    expect(snapshot.schedule.next?.goalColor).toBe('blue');
    expect(snapshot.progress.focusedMinutes).toBe(50);
    expect(snapshot.progress.habitsDone).toBe(1);
    expect(snapshot.progress.habitsTotal).toBe(2);
    const disabled = buildWidgetSnapshot({
      todayKey: '2026-12-27',
      now: new Date(timestampFor('2026-12-27', 10 * 60 + 30)),
      blocks: [deepWork],
      tasks: [run],
      goals: [studio],
      focusSessions: [],
      enabled: false,
    });
    expect(disabled.enabled).toBe(false);
    expect(snapshot.habits[0]?.title).toBe('Morning run');
    expect(snapshot.habits[0]?.completedToday).toBe(true);
    expect(snapshot.habits[0]?.streak).toBe(3);
    expect(snapshot.habits[0]?.last7).toEqual([false, false, false, false, true, true, true]);
    expect(snapshot.habits[1]?.completedToday).toBe(false);
    expect(snapshot.habits[1]?.streak).toBe(1);
    expect(snapshot.habitGrid.days).toEqual([
      '2026-12-21',
      '2026-12-22',
      '2026-12-23',
      '2026-12-24',
      '2026-12-25',
      '2026-12-26',
      '2026-12-27',
    ]);
    expect(snapshot.habitGrid.habits[0]?.cells).toEqual([false, false, false, false, true, true, true]);
  });

  it('keeps every block in the schedule so the next block survives a busy day', () => {
    const blocks = Array.from({ length: 10 }, (_, index) =>
      block({
        title: `Block ${index + 1}`,
        startTime: timestampFor('2026-12-27', 8 * 60 + index * 60),
        endTime: timestampFor('2026-12-27', 9 * 60 + index * 60),
      }),
    );
    const snapshot = buildWidgetSnapshot({
      todayKey: '2026-12-27',
      now: new Date(timestampFor('2026-12-27', 8 * 60 + 30)),
      blocks,
      tasks: [],
      goals: [],
      focusSessions: [],
    });
    expect(snapshot.schedule.items).toHaveLength(10);
    expect(snapshot.schedule.next?.title).toBe('Block 1');
    const late = buildWidgetSnapshot({
      todayKey: '2026-12-27',
      now: new Date(timestampFor('2026-12-27', 16 * 60 + 30)),
      blocks,
      tasks: [],
      goals: [],
      focusSessions: [],
    });
    expect(late.schedule.next?.title).toBe('Block 9');
  });

  it('counts an active focus session toward today’s focused time', () => {
    const active = session({
      status: 'active',
      startedAt: '2026-12-27T09:30:00.000Z',
      endedAt: null,
      actualFocusDurationMs: null,
      pauses: [],
    });
    const snapshot = buildWidgetSnapshot({
      todayKey: '2026-12-27',
      now: new Date('2026-12-27T10:00:00.000Z'),
      blocks: [],
      tasks: [],
      goals: [],
      focusSessions: [active],
    });
    expect(snapshot.progress.focusedMinutes).toBe(30);
    expect(snapshot.schedule.next).toBeNull();
  });
});

describe('mobile intents and links', () => {
  it('resolves share sheet text into a brain dump', () => {
    expect(resolveMobileIntent({ action: 'share', text: 'Email Sam tomorrow' })).toMatchObject({
      tab: 'braindump',
      brainDumpText: 'Email Sam tomorrow',
      brainDumpImage: null,
    });
    expect(resolveMobileIntent({ text: '  Buy milk  ' })).toMatchObject({ tab: 'braindump', brainDumpText: 'Buy milk' });
  });

  it('resolves a shared image into a brain dump attachment', () => {
    const image = 'data:image/jpeg;base64,AAAA';
    expect(resolveMobileIntent({ action: 'share', text: 'Screenshot notes', image })).toMatchObject({
      tab: 'braindump',
      brainDumpText: 'Screenshot notes',
      brainDumpImage: image,
    });
    expect(resolveMobileIntent({ action: 'share', image })).toMatchObject({
      tab: 'braindump',
      brainDumpText: null,
      brainDumpImage: image,
    });
  });

  it('resolves notification, widget and deep-link intents', () => {
    expect(resolveMobileIntent({ action: 'openBlock', blockId: 'b1', occurrenceDate: '2026-12-27' })).toMatchObject({
      tab: 'calendar',
      openBlock: { blockId: 'b1', occurrenceDate: '2026-12-27' },
    });
    expect(resolveMobileIntent({ url: 'superfocus://block/b1?date=2026-12-27' })).toMatchObject({
      tab: 'calendar',
      openBlock: { blockId: 'b1', occurrenceDate: '2026-12-27' },
    });
    expect(resolveMobileIntent({ url: 'superfocus://stats' })).toMatchObject({ tab: 'stats' });
    expect(resolveMobileIntent({ url: 'superfocus://quick-add' })).toMatchObject({ quickAdd: true, tab: null });
    expect(resolveMobileIntent({ url: 'superfocus://quickadd' })).toMatchObject({ quickAdd: true });
    expect(resolveMobileIntent({ url: 'superfocus://habit/t1' })).toMatchObject({ tab: 'tasks', toggleHabitId: 't1' });
    expect(resolveMobileIntent({ action: 'toggleHabit', taskId: 't1' })).toMatchObject({ tab: 'tasks', toggleHabitId: 't1' });
    expect(resolveMobileIntent({ url: 'superfocus://braindump?text=Call%20Mom' })).toMatchObject({
      tab: 'braindump',
      brainDumpText: 'Call Mom',
    });
    expect(resolveMobileIntent({ url: 'superfocus://focus/b1' })).toMatchObject({ tab: 'focus', startFocusBlockId: 'b1' });
    expect(resolveMobileIntent({ url: 'superfocus://focus/pause' })).toMatchObject({ tab: 'focus', focusAction: 'pause' });
    expect(resolveMobileIntent({ url: 'superfocus://focus/end' })).toMatchObject({ tab: 'focus', focusAction: 'end' });
    expect(resolveMobileIntent({ action: 'pauseFocus' })).toMatchObject({ tab: 'focus', focusAction: 'pause' });
    expect(resolveMobileIntent({ action: 'endFocus' })).toMatchObject({ tab: 'focus', focusAction: 'end' });
    expect(resolveMobileIntent({ action: 'openTask', taskId: 't2' })).toMatchObject({ tab: 'tasks', openTaskId: 't2' });
    expect(resolveMobileIntent({ url: 'superfocus://task/t2' })).toMatchObject({ tab: 'tasks', openTaskId: 't2' });
    expect(resolveMobileIntent({ action: 'openTab', tab: 'coach' })).toMatchObject({ tab: 'coach' });
    expect(resolveMobileIntent({ url: 'superfocus://block/b1?date=not-a-date' }).openBlock).toEqual({
      blockId: 'b1',
      occurrenceDate: null,
    });
    expect(resolveMobileIntent({ url: 'superfocus://block/b1?date=2026-02-31' }).openBlock).toEqual({
      blockId: 'b1',
      occurrenceDate: null,
    });
    expect(resolveMobileIntent({ url: 'superfocus://block/%E0%A4%A' }).openBlock).toEqual({
      blockId: '%E0%A4%A',
      occurrenceDate: null,
    });
    expect(resolveMobileIntent(null)).toMatchObject({ tab: null, openBlock: null });
  });

  it('builds share and block links', () => {
    expect(mobileShareUrl('Call Mom & Dad')).toBe('superfocus://braindump?text=Call%20Mom%20%26%20Dad');
    expect(mobileBlockUrl('b1', '2026-12-27')).toBe('superfocus://block/b1?date=2026-12-27');
    expect(mobileBlockUrl('b1')).toBe('superfocus://block/b1');
  });
});
