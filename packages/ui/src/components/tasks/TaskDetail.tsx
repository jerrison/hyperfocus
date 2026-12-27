import { useEffect, useState } from 'react';
import {
  ArrowDown01Icon,
  ArrowUp01Icon,
  Cancel01Icon,
  CheckIcon,
  Delete01Icon,
  Plus,
} from '@hugeicons/core-free-icons';
import { useQueryClient } from '@tanstack/react-query';
import { Play } from 'lucide-react';
import {
  addTasksToStack,
  buildRecurrence,
  canCompleteTask,
  createSubtask,
  deleteTasksCascade,
  describeRecurrence,
  isTaskCompletedOn,
  milestonesForGoal,
  moveOrdered,
  nextOrder,
  parseRecurrence,
  recurrenceCount,
  removeTasksFromStack,
  sortGoals,
  sortSubtasks,
  toDateKey,
  type DateKey,
  type GoalId,
  type MilestoneId,
  type Subtask,
  type Task,
} from '@superfocus/core';
import { toast } from 'sonner';
import {
  queryKeys,
  useBlocks,
  useDeleteSubtask,
  useGoals,
  useMilestones,
  useSaveSubtask,
  useSaveSubtasks,
  useSaveTask,
  useSubtasks,
  useTasks,
} from '../../data/queries';
import { useLocalStore } from '../../data/LocalStoreContext';
import { useFocus } from '../../focus/FocusContext';
import { cn } from '../../lib/cn';
import { formatEstimate, formatLongDate } from '../../lib/format';
import { Icon } from '../../lib/icons';
import { IconButton } from '../ui/IconButton';
import { ToggleRow } from '../ui/ToggleRow';

const RECURRENCE_PRESETS: readonly { value: string; label: string }[] = [
  { value: '', label: 'None' },
  { value: 'FREQ=DAILY', label: 'Every day' },
  { value: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR', label: 'Every weekday' },
  { value: 'FREQ=WEEKLY', label: 'Every week' },
  { value: 'FREQ=WEEKLY;INTERVAL=2', label: 'Every 2 weeks' },
  { value: 'FREQ=WEEKLY;BYDAY=SA,SU', label: 'Weekends' },
  { value: 'custom', label: 'Custom…' },
];

const PRESET_VALUES = new Set(RECURRENCE_PRESETS.map((preset) => preset.value).filter((value) => value && value !== 'custom'));

const WEEKDAY_TOGGLES: readonly { day: number; label: string }[] = [
  { day: 1, label: 'Monday' },
  { day: 2, label: 'Tuesday' },
  { day: 3, label: 'Wednesday' },
  { day: 4, label: 'Thursday' },
  { day: 5, label: 'Friday' },
  { day: 6, label: 'Saturday' },
  { day: 0, label: 'Sunday' },
];

function SubtaskRow({
  subtask,
  index,
  total,
  onToggle,
  onRename,
  onMove,
  onDelete,
}: {
  subtask: Subtask;
  index: number;
  total: number;
  onToggle: (subtask: Subtask) => void;
  onRename: (subtask: Subtask, title: string) => void;
  onMove: (subtask: Subtask, direction: 'up' | 'down') => void;
  onDelete: (subtask: Subtask) => void;
}) {
  const [title, setTitle] = useState(subtask.title);
  const completed = subtask.completedAt !== null;

  useEffect(() => {
    setTitle(subtask.title);
  }, [subtask.title]);

  const commit = () => {
    const next = title.trim();
    if (!next) {
      setTitle(subtask.title);
      return;
    }
    if (next !== subtask.title) onRename(subtask, next);
  };

  return (
    <li className="flex items-center gap-1.5 rounded-lg px-1 py-0.5 hover:bg-hover">
      <button
        type="button"
        aria-label={completed ? `Reopen subtask ${subtask.title}` : `Complete subtask ${subtask.title}`}
        aria-pressed={completed}
        onClick={() => onToggle(subtask)}
        className={cn(
          'flex size-4 shrink-0 items-center justify-center rounded border transition-colors',
          completed
            ? 'border-success-strong bg-success-strong text-white'
            : 'border-border-strong bg-card text-transparent hover:border-foreground',
        )}
      >
        <Icon icon={CheckIcon} size={11} />
      </button>
      <input
        aria-label={`Subtask title: ${subtask.title}`}
        value={title}
        onChange={(event) => setTitle(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            event.currentTarget.blur();
          } else if (event.key === 'Escape') {
            event.preventDefault();
            setTitle(subtask.title);
            event.currentTarget.blur();
          }
        }}
        className={cn(
          'min-w-0 flex-1 rounded-md border border-transparent bg-transparent px-1 py-0.5 text-body text-foreground outline-none focus-visible:border-focus',
          completed && 'text-muted-foreground line-through',
        )}
      />
      <IconButton
        label={`Move subtask up: ${subtask.title}`}
        size="sm"
        disabled={index === 0}
        onClick={() => onMove(subtask, 'up')}
      >
        <Icon icon={ArrowUp01Icon} size={13} />
      </IconButton>
      <IconButton
        label={`Move subtask down: ${subtask.title}`}
        size="sm"
        disabled={index === total - 1}
        onClick={() => onMove(subtask, 'down')}
      >
        <Icon icon={ArrowDown01Icon} size={13} />
      </IconButton>
      <IconButton label={`Delete subtask: ${subtask.title}`} size="sm" onClick={() => onDelete(subtask)}>
        <Icon icon={Delete01Icon} size={13} />
      </IconButton>
    </li>
  );
}

