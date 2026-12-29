import { expect, test, type Page } from '@playwright/test';
import {
  expectToast,
  launchApp,
  navRail,
  setView,
  todayKey,
  viewButton,
  waitForStore,
  type AppSession,
} from './helpers';

let session: AppSession | undefined;

test.afterEach(async () => {
  if (session) {
    await session.close();
    await session.cleanup();
    session = undefined;
  }
});

async function openTasks(page: Page) {
  await navRail(page).getByRole('button', { name: 'Tasks', exact: true }).click();
  const region = page.getByRole('region', { name: 'Tasks', exact: true });
  await expect(region).toBeVisible();
  return region;
}

test('adds a task, edits its details, subtasks, recurrence, and habit, and persists across restart', async () => {
  session = await launchApp();
  const { page } = session;
  const userDataDir = session.userDataDir;
  const region = await openTasks(page);

  const inbox = region.getByRole('group', { name: 'Inbox', exact: true });
  await inbox.getByRole('button', { name: 'Add task', exact: true }).click();
  const newTaskInput = inbox.getByRole('textbox', { name: 'New task for Inbox' });
  await newTaskInput.fill('E2E task');
  await newTaskInput.press('Enter');
  await inbox.getByRole('button', { name: 'E2E task', exact: true }).click();

  const detail = page.getByRole('complementary', { name: 'Task detail' });
  await expect(detail).toBeVisible();
  const titleInput = detail.getByLabel('Task title', { exact: true });
  await titleInput.fill('E2E task edited');
  await titleInput.press('Enter');
  await expect(inbox.getByRole('button', { name: 'E2E task edited', exact: true })).toBeVisible();

  await detail.getByLabel('Task goal').selectOption({ label: 'Fully backtest 5 PMT strategies' });
  const backtest = region.getByRole('group', { name: 'Fully backtest 5 PMT strategies', exact: true });
  await expect(backtest.getByRole('button', { name: 'E2E task edited', exact: true })).toBeVisible();

  await detail.getByLabel('Milestone').selectOption({ label: 'Backtest report v1' });
  await detail.getByLabel('Estimate (minutes)').fill('45');
  await detail.getByLabel('Deadline').fill('2026-12-31');
  await detail.getByLabel('Recurrence').selectOption('FREQ=DAILY');
  await expect(detail.locator('p').filter({ hasText: /^Every day$/ })).toBeVisible();

  await detail.getByLabel('Recurrence').selectOption('custom');
  await detail.getByLabel('Repeat interval').fill('2');
  await detail.getByLabel('Repeat unit').selectOption('weekly');
  await detail.getByRole('button', { name: 'Repeat on Wednesday', exact: true }).click();
  await detail.getByLabel('Number of occurrences').fill('3');
  await expect(detail.locator('p').filter({ hasText: /^Every 2 weeks on Mon, Wed · 3 times$/ })).toBeVisible();

  await detail.getByRole('switch', { name: 'Habit', exact: true }).click();
  await expect(detail.getByRole('switch', { name: 'Habit', exact: true })).toHaveAttribute('aria-checked', 'true');

  await detail.getByLabel('Task notes').fill('Notes from E2E');
  await detail.getByLabel('Task notes').blur();

  const addSubtask = detail.getByLabel('Add subtask');
  await addSubtask.fill('Sub one');
  await addSubtask.press('Enter');
  await addSubtask.fill('Sub two');
  await addSubtask.press('Enter');
  await detail.getByRole('button', { name: 'Complete subtask Sub one', exact: true }).click();
  await detail.getByRole('button', { name: 'Move subtask up: Sub two', exact: true }).click();

  await detail.getByRole('button', { name: 'Add to Stack', exact: true }).click();
  await expect(detail.getByRole('button', { name: 'Remove from Stack', exact: true })).toBeVisible();

  const today = await todayKey(page);
  const recurrence = 'FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE;COUNT=3';
  const store = await waitForStore(session, (value) => {
    const tasks = Object.values(value.collections.tasks ?? {});
    const task = tasks.find((item) => item.title === 'E2E task edited');
    if (!task) return false;
    if (task.recurrence !== recurrence) return false;
    if (task.plannedFor !== today) return false;
    const subtasks = Object.values(value.collections.subtasks ?? {}).filter((item) => item.taskId === task.id);
    return subtasks.length === 2 && subtasks.some((item) => item.title === 'Sub one' && item.completedAt !== null);
  });
  const task = Object.values(store.collections.tasks ?? {}).find((item) => item.title === 'E2E task edited');
  const backtestGoal = Object.values(store.collections.goals ?? {}).find(
    (goal) => goal.name === 'Fully backtest 5 PMT strategies',
  );
  const report = Object.values(store.collections.milestones ?? {}).find((item) => item.title === 'Backtest report v1');
  expect(task?.goalId).toBe(backtestGoal?.id);
  expect(task?.milestoneId).toBe(report?.id);
  expect(task?.estimatedMinutes).toBe(45);
  expect(task?.deadline).toBe('2026-12-31');
  expect(task?.recurrence).toBe(recurrence);
  expect(task?.isHabit).toBe(true);
  expect(task?.plannedFor).toBe(today);
  const taskSubtasks = Object.values(store.collections.subtasks ?? {})
    .filter((item) => item.taskId === task?.id)
    .sort((a, b) => Number(a.order) - Number(b.order));
  expect(taskSubtasks.map((item) => item.title)).toEqual(['Sub two', 'Sub one']);
  expect(taskSubtasks[1]?.completedAt).not.toBeNull();

  await session.close();
  session = await launchApp({ userDataDir });
  const page2 = session.page;
  const region2 = await openTasks(page2);
  const backtest2 = region2.getByRole('group', { name: 'Fully backtest 5 PMT strategies', exact: true });
  await backtest2.getByRole('button', { name: 'E2E task edited', exact: true }).click();
  const detail2 = page2.getByRole('complementary', { name: 'Task detail' });
  await expect(detail2.getByLabel('Task title', { exact: true })).toHaveValue('E2E task edited');
  await expect(detail2.getByLabel('Task notes')).toHaveValue('Notes from E2E');
  await expect(detail2.getByLabel('Estimate (minutes)')).toHaveValue('45');
  await expect(detail2.getByLabel('Deadline')).toHaveValue('2026-12-31');
  await expect(detail2.getByLabel('Milestone')).toHaveValue(String(report?.id));
  await expect(detail2.getByLabel('Recurrence')).toHaveValue('custom');
  await expect(detail2.getByRole('switch', { name: 'Habit', exact: true })).toHaveAttribute('aria-checked', 'true');
  await expect(detail2.getByRole('button', { name: 'Remove from Stack', exact: true })).toBeVisible();
  await expect(detail2.getByRole('button', { name: 'Reopen subtask Sub one', exact: true })).toBeVisible();
  await expect(detail2.getByRole('button', { name: 'Complete subtask Sub two', exact: true })).toBeVisible();
});

