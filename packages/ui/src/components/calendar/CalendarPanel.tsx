import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { toast } from 'sonner';
import {
  addDays,
  applyBlockAllDayMove,
  applyBlockEdit,
  applyBlockMove,
  applyContainedBlockMoves,
  blockFromAllDay,
  blockToAllDay,
  canCompleteTask,
  createBlock,
  dateKeyOfTimestamp,
  defaultCalendarSettings,
  expandBlocks,
  isOccurrenceVisible,
  isTaskBlock,
  isTaskCompletedOn,
  journalEntryDateKey,
  mergeBlockMutations,
  pasteBlockAt,
  timestampFor,
  toDateKey,
  type Block,
  type BlockId,
  type BlockMutation,
  type CalendarSettings,
  type DateKey,
  type Goal,
  type GoalId,
  type JournalEntry,
  type Milestone,
  type RealitySegment,
  type RecurrenceScope,
  type Task,
  type TaskId,
} from '@superfocus/core';
import {
  useAppSettings,
  useBlocks,
  useCalendarSettings,
  useGoals,
  useJournalEntries,
  useMilestones,
  useSaveCalendarSettings,
  useSaveMilestone,
  useTasks,
} from '../../data/queries';
import { isMacPlatform, useAppEnvironment } from '../../environment';
import { useFocus } from '../../focus/FocusContext';
import { layoutDayBlocks, shiftDate, visibleDates } from '../../lib/calendar';
import { resolveGoalColors } from '../../lib/goalColors';
import { useBlockEditing } from '../../lib/useBlockEditing';
import { realityLaneFor, trackingSinceFor, useTrackingInputs } from '../../lib/useRealityLane';
import { useResolvedTheme, useUiStore } from '../../state/uiStore';
import { CoachBar } from '../shell/CoachBar';
import { CalendarHeader } from './CalendarHeader';
import { ContextMenu, type ContextMenuItem, type ContextMenuState } from './ContextMenu';
import { MonthGrid } from './MonthGrid';
import { RecurrenceScopeDialog } from './RecurrenceScopeDialog';
import { TimeGrid, type DragCommitOptions } from './TimeGrid';
import type { AllDayItem, CalendarContextTarget, DayBlock } from './types';

const EMPTY_BLOCKS: Block[] = [];
const EMPTY_TASKS: Task[] = [];
const EMPTY_GOALS: Goal[] = [];
const EMPTY_MILESTONES: Milestone[] = [];
const EMPTY_JOURNAL: JournalEntry[] = [];

interface ScopePromptState {
  mode: 'edit' | 'delete' | 'move' | 'allDay';
  block: Block;
  occurrenceDate: DateKey;
  apply: (scope: RecurrenceScope) => Promise<void>;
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
  const selectTask = useUiStore((state) => state.selectTask);
  const setJournalHighlightId = useUiStore((state) => state.setJournalHighlightId);
  const setHoveredSlot = useUiStore((state) => state.setHoveredSlot);
  const setHoveredBlock = useUiStore((state) => state.setHoveredBlock);
  const setHoveredStackTaskId = useUiStore((state) => state.setHoveredStackTaskId);
  const blockClipboard = useUiStore((state) => state.blockClipboard);
  const copyBlock = useUiStore((state) => state.copyBlock);

  const blocksQuery = useBlocks();
  const tasksQuery = useTasks();
  const goalsQuery = useGoals();
  const milestonesQuery = useMilestones();
  const journalQuery = useJournalEntries();
  const settingsQuery = useCalendarSettings();
  const appSettings = useAppSettings().data;
  const saveMilestone = useSaveMilestone();
  const saveSettings = useSaveCalendarSettings();
  const editing = useBlockEditing();
  const { command } = useFocus();
  const { platform } = useAppEnvironment();
  const isMac = isMacPlatform(platform);
  const modLabel = isMac ? '⌘' : 'Ctrl+';
  const deleteLabel = isMac ? '⌫' : 'Del';

