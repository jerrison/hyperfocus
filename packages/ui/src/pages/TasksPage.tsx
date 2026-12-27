import { useMemo, useState } from 'react';
import {
  Activity01Icon,
  Calendar03Icon,
  CheckIcon,
  Clock01Icon,
  Flag01Icon,
  Note01Icon,
  Plus,
  RepeatIcon,
} from '@hugeicons/core-free-icons';
import { useQueryClient } from '@tanstack/react-query';
import {
  addTasksToStack,
  canCompleteTask,
  completeTasks,
  createGoal,
  createMilestone,
  createTask,
  deleteGoal,
  deleteTasksCascade,
  describeRecurrence,
  duplicateGoal,
  goalProgress,
  goalTasks,
  milestonesForGoal,
  moveOrdered,
  moveTasksToGoal,
  nextOrder,
  removeTasksFromStack,
  reopenTasks,
  reorderStack,
  sortGoals,
  toDateKey,
  type DateKey,
  type Goal,
  type GoalId,
  type Milestone,
  type Subtask,
  type Task,
  type TaskId,
} from '@superfocus/core';
import { toast } from 'sonner';
import {
  DeleteGoalDialog,
  DuplicateGoalDialog,
  GoalDialog,
  GoalMenu,
  type GoalDraft,
} from '../components/goals/GoalDialogs';
import { MilestoneList } from '../components/tasks/MilestoneList';
import { StackSection } from '../components/tasks/StackSection';
import { TaskDetail } from '../components/tasks/TaskDetail';
import { IconButton } from '../components/ui/IconButton';
import { useLocalStore } from '../data/LocalStoreContext';
import {
  useDeleteMilestone,
  useGoals,
  useMilestones,
  useSaveGoal,
  useSaveGoals,
  useSaveMilestone,
  useSaveMilestones,
  useSaveSubtasks,
  useSaveTask,
  useSaveTasks,
  useSubtasks,
  useTasks,
} from '../data/queries';
import { cn } from '../lib/cn';
import { formatDeadline, formatEstimate } from '../lib/format';
import { resolveGoalColors } from '../lib/goalColors';
import { Icon, goalIcon } from '../lib/icons';
import { useUiStore } from '../state/uiStore';

type GoalDialogState = { mode: 'create'; kind: 'season' | 'support' } | { mode: 'edit'; goal: Goal } | null;

