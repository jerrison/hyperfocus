import { describe, expect, it } from 'vitest';
import {
  addTasksToStack,
  canCompleteTask,
  completeTasks,
  createGoal,
  createMilestone,
  createSubtask,
  createTask,
  deleteGoal,
  deleteTasksCascade,
  duplicateGoal,
  ensureInbox,
  goalProgress,
  isTaskCompletedOn,
  goalTasks,
  milestonesForAllDay,
  milestonesForGoal,
  moveOrdered,
  moveTasksToGoal,
  nextOrder,
  removeTasksFromStack,
  reopenTasks,
  reorderStack,
  setTaskCompletion,
  sortGoals,
  stackTasks,
} from './index';
import type { Block, Goal, Milestone, Subtask, Task } from './domain';
import { newBlockId, newGoalId, newMilestoneId, newTaskId } from './ids';

const NOW = new Date('2026-12-26T12:00:00.000Z');
const NOW_ISO = NOW.toISOString();

function goal(overrides: Partial<Goal> = {}): Goal {
  return {
    ...createGoal({ name: 'Goal', kind: 'season', color: 'blue', icon: 'target', now: NOW }),
    ...overrides,
  };
}

function task(overrides: Partial<Task> = {}): Task {
  return { ...createTask({ title: 'Task', goalId: null, now: NOW }), ...overrides };
}

function milestone(overrides: Partial<Milestone> = {}): Milestone {
  return {
    ...createMilestone({ goalId: newGoalId(), title: 'Milestone', order: 0, now: NOW }),
    ...overrides,
  };
}

function subtask(taskId: Task['id'], title: string, order: number): Subtask {
  return createSubtask({ taskId, title, order });
}

function block(overrides: Partial<Block> = {}): Block {
  return {
    id: newBlockId(),
    title: 'Block',
    notes: '',
    type: 'task',
    startTime: '2026-12-26T09:00:00.000Z',
    endTime: '2026-12-26T10:00:00.000Z',
    goalId: null,
    taskId: null,
    isCompleted: false,
    isAllDay: false,
    ritual: null,
    recurrence: null,
    recurrenceExceptions: [],
    excludedFromFocusScore: false,
    energyRating: null,
    reflection: null,
    source: 'local',
    externalId: null,
    ...overrides,
  };
}

describe('goal ordering', () => {
  it('sorts inbox first, then by order and creation time', () => {
    const inbox = goal({ name: 'Inbox', kind: 'inbox', order: 5 });
    const second = goal({ name: 'Second', order: 1, createdAt: '2026-12-26T10:00:00.000Z' });
    const first = goal({ name: 'First', order: 0 });
    const third = goal({ name: 'Third', order: 1, createdAt: '2026-12-26T11:00:00.000Z' });
    expect(sortGoals([third, second, inbox, first]).map((item) => item.name)).toEqual([
      'Inbox',
      'First',
      'Second',
      'Third',
    ]);
  });

  it('computes the next order and moves items up and down with reindexing', () => {
    expect(nextOrder([])).toBe(0);
    expect(nextOrder([{ order: 0 }, { order: 4 }])).toBe(5);

    const items = [
      { id: 'a', order: 0 },
      { id: 'b', order: 1 },
      { id: 'c', order: 2 },
    ];
    expect(moveOrdered(items, 'c', 'up').map((item) => [item.id, item.order])).toEqual([
      ['a', 0],
      ['c', 1],
      ['b', 2],
    ]);
    expect(moveOrdered(items, 'a', 'down').map((item) => item.id)).toEqual(['b', 'a', 'c']);
    expect(moveOrdered(items, 'a', 'up').map((item) => item.id)).toEqual(['a', 'b', 'c']);
    expect(moveOrdered(items, 'c', 'down').map((item) => item.id)).toEqual(['a', 'b', 'c']);
    expect(moveOrdered(items, 'missing', 'up')).toEqual(items);
  });
});

