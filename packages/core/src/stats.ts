import { addDays, addMonths, dateKeyOfTimestamp, endOfMonth, endOfWeekOn, startOfMonth, startOfWeekOn, type WeekStart } from './date';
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
  return { start: todayKey, end: todayKey, label: 'No active season' };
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
  summaryCompletions: number;
  summaryConsistency: number;
  last7: boolean[];
  recent: boolean[];
}

export interface StatsDay {
  dateKey: DateKey;
  focusedMinutes: number;
  focusScore: number;
}

export interface StatsEnergy {
  energizing: number;
  draining: number;
  total: number;
}

export interface StatsSummary {
  period: StatsPeriod;
  range: StatsRange;
  coachRead: CoachRead;
  focusedMinutes: number;
  focusSessions: number;
  focusScore: number;
  previousFocusScore: number | null;
  focusScoreTrend: number | null;
  completedMinutes: number;
  plannedMinutes: number;
  focusQuality: number | null;
  focusQualitySessions: number;
  completedTasks: number;
  openTasks: number;
  whereTimeWent: StatsGoalTime[];
  habits: StatsHabit[];
  habitSummaryDays: number;
  energy: StatsEnergy;
  daily: StatsDay[];
  hasData: boolean;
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
  habitSummaryDays?: number;
}

function daysBetween(start: DateKey, end: DateKey): DateKey[] {
  const days: DateKey[] = [];
  let cursor = start;
  let guard = 0;
  while (cursor <= end && guard < 1000) {
    days.push(cursor);
    cursor = addDays(cursor, 1);
    guard += 1;
  }
  return days;
}

function lastSevenDays(todayKey: DateKey): DateKey[] {
  return Array.from({ length: 7 }, (_, index) => addDays(todayKey, index - 6));
}

function previousRangeOf(period: StatsPeriod, range: StatsRange): { start: DateKey; end: DateKey } {
  if (period === 'today') {
    const yesterday = addDays(range.start, -1);
    return { start: yesterday, end: yesterday };
  }
  if (period === 'week') {
    return { start: addDays(range.start, -7), end: addDays(range.end, -7) };
  }
  if (period === 'month') {
    const previousMonth = addMonths(range.start, -1);
    return { start: startOfMonth(previousMonth), end: endOfMonth(previousMonth) };
  }
  const length = daysBetween(range.start, range.end).length;
  const end = addDays(range.start, -1);
  return { start: addDays(end, -(length - 1)), end };
}

function focusScoreForDays(
  days: readonly DateKey[],
  blocks: readonly Block[],
  tasks: readonly Task[],
): { completedMinutes: number; totalMinutes: number } {
  let completedMinutes = 0;
  let totalMinutes = 0;
  for (const dateKey of days) {
    const score = computeFocusScore({ dateKey, blocks: [...blocks], tasks: [...tasks] });
    completedMinutes += score.detail.completedMinutes;
    totalMinutes += score.detail.totalMinutes;
  }
  return { completedMinutes, totalMinutes };
}

