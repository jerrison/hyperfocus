import { useEffect, useRef, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { BookOpen, ChevronDown, ChevronUp, Flag01Icon, Target01Icon } from '@hugeicons/core-free-icons';
import { isTaskCompletedOn, type Block, type BlockId, type DateKey, type GoalId, type JournalEntry, type Milestone, type Task, type TaskId } from '@superfocus/core';
import { ALL_DAY_ROW_HEIGHT, DRAG_THRESHOLD_PX, TIME_COLUMN_WIDTH } from '../../lib/calendar';
import { cn } from '../../lib/cn';
import type { GoalColors } from '../../lib/goalColors';
import { Icon } from '../../lib/icons';
import { useUiStore } from '../../state/uiStore';
import type { AllDayItem, CalendarContextTarget } from './types';

export interface AllDayDropOptions {
  duplicate?: boolean;
  subtaskTargetTaskId?: TaskId | null;
}

export interface AllDayRowProps {
  dates: DateKey[];
  view: 'day' | 'week';
  todayKey: DateKey;
  itemsByDate: Map<DateKey, AllDayItem[]>;
  goalColors: (goalId: GoalId | null) => GoalColors;
  onSelectBlock: (blockId: BlockId, occurrenceDate: DateKey) => void;
  onToggleTaskComplete: (task: Task, dateKey?: DateKey) => void;
  onToggleMilestoneComplete: (milestone: Milestone) => void;
  onSelectJournal?: (entry: JournalEntry) => void;
  onHoverBlock?: (block: { blockId: BlockId; occurrenceDate: DateKey } | null) => void;
  onOpenContextMenu?: (event: ReactMouseEvent, target: CalendarContextTarget) => void;
  onCommitAllDay?: (block: Block, occurrenceDate: DateKey, targetDate: DateKey, options: AllDayDropOptions) => void;
  onCommitFromAllDay?: (
    block: Block,
    occurrenceDate: DateKey,
    targetDate: DateKey,
    startMinutes: number,
    durationMinutes: number,
    options: AllDayDropOptions,
  ) => void;
  taskIdForBlockId?: (blockId: BlockId) => TaskId | null;
  dropTargetDate?: DateKey | null;
  hourHeight?: number;
  compact?: boolean;
  timeColumnWidth?: number;
}

function findSubtaskTarget(
  element: HTMLElement | null,
  draggedBlockId: BlockId,
  taskIdForBlockId?: (blockId: BlockId) => TaskId | null,
): TaskId | null {
  const stackChip = element?.closest('[data-stack-task-id]') as HTMLElement | null;
  if (stackChip?.dataset.stackTaskId) return stackChip.dataset.stackTaskId as TaskId;
  const blockCard = element?.closest('[data-block-id]') as HTMLElement | null;
  if (blockCard?.dataset.blockId && blockCard.dataset.blockId !== draggedBlockId && taskIdForBlockId) {
    return taskIdForBlockId(blockCard.dataset.blockId as BlockId);
  }
  return null;
}

function AllDayBlockChip({
  item,
  colors,
  compact,
  onSelectBlock,
  onHoverBlock,
  onOpenContextMenu,
  onPointerDown,
}: {
  item: AllDayItem;
  colors: GoalColors;
  compact: boolean;
  onSelectBlock: (blockId: BlockId, occurrenceDate: DateKey) => void;
  onHoverBlock?: (block: { blockId: BlockId; occurrenceDate: DateKey } | null) => void;
  onOpenContextMenu?: (event: ReactMouseEvent, target: CalendarContextTarget) => void;
  onPointerDown: (event: ReactPointerEvent, block: Block, occurrenceDate: DateKey) => void;
}) {
  const block = item.block;
  const occurrenceDate = item.occurrenceDate;
  const blockId = block?.id;
  useEffect(
    () => () => {
      if (!blockId || !occurrenceDate) return;
      const hovered = useUiStore.getState().hoveredBlock;
      if (hovered && hovered.blockId === blockId && hovered.occurrenceDate === occurrenceDate) {
        useUiStore.getState().setHoveredBlock(null);
      }
    },
    [blockId, occurrenceDate],
  );
  if (!block || !occurrenceDate) return null;
  return (
    <button
      type="button"
      title={item.title}
      data-allday-block-id={block.id}
      onPointerDown={(event) => onPointerDown(event, block, occurrenceDate)}
      onPointerEnter={() => onHoverBlock?.({ blockId: block.id, occurrenceDate })}
      onPointerLeave={() => onHoverBlock?.(null)}
      onContextMenu={(event) => {
        event.preventDefault();
        event.stopPropagation();
        onOpenContextMenu?.(event, { kind: 'block', block, occurrenceDate });
      }}
      onClick={() => onSelectBlock(block.id, occurrenceDate)}
      className={cn(
        'inline-flex min-w-0 max-w-full items-center gap-1 rounded-md border px-1.5 text-caption font-medium',
        compact ? 'min-h-12 min-w-12 shrink-0' : 'h-6',
      )}
      style={{
        backgroundColor: colors.eventColor,
        borderColor: colors.lineColor,
        color: colors.textColor,
      }}
    >
      <span className="truncate">{item.title}</span>
    </button>
  );
}

export function AllDayRow({
  dates,
  view,
  todayKey,
  itemsByDate,
  goalColors,
  onSelectBlock,
  onToggleTaskComplete,
  onToggleMilestoneComplete,
  onSelectJournal,
  onHoverBlock,
  onOpenContextMenu,
  onCommitAllDay,
  onCommitFromAllDay,
  taskIdForBlockId,
  dropTargetDate = null,
  hourHeight = 72,
  compact = false,
  timeColumnWidth = TIME_COLUMN_WIDTH,
}: AllDayRowProps) {
  const collapsed = useUiStore((state) => state.allDayCollapsed);
  const toggleAllDay = useUiStore((state) => state.toggleAllDay);
  const dragRef = useRef<{ block: Block; occurrenceDate: DateKey; started: boolean } | null>(null);

  const beginAllDayDrag = (event: ReactPointerEvent, block: Block, occurrenceDate: DateKey) => {
    if (event.button !== 0) return;
    event.stopPropagation();
    const startX = event.clientX;
    const startY = event.clientY;
    dragRef.current = { block, occurrenceDate, started: false };
    const onMove = (moveEvent: PointerEvent) => {
      const current = dragRef.current;
      if (!current) return;
      if (!current.started) {
        if (Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY) < DRAG_THRESHOLD_PX) return;
        current.started = true;
      }
      document.body.style.cursor = moveEvent.altKey ? 'copy' : 'grabbing';
    };
    const onUp = (upEvent: PointerEvent) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      document.body.style.cursor = '';
      const current = dragRef.current;
      dragRef.current = null;
      if (!current?.started) return;
      const element = document.elementFromPoint(upEvent.clientX, upEvent.clientY) as HTMLElement | null;
      const options: AllDayDropOptions = {
        duplicate: upEvent.altKey,
        subtaskTargetTaskId:
          upEvent.metaKey || upEvent.ctrlKey
            ? findSubtaskTarget(element, current.block.id, taskIdForBlockId)
            : null,
      };
      if (options.subtaskTargetTaskId) {
        onCommitAllDay?.(current.block, current.occurrenceDate, current.occurrenceDate, options);
        return;
      }
      const timeColumn = element?.closest('[data-date]') as HTMLElement | null;
      if (timeColumn?.dataset.date) {
        const targetDate = timeColumn.dataset.date as DateKey;
        const rect = timeColumn.getBoundingClientRect();
        const rawMinutes = ((upEvent.clientY - rect.top) / hourHeight) * 60;
        const minutes = Math.max(0, Math.min(1440 - 60, Math.floor(rawMinutes / 15) * 15));
        onCommitFromAllDay?.(current.block, current.occurrenceDate, targetDate, minutes, 60, options);
        return;
      }
      const allDayCell = element?.closest('[data-allday-date]') as HTMLElement | null;
      if (allDayCell?.dataset.alldayDate) {
        const targetDate = allDayCell.dataset.alldayDate as DateKey;
        if (targetDate !== current.occurrenceDate || options.duplicate) {
          onCommitAllDay?.(current.block, current.occurrenceDate, targetDate, options);
        }
      }
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  return (
    <div
      className="flex shrink-0 border-b border-border-subtle"
      style={{ height: compact ? 56 : ALL_DAY_ROW_HEIGHT }}
      data-testid="all-day-row"
    >
      <div
        className={cn('flex shrink-0 items-center', compact ? 'justify-center' : 'justify-end pr-2')}
        style={{ width: timeColumnWidth }}
      >
        <button
          type="button"
          aria-label={collapsed ? 'Expand all-day row' : 'Collapse all-day row'}
          aria-expanded={!collapsed}
          onClick={toggleAllDay}
          className={cn(
            'inline-flex shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-hover hover:text-foreground',
            compact ? 'size-12' : 'size-5',
          )}
        >
          <Icon icon={collapsed ? ChevronDown : ChevronUp} size={12} />
        </button>
      </div>
      <div className="flex min-w-0 flex-1">
        {dates.map((dateKey) => {
          const items = itemsByDate.get(dateKey) ?? [];
          const maxVisible = view === 'day' ? 4 : 2;
          const visible = collapsed ? [] : items.slice(0, maxVisible);
          return (
            <div
              key={dateKey}
              data-allday-date={dateKey}
              onContextMenu={(event) => {
                event.preventDefault();
                onOpenContextMenu?.(event, { kind: 'slot', dateKey, minutes: 0, allDay: true });
              }}
              className={cn(
                'flex min-w-0 flex-1 items-center gap-1 px-1',
                compact ? 'overflow-x-auto' : 'overflow-hidden',
                view === 'week' && 'border-r border-border-subtle last:border-r-0',
                view === 'week' && dateKey === todayKey && 'bg-calendar-grid-today',
                dropTargetDate === dateKey && 'ring-2 ring-focus ring-inset',
              )}
            >
              {visible.map((item) => {
                if (item.kind === 'deadline' && item.task) {
                  const task = item.task;
                  const colors = goalColors(task.goalId);
                  const completed = task.isHabit ? isTaskCompletedOn(task, dateKey) : task.completedAt !== null;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      title={`${task.title} — deadline. Click to mark done.`}
                      onClick={() => onToggleTaskComplete(task, dateKey)}
                      onContextMenu={(event) => {
                        event.preventDefault();
                        event.stopPropagation();
                        onOpenContextMenu?.(event, { kind: 'deadline', task, dateKey });
                      }}
                      className={cn(
                        'inline-flex min-w-0 max-w-full items-center gap-1 rounded-md border border-dashed border-border bg-card px-1.5 text-caption text-muted-foreground transition-colors hover:bg-hover hover:text-foreground',
                        compact ? 'min-h-12 min-w-12 shrink-0' : 'h-6',
                        completed && 'line-through opacity-70',
                      )}
                    >
                      <Icon icon={Flag01Icon} size={11} style={{ color: colors.lineColor }} />
                      <span className="truncate">{task.title}</span>
                    </button>
                  );
                }
                if (item.kind === 'milestone' && item.milestone) {
                  const milestone = item.milestone;
                  const colors = goalColors(milestone.goalId);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      title={`${milestone.title} — milestone. Click to mark done.`}
                      onClick={() => onToggleMilestoneComplete(milestone)}
                      className={cn(
                        'inline-flex min-w-0 max-w-full items-center gap-1 rounded-md border px-1.5 text-caption font-medium',
                        compact ? 'min-h-12 min-w-12 shrink-0' : 'h-6',
                      )}
                      style={{
                        backgroundColor: colors.eventColor,
                        borderColor: colors.lineColor,
                        color: colors.textColor,
                      }}
                    >
                      <Icon icon={Target01Icon} size={11} />
                      <span className="truncate">{milestone.title}</span>
                    </button>
                  );
                }
                if (item.kind === 'journal' && item.journal) {
                  const entry = item.journal;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      title={`${item.title} — journal entry`}
                      onClick={() => onSelectJournal?.(entry)}
                      className={cn(
                        'inline-flex min-w-0 max-w-full items-center gap-1 rounded-md border border-border bg-surface-1 px-1.5 text-caption font-medium text-foreground transition-colors hover:bg-hover',
                        compact ? 'min-h-12 min-w-12 shrink-0' : 'h-6',
                      )}
                    >
                      <Icon icon={BookOpen} size={11} />
                      <span className="truncate">{item.title}</span>
                    </button>
                  );
                }
                const colors = goalColors(item.goalId);
                return (
                  <AllDayBlockChip
                    key={item.id}
                    item={item}
                    colors={colors}
                    compact={compact}
                    onSelectBlock={onSelectBlock}
                    onHoverBlock={onHoverBlock}
                    onOpenContextMenu={onOpenContextMenu}
                    onPointerDown={beginAllDayDrag}
                  />
                );
              })}
              {!collapsed && items.length > maxVisible ? (
                <span className="shrink-0 text-caption text-muted-foreground">+{items.length - maxVisible}</span>
              ) : null}
              {collapsed && items.length > 0 ? (
                <span className="text-caption text-muted-foreground tabular-nums">{items.length}</span>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}
