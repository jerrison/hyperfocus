import { createMemoryHistory } from '@tanstack/react-router';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  MemoryStorageAdapter,
  createGoal,
  createJournalEntry,
  createLocalStore,
  defaultAppSettings,
  seedSampleData,
  toDateKey,
  type AppSettings,
  type Goal,
  type JournalEntry,
} from '@superfocus/core';
import { App } from './App';
import { createAppRouter } from './router';
import { useUiStore } from './state/uiStore';
import { seedCompletedOnboarding } from './test/helpers';

function renderApp(options: { storage?: MemoryStorageAdapter; path?: string; platform?: string } = {}) {
  const storage = options.storage ?? new MemoryStorageAdapter();
  if (!options.storage) seedCompletedOnboarding(storage);
  const router = createAppRouter({ history: createMemoryHistory({ initialEntries: [options.path ?? '/'] }) });
  render(<App router={router} storage={storage} environment={{ platform: options.platform ?? 'darwin' }} />);
  return { storage, router };
}

async function seedDueDailySync(storage: MemoryStorageAdapter): Promise<void> {
  const now = new Date();
  await storage.put('coachSyncs', 'daily', {
    id: 'daily',
    kind: 'daily',
    name: 'Daily sync',
    enabled: true,
    time: '00:00',
    weekdays: [now.getDay()],
    instructions: '',
    builtIn: true,
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
  });
}

async function appSettingsIn(storage: MemoryStorageAdapter): Promise<AppSettings> {
  const items = (await storage.list('appSettings')) as unknown as AppSettings[];
  return items[0] as AppSettings;
}

beforeEach(() => {
  useUiStore.setState({
    theme: 'light',
    view: 'day',
    currentDate: toDateKey(new Date()),
    settingsOpen: false,
    settingsTab: 'general',
    walkthroughActive: false,
    walkthroughStep: 0,
    shortcutsHelpOpen: false,
    journalIntent: null,
    journalHighlightId: null,
    seasonFlow: null,
    coachHandoff: null,
    selectedCoachThreadId: null,
    coachFocusNonce: 0,
    showCompletedGoals: false,
    showArchivedGoals: false,
    selectedGoalId: null,
  });
});

describe('Coach bar', () => {
  it('opens the coach page and focuses the input', async () => {
    const { router } = renderApp();
    await screen.findByRole('region', { name: 'Calendar' });
    fireEvent.click(screen.getByRole('button', { name: 'Chat with Coach /' }));
    await screen.findByRole('region', { name: 'Coach' });
    expect(router.state.location.pathname).toBe('/coach');
    await waitFor(() => expect(screen.getByLabelText('Talk to your coach')).toHaveFocus());
  });

  it('shows a sync prompt that opens the coach page', async () => {
    const storage = new MemoryStorageAdapter();
    seedCompletedOnboarding(storage);
    await seedDueDailySync(storage);
    const { router } = renderApp({ storage });
    await screen.findByRole('region', { name: 'Calendar' });
    const prompt = await screen.findByRole('button', { name: 'Ready for our sync?' });
    fireEvent.click(prompt);
    await screen.findByRole('region', { name: 'Coach' });
    expect(router.state.location.pathname).toBe('/coach');
  });

  it('hides the sync prompt once the daily sync is done', async () => {
    const storage = new MemoryStorageAdapter();
    seedCompletedOnboarding(storage);
    await seedDueDailySync(storage);
    const now = new Date().toISOString();
    const sessionId = crypto.randomUUID();
    await storage.put('syncSessions', sessionId, {
      id: sessionId,
      kind: 'daily',
      date: toDateKey(new Date()),
      threadId: null,
      status: 'completed',
      answers: [],
      summary: 'Done',
      startedAt: now,
      completedAt: now,
    });
    renderApp({ storage });
    await screen.findByRole('region', { name: 'Calendar' });
    await screen.findByRole('button', { name: 'Chat with Coach /' });
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Ready for our sync?' })).not.toBeInTheDocument());
  });
});

