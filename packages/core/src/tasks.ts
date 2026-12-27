import { dateKeyOfTimestamp } from './date';
import type { Block, DateKey, Goal, GoalKind, Milestone, Subtask, Task } from './domain';
import { newGoalId, newMilestoneId, newSubtaskId, newTaskId, type GoalId, type MilestoneId, type TaskId } from './ids';

export const GOAL_COLOR_CYCLE = ['blue', 'green', 'teal', 'purple', 'pink', 'orange', 'indigo', 'yellow', 'red'] as const;

export interface CreateGoalInput {
  name: string;
  kind: GoalKind;
  color: string;
  icon: string;
  order?: number;
  now?: Date;
}

export function createGoal(input: CreateGoalInput): Goal {
  return {
    id: newGoalId(),
    name: input.name,
    kind: input.kind,
    color: input.color,
    icon: input.icon,
    archived: false,
    completedAt: null,
    order: input.order ?? 0,
    createdAt: (input.now ?? new Date()).toISOString(),
  };
}

export interface CreateTaskInput {
  title: string;
  goalId?: GoalId | null;
  milestoneId?: MilestoneId | null;
  notes?: string;
  estimatedMinutes?: number | null;
  deadline?: DateKey | null;
  plannedFor?: DateKey | null;
  plannedOrder?: number | null;
  isHabit?: boolean;
  recurrence?: string | null;
  completedAt?: string | null;
  order?: number;
  now?: Date;
}

export function createTask(input: CreateTaskInput): Task {
  return {
    id: newTaskId(),
    title: input.title,
    notes: input.notes ?? '',
    goalId: input.goalId ?? null,
    milestoneId: input.milestoneId ?? null,
    estimatedMinutes: input.estimatedMinutes ?? null,
    deadline: input.deadline ?? null,
    plannedFor: input.plannedFor ?? null,
    plannedOrder: input.plannedOrder ?? null,
    isHabit: input.isHabit ?? false,
    recurrence: input.recurrence ?? null,
    completedAt: input.completedAt ?? null,
    completionDates: [],
    order: input.order ?? 0,
    createdAt: (input.now ?? new Date()).toISOString(),
  };
}

export interface CreateSubtaskInput {
  taskId: TaskId;
  title: string;
  order: number;
}

export function createSubtask(input: CreateSubtaskInput): Subtask {
  return {
    id: newSubtaskId(),
    taskId: input.taskId,
    title: input.title,
    completedAt: null,
    blockId: null,
    order: input.order,
  };
}

export interface CreateMilestoneInput {
  goalId: GoalId;
  title: string;
  dueDate?: DateKey | null;
  completedAt?: string | null;
  order: number;
  now?: Date;
}

export function createMilestone(input: CreateMilestoneInput): Milestone {
  return {
    id: newMilestoneId(),
    goalId: input.goalId,
    title: input.title,
    dueDate: input.dueDate ?? null,
    completedAt: input.completedAt ?? null,
    order: input.order,
    createdAt: (input.now ?? new Date()).toISOString(),
  };
}

export function nextOrder(items: readonly { order: number }[]): number {
  return items.reduce((max, item) => Math.max(max, item.order), -1) + 1;
}

export function sortGoals(goals: readonly Goal[]): Goal[] {
  return [...goals].sort((a, b) => {
    const aInbox = a.kind === 'inbox' ? 0 : 1;
    const bInbox = b.kind === 'inbox' ? 0 : 1;
    if (aInbox !== bInbox) return aInbox - bInbox;
    return a.order - b.order || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);
  });
}

export function sortMilestones(milestones: readonly Milestone[]): Milestone[] {
  return [...milestones].sort(
    (a, b) => a.order - b.order || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id),
  );
}

export function sortSubtasks(subtasks: readonly Subtask[]): Subtask[] {
  return [...subtasks].sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
}

export function sortTasks(tasks: readonly Task[]): Task[] {
  return [...tasks].sort(
    (a, b) => a.order - b.order || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id),
  );
}

