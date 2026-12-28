import { useMemo, useState } from 'react';
import { Check } from 'lucide-react';
import {
  STATS_PERIODS,
  activeSeason,
  computeStats,
  toDateKey,
  type Block,
  type FocusSession,
  type Goal,
  type GoalId,
  type Milestone,
  type Season,
  type StatsPeriod,
  type Task,
} from '@superfocus/core';
import {
  useAppSettings,
  useBlocks,
  useFocusSessions,
  useGoals,
  useMilestones,
  useSeasons,
  useTasks,
} from '../data/queries';
import { cn } from '../lib/cn';
import { resolveGoalColors } from '../lib/goalColors';
import { useResolvedTheme } from '../state/uiStore';
import { AvatarButton, EmptyState, formatFocusedTime, Segmented, useNow } from './ui';

const EMPTY_SEASONS: Season[] = [];
const EMPTY_GOALS: Goal[] = [];
const EMPTY_MILESTONES: Milestone[] = [];
const EMPTY_TASKS: Task[] = [];
const EMPTY_BLOCKS: Block[] = [];
const EMPTY_FOCUS_SESSIONS: FocusSession[] = [];

export interface StatsScreenProps {
  displayName: string;
  onOpenSettings: () => void;
}

export function StatsScreen({ displayName, onOpenSettings }: StatsScreenProps) {
  const now = useNow(60_000);
  const todayKey = toDateKey(now);
  const seasons = useSeasons().data ?? EMPTY_SEASONS;
  const goals = useGoals().data ?? EMPTY_GOALS;
  const milestones = useMilestones().data ?? EMPTY_MILESTONES;
  const tasks = useTasks().data ?? EMPTY_TASKS;
  const blocks = useBlocks().data ?? EMPTY_BLOCKS;
  const focusSessions = useFocusSessions().data ?? EMPTY_FOCUS_SESSIONS;
  const appSettings = useAppSettings().data;
  const isDark = useResolvedTheme() === 'dark';
  const [period, setPeriod] = useState<StatsPeriod>('week');

  const stats = useMemo(
    () =>
      computeStats({
        period,
        todayKey,
        now,
        weekStartsOn: appSettings?.time.weekStartsOn ?? 'monday',
        season: activeSeason(seasons),
        goals,
        milestones,
        tasks,
        blocks,
        focusSessions,
      }),
    [period, todayKey, now, appSettings?.time.weekStartsOn, seasons, goals, milestones, tasks, blocks, focusSessions],
  );

  const maxDayMinutes = Math.max(1, ...stats.daily.map((day) => day.focusedMinutes));
  const goalById = new Map(goals.map((goal) => [goal.id, goal]));

  return (
    <section aria-label="Stats" className="flex min-h-0 flex-1 flex-col bg-card">
      <div className="flex h-12 shrink-0 items-center justify-between gap-2 px-4">
        <AvatarButton name={displayName} onClick={onOpenSettings} />
        <h1 className="text-body font-semibold text-foreground">Stats</h1>
        <span className="w-8" />
      </div>

      <div className="shrink-0 px-4 pb-2">
        <Segmented
          options={STATS_PERIODS.map((item) => ({ value: item.id, label: item.label }))}
          value={period}
          onChange={setPeriod}
          ariaLabel="Stats period"
          className="w-full justify-between"
        />
        <p className="mt-1.5 text-caption text-muted-foreground">
          {stats.range.label} · {stats.range.start} → {stats.range.end}
        </p>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-24">
        <div className="flex flex-col gap-3">
          <section aria-label="Coach read" className="rounded-xl border border-border bg-surface-1 p-3.5">
            <div className="flex items-center gap-2">
              <h2 className="text-body font-semibold text-foreground">Coach read</h2>
              <span
                className={cn(
                  'ml-auto rounded-full px-2 py-0.5 text-caption font-medium',
                  stats.coachRead.status === 'on_track'
                    ? 'bg-success-surface text-success-text'
                    : stats.coachRead.status === 'needs_some_adjustments'
                      ? 'bg-warning-surface text-warning-text'
                      : 'bg-destructive-surface text-destructive-text',
                )}
              >
                {stats.coachRead.label}
              </span>
            </div>
            <p className="mt-1.5 text-caption text-muted-foreground">{stats.coachRead.summary}</p>
            {stats.coachRead.goalLines.length > 0 ? (
              <ul className="mt-2.5 flex flex-col gap-1.5">
                {stats.coachRead.goalLines.map((line) => (
                  <li key={line.goalId} className="flex items-center gap-2 text-caption">
                    <span
                      className={cn(
                        'size-2 rounded-full',
                        line.status === 'on_track'
                          ? 'bg-success-strong'
                          : line.status === 'needs_attention'
                            ? 'bg-warning-strong'
                            : 'bg-destructive',
                      )}
                    />
                    <span className="min-w-0 flex-1 truncate text-foreground">{line.goalName}</span>
                    <span className="text-muted-foreground">{line.progress}%</span>
                  </li>
                ))}
              </ul>
            ) : null}
          </section>

          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-xl border border-border bg-card p-3">
              <p className="text-caption text-muted-foreground">Focused time</p>
              <p className="mt-1 text-display font-semibold tabular-nums text-foreground">
                {formatFocusedTime(stats.focusedMinutes)}
              </p>
              <p className="text-caption text-muted-foreground">
                {stats.focusSessions} {stats.focusSessions === 1 ? 'session' : 'sessions'}
              </p>
            </div>
            <div className="rounded-xl border border-border bg-card p-3">
              <p className="text-caption text-muted-foreground">Focus score</p>
              <p className="mt-1 text-display font-semibold tabular-nums text-foreground">{stats.focusScore}%</p>
              <p className="text-caption text-muted-foreground">finished vs planned</p>
            </div>
            <div className="rounded-xl border border-border bg-card p-3">
              <p className="text-caption text-muted-foreground">Focus quality</p>
              <p className="mt-1 text-display font-semibold tabular-nums text-foreground">
                {stats.focusQuality === null ? '—' : `${stats.focusQuality}%`}
              </p>
              <p className="text-caption text-muted-foreground">average session</p>
            </div>
            <div className="rounded-xl border border-border bg-card p-3">
              <p className="text-caption text-muted-foreground">Tasks</p>
              <p className="mt-1 text-display font-semibold tabular-nums text-foreground">{stats.completedTasks}</p>
              <p className="text-caption text-muted-foreground">{stats.openTasks} open</p>
            </div>
          </div>

          <section aria-label="Where time went" className="rounded-xl border border-border bg-card p-3.5">
            <h2 className="text-body font-semibold text-foreground">Where time went</h2>
            {stats.whereTimeWent.length === 0 ? (
              <p className="mt-2 text-caption text-muted-foreground">No focused time or completed blocks in this period yet. Start a focus session from a block or task.</p>
            ) : (
              <ul className="mt-2.5 flex flex-col gap-2.5">
                {stats.whereTimeWent.map((entry) => {
                  const colors = resolveGoalColors(entry.color, isDark);
                  return (
                    <li key={entry.goalId ?? 'none'}>
                      <div className="flex items-center justify-between gap-2 text-caption">
                        <span className="min-w-0 flex-1 truncate font-medium text-foreground">{entry.goalName}</span>
                        <span className="shrink-0 text-muted-foreground tabular-nums">
                          {formatFocusedTime(entry.minutes)} · {Math.round(entry.share * 100)}%
                        </span>
                      </div>
                      <div className="mt-1 h-2 overflow-hidden rounded-full bg-secondary">
                        <div
                          className="h-full rounded-full"
                          style={{ width: `${Math.max(4, Math.round(entry.share * 100))}%`, backgroundColor: colors.lineColor }}
                        />
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section aria-label="Focus by day" className="rounded-xl border border-border bg-card p-3.5">
            <h2 className="text-body font-semibold text-foreground">Focus by day</h2>
            {stats.focusedMinutes === 0 ? (
              <p className="mt-2 text-caption text-muted-foreground">No focus sessions in this period yet. Start one from a block or task.</p>
            ) : (
              <div className="mt-3 flex h-24 items-end gap-1" aria-label="Daily focused minutes">
                {stats.daily.map((day) => (
                  <div key={day.dateKey} className="flex min-w-0 flex-1 flex-col items-center gap-1" title={`${day.dateKey}: ${day.focusedMinutes}m`}>
                    <div
                      role="img"
                      aria-label={`${day.dateKey}: ${day.focusedMinutes} focused minutes`}
                      className={cn('w-full rounded-t-sm', day.focusedMinutes > 0 ? 'bg-primary' : 'bg-secondary')}
                      style={{ height: `${Math.max(4, Math.round((day.focusedMinutes / maxDayMinutes) * 80))}px` }}
                    />
                  </div>
                ))}
              </div>
            )}
          </section>

          <section aria-label="Habits" className="rounded-xl border border-border bg-card p-3.5">
            <h2 className="text-body font-semibold text-foreground">Habits</h2>
            {stats.habits.length === 0 ? (
              <p className="mt-2 text-caption text-muted-foreground">Mark a task as a habit to track consistency here.</p>
            ) : (
              <ul className="mt-2.5 flex flex-col gap-3">
                {stats.habits.map((habit) => {
                  const goal = habit.goalId ? goalById.get(habit.goalId as GoalId) : undefined;
                  const colors = resolveGoalColors(goal?.color ?? habit.color, isDark);
                  return (
                    <li key={habit.taskId}>
                      <div className="flex items-center gap-2">
                        <span className="size-2 rounded-full" style={{ backgroundColor: colors.lineColor }} aria-hidden="true" />
                        <span className="min-w-0 flex-1 truncate text-body text-foreground">{habit.title}</span>
                        <span className="text-caption text-muted-foreground tabular-nums">
                          {Math.round(habit.consistency * 100)}%
                        </span>
                      </div>
                      <div className="mt-1.5 flex items-center gap-1.5 pl-4">
                        {habit.last7.map((done, index) => (
                          <span
                            key={index}
                            role="img"
                            aria-label={`${habit.title} day ${index + 1} of last 7: ${done ? 'done' : 'not done'}`}
                            className={cn(
                              'flex size-5 items-center justify-center rounded-full border',
                              done ? 'border-success-strong bg-success-strong text-white' : 'border-border bg-card text-transparent',
                            )}
                          >
                            <Check className="size-3" aria-hidden="true" />
                          </span>
                        ))}
                        <span className="ml-1 text-caption text-muted-foreground">
                          {habit.completedToday ? 'Done today' : 'Not done today'}
                        </span>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {stats.daily.length === 0 ? <EmptyState>No data for this period. Start a focus session or complete a block to see stats.</EmptyState> : null}
        </div>
      </div>
    </section>
  );
}
