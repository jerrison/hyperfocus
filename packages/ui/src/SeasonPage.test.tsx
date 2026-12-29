import { createMemoryHistory } from '@tanstack/react-router';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MemoryStorageAdapter,
  addDays,
  buildSeasonReportContent,
  createGoal,
  createSampleData,
  createSeasonPlan,
  createTask,
  newSeasonId,
  seasonDayInfo,
  seasonNameFor,
  seasonRecap,
  toDateKey,
  type Block,
  type CoachReport,
  type FocusSession,
  type Goal,
  type Milestone,
  type Notice,
  type Season,
  type SeasonPlan,
  type Task,
} from '@superfocus/core';
import { App } from './App';
import { createAppRouter } from './router';
import { useUiStore } from './state/uiStore';
import { seedCompletedOnboarding } from './test/helpers';

function renderSeason(storage = new MemoryStorageAdapter(), path = '/season') {
  seedCompletedOnboarding(storage);
  const router = createAppRouter({ history: createMemoryHistory({ initialEntries: [path] }) });
  render(<App router={router} storage={storage} environment={{ platform: 'darwin' }} />);
  return { storage, router };
}

const todayKey = () => toDateKey(new Date());

async function seasonsIn(storage: MemoryStorageAdapter): Promise<Season[]> {
  return (await storage.list('seasons')) as unknown as Season[];
}

async function goalsIn(storage: MemoryStorageAdapter): Promise<Goal[]> {
  return (await storage.list('goals')) as unknown as Goal[];
}

async function tasksIn(storage: MemoryStorageAdapter): Promise<Task[]> {
  return (await storage.list('tasks')) as unknown as Task[];
}

async function plansIn(storage: MemoryStorageAdapter): Promise<SeasonPlan[]> {
  return (await storage.list('seasonPlans')) as unknown as SeasonPlan[];
}

