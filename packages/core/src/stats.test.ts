import { describe, expect, it } from 'vitest';
import { blockSchema, focusSessionSchema, goalSchema, seasonSchema, taskSchema, type Block, type FocusSession, type Goal, type Season, type Task } from './domain';
import { newBlockId, newFocusSessionId, newGoalId, newSeasonId, newTaskId } from './ids';
import { computeStats, statsRange } from './stats';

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
    expect(stats.whereTimeWent).toEqual([]);
    expect(stats.habits).toEqual([]);
    expect(stats.daily).toHaveLength(31);
  });
});
