import { useMemo, useState } from 'react';
import { Check, ChevronLeft, Pause, Play, Plus, Shield } from 'lucide-react';
import {
  POMODORO_PRESETS,
  expandBlocks,
  formatClock,
  formatDurationMs,
  resumeLabel,
  stackTasks,
  toDateKey,
  type Block,
  type BlockOccurrence,
  type Goal,
  type Task,
} from '@superfocus/core';
import {
  useBlocks,
  useFocusSessions,
  useFocusSettings,
  useGoals,
  useMobileSettings,
  useTasks,
} from '../data/queries';
import { useFocus, useFocusClock } from '../focus/FocusContext';
import { cn } from '../lib/cn';
import { haptic } from './native';
import { resolveGoalColors } from '../lib/goalColors';
import { goalIcon, Icon } from '../lib/icons';
import { useResolvedTheme } from '../state/uiStore';
import { FocusRing } from '../components/focus/FocusRing';
import { formatClockTime, useNow } from './ui';

const EMPTY_BLOCKS: Block[] = [];
const EMPTY_TASKS: Task[] = [];
const EMPTY_GOALS: Goal[] = [];

export interface FocusScreenProps {
  onClose: () => void;
  onOpenBlocking: () => void;
}

export function FocusScreen({ onClose, onOpenBlocking }: FocusScreenProps) {
  const now = useNow(30_000);
  const todayKey = toDateKey(now);
  const { snapshot, command } = useFocus();
  const clock = useFocusClock();
  const blocks = useBlocks().data ?? EMPTY_BLOCKS;
  const tasks = useTasks().data ?? EMPTY_TASKS;
  const goals = useGoals().data ?? EMPTY_GOALS;
  const sessions = useFocusSessions().data ?? [];
  const focusSettings = useFocusSettings().data;
  const mobileSettings = useMobileSettings().data;
  const isDark = useResolvedTheme() === 'dark';
  const [subtaskTitle, setSubtaskTitle] = useState('');

  const running = snapshot.status !== 'idle';
  const paused = snapshot.status === 'paused';
  const goal = snapshot.currentTask?.goalColor
    ? goals.find((item) => item.color === snapshot.currentTask?.goalColor)
    : undefined;
  const colors = resolveGoalColors(snapshot.currentTask?.goalColor ?? goal?.color, isDark);
  const blockingCount = mobileSettings?.blocking.apps.length ?? 0;
  const blockingOn = Boolean(mobileSettings?.blocking.enabled && mobileSettings?.blocking.lockDuringFocus);

  const archivedGoalIds = useMemo(() => new Set(goals.filter((item) => item.archived).map((item) => item.id)), [goals]);
  const todayBlocks = useMemo(
    () =>
      expandBlocks(blocks, todayKey, todayKey).filter(
        (occurrence) =>
          occurrence.dateKey === todayKey &&
          !occurrence.block.isCompleted &&
          !occurrence.block.isAllDay &&
          occurrence.block.type !== 'protected' &&
          (!occurrence.block.goalId || !archivedGoalIds.has(occurrence.block.goalId)),
      ),
    [blocks, todayKey, archivedGoalIds],
  );
  const plannedTasks = useMemo(
    () => stackTasks(tasks, todayKey).filter((task) => !task.goalId || !archivedGoalIds.has(task.goalId)),
    [tasks, todayKey, archivedGoalIds],
  );
  const plannedIds = new Set(plannedTasks.map((task) => task.id));
  const blockTaskIds = new Set(todayBlocks.map((occurrence) => occurrence.block.taskId).filter(Boolean));
  const openTasks = tasks
    .filter(
      (task) =>
        task.completedAt === null &&
        !task.isHabit &&
        !plannedIds.has(task.id) &&
        !blockTaskIds.has(task.id) &&
        (!task.goalId || !archivedGoalIds.has(task.goalId)),
    )
    .sort((a, b) => a.order - b.order || a.createdAt.localeCompare(b.createdAt));

  const startBlock = (occurrence: BlockOccurrence) => {
    haptic();
    void command({ type: 'startBlock', blockId: occurrence.block.id, occurrenceDate: occurrence.dateKey });
  };
  const startTask = (task: Task) => {
    haptic();
    void command({ type: 'startTask', taskId: task.id });
  };

  const pomodoro = focusSettings?.pomodoro ?? { enabled: false, workMinutes: 25, breakMinutes: 5 };
  const selectPomodoro = (preset: { workMinutes: number; breakMinutes: number } | null) => {
    void command({
      type: 'setPomodoro',
      pref: preset
        ? { enabled: true, workMinutes: preset.workMinutes, breakMinutes: preset.breakMinutes }
        : { enabled: false, workMinutes: pomodoro.workMinutes, breakMinutes: pomodoro.breakMinutes },
    });
  };

  const todaySessions = sessions.filter(
    (session) => session.status === 'ended' && session.endedAt && toDateKey(new Date(session.endedAt)) === todayKey,
  );
  const todayMs = todaySessions.reduce((sum, session) => sum + (session.actualFocusDurationMs ?? 0), 0);

  if (running) {
    const title = snapshot.currentTask?.title ?? 'Focus session';
    const subtasks = snapshot.currentTask?.subtasks ?? [];
    const taskId = snapshot.currentTask?.id ?? null;
    const clockText = clock.isBreak ? `Break · ${clock.clock}` : clock.clock;
    return (
      <section aria-label="Focus session" className="flex h-full min-h-0 flex-1 flex-col bg-card">
        <header className="flex h-12 shrink-0 items-center justify-between gap-2 px-4">
          <button
            type="button"
            aria-label="Back"
            onClick={onClose}
            className="flex size-9 items-center justify-center rounded-full bg-secondary text-foreground"
          >
            <ChevronLeft className="size-5" aria-hidden="true" />
          </button>
          <h1 className="min-w-0 flex-1 truncate text-center text-body font-semibold text-foreground">{title}</h1>
          <button
            type="button"
            aria-label="App blocking"
            onClick={onOpenBlocking}
            className="flex size-9 items-center justify-center rounded-full bg-secondary text-foreground"
          >
            <Shield className="size-4" aria-hidden="true" />
          </button>
        </header>

        <div className="flex min-h-0 flex-1 flex-col items-center overflow-y-auto px-4 pb-6">
          <div className="mt-4 flex flex-col items-center">
            <FocusRing progress={clock.progress} size={220} stroke={10} color={colors.lineColor} label="Session progress">
              <div className="flex flex-col items-center gap-2">
                <span
                  className="flex size-12 items-center justify-center rounded-full"
                  style={{ backgroundColor: colors.eventColor, color: colors.textColor }}
                >
                  <Icon icon={goalIcon(goal?.icon ?? 'target')} size={24} />
                </span>
                <span className="text-caption font-medium text-muted-foreground">
                  {paused ? 'Paused' : clock.isBreak ? 'On break' : 'Focusing'}
                </span>
              </div>
            </FocusRing>
            <p className="mt-4 text-[2.5rem] leading-none font-semibold tracking-tight text-foreground tabular-nums" aria-label="Focus clock">
              {clockText}
            </p>
            {snapshot.pomodoro ? (
              <p className="mt-1.5 text-caption text-muted-foreground">Elapsed {formatClock(clock.elapsedMs)}</p>
            ) : null}
            {blockingOn ? (
              <button
                type="button"
                onClick={onOpenBlocking}
                className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-border bg-surface-1 px-3 py-1.5 text-caption text-foreground"
              >
                <Shield className="size-3.5" aria-hidden="true" />
                Distractions blocked · {blockingCount} {blockingCount === 1 ? 'app' : 'apps'}
              </button>
            ) : null}
          </div>

          <section aria-label="Subtasks" className="mt-6 w-full max-w-sm rounded-2xl border border-border bg-surface-1 p-3">
            <p className="text-caption font-medium tracking-wide text-muted-foreground uppercase">Subtasks</p>
            {subtasks.length === 0 ? (
              <p className="mt-1.5 text-caption text-muted-foreground">No subtasks for this session.</p>
            ) : (
              <ul className="mt-2 flex flex-col gap-1.5">
                {subtasks.map((subtask) => (
                  <li key={subtask.id} className="flex items-center gap-2.5">
                    <button
                      type="button"
                      aria-label={subtask.done ? `Reopen ${subtask.title}` : `Complete ${subtask.title}`}
                      aria-pressed={subtask.done}
                      onClick={() => void command({ type: 'toggleSubtask', subtaskId: subtask.id })}
                      className={cn(
                        'flex size-5 shrink-0 items-center justify-center rounded-full border',
                        subtask.done
                          ? 'border-primary bg-primary text-primary-foreground'
                          : 'border-border-strong bg-card text-transparent',
                      )}
                    >
                      <Check className="size-3" aria-hidden="true" />
                    </button>
                    <span className={cn('min-w-0 flex-1 text-body', subtask.done ? 'text-muted-foreground line-through' : 'text-foreground')}>
                      {subtask.title}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {taskId ? (
              <div className="mt-2 flex items-center gap-2">
                <input
                  aria-label="Add subtask"
                  value={subtaskTitle}
                  onChange={(event) => setSubtaskTitle(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && subtaskTitle.trim()) {
                      event.preventDefault();
                      void command({ type: 'addSubtask', taskId, title: subtaskTitle.trim() });
                      setSubtaskTitle('');
                    }
                  }}
                  placeholder="Add subtask…"
                  className="h-9 min-w-0 flex-1 rounded-lg border border-border bg-card px-2.5 text-body text-foreground outline-none"
                />
                <button
                  type="button"
                  aria-label="Add subtask"
                  disabled={!subtaskTitle.trim()}
                  onClick={() => {
                    void command({ type: 'addSubtask', taskId, title: subtaskTitle.trim() });
                    setSubtaskTitle('');
                  }}
                  className="flex size-9 items-center justify-center rounded-full bg-secondary text-foreground disabled:opacity-40"
                >
                  <Plus className="size-4" aria-hidden="true" />
                </button>
              </div>
            ) : null}
          </section>

          <div className="mt-6 flex w-full max-w-sm items-center gap-2">
            <button
              type="button"
              onClick={() => {
                haptic();
                void command({ type: 'finish', origin: 'main' });
              }}
              className="inline-flex h-14 flex-1 items-center justify-center gap-2 rounded-full border border-border bg-card text-body font-medium text-foreground"
            >
              <Check className="size-4" aria-hidden="true" />
              Complete
            </button>
            {paused ? (
              <button
                type="button"
                onClick={() => {
                haptic();
                void command({ type: 'resume' });
              }}
                className="inline-flex h-14 flex-1 items-center justify-center gap-2 rounded-full bg-primary text-body font-medium text-primary-foreground"
              >
                <Play className="size-4" aria-hidden="true" />
                {resumeLabel(snapshot)}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                haptic();
                void command({ type: 'pause' });
              }}
                className="inline-flex h-14 flex-1 items-center justify-center gap-2 rounded-full bg-primary text-body font-medium text-primary-foreground"
              >
                <Pause className="size-4" aria-hidden="true" />
                Pause
              </button>
            )}
          </div>
        </div>
      </section>
    );
  }

  return (
    <section aria-label="Start focus" className="flex h-full min-h-0 flex-1 flex-col bg-card">
      <header className="flex h-12 shrink-0 items-center justify-between gap-2 px-4">
        <button
          type="button"
          aria-label="Back"
          onClick={onClose}
          className="flex size-9 items-center justify-center rounded-full bg-secondary text-foreground"
        >
          <ChevronLeft className="size-5" aria-hidden="true" />
        </button>
        <h1 className="text-body font-semibold text-foreground">Start focus</h1>
        <button
          type="button"
          aria-label="App blocking"
          onClick={onOpenBlocking}
          className="flex size-9 items-center justify-center rounded-full bg-secondary text-foreground"
        >
          <Shield className="size-4" aria-hidden="true" />
        </button>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-24">
        <div className="flex flex-col gap-4">
          <div className="flex items-center justify-between rounded-xl border border-border bg-surface-1 px-3 py-2.5">
            <div>
              <p className="text-caption text-muted-foreground">Focused today</p>
              <p className="text-heading font-semibold tabular-nums text-foreground">{formatDurationMs(todayMs)}</p>
            </div>
            <div className="text-right">
              <p className="text-caption text-muted-foreground">Sessions</p>
              <p className="text-heading font-semibold tabular-nums text-foreground">{todaySessions.length}</p>
            </div>
          </div>

          <button
            type="button"
            onClick={onOpenBlocking}
            className="flex items-center gap-3 rounded-xl border border-border bg-card p-3 text-left"
          >
            <span className="flex size-9 items-center justify-center rounded-full bg-secondary text-foreground">
              <Shield className="size-4" aria-hidden="true" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-body font-medium text-foreground">App blocking</span>
              <span className="block text-caption text-muted-foreground">
                {blockingOn
                  ? `On during focus · ${blockingCount} ${blockingCount === 1 ? 'app' : 'apps'}`
                  : 'Off · choose distracting apps to block during focus'}
              </span>
            </span>
          </button>

          <section aria-label="Break rhythm" className="rounded-xl border border-border bg-card p-3">
            <p className="text-caption font-medium text-muted-foreground">Break rhythm</p>
            <div className="mt-2 flex flex-wrap gap-2">
              <button
                type="button"
                aria-pressed={!pomodoro.enabled}
                onClick={() => selectPomodoro(null)}
                className={cn(
                  'h-8 rounded-full px-3 text-caption font-medium',
                  !pomodoro.enabled ? 'bg-primary text-primary-foreground' : 'border border-border bg-card text-foreground',
                )}
              >
                Off
              </button>
              {POMODORO_PRESETS.map((preset) => {
                const active =
                  pomodoro.enabled && pomodoro.workMinutes === preset.workMinutes && pomodoro.breakMinutes === preset.breakMinutes;
                return (
                  <button
                    key={`${preset.workMinutes}/${preset.breakMinutes}`}
                    type="button"
                    aria-pressed={active}
                    onClick={() => selectPomodoro(preset)}
                    className={cn(
                      'h-8 rounded-full px-3 text-caption font-medium',
                      active ? 'bg-primary text-primary-foreground' : 'border border-border bg-card text-foreground',
                    )}
                  >
                    {preset.workMinutes}/{preset.breakMinutes}
                  </button>
                );
              })}
            </div>
          </section>

          <section aria-label="Today's blocks" className="flex flex-col gap-1.5">
            <h2 className="text-caption font-medium text-muted-foreground">Today&apos;s blocks</h2>
            {todayBlocks.length === 0 ? (
              <p className="text-caption text-muted-foreground">No blocks scheduled for today. Add a block from Calendar.</p>
            ) : (
              <ul className="flex flex-col gap-1.5">
                {todayBlocks.map((occurrence) => {
                  const occurrenceGoal = occurrence.block.goalId
                    ? goals.find((item) => item.id === occurrence.block.goalId)
                    : undefined;
                  const occurrenceColors = resolveGoalColors(occurrenceGoal?.color, isDark);
                  return (
                    <li key={`${occurrence.block.id}:${occurrence.dateKey}`} className="flex items-center gap-2 rounded-xl border border-border bg-card p-2.5">
                      <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: occurrenceColors.lineColor }} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-body text-foreground">{occurrence.block.title}</span>
                        <span className="block text-caption text-muted-foreground">
                          {formatClockTime(occurrence.startMinutes)} – {formatClockTime(occurrence.endMinutes)}
                        </span>
                      </span>
                      <button
                        type="button"
                        aria-label={`Start focus on ${occurrence.block.title}`}
                        onClick={() => startBlock(occurrence)}
                        className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full bg-primary px-3 text-caption font-medium text-primary-foreground"
                      >
                        <Play className="size-3" aria-hidden="true" />
                        Start
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section aria-label="Planned tasks" className="flex flex-col gap-1.5">
            <h2 className="text-caption font-medium text-muted-foreground">Planned tasks</h2>
            {plannedTasks.length === 0 ? (
              <p className="text-caption text-muted-foreground">No tasks planned for today. Add tasks to your Stack from Tasks.</p>
            ) : (
              <ul className="flex flex-col gap-1.5">
                {plannedTasks.map((task) => (
                  <li key={task.id} className="flex items-center gap-2 rounded-xl border border-border bg-card p-2.5">
                    <span className="min-w-0 flex-1 truncate text-body text-foreground">{task.title}</span>
                    <button
                      type="button"
                      aria-label={`Start focus on ${task.title}`}
                      onClick={() => startTask(task)}
                      className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full bg-primary px-3 text-caption font-medium text-primary-foreground"
                    >
                      <Play className="size-3" aria-hidden="true" />
                      Start
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section aria-label="Open tasks" className="flex flex-col gap-1.5">
            <h2 className="text-caption font-medium text-muted-foreground">Open tasks</h2>
            {openTasks.length === 0 ? (
              <p className="text-caption text-muted-foreground">No open tasks.</p>
            ) : (
              <ul className="flex flex-col gap-1.5">
                {openTasks.map((task) => (
                  <li key={task.id} className="flex items-center gap-2 rounded-xl border border-border bg-card p-2.5">
                    <span className="min-w-0 flex-1 truncate text-body text-foreground">{task.title}</span>
                    <button
                      type="button"
                      aria-label={`Start focus on ${task.title}`}
                      onClick={() => startTask(task)}
                      className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full border border-border bg-card px-3 text-caption font-medium text-foreground"
                    >
                      <Play className="size-3" aria-hidden="true" />
                      Start
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </section>
  );
}