describe('tasks and milestones', () => {
  it('creates entities with sensible defaults', () => {
    const created = createTask({ title: 'Write spec', goalId: null, now: NOW });
    expect(created).toMatchObject({
      title: 'Write spec',
      notes: '',
      goalId: null,
      milestoneId: null,
      estimatedMinutes: null,
      deadline: null,
      plannedFor: null,
      plannedOrder: null,
      isHabit: false,
      recurrence: null,
      completedAt: null,
      order: 0,
      createdAt: NOW_ISO,
    });
    const createdMilestone = createMilestone({ goalId: newGoalId(), title: 'Ship', order: 2, now: NOW });
    expect(createdMilestone).toMatchObject({ title: 'Ship', dueDate: null, completedAt: null, order: 2 });
  });

  it('groups tasks and milestones by goal and sorts them', () => {
    const goalId = newGoalId();
    const otherGoal = newGoalId();
    const tasks = [
      task({ title: 'B', goalId, order: 1 }),
      task({ title: 'A', goalId, order: 0 }),
      task({ title: 'Other', goalId: otherGoal }),
    ];
    expect(goalTasks(tasks, goalId).map((item) => item.title)).toEqual(['A', 'B']);

    const milestones = [
      milestone({ goalId, title: 'Second', order: 1 }),
      milestone({ goalId, title: 'First', order: 0 }),
      milestone({ goalId: otherGoal, title: 'Other' }),
    ];
    expect(milestonesForGoal(milestones, goalId).map((item) => item.title)).toEqual(['First', 'Second']);
  });

  it('selects open milestones due on a date, respecting the goal filter', () => {
    const goalId = newGoalId();
    const otherGoal = newGoalId();
    const milestones = [
      milestone({ goalId, title: 'Open today', dueDate: '2026-12-26', order: 0 }),
      milestone({ goalId, title: 'Done today', dueDate: '2026-12-26', completedAt: NOW_ISO, order: 1 }),
      milestone({ goalId, title: 'Tomorrow', dueDate: '2026-12-27', order: 2 }),
      milestone({ goalId: otherGoal, title: 'Other goal', dueDate: '2026-12-26', order: 3 }),
    ];
    expect(milestonesForAllDay(milestones, '2026-12-26').map((item) => item.title)).toEqual([
      'Open today',
      'Other goal',
    ]);
    expect(milestonesForAllDay(milestones, '2026-12-26', goalId).map((item) => item.title)).toEqual(['Open today']);
  });

  it('summarizes goal progress', () => {
    const goalId = newGoalId();
    const tasks = [
      task({ goalId, completedAt: NOW_ISO }),
      task({ goalId }),
      task({ goalId: newGoalId() }),
    ];
    const milestones = [
      milestone({ goalId, completedAt: NOW_ISO }),
      milestone({ goalId }),
    ];
    expect(goalProgress(goalId, tasks, milestones, '2026-12-26')).toEqual({
      totalTasks: 2,
      completedTasks: 1,
      openTasks: 1,
      totalMilestones: 2,
      completedMilestones: 1,
      openMilestones: 1,
    });
  });

  it('counts a habit completed on an earlier day as open in goal progress', () => {
    const goalId = newGoalId();
    const tasks = [
      task({ goalId, isHabit: true, completedAt: '2026-12-25T15:00:00.000Z' }),
      task({ goalId, isHabit: true, completedAt: NOW_ISO }),
    ];
    expect(goalProgress(goalId, tasks, [], '2026-12-26')).toMatchObject({
      totalTasks: 2,
      completedTasks: 1,
      openTasks: 1,
    });
  });

  it('decides which tasks are finishable', () => {
    expect(canCompleteTask(task())).toBe(true);
    expect(canCompleteTask(task({ recurrence: 'FREQ=DAILY' }))).toBe(false);
    expect(canCompleteTask(task({ isHabit: true }))).toBe(true);
    expect(canCompleteTask(task({ isHabit: true, recurrence: 'FREQ=DAILY' }))).toBe(true);
  });

  it('completes and reopens only the selected finishable tasks', () => {
    const open = task({ title: 'Open' });
    const recurring = task({ title: 'Recurring', recurrence: 'FREQ=DAILY' });
    const habit = task({ title: 'Habit', isHabit: true });
    const done = task({ title: 'Done', completedAt: '2026-12-25T10:00:00.000Z' });
    const tasks = [open, recurring, habit, done];
    const ids = new Set([open.id, recurring.id, habit.id, done.id]);

    const completed = completeTasks(tasks, ids, NOW_ISO);
    expect(completed.map((item) => item.completedAt)).toEqual([NOW_ISO, null, NOW_ISO, '2026-12-25T10:00:00.000Z']);

    const reopened = reopenTasks(completed, ids, NOW_ISO);
    expect(reopened.map((item) => item.completedAt)).toEqual([null, null, null, null]);
  });

  it('moves tasks to a goal and clears milestones that do not belong to it', () => {
    const target = newGoalId();
    const other = newGoalId();
    const valid = milestone({ goalId: target });
    const foreign = milestone({ goalId: other });
    const tasks = [
      task({ title: 'Keep milestone', goalId: other, milestoneId: valid.id }),
      task({ title: 'Drop milestone', goalId: other, milestoneId: foreign.id }),
      task({ title: 'Untouched', goalId: other }),
    ];
    const moved = moveTasksToGoal(tasks, new Set([tasks[0]!.id, tasks[1]!.id]), target, [valid, foreign]);
    expect(moved[0]).toMatchObject({ goalId: target, milestoneId: valid.id });
    expect(moved[1]).toMatchObject({ goalId: target, milestoneId: null });
    expect(moved[2]).toMatchObject({ goalId: other, milestoneId: null });
  });

  it('deletes tasks together with their subtasks and linked blocks', () => {
    const first = task({ title: 'First' });
    const second = task({ title: 'Second' });
    const subtasks = [subtask(first.id, 'A', 0), subtask(second.id, 'B', 0)];
    const blocks = [
      block({ title: 'Linked to first', taskId: first.id }),
      block({ title: 'Linked to second', taskId: second.id }),
      block({ title: 'Unlinked' }),
    ];
    const result = deleteTasksCascade([first, second], subtasks, new Set([first.id]), blocks);
    expect(result.tasks.map((item) => item.title)).toEqual(['Second']);
    expect(result.subtasks.map((item) => item.title)).toEqual(['B']);
    expect(result.blocks.map((item) => item.title)).toEqual(['Linked to second', 'Unlinked']);
  });
});