describe('Navigation rail', () => {
  it('opens settings, brain dump, import tasks, shortcuts and walkthrough from the menu', async () => {
    const { router } = renderApp();
    await screen.findByRole('region', { name: 'Calendar' });

    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    expect(await screen.findByRole('dialog', { name: 'Settings' })).toBeInTheDocument();
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Settings' })).getByRole('button', { name: 'Close settings' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Settings' })).not.toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    const menuSettings = (await screen.findAllByRole('button', { name: 'Settings' })).at(-1) as HTMLElement;
    fireEvent.click(menuSettings);
    expect(await screen.findByRole('dialog', { name: 'Settings' })).toBeInTheDocument();
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Settings' })).getByRole('button', { name: 'Close settings' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Settings' })).not.toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Import tasks' }));
    const settings = await screen.findByRole('dialog', { name: 'Settings' });
    expect(within(settings).getByRole('button', { name: 'Import tasks' })).toHaveAttribute('aria-current', 'page');
    fireEvent.click(within(settings).getByRole('button', { name: 'Close settings' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Settings' })).not.toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Brain dump' }));
    await screen.findByRole('region', { name: 'Journal' });
    expect(router.state.location.pathname).toBe('/journal');
    expect(await screen.findByRole('region', { name: 'Brain dump' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Keyboard shortcuts' }));
    expect(await screen.findByRole('dialog', { name: 'Keyboard shortcuts' })).toBeInTheDocument();
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Keyboard shortcuts' })).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Keyboard shortcuts' })).not.toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Replay walkthrough' }));
    expect(await screen.findByTestId('walkthrough-card')).toBeInTheDocument();
    act(() => useUiStore.getState().stopWalkthrough());
  });

  it('uses the local profile name and hides Tasks when the sidebar shortcut is off', async () => {
    const storage = new MemoryStorageAdapter();
    void storage.put('appSettings', 'app', {
      ...defaultAppSettings,
      sidebarTasksShortcut: false,
      profile: { displayName: 'Maya Chen', email: 'maya@example.test' },
      onboarding: {
        ...defaultAppSettings.onboarding,
        completedAt: '2026-01-01T00:00:00.000Z',
        sampleDataChoice: 'sample',
        walkthroughCompletedAt: '2026-01-01T00:00:00.000Z',
      },
    });
    renderApp({ storage });
    const nav = await screen.findByRole('navigation', { name: 'Main' });
    expect(await within(nav).findByText('Maya Chen')).toBeInTheDocument();
    await waitFor(() => expect(within(nav).queryByRole('button', { name: 'Tasks' })).not.toBeInTheDocument());
    expect(within(nav).getByRole('button', { name: 'Journal' })).toBeInTheDocument();

    fireEvent.click(within(nav).getByRole('button', { name: 'Menu' }));
    expect(await screen.findByText('maya@example.test')).toBeInTheDocument();
  });
});

describe('Keyboard shortcuts', () => {
  it('opens journal, brain dump, coach, season, settings and shortcuts help', async () => {
    const { router } = renderApp();
    await screen.findByRole('region', { name: 'Calendar' });

    fireEvent.keyDown(window, { key: 'j' });
    await screen.findByRole('region', { name: 'Journal' });
    expect(router.state.location.pathname).toBe('/journal');
    await waitFor(() => expect(screen.getByLabelText('Journal entry')).toHaveFocus());

    fireEvent.keyDown(window, { key: 'd', metaKey: true, shiftKey: true });
    expect(await screen.findByRole('region', { name: 'Brain dump' })).toBeInTheDocument();

    fireEvent.keyDown(window, { key: 'j', metaKey: true });
    expect(router.state.location.pathname).toBe('/journal');

    fireEvent.keyDown(window, { key: '/', shiftKey: false });
    await screen.findByRole('region', { name: 'Coach' });
    expect(router.state.location.pathname).toBe('/coach');
    await waitFor(() => expect(screen.getByLabelText('Talk to your coach')).toHaveFocus());

    fireEvent.keyDown(window, { key: 'c' });
    await screen.findByRole('region', { name: 'Season' });
    expect(router.state.location.pathname).toBe('/season');

    fireEvent.keyDown(window, { key: 'w' });
    await screen.findByRole('region', { name: 'Calendar' });
    expect(router.state.location.pathname).toBe('/');
    expect(useUiStore.getState().view).toBe('week');

    fireEvent.keyDown(window, { key: '?' });
    const help = await screen.findByRole('dialog', { name: 'Keyboard shortcuts' });
    expect(within(help).getAllByText('New journal entry').length).toBeGreaterThan(0);
    expect(within(help).getByText('⇧⌘A')).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Keyboard shortcuts' })).not.toBeInTheDocument());

    fireEvent.keyDown(window, { key: ',', metaKey: true });
    expect(await screen.findByRole('dialog', { name: 'Settings' })).toBeInTheDocument();
  });

  it('ignores single-key shortcuts while typing', async () => {
    const { router } = renderApp({ path: '/journal' });
    await screen.findByRole('region', { name: 'Journal' });
    const editor = screen.getByLabelText('Journal entry');
    editor.focus();
    fireEvent.keyDown(editor, { key: 'j' });
    expect(router.state.location.pathname).toBe('/journal');
    expect(useUiStore.getState().journalIntent).toBeNull();
  });

  it('replays the walkthrough from the shortcuts help dialog', async () => {
    renderApp();
    await screen.findByRole('region', { name: 'Calendar' });
    fireEvent.keyDown(window, { key: '?' });
    const help = await screen.findByRole('dialog', { name: 'Keyboard shortcuts' });
    fireEvent.click(within(help).getByRole('button', { name: 'Replay walkthrough' }));
    expect(await screen.findByTestId('walkthrough-card')).toBeInTheDocument();
    expect(useUiStore.getState().walkthroughActive).toBe(true);
    expect(useUiStore.getState().shortcutsHelpOpen).toBe(false);
  });
});

