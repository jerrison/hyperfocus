import { Check, Pause, Play, Timer } from 'lucide-react';
import {
  expandBlocks,
  focusHistory,
  focusQualityCopy,
  formatDurationMs,
  resumeLabel,
  sortFocusSessions,
  stackTasks,
  toDateKey,
  type BlockOccurrence,
  type Task,
} from '@superfocus/core';
import {
  useBlocks,
  useFocusSessions,
  useFocusSettings,
  useGoals,
  useReminderSettings,
  useTasks,
} from '../data/queries';
import { useFocus, useFocusClock } from '../focus/FocusContext';
import { cn } from '../lib/cn';
import { formatShortDate } from '../lib/format';
import { BlockingCard } from '../components/focus/BlockingCard';
import { FocusSessionCard } from '../components/focus/FocusSessionCard';
import { MusicControls } from '../components/focus/MusicControls';
import { TopThingCard } from '../components/focus/TopThingCard';
import { PomodoroControls } from '../components/focus/PomodoroControls';
import { ToggleRow } from '../components/ui/ToggleRow';

const REMINDER_LEADS: readonly { value: number; label: string }[] = [
  { value: 0, label: 'At start time' },
  { value: 60, label: '1 minute before' },
  { value: 120, label: '2 minutes before' },
  { value: 300, label: '5 minutes before' },
  { value: 600, label: '10 minutes before' },
];

