import { addDays, dateKeyOfTimestamp, endOfMonth, endOfWeekOn, startOfMonth, startOfWeekOn, type WeekStart } from './date';
import { computeCoachRead, type CoachRead } from './coach';
import type { Block, DateKey, FocusSession, Goal, Milestone, Season, Task } from './domain';
import { computeFocusScore } from './focusScore';
import type { GoalId } from './ids';
import { expandBlocks } from './recurrence';
import { isTaskCompletedOn } from './tasks';

export type StatsPeriod = 'today' | 'week' | 'month' | 'season';

export const STATS_PERIODS: readonly { id: StatsPeriod; label: string }[] = [
  { id: 'today', label: 'Today' },
  { id: 'week', label: 'Week' },
  { id: 'month', label: 'Month' },
  { id: 'season', label: 'Season' },
];

export interface StatsRange {
  start: DateKey;
  end: DateKey;
  label: string;
}

export function statsRange(
  period: StatsPeriod,
  todayKey: DateKey,
  weekStartsOn: WeekStart = 'monday',
  season: Season | null = null,
): StatsRange {
  if (period === 'today') return { start: todayKey, end: todayKey, label: 'Today' };
  if (period === 'week') {
    return { start: startOfWeekOn(todayKey, weekStartsOn), end: endOfWeekOn(todayKey, weekStartsOn), label: 'This week' };
  }
  if (period === 'month') {
    return { start: startOfMonth(todayKey), end: endOfMonth(todayKey), label: 'This month' };
  }
  if (season) return { start: season.startDate, end: season.endDate, label: season.name };
  return { start: startOfWeekOn(todayKey, weekStartsOn), end: endOfWeekOn(todayKey, weekStartsOn), label: 'This season' };
}

export interface StatsGoalTime {
  goalId: string | null;
  goalName: string;
  color: string;
  minutes: number;
  share: number;
}

export interface StatsHabit {
  taskId: string;
  title: string;
  goalId: string | null;
  color: string | null;
  completedToday: boolean;
  completions: number;
  consistency: number;
  last7: boolean[];
}

export interface StatsDay {
  dateKey: DateKey;
  focusedMinutes: number;
  focusScore: number;
}

export interface StatsSummary {
  period: StatsPeriod;
  range: StatsRange;
  coachRead: CoachRead;
  focusedMinutes: number;
  focusSessions: number;
  focusScore: number;
  focusQuality: number | null;
  completedTasks: number;
  openTasks: number;
  whereTimeWent: StatsGoalTime[];
  habits: StatsHabit[];
  daily: StatsDay[];
}

export interface ComputeStatsInput {
  period: StatsPeriod;
  todayKey: DateKey;
  now?: Date;
  weekStartsOn?: WeekStart;
  season: Season | null;
  goals: readonly Goal[];
  milestones?: readonly Milestone[];
  tasks: readonly Task[];
  blocks: readonly Block[];
  focusSessions: readonly FocusSession[];
}

function daysBetween(start: DateKey, end: DateKey): DateKey[] {
  const days: DateKey[] = [];
  let cursor = start;
  let guard = 0;
  while (cursor <= end && guard < 400) {
    days.push(cursor);
    cursor = addDays(cursor, 1);
    guard += 1;
  }
  return days;
}

function lastSevenDays(todayKey: DateKey): DateKey[] {
  return Array.from({ length: 7 }, (_, index) => addDays(todayKey, index - 6));
}

