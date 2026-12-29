import { useEffect, type MouseEvent as ReactMouseEvent } from 'react';
import { ChevronDown, ChevronUp } from '@hugeicons/core-free-icons';
import { isTaskCompletedOn, type DateKey, type GoalId, type Task } from '@superfocus/core';
import { cn } from '../../lib/cn';
import { formatEstimate } from '../../lib/format';
import type { GoalColors } from '../../lib/goalColors';
import { Icon } from '../../lib/icons';
import { useUiStore } from '../../state/uiStore';

export const STACK_ROW_HEIGHT = 32;

function StackTaskChip({
  task,
  colors,
  compact,
  completed,
  onSelectTask,
  onContextMenu,
}: {
  task: Task;
  colors: GoalColors;
  compact: boolean;
  completed: boolean;
  onSelectTask: (task: Task) => void;
  onContextMenu?: (event: ReactMouseEvent, task: Task) => void;
}) {
  const setHoveredStackTaskId = useUiStore((state) => state.setHoveredStackTaskId);
  useEffect(
    () => () => {
      if (useUiStore.getState().hoveredStackTaskId === task.id) setHoveredStackTaskId(null);
    },
    [setHoveredStackTaskId, task.id],
  );
  const estimate = formatEstimate(task.estimatedMinutes);
  return (
    <button
      type="button"
      data-stack-task-id={task.id}
      title={`${task.title} — Stack`}
      onMouseEnter={() => setHoveredStackTaskId(task.id)}
      onMouseLeave={() => setHoveredStackTaskId(null)}
      onFocus={() => setHoveredStackTaskId(task.id)}
      onBlur={() => setHoveredStackTaskId(null)}
      onClick={() => onSelectTask(task)}
      onContextMenu={(event) => {
        event.preventDefault();
        event.stopPropagation();
        onContextMenu?.(event, task);
      }}
      className={cn(
        'inline-flex min-w-0 max-w-full items-center gap-1 rounded-md border border-dashed border-border bg-card px-1.5 text-caption font-medium text-foreground transition-colors hover:bg-hover',
        compact ? 'min-h-12 min-w-12 shrink-0' : 'h-6',
        completed && 'line-through opacity-70',
      )}
    >
      <span
        className="size-2 shrink-0 rounded-full"
        style={{ backgroundColor: colors.lineColor }}
        aria-hidden="true"
      />
      <span className="truncate">{task.title}</span>
      {estimate ? <span className="shrink-0 text-micro text-muted-foreground">{estimate}</span> : null}
    </button>
  );
}

export interface StackRowProps {
  dates: DateKey[];
  view: 'day' | 'week';
  todayKey: DateKey;
  tasksByDate: Map<DateKey, Task[]>;
  goalColors: (goalId: GoalId | null) => GoalColors;
  onSelectTask: (task: Task) => void;
  onContextMenu?: (event: ReactMouseEvent, task: Task) => void;
  compact?: boolean;
  timeColumnWidth?: number;
}

export function StackRow({
  dates,
  view,
  todayKey,
  tasksByDate,
  goalColors,
  onSelectTask,
  onContextMenu,
  compact = false,
  timeColumnWidth = 64,
}: StackRowProps) {
  const collapsed = useUiStore((state) => state.stackRowCollapsed);
  const toggleStackRow = useUiStore((state) => state.toggleStackRow);
  const hasTasks = dates.some((dateKey) => (tasksByDate.get(dateKey)?.length ?? 0) > 0);
  if (!hasTasks) return null;

  return (
    <div
      data-testid="stack-row"
      className="flex shrink-0 border-b border-border-subtle"
      style={{ height: compact ? 56 : STACK_ROW_HEIGHT }}
    >
      <div
        className={cn('flex shrink-0 items-center', compact ? 'justify-center' : 'justify-end pr-2')}
        style={{ width: timeColumnWidth }}
      >
        <button
          type="button"
          aria-label={collapsed ? 'Expand Stack row' : 'Collapse Stack row'}
          aria-expanded={!collapsed}
          onClick={toggleStackRow}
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
          const tasks = tasksByDate.get(dateKey) ?? [];
          const maxVisible = view === 'day' ? 6 : 2;
          const visible = collapsed ? [] : tasks.slice(0, maxVisible);
          return (
            <div
              key={dateKey}
              data-stack-date={dateKey}
              className={cn(
                'flex min-w-0 flex-1 items-center gap-1 px-1',
                compact ? 'overflow-x-auto' : 'overflow-hidden',
                view === 'week' && 'border-r border-border-subtle last:border-r-0',
                view === 'week' && dateKey === todayKey && 'bg-calendar-grid-today',
              )}
            >
              {visible.map((task) => (
                <StackTaskChip
                  key={task.id}
                  task={task}
                  colors={goalColors(task.goalId)}
                  compact={compact}
                  completed={task.isHabit ? isTaskCompletedOn(task, dateKey) : task.completedAt !== null}
                  onSelectTask={onSelectTask}
                  onContextMenu={onContextMenu}
                />
              ))}
              {!collapsed && tasks.length > maxVisible ? (
                <span className="shrink-0 text-caption text-muted-foreground">+{tasks.length - maxVisible}</span>
              ) : null}
              {collapsed && tasks.length > 0 ? (
                <span className="text-caption text-muted-foreground tabular-nums">{tasks.length}</span>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}