describe('stack', () => {
  it('orders planned tasks by plannedOrder and hides completed ones', () => {
    const tasks = [
      task({ title: 'Second', plannedFor: '2026-12-26', plannedOrder: 1 }),
      task({ title: 'First', plannedFor: '2026-12-26', plannedOrder: 0 }),
      task({ title: 'Done', plannedFor: '2026-12-26', plannedOrder: 2, completedAt: NOW_ISO }),
      task({ title: 'Tomorrow', plannedFor: '2026-12-27', plannedOrder: 0 }),
    ];
    expect(stackTasks(tasks, '2026-12-26').map((item) => item.title)).toEqual(['First', 'Second']);
  });

  it('treats a habit completed on an earlier day as open today', () => {
    const habit = task({
      title: 'Morning run',
      isHabit: true,
      plannedFor: '2026-12-26',
      plannedOrder: 0,
      completedAt: '2026-12-25T15:00:00.000Z',
    });
    const doneToday = task({
      title: 'Done today',
      isHabit: true,
      plannedFor: '2026-12-26',
      plannedOrder: 1,
      completedAt: NOW_ISO,
    });
    expect(isTaskCompletedOn(habit, '2026-12-26')).toBe(false);
    expect(isTaskCompletedOn(doneToday, '2026-12-26')).toBe(true);
    expect(stackTasks([habit, doneToday], '2026-12-26').map((item) => item.title)).toEqual(['Morning run']);
    const completed = completeTasks([habit, doneToday], new Set([habit.id, doneToday.id]), NOW_ISO);
    expect(completed[0]?.completedAt).toBe(NOW_ISO);
    expect(completed[1]?.completedAt).toBe(NOW_ISO);
  });

  it('adds, removes, and reorders stack tasks', () => {
    const first = task({ title: 'First' });
    const second = task({ title: 'Second' });
    const third = task({ title: 'Third' });
    let tasks = [first, second, third];

    tasks = addTasksToStack(tasks, new Set([first.id, second.id]), '2026-12-26');
    expect(tasks.map((item) => [item.title, item.plannedFor, item.plannedOrder])).toEqual([
      ['First', '2026-12-26', 0],
      ['Second', '2026-12-26', 1],
      ['Third', null, null],
    ]);

    tasks = addTasksToStack(tasks, new Set([third.id, first.id]), '2026-12-26');
    expect(tasks.map((item) => [item.title, item.plannedOrder])).toEqual([
      ['First', 0],
      ['Second', 1],
      ['Third', 2],
    ]);

    tasks = reorderStack(tasks, third.id, 'up', '2026-12-26');
    expect(stackTasks(tasks, '2026-12-26').map((item) => item.title)).toEqual(['First', 'Third', 'Second']);
    tasks = reorderStack(tasks, third.id, 'up', '2026-12-26');
    expect(stackTasks(tasks, '2026-12-26').map((item) => item.title)).toEqual(['Third', 'First', 'Second']);
    expect(reorderStack(tasks, third.id, 'up', '2026-12-26')).toEqual(tasks);

    tasks = removeTasksFromStack(tasks, new Set([first.id]));
    expect(tasks.find((item) => item.id === first.id)).toMatchObject({ plannedFor: null, plannedOrder: null });
    expect(stackTasks(tasks, '2026-12-26').map((item) => item.title)).toEqual(['Third', 'Second']);
  });
});