function TaskRow({
  task,
  goal,
  milestones,
  subtasks,
  todayKey,
  selected,
  onToggleSelect,
  onSelectTask,
  onToggleTask,
}: {
  task: Task;
  goal: Goal;
  milestones: Milestone[];
  subtasks: Subtask[];
  todayKey: DateKey;
  selected: boolean;
  onToggleSelect: (taskId: TaskId) => void;
  onSelectTask: (task: Task) => void;
  onToggleTask: (task: Task) => void;
}) {
  const theme = useUiStore((state) => state.theme);
  const colors = resolveGoalColors(goal.color, theme === 'dark');
  const finishable = canCompleteTask(task);
  const completed = task.completedAt !== null;
  const estimate = formatEstimate(task.estimatedMinutes);
  const milestone = task.milestoneId ? milestones.find((item) => item.id === task.milestoneId) : undefined;
  const recurrenceLabel = describeRecurrence(task.recurrence);
  const taskSubtasks = subtasks.filter((subtask) => subtask.taskId === task.id);
  const doneSubtasks = taskSubtasks.filter((subtask) => subtask.completedAt !== null).length;

  return (
    <li className="flex items-center gap-2 rounded-lg px-1.5 py-1.5 hover:bg-hover">
      <input
        type="checkbox"
        aria-label={`Select ${task.title}`}
        checked={selected}
        onChange={() => onToggleSelect(task.id)}
        className="size-3.5 shrink-0 accent-[var(--primary)]"
      />
      {finishable ? (
        <button
          type="button"
          aria-label={completed ? `Reopen ${task.title}` : `Complete ${task.title}`}
          aria-pressed={completed}
          onClick={() => onToggleTask(task)}
          className={cn(
            'flex size-4 shrink-0 items-center justify-center rounded border transition-colors',
            completed
              ? 'border-success-strong bg-success-strong text-white'
              : 'border-border-strong bg-card text-transparent hover:border-foreground',
          )}
        >
          <Icon icon={CheckIcon} size={11} />
        </button>
      ) : (
        <span
          title="Repeats — not finishable"
          className="flex size-4 shrink-0 items-center justify-center text-muted-foreground"
        >
          <Icon icon={RepeatIcon} size={13} />
        </span>
      )}
      <button
        type="button"
        onClick={() => onSelectTask(task)}
        className={cn(
          'min-w-0 flex-1 truncate text-left text-body',
          completed ? 'text-muted-foreground line-through' : 'text-foreground',
        )}
      >
        {task.title}
      </button>
      <div className="flex shrink-0 items-center gap-1.5 text-caption text-muted-foreground">
        {task.isHabit ? (
          <span className="inline-flex items-center gap-0.5 rounded-full bg-surface-2 px-1.5 py-0.5 text-caption">
            <Icon icon={Activity01Icon} size={11} />
            Habit
          </span>
        ) : null}
        {recurrenceLabel ? (
          <span className="inline-flex items-center gap-0.5" title={recurrenceLabel}>
            <Icon icon={RepeatIcon} size={12} />
            <span className="max-w-24 truncate">{recurrenceLabel}</span>
          </span>
        ) : null}
        {estimate ? (
          <span className="inline-flex items-center gap-0.5">
            <Icon icon={Clock01Icon} size={12} />
            {estimate}
          </span>
        ) : null}
        {task.deadline ? (
          <span className="inline-flex items-center gap-0.5">
            <Icon icon={Calendar03Icon} size={12} />
            {formatDeadline(task.deadline, todayKey)}
          </span>
        ) : null}
        {milestone ? (
          <span
            className="inline-flex items-center gap-0.5"
            style={{ color: colors.lineColor }}
            title={`Milestone: ${milestone.title}`}
          >
            <Icon icon={Flag01Icon} size={12} />
            <span className="max-w-28 truncate text-muted-foreground">{milestone.title}</span>
          </span>
        ) : null}
        {taskSubtasks.length > 0 ? (
          <span className="tabular-nums">
            {doneSubtasks}/{taskSubtasks.length}
          </span>
        ) : null}
        {task.notes.trim() ? (
          <span title="Has notes">
            <Icon icon={Note01Icon} size={12} />
          </span>
        ) : null}
      </div>
    </li>
  );
}

interface GoalGroupProps {
  goal: Goal;
  tasks: Task[];
  milestones: Milestone[];
  subtasks: Subtask[];
  todayKey: DateKey;
  showCompleted: boolean;
  selectedIds: Set<TaskId>;
  canMoveUp: boolean;
  canMoveDown: boolean;
  onToggleSelect: (taskId: TaskId) => void;
  onSelectTask: (task: Task) => void;
  onToggleTask: (task: Task) => void;
  onAddTask: (goalId: GoalId, title: string) => void;
  onAddMilestone: (goalId: GoalId, title: string) => void;
  onToggleMilestone: (milestone: Milestone) => void;
  onMoveMilestone: (milestone: Milestone, direction: 'up' | 'down') => void;
  onDeleteMilestone: (milestone: Milestone) => void;
  onUpdateMilestone: (milestone: Milestone, changes: Partial<Pick<Milestone, 'title' | 'dueDate'>>) => void;
  onEditGoal: (goal: Goal) => void;
  onDuplicateGoal: (goal: Goal) => void;
  onMoveGoal: (goal: Goal, direction: 'up' | 'down') => void;
  onArchiveGoal: (goal: Goal) => void;
  onDeleteGoal: (goal: Goal) => void;
}

