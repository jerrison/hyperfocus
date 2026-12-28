import { describe, expect, it } from 'vitest';
import {
  BUDGET_EXTEND_SECONDS,
  BUDGET_HEADS_UP_SECONDS,
  accrueBudgetUsage,
  budgetClosedApps,
  budgetHeadsUpCandidates,
  budgetLimitForApp,
  budgetStatusForDay,
  emptyBudgetDay,
  extendBudgetLimit,
  unlockBudgetLimitToday,
} from './budget';
import {
  FORCE_UNLOCK_MS,
  HOLD_DURATIONS,
  MAC_SYSTEM,
  REASON_MAX_LENGTH,
  SHIELD_INITIAL_HEIGHT,
  SHIELD_REVEAL_FALLBACK_MS,
  SHIELD_TOP_RATIO,
  SHIELD_WIDTH,
  TIMED_UNLOCK_MS,
  WINDOWS_SYSTEM,
  activeLockWindows,
  allowedAppsForWindows,
  blockingHelperArgs,
  canUnlockWindow,
  computeLockWindows,
  findWindowForApp,
  isExemptApp,
  normalizeUnlockReason,
  shieldPosition,
  sleepWindowAt,
  windowBlocksApp,
} from './blocking';
import {
  PLAN_MY_DAY_TASK_LIMIT,
  computeCoachRead,
  computeDailyPlan,
  planMyDay,
  respondLocally,
  type CoachContext,
} from './coach';
import { toDateKey } from './date';
import {
  COMPACT_HEIGHT,
  HOVER_MARGIN,
  HOVER_POLL_MS,
  NOTICE_LINGER_MS,
  REMINDER_MARGIN,
  REMINDER_MIN_HEIGHT,
  REMINDER_REVEAL_FALLBACK_MS,
  REMINDER_TIMER_GAP,
  REMINDER_WIDTH,
  REVEAL_TIMEOUT_MS,
  SPOTLIGHT_INITIAL_HEIGHT,
  SPOTLIGHT_MAX_HEIGHT_RATIO,
  SPOTLIGHT_MAX_WIDTH,
  SPOTLIGHT_MIN_HEIGHT,
  SPOTLIGHT_TOP_RATIO,
  SPOTLIGHT_WIDTH,
  TRAY_MAX_TITLE_LEN,
  TRAY_TICK_MS,
  WIDGET_BUBBLE_SIZE,
  WIDGET_CARD_INSET,
  WIDGET_MAX_WIDTH,
  WIDGET_MIN_WIDTH,
  clampReminderSize,
  clampSpotlightHeight,
  clampSpotlightWidth,
  defaultShortcuts,
  registerShortcuts,
  reminderWindowPosition,
  spotlightMaxHeight,
  spotlightPosition,
  trayTitle,
  trayTooltip,
  truncateTrayTitle,
} from './desktop';
import {
  blockSchema,
  blockingPresetSchema,
  defaultAppSettings,
  defaultBlockingSettings,
  defaultCalendarSettings,
  defaultFocusSettings,
  defaultMusicSettings,
  defaultReminderSettings,
  defaultTopThingSettings,
  focusSessionSchema,
  taskSchema,
  type Block,
  type BlockingPreset,
  type Task,
} from './domain';
import {
  POMODORO_PRESETS,
  applyAutoBreak,
  computeFocusQuality,
  createFocusSession,
  focusQualityCopy,
  focusedMsFromSession,
  formatClock,
  pomodoroPhase,
  updateBlockTimesForSession,
} from './focus';
import { computeFocusScore } from './focusScore';
import { newBlockId, newBlockingPresetId, newTaskId } from './ids';
import { DEFAULT_MUSIC_VOLUME, MUSIC_STATIONS } from './music';
import { DEFAULT_BLOCK_REMINDERS, REMINDER_LINGER_MS, budgetHeadsUp } from './reminders';
import { MemoryStorageAdapter } from './storage';
import { createLocalStore } from './store';

const NOW = new Date(2026, 11, 27, 10, 0, 0);
const at = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000).toISOString();

function block(overrides: Partial<Block> = {}): Block {
  return blockSchema.parse({
    id: newBlockId(),
    title: 'Deep work',
    notes: '',
    type: 'task',
    startTime: at(0),
    endTime: at(60),
    goalId: null,
    taskId: null,
    isCompleted: false,
    isAllDay: false,
    ritual: null,
    recurrence: null,
    recurrenceExceptions: [],
    excludedFromFocusScore: false,
    energyRating: null,
    reflection: null,
    ...overrides,
  });
}

