import { useCallback, useEffect, useMemo } from 'react';
import { useNavigate } from '@tanstack/react-router';
import {
  addDays,
  canCompleteTask,
  dateKeyOfTimestamp,
  isTaskCompletedOn,
  defaultCalendarSettings,
  expandBlocks,
  fromDateKey,
  journalEntryDateKey,
  newBlockId,
  timestampFor,
  toDateKey,
  type Block,
  type CalendarSettings,
  type DateKey,
  type Goal,
  type GoalId,
  type JournalEntry,
  type Milestone,
  type Task,
} from '@superfocus/core';
import {
  useAppSettings,
  useBlocks,
  useCalendarSettings,
  useGoals,
  useJournalEntries,
  useMilestones,
  useSaveBlock,
  useSaveCalendarSettings,
  useSaveMilestone,
  useSaveTask,
  useTasks,
} from '../../data/queries';
import { setBlockOccurrenceCompleted, setTaskCompleted } from '../../lib/blockActions';
import { layoutDayBlocks, shiftDate, visibleDates } from '../../lib/calendar';
import { resolveGoalColors } from '../../lib/goalColors';
import { useUiStore } from '../../state/uiStore';
import { CoachBar } from '../shell/CoachBar';
import { CalendarHeader } from './CalendarHeader';
import { MonthGrid } from './MonthGrid';
import { TimeGrid } from './TimeGrid';
import type { AllDayItem, DayBlock } from './types';

const EMPTY_BLOCKS: Block[] = [];
const EMPTY_TASKS: Task[] = [];
const EMPTY_GOALS: Goal[] = [];
const EMPTY_MILESTONES: Milestone[] = [];
const EMPTY_JOURNAL: JournalEntry[] = [];

function dayDelta(from: DateKey, to: DateKey): number {
  const a = fromDateKey(from);
  const b = fromDateKey(to);
  return Math.round(
    (Date.UTC(b.getFullYear(), b.getMonth(), b.getDate()) -
      Date.UTC(a.getFullYear(), a.getMonth(), a.getDate())) /
      86_400_000,
  );
}

