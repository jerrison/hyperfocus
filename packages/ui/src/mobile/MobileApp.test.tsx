import { createMemoryHistory } from '@tanstack/react-router';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MemoryStorageAdapter,
  defaultAppSettings,
  toDateKey,
  type AppSettings,
  type Block,
  type JournalEntry,
  type MobileIntent,
  type MobileSettings,
  type Task,
} from '@superfocus/core';
import { App } from '../App';
import { createAppRouter } from '../router';
import { useUiStore } from '../state/uiStore';
import { seedCompletedOnboarding } from '../test/helpers';
import { resetNativeForTests } from './native';

type NativeCall = { name: string; arg?: unknown };

interface FakeNativeOptions {
  launchIntent?: unknown;
  apps?: { packageName: string; label: string }[];
  status?: Partial<Record<'accessibility' | 'overlay' | 'notifications' | 'exactAlarm' | 'microphone' | 'camera' | 'batteryUnrestricted', boolean>>;
}

function installFakeNative(options: FakeNativeOptions = {}) {
  const calls: NativeCall[] = [];
  const listeners = new Map<string, Set<(data: unknown) => void>>();
  const status = {
    accessibility: true,
    overlay: true,
    notifications: true,
    exactAlarm: true,
    microphone: true,
    camera: true,
    batteryUnrestricted: false,
    ...options.status,
  };
  let launchIntent = (options.launchIntent as MobileIntent | null | undefined) ?? null;
  const plugin = {
    getStatus: vi.fn(async () => status),
    openSettings: vi.fn(async (arg: unknown) => {
      calls.push({ name: 'openSettings', arg });
    }),
    requestPermissions: vi.fn(async (arg: unknown) => {
      calls.push({ name: 'requestPermissions', arg });
      return status;
    }),
    getInstalledApps: vi.fn(async () => options.apps ?? [
      { packageName: 'com.instagram.android', label: 'Instagram' },
      { packageName: 'com.google.android.youtube', label: 'YouTube' },
    ]),
    setBlockingConfig: vi.fn(async (arg: unknown) => {
      calls.push({ name: 'setBlockingConfig', arg });
    }),
    updateWidgets: vi.fn(async (arg: unknown) => {
      calls.push({ name: 'updateWidgets', arg });
    }),
    scheduleReminders: vi.fn(async (arg: unknown) => {
      calls.push({ name: 'scheduleReminders', arg });
    }),
    getLaunchIntent: vi.fn(async () => {
      const intent = launchIntent;
      launchIntent = null;
      return intent;
    }),
    vibrate: vi.fn(async () => undefined),
    speechAvailable: vi.fn(async () => ({ available: true })),
    startSpeech: vi.fn(async () => undefined),
    stopSpeech: vi.fn(async () => undefined),
    addListener: vi.fn(async (event: string, listener: (data: unknown) => void) => {
      const set = listeners.get(event) ?? new Set();
      set.add(listener);
      listeners.set(event, set);
      return {
        remove: async () => {
          set.delete(listener);
        },
      };
    }),
  };
  (window as unknown as { Capacitor?: unknown }).Capacitor = { Plugins: { SuperfocusNative: plugin } };
  return {
    plugin,
    calls,
    setLaunchIntent(intent: MobileIntent | null) {
      launchIntent = intent;
    },
    emit(event: string, data: unknown) {
      for (const listener of listeners.get(event) ?? []) listener(data);
    },
  };
}

function renderMobile(options: { storage?: MemoryStorageAdapter; seeded?: boolean } = {}) {
  const storage = options.storage ?? new MemoryStorageAdapter();
  if (options.seeded !== false) seedCompletedOnboarding(storage);
  const router = createAppRouter({ history: createMemoryHistory({ initialEntries: ['/'] }) });
  render(<App router={router} storage={storage} environment={{ platform: 'android' }} />);
  return { storage, router };
}

type TestCollection = 'tasks' | 'journalEntries' | 'blocks' | 'mobileSettings' | 'appSettings' | 'goals';