function GoalGroup({
  goal,
  tasks,
  milestones,
  subtasks,
  todayKey,
  showCompleted,
  selectedIds,
  canMoveUp,
  canMoveDown,
  onToggleSelect,
  onSelectTask,
  onToggleTask,
  onAddTask,
  onAddMilestone,
  onToggleMilestone,
  onMoveMilestone,
  onDeleteMilestone,
  onUpdateMilestone,
  onEditGoal,
  onDuplicateGoal,
  onMoveGoal,
  onArchiveGoal,
  onDeleteGoal,
}: GoalGroupProps) {
  const theme = useUiStore((state) => state.theme);
  const colors = resolveGoalColors(goal.color, theme === 'dark');
  const [addingTask, setAddingTask] = useState(false);
  const [draftTask, setDraftTask] = useState('');

  const goalMilestones = milestonesForGoal(milestones, goal.id);
  const allTasks = goalTasks(tasks, goal.id);
  const visibleTasks = allTasks.filter(
    (task) => task.isHabit || task.completedAt === null || showCompleted,
  );
  const progress = goalProgress(goal.id, tasks, milestones);

  const submitTask = () => {
    const title = draftTask.trim();
    setAddingTask(false);
    setDraftTask('');
    if (title) onAddTask(goal.id, title);
  };

  return (
    <div
      role="group"
      aria-label={goal.name}
      className="flex flex-col gap-1 rounded-xl border border-border-subtle bg-card p-2.5"
    >
      <div className="flex items-center gap-2">
        <span
          className="flex size-7 shrink-0 items-center justify-center rounded-lg"
          style={{ backgroundColor: colors.eventColor, color: colors.textColor }}
        >
          <Icon icon={goalIcon(goal.icon)} size={16} />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-body font-semibold text-foreground">{goal.name}</h3>
          <p className="text-caption text-muted-foreground">
            {progress.openTasks} open {progress.openTasks === 1 ? 'task' : 'tasks'}
            {goal.kind !== 'inbox' && progress.totalMilestones > 0
              ? ` · ${progress.completedMilestones}/${progress.totalMilestones} milestones`
              : ''}
          </p>
        </div>
        <GoalMenu
          goal={goal}
          canMoveUp={canMoveUp}
          canMoveDown={canMoveDown}
          onEdit={() => onEditGoal(goal)}
          onDuplicate={() => onDuplicateGoal(goal)}
          onMoveUp={() => onMoveGoal(goal, 'up')}
          onMoveDown={() => onMoveGoal(goal, 'down')}
          onArchive={() => onArchiveGoal(goal)}
          onDelete={() => onDeleteGoal(goal)}
        />
      </div>

      {goal.kind !== 'inbox' ? (
        <MilestoneList
          goalName={goal.name}
          milestones={goalMilestones}
          onAdd={(title) => onAddMilestone(goal.id, title)}
          onToggle={onToggleMilestone}
          onMove={onMoveMilestone}
          onDelete={onDeleteMilestone}
          onUpdate={onUpdateMilestone}
        />
      ) : null}

      {visibleTasks.length > 0 ? (
        <ul aria-label={`Tasks for ${goal.name}`} className="flex flex-col">
          {visibleTasks.map((task) => (
            <TaskRow
              key={task.id}
              task={task}
              goal={goal}
              milestones={milestones}
              subtasks={subtasks}
              todayKey={todayKey}
              selected={selectedIds.has(task.id)}
              onToggleSelect={onToggleSelect}
              onSelectTask={onSelectTask}
              onToggleTask={onToggleTask}
            />
          ))}
        </ul>
      ) : (
        <p className="px-1 text-caption text-muted-foreground">No tasks yet.</p>
      )}

      {addingTask ? (
        <div className="flex items-center gap-1.5 px-1">
          <Icon icon={Plus} size={13} className="shrink-0 text-muted-foreground" />
          <input
            autoFocus
            aria-label={`New task for ${goal.name}`}
            value={draftTask}
            onChange={(event) => setDraftTask(event.target.value)}
            onBlur={() => {
              if (draftTask.trim()) submitTask();
              else setAddingTask(false);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                submitTask();
              } else if (event.key === 'Escape') {
                event.preventDefault();
                setAddingTask(false);
                setDraftTask('');
              }
            }}
            placeholder="Task name..."
            className="h-7 min-w-0 flex-1 rounded-md border border-border bg-card px-2 text-caption text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-focus"
          />
        </div>
      ) : (
        <button
          type="button"
          onClick={() => {
            setAddingTask(true);
            setDraftTask('');
          }}
          className="inline-flex h-7 items-center gap-1.5 self-start rounded-md px-1 text-caption font-medium text-muted-foreground transition-colors hover:bg-hover hover:text-foreground"
        >
          <Icon icon={Plus} size={13} />
          Add task
        </button>
      )}
    </div>
  );
}

