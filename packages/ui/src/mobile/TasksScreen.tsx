import { useEffect, useMemo, useState } from 'react';
import { Check, Clock, Flag, Play, Plus, Repeat, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import {
  addTasksToStack,
  canCompleteTask,
  createSubtask,
  createTask,
  ensureInbox,
  goalTasks,
  isTaskCompletedOn,
  nextOrder,
  removeTasksFromStack,
  sortGoals,
  sortSubtasks,
  toDateKey,
  type DateKey,
  type FocusSession,
  type Goal,
  type Milestone,
  type Subtask,
  type Task,
} from '@superfocus/core';
import {
  useDeleteSubtask,
  useDeleteTask,
  useFocusSessions,
  useGoals,
  useMilestones,
  useSaveSubtask,
  useSaveTask,
  useSubtasks,
  useTasks,
} from '../data/queries';
import { useFocus } from '../focus/FocusContext';
import { setTaskCompleted } from '../lib/blockActions';
import { cn } from '../lib/cn';
import { haptic } from './native';
import { formatDateChip, formatMinutesShort, Segmented, Sheet, useNow } from './ui';
import { AvatarButton } from './ui';
import { resolveGoalColors } from '../lib/goalColors';
import { goalIcon, Icon } from '../lib/icons';
import { useResolvedTheme } from '../state/uiStore';

type TaskFilter = 'all' | 'open' | 'done';

const FILTERS: readonly { value: TaskFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'open', label: 'Open' },
  { value: 'done', label: 'Done' },
];

const EMPTY_GOALS: Goal[] = [];
const EMPTY_TASKS: Task[] = [];
const EMPTY_MILESTONES: Milestone[] = [];
const EMPTY_SUBTASKS: Subtask[] = [];
const EMPTY_FOCUS_SESSIONS: FocusSession[] = [];

export interface TasksScreenProps {
  displayName: string;
  onOpenSettings: () => void;
  selectedTaskId: string | null;
  onSelectTask: (taskId: string | null) => void;
  onStartFocus: () => void;
}