  const [menu, setMenu] = useState<ContextMenuState | null>(null);
  const [scopePrompt, setScopePrompt] = useState<ScopePromptState | null>(null);

  const settings = settingsQuery.data ?? defaultCalendarSettings;
  const trackingInputs = useTrackingInputs();
  const blocks = blocksQuery.data ?? EMPTY_BLOCKS;
  const tasks = tasksQuery.data ?? EMPTY_TASKS;
  const goals = goalsQuery.data ?? EMPTY_GOALS;
  const milestones = milestonesQuery.data ?? EMPTY_MILESTONES;
  const journalEntries = journalQuery.data ?? EMPTY_JOURNAL;
  const todayKey = toDateKey(new Date());
  const isDark = useResolvedTheme() === 'dark';
  const weekStartsOn = appSettings?.time.weekStartsOn ?? 'monday';

  const dates = useMemo(() => visibleDates(view, currentDate, weekStartsOn), [view, currentDate, weekStartsOn]);
  const rangeStart = dates[0] ?? currentDate;
  const rangeEnd = dates[dates.length - 1] ?? currentDate;

  const realityByDate = useMemo(() => {
    const map = new Map<DateKey, RealitySegment[]>();
    if (view !== 'day' || !settings.showRealityLane) return map;
    for (const dateKey of dates) {
      map.set(dateKey, realityLaneFor(trackingInputs, dateKey).segments);
    }
    return map;
  }, [view, settings.showRealityLane, dates, trackingInputs]);
  const realityTrackingSinceMs = useMemo(() => {
    if (view !== 'day' || !settings.showRealityLane || dates.length === 0) return null;
    const lane = realityLaneFor(trackingInputs, dates[0]!);
    return trackingSinceFor(trackingInputs, lane);
  }, [view, settings.showRealityLane, dates, trackingInputs]);

  useEffect(() => {
    setHoveredBlock(null);
    setHoveredSlot(null);
    setHoveredStackTaskId(null);
  }, [currentDate, view, setHoveredBlock, setHoveredSlot, setHoveredStackTaskId]);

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

  const taskById = useMemo(() => new Map(tasks.map((task) => [task.id, task])), [tasks]);
  const taskIdByBlockId = useMemo(() => new Map(blocks.map((block) => [block.id, block.taskId])), [blocks]);
  const taskIdForBlockId = useCallback(
    (blockId: BlockId): TaskId | null => taskIdByBlockId.get(blockId) ?? null,
    [taskIdByBlockId],
  );

  const occurrences = useMemo(() => expandBlocks(blocks, rangeStart, rangeEnd), [blocks, rangeStart, rangeEnd]);