export function moveOrdered<T extends { id: string; order: number }>(
  items: readonly T[],
  id: string,
  direction: 'up' | 'down',
): T[] {
  const sorted = [...items].sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
  const index = sorted.findIndex((item) => item.id === id);
  if (index === -1) return [...items];
  const target = direction === 'up' ? index - 1 : index + 1;
  if (target >= 0 && target < sorted.length) {
    const [moved] = sorted.splice(index, 1);
    if (moved) sorted.splice(target, 0, moved);
  }
  return sorted.map((item, position) => (item.order === position ? item : { ...item, order: position }));
}

export function goalTasks(tasks: readonly Task[], goalId: GoalId): Task[] {
  return sortTasks(tasks.filter((task) => task.goalId === goalId));
}

export function milestonesForGoal(milestones: readonly Milestone[], goalId: GoalId): Milestone[] {
  return sortMilestones(milestones.filter((milestone) => milestone.goalId === goalId));
}

export function milestonesForAllDay(
  milestones: readonly Milestone[],
  dateKey: DateKey,
  selectedGoalId: GoalId | null = null,
): Milestone[] {
  return sortMilestones(
    milestones.filter(
      (milestone) =>
        milestone.completedAt === null &&
        milestone.dueDate === dateKey &&
        (selectedGoalId === null || milestone.goalId === selectedGoalId),
    ),
  );
}

export interface GoalProgress {
  totalTasks: number;
  completedTasks: number;
  openTasks: number;
  totalMilestones: number;
  completedMilestones: number;
  openMilestones: number;
}

export function goalProgress(
  goalId: GoalId,
  tasks: readonly Task[],
  milestones: readonly Milestone[],
  dateKey: DateKey,
): GoalProgress {
  const goalTaskList = tasks.filter((task) => task.goalId === goalId);
  const goalMilestoneList = milestones.filter((milestone) => milestone.goalId === goalId);
  const completedTasks = goalTaskList.filter((task) =>
    task.isHabit ? isTaskCompletedOn(task, dateKey) : task.completedAt !== null,
  ).length;
  const completedMilestones = goalMilestoneList.filter((milestone) => milestone.completedAt !== null).length;
  return {
    totalTasks: goalTaskList.length,
    completedTasks,
    openTasks: goalTaskList.length - completedTasks,
    totalMilestones: goalMilestoneList.length,
    completedMilestones,
    openMilestones: goalMilestoneList.length - completedMilestones,
  };
}

export function canCompleteTask(task: Task): boolean {
  return !task.recurrence || task.isHabit;
}

export function isTaskCompletedOn(task: Task, dateKey: DateKey): boolean {
  if (task.completionDates.includes(dateKey)) return true;
  return task.completedAt !== null && dateKeyOfTimestamp(task.completedAt) === dateKey;
}

export function setTaskCompletion(
  task: Task,
  completed: boolean,
  dateKey: DateKey,
  nowIso: string = new Date().toISOString(),
): Task {
  if (completed) {
    const completionDates = task.isHabit
      ? [...new Set([...task.completionDates, dateKey])].sort()
      : task.completionDates;
    const completedAt = task.isHabit && dateKey !== dateKeyOfTimestamp(nowIso) ? task.completedAt : nowIso;
    return { ...task, completedAt, completionDates };
  }
  const completionDates = task.isHabit
    ? task.completionDates.filter((date) => date !== dateKey)
    : task.completionDates;
  const completedAt =
    task.isHabit && task.completedAt !== null && dateKeyOfTimestamp(task.completedAt) !== dateKey
      ? task.completedAt
      : null;
  return { ...task, completedAt, completionDates };
}

export function completeTasks(tasks: readonly Task[], ids: ReadonlySet<TaskId>, nowIso: string): Task[] {
  const today = dateKeyOfTimestamp(nowIso);
  return tasks.map((task) =>
    ids.has(task.id) && canCompleteTask(task) && (task.completedAt === null || (task.isHabit && !isTaskCompletedOn(task, today)))
      ? setTaskCompletion(task, true, today, nowIso)
      : task,
  );
}

export function reopenTasks(
  tasks: readonly Task[],
  ids: ReadonlySet<TaskId>,
  nowIso: string = new Date().toISOString(),
): Task[] {
  const today = dateKeyOfTimestamp(nowIso);
  return tasks.map((task) =>
    ids.has(task.id) && (task.completedAt !== null || (task.isHabit && isTaskCompletedOn(task, today)))
      ? setTaskCompletion(task, false, today, nowIso)
      : task,
  );
}

