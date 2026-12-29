import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import type {
  Block,
  BlockId,
  CalendarSettings,
  DateKey,
  GoalId,
  JournalEntry,
  Milestone,
  RealitySegment,
  Task,
  TaskId,
} from '@superfocus/core';
import { fromDateKey, isTaskCompletedOn, toDateKey } from '@superfocus/core';
import { format } from 'date-fns';
import {
  clamp,
  DRAG_THRESHOLD_PX,
  FIRST_HOUR,
  formatHourLabel,
  formatTime,
  LAST_HOUR,
  MIN_DURATION_HOURS,
  SNAP_HOURS,
  snapHours,
  TIME_COLUMN_WIDTH,
} from '../../lib/calendar';
import { cn } from '../../lib/cn';
import type { GoalColors } from '../../lib/goalColors';
import { CheckIcon } from '@hugeicons/core-free-icons';
import { Icon } from '../../lib/icons';
import { AllDayRow, type AllDayDropOptions } from './AllDayRow';
import { BlockCard } from './BlockCard';
import { RealityLane } from './RealityLane';
import { StackRow } from './StackRow';
import type { AllDayItem, CalendarContextTarget, DayBlock, DragPreview } from './types';

export type DragCommitOptions = AllDayDropOptions;

interface DragState {
  block: Block;
  occurrenceDate: DateKey;
  mode: 'move' | 'resize-start' | 'resize-end';
  originalStart: number;
  originalEnd: number;
  originalDayIndex: number;
  dayIndex: number;
  start: number;
  end: number;
  pointerStartX: number;
  pointerStartY: number;
  started: boolean;
  columnWidth: number;
  modifier: 'none' | 'duplicate' | 'subtask';
  subtaskTargetTaskId: TaskId | null;
  allDayTargetDate: DateKey | null;
}

export interface TimeGridProps {
  dates: DateKey[];
  view: 'day' | 'threeDays' | 'week';
  blocksByDate: Map<DateKey, DayBlock[]>;
  allDayByDate: Map<DateKey, AllDayItem[]>;
  stackByDate: Map<DateKey, Task[]>;
  settings: CalendarSettings;
  todayKey: DateKey;
  selectedBlockId: BlockId | null;
  selectedOccurrenceDate: DateKey | null;
  goalColors: (goalId: GoalId | null) => GoalColors;
  onSelectBlock: (blockId: BlockId, occurrenceDate: DateKey) => void;
  onClearSelection: () => void;
  onCreateBlock: (dateKey: DateKey, startMinutes: number) => void;
  onCommitDrag: (
    block: Block,
    occurrenceDate: DateKey,
    next: { dateKey: DateKey; startMinutes: number; endMinutes: number },
    options?: DragCommitOptions,
  ) => void;
  onCommitAllDay?: (block: Block, occurrenceDate: DateKey, targetDate: DateKey, options: DragCommitOptions) => void;
  onCommitFromAllDay?: (
    block: Block,
    occurrenceDate: DateKey,
    targetDate: DateKey,
    startMinutes: number,
    durationMinutes: number,
    options: DragCommitOptions,
  ) => void;
  onHoverSlot?: (slot: { dateKey: DateKey; minutes: number } | null) => void;
  onHoverBlock?: (block: { blockId: BlockId; occurrenceDate: DateKey } | null) => void;
  onOpenContextMenu?: (event: ReactMouseEvent, target: CalendarContextTarget) => void;
  onSelectStackTask?: (task: Task) => void;
  onStackTaskContextMenu?: (event: ReactMouseEvent, task: Task) => void;
  taskIdForBlockId?: (blockId: BlockId) => TaskId | null;
  alwaysShowAllDay?: boolean;
  onToggleBlockComplete: (block: Block, occurrenceDate: DateKey) => void;
  onToggleTaskComplete: (task: Task, dateKey?: DateKey) => void;
  showCompleteButton?: boolean;
  onToggleMilestoneComplete: (milestone: Milestone) => void;
  onSelectJournal?: (entry: JournalEntry) => void;
  timeColumnWidth?: number;
  compact?: boolean;
  realityByDate?: Map<DateKey, RealitySegment[]>;
  realityTrackingSinceMs?: number | null;
}