export function TaskDetail({ task, onClose }: { task: Task; onClose: () => void }) {
  const store = useLocalStore();
  const { snapshot, command } = useFocus();
  const queryClient = useQueryClient();
  const goals = useGoals().data ?? [];
  const milestones = useMilestones().data ?? [];
  const subtasks = useSubtasks().data ?? [];
  const tasks = useTasks().data ?? [];
  const blocks = useBlocks().data ?? [];
  const saveTask = useSaveTask();
  const saveSubtask = useSaveSubtask();
  const saveSubtasks = useSaveSubtasks();
  const deleteSubtask = useDeleteSubtask();
  const todayKey = toDateKey(new Date());
  const nowIso = new Date().toISOString();

  const [title, setTitle] = useState(task.title);
  const [notes, setNotes] = useState(task.notes);
  const [newSubtask, setNewSubtask] = useState('');
  const [customRecurrenceOpen, setCustomRecurrenceOpen] = useState(false);

  useEffect(() => {
    setTitle(task.title);
    setNotes(task.notes);
  }, [task.id, task.title, task.notes]);

  useEffect(() => {
    setCustomRecurrenceOpen(false);
  }, [task.id]);

  const latestTask = (): Task =>
    queryClient.getQueryData<Task[]>(queryKeys.tasks)?.find((item) => item.id === task.id) ?? task;

  const save = (changes: Partial<Task>) => {
    saveTask.mutate({ ...latestTask(), ...changes });
  };

  const commitTitle = () => {
    const next = title.trim();
    if (!next) {
      setTitle(task.title);
      return;
    }
    if (next !== task.title) save({ title: next });
  };

  const goalOptions = sortGoals(goals.filter((goal) => !goal.archived || goal.id === task.goalId));
  const goalMilestones = task.goalId ? milestonesForGoal(milestones, task.goalId) : [];
  const taskSubtasks = sortSubtasks(subtasks.filter((subtask) => subtask.taskId === task.id));
  const completedSubtasks = taskSubtasks.filter((subtask) => subtask.completedAt !== null).length;

  const recurrenceValue =
    customRecurrenceOpen || (task.recurrence !== null && !PRESET_VALUES.has(task.recurrence))
      ? 'custom'
      : task.recurrence === null
        ? ''
        : task.recurrence;
  const parsedRecurrence = parseRecurrence(task.recurrence) ?? { frequency: 'weekly' as const, interval: 1, weekdays: [1] };
  const count = recurrenceCount(task.recurrence);
  const recurrenceLabel = describeRecurrence(task.recurrence);

  const updateRecurrence = (changes: {
    frequency?: 'daily' | 'weekly';
    interval?: number;
    weekdays?: number[] | null;
    count?: number | null;
  }) => {
    const current = latestTask();
    const parsed = parseRecurrence(current.recurrence) ?? { frequency: 'weekly' as const, interval: 1, weekdays: [1] };
    const currentCount = recurrenceCount(current.recurrence);
    const frequency = changes.frequency ?? parsed.frequency;
    const interval = changes.interval ?? parsed.interval;
    const weekdays = changes.weekdays !== undefined ? changes.weekdays : parsed.weekdays;
    const nextCount = changes.count !== undefined ? changes.count : currentCount;
    save({
      recurrence: buildRecurrence({
        frequency,
        interval,
        weekdays: frequency === 'weekly' ? weekdays : null,
        count: nextCount,
      }),
    });
  };

  const changeRecurrencePreset = (value: string) => {
    if (value === 'custom') {
      setCustomRecurrenceOpen(true);
      return;
    }
    setCustomRecurrenceOpen(false);
    save({ recurrence: value || null });
  };

  const toggleWeekday = (day: number) => {
    const parsed = parseRecurrence(latestTask().recurrence) ?? { frequency: 'weekly' as const, interval: 1, weekdays: [1] };
    const current = parsed.weekdays ?? [];
    const next = current.includes(day) ? current.filter((item) => item !== day) : [...current, day].sort((a, b) => a - b);
    updateRecurrence({ weekdays: next.length > 0 ? next : null });
  };

  const addSubtask = () => {
    const nextTitle = newSubtask.trim();
    if (!nextTitle) return;
    saveSubtask.mutate(createSubtask({ taskId: task.id, title: nextTitle, order: nextOrder(taskSubtasks) }));
    setNewSubtask('');
  };

  const toggleSubtask = (subtask: Subtask) => {
    saveSubtask.mutate({ ...subtask, completedAt: subtask.completedAt ? null : nowIso });
  };

  const renameSubtask = (subtask: Subtask, nextTitle: string) => {
    saveSubtask.mutate({ ...subtask, title: nextTitle });
  };

  const moveSubtask = (subtask: Subtask, direction: 'up' | 'down') => {
    saveSubtasks.mutate(moveOrdered(taskSubtasks, subtask.id, direction));
  };

  const removeSubtask = (subtask: Subtask) => {
    deleteSubtask.mutate(subtask.id);
  };

  const inStack = task.plannedFor === todayKey;
  const toggleStack = () => {
    const updated = inStack
      ? removeTasksFromStack(tasks, new Set([task.id]))
      : addTasksToStack(tasks, new Set([task.id]), todayKey);
    const next = updated.find((item) => item.id === task.id);
    if (next) saveTask.mutate(next);
  };

  const removeTask = async () => {
    const result = deleteTasksCascade(tasks, subtasks, new Set([task.id]), blocks);
    const remainingTaskIds = new Set(result.tasks.map((item) => item.id));
    const remainingSubtaskIds = new Set(result.subtasks.map((item) => item.id));
    const remainingBlockIds = new Set(result.blocks.map((item) => item.id));
    for (const item of tasks) if (!remainingTaskIds.has(item.id)) await store.tasks.delete(item.id);
    for (const item of subtasks) if (!remainingSubtaskIds.has(item.id)) await store.subtasks.delete(item.id);
    for (const item of blocks) if (!remainingBlockIds.has(item.id)) await store.blocks.delete(item.id);
    await queryClient.invalidateQueries();
    onClose();
    toast('Deleted task.');
  };

  const finishable = canCompleteTask(task);
  const doneToday = task.isHabit ? isTaskCompletedOn(task, todayKey) : task.completedAt !== null;
  const doneLabel = task.isHabit
    ? doneToday
      ? 'Reopen habit'
      : 'Mark habit done today'
    : doneToday
      ? 'Reopen task'
      : 'Mark as done';

  return (
    <aside
      aria-label="Task detail"
      className="flex w-[364px] shrink-0 flex-col gap-3 overflow-y-auto rounded-xl border border-border bg-card p-4"
    >
      <div className="flex items-center justify-between gap-2">
        <p className="text-caption font-medium text-muted-foreground">Task detail</p>
        <IconButton label="Close task detail" size="sm" onClick={onClose}>
          <Icon icon={Cancel01Icon} size={14} />
        </IconButton>
      </div>

      <input
        aria-label="Task title"
        value={title}
        onChange={(event) => setTitle(event.target.value)}
        onBlur={commitTitle}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            event.currentTarget.blur();
          } else if (event.key === 'Escape') {
            event.preventDefault();
            setTitle(task.title);
            event.currentTarget.blur();
          }
        }}
        className="h-9 w-full rounded-lg border border-border bg-card px-2.5 text-body font-medium text-foreground outline-none focus-visible:border-focus"
      />

      {finishable ? (
        <button
          type="button"
          onClick={() => save({ completedAt: doneToday ? null : nowIso })}
          className={cn(
            'inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border text-caption font-medium transition-colors',
            doneToday
              ? 'border-border bg-card text-foreground hover:bg-hover'
              : 'border-success-strong bg-success-surface text-success-text hover:bg-success-surface/70',
          )}
        >
          <Icon icon={CheckIcon} size={14} />
          {doneLabel}
        </button>
      ) : (
        <p className="rounded-lg border border-border-subtle bg-surface-2 px-2.5 py-1.5 text-caption text-muted-foreground">
          Repeats — recurring tasks stay open.
        </p>
      )}

      {!doneToday && task.completedAt === null ? (
        <button
          type="button"
          aria-label={`Start focus on ${task.title}`}
          disabled={snapshot.status !== 'idle'}
          onClick={() => void command({ type: 'startTask', taskId: task.id })}
          className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-border bg-card text-caption font-medium text-foreground transition-colors hover:bg-hover disabled:opacity-50"
        >
          <Play className="size-3.5" aria-hidden="true" />
          {snapshot.status === 'idle' ? 'Start focus' : 'Focus in progress'}
        </button>
      ) : null}

      <label className="flex flex-col gap-1 text-caption text-muted-foreground">
        Goal
        <select
          aria-label="Task goal"
          value={task.goalId ?? ''}
          onChange={(event) => {
            if (!event.target.value) return;
            const goalId = event.target.value as GoalId;
            const milestoneId =
              task.milestoneId && milestones.some((milestone) => milestone.id === task.milestoneId && milestone.goalId === goalId)
                ? task.milestoneId
                : null;
            save({ goalId, milestoneId });
          }}
          className="h-8 w-full rounded-lg border border-border bg-card px-2 text-body text-foreground outline-none focus-visible:border-focus"
        >
          {goalOptions.map((goal) => (
            <option key={goal.id} value={goal.id}>
              {goal.name}
            </option>
          ))}
        </select>
      </label>

      <div className="grid grid-cols-2 gap-2">
        <label className="flex flex-col gap-1 text-caption text-muted-foreground">
          Estimate (minutes)
          <input
            type="number"
            min={1}
            step={5}
            aria-label="Estimate (minutes)"
            value={task.estimatedMinutes ?? ''}
            onChange={(event) => {
              const raw = event.target.value;
              if (raw === '') {
                save({ estimatedMinutes: null });
                return;
              }
              const parsed = Number(raw);
              if (!Number.isFinite(parsed) || parsed <= 0) return;
              save({ estimatedMinutes: Math.round(parsed) });
            }}
            placeholder="None"
            className="h-8 w-full rounded-lg border border-border bg-card px-2 text-body text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-focus"
          />
        </label>
        <label className="flex flex-col gap-1 text-caption text-muted-foreground">
          Deadline
          <input
            type="date"
            aria-label="Deadline"
            value={task.deadline ?? ''}
            onChange={(event) => save({ deadline: (event.target.value || null) as DateKey | null })}
            className="h-8 w-full rounded-lg border border-border bg-card px-2 text-body text-foreground outline-none focus-visible:border-focus"
          />
        </label>
      </div>
      <div className="flex items-center justify-between gap-2 text-caption text-muted-foreground">
        <span>{task.estimatedMinutes ? `Estimated ${formatEstimate(task.estimatedMinutes)}` : 'No estimate'}</span>
        {task.deadline ? (
          <button
            type="button"
            onClick={() => save({ deadline: null })}
            className="rounded-md px-1.5 py-0.5 text-caption text-foreground transition-colors hover:bg-hover"
          >
            Clear deadline
          </button>
        ) : null}
      </div>

      <label className="flex flex-col gap-1 text-caption text-muted-foreground">
        Milestone
        <select
          aria-label="Milestone"
          value={task.milestoneId ?? ''}
          onChange={(event) => save({ milestoneId: event.target.value ? (event.target.value as MilestoneId) : null })}
          disabled={goalMilestones.length === 0}
          className="h-8 w-full rounded-lg border border-border bg-card px-2 text-body text-foreground outline-none focus-visible:border-focus disabled:opacity-60"
        >
          <option value="">No milestone</option>
          {goalMilestones.map((milestone) => (
            <option key={milestone.id} value={milestone.id}>
              {milestone.title}
            </option>
          ))}
        </select>
      </label>

      <label className="flex flex-col gap-1 text-caption text-muted-foreground">
        Recurrence
        <select
          aria-label="Recurrence"
          value={recurrenceValue}
          onChange={(event) => changeRecurrencePreset(event.target.value)}
          className="h-8 w-full rounded-lg border border-border bg-card px-2 text-body text-foreground outline-none focus-visible:border-focus"
        >
          {RECURRENCE_PRESETS.map((preset) => (
            <option key={preset.value} value={preset.value}>
              {preset.label}
            </option>
          ))}
        </select>
      </label>

      {recurrenceValue === 'custom' ? (
        <div className="flex flex-col gap-2 rounded-lg border border-border-subtle bg-surface-2 p-2.5">
          <div className="grid grid-cols-2 gap-2">
            <label className="flex flex-col gap-1 text-caption text-muted-foreground">
              Repeat interval
              <input
                type="number"
                min={1}
                max={52}
                aria-label="Repeat interval"
                value={parsedRecurrence.interval}
                onChange={(event) => {
                  const parsed = Number(event.target.value);
                  if (!Number.isFinite(parsed) || parsed < 1) return;
                  updateRecurrence({ interval: Math.min(52, Math.round(parsed)) });
                }}
                className="h-8 w-full rounded-lg border border-border bg-card px-2 text-body text-foreground outline-none focus-visible:border-focus"
              />
            </label>
            <label className="flex flex-col gap-1 text-caption text-muted-foreground">
              Repeat unit
              <select
                aria-label="Repeat unit"
                value={parsedRecurrence.frequency}
                onChange={(event) =>
                  updateRecurrence({
                    frequency: event.target.value === 'daily' ? 'daily' : 'weekly',
                    weekdays: event.target.value === 'daily' ? null : (parsedRecurrence.weekdays ?? [1]),
                  })
                }
                className="h-8 w-full rounded-lg border border-border bg-card px-2 text-body text-foreground outline-none focus-visible:border-focus"
              >
                <option value="daily">Days</option>
                <option value="weekly">Weeks</option>
              </select>
            </label>
          </div>
          {parsedRecurrence.frequency === 'weekly' ? (
            <div className="flex flex-col gap-1">
              <span className="text-caption text-muted-foreground">Repeat on</span>
              <div role="group" aria-label="Repeat on" className="flex flex-wrap gap-1">
                {WEEKDAY_TOGGLES.map(({ day, label }) => {
                  const active = parsedRecurrence.weekdays?.includes(day) ?? false;
                  return (
                    <button
                      key={day}
                      type="button"
                      aria-label={`Repeat on ${label}`}
                      aria-pressed={active}
                      onClick={() => toggleWeekday(day)}
                      className={cn(
                        'h-7 min-w-9 rounded-md border px-1.5 text-caption transition-colors',
                        active
                          ? 'border-primary bg-primary font-medium text-primary-foreground'
                          : 'border-border bg-card text-foreground hover:bg-hover',
                      )}
                    >
                      {label.slice(0, 2)}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}
          <label className="flex flex-col gap-1 text-caption text-muted-foreground">
            Number of occurrences
            <input
              type="number"
              min={1}
              aria-label="Number of occurrences"
              value={count ?? ''}
              placeholder="Never ends"
              onChange={(event) => {
                const raw = event.target.value;
                if (raw === '') {
                  updateRecurrence({ count: null });
                  return;
                }
                const parsed = Number(raw);
                if (!Number.isFinite(parsed) || parsed < 1) return;
                updateRecurrence({ count: Math.round(parsed) });
              }}
              className="h-8 w-full rounded-lg border border-border bg-card px-2 text-body text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-focus"
            />
          </label>
          {recurrenceLabel ? <p className="text-caption text-muted-foreground">{recurrenceLabel}</p> : null}
        </div>
      ) : recurrenceLabel ? (
        <p className="-mt-1 text-caption text-muted-foreground">{recurrenceLabel}</p>
      ) : null}

      <ToggleRow label="Habit" checked={task.isHabit} onCheckedChange={(checked) => save({ isHabit: checked })} />
      {task.isHabit ? (
        <p className="-mt-1 text-caption text-muted-foreground">
          Habits stay in your list when done today and are left out of the focus score.
        </p>
      ) : null}

      <div className="flex flex-col gap-1">
        <button
          type="button"
          onClick={toggleStack}
          className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-border bg-card text-caption font-medium text-foreground transition-colors hover:bg-hover"
        >
          {inStack ? 'Remove from Stack' : 'Add to Stack'}
        </button>
        {task.plannedFor ? (
          <p className="text-center text-caption text-muted-foreground">In Stack for {formatLongDate(task.plannedFor)}</p>
        ) : null}
      </div>

      <label className="flex flex-col gap-1 text-caption text-muted-foreground">
        Notes
        <textarea
          aria-label="Task notes"
          rows={4}
          value={notes}
          onChange={(event) => setNotes(event.target.value)}
          onBlur={() => {
            if (notes !== task.notes) save({ notes });
          }}
          placeholder="Add notes…"
          className="w-full resize-none rounded-lg border border-border bg-card px-2.5 py-2 text-body text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-focus"
        />
      </label>

      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between">
          <h3 className="text-caption font-medium text-muted-foreground">Subtasks</h3>
          <span className="text-caption text-muted-foreground tabular-nums">
            {completedSubtasks}/{taskSubtasks.length}
          </span>
        </div>
        {taskSubtasks.length > 0 ? (
          <ul aria-label="Subtasks" className="flex flex-col">
            {taskSubtasks.map((subtask, index) => (
              <SubtaskRow
                key={subtask.id}
                subtask={subtask}
                index={index}
                total={taskSubtasks.length}
                onToggle={toggleSubtask}
                onRename={renameSubtask}
                onMove={moveSubtask}
                onDelete={removeSubtask}
              />
            ))}
          </ul>
        ) : null}
        <div className="flex items-center gap-1.5">
          <Icon icon={Plus} size={13} className="shrink-0 text-muted-foreground" />
          <input
            aria-label="Add subtask"
            value={newSubtask}
            onChange={(event) => setNewSubtask(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                addSubtask();
              } else if (event.key === 'Escape') {
                event.preventDefault();
                setNewSubtask('');
              }
            }}
            placeholder="Add subtask..."
            className="h-7 min-w-0 flex-1 rounded-md border border-border bg-card px-2 text-caption text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-focus"
          />
          <button
            type="button"
            onClick={addSubtask}
            disabled={!newSubtask.trim()}
            className="inline-flex h-7 items-center rounded-md border border-border bg-card px-2 text-caption font-medium text-foreground transition-colors hover:bg-hover disabled:pointer-events-none disabled:opacity-50"
          >
            Add subtask
          </button>
        </div>
      </div>

      <button
        type="button"
        onClick={() => void removeTask()}
        className="mt-auto inline-flex h-8 items-center justify-center gap-1.5 rounded-lg bg-destructive-surface text-caption font-medium text-destructive-text transition-colors hover:bg-destructive-surface-hover"
      >
        <Icon icon={Delete01Icon} size={14} />
        Delete task
      </button>
    </aside>
  );
}