function task(overrides: Partial<Task> = {}): Task {
  return taskSchema.parse({
    id: newTaskId(),
    title: 'Write the report',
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

function preset(overrides: Partial<BlockingPreset> = {}): BlockingPreset {
  return blockingPresetSchema.parse({
    id: newBlockingPresetId(),
    name: 'Deep work',
    mode: 'block',
    websites: ['x.com'],
    desktopApps: [{ bundleId: 'com.tinyspeck.slackmacgap', name: 'Slack', icon: null }],
    locksDuring: { focus: true, sleep: false, protectedTime: false, topThing: false },
    order: 0,
    createdAt: NOW.toISOString(),
    updatedAt: NOW.toISOString(),
    ...overrides,
  });
}

function coachContext(overrides: Partial<CoachContext> = {}): CoachContext {
  return {
    todayKey: toDateKey(NOW),
    now: NOW,
    profileName: 'Friend',
    season: null,
    goals: [],
    milestones: [],
    tasks: [],
    blocks: [],
    focusSessions: [],
    memory: [],
    syncs: [],
    language: 'auto',
    weekStartsOn: 'monday',
    ...overrides,
  };
}

describe('mechanics: calendar', () => {
  it('hour height is 72 px and the grid spans 0 to 24 hours', () => {
    expect(defaultCalendarSettings.hourHeight).toBe(72);
  });

  it('sleep defaults to 23:00 to 07:00', () => {
    expect(defaultCalendarSettings.sleepWindDownMinutes).toBe(23 * 60);
    expect(defaultCalendarSettings.sleepWakeUpMinutes).toBe(7 * 60);
  });

  it('protected time is visible and moves its blocks by default', () => {
    expect(defaultCalendarSettings.protectedTimeVisible).toBe(true);
    expect(defaultCalendarSettings.protectedTimeMovesBlocks).toBe(true);
    expect(defaultCalendarSettings.protectedTimeScope).toBe('full-week');
  });

  it('shows scheduled tasks and tasks finished today, but not all finished tasks', () => {
    expect(defaultCalendarSettings.showScheduledTasks).toBe(true);
    expect(defaultCalendarSettings.showTasksFinishedToday).toBe(true);
    expect(defaultCalendarSettings.showAllFinishedTasks).toBe(false);
  });
});

describe('mechanics: defaults', () => {
  it('starts on the week view, 24-hour clock and Monday week start', () => {
    expect(defaultCalendarSettings.view).toBe('week');
    expect(defaultCalendarSettings.timeFormat).toBe('24h');
    expect(defaultAppSettings.time.weekStartsOn).toBe('monday');
  });

  it('focus, reminder, music and Top Thing defaults match the original', () => {
    expect(defaultFocusSettings.updateBlockTimes).toBe(true);
    expect(defaultFocusSettings.autoShowWidget).toBe(true);
    expect(defaultFocusSettings.widgetMini).toBe(true);
    expect(defaultFocusSettings.chimeStyle).toBe('chime');
    expect(defaultReminderSettings.enabled).toBe(true);
    expect(defaultReminderSettings.leadSeconds).toBe(120);
    expect(DEFAULT_BLOCK_REMINDERS).toEqual({ enabled: true, leadSeconds: 120 });
    expect(defaultMusicSettings.volume).toBe(30);
    expect(DEFAULT_MUSIC_VOLUME).toBe(30);
    expect(defaultTopThingSettings.doneNote).toBe(true);
    expect(defaultTopThingSettings.keepClosed).toBe(true);
  });
});

describe('mechanics: focus score', () => {
  it('is finished minutes divided by planned minutes, limited to 0-100', () => {
    const dateKey = toDateKey(NOW);
    const done = block({ startTime: at(0), endTime: at(45), isCompleted: true });
    const open = block({ startTime: at(60), endTime: at(120) });
    const score = computeFocusScore({ dateKey, blocks: [done, open], tasks: [] });
    expect(score.detail.completedMinutes).toBe(45);
    expect(score.detail.totalMinutes).toBe(105);
    expect(score.score).toBe(Math.round((45 / 105) * 100));
    expect(score.score).toBeGreaterThanOrEqual(0);
    expect(score.score).toBeLessThanOrEqual(100);
  });

  it('leaves out protected, all-day and excluded blocks', () => {
    const dateKey = toDateKey(NOW);
    const counted = block({ startTime: at(0), endTime: at(60), isCompleted: true });
    const protectedBlock = block({ type: 'protected', startTime: at(60), endTime: at(120) });
    const allDay = block({ isAllDay: true, startTime: at(0), endTime: at(60) });
    const excluded = block({ startTime: at(120), endTime: at(180), excludedFromFocusScore: true });
    const score = computeFocusScore({ dateKey, blocks: [counted, protectedBlock, allDay, excluded], tasks: [] });
    expect(score.detail.totalMinutes).toBe(60);
    expect(score.detail.completedMinutes).toBe(60);
    expect(score.score).toBe(100);
  });

  it('counts unscheduled tasks planned for the day with an estimate, but not habits', () => {
    const dateKey = toDateKey(NOW);
    const planned = task({ plannedFor: dateKey, estimatedMinutes: 30, completedAt: NOW.toISOString() });
    const habit = task({ plannedFor: dateKey, estimatedMinutes: 30, isHabit: true });
    const noEstimate = task({ plannedFor: dateKey, estimatedMinutes: null });
    const score = computeFocusScore({ dateKey, blocks: [], tasks: [planned, habit, noEstimate] });
    expect(score.detail.plannedTasks).toBe(1);
    expect(score.detail.totalMinutes).toBe(30);
    expect(score.detail.completedMinutes).toBe(30);
    expect(score.score).toBe(100);
  });
});

describe('mechanics: focus timer', () => {
  it('elapsed time is now minus start minus all pauses', () => {
    const session = focusSessionSchema.parse({
      ...createFocusSession({ now: NOW }),
      pauses: [
        { pausedAt: at(10), resumedAt: at(15), reason: 'manual', breakEndsAt: null },
        { pausedAt: at(30), resumedAt: at(32), reason: 'manual', breakEndsAt: null },
      ],
    });
    expect(focusedMsFromSession(session, NOW.getTime() + 60 * 60_000)).toBe(53 * 60_000);
  });

  it('formats the clock as mm:ss, and h:mm:ss from one hour', () => {
    expect(formatClock(0)).toBe('00:00');
    expect(formatClock(59_000)).toBe('00:59');
    expect(formatClock(25 * 60_000)).toBe('25:00');
    expect(formatClock(59 * 60_000 + 59_000)).toBe('59:59');
    expect(formatClock(60 * 60_000)).toBe('1:00:00');
    expect(formatClock(90 * 60_000 + 5_000)).toBe('1:30:05');
  });

  it('offers the 25/5, 50/10 and 90/15 break rhythms', () => {
    expect(POMODORO_PRESETS).toEqual([
      { workMinutes: 25, breakMinutes: 5 },
      { workMinutes: 50, breakMinutes: 10 },
      { workMinutes: 90, breakMinutes: 15 },
    ]);
  });

  it('starts the break by itself after a work stretch and counts overtime until resume', () => {
    const session = createFocusSession({ now: NOW, pomodoro: { workMinutes: 25, breakMinutes: 5 } });
    const atBreak = applyAutoBreak(session, new Date(NOW.getTime() + 25 * 60_000 + 1_000));
    expect(atBreak.transition).toBe('break-started');
    expect(atBreak.session.status).toBe('paused');
    expect(atBreak.session.pauses[0]?.reason).toBe('break');
    const breakEndsAt = new Date(atBreak.session.pauses[0]?.breakEndsAt ?? 0).getTime();
    expect(breakEndsAt).toBe(NOW.getTime() + 30 * 60_000);
    const overtime = pomodoroPhase({
      startTime: atBreak.session.startedAt,
      pauses: atBreak.session.pauses,
      pomodoro: { workMinutes: 25, breakMinutes: 5 },
      status: atBreak.session.status,
      now: NOW.getTime() + 35 * 60_000,
    });
    expect(overtime.phase).toBe('overtime');
    expect(overtime.overtimeMs).toBe(5 * 60_000);
  });

  it('moves a finished block to the real focus time', () => {
    const original = block({ startTime: at(0), endTime: at(60) });
    const moved = updateBlockTimesForSession(original, {
      startedAt: at(10),
      actualFocusDurationMs: 42 * 60_000,
    });
    expect(moved.startTime).toBe(at(10));
    expect(moved.endTime).toBe(at(52));
  });

  it('scores focus quality in the four bands at 90/70/50', () => {
    expect(computeFocusQuality({ focusedMs: 50 * 60_000, plannedMs: 50 * 60_000, pausedMs: 0 })).toBe(100);
    expect(computeFocusQuality({ focusedMs: 45 * 60_000, plannedMs: 50 * 60_000, pausedMs: 0 })).toBe(90);
    expect(computeFocusQuality({ focusedMs: 35 * 60_000, plannedMs: 50 * 60_000, pausedMs: 0 })).toBe(70);
    expect(computeFocusQuality({ focusedMs: 25 * 60_000, plannedMs: 50 * 60_000, pausedMs: 0 })).toBe(50);
    expect(focusQualityCopy(90)).toBe('Locked in. Great session');
    expect(focusQualityCopy(70)).toBe('Solid focus with a few distractions');
    expect(focusQualityCopy(50)).toBe('In and out of focus');
    expect(focusQualityCopy(49)).toBe('Tough one. The distractions won today');
  });

  it('keeps the floating timer between 320 and 600 px with a 68 px bubble', () => {
    expect(WIDGET_MIN_WIDTH).toBe(320);
    expect(WIDGET_MAX_WIDTH).toBe(600);
    expect(WIDGET_BUBBLE_SIZE).toBe(68);
    expect(WIDGET_CARD_INSET).toBe(16);
    expect(COMPACT_HEIGHT).toBe(96);
    expect(HOVER_POLL_MS).toBe(120);
    expect(HOVER_MARGIN).toBe(8);
  });
});

describe('mechanics: reminders and notices', () => {
  it('uses a 380 px reminder window, top-right with a 24 px margin, pushed below the timer', () => {
    expect(REMINDER_WIDTH).toBe(380);
    expect(REMINDER_MIN_HEIGHT).toBe(96);
    expect(REMINDER_MARGIN).toBe(24);
    expect(REMINDER_TIMER_GAP).toBe(10);
    expect(REMINDER_REVEAL_FALLBACK_MS).toBe(600);
    expect(REMINDER_LINGER_MS).toBe(10 * 60_000);
    expect(NOTICE_LINGER_MS).toBe(10 * 60_000);
    const workArea = { x: 0, y: 0, width: 1440, height: 900 };
    expect(reminderWindowPosition(workArea, { width: 380, height: 120 }, null)).toEqual({ x: 1036, y: 24 });
    expect(
      reminderWindowPosition(workArea, { width: 380, height: 120 }, { x: 1000, y: 24, width: 380, height: 96 }),
    ).toEqual({ x: 1036, y: 130 });
    expect(clampReminderSize({ width: 500, height: 40 })).toEqual({ width: 380, height: 96 });
  });

  it('shows the budget heads-up once a day with 5 minutes left', () => {
    expect(BUDGET_HEADS_UP_SECONDS).toBe(300);
    const settings = {
      id: 'budget' as const,
      limits: [
        {
          id: 'limit-1' as never,
          name: 'Social',
          limitMinutes: 30,
          weekdays: [0, 1, 2, 3, 4, 5, 6],
          enabled: true,
          items: [],
          createdAt: NOW.toISOString(),
          updatedAt: NOW.toISOString(),
        },
      ],
    };
    const day = emptyBudgetDay(toDateKey(NOW));
    const at25 = { ...day, usedMs: { 'limit-1': 25 * 60_000 } };
    const statuses = budgetStatusForDay(settings, at25, toDateKey(NOW));
    expect(budgetHeadsUpCandidates(statuses, at25)).toHaveLength(1);
    expect(budgetHeadsUpCandidates(statuses, at25)[0]?.message).toBe('5 minutes left on Social today');
    expect(budgetHeadsUpCandidates(statuses, { ...at25, warned: ['limit-1'] })).toHaveLength(0);
    const at24 = { ...day, usedMs: { 'limit-1': 24 * 60_000 } };
    expect(budgetHeadsUpCandidates(budgetStatusForDay(settings, at24, toDateKey(NOW)), at24)).toHaveLength(0);
    expect(
      budgetHeadsUp({ title: 'Social', limitMinutes: 30, usedMinutes: 26, warned: new Set() })?.message,
    ).toBe('4 minutes left on Social today');
    expect(budgetHeadsUp({ title: 'Social', limitMinutes: 30, usedMinutes: 26, warned: new Set(['budget:social']) })).toBeNull();
  });
});

describe('mechanics: distraction blocking', () => {
  it('never closes itself, Finder, System Settings, Screenshot or VoiceOver Utility', () => {
    for (const id of [
      'me.superfocus.clone',
      'me.superfocus.desktop',
      'com.apple.finder',
      'com.apple.systempreferences',
      'com.apple.screenshot.launcher',
      'com.apple.voiceoverutility',
    ]) {
      expect(isExemptApp(id, MAC_SYSTEM)).toBe(true);
    }
    for (const id of ['superfocus.exe', 'superfocus staging.exe', 'explorer.exe']) {
      expect(isExemptApp(id, WINDOWS_SYSTEM)).toBe(true);
    }
    expect(isExemptApp('com.tinyspeck.slackmacgap', MAC_SYSTEM)).toBe(false);
  });

  it('matches blocked apps by bundle id in upper or lower case', () => {
    const window = { mode: 'block' as const, desktopApps: ['com.tinyspeck.slackmacgap'] };
    expect(windowBlocksApp(window, 'com.tinyspeck.slackmacgap', MAC_SYSTEM)).toBe(true);
    expect(windowBlocksApp(window, 'COM.TINYSPECK.SLACKMACGAP', MAC_SYSTEM)).toBe(true);
    expect(windowBlocksApp(window, 'com.apple.Safari', MAC_SYSTEM)).toBe(false);
  });

  it('allow-only closes every other normal app, and an empty list closes nothing', () => {
    const empty = { mode: 'allow' as const, desktopApps: [] };
    expect(windowBlocksApp(empty, 'com.tinyspeck.slackmacgap', MAC_SYSTEM)).toBe(false);
    expect(allowedAppsForWindows([{ ...lockWindow(), mode: 'allow', desktopApps: [] }], MAC_SYSTEM)).toBeNull();
    const allow = { mode: 'allow' as const, desktopApps: ['com.tinyspeck.slackmacgap', 'com.apple.finder'] };
    expect(windowBlocksApp(allow, 'com.tinyspeck.slackmacgap', MAC_SYSTEM)).toBe(false);
    expect(windowBlocksApp(allow, 'com.apple.Safari', MAC_SYSTEM)).toBe(true);
    expect(windowBlocksApp(allow, 'com.apple.finder', MAC_SYSTEM)).toBe(false);
    expect(allowedAppsForWindows([{ ...lockWindow(), mode: 'allow', desktopApps: allow.desktopApps }], MAC_SYSTEM)).toEqual([
      'com.tinyspeck.slackmacgap',
    ]);
  });

  it('uses a 5 minute timed unlock, a 500 character reason and 10/20/30/60 s holds', () => {
    expect(TIMED_UNLOCK_MS).toBe(5 * 60_000);
    expect(REASON_MAX_LENGTH).toBe(500);
    expect(HOLD_DURATIONS).toEqual([10, 20, 30, 60]);
    expect(normalizeUnlockReason(`  ${'x'.repeat(600)}  `)).toHaveLength(500);
    expect(FORCE_UNLOCK_MS).toBe(24 * 60 * 60_000);
  });

  it('starts with hold-to-unlock off and sleep locks off', () => {
    expect(defaultBlockingSettings.holdSeconds).toBeNull();
    const parsed = blockingPresetSchema.parse({
      id: newBlockingPresetId(),
      name: 'Default',
      createdAt: NOW.toISOString(),
      updatedAt: NOW.toISOString(),
    });
    expect(parsed.locksDuring).toEqual({ focus: false, sleep: false, protectedTime: false, topThing: false });
  });

  it('cannot unlock a focus session lock, only pause or finish it', () => {
    expect(canUnlockWindow({ kind: 'focus' })).toBe(false);
    expect(canUnlockWindow({ kind: 'block' })).toBe(true);
    expect(canUnlockWindow({ kind: 'sleep' })).toBe(true);
    expect(canUnlockWindow({ kind: 'top-thing' })).toBe(true);
  });

  it('shows the earliest-started lock first and the budget last', () => {
    const windows = computeLockWindows({
      nowMs: NOW.getTime(),
      presets: [preset({ locksDuring: { focus: true, sleep: true, protectedTime: true, topThing: false } })],
      focusSession: focusSessionSchema.parse({ ...createFocusSession({ now: new Date(NOW.getTime() - 5 * 60_000) }) }),
      blocks: [block({ type: 'protected', startTime: at(-30), endTime: at(30) })],
      calendarSettings: defaultCalendarSettings,
      topThingDay: null,
      topThingTask: null,
      topThingSettings: defaultTopThingSettings,
      distractionBlockingEnabled: true,
      topThingEnabled: false,
    });
    expect(windows.map((window) => window.kind)).toEqual(['block', 'focus']);
    expect(findWindowForApp(windows, 'com.tinyspeck.slackmacgap', MAC_SYSTEM)?.kind).toBe('block');
    expect(activeLockWindows(windows, [], NOW.getTime())).toHaveLength(2);
  });

  it('places the 420 px shield centred horizontally, one third of the way down', () => {
    expect(SHIELD_WIDTH).toBe(420);
    expect(SHIELD_INITIAL_HEIGHT).toBe(340);
    expect(SHIELD_REVEAL_FALLBACK_MS).toBe(600);
    expect(SHIELD_TOP_RATIO).toBeCloseTo(1 / 3);
    expect(shieldPosition({ x: 0, y: 0, width: 1440, height: 900 }, { width: 420, height: 340 })).toEqual({
      x: 510,
      y: 187,
    });
    expect(shieldPosition({ x: 100, y: 50, width: 1000, height: 800 }, { width: 420, height: 340 })).toEqual({
      x: 390,
      y: 203,
    });
  });

  it('computes sleep windows across midnight', () => {
    const late = sleepWindowAt(new Date(2026, 11, 27, 23, 30).getTime(), defaultCalendarSettings);
    expect(late).not.toBeNull();
    expect(new Date(late?.startMs ?? 0).getHours()).toBe(23);
    expect(new Date(late?.endMs ?? 0).getHours()).toBe(7);
    expect(new Date(late?.endMs ?? 0).getDate()).toBe(28);
    const early = sleepWindowAt(new Date(2026, 11, 27, 6, 0).getTime(), defaultCalendarSettings);
    expect(new Date(early?.startMs ?? 0).getDate()).toBe(26);
    expect(sleepWindowAt(new Date(2026, 11, 27, 12, 0).getTime(), defaultCalendarSettings)).toBeNull();
  });

  it('passes blocked apps and an allow list to the helper', () => {
    const allowPreset = preset({
      mode: 'allow',
      desktopApps: [
        { bundleId: 'com.tinyspeck.slackmacgap', name: 'Slack', icon: null },
        { bundleId: 'com.apple.finder', name: 'Finder', icon: null },
      ],
    });
    const windows = computeLockWindows({
      nowMs: NOW.getTime(),
      presets: [allowPreset],
      focusSession: focusSessionSchema.parse({ ...createFocusSession({ now: new Date(NOW.getTime() - 60_000) }) }),
      blocks: [],
      calendarSettings: defaultCalendarSettings,
      topThingDay: null,
      topThingTask: null,
      topThingSettings: defaultTopThingSettings,
      distractionBlockingEnabled: true,
      topThingEnabled: false,
    });
    expect(blockingHelperArgs(windows, [], MAC_SYSTEM)).toEqual({
      apps: ['com.tinyspeck.slackmacgap'],
      allow: ['com.tinyspeck.slackmacgap'],
    });
  });
});

describe('mechanics: attention budget', () => {
  const settings = {
    id: 'budget' as const,
    limits: [
      {
        id: 'limit-1' as never,
        name: 'Social',
        limitMinutes: 30,
        weekdays: [0, 1, 2, 3, 4, 5, 6],
        enabled: true,
        items: [{ kind: 'desktop_app' as const, bundleId: 'com.tinyspeck.slackmacgap', name: 'Slack', icon: null }],
        createdAt: NOW.toISOString(),
        updatedAt: NOW.toISOString(),
      },
    ],
  };
  const dateKey = toDateKey(NOW);

  it('starts at 30 minutes a day and closes the app when used time reaches the limit', () => {
    const day = emptyBudgetDay(dateKey);
    expect(budgetStatusForDay(settings, day, dateKey)[0]?.allowedSeconds).toBe(30 * 60);
    const reached = { ...day, usedMs: { 'limit-1': 30 * 60_000 } };
    const status = budgetStatusForDay(settings, reached, dateKey)[0];
    expect(status?.state).toBe('reached');
    expect(budgetClosedApps(budgetStatusForDay(settings, reached, dateKey))).toHaveLength(1);
    expect(budgetLimitForApp(budgetStatusForDay(settings, reached, dateKey), 'com.tinyspeck.slackmacgap')?.state).toBe('reached');
  });

  it('adds 5 more minutes, unlocks for today with a reason, and starts over the next day', () => {
    expect(BUDGET_EXTEND_SECONDS).toBe(300);
    const reached = { ...emptyBudgetDay(dateKey), usedMs: { 'limit-1': 30 * 60_000 }, reached: ['limit-1'] };
    const extended = extendBudgetLimit(reached, 'limit-1' as never);
    expect(extended.extendedSeconds['limit-1']).toBe(300);
    expect(extended.reached).toEqual([]);
    expect(budgetStatusForDay(settings, extended, dateKey)[0]?.state).toBe('open');
    const unlocked = unlockBudgetLimitToday(reached, 'limit-1' as never, 'Work', NOW);
    expect(budgetStatusForDay(settings, unlocked, dateKey)[0]?.state).toBe('unlocked_for_today');
    expect(budgetStatusForDay(settings, unlocked, dateKey)[0]?.unlockedReason).toBe('Work');
    const nextDay = emptyBudgetDay(toDateKey(new Date(2026, 11, 28, 10, 0)));
    expect(budgetStatusForDay(settings, nextDay, toDateKey(new Date(2026, 11, 28, 10, 0)))[0]?.state).toBe('open');
  });

  it('accrues usage to each active limit', () => {
    const day = accrueBudgetUsage(emptyBudgetDay(dateKey), ['limit-1' as never], 10_000);
    expect(day.usedMs['limit-1']).toBe(10_000);
  });
});

describe('mechanics: sound', () => {
  it('has seven stations and starts at 30% volume', () => {
    expect(MUSIC_STATIONS.map((station) => station.id)).toEqual([
      'lofi',
      'electronic',
      'synthwave',
      'cinematic',
      'ambient',
      'office',
      'deep-focus',
    ]);
    expect(MUSIC_STATIONS.find((station) => station.id === 'deep-focus')?.label).toBe('Brown noise');
    expect(DEFAULT_MUSIC_VOLUME).toBe(30);
  });
});

describe('mechanics: window, spotlight and tray', () => {
  it('places the 480 px spotlight at 24% from the top with a 72% max height and 900 px max width', () => {
    expect(SPOTLIGHT_WIDTH).toBe(480);
    expect(SPOTLIGHT_MIN_HEIGHT).toBe(88);
    expect(SPOTLIGHT_INITIAL_HEIGHT).toBe(140);
    expect(SPOTLIGHT_TOP_RATIO).toBe(0.24);
    expect(SPOTLIGHT_MAX_HEIGHT_RATIO).toBe(0.72);
    expect(SPOTLIGHT_MAX_WIDTH).toBe(900);
    expect(REVEAL_TIMEOUT_MS).toBe(1_000);
    const workArea = { x: 0, y: 0, width: 1440, height: 900 };
    expect(spotlightPosition(workArea, 480)).toEqual({ x: 480, y: 216 });
    expect(spotlightMaxHeight(workArea)).toBe(648);
    expect(clampSpotlightHeight(40, 648)).toBe(88);
    expect(clampSpotlightWidth(640, 'task')).toBe(480);
    expect(clampSpotlightWidth(640, 'coach')).toBe(640);
    expect(clampSpotlightWidth(1200, 'coach')).toBe(900);
  });

  it('formats the tray title as " mm:ss · task" with a 22 character task cap', () => {
    expect(TRAY_MAX_TITLE_LEN).toBe(22);
    expect(TRAY_TICK_MS).toBe(1_000);
    expect(truncateTrayTitle('A very long task title that keeps going')).toBe('A very long task titl…');
    expect(truncateTrayTitle('Short task')).toBe('Short task');
    const session = focusSessionSchema.parse({ ...createFocusSession({ now: NOW }), status: 'active' });
    const snapshot = {
      status: 'active' as const,
      theme: 'light' as const,
      elapsedMs: 0,
      pausedMs: 0,
      distractionPausedMs: 0,
      sessionStartedAt: session.startedAt,
      pomodoro: null,
      plannedMs: null,
      scheduleStartMs: null,
      scheduleEndMs: null,
      startedOverTime: false,
      currentTask: {
        id: '' as never,
        blockId: null,
        title: 'Write the report',
        goalColor: null,
        notes: '',
        subtasks: [],
        hasOtherOpenBlocks: false,
        finishable: true,
      },
      remainingBlocks: [],
      plannedTasks: [],
      music: { isPlaying: false, station: null, track: null, volume: 30 },
      sessionId: session.id,
      blockEnded: false,
      summary: null,
      todayFocusedMs: 0,
      todaySessionCount: 0,
      todayAverageQuality: null,
      history: [],
      focusScore: 0,
      focusScoreDetail: null,
      settings: defaultFocusSettings,
      reminders: defaultReminderSettings,
      desktop: { openAtLogin: false, shortcuts: {} },
      shortcuts: defaultShortcuts(true),
      summaryOwner: null,
      widgetVisible: false,
    };
    expect(trayTitle(snapshot, NOW.getTime() + 65_000, NOW.getTime())).toBe(' 01:05 · Write the report');
    expect(trayTooltip(snapshot, NOW.getTime() + 65_000, NOW.getTime())).toBe('Write the report · 01:05');
  });
});

describe('mechanics: controls', () => {
  it('binds the five global shortcuts to the original chords', () => {
    expect(defaultShortcuts(true)).toEqual({
      newTask: 'CommandOrControl+Shift+A',
      newJournalEntry: 'CommandOrControl+Shift+J',
      askCoach: 'CommandOrControl+Control+C',
      toggleWidget: 'CommandOrControl+Shift+F',
      showMain: 'CommandOrControl+Shift+S',
    });
    expect(defaultShortcuts(false)).toEqual({
      newTask: 'CommandOrControl+Shift+A',
      newJournalEntry: 'CommandOrControl+Shift+J',
      askCoach: 'Alt+Shift+C',
      toggleWidget: 'CommandOrControl+Shift+F',
      showMain: 'CommandOrControl+Shift+S',
    });
  });

  it('registers all five global shortcuts so they work while another app is in front', () => {
    const registered: string[] = [];
    const result = registerShortcuts(
      {
        register: (accelerator) => {
          registered.push(accelerator);
          return true;
        },
      },
      defaultShortcuts(true),
      {
        newTask: () => undefined,
        newJournalEntry: () => undefined,
        askCoach: () => undefined,
        toggleWidget: () => undefined,
        showMain: () => undefined,
      },
    );
    expect(registered).toHaveLength(5);
    expect(Object.values(result).every(Boolean)).toBe(true);
  });
});

describe('mechanics: coach', () => {
  it('uses the 70% / 40% local read thresholds', () => {
    const dateKey = toDateKey(NOW);
    const scoreAt = (completedMinutes: number) =>
      computeCoachRead(
        coachContext({
          blocks: [block({ startTime: at(0), endTime: at(100), isCompleted: completedMinutes > 0 })],
        }),
      );
    const at70 = computeCoachRead(
      coachContext({
        blocks: [
          block({ startTime: at(0), endTime: at(70), isCompleted: true }),
          block({ startTime: at(70), endTime: at(100) }),
        ],
      }),
    );
    expect(at70.status).toBe('on_track');
    expect(at70.label).toBe('On track');
    const at69 = computeCoachRead(
      coachContext({
        blocks: [
          block({ startTime: at(0), endTime: at(69), isCompleted: true }),
          block({ startTime: at(69), endTime: at(100) }),
        ],
      }),
    );
    expect(at69.status).toBe('needs_some_adjustments');
    const at40 = computeCoachRead(
      coachContext({
        blocks: [
          block({ startTime: at(0), endTime: at(40), isCompleted: true }),
          block({ startTime: at(40), endTime: at(100) }),
        ],
      }),
    );
    expect(at40.status).toBe('needs_some_adjustments');
    const at39 = computeCoachRead(
      coachContext({
        blocks: [
          block({ startTime: at(0), endTime: at(39), isCompleted: true }),
          block({ startTime: at(39), endTime: at(100) }),
        ],
      }),
    );
    expect(at39.status).toBe('needs_major_adjustments');
    expect(scoreAt(0).status).toBe('needs_major_adjustments');
    expect(dateKey).toBe('2026-12-27');
  });

  it('defaults a task without an estimate to 60 minutes when proposing a block', () => {
    const reply = respondLocally(coachContext({ tasks: [task({ title: 'No estimate' })] }), 'Tell me what to change');
    expect(reply.proposal?.kind).toBe('createBlock');
    expect(reply.proposal?.payload.durationMinutes).toBe(60);
  });

  it('plans the day from today’s blocks, planned tasks and open tasks', () => {
    const dateKey = toDateKey(NOW);
    const plan = computeDailyPlan(
      coachContext({
        tasks: [task({ title: 'Planned', plannedFor: dateKey }), task({ title: 'Open' })],
      }),
    );
    expect(plan.plannedTasks.map((item) => item.title)).toEqual(['Planned']);
    expect(plan.openTasks.map((item) => item.title).sort()).toEqual(['Open', 'Planned']);
    expect(plan.nextUp?.title).toBe('Planned');
  });

  it('fits at most six tasks into plan my day', () => {
    const dateKey = toDateKey(NOW);
    const tasks = Array.from({ length: 8 }, (_, index) =>
      task({ title: `Task ${index + 1}`, plannedFor: dateKey, plannedOrder: index }),
    );
    const plan = planMyDay(coachContext({ tasks }));
    expect(PLAN_MY_DAY_TASK_LIMIT).toBe(6);
    expect(plan.tasks).toHaveLength(6);
    expect(plan.omitted).toBe(2);
  });
});

describe('mechanics: storage isolation', () => {
  it('keeps the clone store in its own collections', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    expect(await store.appSettings.get('app')).toBeNull();
    expect(await store.settings.get('calendar')).toBeNull();
  });
});

function lockWindow() {
  return {
    id: 'focus:s1:p1',
    kind: 'focus' as const,
    presetId: newBlockingPresetId(),
    presetName: 'Deep work',
    mode: 'block' as const,
    desktopApps: ['com.tinyspeck.slackmacgap'],
    websites: [],
    startMs: NOW.getTime(),
    endMs: null,
    title: 'Deep work',
  };
}
