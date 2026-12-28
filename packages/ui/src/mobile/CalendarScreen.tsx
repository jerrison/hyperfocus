import { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import {
  addDays,
  canCompleteTask,
  defaultCalendarSettings,
  expandBlocks,
  fromDateKey,
  isTaskCompletedOn,
  journalEntryDateKey,
  newBlockId,
  reorderStack,
  stackTasks,
  startOfWeekOn,
  timestampFor,
  toDateKey,
  type Block,
  type DateKey,
  type Goal,
  type GoalId,
  type JournalEntry,
  type Milestone,
  type Task,
} from '@superfocus/core';
import { format } from 'date-fns';
import { useAppSettings, useBlocks, useCalendarSettings, useGoals, useJournalEntries, useMilestones, useSaveBlock, useSaveMilestone, useSaveTask, useTasks } from '../data/queries';
import { setBlockOccurrenceCompleted, setTaskCompleted } from '../lib/blockActions';
import { layoutDayBlocks, shiftDate, visibleDates } from '../lib/calendar';
import { cn } from '../lib/cn';
import { resolveGoalColors } from '../lib/goalColors';
import { useResolvedTheme, useUiStore } from '../state/uiStore';
import { MonthGrid } from '../components/calendar/MonthGrid';
import { TimeGrid } from '../components/calendar/TimeGrid';
import type { AllDayItem, DayBlock } from '../components/calendar/types';
import { AvatarButton, dayHeading, formatClockTime, isoWeekLabel, monthHeading, useNow } from './ui';
import { haptic } from './native';

export type MobileCalendarView = 'day' | 'threeDays' | 'week' | 'month';

const VIEW_OPTIONS: readonly { value: MobileCalendarView; label: string }[] = [
  { value: 'day', label: 'Day' },
  { value: 'threeDays', label: '3 Days' },
  { value: 'week', label: 'Week' },
  { value: 'month', label: 'Month' },
];

const WEEKDAY_LETTERS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'] as const;
const WEEKDAY_LETTERS_SUNDAY = ['S', 'M', 'T', 'W', 'T', 'F', 'S'] as const;

const EMPTY_BLOCKS: Block[] = [];
const EMPTY_TASKS: Task[] = [];
const EMPTY_GOALS: Goal[] = [];
const EMPTY_MILESTONES: Milestone[] = [];
const EMPTY_JOURNAL: JournalEntry[] = [];

function dayDelta(from: DateKey, to: DateKey): number {
  const a = fromDateKey(from);
  const b = fromDateKey(to);
  return Math.round(
    (Date.UTC(b.getFullYear(), b.getMonth(), b.getDate()) - Date.UTC(a.getFullYear(), a.getMonth(), a.getDate())) / 86_400_000,
  );
}

export interface CalendarScreenProps {
  displayName: string;
  onOpenSettings: () => void;
  onOpenBlock: (blockId: string, occurrenceDate: DateKey) => void;
  onOpenTask: (taskId: string) => void;
  onOpenQuickAdd: () => void;
  onOpenJournalEntry: (entryId: string) => void;
}

export function CalendarScreen({
  displayName,
  onOpenSettings,
  onOpenBlock,
  onOpenTask,
  onOpenQuickAdd,
  onOpenJournalEntry,
}: CalendarScreenProps) {
  const now = useNow(30_000);
  const todayKey = toDateKey(now);
  const blocks = useBlocks().data ?? EMPTY_BLOCKS;
  const tasks = useTasks().data ?? EMPTY_TASKS;
  const goals = useGoals().data ?? EMPTY_GOALS;
  const milestones = useMilestones().data ?? EMPTY_MILESTONES;
  const journalEntries = useJournalEntries().data ?? EMPTY_JOURNAL;
  const settings = useCalendarSettings().data ?? defaultCalendarSettings;
  const appSettings = useAppSettings().data;
  const saveBlock = useSaveBlock();
  const saveTask = useSaveTask();
  const saveMilestone = useSaveMilestone();
  const currentDate = useUiStore((state) => state.currentDate);
  const setCurrentDate = useUiStore((state) => state.setCurrentDate);
  const selectedBlockId = useUiStore((state) => state.selectedBlockId);
  const selectedOccurrenceDate = useUiStore((state) => state.selectedOccurrenceDate);
  const selectBlock = useUiStore((state) => state.selectBlock);
  const clearSelection = useUiStore((state) => state.clearSelection);

  const [view, setView] = useState<MobileCalendarView>('day');
  const [viewMenuOpen, setViewMenuOpen] = useState(false);
  const weekStartsOn = appSettings?.time.weekStartsOn ?? 'monday';
  const isDark = useResolvedTheme() === 'dark';
  const clock24 = settings.timeFormat === '24h';

  const dates = useMemo(() => visibleDates(view, currentDate, weekStartsOn), [view, currentDate, weekStartsOn]);
  const rangeStart = dates[0] ?? currentDate;
  const rangeEnd = dates[dates.length - 1] ?? currentDate;
  const weekDays = useMemo(() => {
    const start = startOfWeekOn(currentDate, weekStartsOn);
    return Array.from({ length: 7 }, (_, index) => addDays(start, index));
  }, [currentDate, weekStartsOn]);
  const weekdayLetters = weekStartsOn === 'sunday' ? WEEKDAY_LETTERS_SUNDAY : WEEKDAY_LETTERS;

  const goalColors = useCallback(
    (goalId: GoalId | null) => {
      const goal = goalId ? goals.find((item) => item.id === goalId) : undefined;
      return resolveGoalColors(goal?.color, isDark);
    },
    [goals, isDark],
  );
  const archivedGoalIds = useMemo(() => new Set(goals.filter((goal) => goal.archived).map((goal) => goal.id)), [goals]);

  const occurrences = useMemo(() => expandBlocks(blocks, rangeStart, rangeEnd), [blocks, rangeStart, rangeEnd]);
  const minBlockMinutes = occurrences.reduce(
    (min, occurrence) => Math.min(min, occurrence.endMinutes - occurrence.startMinutes),
    Number.POSITIVE_INFINITY,
  );
  const hourHeight = Number.isFinite(minBlockMinutes)
    ? Math.max(96, Math.ceil((52 * 60) / Math.max(1, minBlockMinutes)))
    : 96;
  const filtered = useMemo(
    () =>
      occurrences.filter((occurrence) => {
        if (!settings.protectedTimeVisible && occurrence.block.type === 'protected') return false;
        if (occurrence.block.goalId && archivedGoalIds.has(occurrence.block.goalId)) return false;
        return true;
      }),
    [occurrences, settings.protectedTimeVisible, archivedGoalIds],
  );

  const blocksByDate = useMemo(() => {
    const map = new Map<DateKey, DayBlock[]>();
    for (const dateKey of dates) {
      const dayOccurrences = filtered.filter((occurrence) => occurrence.dateKey === dateKey && !occurrence.block.isAllDay);
      const layoutInputs = dayOccurrences
        .map((occurrence) => ({
          id: `${occurrence.block.id}:${occurrence.dateKey}`,
          start: Math.max(0, occurrence.startMinutes / 60),
          end: Math.min(24, occurrence.endMinutes / 60),
          isProtected: occurrence.block.type === 'protected',
        }))
        .filter((input) => input.end > input.start);
      const slots = layoutDayBlocks(layoutInputs);
      const items: DayBlock[] = [];
      for (const occurrence of dayOccurrences) {
        const slot = slots.get(`${occurrence.block.id}:${occurrence.dateKey}`);
        if (!slot) continue;
        items.push({
          occurrence,
          startHours: Math.max(0, occurrence.startMinutes / 60),
          endHours: Math.min(24, occurrence.endMinutes / 60),
          slot,
        });
      }
      map.set(dateKey, items);
    }
    return map;
  }, [dates, filtered]);

  const allDayByDate = useMemo(() => {
    const map = new Map<DateKey, AllDayItem[]>();
    for (const dateKey of dates) {
      const items: AllDayItem[] = [];
      for (const occurrence of filtered) {
        if (!occurrence.block.isAllDay) continue;
        const days = Math.max(1, Math.ceil(occurrence.endMinutes / 1440));
        if (dateKey >= occurrence.dateKey && dateKey <= addDays(occurrence.dateKey, days - 1)) {
          items.push({
            id: `${occurrence.block.id}:${occurrence.dateKey}`,
            kind: 'block',
            title: occurrence.block.title,
            goalId: occurrence.block.goalId,
            block: occurrence.block,
            occurrenceDate: occurrence.dateKey,
          });
        }
      }
      for (const task of tasks) {
        if (
          task.deadline === dateKey &&
          (task.completedAt === null || (task.isHabit && !isTaskCompletedOn(task, todayKey))) &&
          (!task.goalId || !archivedGoalIds.has(task.goalId))
        ) {
          items.push({ id: `deadline:${task.id}`, kind: 'deadline', title: task.title, goalId: task.goalId, task });
        }
      }
      for (const milestone of milestones) {
        if (milestone.dueDate === dateKey && milestone.completedAt === null && !archivedGoalIds.has(milestone.goalId)) {
          items.push({ id: `milestone:${milestone.id}`, kind: 'milestone', title: milestone.title, goalId: milestone.goalId, milestone });
        }
      }
      for (const entry of journalEntries) {
        if (!entry.showOnCalendar || journalEntryDateKey(entry) !== dateKey) continue;
        const firstLine = entry.body.split('\n').find((line) => line.trim().length > 0)?.trim() ?? 'Journal entry';
        items.push({
          id: `journal:${entry.id}`,
          kind: 'journal',
          title: entry.title?.trim() || firstLine.slice(0, 60),
          goalId: null,
          journal: entry,
        });
      }
      if (items.length > 0) map.set(dateKey, items);
    }
    return map;
  }, [dates, filtered, tasks, milestones, journalEntries, archivedGoalIds, todayKey]);

  const stackByDate = useMemo(() => {
    const map = new Map<DateKey, Task[]>();
    for (const dateKey of dates) {
      const scheduledTaskIds = new Set(
        expandBlocks(blocks, dateKey, addDays(dateKey, 60))
          .filter((occurrence) => !occurrence.block.isAllDay && occurrence.block.taskId !== null)
          .map((occurrence) => occurrence.block.taskId),
      );
      const items = stackTasks(tasks, dateKey).filter(
        (task) =>
          !scheduledTaskIds.has(task.id) &&
          (!task.goalId || !archivedGoalIds.has(task.goalId)),
      );
      if (items.length > 0) map.set(dateKey, items);
    }
    return map;
  }, [dates, tasks, blocks, archivedGoalIds]);

  const monthCounts = useMemo(() => {
    const map = new Map<DateKey, number>();
    for (const dateKey of dates) {
      let count = 0;
      for (const occurrence of filtered) {
        if (occurrence.dateKey === dateKey) count += 1;
        else if (occurrence.block.isAllDay) {
          const days = Math.max(1, Math.ceil(occurrence.endMinutes / 1440));
          if (dateKey >= occurrence.dateKey && dateKey <= addDays(occurrence.dateKey, days - 1)) count += 1;
        }
      }
      for (const entry of journalEntries) {
        if (entry.showOnCalendar && journalEntryDateKey(entry) === dateKey) count += 1;
      }
      map.set(dateKey, count);
    }
    return map;
  }, [dates, filtered, journalEntries]);

  const stackTasksForDay = stackByDate.get(currentDate) ?? [];
  const upcoming = useMemo(() => {
    if (currentDate !== todayKey) return null;
    const nowMinutes = now.getHours() * 60 + now.getMinutes();
    const next = filtered
      .filter(
        (occurrence) =>
          occurrence.dateKey === todayKey &&
          !occurrence.block.isAllDay &&
          !occurrence.block.isCompleted &&
          occurrence.block.type !== 'protected' &&
          occurrence.endMinutes > nowMinutes,
      )
      .sort((a, b) => a.startMinutes - b.startMinutes)[0];
    if (!next) return null;
    const minutesUntil = Math.max(0, next.startMinutes - nowMinutes);
    const label = minutesUntil < 1 ? 'NOW' : minutesUntil >= 60 ? `IN ${Math.floor(minutesUntil / 60)}H ${minutesUntil % 60}M` : `IN ${Math.round(minutesUntil)}M`;
    return { occurrence: next, label };
  }, [currentDate, todayKey, filtered, now]);

  useEffect(() => {
    if (!viewMenuOpen) return;
    const close = () => setViewMenuOpen(false);
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, [viewMenuOpen]);

  const goPrev = () => {
    setCurrentDate(shiftDate(view, currentDate, -1));
    clearSelection();
  };
  const goNext = () => {
    setCurrentDate(shiftDate(view, currentDate, 1));
    clearSelection();
  };
  const goToday = () => {
    setCurrentDate(todayKey);
    clearSelection();
  };

  const createBlock = (dateKey: DateKey, startMinutes: number) => {
    const start = Math.max(0, Math.min(1440 - 15, startMinutes));
    const end = Math.min(1440, start + 60);
    const block: Block = {
      id: newBlockId(),
      title: 'New block',
      notes: '',
      type: 'task',
      startTime: timestampFor(dateKey, start),
      endTime: timestampFor(dateKey, end),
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
      source: 'local',
      externalId: null,
    };
    saveBlock.mutate(block);
    selectBlock(block.id, dateKey);
  };

  const moveOccurrence = async (
    source: Block,
    sourceDate: DateKey,
    target: { dateKey: DateKey; startMinutes: number; endMinutes: number },
  ): Promise<Block> => {
    if (source.recurrence) {
      const series: Block = { ...source, recurrenceExceptions: [...new Set([...source.recurrenceExceptions, sourceDate])] };
      const single: Block = {
        ...source,
        id: newBlockId(),
        startTime: timestampFor(target.dateKey, target.startMinutes),
        endTime: timestampFor(target.dateKey, target.endMinutes),
        recurrence: null,
        recurrenceExceptions: [],
      };
      await saveBlock.mutateAsync(series);
      await saveBlock.mutateAsync(single);
      return single;
    }
    const updated: Block = {
      ...source,
      startTime: timestampFor(target.dateKey, target.startMinutes),
      endTime: timestampFor(target.dateKey, target.endMinutes),
    };
    await saveBlock.mutateAsync(updated);
    return updated;
  };

  const commitDrag = async (
    block: Block,
    occurrenceDate: DateKey,
    next: { dateKey: DateKey; startMinutes: number; endMinutes: number },
  ) => {
    const original = expandBlocks([block], occurrenceDate, occurrenceDate).find((occurrence) => occurrence.block.id === block.id);
    if (!original) return;
    if (block.type === 'protected' && settings.protectedTimeMovesBlocks) {
      const deltaMinutes = next.startMinutes - original.startMinutes;
      const deltaDays = dayDelta(occurrenceDate, next.dateKey);
      const contained = expandBlocks(blocks, occurrenceDate, occurrenceDate).filter(
        (occurrence) =>
          occurrence.block.id !== block.id &&
          occurrence.block.type !== 'protected' &&
          !occurrence.block.isAllDay &&
          occurrence.startMinutes >= original.startMinutes &&
          occurrence.endMinutes <= original.endMinutes,
      );
      for (const occurrence of contained) {
        await moveOccurrence(occurrence.block, occurrence.dateKey, {
          dateKey: addDays(occurrence.dateKey, deltaDays),
          startMinutes: occurrence.startMinutes + deltaMinutes,
          endMinutes: occurrence.endMinutes + deltaMinutes,
        });
      }
    }
    const moved = await moveOccurrence(block, occurrenceDate, next);
    selectBlock(moved.id, next.dateKey);
  };

  const toggleBlockComplete = async (block: Block, occurrenceDate: DateKey) => {
    const completed = !block.isCompleted;
    const updated = await setBlockOccurrenceCompleted(block, occurrenceDate, completed, saveBlock);
    haptic();
    if (updated.id !== block.id) selectBlock(updated.id, occurrenceDate);
    if (block.taskId) {
      const task = tasks.find((item) => item.id === block.taskId);
      if (task && canCompleteTask(task)) await setTaskCompleted(task, completed, saveTask, occurrenceDate);
    }
  };

  const toggleTaskComplete = (task: Task) => {
    if (!canCompleteTask(task)) return;
    const completed = task.isHabit ? !isTaskCompletedOn(task, currentDate) : task.completedAt === null;
    haptic();
    void setTaskCompleted(task, completed, saveTask, currentDate);
    for (const block of blocks) {
      if (block.taskId !== task.id) continue;
      if (block.recurrence) {
        void setBlockOccurrenceCompleted(block, currentDate, completed, saveBlock);
      } else {
        saveBlock.mutate({ ...block, isCompleted: completed });
      }
    }
  };

  const toggleMilestoneComplete = (milestone: Milestone) => {
    saveMilestone.mutate({ ...milestone, completedAt: milestone.completedAt ? null : new Date().toISOString() });
  };

  const moveStackTask = (task: Task, direction: 'up' | 'down') => {
    const next = reorderStack(tasks, task.id, direction, currentDate);
    for (const updated of next) {
      const original = tasks.find((item) => item.id === updated.id);
      if (original && original.plannedOrder !== updated.plannedOrder) saveTask.mutate(updated);
    }
  };

  const viewLabel = VIEW_OPTIONS.find((option) => option.value === view)?.label ?? 'Day';
  const dayStack = stackTasksForDay;

  return (
    <section aria-label="Calendar" className="relative flex min-h-0 flex-1 flex-col bg-card">
      <div className="flex h-12 shrink-0 items-center justify-between gap-2 px-4">
        <div className="flex items-center gap-2">
          <AvatarButton name={displayName} onClick={onOpenSettings} />
          <h1 className="text-body font-semibold text-foreground">{monthHeading(currentDate)}</h1>
        </div>
        <div className="relative">
          <button
            type="button"
            aria-label="Calendar view"
            aria-expanded={viewMenuOpen}
            onClick={(event) => {
              event.stopPropagation();
              setViewMenuOpen((open) => !open);
            }}
            className="inline-flex h-8 items-center gap-1 rounded-full bg-secondary px-3 text-caption font-medium text-foreground"
          >
            {viewLabel}
            <ChevronDown className="size-3.5" aria-hidden="true" />
          </button>
          {viewMenuOpen ? (
            <div
              role="menu"
              aria-label="Choose calendar view"
              className="absolute right-0 z-40 mt-1 w-32 overflow-hidden rounded-xl border border-border bg-popover p-1 shadow-lg"
              onPointerDown={(event) => event.stopPropagation()}
            >
              {VIEW_OPTIONS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  role="menuitemradio"
                  aria-checked={view === option.value}
                  onClick={() => {
                    setView(option.value);
                    setViewMenuOpen(false);
                  }}
                  className={cn(
                    'flex h-8 w-full items-center rounded-lg px-2.5 text-left text-caption',
                    view === option.value ? 'bg-selected font-medium text-foreground' : 'text-foreground hover:bg-hover',
                  )}
                >
                  {option.label}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      </div>

      <div className="grid shrink-0 grid-cols-7 gap-0.5 px-1 pb-1" aria-label="Week days">
        {weekDays.map((dateKey, index) => {
          const selected = dateKey === currentDate;
          const isToday = dateKey === todayKey;
          return (
            <button
              key={dateKey}
              type="button"
              aria-label={format(fromDateKey(dateKey), 'EEEE d MMMM')}
              aria-pressed={selected}
              onClick={() => {
                setCurrentDate(dateKey);
                clearSelection();
              }}
              className="flex flex-col items-center gap-1 py-1"
            >
              <span className="text-caption text-muted-foreground">{weekdayLetters[index]}</span>
              <span
                className={cn(
                  'flex size-7 items-center justify-center rounded-full text-body tabular-nums',
                  selected
                    ? 'bg-destructive font-semibold text-destructive-foreground'
                    : isToday
                      ? 'font-semibold text-destructive'
                      : 'text-foreground',
                )}
              >
                {Number(dateKey.slice(8, 10))}
              </span>
            </button>
          );
        })}
      </div>

      <div className="flex shrink-0 items-center gap-2 border-b border-border-subtle px-4 py-1.5">
        <span className="text-caption text-muted-foreground">{isoWeekLabel(currentDate)}</span>
        <span className="flex-1 text-center text-caption font-medium text-foreground">{dayHeading(currentDate)}</span>
        <div className="flex items-center gap-0.5">
          {currentDate !== todayKey ? (
            <button
              type="button"
              onClick={goToday}
              className="h-6 rounded-full border border-border px-2 text-micro font-medium text-foreground"
            >
              Today
            </button>
          ) : null}
          <button type="button" aria-label="Previous" onClick={goPrev} className="flex size-6 items-center justify-center rounded-full text-muted-foreground">
            <ChevronLeft className="size-4" aria-hidden="true" />
          </button>
          <button type="button" aria-label="Next" onClick={goNext} className="flex size-6 items-center justify-center rounded-full text-muted-foreground">
            <ChevronRight className="size-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      {upcoming ? (
        <button
          type="button"
          onClick={() => onOpenBlock(upcoming.occurrence.block.id, upcoming.occurrence.dateKey)}
          className="mx-3 mt-2 flex shrink-0 items-center gap-2 rounded-xl border border-border bg-surface-1 px-3 py-2 text-left"
        >
          <span className="flex size-7 items-center justify-center rounded-full bg-card text-caption font-semibold text-foreground">
            {formatClockTime(upcoming.occurrence.startMinutes, clock24).replace(':00', '')}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-micro font-medium tracking-wide text-muted-foreground uppercase">
              Up next · {upcoming.label}
            </span>
            <span className="block truncate text-caption font-medium text-foreground">{upcoming.occurrence.block.title}</span>
          </span>
        </button>
      ) : null}

      {view !== 'month' && dayStack.length > 0 ? (
        <div aria-label="Stack" className="flex shrink-0 items-center gap-2 overflow-x-auto px-3 py-2">
          <span className="shrink-0 text-micro font-medium tracking-wide text-muted-foreground uppercase">Stack</span>
          {dayStack.map((task, index) => {
            const goal = task.goalId ? goals.find((item) => item.id === task.goalId) : undefined;
            const colors = resolveGoalColors(goal?.color, isDark);
            const done = task.isHabit ? isTaskCompletedOn(task, currentDate) : task.completedAt !== null;
            return (
              <div
                key={task.id}
                className="flex shrink-0 items-center gap-2 rounded-full border border-border bg-card py-1 pr-1 pl-2"
              >
                <button
                  type="button"
                  aria-label={done ? `Reopen ${task.title}` : `Complete ${task.title}`}
                  onClick={() => toggleTaskComplete(task)}
                  className={cn(
                    'flex size-4 items-center justify-center rounded-full border text-micro',
                    done ? 'border-success-strong bg-success-strong text-white' : 'border-border-strong text-transparent',
                  )}
                >
                  ✓
                </button>
                <button type="button" onClick={() => onOpenTask(task.id)} className="max-w-32 truncate text-caption text-foreground">
                  {task.title}
                </button>
                <span className="size-1.5 rounded-full" style={{ backgroundColor: colors.lineColor }} aria-hidden="true" />
                <button
                  type="button"
                  aria-label={`Move ${task.title} earlier`}
                  disabled={index === 0}
                  onClick={() => moveStackTask(task, 'up')}
                  className="flex size-5 items-center justify-center rounded-full text-micro text-muted-foreground disabled:opacity-30"
                >
                  ‹
                </button>
                <button
                  type="button"
                  aria-label={`Move ${task.title} later`}
                  disabled={index === dayStack.length - 1}
                  onClick={() => moveStackTask(task, 'down')}
                  className="flex size-5 items-center justify-center rounded-full text-micro text-muted-foreground disabled:opacity-30"
                >
                  ›
                </button>
              </div>
            );
          })}
        </div>
      ) : null}

      <div className="sf-calendar-grid flex min-h-0 flex-1 flex-col">
        {view === 'month' ? (
          <MonthGrid
            dates={dates}
            currentDate={currentDate}
            todayKey={todayKey}
            countsByDate={monthCounts}
            weekStartsOn={weekStartsOn}
            onSelectDate={(dateKey) => {
              setCurrentDate(dateKey);
              setView('day');
              clearSelection();
            }}
          />
        ) : view === 'week' ? (
          <div aria-label="Week overview" className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-3 pt-2 pb-20">
            {weekDays.map((dateKey) => {
              const dayBlocks = blocksByDate.get(dateKey) ?? [];
              const dayAllDay = allDayByDate.get(dateKey) ?? [];
              const first = dayBlocks[0]?.occurrence;
              const isToday = dateKey === todayKey;
              const selected = dateKey === currentDate;
              const countParts: string[] = [];
              if (dayBlocks.length > 0) countParts.push(`${dayBlocks.length} block${dayBlocks.length === 1 ? '' : 's'}`);
              if (dayAllDay.length > 0) countParts.push(`${dayAllDay.length} all-day`);
              const summary = countParts.length > 0 ? countParts.join(' · ') : 'No blocks';
              const detail = first
                ? `${first.block.title} · ${formatClockTime(first.startMinutes, clock24)}`
                : (dayAllDay[0]?.title ?? '');
              return (
                <button
                  key={dateKey}
                  type="button"
                  aria-label={`Open ${format(fromDateKey(dateKey), 'EEEE d MMMM')}`}
                  onClick={() => {
                    setCurrentDate(dateKey);
                    setView('day');
                    clearSelection();
                  }}
                  className={cn(
                    'flex min-h-12 w-full shrink-0 items-center gap-3 rounded-xl border px-3 py-2 text-left',
                    selected ? 'border-destructive bg-selected' : 'border-border bg-card',
                  )}
                >
                  <span className="flex w-12 shrink-0 flex-col items-center">
                    <span className="text-micro text-muted-foreground uppercase">{format(fromDateKey(dateKey), 'EEE')}</span>
                    <span
                      className={cn(
                        'flex size-8 items-center justify-center rounded-full text-body tabular-nums',
                        isToday ? 'bg-destructive font-semibold text-destructive-foreground' : 'text-foreground',
                      )}
                    >
                      {Number(dateKey.slice(8, 10))}
                    </span>
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-caption font-medium text-foreground">{summary}</span>
                    {detail ? <span className="block truncate text-micro text-muted-foreground">{detail}</span> : null}
                  </span>
                  <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                </button>
              );
            })}
          </div>
        ) : (
          <TimeGrid
            dates={dates}
            view={view}
            blocksByDate={blocksByDate}
            allDayByDate={allDayByDate}
            stackByDate={new Map()}
            settings={{ ...settings, showRealityLane: false, hourHeight }}
            todayKey={todayKey}
            selectedBlockId={selectedBlockId}
            selectedOccurrenceDate={selectedOccurrenceDate}
            goalColors={goalColors}
            onSelectBlock={(blockId, occurrenceDate) => onOpenBlock(blockId, occurrenceDate)}
            onClearSelection={clearSelection}
            onCreateBlock={createBlock}
            onCommitDrag={(block, occurrenceDate, next) => void commitDrag(block, occurrenceDate, next)}
            onToggleBlockComplete={(block, occurrenceDate) => void toggleBlockComplete(block, occurrenceDate)}
            onToggleTaskComplete={toggleTaskComplete}
            showCompleteButton={false}
            onToggleMilestoneComplete={toggleMilestoneComplete}
            onSelectJournal={(entry) => onOpenJournalEntry(entry.id)}
            alwaysShowAllDay={false}
            timeColumnWidth={48}
            compact
          />
        )}
      </div>

      <button
        type="button"
        aria-label="Quick add"
        onClick={onOpenQuickAdd}
        className="absolute right-4 bottom-4 z-30 flex size-12 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lg"
      >
        <Plus className="size-5" aria-hidden="true" />
      </button>
    </section>
  );
}
