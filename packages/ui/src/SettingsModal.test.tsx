import { createMemoryHistory } from '@tanstack/react-router';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MemoryStorageAdapter,
  createLocalStore,
  exportAllData,
  seedSampleData,
  serializeDataExport,
  toDateKey,
  type AppSettings,
  type CalendarSettings,
  type CoachMemoryEntry,
  type CoachSync,
  type FocusSettings,
  type ReminderSettings,
  type Season,
  type Task,
  type ToolkitSettings,
} from '@superfocus/core';
import { App } from './App';
import type { BlockingBridge } from './lib/windows';
import { createAppRouter } from './router';
import { useUiStore, type SettingsTab } from './state/uiStore';
import { createTestBridge, seedCompletedOnboarding } from './test/helpers';

function renderSettings(options: { storage?: MemoryStorageAdapter; bridge?: ReturnType<typeof createTestBridge>; platform?: 'darwin' | 'win32' | 'web' } = {}) {
  const storage = options.storage ?? new MemoryStorageAdapter();
  seedCompletedOnboarding(storage);
  const router = createAppRouter({ history: createMemoryHistory({ initialEntries: ['/'] }) });
  render(
    <App
      router={router}
      storage={storage}
      environment={{ platform: options.platform ?? 'darwin', bridge: options.bridge }}
    />,
  );
  return { storage, router };
}

async function openTab(tab: SettingsTab) {
  act(() => useUiStore.getState().openSettings(tab));
  return await screen.findByRole('dialog', { name: 'Settings' });
}

async function list<T>(
  storage: MemoryStorageAdapter,
  collection:
    | 'appSettings'
    | 'settings'
    | 'focusSettings'
    | 'reminderSettings'
    | 'toolkitSettings'
    | 'coachSyncs'
    | 'coachMemory'
    | 'seasons'
    | 'tasks',
): Promise<T[]> {
  return (await storage.list(collection)) as unknown as T[];
}

async function appSettingsIn(storage: MemoryStorageAdapter): Promise<AppSettings> {
  const items = await list<AppSettings>(storage, 'appSettings');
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
    showCompletedGoals: false,
    showArchivedGoals: false,
    seasonFlow: null,
    coachHandoff: null,
    selectedCoachThreadId: null,
  });
});

