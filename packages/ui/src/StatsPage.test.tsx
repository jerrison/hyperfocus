import { createMemoryHistory } from '@tanstack/react-router';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MemoryStorageAdapter,
  activeSeason,
  blockSchema,
  computeStats,
  createGoal,
  createLocalStore,
  createSampleData,
  createTask,
  focusSessionSchema,
  newBlockId,
  newFocusSessionId,
  toDateKey,
  type StatsPeriod,
} from '@superfocus/core';
import { App } from './App';
import { formatMinutes } from './lib/format';
import { createAppRouter } from './router';
import { useUiStore } from './state/uiStore';
import { seedCompletedOnboarding } from './test/helpers';

function renderStats(options: { storage?: MemoryStorageAdapter; path?: string } = {}) {
  const storage = options.storage ?? new MemoryStorageAdapter();
  if (!options.storage) seedCompletedOnboarding(storage);
  const router = createAppRouter({ history: createMemoryHistory({ initialEntries: [options.path ?? '/stats'] }) });
  render(<App router={router} storage={storage} environment={{ platform: 'darwin' }} />);
  return { storage, router };
}

function expectedStats(period: StatsPeriod, habitSummaryDays = 7) {
  const now = new Date();
  const todayKey = toDateKey(now);
  const data = createSampleData(todayKey, now);
  return computeStats({
    period,
    todayKey,
    now,
    weekStartsOn: 'monday',
    season: activeSeason([data.season]),
    goals: data.goals,
    milestones: data.milestones,
    tasks: data.tasks,
    blocks: data.blocks,
    focusSessions: data.focusSessions,
    habitSummaryDays,
  });
}

function localBlockTimes(dateKey: string, startHour: number, endHour: number) {
  const [year, month, day] = dateKey.split('-').map(Number);
  return {
    startTime: new Date(year!, month! - 1, day!, startHour).toISOString(),
    endTime: new Date(year!, month! - 1, day!, endHour).toISOString(),
  };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 28, 12, 0, 0));
  useUiStore.setState({
    theme: 'light',
    view: 'day',
    currentDate: toDateKey(new Date()),
    settingsOpen: false,
    settingsTab: 'general',
    walkthroughActive: false,
    shortcutsHelpOpen: false,
    seasonFlow: null,
    statsHiddenItems: [],
    habitSummaryDays: 7,
  });
  document.documentElement.classList.remove('dark');
  document.documentElement.removeAttribute('data-theme');
});

afterEach(() => {
  vi.useRealTimers();
});