export function CalendarPanel() {
  const navigate = useNavigate();
  const view = useUiStore((state) => state.view);
  const setView = useUiStore((state) => state.setView);
  const currentDate = useUiStore((state) => state.currentDate);
  const setCurrentDate = useUiStore((state) => state.setCurrentDate);
  const selectedGoalId = useUiStore((state) => state.selectedGoalId);
  const clearGoalFilter = useUiStore((state) => state.clearGoalFilter);
  const selectedBlockId = useUiStore((state) => state.selectedBlockId);
  const selectedOccurrenceDate = useUiStore((state) => state.selectedOccurrenceDate);
  const selectBlock = useUiStore((state) => state.selectBlock);
  const clearSelection = useUiStore((state) => state.clearSelection);
  const theme = useUiStore((state) => state.theme);
  const setJournalHighlightId = useUiStore((state) => state.setJournalHighlightId);

  const blocksQuery = useBlocks();
  const tasksQuery = useTasks();
  const goalsQuery = useGoals();
  const milestonesQuery = useMilestones();
  const journalQuery = useJournalEntries();
  const settingsQuery = useCalendarSettings();
  const appSettings = useAppSettings().data;
  const saveBlock = useSaveBlock();
  const saveTask = useSaveTask();
  const saveMilestone = useSaveMilestone();
  const saveSettings = useSaveCalendarSettings();

  const settings = settingsQuery.data ?? defaultCalendarSettings;
  const blocks = blocksQuery.data ?? EMPTY_BLOCKS;
  const tasks = tasksQuery.data ?? EMPTY_TASKS;
  const goals = goalsQuery.data ?? EMPTY_GOALS;
  const milestones = milestonesQuery.data ?? EMPTY_MILESTONES;
  const journalEntries = journalQuery.data ?? EMPTY_JOURNAL;
  const todayKey = toDateKey(new Date());
  const isDark = theme === 'dark';
  const weekStartsOn = appSettings?.time.weekStartsOn ?? 'monday';

  const dates = useMemo(() => visibleDates(view, currentDate, weekStartsOn), [view, currentDate, weekStartsOn]);
  const rangeStart = dates[0] ?? currentDate;
  const rangeEnd = dates[dates.length - 1] ?? currentDate;

  const goalColors = useCallback(
    (goalId: GoalId | null) => {
      const goal = goalId ? goals.find((item) => item.id === goalId) : undefined;
      return resolveGoalColors(goal?.color, isDark);
    },
    [goals, isDark],
  );

  const archivedGoalIds = useMemo(
    () => new Set(goals.filter((goal) => goal.archived).map((goal) => goal.id)),
    [goals],
  );

  const occurrences = useMemo(() => expandBlocks(blocks, rangeStart, rangeEnd), [blocks, rangeStart, rangeEnd]);

  const filtered = useMemo(
    () =>
      occurrences.filter((occurrence) => {
        if (!settings.protectedTimeVisible && occurrence.block.type === 'protected') return false;
        if (occurrence.block.goalId && archivedGoalIds.has(occurrence.block.goalId)) return false;
        if (selectedGoalId && occurrence.block.goalId !== selectedGoalId) return false;
        return true;
      }),
    [occurrences, settings.protectedTimeVisible, selectedGoalId, archivedGoalIds],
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
          (!task.goalId || !archivedGoalIds.has(task.goalId)) &&
          (!selectedGoalId || task.goalId === selectedGoalId)
        ) {
          items.push({
            id: `deadline:${task.id}`,
            kind: 'deadline',
            title: task.title,
            goalId: task.goalId,
            task,
          });
        }
      }
      for (const milestone of milestones) {
        if (
          milestone.dueDate === dateKey &&
          milestone.completedAt === null &&
          !archivedGoalIds.has(milestone.goalId) &&
          (!selectedGoalId || milestone.goalId === selectedGoalId)
        ) {
          items.push({
            id: `milestone:${milestone.id}`,
            kind: 'milestone',
            title: milestone.title,
            goalId: milestone.goalId,
            milestone,
          });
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
  }, [dates, filtered, tasks, milestones, journalEntries, selectedGoalId, archivedGoalIds, todayKey]);

  const stackByDate = useMemo(() => {
    const map = new Map<DateKey, Task[]>();
    for (const dateKey of dates) {
      const scheduledTaskIds = new Set(
        expandBlocks(blocks, dateKey, addDays(dateKey, 60))
          .filter((occurrence) => !occurrence.block.isAllDay && occurrence.block.taskId !== null)
          .map((occurrence) => occurrence.block.taskId),
      );
      const items = tasks
        .filter(
          (task) =>
            task.plannedFor === dateKey &&
            (task.completedAt === null || (task.isHabit && !isTaskCompletedOn(task, todayKey))) &&
            !scheduledTaskIds.has(task.id) &&
            (!task.goalId || !archivedGoalIds.has(task.goalId)) &&
            (!selectedGoalId || task.goalId === selectedGoalId),
        )
        .sort((a, b) => (a.plannedOrder ?? 0) - (b.plannedOrder ?? 0));
      if (items.length > 0) map.set(dateKey, items);
    }
    return map;
  }, [dates, tasks, blocks, selectedGoalId, archivedGoalIds, todayKey]);

  const monthCounts = useMemo(() => {
    const map = new Map<DateKey, number>();
    for (const dateKey of dates) {
      let count = 0;
      for (const occurrence of filtered) {
        if (occurrence.dateKey === dateKey) {
          count += 1;
        } else if (occurrence.block.isAllDay) {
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
      goalId: selectedGoalId,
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
      const series: Block = {
        ...source,
        recurrenceExceptions: [...new Set([...source.recurrenceExceptions, sourceDate])],
      };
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
    const original = expandBlocks([block], occurrenceDate, occurrenceDate).find(
      (occurrence) => occurrence.block.id === block.id,
    );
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
    if (updated.id !== block.id) selectBlock(updated.id, occurrenceDate);
    if (block.taskId) {
      const task = tasks.find((item) => item.id === block.taskId);
      if (task && canCompleteTask(task)) await setTaskCompleted(task, completed, saveTask);
    }
  };

  const toggleMilestoneComplete = (milestone: Milestone) => {
    saveMilestone.mutate({
      ...milestone,
      completedAt: milestone.completedAt ? null : new Date().toISOString(),
    });
  };

  const toggleTaskComplete = (task: Task) => {
    if (!canCompleteTask(task)) return;
    const completed = task.isHabit ? !isTaskCompletedOn(task, todayKey) : task.completedAt === null;
    void setTaskCompleted(task, completed, saveTask);
    for (const block of blocks) {
      if (block.taskId !== task.id) continue;
      if (block.recurrence) {
        void setBlockOccurrenceCompleted(block, dateKeyOfTimestamp(block.startTime), completed, saveBlock);
      } else {
        saveBlock.mutate({ ...block, isCompleted: completed });
      }
    }
  };

  const updateSettings = (next: CalendarSettings) => {
    saveSettings.mutate(next);
  };

  const selectDateFromMonth = (dateKey: DateKey) => {
    setCurrentDate(dateKey);
    setView('day');
    clearSelection();
  };

  const openJournalEntry = (entry: JournalEntry) => {
    setJournalHighlightId(entry.id);
    void navigate({ to: '/journal' });
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (document.querySelector('[data-radix-popper-content-wrapper]')) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      switch (event.key.toLowerCase()) {
        case 'd':
          setView('day');
          break;
        case 'w':
          setView('week');
          break;
        case 'm':
          setView('month');
          break;
        case 't':
          setCurrentDate(todayKey);
          break;
        case 'arrowleft':
          setCurrentDate(shiftDate(view, currentDate, -1));
          break;
        case 'arrowright':
          setCurrentDate(shiftDate(view, currentDate, 1));
          break;
        case 'escape':
          clearSelection();
          break;
        default:
          break;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [view, currentDate, todayKey, setView, setCurrentDate, clearSelection]);

  const selectedGoal = selectedGoalId ? goals.find((goal) => goal.id === selectedGoalId) : undefined;

  return (
    <section
      aria-label="Calendar"
      data-tour="calendar"
      className="flex min-w-0 flex-1 flex-col overflow-hidden rounded-xl border border-border bg-card"
    >
      <CalendarHeader
        view={view}
        currentDate={currentDate}
        showTodayButton={!dates.includes(todayKey)}
        settings={settings}
        weekStartsOn={weekStartsOn}
        onPrev={goPrev}
        onNext={goNext}
        onToday={goToday}
        onUpdateSettings={updateSettings}
      />
      {selectedGoal ? (
        <div className="flex h-8 shrink-0 items-center gap-2 border-b border-border-subtle px-3 text-caption text-muted-foreground">
          <span>
            Showing <span className="font-medium text-foreground">{selectedGoal.name}</span>
          </span>
          <button
            type="button"
            onClick={clearGoalFilter}
            className="rounded-full border border-border px-2 py-0.5 text-caption text-foreground transition-colors hover:bg-hover"
          >
            Clear filter
          </button>
        </div>
      ) : null}
      {view === 'month' ? (
        <MonthGrid
          dates={dates}
          currentDate={currentDate}
          todayKey={todayKey}
          countsByDate={monthCounts}
          weekStartsOn={weekStartsOn}
          onSelectDate={selectDateFromMonth}
        />
      ) : (
        <TimeGrid
          dates={dates}
          view={view}
          blocksByDate={blocksByDate}
          allDayByDate={allDayByDate}
          stackByDate={stackByDate}
          settings={settings}
          todayKey={todayKey}
          selectedBlockId={selectedBlockId}
          selectedOccurrenceDate={selectedOccurrenceDate}
          goalColors={goalColors}
          onSelectBlock={selectBlock}
          onClearSelection={clearSelection}
          onCreateBlock={createBlock}
          onCommitDrag={(block, occurrenceDate, next) => {
            void commitDrag(block, occurrenceDate, next);
          }}
          onToggleBlockComplete={(block, occurrenceDate) => {
            void toggleBlockComplete(block, occurrenceDate);
          }}
          onToggleTaskComplete={toggleTaskComplete}
          onToggleMilestoneComplete={toggleMilestoneComplete}
          onSelectJournal={openJournalEntry}
        />
      )}
      <CoachBar />
    </section>
  );
}