test('completes tasks, filters completed, runs bulk actions, and manages the Stack', async () => {
  session = await launchApp();
  const { page } = session;
  const region = await openTasks(page);
  const inbox = region.getByRole('group', { name: 'Inbox', exact: true });
  const relationship = region.getByRole('group', {
    name: 'Be in a relationship with someone I see regularly',
    exact: true,
  });
  const backtest = region.getByRole('group', { name: 'Fully backtest 5 PMT strategies', exact: true });

  await inbox.getByRole('button', { name: 'Complete Weekly review', exact: true }).click();
  await expect(inbox.getByRole('button', { name: 'Weekly review', exact: true })).toHaveCount(0);
  await region.getByRole('button', { name: 'Show completed', exact: true }).click();
  await expect(inbox.getByRole('button', { name: 'Weekly review', exact: true })).toBeVisible();
  await inbox.getByRole('button', { name: 'Reopen Weekly review', exact: true }).click();
  await waitForStore(session, (value) => {
    const task = Object.values(value.collections.tasks ?? {}).find((item) => item.title === 'Weekly review');
    return task?.completedAt === null;
  });

  const bulk = region.getByRole('region', { name: 'Bulk actions' });
  await inbox.getByRole('checkbox', { name: 'Select Weekly review', exact: true }).check();
  await relationship.getByRole('checkbox', { name: 'Select Plan date night', exact: true }).check();
  await expect(bulk).toContainText('2 selected');
  await bulk.getByRole('button', { name: 'Complete', exact: true }).click();
  await waitForStore(session, (value) => {
    const tasks = Object.values(value.collections.tasks ?? {});
    return ['Weekly review', 'Plan date night'].every(
      (title) => tasks.find((item) => item.title === title)?.completedAt !== null,
    );
  });

  await inbox.getByRole('checkbox', { name: 'Select Weekly review', exact: true }).check();
  await relationship.getByRole('checkbox', { name: 'Select Plan date night', exact: true }).check();
  await bulk.getByRole('button', { name: 'Reopen', exact: true }).click();
  await waitForStore(session, (value) => {
    const tasks = Object.values(value.collections.tasks ?? {});
    return ['Weekly review', 'Plan date night'].every(
      (title) => tasks.find((item) => item.title === title)?.completedAt === null,
    );
  });

  await inbox.getByRole('checkbox', { name: 'Select Weekly review', exact: true }).check();
  await relationship.getByRole('checkbox', { name: 'Select Plan date night', exact: true }).check();
  await bulk.getByLabel('Move to goal').selectOption({ label: 'Inbox' });
  await waitForStore(session, (value) => {
    const tasks = Object.values(value.collections.tasks ?? {});
    const inboxGoal = Object.values(value.collections.goals ?? {}).find((goal) => goal.name === 'Inbox');
    return ['Weekly review', 'Plan date night'].every(
      (title) => tasks.find((item) => item.title === title)?.goalId === inboxGoal?.id,
    );
  });
  await expect(inbox.getByRole('button', { name: 'Plan date night', exact: true })).toBeVisible();

  await inbox.getByRole('button', { name: 'Add task', exact: true }).click();
  const newTaskInput = inbox.getByRole('textbox', { name: 'New task for Inbox' });
  await newTaskInput.fill('Plan the offsite');
  await newTaskInput.press('Enter');
  await expect(inbox.getByRole('button', { name: 'Plan the offsite', exact: true })).toBeVisible();

  const today = await todayKey(page);
  const parents = region.getByRole('group', { name: "Get parents' OK for a limited PMT trial", exact: true });
  await parents.getByRole('button', { name: 'Submit PMT trial paperwork', exact: true }).click();
  const detail = page.getByRole('complementary', { name: 'Task detail' });
  await detail.getByRole('button', { name: 'Add to Stack', exact: true }).click();
  await waitForStore(session, (value) => {
    const task = Object.values(value.collections.tasks ?? {}).find((item) => item.title === 'Submit PMT trial paperwork');
    return task?.plannedFor === today;
  });
  await detail.getByRole('button', { name: 'Close task detail', exact: true }).click();

  await inbox.getByRole('button', { name: 'Plan the offsite', exact: true }).click();
  await detail.getByRole('button', { name: 'Add to Stack', exact: true }).click();
  await waitForStore(session, (value) => {
    const task = Object.values(value.collections.tasks ?? {}).find((item) => item.title === 'Plan the offsite');
    return task?.plannedFor === today;
  });
  await detail.getByRole('button', { name: 'Close task detail', exact: true }).click();

  const stack = region.getByRole('region', { name: 'Stack' });
  await expect(stack.getByRole('button', { name: 'Submit PMT trial paperwork', exact: true })).toBeVisible();
  await expect(stack.getByRole('button', { name: 'Plan the offsite', exact: true })).toBeVisible();
  await stack.getByRole('button', { name: 'Move stack task up: Plan the offsite', exact: true }).click();
  await waitForStore(session, (value) => {
    const tasks = Object.values(value.collections.tasks ?? {});
    const paperwork = tasks.find((item) => item.title === 'Submit PMT trial paperwork');
    const offsite = tasks.find((item) => item.title === 'Plan the offsite');
    return (
      typeof paperwork?.plannedOrder === 'number' &&
      typeof offsite?.plannedOrder === 'number' &&
      offsite.plannedOrder < paperwork.plannedOrder
    );
  });
  await stack.getByRole('button', { name: 'Remove Submit PMT trial paperwork from Stack', exact: true }).click();
  await expect(stack.getByRole('button', { name: 'Submit PMT trial paperwork', exact: true })).toHaveCount(0);
  await waitForStore(session, (value) => {
    const task = Object.values(value.collections.tasks ?? {}).find((item) => item.title === 'Submit PMT trial paperwork');
    return task?.plannedFor === null && task?.plannedOrder === null;
  });

  await backtest.getByRole('checkbox', { name: 'Select Backtest PMT strategy v2', exact: true }).check();
  await inbox.getByRole('checkbox', { name: 'Select Weekly review', exact: true }).check();
  await bulk.getByRole('button', { name: 'Delete', exact: true }).click();
  await expectToast(page, 'Deleted 2 tasks.');
  await expect(backtest.getByRole('button', { name: 'Backtest PMT strategy v2', exact: true })).toHaveCount(0);
  await expect(inbox.getByRole('button', { name: 'Weekly review', exact: true })).toHaveCount(0);
  const store = await waitForStore(session, (value) => {
    const tasks = Object.values(value.collections.tasks ?? {});
    return tasks.length === 8 && !tasks.some((item) => item.title === 'Weekly review');
  });
  const subtasks = Object.values(store.collections.subtasks ?? {});
  expect(subtasks.some((item) => item.title === 'Collect historical price data')).toBe(false);
  expect(subtasks.length).toBe(2);
});