describe('Stats page', () => {
  it('is reachable from the rail and renders every section for the week period', async () => {
    const { router } = renderStats({ path: '/' });
    await screen.findByRole('region', { name: 'Calendar' });

    const nav = screen.getByRole('navigation', { name: 'Main' });
    fireEvent.click(within(nav).getByRole('button', { name: 'Stats' }));
    const region = await screen.findByRole('region', { name: 'Stats' });
    expect(router.state.location.pathname).toBe('/stats');
    expect(within(nav).getByRole('button', { name: 'Stats' })).toHaveAttribute('aria-current', 'page');
    expect(within(region).getByRole('heading', { level: 1, name: 'Stats' })).toBeInTheDocument();

    const periodGroup = within(region).getByRole('group', { name: 'Stats period' });
    for (const label of ['Today', 'Week', 'Month', 'Season']) {
      expect(within(periodGroup).getByRole('button', { name: label })).toBeInTheDocument();
    }
    expect(within(periodGroup).getByRole('button', { name: 'Week' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('stats-range').textContent).toMatch(/^This week · /);

    const expected = expectedStats('week');

    const coachRead = within(region).getByRole('region', { name: 'Coach read' });
    expect(within(coachRead).getByText(expected.coachRead.label)).toBeInTheDocument();
    expect(within(coachRead).getByText(expected.coachRead.summary)).toBeInTheDocument();
    for (const line of expected.coachRead.goalLines) {
      const row = within(coachRead).getByText(line.goalName).closest('li');
      expect(row?.textContent).toContain(`${line.progress}%`);
      expect(row?.textContent).toContain(line.text);
    }

    const focusScore = within(region).getByRole('region', { name: 'Focus score' });
    expect(within(focusScore).getByText(`${expected.focusScore}%`)).toBeInTheDocument();
    expect(within(focusScore).getByText('finished vs planned')).toBeInTheDocument();
    expect(
      within(focusScore).getByText(
        `${formatMinutes(expected.completedMinutes)} of ${formatMinutes(expected.plannedMinutes)} planned minutes done`,
      ),
    ).toBeInTheDocument();
    expect(within(focusScore).getByRole('group', { name: 'Daily focus score' })).toBeInTheDocument();

    const focusedTime = within(region).getByRole('region', { name: 'Focused time' });
    expect(within(focusedTime).getByText(formatMinutes(expected.focusedMinutes))).toBeInTheDocument();
    expect(
      within(focusedTime).getByText(`${expected.focusSessions} ${expected.focusSessions === 1 ? 'session' : 'sessions'}`),
    ).toBeInTheDocument();

    const focusQuality = within(region).getByRole('region', { name: 'Focus quality' });
    expect(within(focusQuality).getByText(`${expected.focusQuality}%`)).toBeInTheDocument();
    expect(
      within(focusQuality).getByText(
        `average of ${expected.focusQualitySessions} scored ${expected.focusQualitySessions === 1 ? 'session' : 'sessions'}`,
      ),
    ).toBeInTheDocument();

    const tasks = within(region).getByRole('region', { name: 'Tasks' });
    expect(within(tasks).getByText(String(expected.completedTasks))).toBeInTheDocument();
    expect(within(tasks).getByText(`${expected.openTasks} open`)).toBeInTheDocument();

    const energy = within(region).getByRole('region', { name: 'Energy' });
    expect(within(energy).getByText('—')).toBeInTheDocument();
    expect(within(energy).getByText('No ratings yet')).toBeInTheDocument();

    const whereTimeWent = within(region).getByRole('region', { name: 'Where time went' });
    for (const entry of expected.whereTimeWent) {
      expect(within(whereTimeWent).getByText(entry.goalName)).toBeInTheDocument();
      expect(
        within(whereTimeWent).getByText(`${formatMinutes(entry.minutes)} · ${Math.round(entry.share * 100)}%`),
      ).toBeInTheDocument();
    }

    const focusByDay = within(region).getByRole('region', { name: 'Focus by day' });
    const focusedDay = expected.daily.find((day) => day.focusedMinutes > 0);
    expect(focusedDay).toBeDefined();
    expect(
      within(focusByDay).getByRole('img', {
        name: `${focusedDay?.dateKey}: ${focusedDay?.focusedMinutes} focused minutes`,
      }),
    ).toBeInTheDocument();

    const habits = within(region).getByRole('region', { name: 'Habits' });
    expect(within(habits).getByText('Morning run')).toBeInTheDocument();
    expect(within(habits).getByText('Not done today')).toBeInTheDocument();
    expect(within(habits).getByText('0 of 7 days · 0%')).toBeInTheDocument();
    expect(within(habits).getByText('This week: 0 of 1 day · 0%')).toBeInTheDocument();
    expect(within(habits).getAllByRole('img', { name: /^Morning run \d{4}-\d{2}-\d{2}: / })).toHaveLength(7);
    expect(within(habits).getByRole('combobox', { name: 'Habit summary days' })).toHaveValue('7');
  });

  it('switches between Today, Week, Month and Season and recomputes the page', async () => {
    renderStats();
    const region = await screen.findByRole('region', { name: 'Stats' });
    const periodGroup = within(region).getByRole('group', { name: 'Stats period' });

    fireEvent.click(within(periodGroup).getByRole('button', { name: 'Today' }));
    await waitFor(() =>
      expect(within(periodGroup).getByRole('button', { name: 'Today' })).toHaveAttribute('aria-pressed', 'true'),
    );
    const today = expectedStats('today');
    expect(screen.getByTestId('stats-range').textContent).toMatch(/^Today · /);
    expect(
      within(within(region).getByRole('region', { name: 'Focused time' })).getByText(
        `${today.focusSessions} ${today.focusSessions === 1 ? 'session' : 'sessions'}`,
      ),
    ).toBeInTheDocument();
    expect(
      within(within(region).getByRole('region', { name: 'Focus by day' })).getByText(
        'No focus sessions in this period yet. Start one from a block or task.',
      ),
    ).toBeInTheDocument();
    expect(
      within(within(region).getByRole('region', { name: 'Where time went' })).getByText(
        'No focused time or completed blocks in this period yet. Start a focus session from a block or task.',
      ),
    ).toBeInTheDocument();
    expect(
      within(within(region).getByRole('region', { name: 'Focus score' })).getByText(
        'No planned time in the previous period',
      ),
    ).toBeInTheDocument();

    fireEvent.click(within(periodGroup).getByRole('button', { name: 'Month' }));
    await waitFor(() =>
      expect(within(periodGroup).getByRole('button', { name: 'Month' })).toHaveAttribute('aria-pressed', 'true'),
    );
    const month = expectedStats('month');
    expect(screen.getByTestId('stats-range').textContent).toMatch(/^This month · /);
    expect(
      within(within(region).getByRole('region', { name: 'Focus score' })).getByText(`${month.focusScore}%`),
    ).toBeInTheDocument();
    expect(
      within(within(region).getByRole('region', { name: 'Focus score' })).getAllByRole('img', {
        name: /focus score$/,
      }),
    ).toHaveLength(month.daily.length);

    fireEvent.click(within(periodGroup).getByRole('button', { name: 'Season' }));
    await waitFor(() =>
      expect(within(periodGroup).getByRole('button', { name: 'Season' })).toHaveAttribute('aria-pressed', 'true'),
    );
    const season = expectedStats('season');
    expect(screen.getByTestId('stats-range').textContent).toMatch(new RegExp(`^${season.range.label} · `));
    expect(
      within(within(region).getByRole('region', { name: 'Focus score' })).getByText(`${season.focusScore}%`),
    ).toBeInTheDocument();

    fireEvent.click(within(periodGroup).getByRole('button', { name: 'Week' }));
    await waitFor(() =>
      expect(within(periodGroup).getByRole('button', { name: 'Week' })).toHaveAttribute('aria-pressed', 'true'),
    );
    expect(screen.getByTestId('stats-range').textContent).toMatch(/^This week · /);
  });

  it('shows an empty state for a fresh store and keeps it across periods', async () => {
    const storage = new MemoryStorageAdapter();
    seedCompletedOnboarding(storage, 'fresh');
    const { router } = renderStats({ storage });
    const region = await screen.findByRole('region', { name: 'Stats' });

    expect(within(region).getByRole('heading', { name: 'No stats for this period yet' })).toBeInTheDocument();
    expect(
      within(region).getByText(
        'Plan a season, add blocks or tasks, or start a focus session, and your stats will show up here.',
      ),
    ).toBeInTheDocument();
    expect(within(region).queryByRole('region', { name: 'Coach read' })).not.toBeInTheDocument();
    expect(within(region).queryByRole('region', { name: 'Where time went' })).not.toBeInTheDocument();

    const periodGroup = within(region).getByRole('group', { name: 'Stats period' });
    fireEvent.click(within(periodGroup).getByRole('button', { name: 'Today' }));
    await waitFor(() => expect(screen.getByTestId('stats-range').textContent).toMatch(/^Today · /));
    expect(within(region).getByRole('heading', { name: 'No stats for this period yet' })).toBeInTheDocument();

    fireEvent.click(within(periodGroup).getByRole('button', { name: 'Month' }));
    await waitFor(() => expect(screen.getByTestId('stats-range').textContent).toMatch(/^This month · /));
    expect(within(region).getByRole('heading', { name: 'No stats for this period yet' })).toBeInTheDocument();

    fireEvent.click(within(periodGroup).getByRole('button', { name: 'Season' }));
    await waitFor(() => expect(screen.getByTestId('stats-range').textContent).toBe('No active season'));
    expect(within(region).getByRole('heading', { name: 'No stats for this period yet' })).toBeInTheDocument();

    fireEvent.click(within(region).getByRole('button', { name: 'Plan your season' }));
    await screen.findByRole('region', { name: 'Season' });
    expect(router.state.location.pathname).toBe('/season');

    fireEvent.click(within(screen.getByRole('navigation', { name: 'Main' })).getByRole('button', { name: 'Stats' }));
    await screen.findByRole('region', { name: 'Stats' });
    fireEvent.click(screen.getByRole('button', { name: 'Start a focus session' }));
    await screen.findByRole('region', { name: 'Focus' });
    expect(router.state.location.pathname).toBe('/focus');
  });

  it('derives focused time, quality, where time went, energy and habits from the local store', async () => {
    const storage = new MemoryStorageAdapter();
    seedCompletedOnboarding(storage, 'fresh');
    const store = createLocalStore(storage);
    const now = new Date();
    const todayKey = toDateKey(now);
    const goal = createGoal({ name: 'Studio', kind: 'season', color: 'blue', icon: 'target', now });
    await store.goals.save(goal);
    const habit = {
      ...createTask({ title: 'Morning run', goalId: goal.id, isHabit: true, now }),
      completionDates: [todayKey],
    };
    await store.tasks.save(habit);
    const block = blockSchema.parse({
      id: newBlockId(),
      title: 'Deep work',
      notes: '',
      type: 'task',
      startTime: new Date(now.getTime() - 60 * 60_000).toISOString(),
      endTime: now.toISOString(),
      goalId: goal.id,
      taskId: null,
      isCompleted: true,
      isAllDay: false,
      ritual: null,
      recurrence: null,
      energyRating: 'energizing',
    });
    await store.blocks.save(block);
    const session = focusSessionSchema.parse({
      id: newFocusSessionId(),
      blockId: block.id,
      taskId: null,
      status: 'ended',
      startedAt: new Date(now.getTime() - 45 * 60_000).toISOString(),
      plannedDurationMs: 45 * 60_000,
      pauses: [],
      endedAt: now.toISOString(),
      actualFocusDurationMs: 30 * 60_000,
      focusQuality: 90,
      energyRating: 'energizing',
    });
    await store.focusSessions.save(session);

    renderStats({ storage });
    const region = await screen.findByRole('region', { name: 'Stats' });
    await within(region).findByRole('region', { name: 'Coach read' });

    const focusedTime = within(region).getByRole('region', { name: 'Focused time' });
    expect(within(focusedTime).getByText('30m')).toBeInTheDocument();
    expect(within(focusedTime).getByText('1 session')).toBeInTheDocument();

    const focusQuality = within(region).getByRole('region', { name: 'Focus quality' });
    expect(within(focusQuality).getByText('90%')).toBeInTheDocument();
    expect(within(focusQuality).getByText('average of 1 scored session')).toBeInTheDocument();

    const whereTimeWent = within(region).getByRole('region', { name: 'Where time went' });
    expect(within(whereTimeWent).getByText('Studio')).toBeInTheDocument();
    expect(within(whereTimeWent).getByText('30m · 100%')).toBeInTheDocument();

    const energy = within(region).getByRole('region', { name: 'Energy' });
    expect(within(energy).getByText('100%')).toBeInTheDocument();
    expect(within(energy).getByText('energizing · 1 of 1 rated')).toBeInTheDocument();
    expect(within(energy).getByText('1 energizing')).toBeInTheDocument();
    expect(within(energy).getByText('0 draining')).toBeInTheDocument();

    const habits = within(region).getByRole('region', { name: 'Habits' });
    expect(within(habits).getByText('Morning run')).toBeInTheDocument();
    expect(within(habits).getByText('Done today')).toBeInTheDocument();
    expect(within(habits).getByText('1 of 7 days · 14%')).toBeInTheDocument();
    expect(within(habits).getByText('This week: 1 of 1 day · 100%')).toBeInTheDocument();
    expect(within(habits).getByRole('img', { name: 'Morning run 2026-12-28: done' })).toBeInTheDocument();
  });

  it('hides and restores sections from Customize and persists the choice', async () => {
    renderStats();
    const region = await screen.findByRole('region', { name: 'Stats' });
    await within(region).findByRole('region', { name: 'Coach read' });
    expect(within(region).getByRole('region', { name: 'Where time went' })).toBeInTheDocument();

    fireEvent.click(within(region).getByRole('button', { name: 'Customize' }));
    const whereCheckbox = await screen.findByRole('checkbox', { name: 'Where time went' });
    expect(whereCheckbox).toBeChecked();
    fireEvent.click(whereCheckbox);
    await waitFor(() =>
      expect(within(region).queryByRole('region', { name: 'Where time went' })).not.toBeInTheDocument(),
    );
    expect(useUiStore.getState().statsHiddenItems).toEqual(['where-time-went']);
    expect(localStorage.getItem('superfocus-clone:ui')).toContain('where-time-went');

    fireEvent.click(screen.getByRole('checkbox', { name: 'Habits' }));
    await waitFor(() => expect(within(region).queryByRole('region', { name: 'Habits' })).not.toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: 'Show all sections' }));
    await waitFor(() =>
      expect(within(region).getByRole('region', { name: 'Where time went' })).toBeInTheDocument(),
    );
    expect(within(region).getByRole('region', { name: 'Habits' })).toBeInTheDocument();
    expect(useUiStore.getState().statsHiddenItems).toEqual([]);

    for (const label of [
      'Coach read',
      'Focus score',
      'Focused time',
      'Focus quality',
      'Tasks',
      'Energy',
      'Where time went',
      'Focus by day',
      'Habits',
    ]) {
      fireEvent.click(screen.getByRole('checkbox', { name: label }));
    }
    expect(await within(region).findByRole('heading', { name: 'All stats sections are hidden' })).toBeInTheDocument();
    fireEvent.click(within(region).getByRole('button', { name: 'Show all sections' }));
    expect(await within(region).findByRole('region', { name: 'Coach read' })).toBeInTheDocument();
  });

  it('changes the habit summary days and updates the habit history', async () => {
    renderStats();
    const region = await screen.findByRole('region', { name: 'Stats' });
    await within(region).findByRole('region', { name: 'Coach read' });
    const habits = within(region).getByRole('region', { name: 'Habits' });
    const select = within(habits).getByRole('combobox', { name: 'Habit summary days' });
    expect(within(habits).getAllByRole('img', { name: /^Morning run \d{4}-\d{2}-\d{2}: / })).toHaveLength(7);
    expect(within(habits).getByText('0 of 7 days · 0%')).toBeInTheDocument();

    fireEvent.change(select, { target: { value: '14' } });
    await waitFor(() =>
      expect(within(habits).getAllByRole('img', { name: /^Morning run \d{4}-\d{2}-\d{2}: / })).toHaveLength(14),
    );
    expect(within(habits).getByText('0 of 14 days · 0%')).toBeInTheDocument();
    expect(useUiStore.getState().habitSummaryDays).toBe(14);
    expect(within(habits).getByRole('combobox', { name: 'Habit summary days' })).toHaveValue('14');

    fireEvent.change(select, { target: { value: '30' } });
    await waitFor(() =>
      expect(within(habits).getAllByRole('img', { name: /^Morning run \d{4}-\d{2}-\d{2}: / })).toHaveLength(30),
    );
    expect(within(habits).getByText('0 of 30 days · 0%')).toBeInTheDocument();
  });

  it('shows the focus score trend against the previous period', async () => {
    const storage = new MemoryStorageAdapter();
    seedCompletedOnboarding(storage, 'fresh');
    const store = createLocalStore(storage);
    const now = new Date();
    const todayKey = toDateKey(now);
    const lastWeekKey = toDateKey(new Date(now.getTime() - 7 * 24 * 60 * 60_000));
    await store.blocks.save(
      blockSchema.parse({
        id: newBlockId(),
        title: 'Today deep work',
        notes: '',
        type: 'task',
        ...localBlockTimes(todayKey, 9, 10),
        goalId: null,
        taskId: null,
        isCompleted: true,
        isAllDay: false,
        ritual: null,
        recurrence: null,
      }),
    );
    await store.blocks.save(
      blockSchema.parse({
        id: newBlockId(),
        title: 'Last week missed',
        notes: '',
        type: 'task',
        ...localBlockTimes(lastWeekKey, 9, 10),
        goalId: null,
        taskId: null,
        isCompleted: false,
        isAllDay: false,
        ritual: null,
        recurrence: null,
      }),
    );

    renderStats({ storage });
    const region = await screen.findByRole('region', { name: 'Stats' });
    await within(region).findByRole('region', { name: 'Focus score' });
    expect(
      within(within(region).getByRole('region', { name: 'Focus score' })).getByText('+100 pts vs last week'),
    ).toBeInTheDocument();
  });

  it('hides the trend when the current period has no planned time', async () => {
    const storage = new MemoryStorageAdapter();
    seedCompletedOnboarding(storage, 'fresh');
    const store = createLocalStore(storage);
    const now = new Date();
    const todayKey = toDateKey(now);
    const lastWeekKey = toDateKey(new Date(now.getTime() - 7 * 24 * 60 * 60_000));
    await store.tasks.save({ ...createTask({ title: 'Morning run', isHabit: true, now }), completionDates: [todayKey] });
    await store.blocks.save(
      blockSchema.parse({
        id: newBlockId(),
        title: 'Last week done',
        notes: '',
        type: 'task',
        ...localBlockTimes(lastWeekKey, 9, 10),
        goalId: null,
        taskId: null,
        isCompleted: true,
        isAllDay: false,
        ritual: null,
        recurrence: null,
      }),
    );

    renderStats({ storage });
    const region = await screen.findByRole('region', { name: 'Stats' });
    await within(region).findByRole('region', { name: 'Focus score' });
    const focusScore = within(region).getByRole('region', { name: 'Focus score' });
    expect(within(focusScore).getByText('No planned time in this period')).toBeInTheDocument();
    expect(within(focusScore).queryByText(/vs last week/)).not.toBeInTheDocument();
  });

  it('shows mixed energy ratings and the season empty state without an active season', async () => {
    const storage = new MemoryStorageAdapter();
    seedCompletedOnboarding(storage, 'fresh');
    const store = createLocalStore(storage);
    const now = new Date();
    const todayKey = toDateKey(now);
    await store.blocks.save(
      blockSchema.parse({
        id: newBlockId(),
        title: 'Energizing block',
        notes: '',
        type: 'task',
        ...localBlockTimes(todayKey, 9, 10),
        goalId: null,
        taskId: null,
        isCompleted: true,
        isAllDay: false,
        ritual: null,
        recurrence: null,
        energyRating: 'energizing',
      }),
    );
    await store.blocks.save(
      blockSchema.parse({
        id: newBlockId(),
        title: 'Draining block',
        notes: '',
        type: 'task',
        ...localBlockTimes(todayKey, 10, 11),
        goalId: null,
        taskId: null,
        isCompleted: true,
        isAllDay: false,
        ritual: null,
        recurrence: null,
        energyRating: 'draining',
      }),
    );

    renderStats({ storage });
    const region = await screen.findByRole('region', { name: 'Stats' });
    await within(region).findByRole('region', { name: 'Energy' });
    const energy = within(region).getByRole('region', { name: 'Energy' });
    expect(within(energy).getByText('50%')).toBeInTheDocument();
    expect(within(energy).getByText('energizing · 1 of 2 rated')).toBeInTheDocument();
    expect(within(energy).getByText('1 energizing')).toBeInTheDocument();
    expect(within(energy).getByText('1 draining')).toBeInTheDocument();

    const periodGroup = within(region).getByRole('group', { name: 'Stats period' });
    fireEvent.click(within(periodGroup).getByRole('button', { name: 'Season' }));
    await waitFor(() => expect(screen.getByTestId('stats-range').textContent).toBe('No active season'));
    expect(within(region).getByRole('heading', { name: 'No stats for this period yet' })).toBeInTheDocument();
    expect(within(region).queryByRole('region', { name: 'Energy' })).not.toBeInTheDocument();
  });

  it('aggregates long season charts into weekly buckets', async () => {
    renderStats();
    const region = await screen.findByRole('region', { name: 'Stats' });
    await within(region).findByRole('region', { name: 'Coach read' });
    fireEvent.click(within(within(region).getByRole('group', { name: 'Stats period' })).getByRole('button', { name: 'Season' }));
    await waitFor(() => expect(screen.getByTestId('stats-range').textContent).toMatch(/^Winter 2026 · /));

    const focusScore = within(region).getByRole('region', { name: 'Focus score' });
    expect(within(focusScore).getByText('Weekly focus score')).toBeInTheDocument();
    expect(within(focusScore).getByRole('group', { name: 'Weekly focus score' }).querySelectorAll('[role="img"]')).toHaveLength(13);

    const focusByDay = within(region).getByRole('region', { name: 'Focus by day' });
    expect(within(focusByDay).getByText(/weekly totals/)).toBeInTheDocument();
    expect(within(focusByDay).getByRole('group', { name: 'Weekly focused minutes' }).querySelectorAll('[role="img"]')).toHaveLength(13);
  });

  it('updates the stats when a block is completed from the calendar', async () => {
    renderStats({ path: '/' });
    await screen.findByRole('region', { name: 'Calendar' });
    const before = expectedStats('today');
    expect(before.focusScore).toBe(0);

    fireEvent.click(await screen.findByRole('button', { name: 'Complete Backtest PMT strategy v2' }));
    await waitFor(() => expect(screen.getByTestId('focus-score-card').textContent).toContain('60%'));

    fireEvent.click(within(screen.getByRole('navigation', { name: 'Main' })).getByRole('button', { name: 'Stats' }));
    const region = await screen.findByRole('region', { name: 'Stats' });
    await within(region).findByRole('region', { name: 'Coach read' });
    fireEvent.click(within(within(region).getByRole('group', { name: 'Stats period' })).getByRole('button', { name: 'Today' }));
    await waitFor(() => expect(screen.getByTestId('stats-range').textContent).toMatch(/^Today · /));

    const focusScore = within(region).getByRole('region', { name: 'Focus score' });
    expect(within(focusScore).getByText('60%')).toBeInTheDocument();
    expect(within(focusScore).getByText('1h 30m of 2h 30m planned minutes done')).toBeInTheDocument();

    const whereTimeWent = within(region).getByRole('region', { name: 'Where time went' });
    expect(within(whereTimeWent).getByText('Fully backtest 5 PMT strategies')).toBeInTheDocument();
    expect(within(whereTimeWent).getByText('1h 30m · 100%')).toBeInTheDocument();

    const tasks = within(region).getByRole('region', { name: 'Tasks' });
    expect(within(tasks).getByText('1')).toBeInTheDocument();
  });
});