describe('goal lifecycle', () => {
  it('ensures a built-in inbox exists', () => {
    const existing = goal({ name: 'Inbox', kind: 'inbox' });
    expect(ensureInbox([existing]).inbox.id).toBe(existing.id);
    const created = ensureInbox([goal({ name: 'Season' })], NOW);
    expect(created.inbox).toMatchObject({ name: 'Inbox', kind: 'inbox', color: 'gray', icon: 'inbox' });
    expect(created.goals).toHaveLength(2);
    expect(created.goals[0]?.kind).toBe('inbox');
  });

  it('duplicates a goal with optional milestones and open tasks only', () => {
    const source = goal({ name: 'Ship v2', kind: 'season', color: 'teal', icon: 'rocket', order: 2 });
    const openMilestone = milestone({ goalId: source.id, title: 'Beta', dueDate: '2026-12-30', order: 0 });
    const doneMilestone = milestone({
      goalId: source.id,
      title: 'Alpha',
      dueDate: '2026-12-20',
      order: 1,
      completedAt: NOW_ISO,
    });
    const openTask = task({
      title: 'Write changelog',
      goalId: source.id,
      milestoneId: openMilestone.id,
      estimatedMinutes: 30,
      deadline: '2026-12-31',
      plannedFor: '2026-12-26',
      plannedOrder: 0,
      order: 0,
    });
    const doneTask = task({ title: 'Done task', goalId: source.id, completedAt: NOW_ISO, order: 1 });
    const otherTask = task({ title: 'Other goal', goalId: newGoalId() });
    const subtasks = [subtask(openTask.id, 'Draft', 0), subtask(doneTask.id, 'Old', 0)];

    const result = duplicateGoal({
      goal: source,
      milestones: [openMilestone, doneMilestone],
      tasks: [openTask, doneTask, otherTask],
      subtasks,
      includeMilestones: true,
      includeTasks: true,
      order: 3,
      now: NOW,
    });

    expect(result.goal).toMatchObject({
      name: 'Ship v2 copy',
      kind: 'season',
      color: 'teal',
      icon: 'rocket',
      archived: false,
      completedAt: null,
      order: 3,
    });
    expect(result.goal.id).not.toBe(source.id);
    expect(result.milestones).toHaveLength(2);
    expect(result.milestones.map((item) => item.title)).toEqual(['Beta', 'Alpha']);
    expect(result.milestones.every((item) => item.goalId === result.goal.id && item.dueDate === null)).toBe(true);
    expect(result.milestones.every((item) => item.completedAt === null)).toBe(true);
    expect(result.tasks).toHaveLength(1);
    expect(result.tasks[0]).toMatchObject({
      title: 'Write changelog',
      goalId: result.goal.id,
      milestoneId: result.milestones[0]?.id,
      estimatedMinutes: 30,
      deadline: null,
      plannedFor: null,
      plannedOrder: null,
      completedAt: null,
    });
    expect(result.subtasks).toHaveLength(1);
    expect(result.subtasks[0]).toMatchObject({ taskId: result.tasks[0]?.id, title: 'Draft', completedAt: null });

    const withoutChildren = duplicateGoal({
      goal: source,
      milestones: [openMilestone],
      tasks: [openTask],
      subtasks,
      includeMilestones: false,
      includeTasks: false,
      order: 3,
      now: NOW,
    });
    expect(withoutChildren.milestones).toEqual([]);
    expect(withoutChildren.tasks).toEqual([]);
    expect(withoutChildren.subtasks).toEqual([]);
  });

  it('copies a habit completed on an earlier day when duplicating a goal with tasks', () => {
    const source = goal({ name: 'Health', kind: 'support' });
    const habit = task({
      title: 'Morning run',
      goalId: source.id,
      isHabit: true,
      completedAt: '2026-12-25T15:00:00.000Z',
    });
    const result = duplicateGoal({
      goal: source,
      milestones: [],
      tasks: [habit],
      subtasks: [],
      includeMilestones: false,
      includeTasks: true,
      order: 1,
      now: NOW,
    });
    expect(result.tasks.map((item) => item.title)).toEqual(['Morning run']);
    expect(result.tasks[0]?.completedAt).toBeNull();
  });

  it('deletes a goal by moving its tasks to Inbox and removing its milestones', () => {
    const inbox = goal({ name: 'Inbox', kind: 'inbox' });
    const doomed = goal({ name: 'Doomed', kind: 'season' });
    const keep = goal({ name: 'Keep', kind: 'support' });
    const doomedMilestone = milestone({ goalId: doomed.id, title: 'Gone' });
    const keepMilestone = milestone({ goalId: keep.id, title: 'Stays' });
    const tasks = [
      task({ title: 'Moves', goalId: doomed.id, milestoneId: doomedMilestone.id }),
      task({ title: 'Stays', goalId: keep.id }),
    ];

    const blocks = [
      block({ title: 'Doomed block', goalId: doomed.id }),
      block({ title: 'Kept block', goalId: keep.id }),
    ];

    const result = deleteGoal({
      goal: doomed,
      goals: [inbox, doomed, keep],
      tasks,
      milestones: [doomedMilestone, keepMilestone],
      blocks,
      now: NOW,
    });
    expect(result.goals.map((item) => item.name)).toEqual(['Inbox', 'Keep']);
    expect(result.tasks[0]).toMatchObject({ goalId: inbox.id, milestoneId: null });
    expect(result.tasks[1]).toMatchObject({ goalId: keep.id });
    expect(result.milestones.map((item) => item.title)).toEqual(['Stays']);
    expect(result.blocks[0]).toMatchObject({ title: 'Doomed block', goalId: inbox.id });
    expect(result.blocks[1]).toMatchObject({ title: 'Kept block', goalId: keep.id });
    expect(result.inbox.id).toBe(inbox.id);
  });

  it('creates an inbox when deleting a goal from a store without one', () => {
    const doomed = goal({ name: 'Doomed' });
    const result = deleteGoal({
      goal: doomed,
      goals: [doomed],
      tasks: [task({ title: 'Moves', goalId: doomed.id })],
      milestones: [],
      now: NOW,
    });
    expect(result.goals).toHaveLength(1);
    expect(result.goals[0]?.kind).toBe('inbox');
    expect(result.tasks[0]?.goalId).toBe(result.inbox.id);
  });

  it('leaves the inbox untouched when asked to delete it', () => {
    const inbox = goal({ name: 'Inbox', kind: 'inbox' });
    const result = deleteGoal({ goal: inbox, goals: [inbox], tasks: [], milestones: [], now: NOW });
    expect(result.goals).toEqual([inbox]);
  });
});