test('manages goals: create, edit, duplicate, archive, delete, reorder, and milestones', async () => {
  session = await launchApp();
  const { page } = session;
  const region = await openTasks(page);
  const seasonGoals = region.getByRole('region', { name: 'Season goals' });
  const supportAreas = region.getByRole('region', { name: 'Support areas' });

  await seasonGoals.getByRole('button', { name: 'New goal', exact: true }).click();
  const newGoalDialog = page.getByRole('dialog', { name: 'New goal' });
  await newGoalDialog.getByLabel('Goal name').fill('Ship the clone');
  await newGoalDialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(seasonGoals.getByRole('group', { name: 'Ship the clone', exact: true })).toBeVisible();

  await supportAreas.getByRole('button', { name: 'Goal actions: Finance & Admin', exact: true }).click();
  await page.getByRole('button', { name: 'Edit support area', exact: true }).click();
  const editDialog = page.getByRole('dialog', { name: 'Edit support area' });
  await editDialog.getByLabel('Goal name').fill('Money & Admin');
  await editDialog.getByRole('button', { name: 'Color teal', exact: true }).click();
  await editDialog.getByRole('button', { name: 'Icon rocket', exact: true }).click();
  await editDialog.getByRole('button', { name: 'Save', exact: true }).click();
  const money = supportAreas.getByRole('group', { name: 'Money & Admin', exact: true });
  await expect(money).toBeVisible();
  await expect(supportAreas.getByRole('group', { name: 'Finance & Admin', exact: true })).toHaveCount(0);
  await waitForStore(session, (value) => {
    const goal = Object.values(value.collections.goals ?? {}).find((item) => item.name === 'Money & Admin');
    return goal?.color === 'teal' && goal?.icon === 'rocket';
  });

  await seasonGoals.getByRole('button', { name: 'Goal actions: Fully backtest 5 PMT strategies', exact: true }).click();
  await page.getByRole('button', { name: 'Duplicate goal', exact: true }).click();
  const duplicateDialog = page.getByRole('dialog', { name: 'Duplicate goal' });
  await duplicateDialog.getByRole('button', { name: 'Duplicate', exact: true }).click();
  const copy = seasonGoals.getByRole('group', { name: 'Fully backtest 5 PMT strategies copy', exact: true });
  await expect(copy).toBeVisible();
  await expect(copy.getByRole('button', { name: 'Backtest PMT strategy v2', exact: true })).toBeVisible();
  await expect(copy.getByRole('button', { name: 'Backtest PMT strategy v3', exact: true })).toBeVisible();
  await expect(copy.getByRole('button', { name: 'Complete milestone Backtest report v1', exact: true })).toBeVisible();
  await waitForStore(session, (value) => {
    const goals = Object.values(value.collections.goals ?? {});
    const copied = goals.find((item) => item.name === 'Fully backtest 5 PMT strategies copy');
    if (!copied) return false;
    const tasks = Object.values(value.collections.tasks ?? {}).filter((item) => item.goalId === copied.id);
    const milestones = Object.values(value.collections.milestones ?? {}).filter((item) => item.goalId === copied.id);
    return tasks.length === 2 && milestones.length === 1;
  });

  await supportAreas.getByRole('button', { name: 'Goal actions: Health & Habits', exact: true }).click();
  await page.getByRole('button', { name: 'Archive support area', exact: true }).click();
  await expect(supportAreas.getByRole('group', { name: 'Health & Habits', exact: true })).toHaveCount(0);
  await waitForStore(session, (value) => {
    const goal = Object.values(value.collections.goals ?? {}).find((item) => item.name === 'Health & Habits');
    return goal?.archived === true;
  });

  await seasonGoals
    .getByRole('button', { name: "Goal actions: Get parents' OK for a limited PMT trial", exact: true })
    .click();
  await page.getByRole('button', { name: 'Delete goal', exact: true }).click();
  const deleteDialog = page.getByRole('dialog', { name: 'Delete goal' });
  await expect(deleteDialog).toContainText('has 1 task and 1 milestone');
  await deleteDialog.getByRole('button', { name: 'Delete anyway', exact: true }).click();
  await expect(seasonGoals.getByRole('group', { name: "Get parents' OK for a limited PMT trial", exact: true })).toHaveCount(0);
  const inbox = supportAreas.getByRole('group', { name: 'Inbox', exact: true });
  await expect(inbox.getByRole('button', { name: 'Submit PMT trial paperwork', exact: true })).toBeVisible();
  await waitForStore(session, (value) => {
    const goals = Object.values(value.collections.goals ?? {});
    const inboxGoal = goals.find((item) => item.name === 'Inbox');
    const task = Object.values(value.collections.tasks ?? {}).find((item) => item.title === 'Submit PMT trial paperwork');
    const milestones = Object.values(value.collections.milestones ?? {});
    return (
      !goals.some((item) => item.name === "Get parents' OK for a limited PMT trial") &&
      task?.goalId === inboxGoal?.id &&
      !milestones.some((item) => item.title === 'PMT trial approved')
    );
  });

  await seasonGoals
    .getByRole('button', { name: 'Goal actions: Hit all planned research engineering milestones', exact: true })
    .click();
  await page.getByRole('button', { name: 'Move up', exact: true }).click();
  await waitForStore(session, (value) => {
    const goals = Object.values(value.collections.goals ?? {});
    const backtestGoal = goals.find((item) => item.name === 'Fully backtest 5 PMT strategies');
    const researchGoal = goals.find((item) => item.name === 'Hit all planned research engineering milestones');
    return (
      typeof backtestGoal?.order === 'number' &&
      typeof researchGoal?.order === 'number' &&
      researchGoal.order < backtestGoal.order
    );
  });

  const backtest = seasonGoals.getByRole('group', { name: 'Fully backtest 5 PMT strategies', exact: true });
  const addMilestone = backtest.getByLabel('Add milestone for Fully backtest 5 PMT strategies');
  await addMilestone.fill('Ship report');
  await addMilestone.press('Enter');
  const milestoneTitle = backtest.getByLabel('Milestone title: Ship report');
  await expect(milestoneTitle).toBeVisible();
  await backtest.getByLabel('Milestone due date: Ship report').fill('2026-12-30');
  await milestoneTitle.fill('Ship report final');
  await milestoneTitle.press('Enter');
  await expect(backtest.getByLabel('Milestone title: Ship report final')).toBeVisible();
  await backtest.getByRole('button', { name: 'Complete milestone Ship report final', exact: true }).click();
  await expect(backtest.getByRole('button', { name: 'Reopen milestone Ship report final', exact: true })).toBeVisible();
  await backtest.getByRole('button', { name: 'Move milestone up: Ship report final', exact: true }).click();
  await waitForStore(session, (value) => {
    const goals = Object.values(value.collections.goals ?? {});
    const backtestGoal = goals.find((item) => item.name === 'Fully backtest 5 PMT strategies');
    const milestones = Object.values(value.collections.milestones ?? {})
      .filter((item) => item.goalId === backtestGoal?.id)
      .sort((a, b) => Number(a.order) - Number(b.order));
    return (
      milestones.length === 2 &&
      milestones[0]?.title === 'Ship report final' &&
      milestones[0]?.completedAt !== null &&
      milestones[0]?.dueDate === '2026-12-30'
    );
  });
  await backtest.getByRole('button', { name: 'Reopen milestone Ship report final', exact: true }).click();
  await expect(backtest.getByRole('button', { name: 'Complete milestone Ship report final', exact: true })).toBeVisible();
  await backtest.getByRole('button', { name: 'Delete milestone: Ship report final', exact: true }).click();
  await expect(backtest.getByLabel('Milestone title: Ship report final')).toHaveCount(0);
  await waitForStore(session, (value) => {
    const milestones = Object.values(value.collections.milestones ?? {});
    return !milestones.some((item) => item.title === 'Ship report final');
  });
});