describe('Calendar journal entries and week start', () => {
  it('shows journal entries on the calendar and opens them in the journal', async () => {
    const storage = new MemoryStorageAdapter();
    seedCompletedOnboarding(storage);
    const today = toDateKey(new Date());
    const entry = createJournalEntry({
      body: 'Morning pages about the launch',
      date: today,
      showOnCalendar: true,
      now: new Date(),
    });
    await storage.put('journalEntries', entry.id, entry);
    const { router } = renderApp({ storage });
    await screen.findByRole('region', { name: 'Calendar' });
    const row = await screen.findByTestId('all-day-row');
    const chip = await within(row).findByRole('button', { name: /Morning pages about the launch/ });
    fireEvent.click(chip);
    await screen.findByRole('region', { name: 'Journal' });
    expect(router.state.location.pathname).toBe('/journal');
    await waitFor(() => {
      const highlighted = document.querySelector('article.ring-2');
      expect(highlighted?.textContent).toContain('Morning pages about the launch');
    });
  });

  it('starts the week on Sunday when configured', async () => {
    const storage = new MemoryStorageAdapter();
    void storage.put('appSettings', 'app', {
      ...defaultAppSettings,
      time: { ...defaultAppSettings.time, weekStartsOn: 'sunday' },
      onboarding: {
        ...defaultAppSettings.onboarding,
        completedAt: '2026-01-01T00:00:00.000Z',
        sampleDataChoice: 'sample',
        walkthroughCompletedAt: '2026-01-01T00:00:00.000Z',
      },
    });
    renderApp({ storage });
    await screen.findByRole('region', { name: 'Calendar' });
    act(() => useUiStore.setState({ view: 'week', currentDate: '2026-12-26' }));
    const header = await screen.findByTestId('week-header');
    await waitFor(() => expect(header.textContent).toMatch(/^Sun20/));
    expect(header.textContent).toMatch(/Sat26$/);
    act(() => useUiStore.setState({ view: 'month' }));
    const grid = await screen.findByRole('region', { name: 'Calendar' });
    expect(await within(grid).findByText('Sun')).toBeInTheDocument();
  });
});