describe('milestone ids', () => {
  it('creates unique milestone ids', () => {
    expect(newMilestoneId()).not.toBe(newMilestoneId());
    expect(newTaskId()).not.toBe(newTaskId());
  });
});

describe('habit completion history', () => {
  it('records completion dates for habits and keeps them across reopen', () => {
    const habit = task({ title: 'Morning run', isHabit: true });
    const completed = setTaskCompletion(habit, true, '2026-12-26', NOW_ISO);
    expect(completed.completedAt).toBe(NOW_ISO);
    expect(completed.completionDates).toEqual(['2026-12-26']);
    expect(isTaskCompletedOn(completed, '2026-12-26')).toBe(true);
    expect(isTaskCompletedOn(completed, '2026-12-25')).toBe(false);

    const nextDay = setTaskCompletion(completed, true, '2026-12-27', '2026-12-27T08:00:00.000Z');
    expect(nextDay.completionDates).toEqual(['2026-12-26', '2026-12-27']);
    expect(isTaskCompletedOn(nextDay, '2026-12-26')).toBe(true);
    expect(isTaskCompletedOn(nextDay, '2026-12-27')).toBe(true);

    const reopened = setTaskCompletion(nextDay, false, '2026-12-27', '2026-12-27T09:00:00.000Z');
    expect(reopened.completedAt).toBeNull();
    expect(reopened.completionDates).toEqual(['2026-12-26']);
    expect(isTaskCompletedOn(reopened, '2026-12-27')).toBe(false);
    expect(isTaskCompletedOn(reopened, '2026-12-26')).toBe(true);

    const reopenedEarlier = setTaskCompletion(nextDay, false, '2026-12-26', '2026-12-27T09:00:00.000Z');
    expect(reopenedEarlier.completedAt).toBe('2026-12-27T08:00:00.000Z');
    expect(reopenedEarlier.completionDates).toEqual(['2026-12-27']);
    expect(isTaskCompletedOn(reopenedEarlier, '2026-12-27')).toBe(true);
    expect(isTaskCompletedOn(reopenedEarlier, '2026-12-26')).toBe(false);
  });

  it('does not mark today complete when checking in a habit for another day', () => {
    const habit = task({ title: 'Morning run', isHabit: true });
    const completed = setTaskCompletion(habit, true, '2026-12-25', NOW_ISO);
    expect(completed.completionDates).toEqual(['2026-12-25']);
    expect(completed.completedAt).toBeNull();
    expect(isTaskCompletedOn(completed, '2026-12-25')).toBe(true);
    expect(isTaskCompletedOn(completed, '2026-12-26')).toBe(false);
  });

  it('bulk complete and reopen update habit completion dates for the day', () => {
    const habit = task({ title: 'Morning run', isHabit: true });
    const oneOff = task({ title: 'One-off' });
    const ids = new Set([habit.id, oneOff.id]);
    const completed = completeTasks([habit, oneOff], ids, NOW_ISO);
    expect(completed[0]?.completionDates).toEqual(['2026-12-26']);
    expect(completed[1]?.completionDates).toEqual([]);
    const reopened = reopenTasks(completed, ids, NOW_ISO);
    expect(reopened[0]?.completionDates).toEqual([]);
    expect(reopened[0]?.completedAt).toBeNull();
    expect(reopened[1]?.completedAt).toBeNull();
  });

  it('does not add completion dates for non-habits', () => {
    const oneOff = task({ title: 'One-off' });
    const completed = setTaskCompletion(oneOff, true, '2026-12-26', NOW_ISO);
    expect(completed.completionDates).toEqual([]);
    expect(completed.completedAt).toBe(NOW_ISO);
  });
});
