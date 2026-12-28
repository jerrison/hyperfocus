import { BookOpen, ChevronDown, ChevronUp, Flag01Icon, Target01Icon } from '@hugeicons/core-free-icons';
import type { BlockId, DateKey, GoalId, JournalEntry, Milestone, Task } from '@superfocus/core';
import { ALL_DAY_ROW_HEIGHT, TIME_COLUMN_WIDTH } from '../../lib/calendar';
import { cn } from '../../lib/cn';
import type { GoalColors } from '../../lib/goalColors';
import { Icon } from '../../lib/icons';
import { useUiStore } from '../../state/uiStore';
import type { AllDayItem } from './types';

export interface AllDayRowProps {
  dates: DateKey[];
  view: 'day' | 'week';
  todayKey: DateKey;
  itemsByDate: Map<DateKey, AllDayItem[]>;
  goalColors: (goalId: GoalId | null) => GoalColors;
  onSelectBlock: (blockId: BlockId, occurrenceDate: DateKey) => void;
  onToggleTaskComplete: (task: Task) => void;
  onToggleMilestoneComplete: (milestone: Milestone) => void;
  onSelectJournal?: (entry: JournalEntry) => void;
  compact?: boolean;
  timeColumnWidth?: number;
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
  compact = false,
  timeColumnWidth = TIME_COLUMN_WIDTH,
}: AllDayRowProps) {
  const collapsed = useUiStore((state) => state.allDayCollapsed);
  const toggleAllDay = useUiStore((state) => state.toggleAllDay);

  return (
    <div
      className="flex shrink-0 border-b border-border-subtle"
      style={{ height: compact ? 56 : ALL_DAY_ROW_HEIGHT }}
      data-testid="all-day-row"
    >
      <div className={cn('flex shrink-0 items-center', compact ? 'justify-center' : 'justify-end pr-2')} style={{ width: timeColumnWidth }}>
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
              className={cn(
                'flex min-w-0 flex-1 items-center gap-1 px-1',
                compact ? 'overflow-x-auto' : 'overflow-hidden',
                view === 'week' && 'border-r border-border-subtle last:border-r-0',
                view === 'week' && dateKey === todayKey && 'bg-calendar-grid-today',
              )}
            >
              {visible.map((item) => {
                if (item.kind === 'deadline' && item.task) {
                  const task = item.task;
                  const colors = goalColors(task.goalId);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      title={`${task.title} — deadline. Click to mark done.`}
                      onClick={() => onToggleTaskComplete(task)}
                      className={cn(
                        'inline-flex min-w-0 max-w-full items-center gap-1 rounded-md border border-dashed border-border bg-card px-1.5 text-caption text-muted-foreground transition-colors hover:bg-hover hover:text-foreground',
                        compact ? 'min-h-12 min-w-12 shrink-0' : 'h-6',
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
                  <button
                    key={item.id}
                    type="button"
                    title={item.title}
                    onClick={() => {
                      if (item.block && item.occurrenceDate) onSelectBlock(item.block.id, item.occurrenceDate);
                    }}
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
