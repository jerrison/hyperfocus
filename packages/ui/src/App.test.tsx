import { createMemoryHistory } from '@tanstack/react-router';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  MemoryStorageAdapter,
  addDays,
  computeFocusScore,
  createLocalStore,
  createSampleData,
  seedSampleData,
  startOfWeek,
  toDateKey,
  type Task,
} from '@superfocus/core';
import { App } from './App';
import { createAppRouter } from './router';
import { seedCompletedOnboarding } from './test/helpers';
import { useUiStore } from './state/uiStore';

function renderApp(options: { storage?: MemoryStorageAdapter; path?: string } = {}) {
  const storage = options.storage ?? new MemoryStorageAdapter();
  seedCompletedOnboarding(storage);
  const router = createAppRouter({ history: createMemoryHistory({ initialEntries: [options.path ?? '/'] }) });
  render(<App router={router} storage={storage} environment={{ platform: 'darwin' }} />);
  return { router, storage };
}

const todayKey = () => toDateKey(new Date());

function sampleFocusScore(dateKey: string) {
  const data = createSampleData(todayKey(), new Date());
  return computeFocusScore({ dateKey, blocks: data.blocks, tasks: data.tasks });
}

const initialFocusScore = () => sampleFocusScore(todayKey());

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

describe('App shell', () => {
  it('renders the calendar, navigation rail, and focus score card', async () => {
    renderApp();
    expect(await screen.findByRole('region', { name: 'Calendar' })).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Main' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Day' })).toHaveAttribute('aria-pressed', 'true');

    const card = await screen.findByTestId('focus-score-card');
    const score = initialFocusScore();
    expect(within(card).getByText(`${score.score}%`)).toBeInTheDocument();
    expect(within(card).getByText(`${score.detail.completedBlocks} tasks completed`)).toBeInTheDocument();
    expect(within(card).getByText(`${score.detail.totalBlocks - score.detail.completedBlocks} remaining`)).toBeInTheDocument();

    expect(screen.getByRole('button', { name: "Get parents' OK for a limited PMT trial" })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Fully backtest 5 PMT strategies' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Inbox' })).toBeInTheDocument();
  });

  it('switches between Day, Week, and Month views', async () => {
    renderApp();
    await screen.findByRole('region', { name: 'Calendar' });

    fireEvent.click(screen.getByRole('button', { name: 'Week' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Week' })).toHaveAttribute('aria-pressed', 'true'));
    expect(screen.queryByTestId('focus-score-card')).not.toBeInTheDocument();
    expect(screen.getByText('Mon')).toBeInTheDocument();
    expect(screen.getByText('Sun')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Month' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Month' })).toHaveAttribute('aria-pressed', 'true'));
    expect(screen.getByRole('button', { name: new RegExp(`^${todayKey()},`) })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Day' }));
    expect(await screen.findByTestId('focus-score-card')).toBeInTheDocument();
  });

  it('navigates days and returns to today', async () => {
    renderApp();
    await screen.findByRole('region', { name: 'Calendar' });
    const heading = screen.getByRole('heading', { level: 2 });
    const initial = heading.textContent;

    fireEvent.click(screen.getByRole('button', { name: 'Next day' }));
    await waitFor(() => expect(screen.getByRole('heading', { level: 2 }).textContent).not.toBe(initial));

    fireEvent.click(screen.getByRole('button', { name: 'Today' }));
    await waitFor(() => expect(screen.getByRole('heading', { level: 2 }).textContent).toBe(initial));
  });

  it('creates a block by double-clicking the day column and completes it', async () => {
    renderApp();
    await screen.findByRole('region', { name: 'Calendar' });

    const column = document.querySelector(`[data-date="${todayKey()}"]`);
    expect(column).not.toBeNull();
    fireEvent.doubleClick(column as Element, { clientY: 9 * 72 });

    const detail = await screen.findByRole('region', { name: 'Block detail' });
    const titleInput = within(detail).getByLabelText('Block title');
    expect(titleInput).toHaveValue('New block');

    fireEvent.change(titleInput, { target: { value: 'Write spec' } });
    fireEvent.blur(titleInput);
    await waitFor(() => expect(screen.getByText('Write spec')).toBeInTheDocument());

    fireEvent.click(within(detail).getByRole('switch', { name: 'Completed' }));

    const initial = initialFocusScore();
    const expectedScore = `${Math.round(
      ((initial.detail.completedMinutes + 60) / (initial.detail.totalMinutes + 60)) * 100,
    )}%`;
    const expectedCompleted = initial.detail.completedBlocks + 1;
    const expectedRemaining = initial.detail.totalBlocks + 1 - expectedCompleted;
    const card = screen.getByTestId('focus-score-card');
    await waitFor(() => expect(within(card).getByText(expectedScore)).toBeInTheDocument());
    expect(within(card).getByText(`${expectedCompleted} tasks completed`)).toBeInTheDocument();
    expect(within(card).getByText(`${expectedRemaining} remaining`)).toBeInTheDocument();
  });

  it('adds a new season goal from the navigation rail', async () => {
    renderApp();
    await screen.findByRole('region', { name: 'Calendar' });

    fireEvent.click(screen.getByRole('button', { name: 'New goal' }));
    const input = screen.getByRole('textbox', { name: 'New goal' });
    fireEvent.change(input, { target: { value: 'Ship the clone' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(await screen.findByRole('button', { name: 'Ship the clone' })).toBeInTheDocument();
  });

  it('filters the calendar by goal and clears the filter', async () => {
    renderApp();
    await screen.findByRole('region', { name: 'Calendar' });

    fireEvent.click(await screen.findByRole('button', { name: "Get parents' OK for a limited PMT trial" }));
    expect(await screen.findByRole('button', { name: 'Clear filter' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: "Get parents' OK for a limited PMT trial" })).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(screen.getByRole('button', { name: 'Clear filter' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Clear filter' })).not.toBeInTheDocument());
  });

  it('toggles the dark theme from the user menu', async () => {
    renderApp();
    await screen.findByRole('region', { name: 'Calendar' });

    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Switch to dark theme' }));

    await waitFor(() => expect(document.documentElement).toHaveClass('dark'));
    expect(document.documentElement).toHaveAttribute('data-theme', 'dark');
  });

  it('navigates to placeholder surfaces from the rail', async () => {
    renderApp();
    await screen.findByRole('region', { name: 'Calendar' });

    fireEvent.click(screen.getByRole('button', { name: 'Tasks' }));
    expect(await screen.findByRole('heading', { name: 'Tasks' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tasks' })).toHaveAttribute('aria-current', 'page');
  });

  it('completes a scheduled task block together with its task', async () => {
    const storage = new MemoryStorageAdapter();
    renderApp({ storage });
    await screen.findByRole('region', { name: 'Calendar' });

    const now = new Date();
    const mondayDate = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12);
    mondayDate.setDate(mondayDate.getDate() - ((mondayDate.getDay() + 6) % 7));
    const mondayKey = toDateKey(mondayDate);
    act(() => useUiStore.setState({ currentDate: mondayKey }));

    const card = await screen.findByTestId('focus-score-card');
    const initial = sampleFocusScore(mondayKey);
    expect(within(card).getByText(`${initial.score}%`)).toBeInTheDocument();

    fireEvent.click(await screen.findByRole('button', { name: 'Complete Backtest PMT strategy v2' }));
    const completedMinutes = initial.detail.completedMinutes + 90;
    const totalMinutes = initial.detail.totalMinutes;
    const completedBlocks = initial.detail.completedBlocks + 1;
    const totalBlocks = initial.detail.totalBlocks;
    const fraction = completedMinutes / totalMinutes;
    await waitFor(() => expect(within(card).getByText(`${Math.round(fraction * 100)}%`)).toBeInTheDocument());
    if (fraction >= 1) {
      expect(within(card).getByText('Day complete')).toBeInTheDocument();
    } else {
      expect(within(card).getByText(`${completedBlocks} tasks completed`)).toBeInTheDocument();
      expect(within(card).getByText(`${totalBlocks - completedBlocks} remaining`)).toBeInTheDocument();
    }

    await waitFor(async () => {
      const tasks = await storage.list('tasks');
      const task = tasks.find((item) => (item as { title: string }).title === 'Backtest PMT strategy v2') as
        | { completedAt: string | null }
        | undefined;
      expect(task?.completedAt).not.toBeNull();
    });
    const blocks = await storage.list('blocks');
    const block = blocks.find((item) => (item as { title: string }).title === 'Backtest PMT strategy v2') as
      | { isCompleted: boolean }
      | undefined;
    expect(block?.isCompleted).toBe(true);
  });

  it('shows open milestones in the all-day row and completes them', async () => {
    const storage = new MemoryStorageAdapter();
    renderApp({ storage });
    await screen.findByRole('region', { name: 'Calendar' });
    const fridayKey = addDays(startOfWeek(todayKey()), 4);
    act(() => useUiStore.setState({ currentDate: fridayKey }));

    const row = await screen.findByTestId('all-day-row');
    const milestoneButton = await within(row).findByRole('button', { name: /PMT trial approved/ });
    expect(within(row).getByRole('button', { name: /Submit PMT trial paperwork/ })).toBeInTheDocument();
    fireEvent.click(milestoneButton);

    await waitFor(() =>
      expect(within(row).queryByRole('button', { name: /PMT trial approved/ })).not.toBeInTheDocument(),
    );
    await waitFor(async () => {
      const milestones = (await storage.list('milestones')) as unknown as { title: string; completedAt: string | null }[];
      expect(milestones.find((milestone) => milestone.title === 'PMT trial approved')?.completedAt).not.toBeNull();
    });
  });

  it('hides archived goals’ milestones and blocks from the calendar', async () => {
    renderApp();
    await screen.findByRole('region', { name: 'Calendar' });
    const thursdayKey = addDays(startOfWeek(todayKey()), 3);
    act(() => useUiStore.setState({ currentDate: thursdayKey }));
    const row = await screen.findByTestId('all-day-row');
    expect(await within(row).findByRole('button', { name: /Backtest report v1/ })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Tasks' }));
    await screen.findByRole('region', { name: 'Tasks' });
    fireEvent.click(screen.getByRole('button', { name: 'Goal actions: Fully backtest 5 PMT strategies' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Archive goal' }));
    await waitFor(() => {
      expect(screen.queryByRole('group', { name: 'Fully backtest 5 PMT strategies' })).not.toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Day' }));
    await screen.findByRole('region', { name: 'Calendar' });
    await waitFor(() => {
      const rowAfter = screen.queryByTestId('all-day-row');
      expect(rowAfter ? within(rowAfter).queryByRole('button', { name: /Backtest report v1/ }) : null).toBeNull();
    });

    act(() => useUiStore.setState({ currentDate: startOfWeek(todayKey()) }));
    await waitFor(() => {
      const blocks = Array.from(document.querySelectorAll('[data-block-id]'));
      expect(blocks.some((block) => block.textContent?.includes('Backtest PMT strategy v2'))).toBe(false);
    });
  });

  it('does not complete a recurring non-habit task from the calendar', async () => {
    const storage = new MemoryStorageAdapter();
    const store = createLocalStore(storage);
    await seedSampleData(store, todayKey());
    const tasks = (await storage.list('tasks')) as unknown as Task[];
    const paperwork = tasks.find((task) => task.title === 'Submit PMT trial paperwork') as Task;
    await store.tasks.save({ ...paperwork, recurrence: 'FREQ=DAILY' });
    const backtest = tasks.find((task) => task.title === 'Backtest PMT strategy v2') as Task;
    await store.tasks.save({ ...backtest, recurrence: 'FREQ=DAILY' });

    renderApp({ storage });
    await screen.findByRole('region', { name: 'Calendar' });
    act(() => useUiStore.setState({ currentDate: addDays(startOfWeek(todayKey()), 4) }));
    const row = await screen.findByTestId('all-day-row');
    fireEvent.click(await within(row).findByRole('button', { name: /Submit PMT trial paperwork/ }));
    await waitFor(async () => {
      const saved = ((await storage.list('tasks')) as unknown as Task[]).find(
        (task) => task.title === 'Submit PMT trial paperwork',
      );
      expect(saved?.completedAt).toBeNull();
    });

    act(() => useUiStore.setState({ currentDate: startOfWeek(todayKey()) }));
    fireEvent.click(await screen.findByRole('button', { name: 'Complete Backtest PMT strategy v2' }));
    await waitFor(async () => {
      const saved = ((await storage.list('tasks')) as unknown as Task[]).find(
        (task) => task.title === 'Backtest PMT strategy v2',
      );
      expect(saved?.completedAt).toBeNull();
      const blocks = (await storage.list('blocks')) as unknown as { title: string; isCompleted: boolean }[];
      expect(blocks.find((block) => block.title === 'Backtest PMT strategy v2')?.isCompleted).toBe(true);
    });
  });

  it('completes a habit from the calendar deadline chip in one click after yesterday’s completion', async () => {
    const storage = new MemoryStorageAdapter();
    const store = createLocalStore(storage);
    await seedSampleData(store, todayKey());
    const run = ((await storage.list('tasks')) as unknown as Task[]).find((task) => task.title === 'Morning run') as Task;
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    await store.tasks.save({ ...run, deadline: todayKey(), completedAt: yesterday.toISOString() });

    renderApp({ storage });
    await screen.findByRole('region', { name: 'Calendar' });
    const row = await screen.findByTestId('all-day-row');
    fireEvent.click(await within(row).findByRole('button', { name: /Morning run/ }));
    await waitFor(async () => {
      const saved = ((await storage.list('tasks')) as unknown as Task[]).find((task) => task.title === 'Morning run');
      expect(saved?.completedAt).not.toBeNull();
      expect(toDateKey(new Date(saved?.completedAt ?? ''))).toBe(todayKey());
    });
  });

  it('completes a habit from the calendar Stack chip in one click after yesterday’s completion', async () => {
    const storage = new MemoryStorageAdapter();
    const store = createLocalStore(storage);
    await seedSampleData(store, todayKey());
    const run = ((await storage.list('tasks')) as unknown as Task[]).find((task) => task.title === 'Morning run') as Task;
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    await store.tasks.save({ ...run, plannedFor: todayKey(), completedAt: yesterday.toISOString() });

    renderApp({ storage });
    await screen.findByRole('region', { name: 'Calendar' });
    expect(screen.queryByRole('button', { name: 'Reopen Morning run' })).not.toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Complete Morning run' }));
    await waitFor(async () => {
      const saved = ((await storage.list('tasks')) as unknown as Task[]).find((task) => task.title === 'Morning run');
      expect(saved?.completedAt).not.toBeNull();
      expect(toDateKey(new Date(saved?.completedAt ?? ''))).toBe(todayKey());
    });
  });

  it('hides a habit completed today from another day’s calendar chips', async () => {
    const storage = new MemoryStorageAdapter();
    const store = createLocalStore(storage);
    await seedSampleData(store, todayKey());
    const run = ((await storage.list('tasks')) as unknown as Task[]).find((task) => task.title === 'Morning run') as Task;
    const monday = startOfWeek(todayKey());
    const otherDay = monday === todayKey() ? addDays(monday, 1) : monday;
    await store.tasks.save({
      ...run,
      plannedFor: otherDay,
      deadline: otherDay,
      completedAt: new Date().toISOString(),
    });

    renderApp({ storage });
    await screen.findByRole('region', { name: 'Calendar' });
    act(() => useUiStore.setState({ view: 'week', currentDate: todayKey() }));
    const row = await screen.findByTestId('all-day-row');
    await waitFor(() => {
      expect(within(row).queryByRole('button', { name: /Morning run/ })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Complete Morning run' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Reopen Morning run' })).not.toBeInTheDocument();
    });
  });

  it('opens the coaching kickoff from the top bar', async () => {
    renderApp();
    await screen.findByRole('region', { name: 'Calendar' });
    fireEvent.click(screen.getByRole('button', { name: 'Kick off your Season' }));
    const dialog = await screen.findByRole('dialog', { name: 'Season kickoff' });
    expect(within(dialog).getByText(/let's kick off your coaching/i)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Start kickoff' })).toBeInTheDocument();
  });

  it('persists created blocks to the storage adapter', async () => {
    const storage = new MemoryStorageAdapter();
    renderApp({ storage });
    await screen.findByRole('region', { name: 'Calendar' });

    const column = document.querySelector(`[data-date="${todayKey()}"]`);
    fireEvent.doubleClick(column as Element, { clientY: 10 * 72 });

    await waitFor(async () => {
      const blocks = await storage.list('blocks');
      expect(blocks.some((block) => (block as { title: string }).title === 'New block')).toBe(true);
    });
  });
});
