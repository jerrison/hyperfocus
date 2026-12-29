import { createMemoryHistory } from '@tanstack/react-router';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  MemoryStorageAdapter,
  toDateKey,
  type CoachMemoryEntry,
  type CoachMessage,
  type CoachThread,
  type SyncSession,
  type Task,
} from '@superfocus/core';
import { App } from './App';
import { createAppRouter } from './router';
import { useUiStore } from './state/uiStore';
import { seedCompletedOnboarding } from './test/helpers';

function renderCoach(options: { storage?: MemoryStorageAdapter; path?: string } = {}) {
  const storage = options.storage ?? new MemoryStorageAdapter();
  seedCompletedOnboarding(storage);
  const router = createAppRouter({ history: createMemoryHistory({ initialEntries: [options.path ?? '/coach'] }) });
  render(<App router={router} storage={storage} environment={{ platform: 'darwin' }} />);
  return { storage, router };
}

async function list<T>(storage: MemoryStorageAdapter, collection: 'coachThreads' | 'coachMessages' | 'coachMemory' | 'syncSessions' | 'tasks'): Promise<T[]> {
  return (await storage.list(collection)) as unknown as T[];
}

async function sendMessage(text: string) {
  const input = screen.getByLabelText('Talk to your coach');
  fireEvent.change(input, { target: { value: text } });
  fireEvent.keyDown(input, { key: 'Enter' });
}

beforeEach(() => {
  useUiStore.setState({
    theme: 'light',
    view: 'day',
    currentDate: toDateKey(new Date()),
    settingsOpen: false,
    settingsTab: 'general',
    walkthroughActive: false,
    shortcutsHelpOpen: false,
    coachHandoff: null,
    selectedCoachThreadId: null,
    coachFocusNonce: 0,
    toolkitSection: null,
  });
});

