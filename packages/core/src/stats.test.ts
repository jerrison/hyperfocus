import { describe, expect, it } from 'vitest';
import { blockSchema, focusSessionSchema, goalSchema, seasonSchema, taskSchema, type Block, type FocusSession, type Goal, type Season, type Task } from './domain';
import { newBlockId, newFocusSessionId, newGoalId, newSeasonId, newTaskId } from './ids';
import { computeStats, normalizeHabitSummaryDays, statsRange } from './stats';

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

const season: Season = seasonSchema.parse({
  id: newSeasonId(),
  name: 'Winter 2026',
  number: 1,
  startDate: '2026-12-01',
  endDate: '2027-02-28',
  status: 'active',
  manifesto: null,
  createdAt: NOW.toISOString(),
});

describe('stats ranges', () => {
  it('computes today, week, month and season ranges', () => {
    expect(statsRange('today', '2026-12-27')).toEqual({ start: '2026-12-27', end: '2026-12-27', label: 'Today' });
    expect(statsRange('week', '2026-12-27', 'monday')).toEqual({
      start: '2026-12-21',
      end: '2026-12-27',
      label: 'This week',
    });
    expect(statsRange('week', '2026-12-27', 'sunday')).toEqual({
      start: '2026-12-27',
      end: '2027-01-02',
      label: 'This week',
    });
    expect(statsRange('month', '2026-12-27')).toEqual({ start: '2026-12-01', end: '2026-12-31', label: 'This month' });
    expect(statsRange('season', '2026-12-27', 'monday', season)).toEqual({
      start: '2026-12-01',
      end: '2027-02-28',
      label: 'Winter 2026',
    });
    expect(statsRange('season', '2026-12-27', 'monday', null)).toEqual({
      start: '2026-12-27',
      end: '2026-12-27',
      label: 'No active season',
    });
  });
});