describe('Completed goals', () => {
  it('hides completed goals until shown and lets them be reopened', async () => {
    const storage = new MemoryStorageAdapter();
    seedCompletedOnboarding(storage);
    await seedSampleData(createLocalStore(storage), toDateKey(new Date()));
    const goal = createGoal({
      name: 'Finish the journal',
      kind: 'season',
      color: 'teal',
      icon: 'target',
      order: 9,
      now: new Date(),
    });
    await storage.put('goals', goal.id, goal);
    renderApp({ storage, path: '/season' });
    await screen.findByRole('region', { name: 'Season' });
    const nav = screen.getByRole('navigation', { name: 'Main' });
    expect(await within(nav).findByRole('button', { name: 'Finish the journal' })).toBeInTheDocument();

    fireEvent.click(await screen.findByRole('button', { name: 'Goal actions: Finish the journal' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Complete goal' }));
    expect(await screen.findByText('Completed “Finish the journal”')).toBeInTheDocument();
    await waitFor(() =>
      expect(within(nav).queryByRole('button', { name: 'Finish the journal' })).not.toBeInTheDocument(),
    );
    expect(screen.queryByRole('group', { name: 'Finish the journal' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Show completed (1)' }));
    expect(await screen.findByRole('group', { name: 'Finish the journal' })).toBeInTheDocument();
    expect(within(nav).getByRole('button', { name: 'Finish the journal' })).toBeInTheDocument();

    fireEvent.click(await screen.findByRole('button', { name: 'Goal actions: Finish the journal' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Reopen goal' }));
    expect(await screen.findByText('Reopened “Finish the journal”')).toBeInTheDocument();
    await waitFor(async () => {
      const goals = (await storage.list('goals')) as unknown as Goal[];
      expect(goals.find((item) => item.id === goal.id)?.completedAt).toBeNull();
    });
    expect(screen.queryByRole('button', { name: /Show completed/ })).not.toBeInTheDocument();
  });
});

describe('Journal entry on calendar via storage', () => {
  it('keeps entries without showOnCalendar off the calendar', async () => {
    const storage = new MemoryStorageAdapter();
    seedCompletedOnboarding(storage);
    const entry: JournalEntry = createJournalEntry({ body: 'Private note', date: toDateKey(new Date()), now: new Date() });
    await storage.put('journalEntries', entry.id, entry);
    renderApp({ storage });
    await screen.findByRole('region', { name: 'Calendar' });
    await waitFor(() => expect(screen.queryByRole('button', { name: /Private note/ })).not.toBeInTheDocument());
    void appSettingsIn;
  });

  it('keeps Tasks reachable from the menu when the sidebar shortcut is hidden', async () => {
    const storage = new MemoryStorageAdapter();
    seedCompletedOnboarding(storage);
    const settings = await appSettingsIn(storage);
    await storage.put('appSettings', 'app', { ...settings, sidebarTasksShortcut: false });
    const { router } = renderApp({ storage });
    await screen.findByRole('region', { name: 'Calendar' });
    const nav = screen.getByRole('navigation', { name: 'Main' });
    await waitFor(() => expect(within(nav).queryByRole('button', { name: 'Tasks' })).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Tasks' }));
    await screen.findByRole('region', { name: 'Tasks' });
    expect(router.state.location.pathname).toBe('/tasks');
  });

  it('does not open shortcuts help on top of settings', async () => {
    renderApp();
    await screen.findByRole('region', { name: 'Calendar' });
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    await screen.findByRole('dialog', { name: 'Settings' });
    fireEvent.keyDown(window, { key: '?' });
    expect(screen.queryByRole('dialog', { name: 'Keyboard shortcuts' })).not.toBeInTheDocument();
  });

  it('formats shortcut keys for Windows and Linux', async () => {
    renderApp({ platform: 'win32' });
    await screen.findByRole('region', { name: 'Calendar' });
    fireEvent.keyDown(window, { key: '?' });
    const help = await screen.findByRole('dialog', { name: 'Keyboard shortcuts' });
    expect(within(help).getByText('Ctrl+J')).toBeInTheDocument();
    expect(within(help).getByText('Ctrl+Shift+D')).toBeInTheDocument();
    expect(within(help).getByText('Ctrl+B')).toBeInTheDocument();
  });

  it('does not open shortcuts help over a journal import dialog', async () => {
    renderApp({ path: '/journal' });
    await screen.findByRole('region', { name: 'Journal' });
    fireEvent.click(screen.getByRole('button', { name: 'Import' }));
    await screen.findByRole('dialog', { name: 'Import journal entries' });
    fireEvent.keyDown(window, { key: '?' });
    expect(screen.queryByRole('dialog', { name: 'Keyboard shortcuts' })).not.toBeInTheDocument();
  });
});