export function computeStats(input: ComputeStatsInput): StatsSummary {
  const weekStartsOn = input.weekStartsOn ?? 'monday';
  const now = input.now ?? new Date();
  const range = statsRange(input.period, input.todayKey, weekStartsOn, input.season);
  const hasRange = input.period !== 'season' || input.season !== null;
  const days = hasRange ? daysBetween(range.start, range.end) : [];
  const daySet = new Set(days);
  const habitSummaryDays = Math.max(1, Math.round(input.habitSummaryDays ?? 7));
  const recentDays = Array.from({ length: habitSummaryDays }, (_, index) =>
    addDays(input.todayKey, index - (habitSummaryDays - 1)),
  );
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
  const previousRange = previousRangeOf(input.period, range);
  const previous = focusScoreForDays(daysBetween(previousRange.start, previousRange.end), input.blocks, input.tasks);
  const previousFocusScore =
    previous.totalMinutes === 0
      ? null
      : Math.max(0, Math.min(100, Math.round((previous.completedMinutes / previous.totalMinutes) * 100)));
  const focusScoreTrend = previousFocusScore === null || totalMinutes === 0 ? null : focusScore - previousFocusScore;

  const energy: StatsEnergy = { energizing: 0, draining: 0, total: 0 };
  const ratedSessionBlockIds = new Set<string>();
  for (const session of endedSessions) {
    if (session.energyRating === 'energizing') {
      energy.energizing += 1;
      if (session.blockId) ratedSessionBlockIds.add(session.blockId);
    } else if (session.energyRating === 'draining') {
      energy.draining += 1;
      if (session.blockId) ratedSessionBlockIds.add(session.blockId);
    }
  }
  const ratedOccurrences = hasRange
    ? expandBlocks([...input.blocks], range.start, range.end).filter(
        (occurrence) => occurrence.dateKey >= range.start && occurrence.dateKey <= range.end,
      )
    : [];
  const ratedBlockIds = new Set<string>();
  for (const occurrence of ratedOccurrences) {
    const ratedBlock = occurrence.block;
    if (!ratedBlock.energyRating || ratedSessionBlockIds.has(ratedBlock.id) || ratedBlockIds.has(ratedBlock.id)) continue;
    ratedBlockIds.add(ratedBlock.id);
    if (ratedBlock.energyRating === 'energizing') energy.energizing += 1;
    else if (ratedBlock.energyRating === 'draining') energy.draining += 1;
  }
  energy.total = energy.energizing + energy.draining;

  const goalMs = new Map<string, { goalId: string | null; goalName: string; color: string; ms: number }>();
  const addGoalMs = (goalId: GoalId | null, ms: number) => {
    if (ms <= 0) return;
    const goal = goalId ? goalById.get(goalId) : undefined;
    const key = goal?.id ?? 'none';
    const entry = goalMs.get(key) ?? {
      goalId: goal?.id ?? null,
      goalName: goal?.name ?? 'No goal',
      color: goal?.color ?? 'gray',
      ms: 0,
    };
    entry.ms += ms;
    goalMs.set(key, entry);
  };
  for (const session of endedSessions) {
    const block = session.blockId ? blockById.get(session.blockId) : undefined;
    const task = session.taskId ? taskById.get(session.taskId) : undefined;
    const goalId = block?.goalId ?? task?.goalId ?? null;
    addGoalMs(goalId, session.actualFocusDurationMs ?? 0);
  }
  if (hasRange && goalMs.size === 0) {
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
      const task = occurrence.block.taskId ? taskById.get(occurrence.block.taskId) : undefined;
      addGoalMs(
        occurrence.block.goalId ?? task?.goalId ?? null,
        Math.max(0, occurrence.endMinutes - occurrence.startMinutes) * 60_000,
      );
    }
  }
  const goalMinutes = [...goalMs.values()].map((entry) => ({
    goalId: entry.goalId,
    goalName: entry.goalName,
    color: entry.color,
    minutes: Math.round(entry.ms / 60_000),
  }));
  const totalGoalMinutes = goalMinutes.reduce((sum, entry) => sum + entry.minutes, 0);
  const whereTimeWent: StatsGoalTime[] = goalMinutes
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
  const elapsedDays = days.filter((day) => day <= input.todayKey);
  const habits: StatsHabit[] = input.tasks
    .filter((task) => task.isHabit && (!task.goalId || !archivedGoalIds.has(task.goalId)))
    .sort((a, b) => a.order - b.order || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
    .map((task) => {
      const goal = task.goalId ? goalById.get(task.goalId) : undefined;
      const completions = elapsedDays.filter((day) => isTaskCompletedOn(task, day)).length;
      const summaryCompletions = recentDays.filter((day) => isTaskCompletedOn(task, day)).length;
      return {
        taskId: task.id,
        title: task.title,
        goalId: task.goalId,
        color: goal?.color ?? null,
        completedToday: isTaskCompletedOn(task, input.todayKey),
        completions,
        consistency: elapsedDays.length === 0 ? 0 : completions / elapsedDays.length,
        summaryCompletions,
        summaryConsistency: recentDays.length === 0 ? 0 : summaryCompletions / recentDays.length,
        last7: sevenDays.map((day) => isTaskCompletedOn(task, day)),
        recent: recentDays.map((day) => isTaskCompletedOn(task, day)),
      };
    });

  const hasData =
    hasRange &&
    (focusedMs > 0 ||
      endedSessions.length > 0 ||
      whereTimeWent.length > 0 ||
      completedTasks > 0 ||
      habits.length > 0 ||
      totalMinutes > 0);

  return {
    period: input.period,
    range,
    coachRead,
    focusedMinutes: Math.round(focusedMs / 60_000),
    focusSessions: endedSessions.length,
    focusScore,
    previousFocusScore,
    focusScoreTrend,
    completedMinutes: Math.round(completedMinutes),
    plannedMinutes: Math.round(totalMinutes),
    focusQuality: qualityCount === 0 ? null : Math.round(qualitySum / qualityCount),
    focusQualitySessions: qualityCount,
    completedTasks,
    openTasks,
    whereTimeWent,
    habits,
    habitSummaryDays,
    energy,
    daily,
    hasData,
  };
}