export function TasksScreen({
  displayName,
  onOpenSettings,
  selectedTaskId,
  onSelectTask,
  onStartFocus,
}: TasksScreenProps) {
  const now = useNow(60_000);
  const todayKey = toDateKey(now);
  const goals = useGoals().data ?? EMPTY_GOALS;
  const tasks = useTasks().data ?? EMPTY_TASKS;
  const milestones = useMilestones().data ?? EMPTY_MILESTONES;
  const subtasks = useSubtasks().data ?? EMPTY_SUBTASKS;
  const saveTask = useSaveTask();
  const saveSubtask = useSaveSubtask();
  const deleteSubtask = useDeleteSubtask();
  const deleteTask = useDeleteTask();
  const focusSessions = useFocusSessions().data ?? EMPTY_FOCUS_SESSIONS;
  const { snapshot, command } = useFocus();
  const isDark = useResolvedTheme() === 'dark';

  const [filter, setFilter] = useState<TaskFilter>('open');
  const [addingGoalId, setAddingGoalId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState('');
  const [search, setSearch] = useState('');
  const [taskDirty, setTaskDirty] = useState(false);

  const selectedTask = selectedTaskId ? (tasks.find((task) => task.id === selectedTaskId) ?? null) : null;

  const visibleGoals = useMemo(
    () => sortGoals(goals.filter((goal) => !goal.archived)),
    [goals],
  );
  const groups = useMemo(() => {
    const list = visibleGoals.map((goal) => ({ goal, tasks: goalTasks(tasks, goal.id), synthetic: false }));
    const unassigned = tasks.filter((task) => !task.goalId);
    if (unassigned.length > 0) {
      const inboxGroup = list.find((item) => item.goal.kind === 'inbox');
      if (inboxGroup) inboxGroup.tasks = [...inboxGroup.tasks, ...unassigned];
      else {
        const { inbox } = ensureInbox(visibleGoals);
        list.unshift({ goal: { ...inbox, name: 'Unassigned' }, tasks: unassigned, synthetic: true });
      }
    }
    return list;
  }, [visibleGoals, tasks]);
  const archivedGoalIds = useMemo(() => new Set(goals.filter((goal) => goal.archived).map((goal) => goal.id)), [goals]);

  const matchesFilter = (task: Task): boolean => {
    if (task.goalId && archivedGoalIds.has(task.goalId)) return false;
    const query = search.trim().toLowerCase();
    if (query && !task.title.toLowerCase().includes(query) && !task.notes.toLowerCase().includes(query)) return false;
    if (filter === 'all') return true;
    const done = task.isHabit ? isTaskCompletedOn(task, todayKey) : task.completedAt !== null;
    return filter === 'done' ? done : !done;
  };

  const stack = tasks
    .filter(
      (task) =>
        task.plannedFor === todayKey &&
        !task.isHabit &&
        task.completedAt === null &&
        (!task.goalId || !archivedGoalIds.has(task.goalId)),
    )
    .sort((a, b) => (a.plannedOrder ?? 0) - (b.plannedOrder ?? 0));

  const liveSessionTaskId =
    snapshot.status !== 'idle'
      ? (focusSessions.find((session) => session.status === 'active' || session.status === 'paused')?.taskId ?? null)
      : null;

  const startTaskFocus = async (task: Task) => {
    if (snapshot.status !== 'idle') {
      onStartFocus();
      return;
    }
    await command({ type: 'startTask', taskId: task.id });
    onStartFocus();
  };

  const toggleTask = (task: Task) => {
    if (!canCompleteTask(task)) return;
    const done = task.isHabit ? isTaskCompletedOn(task, todayKey) : task.completedAt !== null;
    haptic();
    void setTaskCompleted(task, !done, saveTask, todayKey);
  };

  const commitNewTask = async (goalId: string | null) => {
    const title = draftTitle.trim();
    setAddingGoalId(null);
    setDraftTitle('');
    if (!title) return;
    const order = nextOrder(goalTasks(tasks, goalId as Goal['id']));
    const task = createTask({ title, goalId: goalId as Goal['id'] | null, order, now });
    await saveTask.mutateAsync(task);
    toast('Task added');
  };

  const addToStack = (task: Task) => {
    const next = addTasksToStack(tasks, new Set([task.id]), todayKey).find((item) => item.id === task.id);
    if (next) saveTask.mutate(next);
  };

  const removeFromStack = (task: Task) => {
    const next = removeTasksFromStack(tasks, new Set([task.id])).find((item) => item.id === task.id);
    if (next) saveTask.mutate(next);
  };

  const goalById = new Map(goals.map((goal) => [goal.id, goal]));

  return (
    <section aria-label="My tasks" className="relative flex min-h-0 flex-1 flex-col bg-card">
      <div className="flex h-12 shrink-0 items-center justify-between gap-2 px-4">
        <AvatarButton name={displayName} onClick={onOpenSettings} />
        <h1 className="text-body font-semibold text-foreground">My tasks</h1>
        <button
          type="button"
          aria-label="New task"
          onClick={() => {
            setAddingGoalId(visibleGoals.find((goal) => goal.kind === 'inbox')?.id ?? visibleGoals[0]?.id ?? null);
            setDraftTitle('');
          }}
          className="flex size-8 items-center justify-center rounded-full bg-secondary text-foreground"
        >
          <Plus className="size-4" aria-hidden="true" />
        </button>
      </div>

      <div className="flex shrink-0 flex-col gap-2 px-4 pb-2">
        <div className="flex items-center gap-2">
          <Segmented options={FILTERS} value={filter} onChange={setFilter} ariaLabel="Task filter" />
          <input
            aria-label="Search tasks"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search…"
            className="h-8 min-w-0 flex-1 rounded-full border border-border bg-card px-3 text-caption text-foreground outline-none placeholder:text-muted-foreground"
          />
        </div>
        {addingGoalId !== null || draftTitle.length > 0 ? (
          <div className="flex items-center gap-1.5 rounded-xl border border-border bg-surface-1 p-2">
            <select
              aria-label="New task goal"
              value={addingGoalId ?? ''}
              onChange={(event) => setAddingGoalId(event.target.value)}
              className="h-8 max-w-32 rounded-lg border border-border bg-card px-2 text-caption text-foreground"
            >
              {visibleGoals.map((goal) => (
                <option key={goal.id} value={goal.id}>
                  {goal.name}
                </option>
              ))}
            </select>
            <input
              autoFocus
              aria-label="New task title"
              value={draftTitle}
              onChange={(event) => setDraftTitle(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  void commitNewTask(addingGoalId);
                } else if (event.key === 'Escape') {
                  setAddingGoalId(null);
                  setDraftTitle('');
                }
              }}
              placeholder="Task name…"
              className="h-8 min-w-0 flex-1 rounded-lg border border-border bg-card px-2 text-body text-foreground outline-none placeholder:text-muted-foreground"
            />
            <button
              type="button"
              disabled={!draftTitle.trim()}
              onClick={() => void commitNewTask(addingGoalId)}
              className="h-8 shrink-0 rounded-full bg-primary px-3 text-caption font-medium text-primary-foreground disabled:opacity-40"
            >
              Add
            </button>
          </div>
        ) : null}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-24">
        {stack.length > 0 ? (
          <section aria-label="Today's Stack" className="mb-3 flex flex-col gap-1.5 rounded-xl border border-border bg-surface-1 p-2.5">
            <p className="text-caption font-medium text-muted-foreground">In your Stack today · {stack.length}</p>
            {stack.map((task) => {
              const goal = task.goalId ? goalById.get(task.goalId) : undefined;
              return (
                <div key={task.id} className="flex items-center gap-2">
                  <span
                    className="flex size-5 shrink-0 items-center justify-center rounded-md"
                    style={{ color: resolveGoalColors(goal?.color, isDark).lineColor }}
                  >
                    <Icon icon={goalIcon(goal?.icon ?? 'inbox')} size={13} />
                  </span>
                  <button type="button" onClick={() => onSelectTask(task.id)} className="min-w-0 flex-1 truncate text-left text-body text-foreground">
                    {task.title}
                  </button>
                  <button
                    type="button"
                    aria-label={`Start focus on ${task.title}`}
                    onClick={() => void startTaskFocus(task)}
                    className="flex size-7 items-center justify-center rounded-full border border-border bg-card text-foreground"
                  >
                    <Play className="size-3" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    aria-label={`Remove ${task.title} from Stack`}
                    onClick={() => removeFromStack(task)}
                    className="rounded-full px-1.5 text-caption text-muted-foreground"
                  >
                    Remove
                  </button>
                </div>
              );
            })}
          </section>
        ) : null}

        <div className="flex flex-col gap-3">
          {groups.map(({ goal, tasks: groupTasks, synthetic }) => {
            const goalTaskList = groupTasks.filter(matchesFilter);
            const colors = resolveGoalColors(goal.color, isDark);
            const openCount = groupTasks.filter((task) =>
              task.isHabit ? !isTaskCompletedOn(task, todayKey) : task.completedAt === null,
            ).length;
            return (
              <section key={goal.id} aria-label={goal.name} className="rounded-xl border border-border bg-card p-3">
                <div className="flex items-center gap-2">
                  <span
                    className="flex size-8 shrink-0 items-center justify-center rounded-lg"
                    style={{ backgroundColor: colors.eventColor, color: colors.textColor }}
                  >
                    <Icon icon={goalIcon(goal.icon)} size={16} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <h2 className="truncate text-body font-semibold text-foreground">{goal.name}</h2>
                    <p className="text-caption text-muted-foreground">
                      {openCount} open {openCount === 1 ? 'task' : 'tasks'}
                    </p>
                  </div>
                  {synthetic ? null : (
                    <button
                      type="button"
                      aria-label={`Add task to ${goal.name}`}
                      onClick={() => {
                        setAddingGoalId(goal.id);
                        setDraftTitle('');
                      }}
                      className="flex size-7 items-center justify-center rounded-full text-muted-foreground hover:bg-hover"
                    >
                      <Plus className="size-4" aria-hidden="true" />
                    </button>
                  )}
                </div>
                {goalTaskList.length === 0 ? (
                  <p className="mt-2 text-caption text-muted-foreground">
                    {search.trim() ? 'No matching tasks.' : 'No tasks yet. Tap + to add one, or use Quick add on Calendar.'}
                  </p>
                ) : (
                  <ul aria-label={`Tasks for ${goal.name}`} className="mt-1.5 flex flex-col">
                    {goalTaskList.map((task) => {
                      const done = task.isHabit ? isTaskCompletedOn(task, todayKey) : task.completedAt !== null;
                      const taskSubtasks = subtasks.filter((subtask) => subtask.taskId === task.id);
                      const doneSubtasks = taskSubtasks.filter((subtask) => subtask.completedAt !== null).length;
                      const finishable = canCompleteTask(task);
                      return (
                        <li key={task.id} className="flex items-center gap-2 rounded-lg py-1.5">
                          {finishable ? (
                            <button
                              type="button"
                              aria-label={done ? `Reopen ${task.title}` : `Complete ${task.title}`}
                              aria-pressed={done}
                              onClick={() => toggleTask(task)}
                              className={cn(
                                'flex size-5 shrink-0 items-center justify-center rounded-full border transition-colors',
                                done
                                  ? 'border-success-strong bg-success-strong text-white'
                                  : 'border-border-strong bg-card text-transparent',
                              )}
                            >
                              <Check className="size-3" aria-hidden="true" />
                            </button>
                          ) : (
                            <span aria-label="Repeats — not finishable" className="flex size-5 shrink-0 items-center justify-center text-muted-foreground">
                              <Repeat className="size-3.5" aria-hidden="true" />
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() => onSelectTask(task.id)}
                            className={cn(
                              'min-w-0 flex-1 truncate text-left text-body',
                              done ? 'text-muted-foreground line-through' : 'text-foreground',
                            )}
                          >
                            {task.title}
                          </button>
                          <div className="flex shrink-0 items-center gap-1 text-caption text-muted-foreground">
                            {liveSessionTaskId === task.id ? (
                              <span className="rounded-full bg-primary px-1.5 py-0.5 text-micro font-medium text-primary-foreground">
                                Focusing
                              </span>
                            ) : null}
                            {task.isHabit ? (
                              <span className="rounded-full bg-surface-2 px-1.5 py-0.5 text-micro">Habit</span>
                            ) : null}
                            {task.estimatedMinutes ? (
                              <span className="inline-flex items-center gap-0.5">
                                <Clock className="size-3" aria-hidden="true" />
                                {formatMinutesShort(task.estimatedMinutes)}
                              </span>
                            ) : null}
                            {task.deadline ? (
                              <span className="inline-flex items-center gap-0.5">
                                <Flag className="size-3" aria-hidden="true" />
                                {formatDateChip(task.deadline, todayKey)}
                              </span>
                            ) : null}
                            {taskSubtasks.length > 0 ? (
                              <span className="tabular-nums">
                                {doneSubtasks}/{taskSubtasks.length}
                              </span>
                            ) : null}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            );
          })}
        </div>
      </div>

      <Sheet
        open={selectedTask !== null}
        onClose={() => {
          setTaskDirty(false);
          onSelectTask(null);
        }}
        title={selectedTask ? 'Task' : undefined}
        testId="task-detail-sheet"
        dirty={taskDirty}
      >
        {selectedTask ? (
          <TaskDetailSheet
            task={selectedTask}
            goals={visibleGoals}
            milestones={milestones}
            subtasks={sortSubtasks(subtasks.filter((subtask) => subtask.taskId === selectedTask.id))}
            todayKey={todayKey}
            stacked={selectedTask.plannedFor === todayKey}
            onStartFocus={() => void startTaskFocus(selectedTask)}
            onAddToStack={() => addToStack(selectedTask)}
            onRemoveFromStack={() => removeFromStack(selectedTask)}
            onSave={(next) => saveTask.mutate(next)}
            onSaveSubtask={(next) => saveSubtask.mutate(next)}
            onAddSubtask={(title) => {
              saveSubtask.mutate(createSubtask({ taskId: selectedTask.id, title, order: nextOrder(subtasks.filter((item) => item.taskId === selectedTask.id)) }));
            }}
            onDeleteSubtask={(subtaskId) => deleteSubtask.mutate(subtaskId)}
            onDelete={async () => {
              await deleteTask.mutateAsync(selectedTask.id);
              onSelectTask(null);
              toast('Task deleted');
            }}
            onToggleComplete={() => toggleTask(selectedTask)}
            onClose={() => {
              setTaskDirty(false);
              onSelectTask(null);
            }}
            onDirtyChange={setTaskDirty}
          />
        ) : null}
      </Sheet>
    </section>
  );
}

function TaskDetailSheet({
  task,
  goals,
  milestones,
  subtasks,
  todayKey,
  stacked,
  onStartFocus,
  onAddToStack,
  onRemoveFromStack,
  onSave,
  onSaveSubtask,
  onAddSubtask,
  onDeleteSubtask,
  onDelete,
  onToggleComplete,
  onClose,
  onDirtyChange,
}: {
  task: Task;
  goals: Goal[];
  milestones: { id: string; goalId: string; title: string }[];
  subtasks: Subtask[];
  todayKey: DateKey;
  stacked: boolean;
  onStartFocus: () => void;
  onAddToStack: () => void;
  onRemoveFromStack: () => void;
  onSave: (task: Task) => void;
  onSaveSubtask: (subtask: Subtask) => void;
  onAddSubtask: (title: string) => void;
  onDeleteSubtask: (subtaskId: Subtask['id']) => void;
  onDelete: () => Promise<void>;
  onToggleComplete: () => void;
  onClose: () => void;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const [title, setTitle] = useState(task.title);
  const [notes, setNotes] = useState(task.notes);
  const [estimate, setEstimate] = useState(task.estimatedMinutes ? String(task.estimatedMinutes) : '');
  const [deadline, setDeadline] = useState(task.deadline ?? '');
  const [subtaskTitle, setSubtaskTitle] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    setTitle(task.title);
    setNotes(task.notes);
    setEstimate(task.estimatedMinutes ? String(task.estimatedMinutes) : '');
    setDeadline(task.deadline ?? '');
  }, [task.id, task.title, task.notes, task.estimatedMinutes, task.deadline]);

  useEffect(() => {
    onDirtyChange(
      title !== task.title ||
        notes !== task.notes ||
        estimate !== (task.estimatedMinutes ? String(task.estimatedMinutes) : '') ||
        deadline !== (task.deadline ?? ''),
    );
  }, [deadline, estimate, notes, onDirtyChange, task.deadline, task.estimatedMinutes, task.notes, task.title, title]);

  const commit = (changes: Partial<Task>) => onSave({ ...task, ...changes });
  const done = task.isHabit ? isTaskCompletedOn(task, todayKey) : task.completedAt !== null;
  const finishable = canCompleteTask(task);
  const goalMilestones = milestones.filter((milestone) => milestone.goalId === task.goalId);

  return (
    <div className="flex flex-col gap-3 p-4 pb-6">
      <input
        aria-label="Task title"
        value={title}
        onChange={(event) => setTitle(event.target.value)}
        onBlur={() => {
          const next = title.trim();
          if (next && next !== task.title) commit({ title: next });
          else if (!next) setTitle(task.title);
        }}
        className="h-10 w-full rounded-xl border border-border bg-card px-3 text-heading font-semibold text-foreground outline-none"
      />
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={onStartFocus}
          className="inline-flex h-14 flex-1 items-center justify-center gap-2 rounded-full bg-primary text-body font-medium text-primary-foreground"
        >
          <Play className="size-4" aria-hidden="true" />
          Start focus
        </button>
      </div>
      {finishable ? (
        <button
          type="button"
          onClick={onToggleComplete}
          className={cn(
            'inline-flex h-10 items-center justify-center gap-2 rounded-full border text-body font-medium',
            done ? 'border-success-strong bg-success-surface text-success-text' : 'border-border bg-card text-foreground',
          )}
        >
          <Check className="size-4" aria-hidden="true" />
          {done ? 'Completed · tap to reopen' : 'Mark complete'}
        </button>
      ) : null}

      <label className="flex flex-col gap-1 text-caption text-muted-foreground">
        Goal
        <select
          aria-label="Task goal"
          value={task.goalId ?? ''}
          onChange={(event) => commit({ goalId: (event.target.value || null) as Task['goalId'] })}
          className="h-10 rounded-xl border border-border bg-card px-3 text-body text-foreground"
        >
          <option value="">No goal</option>
          {goals.map((goal) => (
            <option key={goal.id} value={goal.id}>
              {goal.name}
            </option>
          ))}
        </select>
      </label>

      {goalMilestones.length > 0 ? (
        <label className="flex flex-col gap-1 text-caption text-muted-foreground">
          Milestone
          <select
            aria-label="Task milestone"
            value={task.milestoneId ?? ''}
            onChange={(event) => commit({ milestoneId: (event.target.value || null) as Task['milestoneId'] })}
            className="h-10 rounded-xl border border-border bg-card px-3 text-body text-foreground"
          >
            <option value="">No milestone</option>
            {goalMilestones.map((milestone) => (
              <option key={milestone.id} value={milestone.id}>
                {milestone.title}
              </option>
            ))}
          </select>
        </label>
      ) : null}

      <div className="grid grid-cols-2 gap-2">
        <label className="flex flex-col gap-1 text-caption text-muted-foreground">
          Estimate (min)
          <input
            type="number"
            min={5}
            step={5}
            aria-label="Task estimate"
            value={estimate}
            onChange={(event) => setEstimate(event.target.value)}
            onBlur={() => commit({ estimatedMinutes: estimate ? Number(estimate) : null })}
            className="h-10 rounded-xl border border-border bg-card px-3 text-body text-foreground"
          />
        </label>
        <label className="flex flex-col gap-1 text-caption text-muted-foreground">
          Deadline
          <input
            type="date"
            aria-label="Task deadline"
            value={deadline}
            onChange={(event) => {
              setDeadline(event.target.value);
              commit({ deadline: (event.target.value || null) as DateKey | null });
            }}
            className="h-10 rounded-xl border border-border bg-card px-3 text-body text-foreground"
          />
        </label>
      </div>

      <label className="flex flex-col gap-1 text-caption text-muted-foreground">
        Notes
        <textarea
          aria-label="Task notes"
          rows={3}
          value={notes}
          onChange={(event) => setNotes(event.target.value)}
          onBlur={() => {
            if (notes !== task.notes) commit({ notes });
          }}
          className="w-full resize-none rounded-xl border border-border bg-card px-3 py-2 text-body text-foreground"
        />
      </label>

      <div className="flex items-center justify-between rounded-xl border border-border bg-surface-1 px-3 py-2">
        <span className="text-body text-foreground">Habit</span>
        <button
          type="button"
          role="switch"
          aria-label="Habit"
          aria-checked={task.isHabit}
          onClick={() => commit({ isHabit: !task.isHabit })}
          className="flex h-12 w-14 shrink-0 items-center justify-center"
        >
          <span
            className={cn(
              'flex h-7 w-12 items-center rounded-full p-0.5 transition-colors',
              task.isHabit ? 'justify-end bg-primary' : 'justify-start bg-secondary',
            )}
          >
            <span className="size-6 rounded-full bg-card shadow-sm" />
          </span>
        </button>
      </div>

      <div className="flex items-center justify-between rounded-xl border border-border bg-surface-1 px-3 py-2">
        <span className="text-body text-foreground">In Stack today</span>
        <button
          type="button"
          aria-label="In Stack today"
          aria-pressed={stacked}
          onClick={() => (stacked ? onRemoveFromStack() : onAddToStack())}
          className={cn(
            'h-8 rounded-full px-3 text-caption font-medium',
            stacked ? 'bg-primary text-primary-foreground' : 'border border-border bg-card text-foreground',
          )}
        >
          {stacked ? 'In Stack' : 'Add to Stack'}
        </button>
      </div>

      <section aria-label="Subtasks" className="flex flex-col gap-1.5 rounded-xl border border-border bg-surface-1 p-3">
        <p className="text-caption font-medium text-muted-foreground">Subtasks</p>
        {subtasks.length === 0 ? <p className="text-caption text-muted-foreground">No subtasks yet.</p> : null}
        <ul className="flex flex-col gap-1">
          {subtasks.map((subtask) => (
            <li key={subtask.id} className="flex items-center gap-2">
              <button
                type="button"
                aria-label={subtask.completedAt ? `Reopen ${subtask.title}` : `Complete ${subtask.title}`}
                onClick={() =>
                  onSaveSubtask({
                    ...subtask,
                    completedAt: subtask.completedAt ? null : new Date().toISOString(),
                  })
                }
                className={cn(
                  'flex size-5 shrink-0 items-center justify-center rounded-full border',
                  subtask.completedAt
                    ? 'border-success-strong bg-success-strong text-white'
                    : 'border-border-strong bg-card text-transparent',
                )}
              >
                <Check className="size-3" aria-hidden="true" />
              </button>
              <span className={cn('min-w-0 flex-1 text-body', subtask.completedAt ? 'text-muted-foreground line-through' : 'text-foreground')}>
                {subtask.title}
              </span>
              <button
                type="button"
                aria-label={`Delete subtask ${subtask.title}`}
                onClick={() => onDeleteSubtask(subtask.id)}
                className="flex size-7 items-center justify-center rounded-full text-muted-foreground"
              >
                <Trash2 className="size-3.5" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
        <div className="flex items-center gap-1.5">
          <input
            aria-label="New subtask"
            value={subtaskTitle}
            onChange={(event) => setSubtaskTitle(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && subtaskTitle.trim()) {
                event.preventDefault();
                onAddSubtask(subtaskTitle.trim());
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
              onAddSubtask(subtaskTitle.trim());
              setSubtaskTitle('');
            }}
            className="flex size-9 items-center justify-center rounded-full bg-secondary text-foreground disabled:opacity-40"
          >
            <Plus className="size-4" aria-hidden="true" />
          </button>
        </div>
      </section>

      {confirmDelete ? (
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void onDelete()}
            className="h-10 flex-1 rounded-full bg-destructive text-body font-medium text-destructive-foreground"
          >
            Delete task and subtasks
          </button>
          <button
            type="button"
            onClick={() => setConfirmDelete(false)}
            className="h-10 rounded-full border border-border px-4 text-body text-foreground"
          >
            Keep
          </button>
        </div>
      ) : (
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setConfirmDelete(true)}
            className="inline-flex h-10 flex-1 items-center justify-center gap-2 rounded-full bg-destructive-surface text-body font-medium text-destructive-text"
          >
            <Trash2 className="size-4" aria-hidden="true" />
            Delete task
          </button>
          <button
            type="button"
            onClick={onClose}
            className="h-10 rounded-full border border-border px-4 text-body text-foreground"
          >
            Done
          </button>
        </div>
      )}
    </div>
  );
}
