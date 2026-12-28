import { createMemoryHistory } from '@tanstack/react-router';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MemoryStorageAdapter,
  startOfWeek,
  toDateKey,
  type Block,
  type FocusSession,
  type FocusSettings,
  type MusicSettings,
  type ReminderSettings,
  type Task,
} from '@superfocus/core';
import { App } from './App';
import type { DesktopBridge } from './lib/windows';
import { createAppRouter } from './router';
import { useUiStore } from './state/uiStore';
import { seedCompletedOnboarding } from './test/helpers';

function renderApp(options: { storage?: MemoryStorageAdapter; path?: string; bridge?: DesktopBridge } = {}) {
  const storage = options.storage ?? new MemoryStorageAdapter();
  seedCompletedOnboarding(storage);
  const router = createAppRouter({ history: createMemoryHistory({ initialEntries: [options.path ?? '/'] }) });
  render(<App router={router} storage={storage} environment={{ platform: 'darwin', bridge: options.bridge }} />);
  return { storage, router };
}

async function list<T>(storage: MemoryStorageAdapter, collection: 'tasks' | 'blocks' | 'focusSessions' | 'journalEntries'): Promise<T[]> {
  return (await storage.list(collection)) as unknown as T[];
}

async function openBlockDetail(title: string) {
  const buttons = await screen.findAllByRole('button', { name: new RegExp(`^${title},`) });
  fireEvent.click(buttons[0] as HTMLElement);
  return await screen.findByRole('region', { name: 'Block detail' });
}

async function startFocusOnBlock(title: string) {
  const detail = await openBlockDetail(title);
  fireEvent.click(within(detail).getByRole('button', { name: 'Start focus' }));
  return await screen.findByRole('region', { name: 'Focus timer' });
}

beforeEach(() => {
  useUiStore.setState({
    theme: 'light',
    view: 'day',
    currentDate: startOfWeek(toDateKey(new Date())),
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
    coachHandoff: null,
  });
  document.documentElement.classList.remove('dark');
  document.documentElement.removeAttribute('data-theme');
});