describe('Settings modal', () => {
  it('opens from the rail settings button and closes with Escape', async () => {
    renderSettings();
    await screen.findByRole('region', { name: 'Calendar' });
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    const dialog = await screen.findByRole('dialog', { name: 'Settings' });
    expect(within(dialog).getByRole('heading', { name: 'General settings' })).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Settings' })).not.toBeInTheDocument());
  });

  it('hides the Desktop app tab on the web build', async () => {
    renderSettings({ platform: 'web' });
    await screen.findByRole('region', { name: 'Calendar' });
    const dialog = await openTab('general');
    expect(within(dialog).queryByRole('button', { name: 'Desktop app' })).not.toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'General' })).toBeInTheDocument();
  });

  it('saves general settings, profile, sidebar, goals and focus toggles', async () => {
    const { storage } = renderSettings();
    await screen.findByRole('region', { name: 'Calendar' });
    const dialog = await openTab('general');

    fireEvent.change(within(dialog).getByLabelText('Display name'), { target: { value: 'Jerrison' } });
    fireEvent.change(within(dialog).getByLabelText('Email'), { target: { value: 'jerrison@example.test' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save profile' }));
    expect(await screen.findByText('Profile saved')).toBeInTheDocument();
    await waitFor(async () => {
      const settings = await appSettingsIn(storage);
      expect(settings.profile).toEqual({ displayName: 'Jerrison', email: 'jerrison@example.test' });
    });
    expect(within(screen.getByRole('navigation', { name: 'Main' })).getByText('Jerrison')).toBeInTheDocument();

    fireEvent.change(within(dialog).getByLabelText('Go to sleep at'), { target: { value: '22:30' } });
    fireEvent.change(within(dialog).getByLabelText('Wake up at'), { target: { value: '06:30' } });
    await waitFor(async () => {
      const settings = (await list<CalendarSettings>(storage, 'settings'))[0];
      expect(settings?.sleepWindDownMinutes).toBe(22 * 60 + 30);
      expect(settings?.sleepWakeUpMinutes).toBe(6 * 60 + 30);
    });

    fireEvent.change(within(dialog).getByLabelText('Timezone'), { target: { value: 'America/New_York' } });
    fireEvent.change(within(dialog).getByLabelText('Week starts'), { target: { value: 'sunday' } });
    await waitFor(async () => {
      const settings = await appSettingsIn(storage);
      expect(settings.time.timezone).toBe('America/New_York');
      expect(settings.time.weekStartsOn).toBe('sunday');
    });

    fireEvent.change(within(dialog).getByLabelText('Clock'), { target: { value: '12h' } });
    await waitFor(async () => {
      const settings = (await list<CalendarSettings>(storage, 'settings'))[0];
      expect(settings?.timeFormat).toBe('12h');
    });

    fireEvent.click(within(dialog).getByRole('switch', { name: 'Calendar imports' }));
    fireEvent.click(within(dialog).getByRole('switch', { name: 'Assign goals automatically' }));
    await waitFor(async () => {
      const settings = await appSettingsIn(storage);
      expect(settings.time.treatAllImportsAsEvents).toBe(true);
      expect(settings.time.autoAssignGoals).toBe(false);
    });

    fireEvent.click(within(dialog).getByRole('switch', { name: 'Update block times after focus' }));
    await waitFor(async () => {
      const settings = (await list<FocusSettings>(storage, 'focusSettings'))[0];
      expect(settings?.updateBlockTimes).toBe(false);
    });

    fireEvent.click(within(dialog).getByRole('switch', { name: 'Tasks shortcut' }));
    await waitFor(async () => expect((await appSettingsIn(storage)).sidebarTasksShortcut).toBe(false));
    await waitFor(() =>
      expect(within(screen.getByRole('navigation', { name: 'Main' })).queryByRole('button', { name: 'Tasks' })).not.toBeInTheDocument(),
    );

    fireEvent.click(within(dialog).getByRole('switch', { name: 'Show completed goals' }));
    fireEvent.click(within(dialog).getByRole('switch', { name: 'Show archived goals' }));
    expect(useUiStore.getState().showCompletedGoals).toBe(true);
    expect(useUiStore.getState().showArchivedGoals).toBe(true);
  });

  it('edits the season manifesto and opens restart season', async () => {
    const { storage } = renderSettings();
    await screen.findByRole('region', { name: 'Calendar' });
    const dialog = await openTab('general');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Edit' }));
    const manifestoDialog = await screen.findByRole('dialog', { name: 'Edit manifesto' });
    fireEvent.change(within(manifestoDialog).getByLabelText('Manifesto'), { target: { value: 'Protect the mornings.' } });
    fireEvent.change(within(manifestoDialog).getByLabelText('Manifesto signer'), { target: { value: 'Jerrison' } });
    fireEvent.click(within(manifestoDialog).getByRole('button', { name: 'Save manifesto' }));
    expect(await screen.findByText('Manifesto updated')).toBeInTheDocument();
    await waitFor(async () => {
      const season = (await list<Season>(storage, 'seasons'))[0];
      expect(season?.manifesto).toBe('Protect the mornings.');
      expect(season?.manifestoSignerName).toBe('Jerrison');
    });

    fireEvent.click(within(dialog).getByRole('button', { name: 'Restart season' }));
    await waitFor(() => expect(useUiStore.getState().seasonFlow).toBe('restart'));
    expect(useUiStore.getState().settingsOpen).toBe(false);
  });

  it('clears the local profile and starts fresh', async () => {
    const { storage } = renderSettings();
    await screen.findByRole('region', { name: 'Calendar' });
    const dialog = await openTab('general');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete local profile' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Clear profile' }));
    expect(await screen.findByText('Local profile cleared')).toBeInTheDocument();
    await waitFor(async () => expect((await appSettingsIn(storage)).profile.displayName).toBe('Friend'));

    fireEvent.click(within(dialog).getByRole('button', { name: 'Start fresh' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Start fresh' }));
    expect(await screen.findByRole('dialog', { name: 'Welcome to Superfocus' })).toBeInTheDocument();
    await waitFor(async () => {
      const settings = await appSettingsIn(storage);
      expect(settings.onboarding.completedAt).toBeNull();
      expect(settings.onboarding.sampleDataChoice).toBe('fresh');
    });
    expect(await list<Task>(storage, 'tasks')).toHaveLength(0);
  });

  it('removes the hosts block when starting fresh in the desktop app', async () => {
    const removeHosts = vi.fn(async () => ({ applied: false, hostsFilePath: '/tmp/hosts' }));
    const bridge = createTestBridge({ blocking: { removeHosts } as unknown as BlockingBridge });
    renderSettings({ bridge });
    await screen.findByRole('region', { name: 'Calendar' });
    const dialog = await openTab('general');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Start fresh' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Start fresh' }));
    await waitFor(() => expect(removeHosts).toHaveBeenCalled());
    expect(await screen.findByRole('dialog', { name: 'Welcome to Superfocus' })).toBeInTheDocument();
  });

  it('exports and imports all data as JSON', async () => {
    const writeExport = vi.fn(async (fileName: string) => ({ path: `/tmp/exports/${fileName}` }));
    const bridge = createTestBridge({ writeExport });
    const { storage } = renderSettings({ bridge });
    await screen.findByRole('region', { name: 'Calendar' });
    await waitFor(() => expect(screen.getByTestId('focus-score-card')).toHaveTextContent(/tasks completed/));
    const dialog = await openTab('general');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Export JSON' }));
    await waitFor(() => expect(writeExport).toHaveBeenCalledTimes(1));
    const [fileName, contents] = writeExport.mock.calls[0] as unknown as [string, string];
    expect(fileName).toMatch(/^superfocus-data-\d{4}-\d{2}-\d{2}\.json$/);
    const parsed = JSON.parse(contents) as { format: string; collections: Record<string, unknown[]> };
    expect(parsed.format).toBe('superfocus-clone-export');
    expect(parsed.collections.tasks?.length).toBeGreaterThan(0);
    expect(await screen.findByText(/Exported your data to \/tmp\/exports\//)).toBeInTheDocument();

    const backupStorage = new MemoryStorageAdapter();
    seedCompletedOnboarding(backupStorage);
    await seedSampleData(createLocalStore(backupStorage), toDateKey(new Date()));
    const backup = serializeDataExport(await exportAllData(createLocalStore(backupStorage)));
    const file = new File([backup], 'backup.json', { type: 'application/json' });
    fireEvent.change(within(dialog).getByLabelText('Import data file'), { target: { files: [file] } });
    const replaceDialog = await screen.findByRole('dialog', { name: 'Replace all data' });
    fireEvent.click(within(replaceDialog).getByRole('button', { name: 'Replace data' }));
    expect(await screen.findByText(/Imported \d+ items from backup\.json/)).toBeInTheDocument();
    await waitFor(async () => expect((await list<Season>(storage, 'seasons')).length).toBe(1));
  });

  it('manages coach language, syncs, memory and provider', async () => {
    const { storage } = renderSettings();
    await screen.findByRole('region', { name: 'Calendar' });
    const dialog = await openTab('coach');
    expect(within(dialog).getByRole('heading', { name: 'Coach' })).toBeInTheDocument();

    fireEvent.change(within(dialog).getByLabelText('Coach language'), { target: { value: 'es' } });
    expect(await screen.findByText('Coach language saved')).toBeInTheDocument();
    await waitFor(async () => expect((await appSettingsIn(storage)).coach.language).toBe('es'));

    await within(dialog).findByText('Daily sync');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Edit Daily sync' }));
    fireEvent.change(within(dialog).getByLabelText('Sync time'), { target: { value: '08:30' } });
    fireEvent.change(within(dialog).getByLabelText('Sync instructions'), { target: { value: 'Keep it short.' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save sync' }));
    expect(await screen.findByText('Daily sync saved')).toBeInTheDocument();
    await waitFor(async () => {
      const syncs = await list<CoachSync>(storage, 'coachSyncs');
      const daily = syncs.find((sync) => sync.kind === 'daily');
      expect(daily?.time).toBe('08:30');
      expect(daily?.instructions).toBe('Keep it short.');
    });

    fireEvent.click(within(dialog).getByRole('button', { name: 'New sync' }));
    fireEvent.change(within(dialog).getByLabelText('Sync name'), { target: { value: 'Evening check-in' } });
    fireEvent.change(within(dialog).getByLabelText('Sync time'), { target: { value: '18:00' } });
    fireEvent.change(within(dialog).getByLabelText('Sync instructions'), { target: { value: 'Wrap up the day.' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save sync' }));
    expect(await screen.findByText('Added Evening check-in')).toBeInTheDocument();
    await waitFor(async () => {
      const syncs = await list<CoachSync>(storage, 'coachSyncs');
      expect(syncs.some((sync) => sync.name === 'Evening check-in' && sync.time === '18:00')).toBe(true);
    });

    fireEvent.click(within(dialog).getByRole('switch', { name: 'Enable Evening check-in' }));
    await waitFor(async () => {
      const syncs = await list<CoachSync>(storage, 'coachSyncs');
      expect(syncs.find((sync) => sync.name === 'Evening check-in')?.enabled).toBe(false);
    });

    fireEvent.click(within(dialog).getByRole('button', { name: 'Edit Evening check-in' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));
    expect(await screen.findByText('Sync deleted')).toBeInTheDocument();
    await waitFor(async () => {
      const syncs = await list<CoachSync>(storage, 'coachSyncs');
      expect(syncs.some((sync) => sync.name === 'Evening check-in')).toBe(false);
    });

    fireEvent.click(within(dialog).getByRole('button', { name: 'Manage memory' }));
    fireEvent.change(within(dialog).getByLabelText('New memory'), { target: { value: 'I like deep work blocks' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add memory' }));
    expect(await screen.findByText('Added to coach memory')).toBeInTheDocument();
    const memoryInput = await within(dialog).findByLabelText('Memory entry');
    expect(memoryInput).toHaveValue('I like deep work blocks');
    fireEvent.change(memoryInput, { target: { value: 'I love deep work blocks' } });
    fireEvent.blur(memoryInput);
    await waitFor(async () => {
      const memory = await list<CoachMemoryEntry>(storage, 'coachMemory');
      expect(memory[0]?.text).toBe('I love deep work blocks');
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete memory I love deep work blocks' }));
    expect(await screen.findByText('Removed from coach memory')).toBeInTheDocument();
    await waitFor(async () => expect(await list<CoachMemoryEntry>(storage, 'coachMemory')).toHaveLength(0));

    fireEvent.click(within(dialog).getByRole('button', { name: 'Answer more questions' }));
    fireEvent.change(within(dialog).getByLabelText('When do you focus best?'), { target: { value: 'Early morning' } });
    fireEvent.click(within(dialog).getAllByRole('button', { name: 'Save answer' })[0] as HTMLElement);
    expect(await screen.findByText('Answer saved')).toBeInTheDocument();
    await waitFor(async () => {
      const memory = await list<CoachMemoryEntry>(storage, 'coachMemory');
      expect(memory[0]).toMatchObject({ questionKey: 'focusTime', text: 'Early morning' });
    });

    fireEvent.click(within(dialog).getByRole('button', { name: /OpenAI-compatible/ }));
    await within(dialog).findByLabelText('Provider base URL');
    fireEvent.change(within(dialog).getByLabelText('Provider base URL'), { target: { value: 'https://provider.example/v1' } });
    fireEvent.change(within(dialog).getByLabelText('Provider model'), { target: { value: 'demo-model' } });
    fireEvent.change(within(dialog).getByLabelText('Provider API key'), { target: { value: 'local-demo-token' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save provider' }));
    expect(await screen.findByText('Provider settings saved')).toBeInTheDocument();
    await waitFor(async () => {
      const settings = await appSettingsIn(storage);
      expect(settings.coach.provider).toMatchObject({
        mode: 'openai-compatible',
        baseUrl: 'https://provider.example/v1',
        model: 'demo-model',
        apiKey: 'local-demo-token',
      });
    });

    fireEvent.click(within(dialog).getByRole('button', { name: /^Local rules/ }));
    expect(await screen.findByText('Using local rules — works offline')).toBeInTheDocument();
    await waitFor(async () => expect((await appSettingsIn(storage)).coach.provider.mode).toBe('local'));
  });

  it('imports tasks from a pasted list and a CSV file', async () => {
    const { storage } = renderSettings();
    await screen.findByRole('region', { name: 'Calendar' });
    const dialog = await openTab('import-tasks');
    expect(within(dialog).getByRole('heading', { name: 'Import tasks' })).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: /Todoist/ }));
    expect(within(dialog).getByText('Todoist needs an account connection')).toBeInTheDocument();
    expect(within(dialog).getByText(/no server, login or OAuth/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Paste a list' }));

    fireEvent.change(within(dialog).getByLabelText('Paste tasks'), {
      target: { value: 'Call the bank tomorrow\nBacktest PMT strategy v4 for 90 min by friday' },
    });
    const importButtons = within(dialog).getAllByRole('button', { name: 'Import tasks' });
    fireEvent.click(importButtons.find((button) => button.getAttribute('aria-current') !== 'page') as HTMLElement);
    expect(await screen.findByText('Imported 2 tasks')).toBeInTheDocument();
    expect(within(dialog).getByRole('status')).toHaveTextContent('Imported 2 tasks.');
    await waitFor(async () => {
      const tasks = await list<Task>(storage, 'tasks');
      expect(tasks.some((task) => task.title === 'Call the bank')).toBe(true);
      expect(tasks.some((task) => task.title === 'Backtest PMT strategy v4' && task.estimatedMinutes === 90)).toBe(true);
      const settings = await appSettingsIn(storage);
      expect(settings.lastTaskImport).toMatchObject({ source: 'Pasted list', count: 2 });
    });
    expect(within(dialog).getByText(/Last import: 2 tasks from Pasted list/)).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: /CSV file/ }));
    expect(within(dialog).getByText('Match your columns')).toBeInTheDocument();
    const csv = 'title,notes,estimate,deadline,goal\nWrite report,Quarterly notes,90,2026-12-30,Inbox\n';
    const file = new File([csv], 'tasks.csv', { type: 'text/csv' });
    fireEvent.change(within(dialog).getByLabelText('Task CSV file'), { target: { files: [file] } });
    expect(await screen.findByText('Imported 1 task')).toBeInTheDocument();
    await waitFor(async () => {
      const tasks = await list<Task>(storage, 'tasks');
      const report = tasks.find((task) => task.title === 'Write report');
      expect(report).toMatchObject({ notes: 'Quarterly notes', estimatedMinutes: 90, deadline: '2026-12-30' });
    });
  });

  it('updates desktop reminders, floating timer, Reality Tracking and launch at login', async () => {
    const setOpenAtLogin = vi.fn(async (enabled: boolean) => ({ openAtLogin: enabled }));
    const bridge = createTestBridge({
      getAppInfo: vi.fn(async () => ({
        platform: 'darwin',
        version: '0.1.0',
        openAtLogin: false,
        screenPermission: 'granted',
        accessibilityPermission: true,
        shortcutsRegistered: { newTask: true, newJournalEntry: true, askCoach: true, toggleWidget: true, showMain: false },
      })),
      setOpenAtLogin,
    });
    const { storage } = renderSettings({ bridge });
    await screen.findByRole('region', { name: 'Calendar' });
    const dialog = await openTab('desktop');
    expect(within(dialog).getByRole('heading', { name: 'Desktop app' })).toBeInTheDocument();
    expect(await within(dialog).findByText('Screen Recording: Granted · Accessibility: Granted')).toBeInTheDocument();
    expect(within(dialog).getByText("Couldn't register — in use by another app")).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('switch', { name: 'Remind me before blocks start' }));
    await waitFor(async () => {
      const settings = (await list<ReminderSettings>(storage, 'reminderSettings'))[0];
      expect(settings?.enabled).toBe(false);
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'When it starts' }));
    await waitFor(async () => {
      const settings = (await list<ReminderSettings>(storage, 'reminderSettings'))[0];
      expect(settings?.leadSeconds).toBe(0);
    });
    fireEvent.click(within(dialog).getByRole('button', { name: '2 min before' }));
    await waitFor(async () => {
      const settings = (await list<ReminderSettings>(storage, 'reminderSettings'))[0];
      expect(settings?.leadSeconds).toBe(120);
    });

    fireEvent.click(within(dialog).getByRole('switch', { name: 'Show when focus starts' }));
    fireEvent.click(within(dialog).getByRole('switch', { name: 'Minimise to bubble' }));
    await waitFor(async () => {
      const settings = (await list<FocusSettings>(storage, 'focusSettings'))[0];
      expect(settings?.autoShowWidget).toBe(false);
      expect(settings?.widgetMini).toBe(false);
    });

    fireEvent.click(within(dialog).getByRole('switch', { name: 'Track what you work on during focus' }));
    expect(await screen.findByText('Reality Tracking turned on')).toBeInTheDocument();
    await waitFor(async () => {
      const settings = (await list<ToolkitSettings>(storage, 'toolkitSettings'))[0];
      expect(settings?.extensions.realityTracking).toBe(true);
    });

    fireEvent.click(within(dialog).getByRole('switch', { name: 'Open at login' }));
    expect(await screen.findByText('Superfocus will open at login')).toBeInTheDocument();
    expect(setOpenAtLogin).toHaveBeenCalledWith(true);
    await waitFor(async () => expect((await appSettingsIn(storage)).desktop.openAtLogin).toBe(true));
  });

  it('records, conflicts, cancels and resets keyboard shortcuts', async () => {
    const setShortcuts = vi.fn(async (shortcuts: Record<string, string>) => {
      const registered: Record<string, boolean> = {};
      for (const key of Object.keys(shortcuts)) registered[key] = true;
      return registered;
    });
    const bridge = createTestBridge({ setShortcuts });
    const { storage } = renderSettings({ bridge });
    await screen.findByRole('region', { name: 'Calendar' });
    const dialog = await openTab('desktop');
    await within(dialog).findByText('Keyboard shortcuts');

    expect(within(dialog).getByText('⇧⌘A')).toBeInTheDocument();
    fireEvent.click(within(dialog).getAllByRole('button', { name: 'Change shortcut' })[0] as HTMLElement);
    expect(within(dialog).getByText('Press keys… (Esc to cancel)')).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'k', metaKey: true, shiftKey: true });
    expect(await screen.findByText('Shortcut updated to ⇧⌘K')).toBeInTheDocument();
    await waitFor(async () => {
      const settings = await appSettingsIn(storage);
      expect(settings.desktop.shortcuts.newTask).toBe('Command+Shift+K');
    });
    expect(setShortcuts).toHaveBeenCalledWith({ newTask: 'Command+Shift+K' });
    expect(within(dialog).getByText('⇧⌘K')).toBeInTheDocument();

    fireEvent.click(within(dialog).getAllByRole('button', { name: 'Change shortcut' })[1] as HTMLElement);
    fireEvent.keyDown(window, { key: 'k', metaKey: true, shiftKey: true });
    expect(await screen.findByText('Already used by New task')).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(within(dialog).queryByText('Press keys… (Esc to cancel)')).not.toBeInTheDocument());

    fireEvent.click(within(dialog).getByRole('button', { name: 'Reset shortcuts' }));
    expect(await screen.findByText('Shortcuts reset to defaults')).toBeInTheDocument();
    await waitFor(async () => expect((await appSettingsIn(storage)).desktop.shortcuts).toEqual({}));
    expect(setShortcuts).toHaveBeenLastCalledWith({});
    expect(within(dialog).getByText('⇧⌘A')).toBeInTheDocument();
  });

  it('formats and records shortcuts for Windows', async () => {
    const setShortcuts = vi.fn(async (shortcuts: Record<string, string>) => {
      const registered: Record<string, boolean> = {};
      for (const key of Object.keys(shortcuts)) registered[key] = true;
      return registered;
    });
    const bridge = createTestBridge({ platform: 'win32', setShortcuts });
    const { storage } = renderSettings({ platform: 'win32', bridge });
    await screen.findByRole('region', { name: 'Calendar' });
    const dialog = await openTab('desktop');
    await within(dialog).findByText('Keyboard shortcuts');

    expect(within(dialog).getByText('Ctrl+Shift+A')).toBeInTheDocument();
    expect(within(dialog).getByText('Alt+Shift+C')).toBeInTheDocument();
    expect(within(dialog).getByText('A small card in the top right and in the system tray')).toBeInTheDocument();
    expect(
      within(dialog).getByText('Uses screen capture on Windows; no extra permissions needed.'),
    ).toBeInTheDocument();
    expect(within(dialog).getByText('No extra permissions needed on Windows.')).toBeInTheDocument();

    fireEvent.click(within(dialog).getAllByRole('button', { name: 'Change shortcut' })[0] as HTMLElement);
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true, shiftKey: true });
    expect(await screen.findByText('Shortcut updated to Ctrl+Shift+K')).toBeInTheDocument();
    await waitFor(async () => {
      const settings = await appSettingsIn(storage);
      expect(settings.desktop.shortcuts.newTask).toBe('CommandOrControl+Shift+K');
    });
    expect(setShortcuts).toHaveBeenCalledWith({ newTask: 'CommandOrControl+Shift+K' });
    expect(within(dialog).getByText('Ctrl+Shift+K')).toBeInTheDocument();
  });

  it('shows download apps, referral and legal tabs', async () => {
    const openExternal = vi.fn(async () => undefined);
    const bridge = createTestBridge({ openExternal });
    const { storage } = renderSettings({ bridge });
    await screen.findByRole('region', { name: 'Calendar' });

    const dialog = await openTab('download-apps');
    expect(within(dialog).getByRole('heading', { name: 'Download apps' })).toBeInTheDocument();
    for (const name of ['Superfocus for Mac', 'Superfocus for Windows', 'Superfocus for iPhone', 'Superfocus for Android']) {
      expect(within(dialog).getByText(name)).toBeInTheDocument();
    }
    fireEvent.click(within(dialog).getAllByRole('button', { name: 'Build info' })[0] as HTMLElement);
    expect(await screen.findByText('macOS builds are tracked in GTD-275.')).toBeInTheDocument();
    expect(within(dialog).getByText('Running desktop version darwin')).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Refer a friend' }));
    expect(within(dialog).getByText('No referral program in the local-first clone.')).toBeInTheDocument();
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    fireEvent.change(within(dialog).getByLabelText('Invite note'), { target: { value: 'Try Superfocus' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Copy invite note' }));
    expect(await screen.findByText('Invite note copied')).toBeInTheDocument();
    expect(writeText).toHaveBeenCalledWith('Try Superfocus');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Legal' }));
    expect(within(dialog).getByRole('heading', { name: 'Legal & privacy' })).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('switch', { name: 'Product analytics' }));
    fireEvent.click(within(dialog).getByRole('switch', { name: 'Usage data and ads' }));
    await waitFor(async () => {
      const settings = await appSettingsIn(storage);
      expect(settings.privacy).toEqual({ productAnalytics: true, usageDataAndAds: true });
    });

    fireEvent.click(within(dialog).getByRole('button', { name: 'Privacy policy' }));
    const privacy = await screen.findByRole('dialog', { name: 'Privacy policy' });
    expect(within(privacy).getByText(/Everything you write stays in the local store/)).toBeInTheDocument();
    fireEvent.click(within(privacy).getByRole('button', { name: 'Open superfocus.me' }));
    expect(openExternal).toHaveBeenCalledWith('https://www.superfocus.me/privacy');
    fireEvent.click(within(privacy).getByRole('button', { name: 'Close' }));

    fireEvent.click(within(dialog).getByRole('button', { name: 'Terms of service' }));
    const terms = await screen.findByRole('dialog', { name: 'Terms of service' });
    expect(within(terms).getByText(/private, local-first copy of Superfocus/)).toBeInTheDocument();
    fireEvent.click(within(terms).getByRole('button', { name: 'Open superfocus.me' }));
    expect(openExternal).toHaveBeenCalledWith('https://www.superfocus.me/terms');
    fireEvent.click(within(terms).getByRole('button', { name: 'Close' }));
  });

  it('opens help resources and closes the modal', async () => {
    renderSettings();
    await screen.findByRole('region', { name: 'Calendar' });
    const dialog = await openTab('general');

    fireEvent.click(within(dialog).getByRole('button', { name: "What's new" }));
    const whatsNew = await screen.findByRole('dialog', { name: "What's new" });
    expect(within(whatsNew).getByText(/Journal, Coach, Toolkit, Settings and onboarding are here/)).toBeInTheDocument();
    fireEvent.click(within(whatsNew).getByRole('button', { name: 'Close' }));

    fireEvent.click(within(dialog).getByRole('button', { name: 'Product docs' }));
    const docs = await screen.findByRole('dialog', { name: 'Product docs' });
    expect(within(docs).getByText(/built around seasons, goals/)).toBeInTheDocument();
    fireEvent.click(within(docs).getByRole('button', { name: 'Close' }));

    fireEvent.click(within(dialog).getByRole('button', { name: 'Watch tutorial' }));
    await waitFor(() => expect(useUiStore.getState().walkthroughActive).toBe(true));
    expect(useUiStore.getState().settingsOpen).toBe(false);
    act(() => useUiStore.getState().stopWalkthrough());

    const reopened = await openTab('general');
    fireEvent.click(within(reopened).getByRole('button', { name: 'Close settings' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Settings' })).not.toBeInTheDocument());
  });

  it('keeps unsaved provider fields when another coach setting changes', async () => {
    renderSettings();
    await screen.findByRole('region', { name: 'Calendar' });
    const dialog = await openTab('coach');
    fireEvent.click(within(dialog).getByRole('button', { name: /OpenAI-compatible/ }));
    await within(dialog).findByLabelText('Provider base URL');
    fireEvent.change(within(dialog).getByLabelText('Provider base URL'), { target: { value: 'https://draft.example/v1' } });
    fireEvent.change(within(dialog).getByLabelText('Provider model'), { target: { value: 'draft-model' } });
    fireEvent.change(within(dialog).getByLabelText('Coach language'), { target: { value: 'fr' } });
    await screen.findByText('Coach language saved');
    expect(within(dialog).getByLabelText('Provider base URL')).toHaveValue('https://draft.example/v1');
    expect(within(dialog).getByLabelText('Provider model')).toHaveValue('draft-model');
  });

  it('keeps an unsaved profile name when another general setting changes', async () => {
    const { storage } = renderSettings();
    await screen.findByRole('region', { name: 'Calendar' });
    const dialog = await openTab('general');
    fireEvent.change(within(dialog).getByLabelText('Display name'), { target: { value: 'Draft Name' } });
    fireEvent.click(within(dialog).getByRole('switch', { name: 'Tasks shortcut' }));
    await waitFor(async () => expect((await appSettingsIn(storage)).sidebarTasksShortcut).toBe(false));
    expect(within(dialog).getByLabelText('Display name')).toHaveValue('Draft Name');
  });

  it('cancels a data import without replacing anything', async () => {
    const { storage } = renderSettings();
    await screen.findByRole('region', { name: 'Calendar' });
    const dialog = await openTab('general');
    const backup = serializeDataExport(await exportAllData(createLocalStore(new MemoryStorageAdapter())));
    const file = new File([backup], 'empty.json', { type: 'application/json' });
    fireEvent.change(within(dialog).getByLabelText('Import data file'), { target: { files: [file] } });
    const replaceDialog = await screen.findByRole('dialog', { name: 'Replace all data' });
    fireEvent.click(within(replaceDialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Replace all data' })).not.toBeInTheDocument());
    expect(await list<Season>(storage, 'seasons')).toHaveLength(1);
  });

  it('creates a weekly custom sync and validates a cleared time', async () => {
    const { storage } = renderSettings();
    await screen.findByRole('region', { name: 'Calendar' });
    const dialog = await openTab('coach');
    await within(dialog).findByText('Daily sync');
    fireEvent.click(within(dialog).getByRole('button', { name: 'New sync' }));
    fireEvent.change(within(dialog).getByLabelText('Sync type'), { target: { value: 'weekly' } });
    fireEvent.change(within(dialog).getByLabelText('Sync name'), { target: { value: 'Friday review' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save sync' }));
    await waitFor(async () => {
      const syncs = await list<CoachSync>(storage, 'coachSyncs');
      expect(syncs.find((sync) => sync.name === 'Friday review')?.kind).toBe('weekly');
    });

    fireEvent.click(within(dialog).getByRole('button', { name: 'Edit Daily sync' }));
    fireEvent.change(within(dialog).getByLabelText('Sync time'), { target: { value: '' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save sync' }));
    expect(await screen.findByText('Pick a time for this sync.')).toBeInTheDocument();
  });

  it('ignores an empty sleep time', async () => {
    const { storage } = renderSettings();
    await screen.findByRole('region', { name: 'Calendar' });
    const dialog = await openTab('general');
    const before = (await list<CalendarSettings>(storage, 'settings'))[0]?.sleepWindDownMinutes;
    fireEvent.change(within(dialog).getByLabelText('Go to sleep at'), { target: { value: '' } });
    await waitFor(async () => {
      const settings = (await list<CalendarSettings>(storage, 'settings'))[0];
      expect(settings?.sleepWindDownMinutes).toBe(before);
    });
  });
});
