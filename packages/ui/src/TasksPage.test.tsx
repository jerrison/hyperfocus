import { createMemoryHistory } from '@tanstack/react-router';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  MemoryStorageAdapter,
  addDays,
  createLocalStore,
  seedSampleData,
  startOfWeek,
  toDateKey,
  type Block,
  type Goal,
  type Milestone,
  type Subtask,
  type Task,
} from '@superfocus/core';
import { App } from './App';
import { formatDeadline } from './lib/format';
import { createAppRouter } from './router';
import { useUiStore } from './state/uiStore';
import { seedCompletedOnboarding } from './test/helpers';

function renderTasks(storage = new MemoryStorageAdapter()) {
  seedCompletedOnboarding(storage);
  const router = createAppRouter({ history: createMemoryHistory({ initialEntries: ['/tasks'] }) });
  render(<App router={router} storage={storage} environment={{ platform: 'darwin' }} />);
  return { storage, router };
}

const todayKey = () => toDateKey(new Date());

async function tasksIn(storage: MemoryStorageAdapter): Promise<Task[]> {
  return (await storage.list('tasks')) as unknown as Task[];
}

async function goalsIn(storage: MemoryStorageAdapter): Promise<Goal[]> {
  return (await storage.list('goals')) as unknown as Goal[];
}

async function milestonesIn(storage: MemoryStorageAdapter): Promise<Milestone[]> {
  return (await storage.list('milestones')) as unknown as Milestone[];
}

async function subtasksIn(storage: MemoryStorageAdapter): Promise<Subtask[]> {
  return (await storage.list('subtasks')) as unknown as Subtask[];
}

async function blocksIn(storage: MemoryStorageAdapter): Promise<Block[]> {
  return (await storage.list('blocks')) as unknown as Block[];
}

async function openTask(title: string) {
  const buttons = await screen.findAllByRole('button', { name: title });
  fireEvent.click(buttons[0] as HTMLElement);
  return await screen.findByRole('complementary', { name: 'Task detail' });
}

beforeEach(() => {
  useUiStore.setState({
    theme: 'light',
    view: 'day',
    currentDate: toDateKey(new Date()),
    railCollapsed: false,
    railWidth: 224,
    rightPanelVisible: true,
    selectedBlockId: null,
    selectedOccurrenceDate: null,
    selectedGoalId: null,
    allDayCollapsed: false,
    selectedTaskId: null,
    tasksShowCompleted: false,
    showArchivedGoals: false,
    seasonFlow: null,
  });
  document.documentElement.classList.remove('dark');
  document.documentElement.removeAttribute('data-theme');
});