test('completes and reopens milestones from the calendar all-day row', async () => {
  session = await launchApp();
  const { page } = session;
  await setView(page, 'Week');
  const allDay = page.getByTestId('all-day-row');
  await expect(allDay).toContainText('Research milestone review');
  await expect(allDay).toContainText('Backtest report v1');

  await allDay.getByRole('button', { name: 'Research milestone review', exact: true }).click();
  await expect(allDay).not.toContainText('Research milestone review');
  await waitForStore(session, (value) => {
    const milestone = Object.values(value.collections.milestones ?? {}).find(
      (item) => item.title === 'Research milestone review',
    );
    return typeof milestone?.completedAt === 'string';
  });

  await navRail(page).getByRole('button', { name: 'Tasks', exact: true }).click();
  const research = page
    .getByRole('region', { name: 'Tasks', exact: true })
    .getByRole('group', { name: 'Hit all planned research engineering milestones', exact: true });
  await research.getByRole('button', { name: 'Reopen milestone Research milestone review', exact: true }).click();
  await waitForStore(session, (value) => {
    const milestone = Object.values(value.collections.milestones ?? {}).find(
      (item) => item.title === 'Research milestone review',
    );
    return milestone?.completedAt === null;
  });

  await viewButton(page, 'Week').click();
  await expect(page.getByTestId('all-day-row')).toContainText('Research milestone review');
});
