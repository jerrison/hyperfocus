import { createMemoryHistory } from '@tanstack/react-router';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { MemoryStorageAdapter, toDateKey, type AppSettings, type Season, type Task } from '@superfocus/core';
import { App } from './App';
import { createAppRouter } from './router';
import { useUiStore } from './state/uiStore';
import { seedCompletedOnboarding } from './test/helpers';

function renderApp(options: { storage?: MemoryStorageAdapter; seeded?: boolean } = {}) {
  const storage = options.storage ?? new MemoryStorageAdapter();
  if (options.seeded) seedCompletedOnboarding(storage);
  const router = createAppRouter({ history: createMemoryHistory({ initialEntries: ['/'] }) });
  render(<App router={router} storage={storage} environment={{ platform: 'darwin' }} />);
  return { storage, router };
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
    walkthroughActive: false,
    walkthroughStep: 0,
    shortcutsHelpOpen: false,
    journalIntent: null,
    journalHighlightId: null,
    seasonFlow: null,
    coachHandoff: null,
    selectedCoachThreadId: null,
    showCompletedGoals: false,
    showArchivedGoals: false,
  });
});

describe('Onboarding flow', () => {
  it('walks through welcome, profile, plan and tour with sample data', async () => {
    const { storage } = renderApp();
    const dialog = await screen.findByRole('dialog', { name: 'Welcome to Superfocus' });
    expect(within(dialog).getByRole('heading', { name: 'Welcome to Superfocus' })).toBeInTheDocument();
    expect(within(dialog).getByText(/No account, no sign-in, and nothing leaves your computer/)).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Continue with sample data' }));
    expect(await within(dialog).findByRole('heading', { name: 'What should we call you?' })).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText('Your name'), { target: { value: 'Jerrison' } });
    fireEvent.change(within(dialog).getByLabelText('Your email'), { target: { value: 'jerrison@example.test' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Continue' }));

    expect(await within(dialog).findByRole('heading', { name: 'Plan your Season' })).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: /I'll plan later/ }));

    expect(await within(dialog).findByText('Step 1 of 5')).toBeInTheDocument();
    expect(within(dialog).getByRole('heading', { name: 'Your calendar' })).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Next' }));
    expect(within(dialog).getByRole('heading', { name: 'Tasks by goal' })).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Next' }));
    expect(within(dialog).getByRole('heading', { name: 'Journal & Brain dump' })).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Next' }));
    expect(within(dialog).getByRole('heading', { name: 'Your coach' })).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Next' }));
    expect(within(dialog).getByRole('heading', { name: 'Toolkit & Settings' })).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Finish tour' }));

    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Welcome to Superfocus' })).not.toBeInTheDocument());
    await waitFor(async () => {
      const settings = await appSettingsIn(storage);
      expect(settings.onboarding.completedAt).not.toBeNull();
      expect(settings.onboarding.sampleDataChoice).toBe('sample');
      expect(settings.profile).toEqual({ displayName: 'Jerrison', email: 'jerrison@example.test' });
    });
    expect(((await storage.list('seasons')) as unknown as Season[]).length).toBe(1);
    expect(((await storage.list('tasks')) as unknown as Task[]).length).toBeGreaterThan(0);
    expect(within(screen.getByRole('navigation', { name: 'Main' })).getByText('Jerrison')).toBeInTheDocument();
  });

  it('starts fresh and opens the season planner', async () => {
    const { storage, router } = renderApp();
    const dialog = await screen.findByRole('dialog', { name: 'Welcome to Superfocus' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Start fresh' }));
    expect(await within(dialog).findByRole('heading', { name: 'What should we call you?' })).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Continue' }));
    expect(await within(dialog).findByRole('heading', { name: 'Plan your Season' })).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Plan my Season now' }));

    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Welcome to Superfocus' })).not.toBeInTheDocument());
    expect(await screen.findByRole('dialog', { name: 'Plan your season' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/season');
    expect(useUiStore.getState().seasonFlow).toBe('plan');
    await waitFor(async () => {
      const settings = await appSettingsIn(storage);
      expect(settings.onboarding.completedAt).not.toBeNull();
      expect(settings.onboarding.sampleDataChoice).toBe('fresh');
    });
    expect(await storage.list('seasons')).toHaveLength(0);
    expect(await storage.list('tasks')).toHaveLength(0);
    await waitFor(async () => {
      const syncs = (await storage.list('coachSyncs')) as unknown as { id: string }[];
      expect(syncs.map((sync) => sync.id).sort()).toEqual(['daily', 'weekly']);
    });
  });

  it('can go back from the profile step and skip onboarding', async () => {
    const { storage } = renderApp();
    const dialog = await screen.findByRole('dialog', { name: 'Welcome to Superfocus' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Continue with sample data' }));
    await within(dialog).findByRole('heading', { name: 'What should we call you?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Back' }));
    expect(await within(dialog).findByRole('heading', { name: 'Welcome to Superfocus' })).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Skip for now' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Welcome to Superfocus' })).not.toBeInTheDocument());
    await waitFor(async () => {
      const settings = await appSettingsIn(storage);
      expect(settings.onboarding.completedAt).not.toBeNull();
      expect(settings.onboarding.sampleDataChoice).toBe('sample');
    });
    expect(((await storage.list('tasks')) as unknown as Task[]).length).toBeGreaterThan(0);
  });

  it('blocks single-key shortcuts while onboarding is open', async () => {
    const { router } = renderApp();
    await screen.findByRole('dialog', { name: 'Welcome to Superfocus' });
    fireEvent.keyDown(window, { key: 'j' });
    expect(router.state.location.pathname).toBe('/');
    expect(useUiStore.getState().journalIntent).toBeNull();
  });
});

describe('Walkthrough', () => {
  it('steps through anchors, navigates and completes', async () => {
    const { storage, router } = renderApp({ seeded: true });
    await screen.findByRole('region', { name: 'Calendar' });

    act(() => useUiStore.getState().startWalkthrough());
    const card = await screen.findByTestId('walkthrough-card');
    expect(within(card).getByText('Step 1 of 6')).toBeInTheDocument();
    expect(within(card).getByRole('heading', { name: 'Your calendar' })).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: 'Back' })).toBeDisabled();

    fireEvent.click(within(card).getByRole('button', { name: 'Next' }));
    await waitFor(() => expect(within(card).getByText('Step 2 of 6')).toBeInTheDocument());
    expect(within(card).getByRole('heading', { name: 'Tasks by goal' })).toBeInTheDocument();
    await waitFor(() => expect(router.state.location.pathname).toBe('/tasks'));

    fireEvent.click(within(card).getByRole('button', { name: 'Next' }));
    await waitFor(() => expect(within(card).getByText('Step 3 of 6')).toBeInTheDocument());
    await waitFor(() => expect(router.state.location.pathname).toBe('/journal'));

    fireEvent.click(within(card).getByRole('button', { name: 'Back' }));
    await waitFor(() => expect(within(card).getByText('Step 2 of 6')).toBeInTheDocument());

    fireEvent.click(within(card).getByRole('button', { name: 'Skip' }));
    await waitFor(() => expect(screen.queryByTestId('walkthrough-card')).not.toBeInTheDocument());
    expect(useUiStore.getState().walkthroughActive).toBe(false);
    await waitFor(async () => {
      const settings = await appSettingsIn(storage);
      expect(settings.onboarding.walkthroughCompletedAt).not.toBeNull();
    });
  });

  it('finishes on the last step', async () => {
    const { storage } = renderApp({ seeded: true });
    await screen.findByRole('region', { name: 'Calendar' });
    act(() => {
      useUiStore.getState().startWalkthrough();
      useUiStore.getState().setWalkthroughStep(5);
    });
    const card = await screen.findByTestId('walkthrough-card');
    expect(within(card).getByText('Step 6 of 6')).toBeInTheDocument();
    expect(within(card).getByRole('heading', { name: 'Settings' })).toBeInTheDocument();
    fireEvent.click(within(card).getByRole('button', { name: 'Finish' }));
    await waitFor(() => expect(screen.queryByTestId('walkthrough-card')).not.toBeInTheDocument());
    await waitFor(async () => {
      const settings = await appSettingsIn(storage);
      expect(settings.onboarding.walkthroughCompletedAt).not.toBeNull();
    });
  });

  it('replays from the help popover', async () => {
    renderApp({ seeded: true });
    await screen.findByRole('region', { name: 'Calendar' });
    fireEvent.click(screen.getAllByRole('button', { name: 'Help us improve' })[0] as HTMLElement);
    fireEvent.click(await screen.findByRole('button', { name: 'Replay walkthrough' }));
    expect(await screen.findByTestId('walkthrough-card')).toBeInTheDocument();
    expect(useUiStore.getState().walkthroughActive).toBe(true);
  });
});