export function moveTasksToGoal(
  tasks: readonly Task[],
  ids: ReadonlySet<TaskId>,
  goalId: GoalId,
  milestones: readonly Milestone[],
): Task[] {
  const validMilestones = new Set(
    milestones.filter((milestone) => milestone.goalId === goalId).map((milestone) => milestone.id),
  );
  return tasks.map((task) => {
    if (!ids.has(task.id)) return task;
    const milestoneId = task.milestoneId && validMilestones.has(task.milestoneId) ? task.milestoneId : null;
    return { ...task, goalId, milestoneId };
  });
}

export function deleteTasksCascade(
  tasks: readonly Task[],
  subtasks: readonly Subtask[],
  ids: ReadonlySet<TaskId>,
  blocks: readonly Block[] = [],
): { tasks: Task[]; subtasks: Subtask[]; blocks: Block[] } {
  return {
    tasks: tasks.filter((task) => !ids.has(task.id)),
    subtasks: subtasks.filter((subtask) => !ids.has(subtask.taskId)),
    blocks: blocks.filter((block) => block.taskId === null || !ids.has(block.taskId)),
  };
}

export function stackTasks(tasks: readonly Task[], dateKey: DateKey): Task[] {
  return tasks
    .filter(
      (task) =>
        task.plannedFor === dateKey &&
        (task.completedAt === null || (task.isHabit && !isTaskCompletedOn(task, dateKey))),
    )
    .sort(
      (a, b) =>
        (a.plannedOrder ?? 0) - (b.plannedOrder ?? 0) ||
        a.order - b.order ||
        a.createdAt.localeCompare(b.createdAt) ||
        a.id.localeCompare(b.id),
    );
}

export function addTasksToStack(tasks: readonly Task[], ids: ReadonlySet<TaskId>, dateKey: DateKey): Task[] {
  let next =
    tasks
      .filter((task) => task.plannedFor === dateKey)
      .reduce((max, task) => Math.max(max, task.plannedOrder ?? 0), -1) + 1;
  return tasks.map((task) => {
    if (!ids.has(task.id)) return task;
    if (task.plannedFor === dateKey && task.plannedOrder !== null) return task;
    const plannedOrder = next;
    next += 1;
    return { ...task, plannedFor: dateKey, plannedOrder };
  });
}

export function removeTasksFromStack(tasks: readonly Task[], ids: ReadonlySet<TaskId>): Task[] {
  return tasks.map((task) =>
    ids.has(task.id) && (task.plannedFor !== null || task.plannedOrder !== null)
      ? { ...task, plannedFor: null, plannedOrder: null }
      : task,
  );
}

export function reorderStack(
  tasks: readonly Task[],
  id: TaskId,
  direction: 'up' | 'down',
  dateKey: DateKey,
): Task[] {
  const stack = stackTasks(tasks, dateKey);
  const index = stack.findIndex((task) => task.id === id);
  if (index === -1) return [...tasks];
  const target = direction === 'up' ? index - 1 : index + 1;
  if (target < 0 || target >= stack.length) return [...tasks];
  const reordered = [...stack];
  const [moved] = reordered.splice(index, 1);
  if (moved) reordered.splice(target, 0, moved);
  const orders = new Map(reordered.map((task, position) => [task.id, position]));
  return tasks.map((task) => {
    const plannedOrder = orders.get(task.id);
    return plannedOrder === undefined || task.plannedOrder === plannedOrder ? task : { ...task, plannedOrder };
  });
}

export function ensureInbox(goals: readonly Goal[], now: Date = new Date()): { goals: Goal[]; inbox: Goal } {
  const existing = goals.find((goal) => goal.kind === 'inbox');
  if (existing) return { goals: [...goals], inbox: existing };
  const inbox = createGoal({ name: 'Inbox', kind: 'inbox', color: 'gray', icon: 'inbox', order: 0, now });
  return { goals: [inbox, ...goals], inbox };
}