describe('Coach page', () => {
  it('renders the coach home with syncs, read, memory and suggestions', async () => {
    renderCoach();
    await screen.findByRole('region', { name: 'Coach' });
    expect(screen.getByRole('heading', { level: 1, name: 'Coach' })).toBeInTheDocument();
    expect(await screen.findByText('Daily sync')).toBeInTheDocument();
    expect(screen.getByText('Weekly sync')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Coach read' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Coach memory' })).toBeInTheDocument();
    expect(screen.getByText("What's on your mind?")).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /How's my week going\?/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Set up a loop/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Start Daily sync' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Start Weekly sync' })).toBeInTheDocument();
  });

  it('answers a suggestion locally and stores the thread', async () => {
    const { storage } = renderCoach();
    await screen.findByRole('region', { name: 'Coach' });
    await screen.findByText('Daily sync');

    fireEvent.click(screen.getByRole('button', { name: /How's my week going\?/ }));
    const conversation = await screen.findByRole('list', { name: 'Conversation' });
    expect(within(conversation).getByText("How's my week going?")).toBeInTheDocument();
    await waitFor(() => expect(within(conversation).getByText('Local coach')).toBeInTheDocument());
    const items = within(conversation).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(items[1]?.textContent?.length ?? 0).toBeGreaterThan(40);

    await waitFor(async () => {
      expect(await list<CoachThread>(storage, 'coachThreads')).toHaveLength(1);
      expect(await list<CoachMessage>(storage, 'coachMessages')).toHaveLength(2);
    });
  });

  it('sends a typed message and opens loops from the slash shortcut', async () => {
    const { router } = renderCoach();
    await screen.findByRole('region', { name: 'Coach' });

    await sendMessage('hello');
    const conversation = await screen.findByRole('list', { name: 'Conversation' });
    await waitFor(() => expect(within(conversation).getByText(/Good (morning|afternoon|evening), Friend/)).toBeInTheDocument());

    const input = screen.getByLabelText('Talk to your coach');
    fireEvent.change(input, { target: { value: '/' } });
    expect(screen.getByText('Press Enter to set up a loop.')).toBeInTheDocument();
    fireEvent.keyDown(input, { key: 'Enter' });

    await screen.findByRole('region', { name: 'Toolkit' });
    expect(router.state.location.pathname).toBe('/toolkit');
    expect(await screen.findByRole('region', { name: 'Loops' })).toBeInTheDocument();
  });

  it('keeps or skips coach proposals', async () => {
    const { storage } = renderCoach();
    await screen.findByRole('region', { name: 'Coach' });

    await sendMessage('add task: Call the dentist');
    const proposal = await screen.findByTestId('coach-proposal');
    expect(within(proposal).getByText('Add “Call the dentist” to Inbox')).toBeInTheDocument();
    fireEvent.click(within(proposal).getByRole('button', { name: 'Keep this change' }));

    await waitFor(async () => {
      const tasks = await list<Task>(storage, 'tasks');
      expect(tasks.some((task) => task.title === 'Call the dentist')).toBe(true);
    });
    expect(await screen.findByText('Kept')).toBeInTheDocument();

    await sendMessage('add task: Buy milk');
    await waitFor(() => expect(screen.getAllByTestId('coach-proposal')).toHaveLength(2));
    const second = screen.getAllByTestId('coach-proposal')[1] as HTMLElement;
    fireEvent.click(within(second).getByRole('button', { name: 'Skip this change' }));
    expect(await screen.findByText('Skipped')).toBeInTheDocument();
    expect(await screen.findByText('Skipped — nothing changed.')).toBeInTheDocument();
    const tasks = await list<Task>(storage, 'tasks');
    expect(tasks.some((task) => task.title === 'Buy milk')).toBe(false);
  });

  it('remembers facts and recalls them', async () => {
    const { storage } = renderCoach();
    await screen.findByRole('region', { name: 'Coach' });

    await sendMessage('Remember that I focus best in the morning');
    expect(await screen.findByText(/I'll remember that/)).toBeInTheDocument();
    await waitFor(async () => {
      const memory = await list<CoachMemoryEntry>(storage, 'coachMemory');
      expect(memory).toHaveLength(1);
      expect(memory[0]?.text).toBe('I focus best in the morning');
    });

    await sendMessage('what do you know about me');
    expect(await screen.findByText(/Here's what I know about you/)).toBeInTheDocument();
    expect(screen.getByText(/• I focus best in the morning/)).toBeInTheDocument();
  });

  it('runs a daily sync end to end', async () => {
    const { storage } = renderCoach();
    await screen.findByRole('region', { name: 'Coach' });
    await screen.findByText('Daily sync');

    fireEvent.click(screen.getByRole('button', { name: 'Start Daily sync' }));
    expect(await screen.findByText(/Ready for our sync\? What's one thing you want to finish today\?/)).toBeInTheDocument();
    expect(screen.getByText('Daily sync · answer to continue')).toBeInTheDocument();

    await sendMessage('Ship the journal');
    expect(await screen.findByText(/What might get in the way today\?/)).toBeInTheDocument();

    await sendMessage('Meetings');
    expect(await screen.findByText(/Today's plan: Ship the journal/)).toBeInTheDocument();
    expect(await screen.findByText('Sync complete')).toBeInTheDocument();
    await waitFor(async () => {
      const sessions = await list<SyncSession>(storage, 'syncSessions');
      expect(sessions[0]?.status).toBe('completed');
      expect(sessions[0]?.summary).toContain('Ship the journal');
    });
    expect(await screen.findByText('Done today')).toBeInTheDocument();
  });

  it('creates, selects and deletes conversations', async () => {
    const { storage } = renderCoach();
    await screen.findByRole('region', { name: 'Coach' });

    await sendMessage('hello');
    await screen.findByRole('list', { name: 'Conversation' });
    const thread = (await list<CoachThread>(storage, 'coachThreads'))[0] as CoachThread;

    fireEvent.click(screen.getByRole('button', { name: 'New conversation' }));
    expect(await screen.findByText("What's on your mind?")).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: thread.title }));
    expect(await screen.findByRole('list', { name: 'Conversation' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: `Delete conversation ${thread.title}` }));
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    await waitFor(async () => expect(await list<CoachThread>(storage, 'coachThreads')).toHaveLength(0));
    expect(await screen.findByText('Your chats and loop runs will show up here.')).toBeInTheDocument();
  });

  it('shows a spotlight handoff and dismisses it', async () => {
    useUiStore.setState({ coachHandoff: 'Help me plan my week' });
    renderCoach();
    const handoff = await screen.findByRole('region', { name: 'Coach handoff' });
    expect(within(handoff).getByText('Help me plan my week')).toBeInTheDocument();
    expect(screen.getByLabelText('Talk to your coach')).toHaveValue('Help me plan my week');

    fireEvent.click(within(handoff).getByRole('button', { name: 'Dismiss coach handoff' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Coach handoff' })).not.toBeInTheDocument());
    expect(screen.getByLabelText('Talk to your coach')).toHaveValue('');
  });

  it('focuses the input when asked and opens coach settings', async () => {
    renderCoach();
    await screen.findByRole('region', { name: 'Coach' });

    act(() => useUiStore.getState().requestCoachFocus());
    await waitFor(() => expect(screen.getByLabelText('Talk to your coach')).toHaveFocus());

    fireEvent.click(screen.getByRole('button', { name: 'Coach settings' }));
    const dialog = await screen.findByRole('dialog', { name: 'Settings' });
    expect(within(dialog).getByRole('button', { name: 'Coach' })).toHaveAttribute('aria-current', 'page');
    expect(within(dialog).getByRole('heading', { name: 'Coach' })).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Close settings' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Settings' })).not.toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: 'Manage memory' }));
    expect(await screen.findByRole('dialog', { name: 'Settings' })).toBeInTheDocument();
  });

  it('explains when voice recording is unavailable in the environment', async () => {
    renderCoach();
    await screen.findByRole('region', { name: 'Coach' });
    fireEvent.click(screen.getByRole('button', { name: 'Talk to Coach' }));
    expect(await screen.findByText('Voice recording isn\'t available here.')).toBeInTheDocument();
  });

  it('keeps a proposal only once when clicked twice', async () => {
    const { storage } = renderCoach();
    await screen.findByRole('region', { name: 'Coach' });
    await sendMessage('add task: Call the dentist');
    const proposal = await screen.findByTestId('coach-proposal');
    const keep = within(proposal).getByRole('button', { name: 'Keep this change' });
    fireEvent.click(keep);
    fireEvent.click(keep);
    await waitFor(async () => {
      const tasks = await list<Task>(storage, 'tasks');
      expect(tasks.filter((task) => task.title === 'Call the dentist')).toHaveLength(1);
    });
  });

  it('starts a daily sync from a suggestion without leaving a stray conversation', async () => {
    const { storage } = renderCoach();
    await screen.findByRole('region', { name: 'Coach' });
    await screen.findByText('Daily sync');
    await sendMessage('Plan my day');
    expect(await screen.findByText(/Ready for our sync\?/)).toBeInTheDocument();
    await waitFor(async () => {
      const threads = await list<CoachThread>(storage, 'coachThreads');
      expect(threads).toHaveLength(1);
      expect(threads[0]?.kind).toBe('dailySync');
    });
  });

  it('only shows the loop hint for the exact slash command', async () => {
    renderCoach();
    await screen.findByRole('region', { name: 'Coach' });
    const input = screen.getByLabelText('Talk to your coach');
    fireEvent.change(input, { target: { value: '/hello' } });
    expect(screen.queryByText('Press Enter to set up a loop.')).not.toBeInTheDocument();
    fireEvent.change(input, { target: { value: '/' } });
    expect(screen.getByText('Press Enter to set up a loop.')).toBeInTheDocument();
  });

  it('deletes a sync conversation and its session', async () => {
    const { storage } = renderCoach();
    await screen.findByRole('region', { name: 'Coach' });
    await screen.findByText('Daily sync');
    fireEvent.click(screen.getByRole('button', { name: 'Start Daily sync' }));
    await screen.findByText(/Ready for our sync\?/);
    const thread = (await list<CoachThread>(storage, 'coachThreads'))[0] as CoachThread;
    fireEvent.click(screen.getByRole('button', { name: `Delete conversation ${thread.title}` }));
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    await waitFor(async () => {
      expect(await list<CoachThread>(storage, 'coachThreads')).toHaveLength(0);
      expect(await list<SyncSession>(storage, 'syncSessions')).toHaveLength(0);
    });
  });

  it('tracks custom sync status separately from the built-in sync', async () => {
    const storage = new MemoryStorageAdapter();
    seedCompletedOnboarding(storage);
    const now = new Date();
    await storage.put('coachSyncs', 'evening', {
      id: 'evening',
      kind: 'daily',
      name: 'Evening check-in',
      enabled: true,
      time: '18:00',
      weekdays: [now.getDay()],
      instructions: 'Wrap up the day.',
      builtIn: false,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    });
    renderCoach({ storage });
    await screen.findByRole('region', { name: 'Coach' });
    await screen.findByText('Evening check-in');
    fireEvent.click(screen.getByRole('button', { name: 'Start Evening check-in' }));
    expect(await screen.findByText(/Ready for Evening check-in\?/)).toBeInTheDocument();
    expect(await screen.findByText('Daily sync · answer to continue')).toBeInTheDocument();
    await sendMessage('Wrap up');
    expect(await screen.findByText(/What might get in the way today\?/)).toBeInTheDocument();
    await sendMessage('Tomorrow');
    expect(await screen.findByText(/Today's plan: Wrap up/)).toBeInTheDocument();
    await waitFor(() => expect(screen.getAllByText('Done today')).toHaveLength(1));
    expect(screen.getByRole('button', { name: 'Start Daily sync' })).toBeInTheDocument();
  });
});
