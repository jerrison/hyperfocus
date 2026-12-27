import {
  ArrowDown01Icon,
  ArrowUp01Icon,
  Cancel01Icon,
  CheckIcon,
} from '@hugeicons/core-free-icons';
import { Play } from 'lucide-react';
import { canCompleteTask, isTaskCompletedOn, stackTasks, type DateKey, type Goal, type Task } from '@superfocus/core';
import { useFocus } from '../../focus/FocusContext';
import { cn } from '../../lib/cn';
import { formatEstimate, formatLongDate } from '../../lib/format';
import { resolveGoalColors } from '../../lib/goalColors';
import { Icon, goalIcon } from '../../lib/icons';
import { useUiStore } from '../../state/uiStore';
import { IconButton } from '../ui/IconButton';

export interface StackSectionProps {
  tasks: Task[];
  goals: Goal[];
  todayKey: DateKey;
  onSelectTask: (task: Task) => void;
  onToggleTask: (task: Task) => void;
  onMoveTask: (task: Task, direction: 'up' | 'down') => void;
  onRemoveTask: (task: Task) => void;
}

export function StackSection({
  tasks,
  goals,
  todayKey,
  onSelectTask,
  onToggleTask,
  onMoveTask,
  onRemoveTask,
}: StackSectionProps) {
  const theme = useUiStore((state) => state.theme);
  const isDark = theme === 'dark';
  const { snapshot, command } = useFocus();
  const archivedGoalIds = new Set(goals.filter((goal) => goal.archived).map((goal) => goal.id));
  const items = stackTasks(tasks, todayKey).filter((task) => !task.goalId || !archivedGoalIds.has(task.goalId));

  return (
    <section aria-label="Stack" className="flex flex-col gap-1.5 rounded-xl border border-border bg-surface-1 p-3">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-body font-semibold text-foreground">Stack</h2>
        <span className="text-caption text-muted-foreground">
          Today · {formatLongDate(todayKey)} · {items.length} {items.length === 1 ? 'task' : 'tasks'}
        </span>
      </div>
      {items.length === 0 ? (
        <p className="text-caption text-muted-foreground">
          No tasks in your Stack. Open a task and choose Add to Stack to plan it for today.
        </p>
      ) : (
        <ol aria-label="Stack tasks" className="flex flex-col gap-0.5">
          {items.map((task, index) => {
            const goal = task.goalId ? goals.find((item) => item.id === task.goalId) : undefined;
            const colors = resolveGoalColors(goal?.color, isDark);
            const finishable = canCompleteTask(task);
            const done = task.isHabit ? isTaskCompletedOn(task, todayKey) : task.completedAt !== null;
            const estimate = formatEstimate(task.estimatedMinutes);
            return (
              <li key={task.id} className="flex items-center gap-2 rounded-lg px-1.5 py-1 hover:bg-hover">
                <span className="w-4 shrink-0 text-center text-caption text-muted-foreground tabular-nums">
                  {index + 1}
                </span>
                <span className="flex size-4 shrink-0 items-center justify-center" style={{ color: colors.lineColor }}>
                  <Icon icon={goalIcon(goal?.icon ?? 'inbox')} size={14} />
                </span>
                <button
                  type="button"
                  onClick={() => onSelectTask(task)}
                  className="min-w-0 flex-1 truncate text-left text-body text-foreground hover:underline"
                >
                  {task.title}
                </button>
                {estimate ? <span className="shrink-0 text-caption text-muted-foreground">{estimate}</span> : null}
                <IconButton
                  label={`Start focus on ${task.title}`}
                  size="sm"
                  disabled={snapshot.status !== 'idle'}
                  onClick={() => void command({ type: 'startTask', taskId: task.id })}
                >
                  <Play className="size-3" aria-hidden="true" />
                </IconButton>
                {finishable ? (
                  <button
                    type="button"
                    aria-label={done ? `Reopen stack task ${task.title}` : `Complete stack task ${task.title}`}
                    onClick={() => onToggleTask(task)}
                    className={cn(
                      'flex size-4 shrink-0 items-center justify-center rounded border transition-colors',
                      done
                        ? 'border-success-strong bg-success-strong text-white'
                        : 'border-border-strong bg-card text-transparent hover:border-foreground',
                    )}
                  >
                    <Icon icon={CheckIcon} size={11} />
                  </button>
                ) : null}
                <IconButton
                  label={`Move stack task up: ${task.title}`}
                  size="sm"
                  disabled={index === 0}
                  onClick={() => onMoveTask(task, 'up')}
                >
                  <Icon icon={ArrowUp01Icon} size={13} />
                </IconButton>
                <IconButton
                  label={`Move stack task down: ${task.title}`}
                  size="sm"
                  disabled={index === items.length - 1}
                  onClick={() => onMoveTask(task, 'down')}
                >
                  <Icon icon={ArrowDown01Icon} size={13} />
                </IconButton>
                <IconButton label={`Remove ${task.title} from Stack`} size="sm" onClick={() => onRemoveTask(task)}>
                  <Icon icon={Cancel01Icon} size={13} />
                </IconButton>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
