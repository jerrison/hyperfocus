import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MemoryStorageAdapter,
  addDays,
  buildDesktopSnapshot,
  createLocalStore,
  executeFocusCommand,
  seedSampleData,
  startFocusInStore,
  toDateKey,
  type Block,
  type DesktopSnapshot,
  type JournalEntry,
  type LocalStore,
  type MusicSettings,
  type ReminderWindowData,
  type SpotlightOpenedRequest,
  type Task,
} from '@superfocus/core';
import type { DesktopBridge, ReminderCommand } from './lib/windows';
import { MiniWindow } from './components/windows/MiniWindow';
import { ReminderWindow } from './components/windows/ReminderWindow';
import { SpotlightWindow } from './components/windows/SpotlightWindow';
import { useUiStore } from './state/uiStore';

const todayKey = () => toDateKey(new Date());

async function seededStore(): Promise<LocalStore> {
  const store = createLocalStore(new MemoryStorageAdapter());
  await seedSampleData(store, todayKey());
  return store;
}

function createWidgetBridge() {
  let hoverCallback: ((inside: boolean) => void) | undefined;
  let miniCallback: ((mini: boolean) => void) | undefined;
  const widget = {
    move: vi.fn(async () => undefined),
    setWidth: vi.fn(async () => undefined),
    resize: vi.fn(async () => undefined),
    setMinWidth: vi.fn(async () => undefined),
    setMiniMode: vi.fn(async () => undefined),
    setMini: vi.fn(async () => undefined),
    getMini: vi.fn(async () => true),
    hide: vi.fn(async () => undefined),
    show: vi.fn(async () => undefined),
    focus: vi.fn(async () => undefined),
    onHover: vi.fn((callback: (inside: boolean) => void) => {
      hoverCallback = callback;
      return () => undefined;
    }),
    onMiniChanged: vi.fn((callback: (mini: boolean) => void) => {
      miniCallback = callback;
      return () => undefined;
    }),
  };
  return {
    widget,
    hover: (inside: boolean) => hoverCallback?.(inside),
    miniChanged: (mini: boolean) => miniCallback?.(mini),
  };
}

function createStoreBridge(store: LocalStore) {
  const listeners = new Set<(snapshot: DesktopSnapshot) => void>();
  const widgetBridge = createWidgetBridge();
  const build = async (): Promise<DesktopSnapshot> => {
    const [blocks, tasks, subtasks, goals, sessions, music] = await Promise.all([
      store.blocks.list(),
      store.tasks.list(),
      store.subtasks.list(),
      store.goals.list(),
      store.focusSessions.list(),
      store.musicSettings.get('music'),
    ]);
    const open =
      sessions
        .filter((session) => session.status === 'active' || session.status === 'paused')
        .sort((a, b) => b.startedAt.localeCompare(a.startedAt) || a.id.localeCompare(b.id))[0] ?? null;
    const summary =
      sessions
        .filter((session) => session.status === 'ended' && session.summaryDismissedAt === null)
        .sort((a, b) => (b.endedAt ?? '').localeCompare(a.endedAt ?? ''))[0] ?? null;
    return buildDesktopSnapshot({
      session: open,
      summarySession: summary,
      blocks,
      tasks,
      subtasks,
      goals,
      theme: 'light',
      music: {
        isPlaying: music?.playing ?? false,
        station: music?.station ?? null,
        track: music?.track ?? null,
        volume: music?.volume ?? 30,
      },
      nowMs: Date.now(),
      widgetVisible: false,
    });
  };
  const emit = async () => {
    const snapshot = await build();
    for (const listener of listeners) listener(snapshot);
  };
  const bridge: DesktopBridge = {
    platform: 'darwin',
    openWindow: async () => undefined,
    getSnapshot: build,
    onSnapshot: (callback) => {
      listeners.add(callback);
      return () => {
        listeners.delete(callback);
      };
    },
    command: async (command) => {
      await executeFocusCommand(store, command);
      await emit();
    },
    widget: widgetBridge.widget,
  };
  return { bridge, emit, ...widgetBridge };
}

beforeEach(() => {
  useUiStore.setState({ theme: 'light', coachHandoff: null });
  document.documentElement.classList.remove('dark');
});