function timeLabel(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

export function FocusPage() {
  const { snapshot, command } = useFocus();
  const clock = useFocusClock();
  const sessions = useFocusSessions().data ?? [];
  const blocks = useBlocks().data ?? [];
  const tasks = useTasks().data ?? [];
  const goals = useGoals().data ?? [];
  const focusSettings = useFocusSettings().data;
  const reminderSettings = useReminderSettings().data;

  const todayKey = toDateKey(new Date());
  const history = focusHistory(sessions, todayKey);
  const running = snapshot.status !== 'idle';
  const paused = snapshot.status === 'paused';
  const resume = resumeLabel(snapshot);

  const archivedGoalIds = new Set(goals.filter((goal) => goal.archived).map((goal) => goal.id));
  const todayBlocks = expandBlocks([...blocks], todayKey, todayKey).filter(
    (occurrence) =>
      !occurrence.block.isCompleted &&
      !occurrence.block.isAllDay &&
      occurrence.block.type !== 'protected' &&
      (!occurrence.block.goalId || !archivedGoalIds.has(occurrence.block.goalId)),
  );
  const plannedTasks = stackTasks(tasks, todayKey).filter(
    (task) => !task.goalId || !archivedGoalIds.has(task.goalId),
  );
  const plannedTaskIds = new Set(plannedTasks.map((task) => task.id));
  const blockTaskIds = new Set(todayBlocks.map((occurrence) => occurrence.block.taskId).filter(Boolean));
  const openTasks = tasks
    .filter(
      (task) =>
        task.completedAt === null &&
        !task.isHabit &&
        !plannedTaskIds.has(task.id) &&
        !blockTaskIds.has(task.id) &&
        (!task.goalId || !archivedGoalIds.has(task.goalId)),
    )
    .sort((a, b) => a.order - b.order || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  const endedSessions = sortFocusSessions(sessions).filter(
    (session) => session.status === 'ended' && session.endedAt !== null,
  );
  const todaySessions = endedSessions.filter((session) => toDateKey(new Date(session.endedAt as string)) === todayKey);
  const todayScored = todaySessions.filter((session) => session.focusQuality !== null);
  const todayAverageQuality =
    todayScored.length > 0
      ? Math.round(todayScored.reduce((sum, session) => sum + (session.focusQuality ?? 0), 0) / todayScored.length)
      : null;

  const startBlock = (occurrence: BlockOccurrence) => {
    void command({ type: 'startBlock', blockId: occurrence.block.id, occurrenceDate: occurrence.dateKey });
  };
  const startTask = (task: Task) => {
    void command({ type: 'startTask', taskId: task.id });
  };

  return (
    <section
      aria-label="Focus"
      className="flex min-w-0 flex-1 flex-col overflow-y-auto rounded-xl border border-border bg-card p-6"
    >
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-5">
        <header className="flex flex-wrap items-end justify-between gap-3">
          <div className="space-y-1">
            <span className="inline-flex size-10 items-center justify-center rounded-xl bg-muted text-foreground">
              <Timer className="size-5" aria-hidden="true" />
            </span>
            <h1 className="text-display font-semibold tracking-tight">Focus</h1>
            <p className="text-sm text-muted-foreground">
              Start a focus session, keep a break rhythm, and review your focus quality.
            </p>
          </div>
          <div className="flex items-center gap-4 rounded-xl border border-border bg-surface-1 px-4 py-3">
            <div>
              <p className="text-caption text-muted-foreground">Finished today</p>
              <p className="text-heading font-semibold tabular-nums text-foreground">
                {formatDurationMs(history.todayMs)}
              </p>
            </div>
            <div>
              <p className="text-caption text-muted-foreground">Sessions</p>
              <p className="text-heading font-semibold tabular-nums text-foreground">{history.todaySessions}</p>
            </div>
            <div>
              <p className="text-caption text-muted-foreground">Avg quality</p>
              <p className="text-heading font-semibold tabular-nums text-foreground">
                {todayAverageQuality === null ? '—' : `${todayAverageQuality}%`}
              </p>
            </div>
          </div>
        </header>

        {running ? (
          <div className="flex flex-col gap-3">
            <FocusSessionCard />
            <div className="flex flex-wrap items-center gap-2">
              {paused ? (
                <button
                  type="button"
                  onClick={() => void command({ type: 'resume' })}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-primary px-3 text-caption font-medium text-primary-foreground hover:bg-primary-hover"
                >
                  <Play className="size-3.5" aria-hidden="true" />
                  {resume}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void command({ type: 'pause' })}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-card px-3 text-caption font-medium text-foreground hover:bg-hover"
                >
                  <Pause className="size-3.5" aria-hidden="true" />
                  Pause
                </button>
              )}
              <button
                type="button"
                onClick={() => void command({ type: 'finish', origin: 'main' })}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-card px-3 text-caption font-medium text-foreground hover:bg-hover"
              >
                <Check className="size-3.5" aria-hidden="true" />
                Finish focus
              </button>
              <span className="text-caption text-muted-foreground" aria-label="Focus clock">
                {clock.isBreak ? `Break · ${clock.clock}` : clock.clock}
              </span>
            </div>
          </div>
        ) : null}

        <div className="grid gap-4 lg:grid-cols-2">
          <section aria-label="Start focus" className="flex flex-col gap-3 rounded-xl border border-border bg-surface-1 p-4">
            <h2 className="text-body font-semibold text-foreground">Start focus</h2>
            {running ? (
              <p className="text-caption text-muted-foreground">
                A focus session is in progress. Finish it to start another.
              </p>
            ) : null}

            <div className="flex flex-col gap-1.5">
              <h3 className="text-caption font-medium text-muted-foreground">Today&apos;s blocks</h3>
              {todayBlocks.length === 0 ? (
                <p className="text-caption text-muted-foreground">No blocks scheduled for today.</p>
              ) : (
                <ul className="flex flex-col gap-0.5" aria-label="Today's blocks">
                  {todayBlocks.map((occurrence) => (
                    <li key={`${occurrence.block.id}:${occurrence.dateKey}`} className="flex items-center gap-2 rounded-lg px-1.5 py-1 hover:bg-hover">
                      <span className="min-w-0 flex-1 truncate text-body text-foreground">
                        {occurrence.block.title}
                      </span>
                      <span className="shrink-0 text-caption text-muted-foreground">
                        {timeLabel(occurrence.startTime)} – {timeLabel(occurrence.endTime)}
                      </span>
                      <button
                        type="button"
                        aria-label={`Start focus on ${occurrence.block.title}`}
                        disabled={running}
                        onClick={() => startBlock(occurrence)}
                        className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border border-border bg-card px-2 text-caption font-medium text-foreground hover:bg-hover disabled:opacity-50"
                      >
                        <Play className="size-3" aria-hidden="true" />
                        Start focus
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="flex flex-col gap-1.5">
              <h3 className="text-caption font-medium text-muted-foreground">Planned tasks</h3>
              {plannedTasks.length === 0 ? (
                <p className="text-caption text-muted-foreground">No tasks planned for today.</p>
              ) : (
                <ul className="flex flex-col gap-0.5" aria-label="Planned tasks">
                  {plannedTasks.map((task) => (
                    <li key={task.id} className="flex items-center gap-2 rounded-lg px-1.5 py-1 hover:bg-hover">
                      <span className="min-w-0 flex-1 truncate text-body text-foreground">{task.title}</span>
                      <button
                        type="button"
                        aria-label={`Start focus on ${task.title}`}
                        disabled={running}
                        onClick={() => startTask(task)}
                        className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border border-border bg-card px-2 text-caption font-medium text-foreground hover:bg-hover disabled:opacity-50"
                      >
                        <Play className="size-3" aria-hidden="true" />
                        Start focus
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="flex flex-col gap-1.5">
              <h3 className="text-caption font-medium text-muted-foreground">Open tasks</h3>
              {openTasks.length === 0 ? (
                <p className="text-caption text-muted-foreground">No open tasks.</p>
              ) : (
                <ul className="flex max-h-48 flex-col gap-0.5 overflow-y-auto" aria-label="Open tasks">
                  {openTasks.map((task) => (
                    <li key={task.id} className="flex items-center gap-2 rounded-lg px-1.5 py-1 hover:bg-hover">
                      <span className="min-w-0 flex-1 truncate text-body text-foreground">{task.title}</span>
                      <button
                        type="button"
                        aria-label={`Start focus on ${task.title}`}
                        disabled={running}
                        onClick={() => startTask(task)}
                        className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border border-border bg-card px-2 text-caption font-medium text-foreground hover:bg-hover disabled:opacity-50"
                      >
                        <Play className="size-3" aria-hidden="true" />
                        Start focus
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>

          <div className="flex flex-col gap-4">
            <TopThingCard />
            <BlockingCard />
            <PomodoroControls />
            <MusicControls />
            <section aria-label="Focus settings" className="flex flex-col gap-1 rounded-xl border border-border bg-card p-4">
              <h2 className="text-body font-semibold text-foreground">Settings</h2>
              <ToggleRow
                label="Update block times after focus"
                checked={focusSettings?.updateBlockTimes ?? true}
                onCheckedChange={(value) => void command({ type: 'setUpdateBlockTimes', value })}
              />
              <ToggleRow
                label="Show floating timer when focus starts"
                checked={focusSettings?.autoShowWidget ?? true}
                onCheckedChange={() => void command({ type: 'toggleAutoShow' })}
              />
              <ToggleRow
                label="Minimise floating timer to bubble"
                checked={focusSettings?.widgetMini ?? true}
                onCheckedChange={() => void command({ type: 'toggleWidgetMini' })}
              />
              <ToggleRow
                label="Block reminders"
                checked={reminderSettings?.enabled ?? true}
                onCheckedChange={() => void command({ type: 'toggleBlockReminders' })}
              />
              <label className="flex items-center justify-between gap-3 rounded-lg px-2 py-1.5 text-body hover:bg-overlay-hover">
                <span>Remind me before a block</span>
                <select
                  aria-label="Reminder lead time"
                  value={reminderSettings?.leadSeconds ?? 120}
                  onChange={(event) => void command({ type: 'setReminderLead', leadSeconds: Number(event.target.value) })}
                  className="h-7 rounded-lg border border-border bg-card px-2 text-caption text-foreground outline-none focus-visible:border-focus"
                >
                  {REMINDER_LEADS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
            </section>
          </div>
        </div>

        <section aria-label="Focus history" className="flex flex-col gap-3 rounded-xl border border-border bg-surface-1 p-4">
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="text-body font-semibold text-foreground">Focus history</h2>
            <span className="text-caption text-muted-foreground">
              {history.totalSessions} {history.totalSessions === 1 ? 'session' : 'sessions'} ·{' '}
              {formatDurationMs(history.totalMs)} total
            </span>
          </div>

          <div className="flex flex-col gap-1.5" aria-label="Last 7 days">
            {history.days.map((day) => {
              const maxMs = Math.max(...history.days.map((item) => item.focusedMs), 1);
              return (
                <div key={day.dateKey} className="flex items-center gap-2 text-caption">
                  <span className="w-14 shrink-0 text-muted-foreground">{formatShortDate(day.dateKey)}</span>
                  <span className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-track">
                    <span
                      className="block h-full rounded-full bg-success-strong"
                      style={{ width: `${(day.focusedMs / maxMs) * 100}%` }}
                    />
                  </span>
                  <span className="w-16 shrink-0 text-right tabular-nums text-foreground">
                    {formatDurationMs(day.focusedMs)}
                  </span>
                </div>
              );
            })}
          </div>

          <div className="flex flex-col gap-1.5">
            <h3 className="text-caption font-medium text-muted-foreground">Today&apos;s sessions</h3>
            {todaySessions.length === 0 ? (
              <p className="text-caption text-muted-foreground">No finished sessions yet today.</p>
            ) : (
              <ul className="flex flex-col gap-1" aria-label="Today's sessions">
                {todaySessions.map((session) => (
                  <li
                    key={session.id}
                    className="flex flex-wrap items-center gap-2 rounded-lg border border-border-subtle bg-card px-2.5 py-1.5 text-caption"
                  >
                    <span className="min-w-0 flex-1 truncate text-body text-foreground">
                      {session.label ?? 'Focus session'}
                    </span>
                    <span className="text-muted-foreground">
                      {timeLabel(session.startedAt)} – {timeLabel(session.endedAt as string)}
                    </span>
                    <span className="tabular-nums text-foreground">
                      {formatDurationMs(session.actualFocusDurationMs ?? 0)}
                    </span>
                    {session.focusQuality !== null ? (
                      <span
                        className={cn(
                          'rounded-full px-2 py-0.5 text-[11px] font-medium',
                          session.focusQuality >= 70
                            ? 'bg-success-surface text-success-text'
                            : session.focusQuality >= 50
                              ? 'bg-warning-surface text-warning-text'
                              : 'bg-destructive-surface text-destructive-text',
                        )}
                        title={focusQualityCopy(session.focusQuality)}
                      >
                        {session.focusQuality}%
                      </span>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      </div>
    </section>
  );
}