  const filtered = useMemo(
    () =>
      occurrences.filter((occurrence) => {
        if (occurrence.block.goalId && archivedGoalIds.has(occurrence.block.goalId)) return false;
        if (selectedGoalId && occurrence.block.goalId !== selectedGoalId) return false;
        const task = occurrence.block.taskId ? (taskById.get(occurrence.block.taskId) ?? null) : null;
        return isOccurrenceVisible({
          block: occurrence.block,
          occurrenceDate: occurrence.dateKey,
          todayKey,
          settings: { ...settings, weekStartsOn },
          task,
        });
      }),
    [occurrences, settings, selectedGoalId, archivedGoalIds, todayKey, taskById, weekStartsOn],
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
        if (task.deadline !== dateKey) continue;
        if (task.goalId && archivedGoalIds.has(task.goalId)) continue;
        if (selectedGoalId && task.goalId !== selectedGoalId) continue;
        const completedOnDate = task.isHabit ? isTaskCompletedOn(task, dateKey) : task.completedAt !== null;
        const habitCompletedToday = task.isHabit && isTaskCompletedOn(task, todayKey);
        const finished = task.isHabit ? completedOnDate || habitCompletedToday : task.completedAt !== null;
        const completedToday = task.isHabit
          ? dateKey === todayKey && completedOnDate
          : task.completedAt !== null && dateKeyOfTimestamp(task.completedAt) === todayKey;
        if (finished && !settings.showAllFinishedTasks && !(completedToday && settings.showTasksFinishedToday)) continue;
        items.push({
          id: `deadline:${task.id}`,
          kind: 'deadline',
          title: task.title,
          goalId: task.goalId,
          task,
        });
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
  }, [
    dates,
    filtered,
    tasks,
    milestones,
    journalEntries,
    selectedGoalId,
    archivedGoalIds,
    todayKey,
    settings.showAllFinishedTasks,
    settings.showTasksFinishedToday,
  ]);

  const stackByDate = useMemo(() => {
    const map = new Map<DateKey, Task[]>();
    for (const dateKey of dates) {
      const scheduledTaskIds = settings.showScheduledTasks
        ? new Set(
            expandBlocks(blocks, dateKey, addDays(dateKey, 60))
              .filter((occurrence) => !occurrence.block.isAllDay && occurrence.block.taskId !== null)
              .map((occurrence) => occurrence.block.taskId),
          )
        : new Set<TaskId>();
      const items = tasks
        .filter((task) => {
          if (task.plannedFor !== dateKey) return false;
          const completedToday =
            task.completedAt !== null &&
            (task.isHabit
              ? dateKey === todayKey && isTaskCompletedOn(task, todayKey)
              : dateKeyOfTimestamp(task.completedAt) === todayKey);
          const visibleCompletion =
            task.completedAt === null ||
            (task.isHabit && !isTaskCompletedOn(task, todayKey)) ||
            settings.showAllFinishedTasks ||
            (completedToday && settings.showTasksFinishedToday);
          return (
            visibleCompletion &&
            !scheduledTaskIds.has(task.id) &&
            (!task.goalId || !archivedGoalIds.has(task.goalId)) &&
            (!selectedGoalId || task.goalId === selectedGoalId)
          );
        })
        .sort((a, b) => (a.plannedOrder ?? 0) - (b.plannedOrder ?? 0));
      if (items.length > 0) map.set(dateKey, items);
    }
    return map;
  }, [
    dates,
    tasks,
    blocks,
    selectedGoalId,
    archivedGoalIds,
    todayKey,
    settings.showAllFinishedTasks,
    settings.showTasksFinishedToday,
    settings.showScheduledTasks,
  ]);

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

  const requestScope = (
    mode: ScopePromptState['mode'],
    block: Block,
    occurrenceDate: DateKey,
    apply: (scope: RecurrenceScope) => Promise<void>,
  ): Promise<void> => {
    if (block.recurrence) {
      setScopePrompt({ mode, block, occurrenceDate, apply });
      return Promise.resolve();
    }
    return apply('occurrence');
  };

  const createBlockAt = async (dateKey: DateKey, startMinutes: number, allDay = false) => {
    const start = Math.max(0, Math.min(1440 - 15, startMinutes));
    const end = Math.min(1440, start + 60);
    const block = createBlock({
      title: 'New block',
      dateKey,
      startMinutes: allDay ? 0 : start,
      endMinutes: allDay ? 1440 : end,
      goalId: selectedGoalId,
      isAllDay: allDay,
    });
    const created = await editing.createBlock(block);
    selectBlock(created.id, dateKey);
  };

  const createRitual = async (kind: 'dailySync' | 'weeklySync', dateKey: DateKey, startMinutes: number) => {
    const block = await editing.createRitual(kind, dateKey, startMinutes);
    selectBlock(block.id, dateKey);
  };

  const createTaskWithDeadline = async (dateKey: DateKey) => {
    const task = await editing.createTaskWithDeadline(dateKey, { goalId: selectedGoalId });
    selectTask(task.id);
    void navigate({ to: '/tasks' });
  };

  const copySelected = (block: Block) => {
    copyBlock(block);
    toast(`Copied “${block.title}”`);
  };

  const pasteAt = async (dateKey: DateKey, startMinutes: number, allDay = false) => {
    if (!blockClipboard) return;
    if (allDay && !blockClipboard.isAllDay) {
      const copy = blockToAllDay(pasteBlockAt(blockClipboard, dateKey, 0), dateKey);
      await editing.applyMutations({ save: [copy], delete: [] }, 'Pasted block');
      selectBlock(copy.id, dateKey);
      return;
    }
    const pasted = await editing.pasteBlock(blockClipboard, dateKey, startMinutes);
    selectBlock(pasted.id, dateKey);
  };

  const duplicateNextDay = async (block: Block, occurrenceDate: DateKey) => {
    const copy = await editing.duplicateToNextDay(block, occurrenceDate);
    selectBlock(copy.id, addDays(occurrenceDate, 1));
  };

  const duplicateHere = async (block: Block, occurrenceDate: DateKey) => {
    const occurrence = expandBlocks([block], occurrenceDate, occurrenceDate).find(
      (item) => item.block.id === block.id,
    );
    const copy = await editing.duplicateBlockAt(block, {
      dateKey: occurrenceDate,
      startMinutes: occurrence?.startMinutes ?? 0,
      endMinutes: occurrence?.endMinutes ?? 60,
    });
    selectBlock(copy.id, occurrenceDate);
  };

  const pinTask = async (task: Task, dateKey: DateKey) => {
    const block = await editing.pinTask(task, dateKey);
    selectBlock(block.id, dateKey);
  };

  const unpin = async (block: Block, occurrenceDate: DateKey) => {
    clearSelection();
    await editing.unpinBlock(block, occurrenceDate);
  };

  const removeFromStack = async (task: Task) => {
    await editing.saveTask(task, { ...task, plannedFor: null, plannedOrder: null }, 'Removed task from the Stack');
  };

  const requestDelete = (block: Block, occurrenceDate: DateKey): Promise<void> => {
    return requestScope('delete', block, occurrenceDate, async (scope) => {
      const description =
        !block.recurrence || scope === 'series'
          ? 'Deleted block.'
          : scope === 'occurrence'
            ? 'Removed this occurrence.'
            : 'Removed this & following.';
      clearSelection();
      await editing.deleteBlock(block, occurrenceDate, scope, description);
    });
  };

  const allDayMutation = (
    block: Block,
    occurrenceDate: DateKey,
    targetDate: DateKey,
    scope: RecurrenceScope,
  ): BlockMutation => {
    if (!block.recurrence) {
      return { save: [blockToAllDay(block, targetDate)], delete: [] };
    }
    return applyBlockAllDayMove(block, occurrenceDate, targetDate, scope);
  };

  const commitDrag = async (
    block: Block,
    occurrenceDate: DateKey,
    next: { dateKey: DateKey; startMinutes: number; endMinutes: number },
    options?: DragCommitOptions,
  ) => {
    const original = expandBlocks([block], occurrenceDate, occurrenceDate).find(
      (occurrence) => occurrence.block.id === block.id,
    );
    if (!original) return;

    if (options?.subtaskTargetTaskId) {
      await editing.addAsSubtask(block, occurrenceDate, options.subtaskTargetTaskId);
      return;
    }
    if (options?.duplicate) {
      const copy = await editing.duplicateBlockAt(block, next);
      selectBlock(copy.id, next.dateKey);
      return;
    }

    requestScope('move', block, occurrenceDate, async (scope) => {
      const mutations: BlockMutation[] = [];
      if (block.type === 'protected' && settings.protectedTimeMovesBlocks) {
        mutations.push(applyContainedBlockMoves(blocks, block, occurrenceDate, next, scope));
      }
      const movedMutation = applyBlockMove(block, occurrenceDate, next, scope);
      const movedBlock = movedMutation.save.find((item) => item.id !== block.id) ?? movedMutation.save[0];
      mutations.push(movedMutation);
      const merged = mergeBlockMutations(...mutations);
      if (merged.save.length === 0 && merged.delete.length === 0) return;
      await editing.applyMutations(merged, 'Moved block');
      if (movedBlock) selectBlock(movedBlock.id, next.dateKey);
    });
  };

  const commitAllDay = async (
    block: Block,
    occurrenceDate: DateKey,
    targetDate: DateKey,
    options: DragCommitOptions,
  ) => {
    if (options.subtaskTargetTaskId) {
      await editing.addAsSubtask(block, occurrenceDate, options.subtaskTargetTaskId);
      return;
    }
    if (options.duplicate) {
      const copy = blockToAllDay(pasteBlockAt(block, targetDate, 0), targetDate);
      await editing.applyMutations({ save: [copy], delete: [] }, 'Duplicated block');
      selectBlock(copy.id, targetDate);
      return;
    }
    requestScope('allDay', block, occurrenceDate, async (scope) => {
      const mutation = allDayMutation(block, occurrenceDate, targetDate, scope);
      if (mutation.save.length === 0 && mutation.delete.length === 0) return;
      const moved = mutation.save.find((item) => item.id !== block.id) ?? mutation.save[0];
      await editing.applyMutations(mutation, 'Moved block to all-day');
      if (moved) selectBlock(moved.id, targetDate);
    });
  };

  const commitFromAllDay = async (
    block: Block,
    occurrenceDate: DateKey,
    targetDate: DateKey,
    startMinutes: number,
    durationMinutes: number,
    options: DragCommitOptions,
  ) => {
    if (options.subtaskTargetTaskId) {
      await editing.addAsSubtask(block, occurrenceDate, options.subtaskTargetTaskId);
      return;
    }
    if (options.duplicate) {
      const copy = blockFromAllDay(pasteBlockAt(block, targetDate, startMinutes), targetDate, startMinutes, durationMinutes);
      await editing.applyMutations({ save: [copy], delete: [] }, 'Duplicated block');
      selectBlock(copy.id, targetDate);
      return;
    }
    requestScope('allDay', block, occurrenceDate, async (scope) => {
      const start = Math.max(0, Math.min(1440 - 15, Math.round(startMinutes)));
      const end = Math.min(1440, start + Math.max(15, Math.round(durationMinutes)));
      const mutation = applyBlockEdit(
        block,
        occurrenceDate,
        {
          isAllDay: false,
          startTime: timestampFor(targetDate, start),
          endTime: timestampFor(targetDate, end),
        },
        scope,
      );
      if (mutation.save.length === 0 && mutation.delete.length === 0) return;
      const moved = mutation.save.find((item) => item.id !== block.id) ?? mutation.save[0];
      await editing.applyMutations(mutation, 'Moved block to calendar');
      if (moved) selectBlock(moved.id, targetDate);
    });
  };

  const toggleBlockComplete = async (block: Block, occurrenceDate: DateKey) => {
    const completed = !block.isCompleted;
    const task = block.taskId ? (taskById.get(block.taskId) ?? null) : null;
    const updated = await editing.completeBlock(block, occurrenceDate, completed, task);
    if (updated.id !== block.id) selectBlock(updated.id, occurrenceDate);
  };

  const toggleMilestoneComplete = (milestone: Milestone) => {
    saveMilestone.mutate({
      ...milestone,
      completedAt: milestone.completedAt ? null : new Date().toISOString(),
    });
  };

  const toggleTaskComplete = async (task: Task, dateKey: DateKey = todayKey) => {
    if (!canCompleteTask(task)) return;
    const completed = task.isHabit ? !isTaskCompletedOn(task, dateKey) : task.completedAt === null;
    await editing.toggleTaskComplete(task, completed, dateKey, blocks);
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

  const openMenu = (event: ReactMouseEvent, target: CalendarContextTarget) => {
    event.preventDefault();
    event.stopPropagation();
    const x = event.clientX;
    const y = event.clientY;
    let items: ContextMenuItem[] = [];
    if (target.kind === 'slot') {
      const startMinutes = target.allDay ? 9 * 60 : target.minutes;
      items = [
        {
          id: 'new-block',
          label: target.allDay ? 'New all-day block' : 'New block',
          onSelect: () => void createBlockAt(target.dateKey, startMinutes, target.allDay),
        },
        {
          id: 'new-task-deadline',
          label: 'New task with deadline',
          onSelect: () => void createTaskWithDeadline(target.dateKey),
        },
        {
          id: 'new-daily-sync',
          label: 'New daily sync',
          onSelect: () => void createRitual('dailySync', target.dateKey, startMinutes),
        },
        {
          id: 'new-weekly-sync',
          label: 'New weekly sync',
          onSelect: () => void createRitual('weeklySync', target.dateKey, startMinutes),
        },
      ];
      if (blockClipboard) {
        items.push({
          id: 'paste-block',
          label: 'Paste block',
          shortcut: `${modLabel}V`,
          onSelect: () =>
            void pasteAt(
              target.dateKey,
              target.allDay ? (blockClipboard.isAllDay ? 0 : 9 * 60) : target.minutes,
              target.allDay,
            ),
        });
      }
    } else if (target.kind === 'block') {
      const { block, occurrenceDate } = target;
      items = [
        { id: 'edit-block', label: 'Edit block', onSelect: () => selectBlock(block.id, occurrenceDate) },
        {
          id: 'duplicate-next-day',
          label: 'Duplicate to next day',
          shortcut: `${modLabel}D`,
          onSelect: () => void duplicateNextDay(block, occurrenceDate),
        },
        { id: 'copy-block', label: 'Copy block', shortcut: `${modLabel}C`, onSelect: () => copySelected(block) },
        { id: 'duplicate-block', label: 'Duplicate', onSelect: () => void duplicateHere(block, occurrenceDate) },
      ];
      if (isTaskBlock(block)) {
        items.push({
          id: 'unpin-block',
          label: 'Unpin to Stack',
          shortcut: 'U',
          onSelect: () => void unpin(block, occurrenceDate),
        });
      }
      items.push({
        id: 'delete-block',
        label: block.recurrence ? 'Delete repeating block…' : 'Delete block',
        shortcut: deleteLabel,
        destructive: true,
        onSelect: () => void requestDelete(block, occurrenceDate),
      });
    } else if (target.kind === 'deadline') {
      const { task, dateKey } = target;
      const completed = task.isHabit ? isTaskCompletedOn(task, dateKey) : task.completedAt !== null;
      items = [
        {
          id: 'complete-task',
          label: completed ? 'Reopen task' : 'Mark task done',
          shortcut: 'Enter',
          onSelect: () => void toggleTaskComplete(task, dateKey),
        },
        {
          id: 'open-task',
          label: 'Open task',
          onSelect: () => {
            selectTask(task.id);
            void navigate({ to: '/tasks' });
          },
        },
        { id: 'pin-task', label: 'Pin to calendar', shortcut: 'P', onSelect: () => void pinTask(task, dateKey) },
      ];
    } else {
      const task = target.task;
      const taskDate = task.plannedFor ?? todayKey;
      const completed = task.isHabit ? isTaskCompletedOn(task, taskDate) : task.completedAt !== null;
      items = [
        {
          id: 'pin-task',
          label: 'Pin to calendar',
          shortcut: 'P',
          disabled: completed,
          onSelect: () => void pinTask(task, task.plannedFor ?? currentDate),
        },
        {
          id: 'start-task',
          label: 'Start focus',
          shortcut: 'F',
          disabled: completed,
          onSelect: () => void command({ type: 'startTask', taskId: task.id }),
        },
        {
          id: 'complete-task',
          label: completed ? 'Reopen task' : 'Mark done',
          shortcut: 'Enter',
          onSelect: () => void toggleTaskComplete(task, task.plannedFor ?? todayKey),
        },
        {
          id: 'open-task',
          label: 'Open task',
          onSelect: () => {
            selectTask(task.id);
            void navigate({ to: '/tasks' });
          },
        },
        {
          id: 'remove-stack',
          label: 'Remove from Stack',
          shortcut: deleteLabel,
          destructive: true,
          onSelect: () => void removeFromStack(task),
        },
      ];
    }
    setMenu({ x, y, items });
  };

  const actionBusyRef = useRef(false);
  const runAction = (action: () => void | Promise<unknown>) => {
    if (actionBusyRef.current) return;
    const result = action();
    if (result && typeof (result as Promise<unknown>).then === 'function') {
      actionBusyRef.current = true;
      void (result as Promise<unknown>)
        .catch(() => undefined)
        .finally(() => {
          actionBusyRef.current = false;
        });
    }
  };

  const actionsRef = useRef({
    copySelected,
    duplicateNextDay,
    pasteAt,
    pinTask,
    removeFromStack,
    requestDelete,
    toggleBlockComplete,
    toggleTaskComplete,
    unpin,
    runAction,
  });
  actionsRef.current = {
    copySelected,
    duplicateNextDay,
    pasteAt,
    pinTask,
    removeFromStack,
    requestDelete,
    toggleBlockComplete,
    toggleTaskComplete,
    unpin,
    runAction,
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const actions = actionsRef.current;
      const uiState = useUiStore.getState();
      const selectedBlockId = uiState.selectedBlockId;
      const selectedOccurrenceDate = uiState.selectedOccurrenceDate;
      const hoveredBlock = uiState.hoveredBlock;
      const hoveredStackTaskId = uiState.hoveredStackTaskId;
      const hoveredSlot = uiState.hoveredSlot;
      const blockClipboard = uiState.blockClipboard;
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
      const targetElement = target && typeof target.closest === 'function' ? target : null;
      const interactive = targetElement?.closest(
        'button, a, [role="button"], [role="switch"], [role="menuitem"], [role="tab"], [role="checkbox"], [role="option"]',
      ) as HTMLElement | null;
      const calendarControl = !!targetElement?.closest('[data-stack-task-id]');
      const blockActivation = !!interactive && !calendarControl;
      if (event.repeat) return;
      if (document.querySelector('[data-radix-popper-content-wrapper]')) return;
      if (document.querySelector('[data-testid="context-menu"]')) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      const mod = event.metaKey || event.ctrlKey;
      if (mod && !event.altKey) {
        const key = event.key.toLowerCase();
        if (event.shiftKey) return;
        const selectedBlock = selectedBlockId ? (blocks.find((block) => block.id === selectedBlockId) ?? null) : null;
        if (key === 'c') {
          if (!selectedBlock) return;
          event.preventDefault();
          actions.copySelected(selectedBlock);
          return;
        }
        if (key === 'v') {
          if (!blockClipboard) return;
          event.preventDefault();
          const slot = hoveredSlot ?? { dateKey: currentDate, minutes: 9 * 60 };
          actions.runAction(() => actions.pasteAt(slot.dateKey, slot.minutes));
          return;
        }
        if (key === 'd') {
          if (!selectedBlock) return;
          event.preventDefault();
          const occurrenceDate = selectedOccurrenceDate ?? dateKeyOfTimestamp(selectedBlock.startTime);
          actions.runAction(() => actions.duplicateNextDay(selectedBlock, occurrenceDate));
          return;
        }
        return;
      }
      if (mod || event.altKey) return;

      const hoveredTask = hoveredStackTaskId ? (taskById.get(hoveredStackTaskId) ?? null) : null;
      if (hoveredTask) {
        const key = event.key.toLowerCase();
        const taskDate = hoveredTask.plannedFor ?? todayKey;
        const taskCompleted = hoveredTask.isHabit
          ? isTaskCompletedOn(hoveredTask, taskDate)
          : hoveredTask.completedAt !== null;
        if (key === 'p') {
          if (taskCompleted) return;
          event.preventDefault();
          actions.runAction(() => actions.pinTask(hoveredTask, hoveredTask.plannedFor ?? currentDate));
          return;
        }
        if (key === 'f') {
          if (taskCompleted) return;
          event.preventDefault();
          void command({ type: 'startTask', taskId: hoveredTask.id });
          return;
        }
        if (event.key === 'Enter') {
          if (blockActivation) return;
          event.preventDefault();
          actions.runAction(() => actions.toggleTaskComplete(hoveredTask, hoveredTask.plannedFor ?? todayKey));
          return;
        }
        if (event.key === 'Backspace' || event.key === 'Delete') {
          if (blockActivation) return;
          event.preventDefault();
          actions.runAction(() => actions.removeFromStack(hoveredTask));
          return;
        }
      }

      const hovered = hoveredBlock ? (blocks.find((block) => block.id === hoveredBlock.blockId) ?? null) : null;
      if (hovered && isTaskBlock(hovered) && event.key.toLowerCase() === 'u') {
        event.preventDefault();
        actions.runAction(() =>
          actions.unpin(hovered, hoveredBlock?.occurrenceDate ?? dateKeyOfTimestamp(hovered.startTime)),
        );
        return;
      }

      const selectedBlock = selectedBlockId ? (blocks.find((block) => block.id === selectedBlockId) ?? null) : null;
      if (selectedBlock) {
        const occurrenceDate = selectedOccurrenceDate ?? dateKeyOfTimestamp(selectedBlock.startTime);
        if (event.key === 'Enter') {
          if (blockActivation) return;
          event.preventDefault();
          actions.runAction(() => actions.toggleBlockComplete(selectedBlock, occurrenceDate));
          return;
        }
        if (event.key === 'Backspace' || event.key === 'Delete') {
          if (blockActivation) return;
          event.preventDefault();
          if (isTaskBlock(selectedBlock)) actions.runAction(() => actions.unpin(selectedBlock, occurrenceDate));
          else actions.runAction(() => actions.requestDelete(selectedBlock, occurrenceDate));
          return;
        }
        if (event.key.toLowerCase() === 'u' && isTaskBlock(selectedBlock)) {
          event.preventDefault();
          actions.runAction(() => actions.unpin(selectedBlock, occurrenceDate));
          return;
        }
      }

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
  }, [
    view,
    currentDate,
    todayKey,
    setView,
    setCurrentDate,
    clearSelection,
    blocks,
    tasks,
    taskById,
    command,
  ]);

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
          onCreateBlock={(dateKey, startMinutes) => void createBlockAt(dateKey, startMinutes)}
          onCommitDrag={(block, occurrenceDate, next, options) => {
            void commitDrag(block, occurrenceDate, next, options);
          }}
          onCommitAllDay={(block, occurrenceDate, targetDate, options) => {
            void commitAllDay(block, occurrenceDate, targetDate, options);
          }}
          onCommitFromAllDay={(block, occurrenceDate, targetDate, startMinutes, durationMinutes, options) => {
            void commitFromAllDay(block, occurrenceDate, targetDate, startMinutes, durationMinutes, options);
          }}
          onHoverSlot={setHoveredSlot}
          onHoverBlock={setHoveredBlock}
          onOpenContextMenu={openMenu}
          onSelectStackTask={(task) => {
            selectTask(task.id);
            void navigate({ to: '/tasks' });
          }}
          onStackTaskContextMenu={(event, task) => openMenu(event, { kind: 'stack', task })}
          taskIdForBlockId={taskIdForBlockId}
          onToggleBlockComplete={(block, occurrenceDate) => {
            void toggleBlockComplete(block, occurrenceDate);
          }}
          onToggleTaskComplete={(task, dateKey) => {
            void toggleTaskComplete(task, dateKey);
          }}
          onToggleMilestoneComplete={toggleMilestoneComplete}
          onSelectJournal={openJournalEntry}
          realityByDate={realityByDate}
          realityTrackingSinceMs={realityTrackingSinceMs}
        />
      )}
      <CoachBar />
      <ContextMenu menu={menu} onClose={() => setMenu(null)} />
      <RecurrenceScopeDialog
        open={scopePrompt !== null}
        mode={scopePrompt?.mode ?? 'edit'}
        blockTitle={scopePrompt?.block.title ?? ''}
        occurrenceDate={scopePrompt?.occurrenceDate ?? ''}
        onChoose={(scope) => {
          const prompt = scopePrompt;
          setScopePrompt(null);
          if (prompt) void prompt.apply(scope);
        }}
        onCancel={() => setScopePrompt(null)}
      />
    </section>
  );
}
