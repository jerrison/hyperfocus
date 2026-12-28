import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { format } from 'date-fns';
import { ChartColumnIcon, SlidersHorizontalIcon } from '@hugeicons/core-free-icons';
import { Check } from 'lucide-react';
import {
  STATS_PERIODS,
  activeSeason,
  computeStats,
  fromDateKey,
  toDateKey,
  type Block,
  type FocusSession,
  type Goal,
  type Milestone,
  type Season,
  type StatsDay,
  type StatsEnergy,
  type StatsPeriod,
  type StatsSummary,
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
import { formatDateRange, formatMinutes, formatShortDate } from '../lib/format';
import { resolveGoalColors } from '../lib/goalColors';
import { Icon } from '../lib/icons';
import { useResolvedTheme, useUiStore } from '../state/uiStore';
import { Popover, PopoverHeading } from '../components/ui/Popover';
import { ProgressBar } from '../components/ui/ProgressBar';

const EMPTY_SEASONS: Season[] = [];
const EMPTY_GOALS: Goal[] = [];
const EMPTY_MILESTONES: Milestone[] = [];
const EMPTY_TASKS: Task[] = [];
const EMPTY_BLOCKS: Block[] = [];
const EMPTY_FOCUS_SESSIONS: FocusSession[] = [];

const STATS_SECTIONS = [
  { id: 'coach-read', label: 'Coach read' },
  { id: 'focus-score', label: 'Focus score' },
  { id: 'focused-time', label: 'Focused time' },
  { id: 'focus-quality', label: 'Focus quality' },
  { id: 'tasks', label: 'Tasks' },
  { id: 'energy', label: 'Energy' },
  { id: 'where-time-went', label: 'Where time went' },
  { id: 'focus-by-day', label: 'Focus by day' },
  { id: 'habits', label: 'Habits' },
] as const;

type StatsSectionId = (typeof STATS_SECTIONS)[number]['id'];

const HABIT_SUMMARY_DAY_OPTIONS = [7, 14, 30] as const;

function trendLabel(period: StatsPeriod): string {
  if (period === 'today') return 'vs yesterday';
  if (period === 'week') return 'vs last week';
  if (period === 'month') return 'vs last month';
  return 'vs previous period';
}

function trendText(stats: StatsSummary, period: StatsPeriod): string {
  if (stats.plannedMinutes === 0) return 'No planned time in this period';
  const trend = stats.focusScoreTrend;
  if (trend === null) return 'No planned time in the previous period';
  if (trend === 0) return `No change ${trendLabel(period)}`;
  return `${trend > 0 ? '+' : ''}${trend} pts ${trendLabel(period)}`;
}

function scoreBarClass(score: number): string {
  if (score >= 70) return 'bg-success-strong';
  if (score >= 40) return 'bg-warning-strong';
  if (score > 0) return 'bg-destructive';
  return 'bg-secondary';
}

function axisFor(period: StatsPeriod): 'today' | 'week' | 'range' {
  if (period === 'today') return 'today';
  if (period === 'week') return 'week';
  return 'range';
}

interface ChartBucket {
  key: string;
  value: number;
  description: string;
  barClass: string;
}

function chartBuckets(days: StatsDay[], metric: 'focusScore' | 'focusedMinutes'): ChartBucket[] {
  const chunks: StatsDay[][] = [];
  if (days.length > 31) {
    for (let index = 0; index < days.length; index += 7) chunks.push(days.slice(index, index + 7));
  } else {
    for (const day of days) chunks.push([day]);
  }
  return chunks.map((chunk) => {
    const first = chunk[0]!;
    const last = chunk[chunk.length - 1]!;
    const value =
      metric === 'focusScore'
        ? Math.round(chunk.reduce((sum, day) => sum + day.focusScore, 0) / chunk.length)
        : chunk.reduce((sum, day) => sum + day.focusedMinutes, 0);
    const rangeLabel = first.dateKey === last.dateKey ? first.dateKey : `${first.dateKey} to ${last.dateKey}`;
    return {
      key: first.dateKey,
      value,
      description:
        metric === 'focusScore'
          ? `${rangeLabel}: ${value}% focus score`
          : `${rangeLabel}: ${value} focused minutes`,
      barClass:
        metric === 'focusScore' ? scoreBarClass(value) : value > 0 ? 'bg-primary' : 'bg-secondary',
    };
  });
}

function DailyBarChart({
  days,
  metric,
  ariaLabel,
  axis,
}: {
  days: StatsDay[];
  metric: 'focusScore' | 'focusedMinutes';
  ariaLabel: string;
  axis: 'today' | 'week' | 'range';
}) {
  const buckets = chartBuckets(days, metric);
  const max = metric === 'focusScore' ? 100 : Math.max(1, ...buckets.map((bucket) => bucket.value));
  const first = days[0];
  const middle = days[Math.floor(days.length / 2)];
  const last = days[days.length - 1];
  return (
    <div>
      <div role="group" aria-label={ariaLabel} className="flex h-24 items-end gap-1">
        {buckets.map((bucket) => {
          const height = Math.max(4, Math.round((bucket.value / max) * 88));
          return (
            <div key={bucket.key} className="flex h-full min-w-0 flex-1 items-end" title={bucket.description}>
              <div
                role="img"
                aria-label={bucket.description}
                className={cn('w-full rounded-t-sm', bucket.barClass)}
                style={{ height: `${height}px` }}
              />
            </div>
          );
        })}
      </div>
      {axis === 'week' ? (
        <div className="mt-1 flex gap-1" aria-hidden="true">
          {days.map((day) => (
            <span key={day.dateKey} className="min-w-0 flex-1 truncate text-center text-caption text-muted-foreground">
              {format(fromDateKey(day.dateKey), 'EEEEE')}
            </span>
          ))}
        </div>
      ) : axis === 'today' ? (
        <p className="mt-1 text-center text-caption text-muted-foreground">Today</p>
      ) : first && middle && last ? (
        <div className="mt-1 flex justify-between text-caption text-muted-foreground" aria-hidden="true">
          <span>{formatShortDate(first.dateKey)}</span>
          <span>{formatShortDate(middle.dateKey)}</span>
          <span>{formatShortDate(last.dateKey)}</span>
        </div>
      ) : null}
    </div>
  );
}

function MetricCard({ label, value, caption, children }: { label: string; value: string; caption: string; children?: ReactNode }) {
  return (
    <section aria-label={label} className="rounded-xl border border-border bg-surface-1 p-4">
      <p className="text-caption font-medium text-muted-foreground">{label}</p>
      <p className="mt-1 text-display font-semibold tabular-nums tracking-tight text-foreground">{value}</p>
      <p className="text-caption text-muted-foreground">{caption}</p>
      {children}
    </section>
  );
}

function CoachReadCard({ stats, className }: { stats: StatsSummary; className?: string }) {
  const read = stats.coachRead;
  return (
    <section aria-label="Coach read" className={cn('flex flex-col rounded-xl border border-border bg-surface-1 p-4', className)}>
      <div className="flex items-center gap-2">
        <h2 className="text-body font-semibold text-foreground">Coach read</h2>
        <span className="text-caption text-muted-foreground">This week</span>
        <span
          className={cn(
            'ml-auto whitespace-nowrap rounded-full px-2 py-0.5 text-caption font-medium',
            read.status === 'on_track'
              ? 'bg-success-surface text-success-text'
              : read.status === 'needs_some_adjustments'
                ? 'bg-warning-surface text-warning-text'
                : 'bg-destructive-surface text-destructive-text',
          )}
        >
          {read.label}
        </span>
      </div>
      <p className="mt-2 text-body text-muted-foreground">{read.summary}</p>
      {read.goalLines.length > 0 ? (
        <ul className="mt-3 flex flex-col gap-1.5" aria-label="Goal read">
          {read.goalLines.map((line) => (
            <li key={line.goalId} className="flex items-center gap-2 text-caption" title={line.text}>
              <span
                className={cn(
                  'size-2 shrink-0 rounded-full',
                  line.status === 'on_track'
                    ? 'bg-success-strong'
                    : line.status === 'needs_attention'
                      ? 'bg-warning-strong'
                      : 'bg-destructive',
                )}
                aria-hidden="true"
              />
              <span className="min-w-0 flex-1 truncate text-foreground">{line.goalName}</span>
              <span className="sr-only">{line.text}</span>
              <span className="shrink-0 text-muted-foreground tabular-nums">{line.progress}%</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-3 text-caption text-muted-foreground">Add a season goal to see how each goal is tracking.</p>
      )}
    </section>
  );
}

function FocusScoreCard({ stats, period }: { stats: StatsSummary; period: StatsPeriod }) {
  const trend = stats.focusScoreTrend;
  const trendClass =
    trend === null || trend === 0 ? 'text-muted-foreground' : trend > 0 ? 'text-success-text' : 'text-destructive-text';
  const aggregated = stats.daily.length > 31;
  return (
    <section aria-label="Focus score" className="flex flex-col rounded-xl border border-border bg-surface-1 p-4">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-body font-semibold text-foreground">Focus score</h2>
        <span className="text-caption text-muted-foreground">finished vs planned</span>
      </div>
      <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <p className="text-display font-semibold tabular-nums tracking-tight text-foreground">{stats.focusScore}%</p>
        <span className={cn('text-caption font-medium', trendClass)}>{trendText(stats, period)}</span>
      </div>
      <ProgressBar fraction={stats.focusScore / 100} className="mt-2" />
      <p className="mt-1.5 text-caption text-muted-foreground">
        {stats.plannedMinutes === 0
          ? 'No planned time in this period yet.'
          : `${formatMinutes(stats.completedMinutes)} of ${formatMinutes(stats.plannedMinutes)} planned minutes done`}
      </p>
      <div className="mt-3">
        <p className="text-caption font-medium text-muted-foreground">
          {aggregated ? 'Weekly focus score' : 'Daily focus score'}
        </p>
        <DailyBarChart
          days={stats.daily}
          metric="focusScore"
          ariaLabel={aggregated ? 'Weekly focus score' : 'Daily focus score'}
          axis={axisFor(period)}
        />
      </div>
    </section>
  );
}

function EnergyCard({ energy }: { energy: StatsEnergy }) {
  const share = energy.total === 0 ? 0 : Math.round((energy.energizing / energy.total) * 100);
  return (
    <section aria-label="Energy" className="rounded-xl border border-border bg-surface-1 p-4">
      <p className="text-caption font-medium text-muted-foreground">Energy</p>
      <p className="mt-1 text-display font-semibold tabular-nums tracking-tight text-foreground">
        {energy.total === 0 ? '—' : `${share}%`}
      </p>
      <p className="text-caption text-muted-foreground">
        {energy.total === 0 ? 'No ratings yet' : `energizing · ${energy.energizing} of ${energy.total} rated`}
      </p>
      {energy.total > 0 ? (
        <>
          <div className="mt-2 flex h-2 overflow-hidden rounded-full bg-secondary" aria-hidden="true">
            <div
              className="h-full bg-energy-energizing-line"
              style={{ width: `${(energy.energizing / energy.total) * 100}%` }}
            />
            <div
              className="h-full bg-energy-draining-line"
              style={{ width: `${(energy.draining / energy.total) * 100}%` }}
            />
          </div>
          <div className="mt-1.5 flex justify-between text-caption text-muted-foreground">
            <span>{energy.energizing} energizing</span>
            <span>{energy.draining} draining</span>
          </div>
        </>
      ) : null}
    </section>
  );
}

function WhereTimeWentCard({ stats, isDark }: { stats: StatsSummary; isDark: boolean }) {
  const totalMinutes = stats.whereTimeWent.reduce((sum, entry) => sum + entry.minutes, 0);
  return (
    <section aria-label="Where time went" className="rounded-xl border border-border bg-surface-1 p-4">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-body font-semibold text-foreground">Where time went</h2>
        {stats.whereTimeWent.length > 0 ? (
          <span className="text-caption text-muted-foreground tabular-nums">{formatMinutes(totalMinutes)} total</span>
        ) : null}
      </div>
      {stats.whereTimeWent.length === 0 ? (
        <p className="mt-2 text-caption text-muted-foreground">
          No focused time or completed blocks in this period yet. Start a focus session from a block or task.
        </p>
      ) : (
        <ul className="mt-3 flex flex-col gap-3">
          {stats.whereTimeWent.map((entry) => {
            const colors = resolveGoalColors(entry.color, isDark);
            return (
              <li key={entry.goalId ?? 'none'}>
                <div className="flex items-center justify-between gap-2 text-caption">
                  <span className="min-w-0 flex-1 truncate font-medium text-foreground">{entry.goalName}</span>
                  <span className="shrink-0 text-muted-foreground tabular-nums">
                    {formatMinutes(entry.minutes)} · {Math.round(entry.share * 100)}%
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
  );
}

function FocusByDayCard({ stats, period }: { stats: StatsSummary; period: StatsPeriod }) {
  const aggregated = stats.daily.length > 31;
  return (
    <section aria-label="Focus by day" className="rounded-xl border border-border bg-surface-1 p-4">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-body font-semibold text-foreground">Focus by day</h2>
        {stats.focusedMinutes > 0 ? (
          <span className="text-caption text-muted-foreground tabular-nums">
            {formatMinutes(stats.focusedMinutes)} focused{aggregated ? ' · weekly totals' : ''}
          </span>
        ) : null}
      </div>
      {stats.focusSessions === 0 ? (
        <p className="mt-2 text-caption text-muted-foreground">
          No focus sessions in this period yet. Start one from a block or task.
        </p>
      ) : (
        <div className="mt-3">
          <DailyBarChart
            days={stats.daily}
            metric="focusedMinutes"
            ariaLabel={aggregated ? 'Weekly focused minutes' : 'Daily focused minutes'}
            axis={axisFor(period)}
          />
        </div>
      )}
    </section>
  );
}

function HabitsCard({
  stats,
  isDark,
  habitSummaryDays,
  onHabitSummaryDaysChange,
}: {
  stats: StatsSummary;
  isDark: boolean;
  habitSummaryDays: number;
  onHabitSummaryDaysChange: (days: number) => void;
}) {
  return (
    <section aria-label="Habits" className="rounded-xl border border-border bg-surface-1 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-body font-semibold text-foreground">Habits</h2>
        {stats.habits.length > 0 ? (
          <label className="flex items-center gap-2 text-caption text-muted-foreground">
            <span>Show</span>
            <select
              aria-label="Habit summary days"
              value={habitSummaryDays}
              onChange={(event) => onHabitSummaryDaysChange(Number(event.target.value))}
              className="h-7 rounded-lg border border-border bg-card px-2 text-caption text-foreground outline-none focus-visible:border-focus"
            >
              {HABIT_SUMMARY_DAY_OPTIONS.map((days) => (
                <option key={days} value={days}>
                  Last {days} days
                </option>
              ))}
            </select>
          </label>
        ) : null}
      </div>
      {stats.habits.length === 0 ? (
        <p className="mt-2 text-caption text-muted-foreground">Mark a task as a habit to track consistency here.</p>
      ) : (
        <ul className="mt-3 grid gap-4 xl:grid-cols-2">
          {stats.habits.map((habit) => {
            const colors = resolveGoalColors(habit.color, isDark);
            return (
              <li key={habit.taskId}>
                <div className="flex items-center gap-2">
                  <span
                    className="size-2 shrink-0 rounded-full"
                    style={{ backgroundColor: colors.lineColor }}
                    aria-hidden="true"
                  />
                  <span className="min-w-0 flex-1 truncate text-body text-foreground">{habit.title}</span>
                  <span className="shrink-0 text-caption text-muted-foreground tabular-nums">
                    {habit.summaryCompletions} of {habit.recent.length} {habit.recent.length === 1 ? 'day' : 'days'} ·{' '}
                    {Math.round(habit.summaryConsistency * 100)}%
                  </span>
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-1 pl-4">
                  {habit.recent.map((done, index) => (
                    <span
                      key={index}
                      role="img"
                      aria-label={`${habit.title} day ${index + 1} of last ${habit.recent.length}: ${done ? 'done' : 'not done'}`}
                      className={cn(
                        'flex size-4 items-center justify-center rounded-full border',
                        done
                          ? 'border-success-strong bg-success-strong text-white'
                          : 'border-border bg-card text-transparent',
                      )}
                    >
                      <Check className="size-2.5" aria-hidden="true" />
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
  );
}

function EmptyPanel({
  icon,
  title,
  description,
  actions,
}: {
  icon?: ReactNode;
  title: string;
  description: string;
  actions?: ReactNode;
}) {
  return (
    <section className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border bg-surface-1 px-6 py-12 text-center">
      {icon ? (
        <span className="flex size-10 items-center justify-center rounded-xl bg-muted text-muted-foreground">{icon}</span>
      ) : null}
      <h2 className="text-heading font-semibold text-foreground">{title}</h2>
      <p className="max-w-md text-body text-muted-foreground">{description}</p>
      {actions ? <div className="mt-2 flex flex-wrap items-center justify-center gap-2">{actions}</div> : null}
    </section>
  );
}

export function StatsPage() {
  const navigate = useNavigate();
  const [now, setNow] = useState(() => new Date());
  const [period, setPeriod] = useState<StatsPeriod>('week');
  const seasons = useSeasons().data ?? EMPTY_SEASONS;
  const goals = useGoals().data ?? EMPTY_GOALS;
  const milestones = useMilestones().data ?? EMPTY_MILESTONES;
  const tasks = useTasks().data ?? EMPTY_TASKS;
  const blocks = useBlocks().data ?? EMPTY_BLOCKS;
  const focusSessions = useFocusSessions().data ?? EMPTY_FOCUS_SESSIONS;
  const appSettings = useAppSettings().data;
  const isDark = useResolvedTheme() === 'dark';
  const hiddenItems = useUiStore((state) => state.statsHiddenItems);
  const toggleStatsHiddenItem = useUiStore((state) => state.toggleStatsHiddenItem);
  const setStatsHiddenItems = useUiStore((state) => state.setStatsHiddenItems);
  const habitSummaryDays = useUiStore((state) => state.habitSummaryDays);
  const setHabitSummaryDays = useUiStore((state) => state.setHabitSummaryDays);

  useEffect(() => {
    const timer = setInterval(() => {
      const next = new Date();
      setNow((current) => (toDateKey(next) === toDateKey(current) ? current : next));
    }, 60_000);
    return () => clearInterval(timer);
  }, []);

  const todayKey = toDateKey(now);
  const season = activeSeason(seasons);
  const stats = useMemo(
    () =>
      computeStats({
        period,
        todayKey,
        now,
        weekStartsOn: appSettings?.time.weekStartsOn ?? 'monday',
        season,
        goals,
        milestones,
        tasks,
        blocks,
        focusSessions,
        habitSummaryDays,
      }),
    [
      period,
      todayKey,
      now,
      appSettings?.time.weekStartsOn,
      season,
      goals,
      milestones,
      tasks,
      blocks,
      focusSessions,
      habitSummaryDays,
    ],
  );

  const show = (id: StatsSectionId) => !hiddenItems.includes(id);
  const visibleSections = STATS_SECTIONS.filter((section) => show(section.id));
  const topRowVisible = show('coach-read') || show('focus-score');
  const metricsVisible = show('focused-time') || show('focus-quality') || show('tasks') || show('energy');
  const chartsVisible = show('where-time-went') || show('focus-by-day');

  return (
    <section
      aria-label="Stats"
      className="flex min-w-0 flex-1 flex-col overflow-hidden rounded-xl border border-border bg-card"
    >
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-border-subtle px-4 py-3">
        <div className="min-w-0">
          <h1 className="text-heading-lg font-semibold tracking-tight text-foreground">Stats</h1>
          <p className="text-caption text-muted-foreground" data-testid="stats-range">
            {period === 'season' && !season
              ? stats.range.label
              : `${stats.range.label} · ${formatDateRange(stats.range.start, stats.range.end)}`}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div role="group" aria-label="Stats period" className="inline-flex h-8 items-center rounded-full bg-secondary p-0.5">
            {STATS_PERIODS.map((item) => (
              <button
                key={item.id}
                type="button"
                aria-pressed={period === item.id}
                onClick={() => setPeriod(item.id)}
                className={cn(
                  'h-7 rounded-full px-3 text-body transition-colors',
                  period === item.id
                    ? 'bg-card font-medium text-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {item.label}
              </button>
            ))}
          </div>
          <Popover
            trigger={
              <button
                type="button"
                className="inline-flex h-8 items-center gap-1.5 rounded-full border border-border bg-card px-3 text-caption font-medium text-foreground transition-colors hover:bg-hover"
              >
                <Icon icon={SlidersHorizontalIcon} size={14} />
                Customize
              </button>
            }
          >
            <PopoverHeading>Show on Stats</PopoverHeading>
            <div className="flex flex-col gap-0.5 px-1 py-1">
              {STATS_SECTIONS.map((section) => (
                <label
                  key={section.id}
                  className="flex cursor-pointer items-center gap-2 rounded-lg px-1.5 py-1.5 text-body text-popover-foreground hover:bg-overlay-hover"
                >
                  <input
                    type="checkbox"
                    className="size-3.5 accent-primary"
                    checked={show(section.id)}
                    onChange={() => toggleStatsHiddenItem(section.id)}
                  />
                  <span>{section.label}</span>
                </label>
              ))}
            </div>
            {hiddenItems.length > 0 ? (
              <div className="mt-1 border-t border-border-subtle pt-1">
                <button
                  type="button"
                  onClick={() => setStatsHiddenItems([])}
                  className="w-full rounded-lg px-2 py-1.5 text-left text-caption font-medium text-muted-foreground transition-colors hover:bg-overlay-hover hover:text-foreground"
                >
                  Show all sections
                </button>
              </div>
            ) : null}
          </Popover>
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        <div className="mx-auto flex w-full max-w-5xl flex-col gap-4">
          {visibleSections.length === 0 ? (
            <EmptyPanel
              title="All stats sections are hidden"
              description="Use Customize to show the stats you want to see."
              actions={
                <button
                  type="button"
                  onClick={() => setStatsHiddenItems([])}
                  className="h-8 rounded-full bg-primary px-4 text-caption font-medium text-primary-foreground transition-colors hover:bg-primary-hover"
                >
                  Show all sections
                </button>
              }
            />
          ) : !stats.hasData ? (
            <EmptyPanel
              icon={<Icon icon={ChartColumnIcon} size={20} />}
              title="No stats for this period yet"
              description="Plan a season, add blocks or tasks, or start a focus session, and your stats will show up here."
              actions={
                <>
                  <button
                    type="button"
                    onClick={() => void navigate({ to: '/season' })}
                    className="h-8 rounded-full bg-primary px-4 text-caption font-medium text-primary-foreground transition-colors hover:bg-primary-hover"
                  >
                    Plan your season
                  </button>
                  <button
                    type="button"
                    onClick={() => void navigate({ to: '/focus' })}
                    className="h-8 rounded-full border border-border bg-card px-4 text-caption font-medium text-foreground transition-colors hover:bg-hover"
                  >
                    Start a focus session
                  </button>
                </>
              }
            />
          ) : (
            <>
              {topRowVisible ? (
                <div className="grid gap-4 lg:grid-cols-3">
                  {show('coach-read') ? <CoachReadCard stats={stats} className="lg:col-span-2" /> : null}
                  {show('focus-score') ? <FocusScoreCard stats={stats} period={period} /> : null}
                </div>
              ) : null}

              {metricsVisible ? (
                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                  {show('focused-time') ? (
                    <MetricCard
                      label="Focused time"
                      value={formatMinutes(stats.focusedMinutes)}
                      caption={`${stats.focusSessions} ${stats.focusSessions === 1 ? 'session' : 'sessions'}`}
                    />
                  ) : null}
                  {show('focus-quality') ? (
                    <MetricCard
                      label="Focus quality"
                      value={stats.focusQuality === null ? '—' : `${stats.focusQuality}%`}
                      caption={
                        stats.focusQualitySessions === 0
                          ? 'No scored sessions yet'
                          : `average of ${stats.focusQualitySessions} scored ${stats.focusQualitySessions === 1 ? 'session' : 'sessions'}`
                      }
                    />
                  ) : null}
                  {show('tasks') ? (
                    <MetricCard label="Tasks" value={String(stats.completedTasks)} caption={`${stats.openTasks} open`} />
                  ) : null}
                  {show('energy') ? <EnergyCard energy={stats.energy} /> : null}
                </div>
              ) : null}

              {chartsVisible ? (
                <div className="grid gap-4 lg:grid-cols-2">
                  {show('where-time-went') ? <WhereTimeWentCard stats={stats} isDark={isDark} /> : null}
                  {show('focus-by-day') ? <FocusByDayCard stats={stats} period={period} /> : null}
                </div>
              ) : null}

              {show('habits') ? (
                <HabitsCard
                  stats={stats}
                  isDark={isDark}
                  habitSummaryDays={habitSummaryDays}
                  onHabitSummaryDaysChange={setHabitSummaryDays}
                />
              ) : null}
            </>
          )}
        </div>
      </div>
    </section>
  );
}