function sleepSegments(wakeUpMinutes: number, windDownMinutes: number): { start: number; end: number }[] {
  const wake = wakeUpMinutes / 60;
  const windDown = windDownMinutes / 60;
  if (windDown < wake) return [{ start: windDown, end: wake }];
  const segments: { start: number; end: number }[] = [];
  if (wake > 0) segments.push({ start: 0, end: wake });
  if (windDown < LAST_HOUR) segments.push({ start: windDown, end: LAST_HOUR });
  return segments;
}

export function TimeGrid({
  dates,
  view,
  blocksByDate,
  allDayByDate,
  stackByDate,
  settings,
  todayKey,
  selectedBlockId,
  selectedOccurrenceDate,
  goalColors,
  onSelectBlock,
  onClearSelection,
  onCreateBlock,
  onCommitDrag,
  onCommitAllDay,
  onCommitFromAllDay,
  onHoverSlot,
  onHoverBlock,
  onOpenContextMenu,
  onSelectStackTask,
  onStackTaskContextMenu,
  taskIdForBlockId,
  alwaysShowAllDay = true,
  onToggleBlockComplete,
  onToggleTaskComplete,
  showCompleteButton = true,
  onToggleMilestoneComplete,
  onSelectJournal,
  timeColumnWidth = TIME_COLUMN_WIDTH,
  compact = false,
  realityByDate,
  realityTrackingSinceMs = null,
}: TimeGridProps) {
  const hourHeight = settings.hourHeight;
  const clock24 = settings.timeFormat === '24h';
  const totalHeight = LAST_HOUR * hourHeight;
  const scrollRef = useRef<HTMLDivElement>(null);
  const columnsRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<DragState | null>(null);
  const suppressClickRef = useRef(false);
  const [preview, setPreview] = useState<DragPreview | null>(null);
  const [allDayDropDate, setAllDayDropDate] = useState<DateKey | null>(null);
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const datesKey = dates.join(',');
  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    const current = new Date();
    const todayInView = dates.includes(toDateKey(current));
    const target = todayInView
      ? Math.max(0, (current.getHours() - 2) * hourHeight)
      : 8 * hourHeight;
    element.scrollTop = target;
    // Only reset the scroll when the visible range or density changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [datesKey, view, hourHeight]);

  const showRealityLane = view === 'day' && settings.showRealityLane;
  const todayIndex = dates.indexOf(todayKey);
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const showNow = todayIndex !== -1;
  const nowTop = (nowMinutes / 60) * hourHeight;
  const sleep = useMemo(
    () => sleepSegments(settings.sleepWakeUpMinutes, settings.sleepWindDownMinutes),
    [settings.sleepWakeUpMinutes, settings.sleepWindDownMinutes],
  );

  const hasAllDay = dates.some((dateKey) => (allDayByDate.get(dateKey)?.length ?? 0) > 0);

  const renderedByDay = useMemo(() => {
    const map = new Map<number, { item: DayBlock; startHours: number; endHours: number; dragging: boolean }[]>();
    dates.forEach((dateKey, index) => {
      for (const item of blocksByDate.get(dateKey) ?? []) {
        const isPreview =
          preview !== null &&
          preview.blockId === item.occurrence.block.id &&
          preview.occurrenceDate === item.occurrence.dateKey;
        const dayIndex = isPreview ? preview.dayIndex : index;
        const list = map.get(dayIndex) ?? [];
        list.push({
          item,
          startHours: isPreview ? preview.start : item.startHours,
          endHours: isPreview ? preview.end : item.endHours,
          dragging: isPreview,
        });
        map.set(dayIndex, list);
      }
    });
    for (const list of map.values()) {
      list.sort((a, b) => a.item.slot.zIndex - b.item.slot.zIndex);
    }
    return map;
  }, [dates, blocksByDate, preview]);

  const beginDrag = (
    event: ReactPointerEvent,
    block: Block,
    occurrenceDate: DateKey,
    startHours: number,
    endHours: number,
    mode: DragState['mode'],
  ) => {
    if (event.button !== 0) return;
    event.stopPropagation();
    const captureTarget = event.currentTarget;
    const dayIndex = dates.indexOf(occurrenceDate);
    const columnWidth = (columnsRef.current?.clientWidth ?? 0) / Math.max(dates.length, 1);
    dragRef.current = {
      block,
      occurrenceDate,
      mode,
      originalStart: startHours,
      originalEnd: endHours,
      originalDayIndex: dayIndex,
      dayIndex,
      start: startHours,
      end: endHours,
      pointerStartX: event.clientX,
      pointerStartY: event.clientY,
      started: false,
      columnWidth,
      modifier: 'none',
      subtaskTargetTaskId: null,
      allDayTargetDate: null,
    };

    const onMove = (moveEvent: PointerEvent) => {
      const current = dragRef.current;
      if (!current) return;
      const dx = moveEvent.clientX - current.pointerStartX;
      const dy = moveEvent.clientY - current.pointerStartY;
      if (!current.started) {
        if (Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
        current.started = true;
        try {
          captureTarget.setPointerCapture?.(moveEvent.pointerId);
        } catch {
          // Pointer capture is best effort; window listeners still handle the drag.
        }
      }
      const element = document.elementFromPoint(moveEvent.clientX, moveEvent.clientY) as HTMLElement | null;
      const allDayCell = element?.closest('[data-allday-date]') as HTMLElement | null;
      const modifier: DragState['modifier'] = moveEvent.altKey
        ? 'duplicate'
        : moveEvent.metaKey || moveEvent.ctrlKey
          ? 'subtask'
          : 'none';
      current.modifier = modifier;
      current.allDayTargetDate = null;
      current.subtaskTargetTaskId = null;
      if (modifier === 'subtask') {
        const stackChip = element?.closest('[data-stack-task-id]') as HTMLElement | null;
        const blockCard = element?.closest('[data-block-id]') as HTMLElement | null;
        if (stackChip?.dataset.stackTaskId) {
          current.subtaskTargetTaskId = stackChip.dataset.stackTaskId as TaskId;
        } else if (blockCard?.dataset.blockId && blockCard.dataset.blockId !== block.id && taskIdForBlockId) {
          current.subtaskTargetTaskId = taskIdForBlockId(blockCard.dataset.blockId as BlockId);
        }
      }
      if (allDayCell?.dataset.alldayDate && current.mode === 'move' && modifier !== 'subtask') {
        current.allDayTargetDate = allDayCell.dataset.alldayDate as DateKey;
        setAllDayDropDate(current.allDayTargetDate);
        setPreview({
          blockId: block.id,
          occurrenceDate,
          dayIndex: current.dayIndex,
          start: current.start,
          end: current.end,
          modifier,
          subtaskTargetTaskId: null,
          allDayTargetDate: current.allDayTargetDate,
        });
        document.body.style.cursor = modifier === 'duplicate' ? 'copy' : 'grabbing';
        return;
      }
      setAllDayDropDate(null);
      const deltaHours = snapHours(dy / hourHeight);
      if (current.mode === 'move') {
        const duration = current.originalEnd - current.originalStart;
        const nextStart = clamp(current.originalStart + deltaHours, FIRST_HOUR, LAST_HOUR - duration);
        const nextDay = clamp(
          current.originalDayIndex + Math.round(dx / Math.max(current.columnWidth, 1)),
          0,
          dates.length - 1,
        );
        current.start = nextStart;
        current.end = nextStart + duration;
        current.dayIndex = nextDay;
      } else if (current.mode === 'resize-start') {
        current.start = clamp(current.originalStart + deltaHours, FIRST_HOUR, current.originalEnd - MIN_DURATION_HOURS);
        current.end = current.originalEnd;
      } else {
        current.start = current.originalStart;
        current.end = clamp(current.originalEnd + deltaHours, current.originalStart + MIN_DURATION_HOURS, LAST_HOUR);
      }
      document.body.style.cursor =
        modifier === 'duplicate' ? 'copy' : modifier === 'subtask' && current.subtaskTargetTaskId ? 'alias' : 'grabbing';
      setPreview({
        blockId: block.id,
        occurrenceDate,
        dayIndex: current.dayIndex,
        start: current.start,
        end: current.end,
        modifier,
        subtaskTargetTaskId: current.subtaskTargetTaskId,
        allDayTargetDate: null,
      });
    };

    const onUp = (upEvent: PointerEvent) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      document.body.style.cursor = '';
      setAllDayDropDate(null);
      try {
        captureTarget.releasePointerCapture?.(upEvent.pointerId);
      } catch {
        // Capture may already be released.
      }
      const current = dragRef.current;
      dragRef.current = null;
      setPreview(null);
      if (!current || !current.started) return;
      suppressClickRef.current = true;
      window.setTimeout(() => {
        suppressClickRef.current = false;
      }, 0);
      const options: DragCommitOptions = {
        duplicate: current.modifier === 'duplicate',
        subtaskTargetTaskId: current.modifier === 'subtask' ? current.subtaskTargetTaskId : null,
      };
      if (current.allDayTargetDate) {
        onCommitAllDay?.(current.block, occurrenceDate, current.allDayTargetDate, options);
        return;
      }
      const targetDate = dates[current.dayIndex] ?? occurrenceDate;
      if (
        !options.duplicate &&
        !options.subtaskTargetTaskId &&
        current.start === current.originalStart &&
        current.end === current.originalEnd &&
        targetDate === occurrenceDate
      ) {
        return;
      }
      onCommitDrag(
        current.block,
        occurrenceDate,
        {
          dateKey: targetDate,
          startMinutes: Math.round(current.start * 60),
          endMinutes: Math.round(current.end * 60),
        },
        options,
      );
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const handleColumnDoubleClick = (event: ReactMouseEvent<HTMLDivElement>, dateKey: DateKey) => {
    if (event.target !== event.currentTarget) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const hours = clamp((event.clientY - rect.top) / hourHeight, FIRST_HOUR, LAST_HOUR);
    let startHours = Math.floor(hours / SNAP_HOURS) * SNAP_HOURS;
    if (startHours > LAST_HOUR - MIN_DURATION_HOURS) startHours = LAST_HOUR - MIN_DURATION_HOURS;
    onCreateBlock(dateKey, Math.round(startHours * 60));
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {view !== 'day' ? (
        <div
          data-testid="week-header"
          className={cn('flex shrink-0 items-center border-b border-border', compact ? 'h-9' : 'h-12')}
        >
          <div className="shrink-0" style={{ width: timeColumnWidth }} />
          <div className="flex min-w-0 flex-1">
            {dates.map((dateKey) => {
              const date = fromDateKey(dateKey);
              const isToday = dateKey === todayKey;
              return (
                <div key={dateKey} className="flex min-w-0 flex-1 items-center justify-center gap-1.5 text-body">
                  <span className="text-muted-foreground">{format(date, 'EEE')}</span>
                  <span
                    className={cn(
                      'flex size-6 items-center justify-center rounded-full tabular-nums',
                      isToday
                        ? 'bg-destructive font-semibold text-destructive-foreground'
                        : 'font-medium text-foreground',
                    )}
                  >
                    {date.getDate()}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      ) : null}
      {alwaysShowAllDay || hasAllDay ? (
        <AllDayRow
          dates={dates}
          view={view === 'day' ? 'day' : 'week'}
          todayKey={todayKey}
          itemsByDate={allDayByDate}
          goalColors={goalColors}
          onSelectBlock={onSelectBlock}
          onToggleTaskComplete={onToggleTaskComplete}
          onToggleMilestoneComplete={onToggleMilestoneComplete}
          onSelectJournal={onSelectJournal}
          onHoverBlock={onHoverBlock}
          onOpenContextMenu={onOpenContextMenu}
          onCommitAllDay={onCommitAllDay}
          onCommitFromAllDay={onCommitFromAllDay}
          taskIdForBlockId={taskIdForBlockId}
          dropTargetDate={allDayDropDate}
          hourHeight={hourHeight}
          compact={compact}
          timeColumnWidth={timeColumnWidth}
        />
      ) : null}
      <StackRow
        dates={dates}
        view={view === 'day' ? 'day' : 'week'}
        todayKey={todayKey}
        tasksByDate={stackByDate}
        goalColors={goalColors}
        onSelectTask={onSelectStackTask ?? (() => undefined)}
        onContextMenu={onStackTaskContextMenu}
        compact={compact}
        timeColumnWidth={timeColumnWidth}
      />
      <div ref={scrollRef} className="calendar-content relative min-h-0 flex-1 overflow-y-auto">
        <div className="relative flex select-none" style={{ height: totalHeight }}>
          <div className="relative z-10 shrink-0 bg-card" style={{ width: timeColumnWidth }}>
            {Array.from({ length: LAST_HOUR - FIRST_HOUR }, (_, index) => index + FIRST_HOUR).map((hour) => (
              <div key={hour} className="relative" style={{ height: hourHeight }}>
                {hour > FIRST_HOUR ? (
                  <span
                    className={cn(
                      'absolute -top-2 right-2 text-muted-foreground tabular-nums',
                      compact ? 'text-micro' : 'text-caption',
                    )}
                  >
                    {formatHourLabel(hour, clock24)}
                  </span>
                ) : null}
              </div>
            ))}
          </div>
          <div className="relative min-w-0 flex-1">
            <div className="absolute inset-0 flex">
              {dates.map((dateKey) => (
                <div
                  key={dateKey}
                  className={cn(
                    'relative h-full min-w-0 flex-1',
                    view !== 'day' && 'border-r border-border-subtle last:border-r-0',
                    view !== 'day' && dateKey === todayKey && 'bg-calendar-grid-today',
                  )}
                />
              ))}
            </div>
            <div className="pointer-events-none absolute inset-0">
              {Array.from({ length: LAST_HOUR - FIRST_HOUR - 1 }, (_, index) => index + FIRST_HOUR + 1).map((hour) => (
                <div
                  key={hour}
                  className="absolute inset-x-0 border-t border-border-subtle"
                  style={{ top: hour * hourHeight }}
                />
              ))}
              <div className="absolute inset-x-0 border-t border-border-subtle" style={{ top: totalHeight - 1 }} />
              {sleep.map((segment) => (
                <div
                  key={`${segment.start}-${segment.end}`}
                  className="absolute inset-x-0 bg-calendar-sleep-overlay"
                  style={{
                    top: segment.start * hourHeight,
                    height: (segment.end - segment.start) * hourHeight,
                    zIndex: 0,
                  }}
                />
              ))}
            </div>
            <div ref={columnsRef} className="relative flex h-full">
              {dates.map((dateKey, dayIndex) => (
                <div
                  key={dateKey}
                  data-date={dateKey}
                  className="relative min-w-0 flex-1"
                  onClick={(event) => {
                    if (event.target === event.currentTarget) onClearSelection();
                  }}
                  onDoubleClick={(event) => handleColumnDoubleClick(event, dateKey)}
                  onPointerMove={(event) => {
                    if (!onHoverSlot) return;
                    const rect = event.currentTarget.getBoundingClientRect();
                    const rawMinutes = ((event.clientY - rect.top) / hourHeight) * 60;
                    const snapped = Math.round(rawMinutes / 15) * 15;
                    const clamped = Math.max(FIRST_HOUR * 60, Math.min(LAST_HOUR * 60, snapped));
                    onHoverSlot({ dateKey, minutes: clamped });
                  }}
                  onPointerLeave={() => onHoverSlot?.(null)}
                  onContextMenu={(event) => {
                    if (!onOpenContextMenu) return;
                    if (event.target !== event.currentTarget) return;
                    event.preventDefault();
                    const rect = event.currentTarget.getBoundingClientRect();
                    const rawMinutes = ((event.clientY - rect.top) / hourHeight) * 60;
                    const snapped = Math.round(rawMinutes / 15) * 15;
                    const clamped = Math.max(FIRST_HOUR * 60, Math.min(LAST_HOUR * 60, snapped));
                    onOpenContextMenu(event, { kind: 'slot', dateKey, minutes: clamped });
                  }}
                >
                  <div
                    className="pointer-events-none absolute inset-y-0"
                    style={{ left: 0, width: showRealityLane ? '49.7%' : '100%' }}
                  >
                    {(renderedByDay.get(dayIndex) ?? []).map(({ item, startHours, endHours, dragging }) => {
                      const { occurrence, slot } = item;
                      const block = occurrence.block;
                      const selected =
                        selectedBlockId === block.id &&
                        (selectedOccurrenceDate === occurrence.dateKey || selectedOccurrenceDate === null);
                      return (
                        <BlockCard
                          key={`${block.id}:${occurrence.dateKey}`}
                          block={block}
                          occurrenceDate={occurrence.dateKey}
                          startHours={startHours}
                          endHours={endHours}
                          slot={slot}
                          hourHeight={hourHeight}
                          clock24={clock24}
                          colors={goalColors(block.goalId)}
                          selected={selected}
                          dragging={dragging}
                          onSelect={() => {
                            if (suppressClickRef.current) return;
                            onSelectBlock(block.id, occurrence.dateKey);
                          }}
                          onPointerDownBody={(event) => {
                            beginDrag(event, block, occurrence.dateKey, startHours, endHours, 'move');
                          }}
                          onPointerDownResizeStart={(event) =>
                            beginDrag(event, block, occurrence.dateKey, startHours, endHours, 'resize-start')
                          }
                          onPointerDownResizeEnd={(event) =>
                            beginDrag(event, block, occurrence.dateKey, startHours, endHours, 'resize-end')
                          }
                          onToggleComplete={() => onToggleBlockComplete(block, occurrence.dateKey)}
                          showCompleteButton={showCompleteButton}
                          compact={compact}
                          onPointerEnter={() => onHoverBlock?.({ blockId: block.id, occurrenceDate: occurrence.dateKey })}
                          onPointerLeave={() => onHoverBlock?.(null)}
                          onContextMenu={(event) => {
                            if (!onOpenContextMenu) return;
                            event.preventDefault();
                            event.stopPropagation();
                            onOpenContextMenu(event, {
                              kind: 'block',
                              block,
                              occurrenceDate: occurrence.dateKey,
                            });
                          }}
                        />
                      );
                    })}
                  </div>
                  {showRealityLane
                    ? (() => {
                        const plannedTasks = stackByDate.get(dateKey) ?? [];
                        const isToday = dateKey === todayKey;
                        const chipHeight = 32;
                        const chipGap = 4;
                        const chipsHeight =
                          plannedTasks.length * chipHeight + Math.max(0, plannedTasks.length - 1) * chipGap;
                        const chipsTop = isToday
                          ? Math.max(4, nowTop - 4 - chipsHeight)
                          : 8;
                        const placeholderTop = isToday
                          ? nowTop + 8
                          : plannedTasks.length > 0
                            ? chipsTop + chipsHeight + 8
                            : 8;
                        const realitySegments = realityByDate?.get(dateKey) ?? [];
                        return (
                          <>
                            <RealityLane
                              dateKey={dateKey}
                              segments={realitySegments}
                              hourHeight={hourHeight}
                              goalColors={goalColors}
                              trackingSinceMs={realityTrackingSinceMs}
                            />
                            <div
                              className="pointer-events-none absolute inset-y-0 z-10"
                              style={{ left: '50.3%', width: '49.7%' }}
                            >
                            {plannedTasks.map((task, index) => {
                              const colors = goalColors(task.goalId);
                              return (
                                <div
                                  key={task.id}
                                  className="pointer-events-auto absolute inset-x-2 flex h-8 items-center gap-2 rounded-lg border border-border bg-card px-2.5 shadow-sm"
                                  style={{ top: chipsTop + index * (chipHeight + chipGap) }}
                                >
                                  <button
                                    type="button"
                                    aria-label={
                                      (task.isHabit ? isTaskCompletedOn(task, dateKey) : task.completedAt !== null)
                                        ? `Reopen ${task.title}`
                                        : `Complete ${task.title}`
                                    }
                                    onClick={() => onToggleTaskComplete(task, dateKey)}
                                    className="flex size-4 shrink-0 items-center justify-center rounded-full border border-border-strong text-transparent transition-colors hover:border-success hover:text-success"
                                  >
                                    <Icon icon={CheckIcon} size={10} />
                                  </button>
                                  <span className="min-w-0 flex-1 truncate text-body text-foreground">
                                    {task.title}
                                  </span>
                                  <span
                                    className="size-2 shrink-0 rounded-full"
                                    style={{ backgroundColor: colors.lineColor }}
                                    aria-hidden="true"
                                  />
                                </div>
                              );
                            })}
                            {realitySegments.length === 0 ? (
                              <div
                                className="absolute inset-x-2 flex items-center justify-center rounded-lg bg-surface-2 px-3 py-3"
                                style={{ top: placeholderTop }}
                              >
                                <p className="truncate text-center text-body text-muted-foreground">
                                  As you make progress, what you actually did will appear here
                                </p>
                              </div>
                            ) : null}
                            </div>
                          </>
                        );
                      })()
                    : null}
                </div>
              ))}
            </div>
          </div>
          {showNow ? (
            <div className="pointer-events-none absolute inset-x-0 z-20" style={{ top: nowTop }}>
              <div className="flex h-0 items-center">
                <div className="flex items-center justify-end pr-0.5" style={{ width: timeColumnWidth }}>
                  <span className="rounded-full bg-destructive px-1.5 py-0.5 text-micro leading-none font-semibold text-destructive-foreground tabular-nums">
                    {formatTime(nowMinutes, clock24)}
                  </span>
                </div>
                <div className="flex flex-1 items-center">
                  {dates.map((dateKey) => (
                    <div key={dateKey} className="relative flex flex-1 items-center">
                      <div
                        className={cn(
                          'relative h-0.5 w-full',
                          dateKey === todayKey ? 'bg-destructive' : 'bg-destructive-surface',
                        )}
                      >
                        {dateKey === todayKey ? (
                          <div className="absolute -top-[3px] -left-1 size-2 rounded-full bg-destructive" />
                        ) : null}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