describe('MiniWindow', () => {
  it('shows the active session, pauses, resumes and finishes into a summary', async () => {
    const store = await seededStore();
    const blocks = await store.blocks.list();
    const block = blocks.find((item) => item.title === 'Backtest PMT strategy v2') as Block;
    await startFocusInStore(store, { blockId: block.id, now: new Date(Date.now() - 60_000) });

    render(<MiniWindow store={store} />);
    const mini = await screen.findByTestId('mini-window');
    expect(await within(mini).findByText('Backtest PMT strategy v2')).toBeInTheDocument();
    expect(within(mini).getByLabelText('Focus clock')).toBeInTheDocument();

    fireEvent.click(within(mini).getByRole('button', { name: 'Pause' }));
    await waitFor(() => expect(within(mini).getByRole('button', { name: 'Resume' })).toBeInTheDocument());
    fireEvent.click(within(mini).getByRole('button', { name: 'Resume' }));
    await waitFor(() => expect(within(mini).getByRole('button', { name: 'Pause' })).toBeInTheDocument());

    fireEvent.click(within(mini).getByRole('button', { name: 'Finish' }));
    expect(await within(mini).findByText('Focus session complete')).toBeInTheDocument();
    fireEvent.click(within(mini).getByRole('button', { name: 'Close' }));
    expect(await within(mini).findByText('Nothing in focus')).toBeInTheDocument();
  });

  it('expands to show subtasks and notes and persists changes', async () => {
    const store = await seededStore();
    const blocks = await store.blocks.list();
    const block = blocks.find((item) => item.title === 'Backtest PMT strategy v2') as Block;
    await startFocusInStore(store, { blockId: block.id, now: new Date() });

    render(<MiniWindow store={store} />);
    const mini = await screen.findByTestId('mini-window');
    await within(mini).findByText('Backtest PMT strategy v2');
    fireEvent.click(within(mini).getByRole('button', { name: 'Expand' }));

    const subtaskToggle = await within(mini).findByRole('checkbox', { name: 'Toggle subtask Collect historical price data' });
    fireEvent.click(subtaskToggle);
    await waitFor(async () => {
      const subtasks = await store.subtasks.list();
      expect(subtasks.find((item) => item.title === 'Collect historical price data')?.completedAt).not.toBeNull();
    });

    const input = within(mini).getByLabelText('Add subtask');
    fireEvent.change(input, { target: { value: 'Write the summary' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(async () => {
      const subtasks = await store.subtasks.list();
      expect(subtasks.some((item) => item.title === 'Write the summary')).toBe(true);
    });

    const notes = within(mini).getByLabelText('Notes');
    fireEvent.change(notes, { target: { value: 'Remember to check the drawdown' } });
    await waitFor(
      async () => {
        const tasks = await store.tasks.list();
        expect(tasks.find((item) => item.title === 'Backtest PMT strategy v2')?.notes).toBe(
          'Remember to check the drawdown',
        );
      },
      { timeout: 2000 },
    );

    fireEvent.click(within(mini).getByRole('button', { name: 'Collapse' }));
    await waitFor(() => expect(within(mini).queryByLabelText('Notes')).not.toBeInTheDocument());
  });

  it('opens the station menu from the music button and selects a station', async () => {
    const store = await seededStore();
    const blocks = await store.blocks.list();
    const block = blocks.find((item) => item.title === 'Backtest PMT strategy v2') as Block;
    await startFocusInStore(store, { blockId: block.id, now: new Date() });

    render(<MiniWindow store={store} />);
    const mini = await screen.findByTestId('mini-window');
    await within(mini).findByText('Backtest PMT strategy v2');
    fireEvent.contextMenu(within(mini).getByRole('button', { name: 'Play music' }));
    const menu = mini.querySelector('[data-station-menu]') as HTMLElement;
    expect(menu).toBeTruthy();
    fireEvent.click(within(menu).getByRole('button', { name: 'Brown noise' }));
    await waitFor(async () => {
      const settings = (await store.musicSettings.get('music')) as MusicSettings | null;
      expect(settings).toMatchObject({ station: 'deep-focus', track: 'brown', playing: true });
    });
    await waitFor(() => expect(within(mini).getByRole('button', { name: 'Mute music' })).toBeInTheDocument());
  });

  it('shows the block-ended prompt and keeps going', async () => {
    const store = await seededStore();
    const blocks = await store.blocks.list();
    const block = blocks.find((item) => item.title === 'Backtest PMT strategy v2') as Block;
    const now = new Date();
    const endedBlock: Block = {
      ...block,
      startTime: new Date(now.getTime() - 120 * 60_000).toISOString(),
      endTime: new Date(now.getTime() - 30 * 60_000).toISOString(),
    };
    await store.blocks.save(endedBlock);
    await startFocusInStore(store, { blockId: block.id, now: new Date(now.getTime() - 45 * 60_000) });

    render(<MiniWindow store={store} />);
    const mini = await screen.findByTestId('mini-window');
    expect(await within(mini).findByText('Block ended')).toBeInTheDocument();
    fireEvent.click(within(mini).getByRole('button', { name: 'Keep going' }));
    await waitFor(() => expect(within(mini).queryByText('Block ended')).not.toBeInTheDocument());
    fireEvent.click(within(mini).getByRole('button', { name: 'Finish' }));
    expect(await within(mini).findByText('Focus session complete')).toBeInTheDocument();
  });

  it('collapses to a bubble in mini mode and expands on hover', async () => {
    const store = await seededStore();
    const blocks = await store.blocks.list();
    const block = blocks.find((item) => item.title === 'Backtest PMT strategy v2') as Block;
    await startFocusInStore(store, { blockId: block.id, now: new Date() });
    const harness = createStoreBridge(store);

    render(<MiniWindow bridge={harness.bridge} />);
    const mini = await screen.findByTestId('mini-window');
    await waitFor(() => expect(mini).toHaveAttribute('data-mini', 'true'));
    expect(within(mini).getByRole('button', { name: 'Expand floating timer' })).toBeInTheDocument();
    await waitFor(() => expect(harness.widget.setMiniMode).toHaveBeenCalledWith(true));

    act(() => harness.hover(true));
    await waitFor(() => expect(mini).toHaveAttribute('data-mini', 'false'));
    expect(await within(mini).findByText('Backtest PMT strategy v2')).toBeInTheDocument();

    act(() => harness.hover(false));
    await waitFor(() => expect(mini).toHaveAttribute('data-mini', 'true'));

    act(() => harness.hover(true));
    await waitFor(() => expect(mini).toHaveAttribute('data-mini', 'false'));
    fireEvent.click(within(mini).getByRole('button', { name: 'Keep expanded' }));
    expect(harness.widget.setMini).toHaveBeenCalledWith(false);
    await waitFor(() => expect(mini).toHaveAttribute('data-mini', 'false'));

    fireEvent.click(within(mini).getByRole('button', { name: 'Minimise to bubble' }));
    expect(harness.widget.setMini).toHaveBeenCalledWith(true);
    await waitFor(() => expect(mini).toHaveAttribute('data-mini', 'true'));
  });
});

describe('ReminderWindow', () => {
  it('renders a block reminder with countdown, CTA and dismiss', () => {
    const onCommand = vi.fn();
    const startMs = Date.now() + 90_000;
    const data: ReminderWindowData = {
      kind: 'block',
      blockId: 'block-1',
      title: 'Backtest PMT strategy v2',
      color: 'teal',
      goalName: null,
      goalIcon: null,
      blockKind: 'task',
      startMs,
      leadSeconds: 120,
      theme: 'light',
      sessionRunning: false,
    };
    render(<ReminderWindow data={data} onCommand={onCommand} />);
    const reminder = screen.getByTestId('reminder-window');
    expect(within(reminder).getByText('Backtest PMT strategy v2')).toBeInTheDocument();
    expect(within(reminder).getByText(/Starts in 1:30/)).toBeInTheDocument();
    expect(reminder).toHaveAttribute('data-phase', 'countdown');

    fireEvent.click(within(reminder).getByRole('button', { name: 'Start focus' }));
    expect(onCommand).toHaveBeenCalledWith({ type: 'start', blockId: 'block-1' });
    fireEvent.click(within(reminder).getByRole('button', { name: 'Dismiss' }));
    expect(onCommand).toHaveBeenCalledWith({ type: 'dismiss', blockId: 'block-1' });
  });

  it('renders a notice with its CTA and dismiss', () => {
    const onCommand = vi.fn();
    const data: ReminderWindowData = {
      kind: 'notice',
      id: 'notice-1',
      type: 'meeting_report',
      title: 'Meeting report ready',
      body: 'Your weekly meeting report is ready to review.',
      ctaLabel: 'View report',
      route: '/focus',
      theme: 'dark',
    };
    render(<ReminderWindow data={data} onCommand={onCommand} />);
    const reminder = screen.getByTestId('reminder-window');
    expect(within(reminder).getByText('Meeting report ready')).toBeInTheDocument();
    expect(reminder).toHaveAttribute('data-kind', 'notice');
    fireEvent.click(within(reminder).getByRole('button', { name: 'View report' }));
    expect(onCommand).toHaveBeenCalledWith({ type: 'openNotice', noticeId: 'notice-1' });
    fireEvent.click(within(reminder).getByRole('button', { name: 'Dismiss' }));
    expect(onCommand).toHaveBeenCalledWith({ type: 'dismissNotice', noticeId: 'notice-1' });
  });

  it('updates from the reminder bridge and sends commands through it', async () => {
    let dataCallback: ((data: ReminderWindowData) => void) | undefined;
    const sendCommand = vi.fn(async (_command: ReminderCommand) => undefined);
    const bridge: DesktopBridge = {
      platform: 'darwin',
      openWindow: async () => undefined,
      reminder: {
        resize: vi.fn(async () => undefined),
        sendCommand,
        onData: (callback) => {
          dataCallback = callback;
          return () => undefined;
        },
      },
    };
    render(<ReminderWindow bridge={bridge} />);
    expect(screen.getByTestId('reminder-window')).toHaveAttribute('data-kind', 'empty');

    act(() =>
      dataCallback?.({
        kind: 'notice',
        id: 'notice-2',
        type: 'system',
        title: 'Reminders are on',
        body: 'Superfocus will nudge you before blocks start.',
        ctaLabel: 'Open',
        route: '/focus',
        theme: 'light',
      }),
    );
    expect(await screen.findByText('Reminders are on')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    expect(sendCommand).toHaveBeenCalledWith({ type: 'openNotice', noticeId: 'notice-2' });
  });
});

describe('SpotlightWindow', () => {
  it('parses a quick task, previews it and saves the task and block', async () => {
    const store = await seededStore();
    const onClose = vi.fn();
    render(<SpotlightWindow store={store} onClose={onClose} />);
    const spotlight = screen.getByTestId('spotlight-window');
    const input = within(spotlight).getByLabelText('Quick schedule');

    fireEvent.change(input, { target: { value: 'Deep work tomorrow at 2pm for 90m' } });
    expect(within(spotlight).getByText('Deep work')).toBeInTheDocument();
    expect(within(spotlight).getByText(/2:00.*3:30/)).toBeInTheDocument();

    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    const tasks = await store.tasks.list();
    const task = tasks.find((item) => item.title === 'Deep work') as Task;
    expect(task.estimatedMinutes).toBe(90);
    expect(task.plannedFor).toBe(addDays(todayKey(), 1));
    const blocks = await store.blocks.list();
    const block = blocks.find((item) => item.taskId === task.id) as Block;
    expect(block).toBeTruthy();
    expect(new Date(block.startTime).getHours()).toBe(14);
    expect(new Date(block.endTime).getHours()).toBe(15);
    expect(new Date(block.endTime).getMinutes()).toBe(30);
  });

  it('suggests goals for a # token and assigns the chosen goal', async () => {
    const store = await seededStore();
    const onClose = vi.fn();
    render(<SpotlightWindow store={store} onClose={onClose} />);
    const spotlight = screen.getByTestId('spotlight-window');
    const input = within(spotlight).getByLabelText('Quick schedule');

    fireEvent.change(input, { target: { value: 'Plan #fin' } });
    const listbox = await within(spotlight).findByRole('listbox', { name: 'Goals' });
    expect(within(listbox).getByText('Finance & Admin')).toBeInTheDocument();
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(input).toHaveValue('Plan #finance-&-admin');

    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    const tasks = await store.tasks.list();
    const task = tasks.find((item) => item.title === 'Plan') as Task;
    expect(task.goalId).toBeTruthy();
    const goals = await store.goals.list();
    expect(goals.find((goal) => goal.id === task.goalId)?.name).toBe('Finance & Admin');
  });

  it('opens the created block in the main window', async () => {
    const store = await seededStore();
    const onNavigate = vi.fn();
    const onClose = vi.fn();
    render(<SpotlightWindow store={store} onNavigate={onNavigate} onClose={onClose} />);
    const spotlight = screen.getByTestId('spotlight-window');
    const input = within(spotlight).getByLabelText('Quick schedule');
    fireEvent.change(input, { target: { value: 'Write spec tomorrow at 10am' } });
    fireEvent.click(within(spotlight).getByRole('button', { name: 'Open in Superfocus' }));
    await waitFor(() => expect(onNavigate).toHaveBeenCalled());
    const route = onNavigate.mock.calls[0]?.[0] as string;
    expect(route).toMatch(/^\/\?sync=/);
    const blockId = decodeURIComponent(route.replace('/?sync=', ''));
    const blocks = await store.blocks.list();
    expect(blocks.some((block) => block.id === blockId && block.title === 'Write spec')).toBe(true);
  });

  it('adds a journal note and hands a coach prompt off', async () => {
    const store = await seededStore();
    const onClose = vi.fn();
    const onCoachHandoff = vi.fn();
    render(<SpotlightWindow store={store} onClose={onClose} onCoachHandoff={onCoachHandoff} />);
    const spotlight = screen.getByTestId('spotlight-window');

    fireEvent.click(within(spotlight).getByRole('tab', { name: 'Journal' }));
    fireEvent.change(within(spotlight).getByLabelText('Journal note'), {
      target: { value: 'Felt sharp this morning' },
    });
    fireEvent.click(within(spotlight).getByRole('button', { name: 'Add note' }));
    await waitFor(async () => {
      const entries = (await store.journalEntries.list()) as JournalEntry[];
      expect(entries.some((entry) => entry.body === 'Felt sharp this morning' && entry.kind === 'note')).toBe(true);
    });
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.click(within(spotlight).getByRole('tab', { name: 'Coach' }));
    fireEvent.change(within(spotlight).getByLabelText('Ask Coach'), { target: { value: 'What should I focus on?' } });
    fireEvent.click(within(spotlight).getByRole('button', { name: 'Ask Coach' }));
    await waitFor(() => expect(onCoachHandoff).toHaveBeenCalledWith('What should I focus on?'));
  });

  it('cycles modes with Tab and closes with Escape', async () => {
    const store = await seededStore();
    const onClose = vi.fn();
    render(<SpotlightWindow store={store} onClose={onClose} />);
    const spotlight = screen.getByTestId('spotlight-window');
    expect(spotlight).toHaveAttribute('data-mode', 'task');
    fireEvent.keyDown(spotlight, { key: 'Tab' });
    expect(spotlight).toHaveAttribute('data-mode', 'journal');
    fireEvent.keyDown(spotlight, { key: 'Tab' });
    expect(spotlight).toHaveAttribute('data-mode', 'coach');
    fireEvent.keyDown(spotlight, { key: 'Escape' });
    expect(onClose).toHaveBeenCalled();
  });

  it('responds to spotlight bridge open, ready, resize and hide events', async () => {
    const store = await seededStore();
    let openedCallback: ((request: SpotlightOpenedRequest) => void) | undefined;
    let hiddenCallback: (() => void) | undefined;
    const ready = vi.fn(async () => undefined);
    const resize = vi.fn(async () => undefined);
    const hide = vi.fn(async () => undefined);
    const bridge: DesktopBridge = {
      platform: 'darwin',
      openWindow: async () => undefined,
      spotlight: {
        hide,
        resize,
        setPinned: vi.fn(async () => undefined),
        ready,
        onOpened: (callback) => {
          openedCallback = callback;
          return () => undefined;
        },
        onHidden: (callback) => {
          hiddenCallback = callback;
          return () => undefined;
        },
        onData: () => () => undefined,
        onDayBlocks: () => () => undefined,
        requestDayBlocks: vi.fn(async () => undefined),
        handOffCoach: vi.fn(async () => undefined),
        navigate: vi.fn(async () => undefined),
      },
    };
    render(<SpotlightWindow store={store} bridge={bridge} />);
    const spotlight = screen.getByTestId('spotlight-window');

    act(() => openedCallback?.({ mode: 'journal', openId: 7, maxHeight: 600 }));
    await waitFor(() => expect(spotlight).toHaveAttribute('data-mode', 'journal'));
    await waitFor(() => expect(ready).toHaveBeenCalledWith(7));
    expect(resize).toHaveBeenCalled();

    fireEvent.change(within(spotlight).getByLabelText('Journal note'), { target: { value: 'Draft' } });
    act(() => hiddenCallback?.());
    await waitFor(() => expect(within(spotlight).getByLabelText('Journal note')).toHaveValue(''));

    fireEvent.keyDown(spotlight, { key: 'Escape' });
    expect(hide).toHaveBeenCalled();
  });
});