describe('Tasks page', () => {
  it('groups tasks by season goals and support areas including Inbox, and shows milestones', async () => {
    renderTasks();
    expect(await screen.findByRole('region', { name: 'Tasks' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Tasks', level: 1 })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Season goals' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Support areas' })).toBeInTheDocument();

    const inbox = await screen.findByRole('group', { name: 'Inbox' });
    expect(within(inbox).getByRole('button', { name: 'Weekly review' })).toBeInTheDocument();
    expect(within(inbox).queryByLabelText('Add milestone for Inbox')).not.toBeInTheDocument();

    const finance = screen.getByRole('group', { name: 'Finance & Admin' });
    expect(
      within(finance).getByRole('button', { name: 'Configuring GitHub Copilot and Stripe tax settings' }),
    ).toBeInTheDocument();

    const parents = screen.getByRole('group', { name: "Get parents' OK for a limited PMT trial" });
    expect(within(parents).getByRole('button', { name: 'Submit PMT trial paperwork' })).toBeInTheDocument();
    expect(within(parents).getByDisplayValue('PMT trial approved')).toBeInTheDocument();
    const friday = addDays(startOfWeek(todayKey()), 4);
    expect(within(parents).getByText(formatDeadline(friday, todayKey()))).toBeInTheDocument();

    const backtest = screen.getByRole('group', { name: 'Fully backtest 5 PMT strategies' });
    expect(within(backtest).getByRole('button', { name: 'Backtest PMT strategy v2' })).toBeInTheDocument();
    expect(within(backtest).getByRole('button', { name: 'Backtest PMT strategy v3' })).toBeInTheDocument();
    expect(within(backtest).getByDisplayValue('Backtest report v1')).toBeInTheDocument();
  });

  it('adds a task inline to a goal and persists it', async () => {
    const { storage } = renderTasks();
    const inbox = await screen.findByRole('group', { name: 'Inbox' });
    fireEvent.click(within(inbox).getByRole('button', { name: 'Add task' }));
    const input = within(inbox).getByRole('textbox', { name: 'New task for Inbox' });
    fireEvent.change(input, { target: { value: 'Triage email' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(await within(inbox).findByRole('button', { name: 'Triage email' })).toBeInTheDocument();
    await waitFor(async () => {
      const task = (await tasksIn(storage)).find((item) => item.title === 'Triage email');
      expect(task).toBeDefined();
      expect(task?.goalId).toBe((await goalsIn(storage)).find((goal) => goal.kind === 'inbox')?.id);
    });
  });

  it('edits title, notes, estimate, deadline, milestone, and goal in the task detail', async () => {
    const { storage } = renderTasks();
    const detail = await openTask('Backtest PMT strategy v3');

    const titleInput = within(detail).getByLabelText('Task title');
    expect(titleInput).toHaveValue('Backtest PMT strategy v3');
    fireEvent.change(titleInput, { target: { value: 'Backtest v3 final' } });
    fireEvent.blur(titleInput);
    expect((await screen.findAllByRole('button', { name: 'Backtest v3 final' })).length).toBeGreaterThan(0);

    const notes = within(detail).getByLabelText('Task notes');
    fireEvent.change(notes, { target: { value: 'Use the cleaned dataset.' } });
    fireEvent.blur(notes);

    fireEvent.change(within(detail).getByLabelText('Estimate (minutes)'), { target: { value: '75' } });
    fireEvent.change(within(detail).getByLabelText('Deadline'), { target: { value: '2026-12-31' } });
    expect(await within(detail).findByText('Estimated 1h 15m')).toBeInTheDocument();

    const milestoneSelect = within(detail).getByLabelText('Milestone');
    const milestone = (await milestonesIn(storage)).find((item) => item.title === 'Backtest report v1');
    fireEvent.change(milestoneSelect, { target: { value: milestone?.id } });

    await waitFor(async () => {
      const task = (await tasksIn(storage)).find((item) => item.title === 'Backtest v3 final');
      expect(task).toMatchObject({
        notes: 'Use the cleaned dataset.',
        estimatedMinutes: 75,
        deadline: '2026-12-31',
        milestoneId: milestone?.id,
      });
    });

    const inbox = (await goalsIn(storage)).find((goal) => goal.kind === 'inbox');
    fireEvent.change(within(detail).getByLabelText('Task goal'), { target: { value: inbox?.id } });
    await waitFor(async () => {
      const task = (await tasksIn(storage)).find((item) => item.title === 'Backtest v3 final');
      expect(task).toMatchObject({ goalId: inbox?.id, milestoneId: null });
    });
    const inboxGroup = await screen.findByRole('group', { name: 'Inbox' });
    expect(within(inboxGroup).getByRole('button', { name: 'Backtest v3 final' })).toBeInTheDocument();
  });

  it('edits recurrence presets and custom recurrence', async () => {
    const { storage } = renderTasks();
    const detail = await openTask('Weekly review');
    const recurrence = within(detail).getByLabelText('Recurrence');

    fireEvent.change(recurrence, { target: { value: 'FREQ=DAILY' } });
    await waitFor(async () => {
      expect((await tasksIn(storage)).find((task) => task.title === 'Weekly review')?.recurrence).toBe('FREQ=DAILY');
    });
    expect(within(detail).getByText('Every day', { selector: 'p' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Complete Weekly review' })).not.toBeInTheDocument();

    fireEvent.change(recurrence, { target: { value: 'custom' } });
    expect(await within(detail).findByLabelText('Repeat interval')).toBeInTheDocument();
    await waitFor(async () => {
      expect((await tasksIn(storage)).find((task) => task.title === 'Weekly review')?.recurrence).toBe('FREQ=DAILY');
    });
    fireEvent.change(within(detail).getByLabelText('Repeat interval'), { target: { value: '2' } });
    fireEvent.change(within(detail).getByLabelText('Repeat unit'), { target: { value: 'weekly' } });
    await waitFor(async () => {
      expect((await tasksIn(storage)).find((task) => task.title === 'Weekly review')?.recurrence).toBe(
        'FREQ=WEEKLY;INTERVAL=2;BYDAY=MO',
      );
    });
    fireEvent.click(await within(detail).findByRole('button', { name: 'Repeat on Wednesday' }));
    fireEvent.change(within(detail).getByLabelText('Number of occurrences'), { target: { value: '4' } });

    await waitFor(async () => {
      expect((await tasksIn(storage)).find((task) => task.title === 'Weekly review')?.recurrence).toBe(
        'FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE;COUNT=4',
      );
    });
    expect(within(detail).getByText('Every 2 weeks on Mon, Wed · 4 times')).toBeInTheDocument();

    fireEvent.change(recurrence, { target: { value: '' } });
    await waitFor(async () => {
      expect((await tasksIn(storage)).find((task) => task.title === 'Weekly review')?.recurrence).toBeNull();
    });
    expect(screen.getByRole('button', { name: 'Complete Weekly review' })).toBeInTheDocument();
  });

  it('toggles habits and marks a habit done today without hiding it', async () => {
    const { storage } = renderTasks();
    const detail = await openTask('Morning run');
    expect(within(detail).getByRole('switch', { name: 'Habit' })).toBeChecked();

    fireEvent.click(screen.getByRole('button', { name: 'Complete Morning run' }));
    await waitFor(async () => {
      expect((await tasksIn(storage)).find((task) => task.title === 'Morning run')?.completedAt).not.toBeNull();
    });
    expect(screen.getByRole('button', { name: 'Reopen Morning run' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Morning run' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Reopen Morning run' }));
    await waitFor(async () => {
      expect((await tasksIn(storage)).find((task) => task.title === 'Morning run')?.completedAt).toBeNull();
    });

    fireEvent.click(within(detail).getByRole('switch', { name: 'Habit' }));
    await waitFor(async () => {
      expect((await tasksIn(storage)).find((task) => task.title === 'Morning run')?.isHabit).toBe(false);
    });
    expect(screen.getByRole('button', { name: 'Complete Morning run' })).toBeInTheDocument();
  });

  it('adds, completes, renames, reorders, and deletes subtasks', async () => {
    const { storage } = renderTasks();
    const detail = await openTask('Backtest PMT strategy v2');
    expect(within(detail).getByText('0/2')).toBeInTheDocument();

    const addInput = within(detail).getByLabelText('Add subtask');
    fireEvent.change(addInput, { target: { value: 'Validate data' } });
    fireEvent.keyDown(addInput, { key: 'Enter' });
    expect(await within(detail).findByDisplayValue('Validate data')).toBeInTheDocument();
    expect(within(detail).getByText('0/3')).toBeInTheDocument();

    fireEvent.click(within(detail).getByRole('button', { name: 'Complete subtask Collect historical price data' }));
    expect(await within(detail).findByRole('button', { name: 'Reopen subtask Collect historical price data' })).toBeInTheDocument();
    expect(within(detail).getByText('1/3')).toBeInTheDocument();

    fireEvent.click(within(detail).getByRole('button', { name: 'Move subtask up: Run the backtest grid' }));
    await waitFor(async () => {
      const subtasks = (await subtasksIn(storage))
        .filter((subtask) => subtask.title !== 'Enable Copilot billing' && subtask.title !== 'Add Stripe tax rates')
        .sort((a, b) => a.order - b.order);
      expect(subtasks.map((subtask) => subtask.title)).toEqual([
        'Run the backtest grid',
        'Collect historical price data',
        'Validate data',
      ]);
    });

    const renameInput = within(detail).getByLabelText('Subtask title: Validate data');
    fireEvent.change(renameInput, { target: { value: 'Validate prices' } });
    fireEvent.blur(renameInput);
    await waitFor(async () => {
      expect((await subtasksIn(storage)).some((subtask) => subtask.title === 'Validate prices')).toBe(true);
    });

    fireEvent.click(within(detail).getByRole('button', { name: 'Delete subtask: Validate prices' }));
    await waitFor(async () => {
      expect((await subtasksIn(storage)).some((subtask) => subtask.title === 'Validate prices')).toBe(false);
    });
  });

  it('completes and reopens tasks and filters completed tasks', async () => {
    const { storage } = renderTasks();
    await screen.findAllByRole('button', { name: 'Weekly review' });

    expect(screen.queryByRole('button', { name: 'Draft the season plan' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Complete Weekly review' }));
    await waitFor(async () => {
      expect((await tasksIn(storage)).find((task) => task.title === 'Weekly review')?.completedAt).not.toBeNull();
    });
    expect(screen.queryByRole('button', { name: 'Weekly review' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Show completed' }));
    expect((await screen.findAllByRole('button', { name: 'Weekly review' })).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Draft the season plan' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Reopen Weekly review' }));
    await waitFor(async () => {
      expect((await tasksIn(storage)).find((task) => task.title === 'Weekly review')?.completedAt).toBeNull();
    });
    expect(screen.getByRole('button', { name: 'Complete Weekly review' })).toBeInTheDocument();
  });

  it('runs bulk complete, reopen, move, and stack actions', async () => {
    const { storage } = renderTasks();
    await screen.findAllByRole('button', { name: 'Weekly review' });
    fireEvent.click(screen.getByRole('button', { name: 'Show completed' }));

    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Weekly review' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Plan date night' }));
    const bulk = await screen.findByRole('region', { name: 'Bulk actions' });
    expect(within(bulk).getByText('2 selected')).toBeInTheDocument();

    fireEvent.click(within(bulk).getByRole('button', { name: 'Complete' }));
    await waitFor(async () => {
      const tasks = await tasksIn(storage);
      expect(tasks.find((task) => task.title === 'Weekly review')?.completedAt).not.toBeNull();
      expect(tasks.find((task) => task.title === 'Plan date night')?.completedAt).not.toBeNull();
    });
    expect(screen.queryByRole('region', { name: 'Bulk actions' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Weekly review' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Plan date night' }));
    fireEvent.click(within(await screen.findByRole('region', { name: 'Bulk actions' })).getByRole('button', { name: 'Reopen' }));
    await waitFor(async () => {
      const tasks = await tasksIn(storage);
      expect(tasks.find((task) => task.title === 'Weekly review')?.completedAt).toBeNull();
      expect(tasks.find((task) => task.title === 'Plan date night')?.completedAt).toBeNull();
    });

    const inbox = (await goalsIn(storage)).find((goal) => goal.kind === 'inbox');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Weekly review' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Plan date night' }));
    fireEvent.change(within(await screen.findByRole('region', { name: 'Bulk actions' })).getByLabelText('Move to goal'), {
      target: { value: inbox?.id },
    });
    await waitFor(async () => {
      const tasks = await tasksIn(storage);
      expect(tasks.find((task) => task.title === 'Plan date night')?.goalId).toBe(inbox?.id);
    });

    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Weekly review' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Plan date night' }));
    fireEvent.click(within(await screen.findByRole('region', { name: 'Bulk actions' })).getByRole('button', { name: 'Add to Stack' }));
    await waitFor(async () => {
      const tasks = await tasksIn(storage);
      expect(tasks.find((task) => task.title === 'Weekly review')?.plannedFor).toBe(todayKey());
      expect(tasks.find((task) => task.title === 'Plan date night')?.plannedFor).toBe(todayKey());
    });

    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Weekly review' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Plan date night' }));
    fireEvent.click(within(await screen.findByRole('region', { name: 'Bulk actions' })).getByRole('button', { name: 'Remove from Stack' }));
    await waitFor(async () => {
      const tasks = await tasksIn(storage);
      expect(tasks.find((task) => task.title === 'Weekly review')?.plannedFor).toBeNull();
      expect(tasks.find((task) => task.title === 'Plan date night')?.plannedFor).toBeNull();
    });
  });

  it('deletes selected tasks and their subtasks in bulk', async () => {
    const { storage } = renderTasks();
    await screen.findAllByRole('button', { name: 'Backtest PMT strategy v2' });
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Backtest PMT strategy v2' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Weekly review' }));
    fireEvent.click(within(await screen.findByRole('region', { name: 'Bulk actions' })).getByRole('button', { name: 'Delete' }));

    await waitFor(async () => {
      const tasks = await tasksIn(storage);
      expect(tasks.some((task) => task.title === 'Backtest PMT strategy v2')).toBe(false);
      expect(tasks.some((task) => task.title === 'Weekly review')).toBe(false);
      const subtasks = await subtasksIn(storage);
      expect(subtasks.some((subtask) => subtask.title === 'Collect historical price data')).toBe(false);
      expect(subtasks.some((subtask) => subtask.title === 'Enable Copilot billing')).toBe(true);
      const blocks = await blocksIn(storage);
      expect(blocks.some((block) => block.title === 'Backtest PMT strategy v2')).toBe(false);
    });
  });

  it('lists today’s Stack, reorders it, and removes tasks', async () => {
    const { storage } = renderTasks();
    const inbox = await screen.findByRole('group', { name: 'Inbox' });
    fireEvent.click(within(inbox).getByRole('button', { name: 'Add task' }));
    const input = within(inbox).getByRole('textbox', { name: 'New task for Inbox' });
    fireEvent.change(input, { target: { value: 'Plan the offsite' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await within(inbox).findByRole('button', { name: 'Plan the offsite' });

    const stack = screen.getByRole('region', { name: 'Stack' });
    expect(within(stack).getByRole('button', { name: 'Configuring GitHub Copilot and Stripe tax settings' })).toBeInTheDocument();

    const detail = await openTask('Submit PMT trial paperwork');
    fireEvent.click(within(detail).getByRole('button', { name: 'Add to Stack' }));
    await waitFor(async () => {
      expect((await tasksIn(storage)).find((task) => task.title === 'Submit PMT trial paperwork')?.plannedFor).toBe(todayKey());
    });
    expect(within(stack).getByRole('button', { name: 'Submit PMT trial paperwork' })).toBeInTheDocument();
    expect(within(detail).getByRole('button', { name: 'Remove from Stack' })).toBeInTheDocument();

    fireEvent.click(within(detail).getByRole('button', { name: 'Close task detail' }));
    const detail2 = await openTask('Plan the offsite');
    fireEvent.click(within(detail2).getByRole('button', { name: 'Add to Stack' }));
    await waitFor(async () => {
      expect((await tasksIn(storage)).find((task) => task.title === 'Plan the offsite')?.plannedFor).toBe(todayKey());
    });

    const stackItems = () => within(stack).getAllByRole('listitem').map((item) => item.textContent ?? '');
    expect(stackItems().findIndex((text) => text.includes('Plan the offsite'))).toBeGreaterThan(
      stackItems().findIndex((text) => text.includes('Submit PMT trial paperwork')),
    );

    fireEvent.click(within(stack).getByRole('button', { name: 'Move stack task up: Plan the offsite' }));
    await waitFor(() => {
      expect(stackItems().findIndex((text) => text.includes('Plan the offsite'))).toBeLessThan(
        stackItems().findIndex((text) => text.includes('Submit PMT trial paperwork')),
      );
    });

    fireEvent.click(within(stack).getByRole('button', { name: 'Remove Submit PMT trial paperwork from Stack' }));
    await waitFor(async () => {
      expect((await tasksIn(storage)).find((task) => task.title === 'Submit PMT trial paperwork')?.plannedFor).toBeNull();
    });
    expect(within(stack).queryByRole('button', { name: 'Submit PMT trial paperwork' })).not.toBeInTheDocument();
  });

  it('edits, duplicates, archives, reorders, and deletes goals', async () => {
    const { storage } = renderTasks();
    await screen.findByRole('button', { name: 'Goal actions: Finance & Admin' });

    fireEvent.click(screen.getByRole('button', { name: 'Goal actions: Finance & Admin' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Edit support area' }));
    const editDialog = await screen.findByRole('dialog', { name: 'Edit support area' });
    fireEvent.change(within(editDialog).getByLabelText('Goal name'), { target: { value: 'Money & Admin' } });
    fireEvent.click(within(editDialog).getByRole('button', { name: 'Color teal' }));
    fireEvent.click(within(editDialog).getByRole('button', { name: 'Icon rocket' }));
    fireEvent.click(within(editDialog).getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('group', { name: 'Money & Admin' })).toBeInTheDocument();
    await waitFor(async () => {
      const goal = (await goalsIn(storage)).find((item) => item.name === 'Money & Admin');
      expect(goal).toMatchObject({ color: 'teal', icon: 'rocket', kind: 'support' });
    });

    fireEvent.click(screen.getByRole('button', { name: 'Goal actions: Fully backtest 5 PMT strategies' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Duplicate goal' }));
    const duplicateDialog = await screen.findByRole('dialog', { name: 'Duplicate goal' });
    expect(within(duplicateDialog).getByText(/Creates “Fully backtest 5 PMT strategies copy”/)).toBeInTheDocument();
    fireEvent.click(within(duplicateDialog).getByRole('button', { name: 'Duplicate' }));
    const copyGroup = await screen.findByRole('group', { name: 'Fully backtest 5 PMT strategies copy' });
    expect(within(copyGroup).getByRole('button', { name: 'Backtest PMT strategy v2' })).toBeInTheDocument();
    expect(within(copyGroup).getByDisplayValue('Backtest report v1')).toBeInTheDocument();
    await waitFor(async () => {
      const goals = await goalsIn(storage);
      expect(goals.some((goal) => goal.name === 'Fully backtest 5 PMT strategies copy')).toBe(true);
      const copy = goals.find((goal) => goal.name === 'Fully backtest 5 PMT strategies copy');
      const tasks = await tasksIn(storage);
      expect(tasks.filter((task) => task.goalId === copy?.id)).toHaveLength(2);
    });

    fireEvent.click(screen.getByRole('button', { name: 'Goal actions: Health & Habits' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Archive support area' }));
    await waitFor(() => {
      expect(screen.queryByRole('group', { name: 'Health & Habits' })).not.toBeInTheDocument();
    });
    await waitFor(async () => {
      expect((await goalsIn(storage)).find((goal) => goal.name === 'Health & Habits')?.archived).toBe(true);
    });

    fireEvent.click(screen.getByRole('button', { name: 'Goal actions: Fully backtest 5 PMT strategies' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Move up' }));
    await waitFor(async () => {
      const goals = await goalsIn(storage);
      const backtest = goals.find((goal) => goal.name === 'Fully backtest 5 PMT strategies');
      const parents = goals.find((goal) => goal.name === "Get parents' OK for a limited PMT trial");
      expect(backtest?.order).toBeLessThan(parents?.order ?? 0);
    });

    fireEvent.click(screen.getByRole('button', { name: "Goal actions: Get parents' OK for a limited PMT trial" }));
    fireEvent.click(await screen.findByRole('button', { name: 'Delete goal' }));
    const deleteDialog = await screen.findByRole('dialog', { name: 'Delete goal' });
    expect(within(deleteDialog).getByText(/has 1 task and 1 milestone/)).toBeInTheDocument();
    fireEvent.click(within(deleteDialog).getByRole('button', { name: 'Delete anyway' }));
    await waitFor(() => {
      expect(screen.queryByRole('group', { name: "Get parents' OK for a limited PMT trial" })).not.toBeInTheDocument();
    });
    const inbox = await screen.findByRole('group', { name: 'Inbox' });
    expect(within(inbox).getByRole('button', { name: 'Submit PMT trial paperwork' })).toBeInTheDocument();
    await waitFor(async () => {
      const goals = await goalsIn(storage);
      expect(goals.some((goal) => goal.name === "Get parents' OK for a limited PMT trial")).toBe(false);
      const milestones = await milestonesIn(storage);
      expect(milestones.some((milestone) => milestone.title === 'PMT trial approved')).toBe(false);
      const tasks = await tasksIn(storage);
      expect(tasks.find((task) => task.title === 'Submit PMT trial paperwork')?.goalId).toBe(
        goals.find((goal) => goal.kind === 'inbox')?.id,
      );
    });
  });

  it('adds, completes, reopens, reorders, dates, and deletes milestones', async () => {
    const { storage } = renderTasks();
    const backtest = await screen.findByRole('group', { name: 'Fully backtest 5 PMT strategies' });
    const addInput = within(backtest).getByLabelText('Add milestone for Fully backtest 5 PMT strategies');
    fireEvent.change(addInput, { target: { value: 'Ship report' } });
    fireEvent.keyDown(addInput, { key: 'Enter' });
    expect(await within(backtest).findByDisplayValue('Ship report')).toBeInTheDocument();

    fireEvent.change(within(backtest).getByLabelText('Milestone due date: Ship report'), {
      target: { value: '2026-12-30' },
    });
    fireEvent.click(within(backtest).getByRole('button', { name: 'Complete milestone Ship report' }));
    expect(await within(backtest).findByRole('button', { name: 'Reopen milestone Ship report' })).toBeInTheDocument();
    fireEvent.click(within(backtest).getByRole('button', { name: 'Reopen milestone Ship report' }));
    expect(await within(backtest).findByRole('button', { name: 'Complete milestone Ship report' })).toBeInTheDocument();

    fireEvent.click(within(backtest).getByRole('button', { name: 'Move milestone up: Ship report' }));
    await waitFor(async () => {
      const milestones = (await milestonesIn(storage))
        .filter((milestone) => milestone.title === 'Ship report' || milestone.title === 'Backtest report v1')
        .sort((a, b) => a.order - b.order);
      expect(milestones.map((milestone) => milestone.title)).toEqual(['Ship report', 'Backtest report v1']);
    });

    fireEvent.click(within(backtest).getByRole('button', { name: 'Delete milestone: Ship report' }));
    await waitFor(async () => {
      expect((await milestonesIn(storage)).some((milestone) => milestone.title === 'Ship report')).toBe(false);
    });

    fireEvent.click(within(backtest).getByRole('button', { name: 'Delete milestone: Backtest report v1' }));
    await waitFor(async () => {
      const task = (await tasksIn(storage)).find((item) => item.title === 'Backtest PMT strategy v3');
      expect(task?.milestoneId).toBeNull();
    });
  });

  it('deletes a task from the detail and cascades its subtasks', async () => {
    const { storage } = renderTasks();
    const detail = await openTask('Backtest PMT strategy v2');
    fireEvent.click(within(detail).getByRole('button', { name: 'Delete task' }));
    await waitFor(() => {
      expect(screen.queryByRole('complementary', { name: 'Task detail' })).not.toBeInTheDocument();
    });
    await waitFor(async () => {
      const tasks = await tasksIn(storage);
      expect(tasks.some((task) => task.title === 'Backtest PMT strategy v2')).toBe(false);
      const subtasks = await subtasksIn(storage);
      expect(subtasks.some((subtask) => subtask.title === 'Collect historical price data')).toBe(false);
      const blocks = await blocksIn(storage);
      expect(blocks.some((block) => block.title === 'Backtest PMT strategy v2')).toBe(false);
    });
  });

  it('disables Move up for the first support area and keeps archived goals in task detail', async () => {
    const { storage } = renderTasks();
    const stack = await screen.findByRole('region', { name: 'Stack' });
    fireEvent.click(
      await within(stack).findByRole('button', { name: 'Configuring GitHub Copilot and Stripe tax settings' }),
    );
    const detail = await screen.findByRole('complementary', { name: 'Task detail' });
    const finance = (await goalsIn(storage)).find((goal) => goal.name === 'Finance & Admin');
    const goalSelect = within(detail).getByLabelText('Task goal');
    expect(within(goalSelect).queryByRole('option', { name: 'No goal' })).not.toBeInTheDocument();
    expect(goalSelect).toHaveValue(finance?.id ?? '');

    fireEvent.click(screen.getByRole('button', { name: 'Goal actions: Finance & Admin' }));
    expect(await screen.findByRole('button', { name: 'Move up' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Move down' })).toBeEnabled();
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Move up' })).not.toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: 'Goal actions: Finance & Admin' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Archive support area' }));
    await waitFor(() => {
      expect(screen.queryByRole('group', { name: 'Finance & Admin' })).not.toBeInTheDocument();
    });
    expect(
      within(stack).queryByRole('button', { name: 'Configuring GitHub Copilot and Stripe tax settings' }),
    ).not.toBeInTheDocument();
    expect(within(detail).getByLabelText('Task goal')).toHaveValue(finance?.id ?? '');
    expect(within(detail).getByRole('option', { name: 'Finance & Admin' })).toBeInTheDocument();
  });

  it('treats a habit completed yesterday as open today', async () => {
    const storage = new MemoryStorageAdapter();
    const store = createLocalStore(storage);
    await seedSampleData(store, todayKey());
    const run = (await tasksIn(storage)).find((task) => task.title === 'Morning run') as Task;
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    await store.tasks.save({ ...run, plannedFor: todayKey(), completedAt: yesterday.toISOString() });

    renderTasks(storage);
    const stack = await screen.findByRole('region', { name: 'Stack' });
    expect(await within(stack).findByRole('button', { name: 'Morning run' })).toBeInTheDocument();
    expect(await within(stack).findByRole('button', { name: 'Complete stack task Morning run' })).toBeInTheDocument();
    expect(within(stack).queryByRole('button', { name: 'Reopen stack task Morning run' })).not.toBeInTheDocument();
    const health = await screen.findByRole('group', { name: 'Health & Habits' });
    expect(within(health).getByText('1 open task')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Complete Morning run' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reopen Morning run' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Complete Morning run' }));
    await waitFor(async () => {
      const saved = (await tasksIn(storage)).find((task) => task.title === 'Morning run');
      expect(saved?.completedAt).not.toBeNull();
      expect(toDateKey(new Date(saved?.completedAt ?? ''))).toBe(todayKey());
    });
    expect(await screen.findByRole('button', { name: 'Reopen Morning run' })).toBeInTheDocument();
    await waitFor(() => {
      expect(within(stack).queryByRole('button', { name: 'Morning run' })).not.toBeInTheDocument();
      expect(within(health).getByText('0 open tasks')).toBeInTheDocument();
    });
  });

  it('keeps the default Monday when adding a day in Custom on a task without recurrence', async () => {
    const { storage } = renderTasks();
    const detail = await openTask('Plan date night');
    const recurrence = within(detail).getByLabelText('Recurrence');
    expect(recurrence).toHaveValue('');
    fireEvent.change(recurrence, { target: { value: 'custom' } });
    expect(await within(detail).findByRole('button', { name: 'Repeat on Monday' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    fireEvent.click(within(detail).getByRole('button', { name: 'Repeat on Tuesday' }));
    await waitFor(async () => {
      expect((await tasksIn(storage)).find((task) => task.title === 'Plan date night')?.recurrence).toBe(
        'FREQ=WEEKLY;BYDAY=MO,TU',
      );
    });
  });

  it('reorders the visible Stack when an archived goal’s task sits between', async () => {
    const storage = new MemoryStorageAdapter();
    const store = createLocalStore(storage);
    await seedSampleData(store, todayKey());
    for (const task of await tasksIn(storage)) {
      if (task.title === 'Configuring GitHub Copilot and Stripe tax settings') continue;
      if (task.plannedFor !== null || task.plannedOrder !== null) {
        await store.tasks.save({ ...task, plannedFor: null, plannedOrder: null });
      }
    }
    renderTasks(storage);
    const stack = await screen.findByRole('region', { name: 'Stack' });
    await within(stack).findByRole('button', { name: 'Configuring GitHub Copilot and Stripe tax settings' });
    const inbox = await screen.findByRole('group', { name: 'Inbox' });
    fireEvent.click(within(inbox).getByRole('button', { name: 'Add task' }));
    const input = within(inbox).getByRole('textbox', { name: 'New task for Inbox' });
    fireEvent.change(input, { target: { value: 'Plan the offsite' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await within(inbox).findByRole('button', { name: 'Plan the offsite' });

    const parents = await screen.findByRole('group', { name: "Get parents' OK for a limited PMT trial" });
    fireEvent.click(within(parents).getByRole('button', { name: 'Submit PMT trial paperwork' }));
    let detail = await screen.findByRole('complementary', { name: 'Task detail' });
    fireEvent.click(within(detail).getByRole('button', { name: 'Add to Stack' }));
    await waitFor(async () => {
      expect((await tasksIn(storage)).find((task) => task.title === 'Submit PMT trial paperwork')?.plannedFor).toBe(
        todayKey(),
      );
    });
    fireEvent.click(within(detail).getByRole('button', { name: 'Close task detail' }));

    fireEvent.click(within(inbox).getByRole('button', { name: 'Plan the offsite' }));
    detail = await screen.findByRole('complementary', { name: 'Task detail' });
    fireEvent.click(within(detail).getByRole('button', { name: 'Add to Stack' }));
    await waitFor(async () => {
      expect((await tasksIn(storage)).find((task) => task.title === 'Plan the offsite')?.plannedFor).toBe(todayKey());
    });
    fireEvent.click(within(detail).getByRole('button', { name: 'Close task detail' }));

    fireEvent.click(screen.getByRole('button', { name: "Goal actions: Get parents' OK for a limited PMT trial" }));
    fireEvent.click(await screen.findByRole('button', { name: 'Archive goal' }));
    await waitFor(() => {
      expect(screen.queryByRole('group', { name: "Get parents' OK for a limited PMT trial" })).not.toBeInTheDocument();
    });

    const visibleOrder = () => within(stack).getAllByRole('listitem').map((item) => item.textContent ?? '');
    expect(visibleOrder().findIndex((text) => text.includes('Plan the offsite'))).toBeGreaterThan(
      visibleOrder().findIndex((text) => text.includes('Configuring GitHub Copilot and Stripe tax settings')),
    );
    fireEvent.click(within(stack).getByRole('button', { name: 'Move stack task up: Plan the offsite' }));
    await waitFor(() => {
      expect(visibleOrder().findIndex((text) => text.includes('Plan the offsite'))).toBeLessThan(
        visibleOrder().findIndex((text) => text.includes('Configuring GitHub Copilot and Stripe tax settings')),
      );
    });
  });

  it('closes menu-opened dialogs with Escape and keeps focus inside the dialog', async () => {
    renderTasks();
    const trigger = await screen.findByRole('button', { name: 'Goal actions: Fully backtest 5 PMT strategies' });
    fireEvent.click(trigger);
    fireEvent.click(await screen.findByRole('button', { name: 'Duplicate goal' }));
    const dialog = await screen.findByRole('dialog', { name: 'Duplicate goal' });
    expect(dialog.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Duplicate goal' })).not.toBeInTheDocument());
  });
});