async function listCollection<T>(storage: MemoryStorageAdapter, collection: TestCollection): Promise<T[]> {
  return (await storage.list(collection)) as unknown as T[];
}

async function openTab(name: 'Calendar' | 'Tasks' | 'Coach' | 'Journal' | 'Stats') {
  fireEvent.click(within(screen.getByRole('navigation', { name: 'Primary' })).getByRole('button', { name }));
}

beforeEach(() => {
  useUiStore.setState({
    theme: 'light',
    view: 'day',
    currentDate: toDateKey(new Date()),
    selectedBlockId: null,
    selectedOccurrenceDate: null,
    selectedTaskId: null,
    journalHighlightId: null,
    selectedCoachThreadId: null,
  });
  document.documentElement.classList.remove('dark');
  document.documentElement.removeAttribute('data-theme');
  resetNativeForTests();
  delete (window as unknown as { Capacitor?: unknown }).Capacitor;
});

afterEach(() => {
  resetNativeForTests();
  delete (window as unknown as { Capacitor?: unknown }).Capacitor;
});

describe('Mobile companion shell', () => {
  it('shows onboarding on a fresh install and enters the companion shell after choosing start fresh', async () => {
    installFakeNative();
    const { storage } = renderMobile({ seeded: false });

    expect(await screen.findByRole('heading', { name: 'Make the most of your time.' })).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Primary' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Start fresh/ }));
    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Ada Lovelace' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));

    expect(await screen.findByRole('navigation', { name: 'Primary' })).toBeInTheDocument();
    expect(await screen.findByRole('region', { name: 'Calendar' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open settings' })).toHaveTextContent('AL');

    const settings = (await storage.get('appSettings', 'app')) as AppSettings;
    expect(settings.profile.displayName).toBe('Ada Lovelace');
    expect(settings.onboarding.completedAt).not.toBeNull();
    expect(settings.onboarding.sampleDataChoice).toBe('fresh');
    const goals = await listCollection<{ name: string; kind: string }>(storage, 'goals');
    expect(goals.some((goal) => goal.kind === 'inbox' && goal.name === 'Inbox')).toBe(true);
  });

  it('renders the five-tab companion shell and switches calendar views including 3 days', async () => {
    installFakeNative();
    renderMobile();

    expect(await screen.findByRole('region', { name: 'Calendar' })).toBeInTheDocument();
    const nav = screen.getByRole('navigation', { name: 'Primary' });
    for (const label of ['Calendar', 'Tasks', 'Coach', 'Journal', 'Stats']) {
      expect(within(nav).getByRole('button', { name: label })).toBeInTheDocument();
    }
    expect(within(nav).getByRole('button', { name: 'Calendar' })).toHaveAttribute('aria-current', 'page');
    expect(screen.queryByRole('navigation', { name: 'Main' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Calendar view' }));
    fireEvent.click(screen.getByRole('menuitemradio', { name: '3 Days' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Calendar view' })).toHaveTextContent('3 Days'));

    fireEvent.click(screen.getByRole('button', { name: 'Calendar view' }));
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Week' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Calendar view' })).toHaveTextContent('Week'));

    fireEvent.click(screen.getByRole('button', { name: 'Calendar view' }));
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Month' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Calendar view' })).toHaveTextContent('Month'));
    expect(screen.getByRole('button', { name: new RegExp(`^${toDateKey(new Date())},`) })).toBeInTheDocument();
  });

  it('adds a task from quick add and shows it in Tasks and the Stack', async () => {
    installFakeNative();
    const { storage } = renderMobile();
    await screen.findByRole('region', { name: 'Calendar' });

    fireEvent.click(screen.getByRole('button', { name: 'Quick add' }));
    const sheet = await screen.findByTestId('quick-add-sheet');
    fireEvent.change(within(sheet).getByLabelText('Task title'), { target: { value: 'Write mobile tests' } });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Add task' }));

    await waitFor(() => expect(screen.queryByTestId('quick-add-sheet')).not.toBeInTheDocument());
    const tasks = await listCollection<Task>(storage, 'tasks');
    const created = tasks.find((task) => task.title === 'Write mobile tests');
    expect(created).toBeDefined();
    expect(created?.plannedFor).toBe(toDateKey(new Date()));

    await openTab('Tasks');
    expect(await screen.findByRole('region', { name: 'My tasks' })).toBeInTheDocument();
    expect(screen.getAllByText('Write mobile tests').length).toBeGreaterThan(0);
    expect(screen.getByRole('region', { name: "Today's Stack" })).toBeInTheDocument();
  });

  it('opens a block, starts focus, pauses, resumes and completes with a summary', async () => {
    installFakeNative();
    renderMobile();
    await screen.findByRole('region', { name: 'Calendar' });

    const blockButtons = await screen.findAllByRole('button', { name: /^lunch,/ });
    fireEvent.click(blockButtons[0] as HTMLElement);
    const sheet = await screen.findByTestId('block-detail-sheet');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Start focus' }));

    const overlay = await screen.findByTestId('overlay-focus');
    expect(within(overlay).getByRole('region', { name: 'Focus session' })).toBeInTheDocument();
    expect(within(overlay).getByLabelText('Focus clock')).toBeInTheDocument();

    fireEvent.click(within(overlay).getByRole('button', { name: 'Pause' }));
    await waitFor(() => expect(within(overlay).getByRole('button', { name: 'Resume' })).toBeInTheDocument());

    fireEvent.click(within(overlay).getByRole('button', { name: 'Resume' }));
    await waitFor(() => expect(within(overlay).getByRole('button', { name: 'Pause' })).toBeInTheDocument());

    fireEvent.click(within(overlay).getByRole('button', { name: 'Complete' }));
    expect(await screen.findByRole('dialog', { name: 'Focus session complete' })).toBeInTheDocument();
  });

  it('sends a coach message and shows a local reply', async () => {
    installFakeNative();
    renderMobile();
    await screen.findByRole('region', { name: 'Calendar' });

    await openTab('Coach');
    expect(await screen.findByRole('region', { name: 'Coach' })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Talk to your coach'), { target: { value: 'What should I do first?' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }));

    expect(await screen.findByText(/Start with/)).toBeInTheDocument();
    expect(screen.getByText('What should I do first?')).toBeInTheDocument();
  });

  it('adds a journal quick note and saves a composer entry with a photo', async () => {
    installFakeNative();
    const { storage } = renderMobile();
    await screen.findByRole('region', { name: 'Calendar' });

    await openTab('Journal');
    expect(await screen.findByRole('region', { name: 'Journal' })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Quick note'), { target: { value: 'Quick reflection from the phone' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(await screen.findByText('Quick reflection from the phone')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'New journal entry' }));
    const dialog = await screen.findByRole('dialog', { name: 'New entry' });
    fireEvent.change(within(dialog).getByLabelText('Journal entry body'), { target: { value: 'Photo from the walk' } });
    const file = new File(['fake-image-bytes'], 'walk.png', { type: 'image/png' });
    fireEvent.change(within(dialog).getByLabelText('Add photo'), { target: { files: [file] } });
    await waitFor(() => expect(within(dialog).getByAltText('walk.png')).toBeInTheDocument());
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save entry' }));

    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'New entry' })).not.toBeInTheDocument());
    const entries = await listCollection<JournalEntry>(storage, 'journalEntries');
    const saved = entries.find((entry) => entry.body === 'Photo from the walk');
    expect(saved?.attachments).toHaveLength(1);
    expect(saved?.attachments[0]?.kind).toBe('photo');
    expect(await screen.findByText('Photo from the walk')).toBeInTheDocument();
  });

  it('parses a brain dump into drafts and adds them as tasks', async () => {
    installFakeNative();
    const { storage } = renderMobile();
    await screen.findByRole('region', { name: 'Calendar' });
    const before = (await listCollection<Task>(storage, 'tasks')).length;

    fireEvent.click(screen.getByRole('button', { name: 'Quick add' }));
    const sheet = await screen.findByTestId('quick-add-sheet');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Brain dump instead' }));

    const overlay = await screen.findByTestId('overlay-braindump');
    fireEvent.change(within(overlay).getByLabelText('Brain dump text'), {
      target: { value: 'two hours on the brand guidelines tomorrow morning\ncall Mom on Sunday' },
    });

    const drafts = await within(overlay).findByRole('list', { name: 'Brain dump drafts' });
    expect(within(drafts).getAllByRole('listitem').length).toBeGreaterThanOrEqual(2);
    const addButton = within(overlay).getByRole('button', { name: /Add \d+ tasks?/ });
    fireEvent.click(addButton);

    await waitFor(async () => {
      const after = await listCollection<Task>(storage, 'tasks');
      expect(after.length).toBeGreaterThan(before);
    });
    const after = await listCollection<Task>(storage, 'tasks');
    expect(after.some((task) => /brand guidelines/i.test(task.title))).toBe(true);
  });

  it('saves a photo-only brain dump to Journal and retries without duplicating tasks or entries', async () => {
    installFakeNative();
    const base = new MemoryStorageAdapter();
    let failJournal = false;
    const storage = {
      get: (collection: Parameters<MemoryStorageAdapter['get']>[0], id: string) => base.get(collection, id),
      put: async (collection: Parameters<MemoryStorageAdapter['put']>[0], id: string, value: unknown) => {
        if (collection === 'journalEntries' && failJournal) {
          failJournal = false;
          throw new Error('QuotaExceededError');
        }
        return base.put(collection, id, value);
      },
      delete: (collection: Parameters<MemoryStorageAdapter['delete']>[0], id: string) => base.delete(collection, id),
      list: (collection: Parameters<MemoryStorageAdapter['list']>[0]) => base.list(collection),
      clear: (collection: Parameters<MemoryStorageAdapter['clear']>[0]) => base.clear(collection),
    } as unknown as MemoryStorageAdapter;
    renderMobile({ storage });
    await screen.findByRole('region', { name: 'Calendar' });
    const baselineEntries = (await listCollection(storage, 'journalEntries')).length;
    const baselineTasks = (await listCollection(storage, 'tasks')).length;

    fireEvent.click(screen.getByRole('button', { name: 'Quick add' }));
    const sheet = await screen.findByTestId('quick-add-sheet');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Brain dump instead' }));
    const overlay = await screen.findByTestId('overlay-braindump');
    fireEvent.change(within(overlay).getByLabelText('Brain dump photo'), {
      target: { files: [new File(['photo-bytes'], 'whiteboard.png', { type: 'image/png' })] },
    });
    await within(overlay).findByAltText('whiteboard.png');
    const saveButton = within(overlay).getByRole('button', { name: 'Save to Journal' });
    expect(saveButton).toBeEnabled();
    failJournal = true;
    fireEvent.click(saveButton);
    await waitFor(() => expect(failJournal).toBe(false));
    expect(await listCollection(storage, 'journalEntries')).toHaveLength(baselineEntries);
    expect(await listCollection(storage, 'tasks')).toHaveLength(baselineTasks);

    fireEvent.click(within(overlay).getByRole('button', { name: 'Save to Journal' }));
    await waitFor(async () => expect(await listCollection(storage, 'journalEntries')).toHaveLength(baselineEntries + 1));
    await waitFor(() => expect(screen.queryByTestId('overlay-braindump')).not.toBeInTheDocument());
    const entries = await listCollection<JournalEntry>(storage, 'journalEntries');
    expect(entries.some((entry) => entry.attachments[0]?.name === 'whiteboard.png')).toBe(true);
    expect(await listCollection(storage, 'tasks')).toHaveLength(baselineTasks);
  });

  it('retries a brain dump with text and a photo without duplicating the journal entry or tasks', async () => {
    installFakeNative();
    const base = new MemoryStorageAdapter();
    let failTasks = false;
    const storage = {
      get: (collection: Parameters<MemoryStorageAdapter['get']>[0], id: string) => base.get(collection, id),
      put: async (collection: Parameters<MemoryStorageAdapter['put']>[0], id: string, value: unknown) => {
        if (collection === 'tasks' && failTasks) {
          failTasks = false;
          throw new Error('QuotaExceededError');
        }
        return base.put(collection, id, value);
      },
      delete: (collection: Parameters<MemoryStorageAdapter['delete']>[0], id: string) => base.delete(collection, id),
      list: (collection: Parameters<MemoryStorageAdapter['list']>[0]) => base.list(collection),
      clear: (collection: Parameters<MemoryStorageAdapter['clear']>[0]) => base.clear(collection),
    } as unknown as MemoryStorageAdapter;
    renderMobile({ storage });
    await screen.findByRole('region', { name: 'Calendar' });
    const baselineEntries = (await listCollection(storage, 'journalEntries')).length;
    const baselineTasks = (await listCollection(storage, 'tasks')).length;

    fireEvent.click(screen.getByRole('button', { name: 'Quick add' }));
    const sheet = await screen.findByTestId('quick-add-sheet');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Brain dump instead' }));
    const overlay = await screen.findByTestId('overlay-braindump');
    fireEvent.change(within(overlay).getByLabelText('Brain dump text'), { target: { value: 'Call the bank on Friday' } });
    fireEvent.change(within(overlay).getByLabelText('Brain dump photo'), {
      target: { files: [new File(['photo-bytes'], 'note.png', { type: 'image/png' })] },
    });
    await within(overlay).findByAltText('note.png');
    await within(overlay).findByRole('list', { name: 'Brain dump drafts' });
    failTasks = true;
    fireEvent.click(within(overlay).getByRole('button', { name: 'Add 1 task' }));
    await waitFor(() => expect(failTasks).toBe(false));
    expect(await listCollection(storage, 'journalEntries')).toHaveLength(baselineEntries + 1);
    expect(await listCollection(storage, 'tasks')).toHaveLength(baselineTasks);

    fireEvent.click(within(overlay).getByRole('button', { name: 'Remove image' }));
    await waitFor(() => expect(within(overlay).queryByAltText('note.png')).not.toBeInTheDocument());
    fireEvent.click(within(overlay).getByRole('button', { name: 'Add 1 task' }));
    await waitFor(() => expect(screen.queryByTestId('overlay-braindump')).not.toBeInTheDocument());
    const entries = await listCollection<JournalEntry>(storage, 'journalEntries');
    expect(entries).toHaveLength(baselineEntries + 1);
    expect(entries.find((entry) => entry.title === 'Brain dump')?.attachments).toEqual([]);
    expect(await listCollection(storage, 'tasks')).toHaveLength(baselineTasks + 1);
  });

  it('opens brain dump with shared text from a share intent', async () => {
    installFakeNative({ launchIntent: { action: 'share', text: 'Buy milk\nCall the dentist' } });
    renderMobile();

    const overlay = await screen.findByTestId('overlay-braindump');
    const textarea = within(overlay).getByLabelText('Brain dump text') as HTMLTextAreaElement;
    await waitFor(() => expect(textarea.value).toContain('Buy milk'));
    expect(textarea.value).toContain('Call the dentist');
  });

  it('shows stats metrics and switches periods', async () => {
    installFakeNative();
    renderMobile();
    await screen.findByRole('region', { name: 'Calendar' });

    await openTab('Stats');
    expect(await screen.findByRole('region', { name: 'Stats' })).toBeInTheDocument();
    expect(screen.getByText('Focused time')).toBeInTheDocument();
    expect(screen.getByText('Focus score')).toBeInTheDocument();
    expect(screen.getByText('Where time went')).toBeInTheDocument();
    expect(screen.getByText('Focus by day')).toBeInTheDocument();
    expect(screen.getByText(/^This week ·/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Today' }));
    await waitFor(() => expect(screen.getByText(/^Today ·/)).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'Month' }));
    await waitFor(() => expect(screen.getByText(/^This month ·/)).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'Season' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Season' })).toHaveAttribute('aria-pressed', 'true'));
    expect(screen.queryByText(/^This week ·/)).not.toBeInTheDocument();
  });

  it('configures app blocking with permissions, installed apps and mode', async () => {
    const native = installFakeNative();
    const { storage } = renderMobile();
    await screen.findByRole('region', { name: 'Calendar' });

    fireEvent.click(screen.getByRole('button', { name: 'Open settings' }));
    const settingsOverlay = await screen.findByTestId('overlay-settings');
    fireEvent.click(within(settingsOverlay).getByRole('button', { name: /App blocking/ }));

    const overlay = await screen.findByTestId('overlay-blocking');
    expect(within(overlay).getByRole('region', { name: 'App blocking' })).toBeInTheDocument();
    expect(await within(overlay).findByRole('checkbox', { name: 'Instagram' })).toBeInTheDocument();
    expect(within(overlay).getByRole('checkbox', { name: 'YouTube' })).toBeInTheDocument();

    fireEvent.click(within(overlay).getByRole('switch', { name: 'Block distracting apps during focus' }));
    fireEvent.click(within(overlay).getByRole('checkbox', { name: 'Instagram' }));

    await waitFor(async () => {
      const settings = (await storage.get('mobileSettings', 'mobile')) as MobileSettings;
      expect(settings.blocking.enabled).toBe(true);
      expect(settings.blocking.apps.map((app) => app.packageName)).toEqual(['com.instagram.android']);
    });

    await waitFor(() => {
      const configCall = [...native.calls].reverse().find((call) => call.name === 'setBlockingConfig');
      expect(configCall?.arg).toMatchObject({ enabled: true, mode: 'block', packages: ['com.instagram.android'] });
    });

    fireEvent.click(within(overlay).getByRole('button', { name: 'Allow only selected apps' }));
    await waitFor(async () => {
      const settings = (await storage.get('mobileSettings', 'mobile')) as MobileSettings;
      expect(settings.blocking.mode).toBe('allow');
    });

    fireEvent.click(within(overlay).getByRole('button', { name: 'Open Accessibility service settings' }));
    expect(native.plugin.openSettings).toHaveBeenCalledWith({ target: 'accessibility' });
    fireEvent.click(within(overlay).getByRole('button', { name: 'Open Exact reminders settings' }));
    expect(native.plugin.openSettings).toHaveBeenCalledWith({ target: 'exactAlarm' });

    fireEvent.click(within(overlay).getByRole('button', { name: 'Request' }));
    await waitFor(() =>
      expect(native.plugin.requestPermissions).toHaveBeenCalledWith({ notifications: true, microphone: true, camera: true }),
    );

    fireEvent.click(within(overlay).getByRole('button', { name: 'Back' }));
    expect(await screen.findByTestId('overlay-settings')).toBeInTheDocument();
  });

  it('keeps rapid app selections when saving blocking settings', async () => {
    installFakeNative();
    const { storage } = renderMobile();
    await screen.findByRole('region', { name: 'Calendar' });

    fireEvent.click(screen.getByRole('button', { name: 'Open settings' }));
    const settingsOverlay = await screen.findByTestId('overlay-settings');
    fireEvent.click(within(settingsOverlay).getByRole('button', { name: /App blocking/ }));
    const overlay = await screen.findByTestId('overlay-blocking');
    const instagram = await within(overlay).findByRole('checkbox', { name: 'Instagram' });
    const youtube = within(overlay).getByRole('checkbox', { name: 'YouTube' });
    fireEvent.click(instagram);
    fireEvent.click(youtube);

    await waitFor(async () => {
      const settings = (await storage.get('mobileSettings', 'mobile')) as MobileSettings;
      expect(settings.blocking.apps.map((app) => app.packageName).sort()).toEqual([
        'com.google.android.youtube',
        'com.instagram.android',
      ]);
    });
  });

  it('updates profile, theme, reminder lead time and widgets in settings', async () => {
    const native = installFakeNative();
    const { storage } = renderMobile();
    await screen.findByRole('region', { name: 'Calendar' });

    fireEvent.click(screen.getByRole('button', { name: 'Open settings' }));
    const overlay = await screen.findByTestId('overlay-settings');

    const nameInput = within(overlay).getByLabelText('Display name');
    fireEvent.change(nameInput, { target: { value: 'Grace Hopper' } });
    fireEvent.blur(nameInput);
    await waitFor(async () => {
      const settings = (await storage.get('appSettings', 'app')) as AppSettings;
      expect(settings.profile.displayName).toBe('Grace Hopper');
    });

    fireEvent.click(within(overlay).getByRole('button', { name: 'Dark' }));
    await waitFor(() => expect(document.documentElement).toHaveClass('dark'));

    fireEvent.change(within(overlay).getByLabelText('Reminder lead time'), { target: { value: '300' } });
    await waitFor(async () => {
      const settings = (await storage.get('mobileSettings', 'mobile')) as MobileSettings;
      expect(settings.notifications.leadSeconds).toBe(300);
    });

    fireEvent.click(within(overlay).getByRole('switch', { name: 'Home-screen widgets' }));
    await waitFor(async () => {
      const settings = (await storage.get('mobileSettings', 'mobile')) as MobileSettings;
      expect(settings.widgets.enabled).toBe(false);
    });
    await waitFor(() => {
      const call = [...native.calls].reverse().find((item) => item.name === 'updateWidgets');
      expect((call?.arg as { snapshot?: { enabled?: boolean } } | undefined)?.snapshot?.enabled).toBe(false);
    });

    fireEvent.click(within(overlay).getByRole('button', { name: 'Close settings' }));
    await waitFor(() => expect(screen.queryByTestId('overlay-settings')).not.toBeInTheDocument());
  });

  it('syncs widgets, reminders and blocking config to native and handles a habit intent', async () => {
    const native = installFakeNative();
    const { storage } = renderMobile();
    await screen.findByRole('region', { name: 'Calendar' });

    await waitFor(() => expect(native.plugin.scheduleReminders).toHaveBeenCalled());
    await waitFor(() => expect(native.plugin.setBlockingConfig).toHaveBeenCalled());
    await waitFor(() => {
      const snapshots = native.plugin.updateWidgets.mock.calls.map(
        (call) => (call[0] as { snapshot: { todayKey: string; schedule: { items: unknown[] } } }).snapshot,
      );
      expect(snapshots.some((snapshot) => snapshot.schedule.items.length > 0)).toBe(true);
    });
    const snapshots = native.plugin.updateWidgets.mock.calls.map(
      (call) => (call[0] as { snapshot: { todayKey: string; schedule: { items: unknown[] } } }).snapshot,
    );
    const populated = snapshots.find((snapshot) => snapshot.schedule.items.length > 0);
    expect(populated?.todayKey).toBe(toDateKey(new Date()));

    const tasks = await listCollection<Task>(storage, 'tasks');
    const habit = tasks.find((task) => task.isHabit);
    expect(habit).toBeDefined();
    const todayKey = toDateKey(new Date());
    expect(habit?.completionDates ?? []).not.toContain(todayKey);

    native.setLaunchIntent({ action: 'toggleHabit', taskId: habit?.id });
    native.emit('intent', {});
    await waitFor(async () => {
      const updated = (await listCollection<Task>(storage, 'tasks')).find((task) => task.id === habit?.id);
      expect(updated?.completionDates ?? []).toContain(todayKey);
    });
  });

  it('handles pause and end focus intents from the blocking overlay and break rhythm presets', async () => {
    const native = installFakeNative();
    renderMobile();
    await screen.findByRole('region', { name: 'Calendar' });

    await openTab('Tasks');
    await screen.findByRole('region', { name: 'My tasks' });
    fireEvent.click(screen.getByRole('button', { name: 'Start focus on Plan date night' }));
    const overlay = await screen.findByTestId('overlay-focus');
    expect(within(overlay).getByRole('region', { name: 'Focus session' })).toBeInTheDocument();

    native.setLaunchIntent({ url: 'superfocus://focus/pause' });
    native.emit('intent', {});
    await waitFor(() => expect(within(overlay).getByRole('button', { name: 'Resume' })).toBeInTheDocument());

    native.setLaunchIntent({ url: 'superfocus://focus/end' });
    native.emit('intent', {});
    expect(await screen.findByRole('dialog', { name: 'Focus session complete' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));

    fireEvent.click(within(overlay).getByRole('button', { name: 'Back' }));
    await waitFor(() => expect(screen.queryByTestId('overlay-focus')).not.toBeInTheDocument());

    native.setLaunchIntent({ action: 'openTab', tab: 'focus' });
    native.emit('intent', {});
    const startOverlay = await screen.findByTestId('overlay-focus');
    expect(within(startOverlay).getByRole('region', { name: 'Start focus' })).toBeInTheDocument();
    fireEvent.click(within(startOverlay).getByRole('button', { name: '25/5' }));
    await waitFor(() => expect(within(startOverlay).getByRole('button', { name: '25/5' })).toHaveAttribute('aria-pressed', 'true'));
  });

  it('opens a single focus overlay for a block deep link and closes it with one Back', async () => {
    const native = installFakeNative();
    const { storage } = renderMobile();
    await screen.findByRole('region', { name: 'Calendar' });
    const blocks = await listCollection<Block>(storage, 'blocks');
    const block = blocks.find((item) => !item.isAllDay && item.type !== 'protected');
    expect(block).toBeDefined();

    native.setLaunchIntent({ url: `superfocus://focus/${block?.id}` });
    native.emit('intent', {});
    const overlay = await screen.findByTestId('overlay-focus');
    await waitFor(() => expect(within(overlay).getByRole('region', { name: 'Focus session' })).toBeInTheDocument());
    fireEvent.click(within(overlay).getByRole('button', { name: 'Back' }));
    await waitFor(() => expect(screen.queryByTestId('overlay-focus')).not.toBeInTheDocument());
  });

  it('keeps the desktop shell at desktop widths on the web platform', async () => {
    const storage = new MemoryStorageAdapter();
    seedCompletedOnboarding(storage);
    const router = createAppRouter({ history: createMemoryHistory({ initialEntries: ['/'] }) });
    render(<App router={router} storage={storage} environment={{ platform: 'web' }} />);
    expect(await screen.findByRole('navigation', { name: 'Main' })).toBeInTheDocument();
    expect(screen.queryByTestId('mobile-app')).not.toBeInTheDocument();
  });
});

describe('Mobile companion native defaults', () => {
  it('falls back to the web native bridge when no Capacitor plugin is present', async () => {
    const storage = new MemoryStorageAdapter();
    seedCompletedOnboarding(storage);
    const router = createAppRouter({ history: createMemoryHistory({ initialEntries: ['/'] }) });
    render(<App router={router} storage={storage} environment={{ platform: 'android' }} />);
    expect(await screen.findByRole('region', { name: 'Calendar' })).toBeInTheDocument();
    expect(await screen.findByRole('navigation', { name: 'Primary' })).toBeInTheDocument();
  });
});

describe('Mobile companion sample data', () => {
  it('renders sample blocks and tasks from the seeded store', async () => {
    installFakeNative();
    const storage = new MemoryStorageAdapter();
    seedCompletedOnboarding(storage);
    const router = createAppRouter({ history: createMemoryHistory({ initialEntries: ['/'] }) });
    render(<App router={router} storage={storage} environment={{ platform: 'android' }} />);
    await screen.findByRole('region', { name: 'Calendar' });
    const blocks = await listCollection<Block>(storage, 'blocks');
    expect(blocks.length).toBeGreaterThan(0);
    expect((await listCollection<Task>(storage, 'tasks')).length).toBeGreaterThan(0);
    expect(defaultAppSettings.onboarding.completedAt).toBeNull();
  });
});