export function computeStats(input: ComputeStatsInput): StatsSummary {
  const weekStartsOn = input.weekStartsOn ?? 'monday';
  const now = input.now ?? new Date();
  const range = statsRange(input.period, input.todayKey, weekStartsOn, input.season);
  const days = daysBetween(range.start, range.end);
  const daySet = new Set(days);
  const goalById = new Map(input.goals.map((goal) => [goal.id, goal]));
  const blockById = new Map(input.blocks.map((block) => [block.id, block]));
  const taskById = new Map(input.tasks.map((task) => [task.id, task]));

  const coachRead = computeCoachRead({
    todayKey: input.todayKey,
    now,
    profileName: 'Friend',
    season: input.season,
    goals: [...input.goals],
    milestones: [...(input.milestones ?? [])],
    tasks: [...input.tasks],
    blocks: [...input.blocks],
    focusSessions: [...input.focusSessions],
    memory: [],
    syncs: [],
    language: 'auto',
    weekStartsOn,
  });

  const endedSessions = input.focusSessions.filter(
    (session) => session.status === 'ended' && session.endedAt !== null && daySet.has(dateKeyOfTimestamp(session.endedAt)),
  );
  let focusedMs = 0;
  let qualitySum = 0;
  let qualityCount = 0;
  for (const session of endedSessions) {
    focusedMs += session.actualFocusDurationMs ?? 0;
    if (session.focusQuality !== null) {
      qualitySum += session.focusQuality;
      qualityCount += 1;
    }
  }

  let completedMinutes = 0;
  let totalMinutes = 0;
  const focusedByDay = new Map<DateKey, number>();
  for (const session of endedSessions) {
    if (!session.endedAt) continue;
    const key = dateKeyOfTimestamp(session.endedAt);
    focusedByDay.set(key, (focusedByDay.get(key) ?? 0) + (session.actualFocusDurationMs ?? 0));
  }
  const daily: StatsDay[] = days.map((dateKey) => {
    const score = computeFocusScore({ dateKey, blocks: [...input.blocks], tasks: [...input.tasks] });
    completedMinutes += score.detail.completedMinutes;
    totalMinutes += score.detail.totalMinutes;
    return {
      dateKey,
      focusedMinutes: Math.round((focusedByDay.get(dateKey) ?? 0) / 60_000),
      focusScore: score.score,
    };
  });
  const focusScore = totalMinutes === 0 ? 0 : Math.max(0, Math.min(100, Math.round((completedMinutes / totalMinutes) * 100)));

  const goalMinutes = new Map<string, { goalId: string | null; goalName: string; color: string; minutes: number }>();
  const addGoalMinutes = (goalId: GoalId | null, minutes: number) => {
    if (minutes <= 0) return;
    const goal = goalId ? goalById.get(goalId) : undefined;
    const key = goal?.id ?? 'none';
    const entry = goalMinutes.get(key) ?? {
      goalId: goal?.id ?? null,
      goalName: goal?.name ?? 'No goal',
      color: goal?.color ?? 'gray',
      minutes: 0,
    };
    entry.minutes += minutes;
    goalMinutes.set(key, entry);
  };
  for (const session of endedSessions) {
    const block = session.blockId ? blockById.get(session.blockId) : undefined;
    const task = session.taskId ? taskById.get(session.taskId) : undefined;
    const goalId = block?.goalId ?? task?.goalId ?? null;
    addGoalMinutes(goalId, Math.round((session.actualFocusDurationMs ?? 0) / 60_000));
  }
  if (goalMinutes.size === 0) {
    const occurrences = expandBlocks([...input.blocks], range.start, range.end).filter(
      (occurrence) =>
        occurrence.dateKey >= range.start &&
        occurrence.dateKey <= range.end &&
        occurrence.block.isCompleted &&
        !occurrence.block.isAllDay &&
        occurrence.block.type !== 'protected' &&
        !occurrence.block.excludedFromFocusScore,
    );
    for (const occurrence of occurrences) {
      addGoalMinutes(occurrence.block.goalId, Math.max(0, occurrence.endMinutes - occurrence.startMinutes));
    }
  }
  const totalGoalMinutes = [...goalMinutes.values()].reduce((sum, entry) => sum + entry.minutes, 0);
  const whereTimeWent: StatsGoalTime[] = [...goalMinutes.values()]
    .map((entry) => ({
      ...entry,
      share: totalGoalMinutes === 0 ? 0 : entry.minutes / totalGoalMinutes,
    }))
    .sort((a, b) => b.minutes - a.minutes || a.goalName.localeCompare(b.goalName));

  const archivedGoalIds = new Set(input.goals.filter((goal) => goal.archived).map((goal) => goal.id));
  const completedTasks = input.tasks.filter(
    (task) =>
      !task.isHabit &&
      task.completedAt !== null &&
      daySet.has(dateKeyOfTimestamp(task.completedAt)),
  ).length;
  const openTasks = input.tasks.filter((task) => !task.isHabit && task.completedAt === null).length;

  const sevenDays = lastSevenDays(input.todayKey);
  const habits: StatsHabit[] = input.tasks
    .filter((task) => task.isHabit && (!task.goalId || !archivedGoalIds.has(task.goalId)))
    .sort((a, b) => a.order - b.order || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
    .map((task) => {
      const goal = task.goalId ? goalById.get(task.goalId) : undefined;
      const completions = days.filter((day) => isTaskCompletedOn(task, day)).length;
      return {
        taskId: task.id,
        title: task.title,
        goalId: task.goalId,
        color: goal?.color ?? null,
        completedToday: isTaskCompletedOn(task, input.todayKey),
        completions,
        consistency: days.length === 0 ? 0 : completions / days.length,
        last7: sevenDays.map((day) => isTaskCompletedOn(task, day)),
      };
    });

  return {
    period: input.period,
    range,
    coachRead,
    focusedMinutes: Math.round(focusedMs / 60_000),
    focusSessions: endedSessions.length,
    focusScore,
    focusQuality: qualityCount === 0 ? null : Math.round(qualitySum / qualityCount),
    completedTasks,
    openTasks,
    whereTimeWent,
    habits,
    daily,
  };
}