export function TasksPage() {
  const store = useLocalStore();
  const queryClient = useQueryClient();
  const goals = useGoals().data ?? [];
  const tasks = useTasks().data ?? [];
  const milestones = useMilestones().data ?? [];
  const subtasks = useSubtasks().data ?? [];
  const saveGoal = useSaveGoal();
  const saveGoals = useSaveGoals();
  const saveMilestone = useSaveMilestone();
  const saveMilestones = useSaveMilestones();
  const deleteMilestoneMutation = useDeleteMilestone();
  const saveTask = useSaveTask();
  const saveTasks = useSaveTasks();
  const saveSubtasks = useSaveSubtasks();

  const selectedTaskId = useUiStore((state) => state.selectedTaskId);
  const selectTask = useUiStore((state) => state.selectTask);
  const tasksShowCompleted = useUiStore((state) => state.tasksShowCompleted);
  const toggleTasksShowCompleted = useUiStore((state) => state.toggleTasksShowCompleted);
  const todayKey = toDateKey(new Date());

  const [selectedIds, setSelectedIds] = useState<Set<TaskId>>(new Set());
  const [goalDialog, setGoalDialog] = useState<GoalDialogState>(null);
  const [duplicateTarget, setDuplicateTarget] = useState<Goal | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Goal | null>(null);

  const selectedTask = selectedTaskId ? (tasks.find((task) => task.id === selectedTaskId) ?? null) : null;

  const seasonGoals = useMemo(
    () => sortGoals(goals.filter((goal) => goal.kind === 'season' && !goal.archived)),
    [goals],
  );
  const supportAreas = useMemo(
    () => sortGoals(goals.filter((goal) => (goal.kind === 'support' || goal.kind === 'inbox') && !goal.archived)),
    [goals],
  );

  const toggleSelect = (taskId: TaskId) => {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(taskId)) next.delete(taskId);
      else next.add(taskId);
      return next;
    });
  };

  const toggleTask = (task: Task) => {
    if (!canCompleteTask(task)) return;
    saveTask.mutate({ ...task, completedAt: task.completedAt ? null : new Date().toISOString() });
  };

  const addTask = (goalId: GoalId, title: string) => {
    const order = nextOrder(tasks.filter((task) => task.goalId === goalId));
    saveTask.mutate(createTask({ title, goalId, order, now: new Date() }));
  };

  const addMilestone = (goalId: GoalId, title: string) => {
    const order = nextOrder(milestones.filter((milestone) => milestone.goalId === goalId));
    saveMilestone.mutate(createMilestone({ goalId, title, order, now: new Date() }));
  };

  const toggleMilestone = (milestone: Milestone) => {
    saveMilestone.mutate({
      ...milestone,
      completedAt: milestone.completedAt ? null : new Date().toISOString(),
    });
  };

  const moveMilestone = (milestone: Milestone, direction: 'up' | 'down') => {
    const list = milestonesForGoal(milestones, milestone.goalId);
    saveMilestones.mutate(moveOrdered(list, milestone.id, direction));
  };

  const updateMilestone = (milestone: Milestone, changes: Partial<Pick<Milestone, 'title' | 'dueDate'>>) => {
    saveMilestone.mutate({ ...milestone, ...changes });
  };

  const removeMilestone = (milestone: Milestone) => {
    deleteMilestoneMutation.mutate(milestone.id);
  };

  const moveGoal = (goal: Goal, direction: 'up' | 'down') => {
    if (goal.kind === 'inbox') return;
    const group = sortGoals(goals.filter((item) => item.kind === goal.kind && !item.archived && item.kind !== 'inbox'));
    saveGoals.mutate(moveOrdered(group, goal.id, direction));
  };

  const archiveGoal = (goal: Goal) => {
    saveGoal.mutate({ ...goal, archived: true });
    toast(`Archived “${goal.name}”`);
  };

  const handleSaveGoal = (draft: GoalDraft) => {
    if (goalDialog?.mode === 'edit') {
      saveGoal.mutate({
        ...goalDialog.goal,
        name: draft.name,
        kind: draft.kind,
        color: draft.color,
        icon: draft.icon,
      });
      toast(`Updated “${draft.name}”`);
      return;
    }
    const order = nextOrder(goals.filter((goal) => goal.kind === draft.kind));
    saveGoal.mutate(createGoal({ ...draft, order, now: new Date() }));
    toast(`Added ${draft.kind === 'season' ? 'season goal' : 'support area'} “${draft.name}”`);
  };

  const handleDuplicateGoal = (goal: Goal, includeMilestones: boolean, includeTasks: boolean) => {
    const order = nextOrder(goals.filter((item) => item.kind === goal.kind));
    const result = duplicateGoal({
      goal,
      milestones,
      tasks,
      subtasks,
      includeMilestones,
      includeTasks,
      order,
      now: new Date(),
    });
    saveGoal.mutate(result.goal);
    if (result.milestones.length > 0) saveMilestones.mutate(result.milestones);
    if (result.tasks.length > 0) saveTasks.mutate(result.tasks);
    if (result.subtasks.length > 0) saveSubtasks.mutate(result.subtasks);
    toast(`Duplicated “${goal.name}”`);
  };

  const handleDeleteGoal = async (goal: Goal) => {
    const result = deleteGoal({ goal, goals, tasks, milestones, now: new Date() });
    await store.goals.delete(goal.id);
    for (const milestone of milestones.filter((item) => item.goalId === goal.id)) {
      await store.milestones.delete(milestone.id);
    }
    for (const task of result.tasks) await store.tasks.save(task);
    if (!goals.some((item) => item.kind === 'inbox')) await store.goals.save(result.inbox);
    await queryClient.invalidateQueries();
    toast(`Deleted “${goal.name}”`);
  };

  const clearSelection = () => setSelectedIds(new Set());

  const bulkComplete = () => {
    saveTasks.mutate(completeTasks(tasks, selectedIds, new Date().toISOString()));
    clearSelection();
  };

  const bulkReopen = () => {
    saveTasks.mutate(reopenTasks(tasks, selectedIds));
    clearSelection();
  };

  const bulkMove = (goalId: GoalId) => {
    saveTasks.mutate(moveTasksToGoal(tasks, selectedIds, goalId, milestones));
    clearSelection();
  };

  const bulkAddToStack = () => {
    saveTasks.mutate(addTasksToStack(tasks, selectedIds, todayKey));
    clearSelection();
  };

  const bulkRemoveFromStack = () => {
    saveTasks.mutate(removeTasksFromStack(tasks, selectedIds));
    clearSelection();
  };

  const bulkDelete = async () => {
    const ids = new Set(selectedIds);
    const result = deleteTasksCascade(tasks, subtasks, ids);
    const remainingTaskIds = new Set(result.tasks.map((task) => task.id));
    const remainingSubtaskIds = new Set(result.subtasks.map((subtask) => subtask.id));
    for (const task of tasks) {
      if (!remainingTaskIds.has(task.id)) await store.tasks.delete(task.id);
    }
    for (const subtask of subtasks) {
      if (!remainingSubtaskIds.has(subtask.id)) await store.subtasks.delete(subtask.id);
    }
    await queryClient.invalidateQueries();
    if (selectedTaskId && ids.has(selectedTaskId)) selectTask(null);
    clearSelection();
    toast(`Deleted ${ids.size} ${ids.size === 1 ? 'task' : 'tasks'}.`);
  };

  const removeFromStack = (task: Task) => {
    saveTask.mutate({ ...task, plannedFor: null, plannedOrder: null });
  };

  const moveStackTask = (task: Task, direction: 'up' | 'down') => {
    saveTasks.mutate(reorderStack(tasks, task.id, direction, todayKey));
  };

  const renderGoal = (goal: Goal, group: Goal[]) => {
    const index = group.findIndex((item) => item.id === goal.id);
    return (
      <GoalGroup
        key={goal.id}
        goal={goal}
        tasks={tasks}
        milestones={milestones}
        subtasks={subtasks}
        todayKey={todayKey}
        showCompleted={tasksShowCompleted}
        selectedIds={selectedIds}
        canMoveUp={index > 0}
        canMoveDown={index !== -1 && index < group.length - 1}
        onToggleSelect={toggleSelect}
        onSelectTask={(task) => selectTask(task.id)}
        onToggleTask={toggleTask}
        onAddTask={addTask}
        onAddMilestone={addMilestone}
        onToggleMilestone={toggleMilestone}
        onMoveMilestone={moveMilestone}
        onDeleteMilestone={removeMilestone}
        onUpdateMilestone={updateMilestone}
        onEditGoal={(target) => setGoalDialog({ mode: 'edit', goal: target })}
        onDuplicateGoal={(target) => setDuplicateTarget(target)}
        onMoveGoal={moveGoal}
        onArchiveGoal={archiveGoal}
        onDeleteGoal={(target) => setDeleteTarget(target)}
      />
    );
  };

  const deleteTaskCount = deleteTarget ? tasks.filter((task) => task.goalId === deleteTarget.id).length : 0;
  const deleteMilestoneCount = deleteTarget
    ? milestones.filter((milestone) => milestone.goalId === deleteTarget.id).length
    : 0;

  return (
    <>
      <section
        aria-label="Tasks"
        className="flex min-w-0 flex-1 flex-col overflow-hidden rounded-xl border border-border bg-card"
      >
        <header className="flex shrink-0 items-center justify-between gap-2 border-b border-border-subtle px-4 py-3">
          <h1 className="text-heading-lg font-semibold tracking-tight text-foreground">Tasks</h1>
          <button
            type="button"
            aria-pressed={tasksShowCompleted}
            onClick={toggleTasksShowCompleted}
            className={cn(
              'inline-flex h-8 items-center rounded-full border px-3 text-caption font-medium transition-colors',
              tasksShowCompleted
                ? 'border-primary bg-primary text-primary-foreground'
                : 'border-border bg-card text-foreground hover:bg-hover',
            )}
          >
            Show completed
          </button>
        </header>

        {selectedIds.size > 0 ? (
          <div
            role="region"
            aria-label="Bulk actions"
            className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border-subtle bg-surface-1 px-4 py-2"
          >
            <span className="text-caption font-medium text-foreground">{selectedIds.size} selected</span>
            <button type="button" onClick={bulkComplete} className="h-7 rounded-md border border-border bg-card px-2 text-caption text-foreground hover:bg-hover">
              Complete
            </button>
            <button type="button" onClick={bulkReopen} className="h-7 rounded-md border border-border bg-card px-2 text-caption text-foreground hover:bg-hover">
              Reopen
            </button>
            <button type="button" onClick={bulkAddToStack} className="h-7 rounded-md border border-border bg-card px-2 text-caption text-foreground hover:bg-hover">
              Add to Stack
            </button>
            <button type="button" onClick={bulkRemoveFromStack} className="h-7 rounded-md border border-border bg-card px-2 text-caption text-foreground hover:bg-hover">
              Remove from Stack
            </button>
            <select
              aria-label="Move to goal"
              value=""
              onChange={(event) => {
                if (event.target.value) bulkMove(event.target.value as GoalId);
              }}
              className="h-7 rounded-md border border-border bg-card px-2 text-caption text-foreground outline-none focus-visible:border-focus"
            >
              <option value="">Move to…</option>
              {sortGoals(goals.filter((goal) => !goal.archived)).map((goal) => (
                <option key={goal.id} value={goal.id}>
                  {goal.name}
                </option>
              ))}
            </select>
            <button type="button" onClick={() => void bulkDelete()} className="h-7 rounded-md bg-destructive-surface px-2 text-caption font-medium text-destructive-text hover:bg-destructive-surface-hover">
              Delete
            </button>
            <button type="button" onClick={clearSelection} className="h-7 rounded-md px-2 text-caption text-muted-foreground hover:bg-hover hover:text-foreground">
              Clear selection
            </button>
          </div>
        ) : null}

        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
          <StackSection
            tasks={tasks}
            goals={goals}
            todayKey={todayKey}
            onSelectTask={(task) => selectTask(task.id)}
            onToggleTask={toggleTask}
            onMoveTask={moveStackTask}
            onRemoveTask={removeFromStack}
          />

          <section aria-label="Season goals" className="flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <h2 className="text-caption font-medium text-muted-foreground">Season goals</h2>
              <IconButton label="New goal" size="sm" onClick={() => setGoalDialog({ mode: 'create', kind: 'season' })}>
                <Icon icon={Plus} size={14} />
              </IconButton>
            </div>
            {seasonGoals.length === 0 ? (
              <p className="text-caption text-muted-foreground">No season goals yet. Add one to start planning.</p>
            ) : (
              seasonGoals.map((goal) => renderGoal(goal, seasonGoals))
            )}
          </section>

          <section aria-label="Support areas" className="flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <h2 className="text-caption font-medium text-muted-foreground">Support areas</h2>
              <IconButton
                label="New support area"
                size="sm"
                onClick={() => setGoalDialog({ mode: 'create', kind: 'support' })}
              >
                <Icon icon={Plus} size={14} />
              </IconButton>
            </div>
            {supportAreas.length === 0 ? (
              <p className="text-caption text-muted-foreground">No support areas yet.</p>
            ) : (
              supportAreas.map((goal) => renderGoal(goal, supportAreas))
            )}
          </section>
        </div>
      </section>

      {selectedTask ? <TaskDetail task={selectedTask} onClose={() => selectTask(null)} /> : null}

      <GoalDialog
        open={goalDialog !== null}
        onClose={() => setGoalDialog(null)}
        goal={goalDialog?.mode === 'edit' ? goalDialog.goal : null}
        defaultKind={goalDialog?.mode === 'create' ? goalDialog.kind : 'season'}
        onSave={handleSaveGoal}
      />
      <DuplicateGoalDialog
        goal={duplicateTarget}
        onClose={() => setDuplicateTarget(null)}
        onDuplicate={handleDuplicateGoal}
      />
      <DeleteGoalDialog
        goal={deleteTarget}
        taskCount={deleteTaskCount}
        milestoneCount={deleteMilestoneCount}
        onClose={() => setDeleteTarget(null)}
        onDelete={(goal) => void handleDeleteGoal(goal)}
        onArchive={archiveGoal}
      />
    </>
  );
}