async function storageWithCompletedSeason() {
  const storage = new MemoryStorageAdapter();
  const now = new Date();
  const nowIso = now.toISOString();
  const season: Season = {
    id: newSeasonId(),
    name: 'Fall 2026',
    number: 1,
    startDate: '2026-09-01',
    endDate: '2026-11-30',
    status: 'completed',
    manifesto: 'Old promise.',
    manifestoSignerName: 'Jerrison Li',
    manifestoSignedAt: nowIso,
    wrappedAt: nowIso,
    keepCoachMemory: true,
    createdAt: nowIso,
  };
  const ship = createGoal({ name: 'Ship v2', kind: 'season', color: 'blue', icon: 'rocket', order: 0, now });
  const admin = createGoal({ name: 'Admin', kind: 'support', color: 'gray', icon: 'dollar', order: 1, now });
  const inbox = createGoal({ name: 'Inbox', kind: 'inbox', color: 'gray', icon: 'inbox', order: 0, now });
  const task = createTask({ title: 'Old task', goalId: ship.id, now });
  await storage.put('seasons', season.id, season);
  for (const goal of [ship, admin, inbox]) await storage.put('goals', goal.id, goal);
  await storage.put('tasks', task.id, task);
  return { storage, season, ship, admin, inbox };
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

describe('Season page', () => {
  it('shows the active season with day progress, manifesto, goals, milestones, and support areas', async () => {
    renderSeason();
    const region = await screen.findByRole('region', { name: 'Season' });
    const data = createSampleData(todayKey(), new Date());
    const info = seasonDayInfo(data.season, todayKey());

    expect(within(region).getByRole('heading', { name: 'Season', level: 1 })).toBeInTheDocument();
    expect(await within(region).findByText(new RegExp(data.season.name))).toBeInTheDocument();
    expect(await within(region).findByText(`Day ${info.dayNumber} of ${info.totalDays}`)).toBeInTheDocument();
    expect(within(region).getByText(`${info.daysLeft} days left`)).toBeInTheDocument();
    expect(within(region).getByText('Your manifesto, signed')).toBeInTheDocument();
    expect(
      within(region).getByText('Finish what matters. Protect the time that makes it real.'),
    ).toBeInTheDocument();
    expect(within(region).getByText(/Signed by Jerrison Li/)).toBeInTheDocument();

    const parents = await within(region).findByRole('group', { name: "Get parents' OK for a limited PMT trial" });
    expect(within(parents).getByDisplayValue('PMT trial approved')).toBeInTheDocument();
    expect(within(parents).getByText('0/1 tasks · 0/1 milestones')).toBeInTheDocument();
    expect(within(region).getByRole('group', { name: 'Inbox' })).toBeInTheDocument();
    expect(within(region).getByRole('group', { name: 'Finance & Admin' })).toBeInTheDocument();
    expect(within(region).queryByRole('button', { name: /Show archived/ })).not.toBeInTheDocument();
  });

  it('creates, edits, archives, restores, duplicates, reorders, and deletes goals from the season page', async () => {
    const { storage } = renderSeason();
    const region = await screen.findByRole('region', { name: 'Season' });
    await within(region).findByRole('group', { name: 'Finance & Admin' });

    fireEvent.click(within(region).getByRole('button', { name: 'New goal' }));
    const createDialog = await screen.findByRole('dialog', { name: 'New goal' });
    fireEvent.change(within(createDialog).getByLabelText('Goal name'), { target: { value: 'Ship the clone' } });
    fireEvent.click(within(createDialog).getByRole('button', { name: 'Color purple' }));
    fireEvent.click(within(createDialog).getByRole('button', { name: 'Icon rocket' }));
    fireEvent.click(within(createDialog).getByRole('button', { name: 'Save' }));
    expect(await within(region).findByRole('group', { name: 'Ship the clone' })).toBeInTheDocument();
    await waitFor(async () => {
      expect((await goalsIn(storage)).find((goal) => goal.name === 'Ship the clone')).toMatchObject({
        kind: 'season',
        color: 'purple',
        icon: 'rocket',
      });
    });

    fireEvent.click(within(region).getByRole('button', { name: 'Goal actions: Hit all planned research engineering milestones' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Edit goal' }));
    const editDialog = await screen.findByRole('dialog', { name: 'Edit goal' });
    fireEvent.change(within(editDialog).getByLabelText('Goal name'), { target: { value: 'Research milestones' } });
    fireEvent.click(within(editDialog).getByRole('button', { name: 'Save' }));
    expect(await within(region).findByRole('group', { name: 'Research milestones' })).toBeInTheDocument();

    fireEvent.click(within(region).getByRole('button', { name: 'Goal actions: Finance & Admin' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Archive support area' }));
    await waitFor(() => {
      expect(within(region).queryByRole('group', { name: 'Finance & Admin' })).not.toBeInTheDocument();
    });
    const showArchived = await within(region).findByRole('button', { name: 'Show archived (1)' });
    fireEvent.click(showArchived);
    expect(await within(region).findByRole('group', { name: 'Finance & Admin' })).toBeInTheDocument();
    fireEvent.click(within(region).getByRole('button', { name: 'Restore Finance & Admin' }));
    await waitFor(() => {
      expect(within(region).queryByRole('button', { name: /Show archived/ })).not.toBeInTheDocument();
    });
    expect(within(region).getByRole('group', { name: 'Finance & Admin' })).toBeInTheDocument();

    fireEvent.click(within(region).getByRole('button', { name: 'Goal actions: Health & Habits' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Duplicate support area' }));
    const duplicateDialog = await screen.findByRole('dialog', { name: 'Duplicate support area' });
    fireEvent.click(within(duplicateDialog).getByRole('button', { name: 'Duplicate' }));
    expect(await within(region).findByRole('group', { name: 'Health & Habits copy' })).toBeInTheDocument();
    await waitFor(async () => {
      const goals = await goalsIn(storage);
      const copy = goals.find((goal) => goal.name === 'Health & Habits copy');
      expect(copy).toBeDefined();
      const tasks = await tasksIn(storage);
      expect(tasks.some((task) => task.goalId === copy?.id && task.title === 'Morning run')).toBe(true);
    });

    fireEvent.click(within(region).getByRole('button', { name: 'Goal actions: Fully backtest 5 PMT strategies' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Move up' }));
    await waitFor(async () => {
      const goals = await goalsIn(storage);
      const backtest = goals.find((goal) => goal.name === 'Fully backtest 5 PMT strategies');
      const parents = goals.find((goal) => goal.name === "Get parents' OK for a limited PMT trial");
      expect(backtest?.order).toBeLessThan(parents?.order ?? 0);
    });

    fireEvent.click(within(region).getByRole('button', { name: 'Goal actions: Be in a relationship with someone I see regularly' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Delete goal' }));
    const deleteDialog = await screen.findByRole('dialog', { name: 'Delete goal' });
    expect(within(deleteDialog).getByText(/has 1 task and 1 milestone/)).toBeInTheDocument();
    fireEvent.click(within(deleteDialog).getByRole('button', { name: 'Delete anyway' }));
    await waitFor(() => {
      expect(
        within(region).queryByRole('group', { name: 'Be in a relationship with someone I see regularly' }),
      ).not.toBeInTheDocument();
    });
    await waitFor(async () => {
      const goals = await goalsIn(storage);
      const inbox = goals.find((goal) => goal.kind === 'inbox');
      const tasks = await tasksIn(storage);
      expect(tasks.find((task) => task.title === 'Plan date night')?.goalId).toBe(inbox?.id);
    });
  });

  it('runs the plan-season flow from the empty state, resumes, and creates an active season', async () => {
    const { storage, ship, admin } = await storageWithCompletedSeason();
    renderSeason(storage);
    const region = await screen.findByRole('region', { name: 'Season' });
    expect(await within(region).findByText("Let's kick off your Season")).toBeInTheDocument();
    expect(within(region).getByText('Fall 2026')).toBeInTheDocument();

    fireEvent.click(within(region).getByRole('button', { name: 'Kick off your Season' }));
    let dialog = await screen.findByRole('dialog', { name: 'Plan your season' });
    expect(within(dialog).getByText('Step 1 of 7')).toBeInTheDocument();
    expect(within(dialog).getByRole('heading', { name: "Let's kick off your Season" })).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Continue' }));

    await waitFor(() => expect(within(dialog).getByText('Step 2 of 7')).toBeInTheDocument());
    expect(within(dialog).getByRole('heading', { name: 'How long should your next season be?' })).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Exit season planning' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Plan your season' })).not.toBeInTheDocument());

    fireEvent.click(within(region).getByRole('button', { name: 'Kick off your Season' }));
    dialog = await screen.findByRole('dialog', { name: 'Plan your season' });
    expect(within(dialog).getByText('Step 2 of 7')).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: /Set your own/ }));
    fireEvent.change(within(dialog).getByLabelText('Season length in weeks'), { target: { value: '6' } });
    const endDate = addDays(todayKey(), 41);
    expect(within(dialog).getByText(new RegExp(`Ends .*${endDate.slice(0, 4)}`))).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Continue' }));

    await waitFor(() => expect(within(dialog).getByText('Step 3 of 7')).toBeInTheDocument());
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Select goal Ship v2' }));
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Select goal Admin' }));
    fireEvent.change(within(dialog).getByLabelText('Add goal'), { target: { value: 'Run a half marathon' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add goal' }));
    expect(await within(dialog).findByText('Run a half marathon')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Continue' }));

    await waitFor(() => expect(within(dialog).getByText('Step 4 of 7')).toBeInTheDocument());
    fireEvent.change(within(dialog).getByLabelText('Season ramble'), {
      target: { value: 'Run a half marathon and ship v2 of the product' },
    });
    const shapeButton = within(dialog).getByRole('button', { name: 'Shape my goals' });
    await waitFor(() => expect(shapeButton).toBeEnabled());
    fireEvent.click(shapeButton);

    await waitFor(() => expect(within(dialog).getByText('Step 5 of 7')).toBeInTheDocument());
    expect(within(dialog).getByRole('heading', { name: 'Follow up questions' })).toBeInTheDocument();
    const answers = within(dialog).getAllByRole('textbox');
    expect(answers.length).toBeGreaterThanOrEqual(2);
    fireEvent.change(within(dialog).getByLabelText(/^Answer: What does done look like/), {
      target: { value: 'Finish the beta by March' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Continue' }));

    await waitFor(() => expect(within(dialog).getByText('Step 6 of 7')).toBeInTheDocument());
    expect(within(dialog).getByRole('heading', { name: 'Your plan for this season' })).toBeInTheDocument();
    expect(within(dialog).getByDisplayValue('Run a half marathon')).toBeInTheDocument();
    expect(within(dialog).getByDisplayValue('Ship v2 of the product')).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText('Draft goal 1 name'), {
      target: { value: 'Run a half marathon in spring' },
    });
    fireEvent.change(within(dialog).getByLabelText('Draft goal 2 kind'), { target: { value: 'support' } });
    fireEvent.change(within(dialog).getByLabelText('Add goal'), { target: { value: 'Read 12 books' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add goal' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove goal Admin' }));
    await waitFor(() => expect(within(dialog).queryByText('Admin')).not.toBeInTheDocument());
    fireEvent.click(within(dialog).getByRole('button', { name: 'Continue' }));

    await waitFor(() => expect(within(dialog).getByText('Step 7 of 7')).toBeInTheDocument());
    expect(within(dialog).getByRole('heading', { name: 'A commitment to yourself' })).toBeInTheDocument();
    const manifesto = within(dialog).getByLabelText('Manifesto') as HTMLTextAreaElement;
    expect(manifesto.value).toContain('I commit to Ship v2, Run a half marathon in spring, Ship v2 of the product, and Read 12 books.');
    expect(manifesto.value).toContain('What success looks like: Finish the beta by March');
    expect(within(dialog).getByLabelText('Signer name')).toHaveValue('Jerrison Li');
    fireEvent.change(within(dialog).getByLabelText('Signer name'), { target: { value: 'Jerrison' } });
    const signButton = within(dialog).getByRole('button', { name: 'Sign my commitment' });
    fireEvent.click(signButton);
    fireEvent.click(signButton);

    const ready = await screen.findByRole('dialog', { name: 'Season ready' });
    expect(within(ready).getByRole('heading', { name: 'Your season is live' })).toBeInTheDocument();
    fireEvent.click(within(ready).getByRole('button', { name: 'Open my season' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Season ready' })).not.toBeInTheDocument());

    const seasonName = seasonNameFor(todayKey());
    expect(await within(region).findByText(new RegExp(seasonName))).toBeInTheDocument();
    expect(within(region).getByText('Day 1 of 42')).toBeInTheDocument();
    expect(within(region).getByText(/Signed by Jerrison/)).toBeInTheDocument();
    expect(await within(region).findByRole('group', { name: 'Run a half marathon in spring' })).toBeInTheDocument();
    expect(within(region).getByRole('group', { name: 'Read 12 books' })).toBeInTheDocument();
    expect(within(region).getByRole('group', { name: 'Ship v2 of the product' })).toBeInTheDocument();
    expect(within(region).getByRole('group', { name: 'Admin' })).toBeInTheDocument();

    await waitFor(async () => {
      const seasons = await seasonsIn(storage);
      expect(seasons).toHaveLength(2);
      const active = seasons.find((season) => season.status === 'active');
      expect(active).toMatchObject({
        name: seasonName,
        number: 2,
        startDate: todayKey(),
        endDate: addDays(todayKey(), 41),
        manifestoSignerName: 'Jerrison',
        keepCoachMemory: true,
      });
      expect(active?.manifesto).toContain('I commit to Ship v2');
      expect(active?.manifestoSignedAt).not.toBeNull();
      expect(seasons.find((season) => season.id !== active?.id)).toMatchObject({ status: 'completed' });
      const goals = await goalsIn(storage);
      expect(goals.find((goal) => goal.id === ship.id)).toMatchObject({ kind: 'season', archived: false });
      expect(goals.find((goal) => goal.id === admin.id)).toMatchObject({ kind: 'support' });
      expect(goals.find((goal) => goal.name === 'Run a half marathon in spring')).toMatchObject({ kind: 'season' });
      expect(goals.find((goal) => goal.name === 'Ship v2 of the product')).toMatchObject({ kind: 'support' });
      expect(goals.find((goal) => goal.name === 'Read 12 books')).toMatchObject({ kind: 'season' });
      expect(await plansIn(storage)).toHaveLength(0);
    });
  });

  it('wraps the season with recap cards and completes it', async () => {
    const { storage } = renderSeason();
    const region = await screen.findByRole('region', { name: 'Season' });
    await within(region).findByText('Your manifesto, signed');

    fireEvent.click(within(region).getByRole('button', { name: 'Wrap season' }));
    const dialog = await screen.findByRole('dialog', { name: 'Season wrap' });
    expect(within(dialog).getByText(/Card 1 of 5/)).toBeInTheDocument();
    expect(within(dialog).getByRole('heading', { name: 'Your manifesto, signed' })).toBeInTheDocument();
    expect(within(dialog).getByText('Finish what matters. Protect the time that makes it real.')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Previous card' })).toBeDisabled();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Next card' }));
    expect(within(dialog).getByRole('heading', { name: 'Where your time went.' })).toBeInTheDocument();
    const timeList = within(dialog).getByRole('list', { name: 'Time by goal' });
    expect(within(timeList).getByText('Hit all planned research engineering milestones')).toBeInTheDocument();
    expect(within(timeList).getByText('50m')).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Next card' }));
    expect(within(dialog).getByRole('heading', { name: 'You closed 1 task.' })).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Next card' }));
    expect(within(dialog).getByRole('heading', { name: 'Focus is saying no to everything else.' })).toBeInTheDocument();
    expect(within(dialog).getByText(/You focused for/)).toBeInTheDocument();
    expect(within(dialog).getByText('Most of your focus happened between noon and 5pm.')).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Next card' }));
    expect(within(dialog).getByRole('heading', { name: 'Every one of them moved something forward.' })).toBeInTheDocument();
    expect(within(dialog).getByText('Season 1 · Wrapped')).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Next card' })).not.toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Previous card' }));
    expect(within(dialog).getByRole('heading', { name: 'Focus is saying no to everything else.' })).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Next card' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));

    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Season wrap' })).not.toBeInTheDocument());
    expect(await within(region).findByText("Let's kick off your Season")).toBeInTheDocument();
    expect(within(region).getByText('Past seasons')).toBeInTheDocument();
    await waitFor(async () => {
      const seasons = await seasonsIn(storage);
      expect(seasons[0]).toMatchObject({ status: 'completed' });
      expect(seasons[0]?.wrappedAt).not.toBeNull();
      const reports = (await storage.list('coachReports')) as unknown as CoachReport[];
      expect(reports).toHaveLength(1);
      expect(reports[0]).toMatchObject({ kind: 'season', sourceLabel: 'Season wrap' });
      const notices = (await storage.list('notices')) as unknown as Notice[];
      expect(notices.some((notice) => notice.type === 'season_report' && notice.reportId === reports[0]?.id && notice.readAt === null)).toBe(true);
    });
  });

  it('keeps the wrap open and lets you retry when saving the season report fails', async () => {
    const storage = new MemoryStorageAdapter();
    const originalPut = storage.put.bind(storage);
    let failed = false;
    const putSpy = vi.spyOn(storage, 'put').mockImplementation(async (collection, id, value) => {
      if (collection === 'coachReports' && !failed) {
        failed = true;
        throw new Error('disk full');
      }
      return originalPut(collection, id, value);
    });
    renderSeason(storage);
    const region = await screen.findByRole('region', { name: 'Season' });
    await within(region).findByText('Your manifesto, signed');

    fireEvent.click(within(region).getByRole('button', { name: 'Wrap season' }));
    const dialog = await screen.findByRole('dialog', { name: 'Season wrap' });
    for (let index = 0; index < 4; index += 1) {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Next card' }));
    }
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));

    expect(await screen.findByText("Couldn't save the season report.")).toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Season wrap' })).toBeInTheDocument();
    expect((await seasonsIn(storage))[0]).toMatchObject({ status: 'active', wrappedAt: null });
    expect(await storage.list('coachReports')).toHaveLength(0);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Season wrap' })).not.toBeInTheDocument());
    await waitFor(async () => {
      expect((await seasonsIn(storage))[0]?.status).toBe('completed');
      expect(await storage.list('coachReports')).toHaveLength(1);
    });
    putSpy.mockRestore();
  });

  it('plans the next season from the wrap with current goals preselected', async () => {
    const { storage } = renderSeason();
    const region = await screen.findByRole('region', { name: 'Season' });
    await within(region).findByText('Your manifesto, signed');

    fireEvent.click(within(region).getByRole('button', { name: 'Wrap season' }));
    const wrap = await screen.findByRole('dialog', { name: 'Season wrap' });
    for (let index = 0; index < 4; index += 1) {
      fireEvent.click(within(wrap).getByRole('button', { name: 'Next card' }));
    }
    fireEvent.click(within(wrap).getByRole('button', { name: 'Plan my next season' }));

    const dialog = await screen.findByRole('dialog', { name: 'Plan your season' });
    expect(within(dialog).getByText('Step 2 of 7')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Continue' }));
    await waitFor(() => expect(within(dialog).getByText('Step 3 of 7')).toBeInTheDocument());
    expect(within(dialog).getByRole('checkbox', { name: "Select goal Get parents' OK for a limited PMT trial" })).toBeChecked();
    expect(within(dialog).getByRole('checkbox', { name: 'Select goal Fully backtest 5 PMT strategies' })).toBeChecked();
    expect(within(dialog).getByRole('checkbox', { name: 'Select goal Health & Habits' })).not.toBeChecked();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Exit season planning' }));

    await waitFor(async () => {
      const seasons = await seasonsIn(storage);
      expect(seasons[0]?.status).toBe('completed');
      const plans = await plansIn(storage);
      expect(plans).toHaveLength(1);
      expect(plans[0]?.selectedGoalIds).toHaveLength(4);
    });
  });

  it('restarts the season with goal handoff and coach memory choice', async () => {
    const { storage } = renderSeason();
    const region = await screen.findByRole('region', { name: 'Season' });
    await within(region).findByText('Your manifesto, signed');

    fireEvent.click(within(region).getByRole('button', { name: 'Restart season' }));
    const restart = await screen.findByRole('dialog', { name: 'Restart season' });
    expect(within(restart).getByRole('heading', { name: 'Restart season?' })).toBeInTheDocument();

    fireEvent.click(
      within(restart).getByRole('button', { name: "Completed this season: Get parents' OK for a limited PMT trial" }),
    );
    expect(
      within(restart).getByRole('button', { name: "Completed this season: Get parents' OK for a limited PMT trial" }),
    ).toHaveTextContent('Completed');

    const relationshipGroup = within(restart).getByRole('group', {
      name: 'Action for Be in a relationship with someone I see regularly',
    });
    fireEvent.click(within(relationshipGroup).getByRole('button', { name: 'Archive' }));
    const backtestGroup = within(restart).getByRole('group', { name: 'Action for Fully backtest 5 PMT strategies' });
    fireEvent.click(within(backtestGroup).getByRole('button', { name: 'New target' }));
    fireEvent.click(within(restart).getByLabelText('Coach keeps what it knows about you'));
    const continueButton = within(restart).getByRole('button', { name: 'Continue to season planning' });
    fireEvent.click(continueButton);
    fireEvent.click(continueButton);

    const dialog = await screen.findByRole('dialog', { name: 'Plan your season' });
    await waitFor(async () => expect(await plansIn(storage)).toHaveLength(1));
    expect(within(dialog).getByText('Step 2 of 7')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Continue' }));
    await waitFor(() => expect(within(dialog).getByText('Step 3 of 7')).toBeInTheDocument());
    expect(within(dialog).getByRole('checkbox', { name: "Select goal Get parents' OK for a limited PMT trial" })).toBeChecked();
    expect(within(dialog).getByRole('checkbox', { name: 'Select goal Fully backtest 5 PMT strategies' })).toBeChecked();
    expect(within(dialog).queryByRole('checkbox', { name: 'Select goal Be in a relationship with someone I see regularly' })).not.toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Continue' }));
    await waitFor(() => expect(within(dialog).getByText('Step 4 of 7')).toBeInTheDocument());
    fireEvent.change(within(dialog).getByLabelText('Season ramble'), {
      target: { value: 'Finish the PMT trial and rest more' },
    });
    const shapeButton = within(dialog).getByRole('button', { name: 'Shape my goals' });
    await waitFor(() => expect(shapeButton).toBeEnabled());
    fireEvent.click(shapeButton);
    await waitFor(() => expect(within(dialog).getByText('Step 5 of 7')).toBeInTheDocument());
    fireEvent.click(within(dialog).getByRole('button', { name: 'Continue' }));
    await waitFor(() => expect(within(dialog).getByText('Step 6 of 7')).toBeInTheDocument());
    fireEvent.click(within(dialog).getByRole('button', { name: 'Continue' }));
    await waitFor(() => expect(within(dialog).getByText('Step 7 of 7')).toBeInTheDocument());
    fireEvent.click(within(dialog).getByRole('button', { name: 'Sign my commitment' }));

    const ready = await screen.findByRole('dialog', { name: 'Season ready' });
    fireEvent.click(within(ready).getByRole('button', { name: 'Open my season' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Season ready' })).not.toBeInTheDocument());

    await waitFor(async () => {
      const seasons = await seasonsIn(storage);
      expect(seasons).toHaveLength(2);
      const active = seasons.find((season) => season.status === 'active');
      expect(active).toMatchObject({ number: 2, keepCoachMemory: false });
      expect(seasons.find((season) => season.status === 'completed')?.wrappedAt).not.toBeNull();
      const goals = await goalsIn(storage);
      const parents = goals.find((goal) => goal.name === "Get parents' OK for a limited PMT trial");
      expect(parents?.completedAt).not.toBeNull();
      expect(parents?.archived).toBe(false);
      const backtest = goals.find((goal) => goal.name === 'Fully backtest 5 PMT strategies');
      expect(backtest?.completedAt).toBeNull();
      expect(backtest?.archived).toBe(false);
      expect(goals.find((goal) => goal.name === 'Be in a relationship with someone I see regularly')?.archived).toBe(true);

      const completedSeason = seasons.find((season) => season.status === 'completed');
      if (!completedSeason) throw new Error('missing completed season');
      const reports = (await storage.list('coachReports')) as unknown as CoachReport[];
      const seasonReport = reports.find((report) => report.kind === 'season');
      expect(seasonReport).toBeTruthy();
      const expected = buildSeasonReportContent(
        seasonRecap({
          season: completedSeason,
          goals,
          tasks: (await storage.list('tasks')) as unknown as Task[],
          milestones: (await storage.list('milestones')) as unknown as Milestone[],
          blocks: (await storage.list('blocks')) as unknown as Block[],
          focusSessions: (await storage.list('focusSessions')) as unknown as FocusSession[],
        }),
      );
      expect(seasonReport).toMatchObject({
        summary: expected.summary,
        wentWell: expected.wentWell,
        notWell: expected.notWell,
        recommendations: expected.recommendations,
      });
      const notices = (await storage.list('notices')) as unknown as Notice[];
      expect(notices.some((notice) => notice.type === 'season_report' && notice.reportId === seasonReport?.id)).toBe(true);
    });
  });

  it('cancels the wrap from the header close button without completing the season', async () => {
    const { storage } = renderSeason();
    const region = await screen.findByRole('region', { name: 'Season' });
    await within(region).findByText('Your manifesto, signed');

    fireEvent.click(within(region).getByRole('button', { name: 'Wrap season' }));
    const dialog = await screen.findByRole('dialog', { name: 'Season wrap' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close season wrap' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Season wrap' })).not.toBeInTheDocument());
    expect(await within(region).findByText('Your manifesto, signed')).toBeInTheDocument();
    const seasons = await seasonsIn(storage);
    expect(seasons[0]).toMatchObject({ status: 'active', wrappedAt: null });
  });

  it('keeps archived goals restorable when no season is active', async () => {
    const { storage } = renderSeason();
    const region = await screen.findByRole('region', { name: 'Season' });
    await within(region).findByText('Your manifesto, signed');

    fireEvent.click(within(region).getByRole('button', { name: 'Goal actions: Health & Habits' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Archive support area' }));
    await waitFor(() => {
      expect(within(region).queryByRole('group', { name: 'Health & Habits' })).not.toBeInTheDocument();
    });

    fireEvent.click(within(region).getByRole('button', { name: 'Wrap season' }));
    const wrap = await screen.findByRole('dialog', { name: 'Season wrap' });
    for (let index = 0; index < 4; index += 1) {
      fireEvent.click(within(wrap).getByRole('button', { name: 'Next card' }));
    }
    fireEvent.click(within(wrap).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Season wrap' })).not.toBeInTheDocument());
    expect(await within(region).findByText("Let's kick off your Season")).toBeInTheDocument();

    fireEvent.click(within(region).getByRole('button', { name: 'Show archived (1)' }));
    fireEvent.click(await within(region).findByRole('button', { name: 'Restore Health & Habits' }));
    await waitFor(() => {
      expect(within(region).queryByRole('button', { name: /Show archived/ })).not.toBeInTheDocument();
    });
    await waitFor(async () => {
      expect((await goalsIn(storage)).find((goal) => goal.name === 'Health & Habits')?.archived).toBe(false);
    });
    fireEvent.click(screen.getByRole('button', { name: 'Tasks' }));
    expect(await screen.findByRole('group', { name: 'Health & Habits' })).toBeInTheDocument();
  });

  it('starts a resumed plan on the day it is signed', async () => {
    const storage = new MemoryStorageAdapter();
    const plan = {
      ...createSeasonPlan({
        now: new Date(),
        startDate: addDays(todayKey(), -30),
        durationWeeks: 4,
        step: 'manifesto',
      }),
      manifestoText: 'I commit to finishing.',
      signerName: 'Jerrison',
    };
    await storage.put('seasonPlans', plan.id, plan);
    useUiStore.setState({ seasonFlow: 'plan' });
    renderSeason(storage);

    const dialog = await screen.findByRole('dialog', { name: 'Plan your season' });
    expect(within(dialog).getByText('Step 7 of 7')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Sign my commitment' }));
    const ready = await screen.findByRole('dialog', { name: 'Season ready' });
    fireEvent.click(within(ready).getByRole('button', { name: 'Open my season' }));
    await waitFor(async () => {
      const seasons = await seasonsIn(storage);
      const active = seasons.find((season) => season.status === 'active');
      expect(active?.startDate).toBe(todayKey());
      expect(active?.endDate).toBe(addDays(todayKey(), 27));
    });
  });

  it('opens the coaching kickoff from the top bar when there is no active season', async () => {
    const { storage } = await storageWithCompletedSeason();
    renderSeason(storage, '/');
    await screen.findByRole('region', { name: 'Calendar' });
    fireEvent.click(screen.getByRole('button', { name: 'Kick off your Season' }));
    const dialog = await screen.findByRole('dialog', { name: 'Season kickoff' });
    expect(within(dialog).getByRole('button', { name: 'Start kickoff' })).toBeInTheDocument();
  });
});