export interface DuplicateGoalInput {
  goal: Goal;
  milestones: readonly Milestone[];
  tasks: readonly Task[];
  subtasks: readonly Subtask[];
  includeMilestones: boolean;
  includeTasks: boolean;
  order: number;
  now?: Date;
}

export interface DuplicateGoalResult {
  goal: Goal;
  milestones: Milestone[];
  tasks: Task[];
  subtasks: Subtask[];
}

export function duplicateGoal(input: DuplicateGoalInput): DuplicateGoalResult {
  const now = input.now ?? new Date();
  const nowIso = now.toISOString();
  const goal: Goal = {
    id: newGoalId(),
    name: `${input.goal.name} copy`,
    kind: input.goal.kind === 'inbox' ? 'support' : input.goal.kind,
    color: input.goal.color,
    icon: input.goal.icon,
    archived: false,
    completedAt: null,
    order: input.order,
    createdAt: nowIso,
  };

  const milestoneMap = new Map<MilestoneId, MilestoneId>();
  const milestones: Milestone[] = [];
  if (input.includeMilestones) {
    sortMilestones(input.milestones.filter((milestone) => milestone.goalId === input.goal.id)).forEach(
      (milestone, index) => {
        const id = newMilestoneId();
        milestoneMap.set(milestone.id, id);
        milestones.push({
          id,
          goalId: goal.id,
          title: milestone.title,
          dueDate: null,
          completedAt: null,
          order: index,
          createdAt: nowIso,
        });
      },
    );
  }

  const tasks: Task[] = [];
  const subtasks: Subtask[] = [];
  if (input.includeTasks) {
    const today = dateKeyOfTimestamp(nowIso);
    const sourceTasks = sortTasks(
      input.tasks.filter(
        (task) =>
          task.goalId === input.goal.id &&
          (task.completedAt === null || (task.isHabit && !isTaskCompletedOn(task, today))),
      ),
    );
    sourceTasks.forEach((task, index) => {
      const id = newTaskId();
      tasks.push({
        id,
        title: task.title,
        notes: task.notes,
        goalId: goal.id,
        milestoneId: task.milestoneId ? (milestoneMap.get(task.milestoneId) ?? null) : null,
        estimatedMinutes: task.estimatedMinutes,
        deadline: null,
        plannedFor: null,
        plannedOrder: null,
        isHabit: task.isHabit,
        recurrence: task.recurrence,
        completedAt: null,
        completionDates: [],
        order: index,
        createdAt: nowIso,
      });
      sortSubtasks(input.subtasks.filter((subtask) => subtask.taskId === task.id)).forEach((subtask, subIndex) => {
        subtasks.push({
          id: newSubtaskId(),
          taskId: id,
          title: subtask.title,
          completedAt: null,
          blockId: null,
          order: subIndex,
        });
      });
    });
  }

  return { goal, milestones, tasks, subtasks };
}

export interface DeleteGoalInput {
  goal: Goal;
  goals: readonly Goal[];
  tasks: readonly Task[];
  milestones: readonly Milestone[];
  blocks?: readonly Block[];
  now?: Date;
}

export interface DeleteGoalResult {
  goals: Goal[];
  tasks: Task[];
  milestones: Milestone[];
  blocks: Block[];
  inbox: Goal;
}

export function deleteGoal(input: DeleteGoalInput): DeleteGoalResult {
  const { goals: withInbox, inbox } = ensureInbox(input.goals, input.now);
  const blocks = [...(input.blocks ?? [])];
  if (input.goal.kind === 'inbox') {
    return {
      goals: withInbox,
      tasks: [...input.tasks],
      milestones: [...input.milestones],
      blocks,
      inbox,
    };
  }
  return {
    goals: withInbox.filter((goal) => goal.id !== input.goal.id),
    tasks: input.tasks.map((task) =>
      task.goalId === input.goal.id ? { ...task, goalId: inbox.id, milestoneId: null } : task,
    ),
    milestones: input.milestones.filter((milestone) => milestone.goalId !== input.goal.id),
    blocks: blocks.map((block) => (block.goalId === input.goal.id ? { ...block, goalId: inbox.id } : block)),
    inbox,
  };
}