describe('Focus timer', () => {
  it('starts focus from a block, shows the bar and session card, pauses, resumes and finishes', async () => {
    renderApp();
    await screen.findByRole('region', { name: 'Calendar' });

    const bar = await startFocusOnBlock('Backtest PMT strategy v2');
    expect(within(bar).getByText('Backtest PMT strategy v2')).toBeInTheDocument();
    expect(within(bar).getByLabelText('Focus clock')).toBeInTheDocument();
    expect(screen.getByTestId('focus-session-card')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Focus in progress' })).toBeDisabled();

    fireEvent.click(within(bar).getByRole('button', { name: 'Pause focus' }));
    await waitFor(() => expect(within(bar).getByRole('button', { name: 'Resume' })).toBeInTheDocument());
    expect(within(bar).getByText('Paused')).toBeInTheDocument();

    fireEvent.click(within(bar).getByRole('button', { name: 'Resume' }));
    await waitFor(() => expect(within(bar).getByRole('button', { name: 'Pause focus' })).toBeInTheDocument());

    fireEvent.click(within(bar).getByRole('button', { name: 'Finish focus' }));
    const dialog = await screen.findByRole('dialog', { name: 'Focus session complete' });
    expect(within(dialog).getByText('Focus session complete')).toBeInTheDocument();
    expect(within(dialog).getByText('Focus quality')).toBeInTheDocument();
    expect(within(dialog).getByText('Tough one. The distractions won today')).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Focus session complete' })).not.toBeInTheDocument());
    expect(screen.queryByRole('region', { name: 'Focus timer' })).not.toBeInTheDocument();
  });

  it('records task completion, reflection and assessment from the summary', async () => {
    const { storage } = renderApp();
    await screen.findByRole('region', { name: 'Calendar' });
    const bar = await startFocusOnBlock('Backtest PMT strategy v2');
    fireEvent.click(within(bar).getByRole('button', { name: 'Finish focus' }));
    const dialog = await screen.findByRole('dialog', { name: 'Focus session complete' });

    fireEvent.click(within(dialog).getByRole('button', { name: 'Yes' }));
    await waitFor(async () => {
      const tasks = await list<Task>(storage, 'tasks');
      expect(tasks.find((task) => task.title === 'Backtest PMT strategy v2')?.completedAt).not.toBeNull();
    });

    fireEvent.click(within(dialog).getByRole('button', { name: 'Energizing' }));
    fireEvent.change(within(dialog).getByLabelText('Reflection'), { target: { value: 'Great flow' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Submit' }));
    expect(within(dialog).getByText('Reflection saved.')).toBeInTheDocument();
    await waitFor(async () => {
      const sessions = await list<FocusSession>(storage, 'focusSessions');
      const ended = sessions.find((session) => session.status === 'ended' && session.reflection === 'Great flow');
      expect(ended?.energyRating).toBe('energizing');
    });

    fireEvent.click(within(dialog).getByRole('button', { name: 'Well assessed' }));
    expect(within(dialog).getByText('Thanks for the feedback.')).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Poorly assessed' }));
    const feedback = within(dialog).getByLabelText('What did we get wrong?');
    fireEvent.change(feedback, { target: { value: 'I was reading the whole time' } });
    const submitButtons = within(dialog).getAllByRole('button', { name: 'Submit' });
    fireEvent.click(submitButtons[submitButtons.length - 1] as HTMLElement);
    expect(within(dialog).getByText("Thanks, we'll use this to assess your next session better.")).toBeInTheDocument();
    await waitFor(async () => {
      const sessions = await list<FocusSession>(storage, 'focusSessions');
      const ended = sessions.find((session) => session.status === 'ended' && session.reflection === 'Great flow');
      expect(ended?.assessment).toEqual({ rating: 'down', feedback: 'I was reading the whole time' });
    });
  });

  it('starts the next block from the summary', async () => {
    renderApp();
    await screen.findByRole('region', { name: 'Calendar' });
    const bar = await startFocusOnBlock('Backtest PMT strategy v2');
    fireEvent.click(within(bar).getByRole('button', { name: 'Finish focus' }));
    const dialog = await screen.findByRole('dialog', { name: 'Focus session complete' });
    const nextButtons = within(dialog).getAllByRole('button', { name: /lunch/ });
    fireEvent.click(nextButtons[0] as HTMLElement);
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Focus session complete' })).not.toBeInTheDocument(),
    );
    const nextBar = await screen.findByRole('region', { name: 'Focus timer' });
    expect(within(nextBar).getByText('lunch')).toBeInTheDocument();
  });

  it('starts focus from a task in the task detail panel', async () => {
    renderApp({ path: '/tasks' });
    const buttons = await screen.findAllByRole('button', { name: 'Backtest PMT strategy v2' });
    fireEvent.click(buttons[0] as HTMLElement);
    const detail = await screen.findByRole('complementary', { name: 'Task detail' });
    fireEvent.click(within(detail).getByRole('button', { name: 'Start focus on Backtest PMT strategy v2' }));
    const bar = await screen.findByRole('region', { name: 'Focus timer' });
    expect(within(bar).getByText('Backtest PMT strategy v2')).toBeInTheDocument();
  });

  it('starts focus from a Stack row', async () => {
    renderApp({ path: '/tasks' });
    const stack = await screen.findByRole('region', { name: 'Stack' });
    const startButtons = await within(stack).findAllByRole('button', { name: /^Start focus on / });
    expect(startButtons.length).toBeGreaterThan(0);
    fireEvent.click(startButtons[0] as HTMLElement);
    const bar = await screen.findByRole('region', { name: 'Focus timer' });
    expect(bar).toBeInTheDocument();
  });
});

describe('Focus page', () => {
  it('shows stats, history and settings controls and persists changes', async () => {
    const { storage } = renderApp({ path: '/focus' });
    await screen.findByRole('heading', { name: 'Focus' });
    expect(screen.getByRole('region', { name: 'Focus history' })).toBeInTheDocument();
    expect(screen.getByLabelText('Last 7 days')).toBeInTheDocument();

    const pomodoro = screen.getByTestId('pomodoro-controls');
    fireEvent.click(within(pomodoro).getByRole('button', { name: '50 / 10' }));
    await waitFor(async () => {
      const settings = (await storage.get('focusSettings', 'focus')) as FocusSettings | null;
      expect(settings?.pomodoro).toEqual({ enabled: true, workMinutes: 50, breakMinutes: 10 });
    });

    const music = screen.getByTestId('music-controls');
    fireEvent.click(within(music).getByRole('button', { name: /Lo-fi beats/ }));
    await waitFor(async () => {
      const settings = (await storage.get('musicSettings', 'music')) as MusicSettings | null;
      expect(settings).toMatchObject({ station: 'lofi', track: 'dusty', playing: true, volume: 30 });
    });
    await waitFor(() => expect(music).toHaveAttribute('data-station', 'lofi'));
    expect(music).toHaveAttribute('data-playing', 'true');

    fireEvent.click(within(music).getByRole('button', { name: 'Mute music' }));
    await waitFor(async () => {
      const settings = (await storage.get('musicSettings', 'music')) as MusicSettings | null;
      expect(settings?.playing).toBe(false);
    });

    fireEvent.change(within(music).getByLabelText('Track'), { target: { value: 'jazzhop' } });
    await waitFor(async () => {
      const settings = (await storage.get('musicSettings', 'music')) as MusicSettings | null;
      expect(settings?.track).toBe('jazzhop');
    });

    fireEvent.change(within(music).getByLabelText('Music volume'), { target: { value: '65' } });
    await waitFor(async () => {
      const settings = (await storage.get('musicSettings', 'music')) as MusicSettings | null;
      expect(settings?.volume).toBe(65);
    });

    fireEvent.change(within(music).getByLabelText('Chime style'), { target: { value: 'bowl' } });
    await waitFor(async () => {
      const settings = (await storage.get('focusSettings', 'focus')) as FocusSettings | null;
      expect(settings?.chimeStyle).toBe('bowl');
    });

    fireEvent.click(within(music).getByRole('button', { name: 'Turn off' }));
    await waitFor(async () => {
      const settings = (await storage.get('musicSettings', 'music')) as MusicSettings | null;
      expect(settings?.station).toBeNull();
    });

    const settingsSection = screen.getByRole('region', { name: 'Focus settings' });
    fireEvent.click(within(settingsSection).getByRole('switch', { name: 'Update block times after focus' }));
    await waitFor(async () => {
      const settings = (await storage.get('focusSettings', 'focus')) as FocusSettings | null;
      expect(settings?.updateBlockTimes).toBe(false);
    });
    fireEvent.click(within(settingsSection).getByRole('switch', { name: 'Block reminders' }));
    await waitFor(async () => {
      const settings = (await storage.get('reminderSettings', 'reminders')) as ReminderSettings | null;
      expect(settings?.enabled).toBe(false);
    });
    fireEvent.change(within(settingsSection).getByLabelText('Reminder lead time'), { target: { value: '300' } });
    await waitFor(async () => {
      const settings = (await storage.get('reminderSettings', 'reminders')) as ReminderSettings | null;
      expect(settings?.leadSeconds).toBe(300);
    });
  });

  it('starts focus from the focus page and shows the active session', async () => {
    renderApp({ path: '/focus' });
    await screen.findByRole('heading', { name: 'Focus' });
    const startButtons = await screen.findAllByRole('button', { name: /^Start focus on / });
    fireEvent.click(startButtons[0] as HTMLElement);
    expect(await screen.findByTestId('focus-session-card')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Focus timer' })).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Finish focus' }).length).toBeGreaterThan(0);
  });

  it('shows finished sessions in the history list', async () => {
    renderApp({ path: '/focus' });
    await screen.findByRole('heading', { name: 'Focus' });
    const startButtons = await screen.findAllByRole('button', { name: 'Start focus on Backtest PMT strategy v2' });
    fireEvent.click(startButtons[startButtons.length - 1] as HTMLElement);
    const bar = await screen.findByRole('region', { name: 'Focus timer' });
    fireEvent.click(within(bar).getByRole('button', { name: 'Finish focus' }));
    const dialog = await screen.findByRole('dialog', { name: 'Focus session complete' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    const history = screen.getByRole('region', { name: 'Focus history' });
    await waitFor(() => expect(within(history).getAllByText('Backtest PMT strategy v2').length).toBeGreaterThan(0));
    expect(within(history).getByText(/sessions? ·/)).toBeInTheDocument();
  });
});

describe('Spotlight integration in the app shell', () => {
  it('opens the spotlight with Cmd+Shift+A and adds a task', async () => {
    const { storage } = renderApp();
    await screen.findByRole('region', { name: 'Calendar' });
    fireEvent.keyDown(window, { key: 'a', metaKey: true, shiftKey: true });
    const spotlight = await screen.findByTestId('spotlight-window');
    const input = within(spotlight).getByLabelText('Quick schedule');
    fireEvent.change(input, { target: { value: 'Deep work tomorrow at 2pm for 90m' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(screen.queryByTestId('spotlight-window')).not.toBeInTheDocument());
    await waitFor(async () => {
      const tasks = await list<Task>(storage, 'tasks');
      expect(tasks.some((task) => task.title === 'Deep work')).toBe(true);
    });
    fireEvent.click(
      within(screen.getByRole('navigation', { name: 'Main' })).getByRole('button', { name: 'Focus' }),
    );
    const openTasks = await screen.findByRole('list', { name: 'Open tasks' });
    expect(within(openTasks).getByText('Deep work')).toBeInTheDocument();
  });

  it('hands a coach prompt off to the coach page', async () => {
    renderApp();
    await screen.findByRole('region', { name: 'Calendar' });
    fireEvent.keyDown(window, { key: 'c', metaKey: true, shiftKey: true });
    const spotlight = await screen.findByTestId('spotlight-window');
    fireEvent.click(within(spotlight).getByRole('tab', { name: 'Coach' }));
    fireEvent.change(within(spotlight).getByLabelText('Ask Coach'), {
      target: { value: 'How should I plan tomorrow?' },
    });
    fireEvent.click(within(spotlight).getByRole('button', { name: 'Ask Coach' }));
    const handoff = await screen.findByRole('region', { name: 'Coach handoff' });
    expect(within(handoff).getByText('How should I plan tomorrow?')).toBeInTheDocument();
    fireEvent.click(within(handoff).getByRole('button', { name: 'Dismiss coach handoff' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Coach handoff' })).not.toBeInTheDocument());
  });

  it('navigates and selects blocks from desktop bridge navigation payloads', async () => {
    let navigateCallback: ((payload: { route: string; handoff?: { prompt: string } | null; type?: string }) => void) | undefined;
    const bridge: DesktopBridge = {
      platform: 'darwin',
      openWindow: async () => undefined,
      onNavigate: (callback) => {
        navigateCallback = callback;
        return () => undefined;
      },
      takePendingNavigation: async () => null,
    };
    const { storage } = renderApp({ bridge });
    await screen.findByRole('region', { name: 'Calendar' });
    const blocks = await list<Block>(storage, 'blocks');
    const block = blocks.find((item) => item.title === 'Backtest PMT strategy v2') as Block;

    navigateCallback?.({ route: `/?sync=${encodeURIComponent(block.id)}`, type: 'block_reminder' });
    const detail = await screen.findByRole('region', { name: 'Block detail' });
    expect(within(detail).getByLabelText('Block title')).toHaveValue('Backtest PMT strategy v2');

    navigateCallback?.({ route: '/focus' });
    expect(await screen.findByRole('heading', { name: 'Focus' })).toBeInTheDocument();
  });

  it('signals renderer readiness before taking pending navigation', async () => {
    const rendererReady = vi.fn(async () => undefined);
    const takePendingNavigation = vi.fn(async () => ({ route: '/focus' }));
    const bridge: DesktopBridge = {
      platform: 'darwin',
      openWindow: async () => undefined,
      rendererReady,
      takePendingNavigation,
    };
    renderApp({ bridge });
    expect(await screen.findByRole('heading', { name: 'Focus' })).toBeInTheDocument();
    expect(rendererReady).toHaveBeenCalled();
    expect(takePendingNavigation).toHaveBeenCalled();
    expect(rendererReady.mock.invocationCallOrder[0]).toBeLessThan(
      takePendingNavigation.mock.invocationCallOrder[0] ?? Number.MAX_SAFE_INTEGER,
    );
  });
});