describe('computeStats', () => {
  it('summarises focused time, focus score, quality, where time went and habits', () => {
    const studio = goal({ name: 'Studio', color: 'blue' });
    const health = goal({ name: 'Health', kind: 'support', color: 'orange' });
    const deepWork = block({
      title: 'Deep work',
      goalId: studio.id,
      startTime: '2026-12-27T11:00:00.000Z',
      endTime: '2026-12-27T12:00:00.000Z',
      isCompleted: true,
    });
    const run = task({
      title: 'Morning run',
      goalId: health.id,
      isHabit: true,
      completionDates: ['2026-12-25', '2026-12-26', '2026-12-27'],
      completedAt: '2026-12-27T07:00:00.000Z',
    });
    const openTask = task({ title: 'Open task', goalId: studio.id });
    const doneTask = task({ title: 'Done task', goalId: studio.id, completedAt: '2026-12-27T09:00:00.000Z' });
    const sessions = [
      session({ blockId: deepWork.id, actualFocusDurationMs: 3_600_000, focusQuality: 90 }),
      session({
        taskId: run.id,
        actualFocusDurationMs: 1_800_000,
        focusQuality: 70,
        endedAt: '2026-12-26T09:00:00.000Z',
        startedAt: '2026-12-26T08:00:00.000Z',
      }),
      session({
        blockId: deepWork.id,
        actualFocusDurationMs: 3_600_000,
        focusQuality: 100,
        endedAt: '2026-11-30T09:00:00.000Z',
        startedAt: '2026-11-30T08:00:00.000Z',
      }),
    ];
    const stats = computeStats({
      period: 'week',
      todayKey: '2026-12-27',
      now: NOW,
      season,
      goals: [studio, health],
      tasks: [run, openTask, doneTask],
      blocks: [deepWork],
      focusSessions: sessions,
    });
    expect(stats.range).toEqual({ start: '2026-12-21', end: '2026-12-27', label: 'This week' });
    expect(stats.focusedMinutes).toBe(90);
    expect(stats.focusSessions).toBe(2);
    expect(stats.focusQuality).toBe(80);
    expect(stats.focusScore).toBe(100);
    expect(stats.completedTasks).toBe(1);
    expect(stats.openTasks).toBe(1);
    expect(stats.whereTimeWent).toEqual([
      { goalId: studio.id, goalName: 'Studio', color: 'blue', minutes: 60, share: 2 / 3 },
      { goalId: health.id, goalName: 'Health', color: 'orange', minutes: 30, share: 1 / 3 },
    ]);
    expect(stats.habits).toHaveLength(1);
    expect(stats.habits[0]).toMatchObject({
      taskId: run.id,
      title: 'Morning run',
      completedToday: true,
      completions: 3,
      consistency: 3 / 7,
      last7: [false, false, false, false, true, true, true],
    });
    expect(stats.daily).toHaveLength(7);
    expect(stats.daily.find((day) => day.dateKey === '2026-12-27')).toEqual({
      dateKey: '2026-12-27',
      focusedMinutes: 60,
      focusScore: 100,
      completedMinutes: 60,
      plannedMinutes: 60,
    });
    expect(stats.coachRead.label).toBeTruthy();
  });

  it('falls back to completed blocks for where time went when there are no focus sessions', () => {
    const studio = goal({ name: 'Studio', color: 'blue' });
    const done = block({
      title: 'Deep work',
      goalId: studio.id,
      startTime: '2026-12-27T11:00:00.000Z',
      endTime: '2026-12-27T12:30:00.000Z',
      isCompleted: true,
    });
    const stats = computeStats({
      period: 'today',
      todayKey: '2026-12-27',
      now: NOW,
      season: null,
      goals: [studio],
      tasks: [],
      blocks: [done],
      focusSessions: [],
    });
    expect(stats.focusedMinutes).toBe(0);
    expect(stats.focusQuality).toBeNull();
    expect(stats.whereTimeWent).toEqual([
      { goalId: studio.id, goalName: 'Studio', color: 'blue', minutes: 90, share: 1 },
    ]);
  });

  it('returns zeroed metrics for an empty period', () => {
    const stats = computeStats({
      period: 'month',
      todayKey: '2026-12-27',
      now: NOW,
      season: null,
      goals: [],
      tasks: [],
      blocks: [],
      focusSessions: [],
    });
    expect(stats.focusedMinutes).toBe(0);
    expect(stats.focusScore).toBe(0);
    expect(stats.focusQuality).toBeNull();
    expect(stats.focusQualitySessions).toBe(0);
    expect(stats.whereTimeWent).toEqual([]);
    expect(stats.habits).toEqual([]);
    expect(stats.daily).toHaveLength(31);
    expect(stats.previousFocusScore).toBeNull();
    expect(stats.focusScoreTrend).toBeNull();
    expect(stats.completedMinutes).toBe(0);
    expect(stats.plannedMinutes).toBe(0);
    expect(stats.energy).toEqual({ energizing: 0, draining: 0, total: 0 });
    expect(stats.habitSummaryDays).toBe(7);
    expect(stats.hasData).toBe(false);
  });

  it('compares the focus score with the previous period', () => {
    const currentDone = block({
      startTime: '2026-12-27T11:00:00.000Z',
      endTime: '2026-12-27T12:00:00.000Z',
      isCompleted: true,
    });
    const lastWeekMissed = block({
      startTime: '2026-12-20T11:00:00.000Z',
      endTime: '2026-12-20T12:00:00.000Z',
      isCompleted: false,
    });
    const base = {
      todayKey: '2026-12-27' as const,
      now: NOW,
      season: null,
      goals: [],
      tasks: [],
      focusSessions: [],
    };
    const week = computeStats({ ...base, period: 'week', blocks: [currentDone, lastWeekMissed] });
    expect(week.focusScore).toBe(100);
    expect(week.completedMinutes).toBe(60);
    expect(week.plannedMinutes).toBe(60);
    expect(week.previousFocusScore).toBe(0);
    expect(week.focusScoreTrend).toBe(100);

    const withoutPrevious = computeStats({ ...base, period: 'week', blocks: [currentDone] });
    expect(withoutPrevious.previousFocusScore).toBeNull();
    expect(withoutPrevious.focusScoreTrend).toBeNull();

    const yesterdayDone = block({
      startTime: '2026-12-26T11:00:00.000Z',
      endTime: '2026-12-26T12:00:00.000Z',
      isCompleted: true,
    });
    const todayMissed = block({
      startTime: '2026-12-27T11:00:00.000Z',
      endTime: '2026-12-27T12:00:00.000Z',
      isCompleted: false,
    });
    const today = computeStats({ ...base, period: 'today', blocks: [yesterdayDone, todayMissed] });
    expect(today.focusScore).toBe(0);
    expect(today.previousFocusScore).toBe(100);
    expect(today.focusScoreTrend).toBe(-100);
  });

  it('compares a month with the previous calendar month and a season with the same-length window before it', () => {
    const base = {
      todayKey: '2026-12-27' as const,
      now: NOW,
      goals: [],
      tasks: [],
      focusSessions: [],
    };
    const octoberDone = block({
      startTime: '2026-10-31T10:00:00.000Z',
      endTime: '2026-10-31T11:00:00.000Z',
      isCompleted: true,
    });
    const novemberDone = block({
      startTime: '2026-11-15T10:00:00.000Z',
      endTime: '2026-11-15T11:00:00.000Z',
      isCompleted: true,
    });
    const novemberMissed = block({
      startTime: '2026-11-16T10:00:00.000Z',
      endTime: '2026-11-16T11:00:00.000Z',
      isCompleted: false,
    });
    const decemberDone = block({
      startTime: '2026-12-27T10:00:00.000Z',
      endTime: '2026-12-27T11:00:00.000Z',
      isCompleted: true,
    });
    const month = computeStats({
      ...base,
      period: 'month',
      season: null,
      blocks: [octoberDone, novemberDone, novemberMissed, decemberDone],
    });
    expect(month.focusScore).toBe(100);
    expect(month.previousFocusScore).toBe(50);
    expect(month.focusScoreTrend).toBe(50);

    const season = seasonSchema.parse({
      id: newSeasonId(),
      name: 'Winter 2026',
      number: 1,
      startDate: '2026-12-01',
      endDate: '2027-02-28',
      status: 'active',
      manifesto: null,
      createdAt: NOW.toISOString(),
    });
    const dayBeforeSeason = block({
      startTime: '2026-11-30T10:00:00.000Z',
      endTime: '2026-11-30T11:00:00.000Z',
      isCompleted: true,
    });
    const seasonStats = computeStats({
      ...base,
      period: 'season',
      season,
      blocks: [dayBeforeSeason, decemberDone],
    });
    expect(seasonStats.focusScore).toBe(100);
    expect(seasonStats.previousFocusScore).toBe(100);
    expect(seasonStats.focusScoreTrend).toBe(0);
  });

  it('counts only scored sessions for focus quality', () => {
    const stats = computeStats({
      period: 'week',
      todayKey: '2026-12-27',
      now: NOW,
      season: null,
      goals: [],
      tasks: [],
      blocks: [],
      focusSessions: [
        session({ focusQuality: 80 }),
        session({ focusQuality: null }),
        session({ focusQuality: 100, endedAt: '2026-11-30T09:00:00.000Z', startedAt: '2026-11-30T08:00:00.000Z' }),
      ],
    });
    expect(stats.focusQuality).toBe(80);
    expect(stats.focusQualitySessions).toBe(1);
  });

  it('summarises energy ratings from sessions and blocks without double counting', () => {
    const ratedBlock = block({
      startTime: '2026-12-27T11:00:00.000Z',
      endTime: '2026-12-27T12:00:00.000Z',
      isCompleted: true,
      energyRating: 'energizing',
    });
    const blockOnly = block({
      startTime: '2026-12-26T11:00:00.000Z',
      endTime: '2026-12-26T12:00:00.000Z',
      isCompleted: true,
      energyRating: 'draining',
    });
    const outside = block({
      startTime: '2026-12-10T11:00:00.000Z',
      endTime: '2026-12-10T12:00:00.000Z',
      isCompleted: true,
      energyRating: 'energizing',
    });
    const stats = computeStats({
      period: 'week',
      todayKey: '2026-12-27',
      now: NOW,
      season: null,
      goals: [],
      tasks: [],
      blocks: [ratedBlock, blockOnly, outside],
      focusSessions: [
        session({ blockId: ratedBlock.id, energyRating: 'energizing' }),
        session({ energyRating: 'draining', endedAt: '2026-12-25T09:00:00.000Z', startedAt: '2026-12-25T08:00:00.000Z' }),
      ],
    });
    expect(stats.energy).toEqual({ energizing: 1, draining: 2, total: 3 });
  });

  it('keeps a rated block when its linked session has no energy rating', () => {
    const ratedBlock = block({
      startTime: '2026-12-27T11:00:00.000Z',
      endTime: '2026-12-27T12:00:00.000Z',
      isCompleted: true,
      energyRating: 'energizing',
    });
    const stats = computeStats({
      period: 'week',
      todayKey: '2026-12-27',
      now: NOW,
      season: null,
      goals: [],
      tasks: [],
      blocks: [ratedBlock],
      focusSessions: [session({ blockId: ratedBlock.id, energyRating: null })],
    });
    expect(stats.energy).toEqual({ energizing: 1, draining: 0, total: 1 });
  });

  it('builds habit history for the configured summary days while keeping last7', () => {
    const run = task({
      title: 'Morning run',
      isHabit: true,
      completionDates: ['2026-12-20', '2026-12-25', '2026-12-27'],
      completedAt: null,
    });
    const base = {
      period: 'week' as const,
      todayKey: '2026-12-27' as const,
      now: NOW,
      season: null,
      goals: [],
      tasks: [run],
      blocks: [],
      focusSessions: [],
    };
    const seven = computeStats(base);
    expect(seven.habitSummaryDays).toBe(7);
    expect(seven.habits[0]?.last7).toEqual([false, false, false, false, true, false, true]);
    expect(seven.habits[0]?.recent).toEqual([false, false, false, false, true, false, true]);
    expect(seven.habits[0]?.consistency).toBe(2 / 7);

    const fourteen = computeStats({ ...base, habitSummaryDays: 14 });
    expect(fourteen.habitSummaryDays).toBe(14);
    expect(fourteen.habits[0]?.recent).toHaveLength(14);
    expect(fourteen.habits[0]?.recent[6]).toBe(true);
    expect(fourteen.habits[0]?.recent[11]).toBe(true);
    expect(fourteen.habits[0]?.recent[13]).toBe(true);
    expect(fourteen.habits[0]?.recent.filter(Boolean)).toHaveLength(3);
    expect(fourteen.habits[0]?.last7).toEqual([false, false, false, false, true, false, true]);
  });

  it('counts a recurring block energy rating once per period', () => {
    const recurring = block({
      startTime: '2026-12-21T11:00:00.000Z',
      endTime: '2026-12-21T12:00:00.000Z',
      isCompleted: true,
      energyRating: 'energizing',
      recurrence: 'FREQ=DAILY',
    });
    const stats = computeStats({
      period: 'week',
      todayKey: '2026-12-27',
      now: NOW,
      season: null,
      goals: [],
      tasks: [],
      blocks: [recurring],
      focusSessions: [],
    });
    expect(stats.energy).toEqual({ energizing: 1, draining: 0, total: 1 });
  });

  it('does not report a negative trend when the current period has no planned time', () => {
    const lastWeekDone = block({
      startTime: '2026-12-20T11:00:00.000Z',
      endTime: '2026-12-20T12:00:00.000Z',
      isCompleted: true,
    });
    const stats = computeStats({
      period: 'week',
      todayKey: '2026-12-27',
      now: NOW,
      season: null,
      goals: [],
      tasks: [task({ isHabit: true })],
      blocks: [lastWeekDone],
      focusSessions: [],
    });
    expect(stats.plannedMinutes).toBe(0);
    expect(stats.previousFocusScore).toBe(100);
    expect(stats.focusScoreTrend).toBeNull();
  });

  it('treats a season period with no active season as empty', () => {
    const todayDone = block({
      startTime: '2026-12-27T11:00:00.000Z',
      endTime: '2026-12-27T12:00:00.000Z',
      isCompleted: true,
    });
    const stats = computeStats({
      period: 'season',
      todayKey: '2026-12-27',
      now: NOW,
      season: null,
      goals: [],
      tasks: [],
      blocks: [todayDone],
      focusSessions: [session()],
    });
    expect(stats.range.label).toBe('No active season');
    expect(stats.daily).toEqual([]);
    expect(stats.focusedMinutes).toBe(0);
    expect(stats.whereTimeWent).toEqual([]);
    expect(stats.energy).toEqual({ energizing: 0, draining: 0, total: 0 });
    expect(stats.previousFocusScore).toBeNull();
    expect(stats.focusScoreTrend).toBeNull();
    expect(stats.hasData).toBe(false);
  });

  it('measures habit consistency over elapsed days and the summary over the selected days', () => {
    const run = task({
      title: 'Morning run',
      isHabit: true,
      completionDates: ['2026-12-21', '2026-12-22', '2026-12-27'],
      completedAt: null,
    });
    const stats = computeStats({
      period: 'week',
      todayKey: '2026-12-23',
      now: NOW,
      season: null,
      goals: [],
      tasks: [run],
      blocks: [],
      focusSessions: [],
      habitSummaryDays: 14,
    });
    expect(stats.habits[0]?.completions).toBe(2);
    expect(stats.habits[0]?.consistency).toBeCloseTo(2 / 3);
    expect(stats.habits[0]?.summaryCompletions).toBe(2);
    expect(stats.habits[0]?.summaryConsistency).toBeCloseTo(2 / 14);
    expect(stats.habits[0]?.recent).toHaveLength(14);
  });

  it('rounds where time went once per goal instead of per session', () => {
    const stats = computeStats({
      period: 'today',
      todayKey: '2026-12-27',
      now: NOW,
      season: null,
      goals: [],
      tasks: [],
      blocks: [],
      focusSessions: [
        session({ actualFocusDurationMs: 30_000 }),
        session({ actualFocusDurationMs: 30_000, endedAt: '2026-12-27T09:30:00.000Z', startedAt: '2026-12-27T09:00:00.000Z' }),
      ],
    });
    expect(stats.focusedMinutes).toBe(1);
    expect(stats.whereTimeWent).toEqual([{ goalId: null, goalName: 'No goal', color: 'gray', minutes: 1, share: 1 }]);
  });

  it('attributes completed blocks to their task goal when the block has no goal', () => {
    const studio = goal({ name: 'Studio', color: 'blue' });
    const linkedTask = task({ title: 'Deep work', goalId: studio.id });
    const done = block({
      taskId: linkedTask.id,
      goalId: null,
      isCompleted: true,
      startTime: '2026-12-27T11:00:00.000Z',
      endTime: '2026-12-27T12:00:00.000Z',
    });
    const stats = computeStats({
      period: 'today',
      todayKey: '2026-12-27',
      now: NOW,
      season: null,
      goals: [studio],
      tasks: [linkedTask],
      blocks: [done],
      focusSessions: [],
    });
    expect(stats.whereTimeWent).toEqual([{ goalId: studio.id, goalName: 'Studio', color: 'blue', minutes: 60, share: 1 }]);
  });

  it('drops goals whose rounded focused time is zero', () => {
    const stats = computeStats({
      period: 'today',
      todayKey: '2026-12-27',
      now: NOW,
      season: null,
      goals: [],
      tasks: [],
      blocks: [],
      focusSessions: [session({ actualFocusDurationMs: 20_000 })],
    });
    expect(stats.focusedMinutes).toBe(0);
    expect(stats.whereTimeWent).toEqual([]);
  });

  it('falls back to completed blocks when sessions round to zero minutes', () => {
    const studio = goal({ name: 'Studio', color: 'blue' });
    const done = block({
      goalId: studio.id,
      isCompleted: true,
      startTime: '2026-12-27T11:00:00.000Z',
      endTime: '2026-12-27T12:00:00.000Z',
    });
    const stats = computeStats({
      period: 'today',
      todayKey: '2026-12-27',
      now: NOW,
      season: null,
      goals: [studio],
      tasks: [],
      blocks: [done],
      focusSessions: [session({ actualFocusDurationMs: 20_000 })],
    });
    expect(stats.whereTimeWent).toEqual([{ goalId: studio.id, goalName: 'Studio', color: 'blue', minutes: 60, share: 1 }]);
  });

  it('normalises habit summary days to the supported options', () => {
    expect(normalizeHabitSummaryDays(undefined)).toBe(7);
    expect(normalizeHabitSummaryDays(Number.NaN)).toBe(7);
    expect(normalizeHabitSummaryDays(10)).toBe(7);
    expect(normalizeHabitSummaryDays(12)).toBe(14);
    expect(normalizeHabitSummaryDays(30)).toBe(30);
  });

  it('includes every day of a season longer than 400 days', () => {
    const longSeason = seasonSchema.parse({
      id: newSeasonId(),
      name: 'Long season',
      number: 1,
      startDate: '2026-01-01',
      endDate: '2027-12-31',
      status: 'active',
      manifesto: null,
      createdAt: NOW.toISOString(),
    });
    const stats = computeStats({
      period: 'season',
      todayKey: '2026-12-27',
      now: NOW,
      season: longSeason,
      goals: [],
      tasks: [],
      blocks: [],
      focusSessions: [],
    });
    expect(stats.daily).toHaveLength(730);
  });

  it('reports whether the period has any data', () => {
    const base = {
      period: 'today' as const,
      todayKey: '2026-12-27' as const,
      now: NOW,
      season: null,
      goals: [],
      tasks: [],
      blocks: [],
      focusSessions: [],
    };
    const plannedOnly = block({
      startTime: '2026-12-27T11:00:00.000Z',
      endTime: '2026-12-27T12:00:00.000Z',
      isCompleted: false,
    });
    const excludedEvent = block({
      type: 'event',
      startTime: '2026-12-27T13:00:00.000Z',
      endTime: '2026-12-27T14:00:00.000Z',
      excludedFromFocusScore: true,
    });
    expect(computeStats({ ...base, blocks: [plannedOnly] }).hasData).toBe(true);
    expect(computeStats({ ...base, blocks: [excludedEvent] }).hasData).toBe(false);
    expect(computeStats({ ...base, tasks: [task({ isHabit: true })] }).hasData).toBe(true);
    expect(computeStats({ ...base, focusSessions: [session()] }).hasData).toBe(true);
  });
});
