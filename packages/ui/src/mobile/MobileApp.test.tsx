import { createMemoryHistory } from '@tanstack/react-router';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MemoryStorageAdapter,
  defaultAppSettings,
  createLocalStore,
  createWeeklyReport,
  exportAllData,
  ingestReport,
  mobileReportUrl,
  saveCoachProviderSettings,
  saveMobileSettings,
  serializeDataExport,
  toDateKey,
  type AppSettings,
  type Block,
  type Goal,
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
  platform?: 'ios' | 'android';
  status?: Partial<
    Record<
      | 'accessibility'
      | 'overlay'
      | 'notifications'
      | 'exactAlarm'
      | 'microphone'
      | 'camera'
      | 'batteryUnrestricted'
      | 'screenTime'
      | 'screenTimeAvailable',
      boolean
    >
  >;
  grantNotifications?: boolean;
  grantScreenTime?: boolean;
  ocrText?: string;
  ocrAvailable?: boolean;
  ocrFail?: boolean;
  pickerResult?: { apps: number; categories: number; webDomains: number; available: boolean; authorized: boolean };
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
    screenTime: false,
    screenTimeAvailable: false,
    ...options.status,
  };
  let launchIntent = (options.launchIntent as MobileIntent | null | undefined) ?? null;
  const pickerResult = options.pickerResult ?? { apps: 2, categories: 1, webDomains: 0, available: true, authorized: true };
  const plugin = {
    getStatus: vi.fn(async () => status),
    openSettings: vi.fn(async (arg: unknown) => {
      calls.push({ name: 'openSettings', arg });
    }),
    requestPermissions: vi.fn(async (arg: unknown) => {
      calls.push({ name: 'requestPermissions', arg });
      if (options.grantNotifications && (arg as { notifications?: boolean } | undefined)?.notifications) {
        status.notifications = true;
      }
      if (options.grantScreenTime && (arg as { screenTime?: boolean } | undefined)?.screenTime) {
        status.screenTime = true;
      }
      return status;
    }),
    getInstalledApps: vi.fn(async () => options.apps ?? [
      { packageName: 'com.instagram.android', label: 'Instagram' },
      { packageName: 'com.google.android.youtube', label: 'YouTube' },
    ]),
    getBlockingSelection: vi.fn(async () => ({
      apps: 0,
      categories: 0,
      webDomains: 0,
      available: status.screenTimeAvailable,
      authorized: status.screenTime,
    })),
    presentAppPicker: vi.fn(async () => {
      calls.push({ name: 'presentAppPicker' });
      return pickerResult;
    }),
    clearBlockingSelection: vi.fn(async () => {
      calls.push({ name: 'clearBlockingSelection' });
    }),
    setBlockingConfig: vi.fn(async (arg: unknown) => {
      calls.push({ name: 'setBlockingConfig', arg });
    }),
    updateWidgets: vi.fn(async (arg: unknown) => {
      calls.push({ name: 'updateWidgets', arg });
    }),
    updateLiveActivity: vi.fn(async (arg: unknown) => {
      calls.push({ name: 'updateLiveActivity', arg });
    }),
    scheduleReminders: vi.fn(async (arg: unknown) => {
      calls.push({ name: 'scheduleReminders', arg });
    }),
    scheduleReportNotifications: vi.fn(async (arg: unknown) => {
      calls.push({ name: 'scheduleReportNotifications', arg });
    }),
    getLaunchIntent: vi.fn(async () => {
      const intent = launchIntent;
      launchIntent = null;
      return intent;
    }),
    vibrate: vi.fn(async () => undefined),
    exitApp: vi.fn(async () => undefined),
    getAppInfo: vi.fn(async () => ({ versionName: '1.2.3', versionCode: 42 })),
    setSystemBars: vi.fn(async (arg: unknown) => {
      calls.push({ name: 'setSystemBars', arg });
    }),
    saveExportFile: vi.fn(async (arg: { fileName: string; content: string }) => {
      calls.push({ name: 'saveExportFile', arg });
      return { path: `Downloads/Superfocus/${arg.fileName}` };
    }),
    recognizeText: vi.fn(async (arg: { dataUrl: string }) => {
      calls.push({ name: 'recognizeText', arg });
      if (options.ocrFail) throw new Error('OCR failed');
      return { text: options.ocrText ?? '', available: options.ocrAvailable ?? true };
    }),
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
  (window as unknown as { Capacitor?: unknown }).Capacitor = {
    getPlatform: () => options.platform ?? 'android',
    isNativePlatform: () => true,
    Plugins: { SuperfocusNative: plugin },
  };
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

function renderMobile(options: { storage?: MemoryStorageAdapter; seeded?: boolean; platform?: 'ios' | 'android' } = {}) {
  const storage = options.storage ?? new MemoryStorageAdapter();
  if (options.seeded !== false) seedCompletedOnboarding(storage);
  const router = createAppRouter({ history: createMemoryHistory({ initialEntries: ['/'] }) });
  render(<App router={router} storage={storage} environment={{ platform: options.platform ?? 'android' }} />);
  return { storage, router };
}

type TestCollection = 'tasks' | 'journalEntries' | 'blocks' | 'mobileSettings' | 'appSettings' | 'goals';

async function listCollection<T>(storage: MemoryStorageAdapter, collection: TestCollection): Promise<T[]> {
  return (await storage.list(collection)) as unknown as T[];
}

async function openTab(name: 'Calendar' | 'Tasks' | 'Coach' | 'Journal' | 'Stats') {
  fireEvent.click(within(screen.getByRole('navigation', { name: 'Primary' })).getByRole('button', { name }));
}

function mockMatchMedia(initialDark: boolean) {
  let matches = initialDark;
  const listeners = new Set<(event: MediaQueryListEvent) => void>();
  const query = {
    get matches() {
      return matches;
    },
    media: '(prefers-color-scheme: dark)',
    onchange: null,
    addEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) => listeners.add(listener),
    removeEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) => listeners.delete(listener),
    addListener: (listener: (event: MediaQueryListEvent) => void) => listeners.add(listener),
    removeListener: (listener: (event: MediaQueryListEvent) => void) => listeners.delete(listener),
    dispatchEvent: () => true,
  };
  window.matchMedia = vi.fn((media: string) =>
    media.includes('prefers-color-scheme') ? (query as unknown as MediaQueryList) : ({ ...query, matches: false } as unknown as MediaQueryList),
  );
  return {
    setDark(value: boolean) {
      matches = value;
      for (const listener of listeners) listener({ matches: value } as MediaQueryListEvent);
    },
  };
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
  delete (window as unknown as { matchMedia?: unknown }).matchMedia;
  vi.unstubAllGlobals();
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

  it('keeps mobile coach replies local even when a provider is configured in the shared store', async () => {
    installFakeNative();
    const storage = new MemoryStorageAdapter();
    seedCompletedOnboarding(storage, 'fresh');
    const store = createLocalStore(storage);
    await saveCoachProviderSettings(store, {
      mode: 'openai-compatible',
      baseUrl: 'https://provider.test/v1',
      model: 'coach-model',
      apiKey: 'test-key',
    });
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ choices: [{ message: { content: 'From the model' } }] }), { status: 200 }),
    );
    vi.stubGlobal('fetch', fetchMock);
    renderMobile({ storage, seeded: false });
    await screen.findByRole('region', { name: 'Calendar' });

    await openTab('Coach');
    expect(await screen.findByRole('region', { name: 'Coach' })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Talk to your coach'), { target: { value: 'What should I do first?' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }));

    expect(await screen.findByText(/Nothing is scheduled or waiting today/)).toBeInTheDocument();
    expect(screen.queryByText('From the model')).not.toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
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

  it('highlights parsed spans in the brain dump transcript and edits drafts with chips', async () => {
    installFakeNative();
    renderMobile();
    await screen.findByRole('region', { name: 'Calendar' });

    fireEvent.click(screen.getByRole('button', { name: 'Quick add' }));
    const sheet = await screen.findByTestId('quick-add-sheet');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Brain dump instead' }));
    const overlay = await screen.findByTestId('overlay-braindump');
    fireEvent.change(within(overlay).getByLabelText('Brain dump text'), {
      target: { value: 'Call the plumber tomorrow for 30m' },
    });

    const drafts = await within(overlay).findByRole('list', { name: 'Brain dump drafts' });
    const highlights = within(overlay).getByTestId('brain-dump-highlights');
    await waitFor(() => expect(highlights.querySelector('[data-highlight-kind="title"]')?.textContent).toBe('Call the plumber'));
    expect(highlights.querySelector('[data-highlight-kind="date"]')?.textContent).toBe('tomorrow');
    expect(highlights.querySelector('[data-highlight-kind="duration"]')?.textContent).toBe('for 30m');

    const estimateChip = within(drafts).getByRole('button', { name: 'Draft estimate: 30m' });
    fireEvent.click(estimateChip);
    const estimateGroup = within(drafts).getByRole('group', { name: 'Edit draft estimate' });
    expect(within(estimateGroup).getByRole('button', { name: '30m' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(within(estimateGroup).getByRole('button', { name: '1h' }));
    expect(within(drafts).getByRole('button', { name: 'Draft estimate: 1h' })).toBeInTheDocument();
    expect(within(drafts).queryByRole('group', { name: 'Edit draft estimate' })).not.toBeInTheDocument();

    fireEvent.click(within(drafts).getByRole('button', { name: 'Draft deadline: Tomorrow' }));
    const deadlineGroup = within(drafts).getByRole('group', { name: 'Edit draft deadline' });
    fireEvent.click(within(deadlineGroup).getByRole('button', { name: 'Next week' }));
    expect(within(drafts).queryByRole('button', { name: 'Draft deadline: Tomorrow' })).not.toBeInTheDocument();
    fireEvent.click(within(drafts).getByRole('button', { name: /^Draft deadline:/ }));
    fireEvent.click(within(within(drafts).getByRole('group', { name: 'Edit draft deadline' })).getByRole('button', { name: 'No deadline' }));
    expect(within(drafts).getByRole('button', { name: 'Draft deadline: None' })).toBeInTheDocument();

    fireEvent.click(within(drafts).getByRole('button', { name: /^Draft goal:/ }));
    const goalGroup = within(drafts).getByRole('group', { name: 'Choose draft goal' });
    fireEvent.click(within(goalGroup).getByRole('button', { name: 'No goal' }));
    expect(within(drafts).getByRole('button', { name: 'Draft goal: No goal' })).toBeInTheDocument();
  });

  it('reads text from a brain dump photo with OCR and adds tasks from it', async () => {
    const native = installFakeNative({ ocrText: 'Call the plumber tomorrow for 30m' });
    const { storage } = renderMobile();
    await screen.findByRole('region', { name: 'Calendar' });

    fireEvent.click(screen.getByRole('button', { name: 'Quick add' }));
    const sheet = await screen.findByTestId('quick-add-sheet');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Brain dump instead' }));
    const overlay = await screen.findByTestId('overlay-braindump');
    fireEvent.change(within(overlay).getByLabelText('Brain dump screenshot'), {
      target: { files: [new File(['screenshot-bytes'], 'screenshot.png', { type: 'image/png' })] },
    });

    expect(await within(overlay).findByText('Text added from the image. Edit it above before adding tasks.')).toBeInTheDocument();
    expect(within(overlay).getByLabelText('Brain dump text')).toHaveValue('Call the plumber tomorrow for 30m');
    expect(within(overlay).getByAltText('screenshot.png')).toBeInTheDocument();
    expect(native.calls.filter((call) => call.name === 'recognizeText')).toHaveLength(1);
    expect((native.calls.find((call) => call.name === 'recognizeText')?.arg as { dataUrl: string }).dataUrl).toMatch(
      /^data:image\/png;base64,/,
    );

    const drafts = await within(overlay).findByRole('list', { name: 'Brain dump drafts' });
    expect(within(drafts).getAllByRole('listitem')).toHaveLength(1);
    const highlights = within(overlay).getByTestId('brain-dump-highlights');
    await waitFor(() => expect(highlights.querySelector('[data-highlight-kind="title"]')?.textContent).toBe('Call the plumber'));
    fireEvent.click(within(drafts).getByRole('button', { name: 'Draft estimate: 30m' }));
    fireEvent.click(within(within(drafts).getByRole('group', { name: 'Edit draft estimate' })).getByRole('button', { name: '1h' }));
    fireEvent.click(within(drafts).getByRole('button', { name: /^Draft deadline:/ }));
    fireEvent.click(within(within(drafts).getByRole('group', { name: 'Edit draft deadline' })).getByRole('button', { name: 'Today' }));
    fireEvent.click(within(overlay).getByRole('button', { name: 'Add 1 task' }));

    await waitFor(() => expect(screen.queryByTestId('overlay-braindump')).not.toBeInTheDocument());
    const tasks = await listCollection<Task>(storage, 'tasks');
    const created = tasks.find((task) => task.title === 'Call the plumber');
    expect(created).toMatchObject({ estimatedMinutes: 60, deadline: toDateKey(new Date()) });
  });

  it('appends OCR text to existing brain dump text', async () => {
    installFakeNative({ ocrText: 'Call the bank on Friday' });
    renderMobile();
    await screen.findByRole('region', { name: 'Calendar' });

    fireEvent.click(screen.getByRole('button', { name: 'Quick add' }));
    const sheet = await screen.findByTestId('quick-add-sheet');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Brain dump instead' }));
    const overlay = await screen.findByTestId('overlay-braindump');
    fireEvent.change(within(overlay).getByLabelText('Brain dump text'), { target: { value: 'Email Sam' } });
    fireEvent.change(within(overlay).getByLabelText('Brain dump photo'), {
      target: { files: [new File(['photo-bytes'], 'note.png', { type: 'image/png' })] },
    });

    await waitFor(() =>
      expect(within(overlay).getByLabelText('Brain dump text')).toHaveValue('Email Sam\nCall the bank on Friday'),
    );
    const drafts = await within(overlay).findByRole('list', { name: 'Brain dump drafts' });
    await waitFor(() => expect(within(drafts).getAllByRole('listitem')).toHaveLength(2));
  });

  it('explains when an image has no text or OCR is unavailable, and keeps the photo', async () => {
    installFakeNative({ ocrText: '' });
    const { storage } = renderMobile();
    await screen.findByRole('region', { name: 'Calendar' });

    fireEvent.click(screen.getByRole('button', { name: 'Quick add' }));
    const sheet = await screen.findByTestId('quick-add-sheet');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Brain dump instead' }));
    const overlay = await screen.findByTestId('overlay-braindump');
    fireEvent.change(within(overlay).getByLabelText('Brain dump photo'), {
      target: { files: [new File(['photo-bytes'], 'whiteboard.png', { type: 'image/png' })] },
    });

    expect(
      await within(overlay).findByText('No text found in that image. It will be saved with your Journal entry.'),
    ).toBeInTheDocument();
    expect(within(overlay).getByAltText('whiteboard.png')).toBeInTheDocument();
    fireEvent.click(within(overlay).getByRole('button', { name: 'Save to Journal' }));
    await waitFor(async () => {
      const entries = await listCollection<JournalEntry>(storage, 'journalEntries');
      expect(entries.some((entry) => entry.attachments[0]?.name === 'whiteboard.png')).toBe(true);
    });
  });

  it('says when text recognition is unavailable or fails', async () => {
    installFakeNative({ ocrAvailable: false });
    renderMobile();
    await screen.findByRole('region', { name: 'Calendar' });
    fireEvent.click(screen.getByRole('button', { name: 'Quick add' }));
    const sheet = await screen.findByTestId('quick-add-sheet');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Brain dump instead' }));
    let overlay = await screen.findByTestId('overlay-braindump');
    fireEvent.change(within(overlay).getByLabelText('Brain dump photo'), {
      target: { files: [new File(['photo-bytes'], 'a.png', { type: 'image/png' })] },
    });
    expect(
      await within(overlay).findByText("Text recognition isn't available here. The image will be saved with your Journal entry."),
    ).toBeInTheDocument();
    fireEvent.click(within(overlay).getByRole('button', { name: 'Close brain dump' }));
    await waitFor(() => expect(screen.queryByTestId('overlay-braindump')).not.toBeInTheDocument());

    installFakeNative({ ocrFail: true });
    fireEvent.click(screen.getByRole('button', { name: 'Quick add' }));
    fireEvent.click(within(await screen.findByTestId('quick-add-sheet')).getByRole('button', { name: 'Brain dump instead' }));
    overlay = await screen.findByTestId('overlay-braindump');
    fireEvent.change(within(overlay).getByLabelText('Brain dump photo'), {
      target: { files: [new File(['photo-bytes'], 'b.png', { type: 'image/png' })] },
    });
    expect(
      await within(overlay).findByText("Couldn't read text from that image. It will be saved with your Journal entry."),
    ).toBeInTheDocument();
  });

  it('retries OCR when the same image is removed and added again after a failure', async () => {
    const fake = installFakeNative({ ocrFail: true });
    renderMobile();
    await screen.findByRole('region', { name: 'Calendar' });
    fireEvent.click(screen.getByRole('button', { name: 'Quick add' }));
    const sheet = await screen.findByTestId('quick-add-sheet');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Brain dump instead' }));
    const overlay = await screen.findByTestId('overlay-braindump');
    const file = new File(['photo-bytes'], 'a.png', { type: 'image/png' });
    fireEvent.change(within(overlay).getByLabelText('Brain dump photo'), { target: { files: [file] } });
    expect(
      await within(overlay).findByText("Couldn't read text from that image. It will be saved with your Journal entry."),
    ).toBeInTheDocument();
    fireEvent.click(within(overlay).getByRole('button', { name: 'Remove image' }));
    fake.plugin.recognizeText.mockImplementation(async () => ({ text: 'Recovered text', available: true }));
    fireEvent.change(within(overlay).getByLabelText('Brain dump photo'), { target: { files: [file] } });
    await waitFor(() => expect(within(overlay).getByLabelText('Brain dump text')).toHaveValue('Recovered text'));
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
    const accessibilityDisclosure = await screen.findByTestId('accessibility-disclosure');
    expect(within(accessibilityDisclosure).getByText(/does not read screen content/i)).toBeInTheDocument();
    fireEvent.click(within(accessibilityDisclosure).getByRole('button', { name: 'Open Accessibility settings' }));
    expect(native.plugin.openSettings).toHaveBeenCalledWith({ target: 'accessibility' });

    fireEvent.click(within(overlay).getByRole('button', { name: 'Open Display over other apps settings' }));
    const overlayDisclosure = await screen.findByTestId('overlay-disclosure');
    fireEvent.click(within(overlayDisclosure).getByRole('button', { name: 'Open display settings' }));
    expect(native.plugin.openSettings).toHaveBeenCalledWith({ target: 'overlay' });

    fireEvent.click(within(overlay).getByRole('button', { name: 'Open Exact reminders settings' }));
    expect(native.plugin.openSettings).toHaveBeenCalledWith({ target: 'exactAlarm' });
    expect(within(overlay).getByText(/If denied, reminders may arrive a few minutes late/i)).toBeInTheDocument();

    fireEvent.click(within(overlay).getByRole('button', { name: 'Open Notifications settings' }));
    expect(native.plugin.openSettings).toHaveBeenCalledWith({ target: 'notifications' });
    expect(within(overlay).queryByRole('button', { name: 'Request' })).not.toBeInTheDocument();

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

    expect(await within(overlay).findByText('Version 1.2.3 (42)')).toBeInTheDocument();
    expect(within(overlay).getByRole('link', { name: 'Privacy and data notes' })).toHaveAttribute(
      'href',
      'https://github.com/jerrison/hyperfocus/blob/main/apps/mobile/README.md#privacy-and-data',
    );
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

    fireEvent.click(screen.getByRole('button', { name: 'Quick add' }));
    const sheet = await screen.findByTestId('quick-add-sheet');
    fireEvent.change(within(sheet).getByLabelText('Task title'), { target: { value: 'Focus task' } });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Add task' }));
    await waitFor(() => expect(screen.queryByTestId('quick-add-sheet')).not.toBeInTheDocument());

    await openTab('Tasks');
    await screen.findByRole('region', { name: 'My tasks' });
    fireEvent.click(screen.getByRole('button', { name: 'Start focus on Focus task' }));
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

  it('defaults appearance to System and follows OS appearance changes', async () => {
    const native = installFakeNative();
    const media = mockMatchMedia(false);
    useUiStore.setState({ theme: 'system' });
    renderMobile();
    await screen.findByRole('region', { name: 'Calendar' });
    expect(document.documentElement).not.toHaveClass('dark');
    await waitFor(() => expect(native.plugin.setSystemBars).toHaveBeenCalledWith({ dark: false }));

    fireEvent.click(screen.getByRole('button', { name: 'Open settings' }));
    const overlay = await screen.findByTestId('overlay-settings');
    expect(within(overlay).getByRole('button', { name: 'System' })).toHaveAttribute('aria-pressed', 'true');

    act(() => media.setDark(true));
    await waitFor(() => expect(document.documentElement).toHaveClass('dark'));
    await waitFor(() => expect(native.plugin.setSystemBars).toHaveBeenLastCalledWith({ dark: true }));

    fireEvent.click(within(overlay).getByRole('button', { name: 'Light' }));
    await waitFor(() => expect(document.documentElement).not.toHaveClass('dark'));
    await waitFor(() => expect(native.plugin.setSystemBars).toHaveBeenLastCalledWith({ dark: false }));

    fireEvent.click(within(overlay).getByRole('button', { name: 'System' }));
    await waitFor(() => expect(document.documentElement).toHaveClass('dark'));
    await waitFor(() => expect(native.plugin.setSystemBars).toHaveBeenLastCalledWith({ dark: true }));
  });

  it('parses plain-language quick add into chips and saves deadline, estimate, goal and Stack', async () => {
    installFakeNative();
    const { storage } = renderMobile();
    await screen.findByRole('region', { name: 'Calendar' });
    const goals = await listCollection<Goal>(storage, 'goals');
    const work = goals.find((goal) => goal.kind !== 'inbox' && !goal.archived) ?? goals[0];
    if (!work) throw new Error('Expected a goal in sample data');
    const token = `#${work.name.replace(/\s+/g, '-')}`;
    const now = new Date();
    const friday = new Date(now.getFullYear(), now.getMonth(), now.getDate() + ((5 - now.getDay() + 7) % 7));
    const fridayKey = toDateKey(friday);

    fireEvent.click(screen.getByRole('button', { name: 'Quick add' }));
    let sheet = await screen.findByTestId('quick-add-sheet');
    fireEvent.change(within(sheet).getByLabelText('Task title'), {
      target: { value: `Write report Friday 2pm for 1h ${token}` },
    });
    const chips = await within(sheet).findByTestId('parsed-task-chips');
    expect(chips).toHaveTextContent('Task: Write report');
    expect(chips).toHaveTextContent('1h');
    expect(chips).toHaveTextContent(`Goal: ${work.name}`);
    expect(chips).toHaveTextContent(fridayKey === toDateKey(now) ? 'In Stack today' : /Planned/);
    fireEvent.click(within(sheet).getByRole('button', { name: 'Add task' }));
    await waitFor(() => expect(screen.queryByTestId('quick-add-sheet')).not.toBeInTheDocument());
    let tasks = await listCollection<Task>(storage, 'tasks');
    let created = tasks.find((task) => task.title === 'Write report');
    expect(created?.estimatedMinutes).toBe(60);
    expect(created?.goalId).toBe(work.id);
    expect(created?.plannedFor).toBe(fridayKey);
    expect(created?.deadline).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Quick add' }));
    sheet = await screen.findByTestId('quick-add-sheet');
    fireEvent.change(within(sheet).getByLabelText('Task title'), { target: { value: 'Submit taxes due Friday' } });
    expect(await within(sheet).findByTestId('parsed-task-chips')).toHaveTextContent(/Due/);
    fireEvent.click(within(sheet).getByRole('button', { name: 'Add task' }));
    await waitFor(() => expect(screen.queryByTestId('quick-add-sheet')).not.toBeInTheDocument());
    tasks = await listCollection<Task>(storage, 'tasks');
    created = tasks.find((task) => task.title === 'Submit taxes');
    expect(created?.deadline).toBe(fridayKey);
    expect(created?.plannedFor).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Quick add' }));
    sheet = await screen.findByTestId('quick-add-sheet');
    fireEvent.change(within(sheet).getByLabelText('Task title'), { target: { value: 'Plan offsite Friday' } });
    expect(await within(sheet).findByTestId('parsed-task-chips')).toHaveTextContent(/Planned|In Stack/);
    fireEvent.click(within(sheet).getByRole('button', { name: 'Add task' }));
    await waitFor(() => expect(screen.queryByTestId('quick-add-sheet')).not.toBeInTheDocument());
    tasks = await listCollection<Task>(storage, 'tasks');
    created = tasks.find((task) => task.title === 'Plan offsite');
    expect(created?.plannedFor).toBe(fridayKey);
    expect(created?.deadline).toBeNull();
  });

  it('requests notifications alone and explains each permission', async () => {
    const native = installFakeNative({ status: { notifications: false } });
    renderMobile();
    await screen.findByRole('region', { name: 'Calendar' });
    fireEvent.click(screen.getByRole('button', { name: 'Open settings' }));
    const settingsOverlay = await screen.findByTestId('overlay-settings');
    expect(within(settingsOverlay).getByText(/one reminder before each block/i)).toBeInTheDocument();
    fireEvent.click(within(settingsOverlay).getByRole('button', { name: /App blocking/ }));
    const overlay = await screen.findByTestId('overlay-blocking');
    expect(within(overlay).getByText(/If denied, reminders may arrive a few minutes late/i)).toBeInTheDocument();
    expect(within(overlay).getByText(/Blocking still works while the app is running/i)).toBeInTheDocument();
    fireEvent.click(within(overlay).getByRole('button', { name: 'Allow notifications' }));
    await waitFor(() => expect(native.plugin.requestPermissions).toHaveBeenCalledWith({ notifications: true }));
    expect(native.plugin.requestPermissions).not.toHaveBeenCalledWith(expect.objectContaining({ microphone: true }));
    expect(native.plugin.requestPermissions).not.toHaveBeenCalledWith(expect.objectContaining({ camera: true }));
  });

  it('exports and imports a JSON backup from settings', async () => {
    const native = installFakeNative();
    const { storage } = renderMobile();
    await screen.findByRole('region', { name: 'Calendar' });
    await waitFor(async () => expect((await listCollection(storage, 'tasks')).length).toBeGreaterThan(0));
    const backup = serializeDataExport(await exportAllData(createLocalStore(storage), new Date()));
    const taskCount = (await listCollection<Task>(storage, 'tasks')).length;
    for (const task of await listCollection<Task>(storage, 'tasks')) await storage.delete('tasks', task.id);

    fireEvent.click(screen.getByRole('button', { name: 'Open settings' }));
    const overlay = await screen.findByTestId('overlay-settings');
    expect(within(overlay).getByText(/Export a JSON backup before switching phones/i)).toBeInTheDocument();
    fireEvent.click(within(overlay).getByRole('button', { name: 'Export JSON' }));
    await waitFor(() => expect(native.plugin.saveExportFile).toHaveBeenCalled());
    const exportArg = native.plugin.saveExportFile.mock.calls[0]?.[0] as { fileName: string; content: string };
    expect(exportArg.fileName).toMatch(/^superfocus-data-\d{4}-\d{2}-\d{2}\.json$/);
    expect(JSON.parse(exportArg.content).format).toBe('superfocus-clone-export');

    const input = within(overlay).getByLabelText('Import data file');
    fireEvent.change(input, { target: { files: [new File([backup], 'backup.json', { type: 'application/json' })] } });
    const confirm = await screen.findByTestId('import-confirm-sheet');
    fireEvent.click(within(confirm).getByRole('button', { name: 'Import and replace' }));
    await waitFor(async () => expect((await listCollection(storage, 'tasks')).length).toBe(taskCount));
  });

  it('traps focus, confirms unsaved changes, closes on swipe-down and restores focus', async () => {
    installFakeNative();
    renderMobile();
    await screen.findByRole('region', { name: 'Calendar' });
    const trigger = screen.getByRole('button', { name: 'Quick add' });
    trigger.focus();
    fireEvent.click(trigger);
    const sheet = await screen.findByTestId('quick-add-sheet');
    await waitFor(() => expect(sheet.contains(document.activeElement)).toBe(true));
    expect(Array.from(document.body.children).some((child) => child instanceof HTMLElement && child.inert)).toBe(true);
    const panel = sheet.querySelector('[data-mobile-sheet]') as HTMLElement;
    const focusable = Array.from(panel.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled])'));
    const firstFocusable = focusable[0] as HTMLElement;
    const lastFocusable = focusable[focusable.length - 1] as HTMLElement;
    lastFocusable.focus();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(document.activeElement).toBe(firstFocusable);
    const input = within(sheet).getByLabelText('Task title');
    input.focus();
    fireEvent.change(input, { target: { value: 'Unsaved task' } });
    fireEvent.keyDown(document, { key: 'Escape' });
    const confirm = await screen.findByRole('alertdialog', { name: 'Discard changes?' });
    await waitFor(() => expect(confirm.contains(document.activeElement)).toBe(true));
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('alertdialog', { name: 'Discard changes?' })).not.toBeInTheDocument());
    expect(screen.getByTestId('quick-add-sheet')).toBeInTheDocument();
    await waitFor(() => expect(input).toHaveFocus());
    fireEvent.keyDown(document, { key: 'Escape' });
    const confirmAgain = await screen.findByRole('alertdialog', { name: 'Discard changes?' });
    fireEvent.click(within(confirmAgain).getByRole('button', { name: 'Keep editing' }));
    expect(screen.getByTestId('quick-add-sheet')).toBeInTheDocument();

    fireEvent.pointerDown(panel, { pointerId: 1, clientX: 100, clientY: 100 });
    fireEvent.pointerMove(panel, { pointerId: 1, clientX: 100, clientY: 220 });
    fireEvent.pointerUp(panel, { pointerId: 1, clientX: 100, clientY: 220 });
    const confirm2 = await screen.findByRole('alertdialog', { name: 'Discard changes?' });
    fireEvent.click(within(confirm2).getByRole('button', { name: 'Discard' }));
    await waitFor(() => expect(screen.queryByTestId('quick-add-sheet')).not.toBeInTheDocument());
    expect(Array.from(document.body.children).some((child) => child instanceof HTMLElement && child.inert)).toBe(false);
    await waitFor(() => expect(trigger).toHaveFocus());

    fireEvent.click(trigger);
    await screen.findByTestId('quick-add-sheet');
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('quick-add-sheet')).not.toBeInTheDocument());
  });

  it('keeps sheet Back handlers on top after parent re-renders', async () => {
    const native = installFakeNative();
    renderMobile();
    await screen.findByRole('region', { name: 'Calendar' });
    fireEvent.click(screen.getByRole('button', { name: 'Quick add' }));
    const sheet = await screen.findByTestId('quick-add-sheet');
    fireEvent.change(within(sheet).getByLabelText('Task title'), { target: { value: 'Unsaved task' } });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 650));
    });
    native.emit('backButton', {});
    const confirm = await screen.findByRole('alertdialog', { name: 'Discard changes?' });
    expect(screen.getByTestId('quick-add-sheet')).toBeInTheDocument();
    fireEvent.click(within(confirm).getByRole('button', { name: 'Discard' }));
    await waitFor(() => expect(screen.queryByTestId('quick-add-sheet')).not.toBeInTheDocument());

    await openTab('Journal');
    fireEvent.click(await screen.findByRole('button', { name: 'New journal entry' }));
    const dialog = await screen.findByRole('dialog', { name: 'New entry' });
    fireEvent.change(within(dialog).getByLabelText('Journal entry body'), { target: { value: 'Draft entry' } });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 650));
    });
    native.emit('backButton', {});
    const journalConfirm = await screen.findByRole('alertdialog', { name: 'Discard changes?' });
    expect(screen.getByRole('dialog', { name: 'New entry' })).toBeInTheDocument();
    fireEvent.click(within(journalConfirm).getByRole('button', { name: 'Discard' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'New entry' })).not.toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: 'Open settings' }));
    const settings = await screen.findByTestId('overlay-settings');
    fireEvent.click(within(settings).getByRole('button', { name: /Help & walkthrough/ }));
    await screen.findByTestId('help-sheet');
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 650));
    });
    native.emit('backButton', {});
    await waitFor(() => expect(screen.queryByTestId('help-sheet')).not.toBeInTheDocument());
    expect(screen.getByTestId('overlay-settings')).toBeInTheDocument();
  });

  it('lets people correct parsed quick add details and guards untitled input', async () => {
    installFakeNative();
    const { storage } = renderMobile();
    await screen.findByRole('region', { name: 'Calendar' });
    const goals = await listCollection<Goal>(storage, 'goals');
    const work = goals.find((goal) => goal.kind !== 'inbox' && !goal.archived) ?? goals[0];
    if (!work) throw new Error('Expected a goal in sample data');
    fireEvent.click(screen.getByRole('button', { name: 'Quick add' }));
    const sheet = await screen.findByTestId('quick-add-sheet');
    const input = within(sheet).getByLabelText('Task title');
    fireEvent.change(input, { target: { value: 'Friday' } });
    expect(within(sheet).getByRole('button', { name: 'Add task' })).toBeDisabled();
    expect(within(sheet).getByText(/Add a task name/)).toBeInTheDocument();
    fireEvent.change(input, { target: { value: 'Write report Friday 2pm for 1h' } });
    fireEvent.change(within(sheet).getByLabelText('Task goal'), { target: { value: work.id } });
    fireEvent.change(within(sheet).getByLabelText('Task estimate'), { target: { value: '45' } });
    fireEvent.change(within(sheet).getByLabelText('Task deadline'), { target: { value: '2026-12-31' } });
    const chips = within(sheet).getByTestId('parsed-task-chips');
    expect(chips).toHaveTextContent(`Goal: ${work.name}`);
    expect(chips).toHaveTextContent('45m');
    expect(chips).toHaveTextContent(/Due/);
    fireEvent.click(within(sheet).getByRole('button', { name: 'Add task' }));
    await waitFor(() => expect(screen.queryByTestId('quick-add-sheet')).not.toBeInTheDocument());
    const created = (await listCollection<Task>(storage, 'tasks')).find((task) => task.title === 'Write report');
    expect(created?.goalId).toBe(work.id);
    expect(created?.estimatedMinutes).toBe(45);
    expect(created?.deadline).toBe('2026-12-31');
  });

  it('confirms before discarding a quick add to open brain dump', async () => {
    const native = installFakeNative();
    renderMobile();
    await screen.findByRole('region', { name: 'Calendar' });
    fireEvent.click(screen.getByRole('button', { name: 'Quick add' }));
    const sheet = await screen.findByTestId('quick-add-sheet');
    fireEvent.change(within(sheet).getByLabelText('Task title'), { target: { value: 'Draft task' } });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Brain dump instead' }));
    const confirm = await screen.findByRole('alertdialog', { name: 'Discard changes and open brain dump?' });
    await waitFor(() => expect(confirm.contains(document.activeElement)).toBe(true));
    fireEvent.keyDown(confirm, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('alertdialog', { name: 'Discard changes and open brain dump?' })).not.toBeInTheDocument());
    expect(screen.getByTestId('quick-add-sheet')).toBeInTheDocument();
    expect(screen.queryByRole('alertdialog', { name: 'Discard changes?' })).not.toBeInTheDocument();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Brain dump instead' }));
    await screen.findByRole('alertdialog', { name: 'Discard changes and open brain dump?' });
    native.emit('backButton', {});
    await waitFor(() => expect(screen.queryByRole('alertdialog', { name: 'Discard changes and open brain dump?' })).not.toBeInTheDocument());
    expect(screen.getByTestId('quick-add-sheet')).toBeInTheDocument();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Brain dump instead' }));
    fireEvent.click(within(await screen.findByRole('alertdialog', { name: 'Discard changes and open brain dump?' })).getByRole('button', { name: 'Discard and open brain dump' }));
    await waitFor(() => expect(screen.queryByTestId('quick-add-sheet')).not.toBeInTheDocument());
    expect(await screen.findByTestId('overlay-braindump')).toBeInTheDocument();
  });

  it('does not schedule reminders while notification permission is denied', async () => {
    const native = installFakeNative({ status: { notifications: false } });
    renderMobile();
    await screen.findByRole('region', { name: 'Calendar' });
    await waitFor(() => expect(native.plugin.scheduleReminders).toHaveBeenCalled());
    const lastCall = native.plugin.scheduleReminders.mock.calls.at(-1)?.[0] as { reminders?: unknown[] } | undefined;
    expect(lastCall?.reminders).toEqual([]);
  });

  it('keeps reminders off when notification permission is denied and enables them when granted', async () => {
    const native = installFakeNative({ status: { notifications: false }, grantNotifications: true });
    const { storage } = renderMobile();
    await screen.findByRole('region', { name: 'Calendar' });
    fireEvent.click(screen.getByRole('button', { name: 'Open settings' }));
    const overlay = await screen.findByTestId('overlay-settings');
    const toggle = within(overlay).getByRole('switch', { name: 'Pre-block reminders' });
    await waitFor(() => expect(toggle).toHaveAttribute('aria-checked', 'false'));
    fireEvent.click(toggle);
    await waitFor(() => expect(toggle).toHaveAttribute('aria-checked', 'true'));
    await waitFor(async () => {
      const settings = (await storage.get('mobileSettings', 'mobile')) as MobileSettings;
      expect(settings.notifications.enabled).toBe(true);
    });
    expect(native.plugin.requestPermissions).toHaveBeenCalledWith({ notifications: true });
    await waitFor(() => {
      const lastCall = native.plugin.scheduleReminders.mock.calls.at(-1)?.[0] as { reminders?: unknown[] } | undefined;
      expect((lastCall?.reminders ?? []).length).toBeGreaterThan(0);
    });
  });

  it('clears stale selection when a quick-add intent arrives', async () => {
    const native = installFakeNative();
    renderMobile();
    await screen.findByRole('region', { name: 'Calendar' });
    const blockButton = document.querySelector<HTMLButtonElement>('[data-block-select]');
    if (!blockButton) throw new Error('Expected a visible calendar block');
    fireEvent.click(blockButton);
    expect(await screen.findByTestId('block-detail-sheet')).toBeInTheDocument();
    native.setLaunchIntent({ url: 'superfocus://quick-add' });
    native.emit('intent', {});
    expect(await screen.findByTestId('quick-add-sheet')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByTestId('block-detail-sheet')).not.toBeInTheDocument());
    native.setLaunchIntent({ url: 'superfocus://stats' });
    native.emit('intent', {});
    await waitFor(() => expect(screen.queryByTestId('quick-add-sheet')).not.toBeInTheDocument());
    expect(await screen.findByRole('region', { name: 'Stats' })).toBeInTheDocument();
  });

  it('handles Android Back for overlays, tabs and root exit', async () => {
    const native = installFakeNative();
    renderMobile();
    await screen.findByRole('region', { name: 'Calendar' });
    fireEvent.click(screen.getByRole('button', { name: 'Open settings' }));
    const settingsOverlay = await screen.findByTestId('overlay-settings');
    fireEvent.click(within(settingsOverlay).getByRole('button', { name: /App blocking/ }));
    await screen.findByTestId('overlay-blocking');
    native.emit('backButton', {});
    await waitFor(() => expect(screen.queryByTestId('overlay-blocking')).not.toBeInTheDocument());
    expect(await screen.findByTestId('overlay-settings')).toBeInTheDocument();
    native.emit('backButton', {});
    await waitFor(() => expect(screen.queryByTestId('overlay-settings')).not.toBeInTheDocument());

    await openTab('Tasks');
    await screen.findByRole('region', { name: 'My tasks' });
    native.emit('backButton', {});
    await waitFor(() => expect(screen.getByRole('region', { name: 'Calendar' })).toBeInTheDocument());
    native.emit('backButton', {});
    await waitFor(() => expect(native.plugin.exitApp).toHaveBeenCalled());
  });

  it('opens quick add from an app shortcut deep link', async () => {
    const native = installFakeNative();
    renderMobile();
    await screen.findByRole('region', { name: 'Calendar' });
    native.setLaunchIntent({ url: 'superfocus://quick-add' });
    native.emit('intent', {});
    expect(await screen.findByTestId('quick-add-sheet')).toBeInTheDocument();
  });

  it('explains companion scope and opens the walkthrough from onboarding', async () => {
    installFakeNative();
    renderMobile({ seeded: false });
    expect(
      await screen.findByText(/Season planning, coaching kickoff, calendar connections and website blocking stay on desktop\/web/i),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'How it works' }));
    const help = await screen.findByTestId('help-sheet');
    expect(within(help).getByText('Welcome to your companion')).toBeInTheDocument();
    fireEvent.click(within(help).getByRole('button', { name: 'Next' }));
    expect(within(help).getByText('Capture in seconds')).toBeInTheDocument();
    fireEvent.click(within(help).getByRole('button', { name: 'Skip' }));
    await waitFor(() => expect(screen.queryByTestId('help-sheet')).not.toBeInTheDocument());
  });

  it('guides next steps in empty states after starting fresh', async () => {
    installFakeNative();
    renderMobile({ seeded: false });
    await screen.findByRole('heading', { name: 'Make the most of your time.' });
    fireEvent.click(screen.getByRole('button', { name: /Start fresh/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByRole('navigation', { name: 'Primary' });
    await openTab('Tasks');
    expect(await screen.findByText(/No tasks yet\. Tap \+ to add one/)).toBeInTheDocument();
    await openTab('Journal');
    expect(await screen.findByText(/No entries yet\. Tap the compose button/)).toBeInTheDocument();
  });

  it('keeps the desktop shell at desktop widths on the web platform', async () => {
    const storage = new MemoryStorageAdapter();
    seedCompletedOnboarding(storage);
    const router = createAppRouter({ history: createMemoryHistory({ initialEntries: ['/'] }) });
    render(<App router={router} storage={storage} environment={{ platform: 'web' }} />);
    expect(await screen.findByRole('navigation', { name: 'Main' })).toBeInTheDocument();
    expect(screen.queryByTestId('mobile-app')).not.toBeInTheDocument();
  });

  it('uses the iOS Screen Time picker for app blocking with a disclosure and selection counts', async () => {
    const native = installFakeNative({
      platform: 'ios',
      status: { screenTime: false, screenTimeAvailable: true },
      grantScreenTime: true,
    });
    const { storage } = renderMobile({ platform: 'ios' });
    await screen.findByRole('region', { name: 'Calendar' });

    fireEvent.click(screen.getByRole('button', { name: 'Open settings' }));
    const settingsOverlay = await screen.findByTestId('overlay-settings');
    expect(within(settingsOverlay).getByText(/iPhone or iPad home screen/i)).toBeInTheDocument();
    expect(within(settingsOverlay).getByText(/local-first iPhone and iPad companion/i)).toBeInTheDocument();
    fireEvent.click(within(settingsOverlay).getByRole('button', { name: /App blocking/ }));

    const overlay = await screen.findByTestId('overlay-blocking');
    expect(within(overlay).getByText('Screen Time access')).toBeInTheDocument();
    expect(within(overlay).queryByRole('checkbox', { name: 'Instagram' })).not.toBeInTheDocument();
    expect(within(overlay).getByTestId('screen-time-summary')).toHaveTextContent('No apps chosen yet');
    expect(within(overlay).getByRole('button', { name: 'Choose apps with Screen Time' })).toBeEnabled();

    fireEvent.click(within(overlay).getByRole('button', { name: 'Allow Screen Time access' }));
    const disclosure = await screen.findByTestId('screen-time-disclosure');
    expect(within(disclosure).getByText(/Family Controls/i)).toBeInTheDocument();
    expect(within(disclosure).getByText(/never sees your usage/i)).toBeInTheDocument();
    fireEvent.click(within(disclosure).getByRole('button', { name: 'Continue' }));

    await waitFor(() => expect(native.plugin.requestPermissions).toHaveBeenCalledWith({ screenTime: true }));
    await waitFor(() => expect(native.plugin.presentAppPicker).toHaveBeenCalled());
    await waitFor(async () => {
      const settings = (await storage.get('mobileSettings', 'mobile')) as MobileSettings;
      expect(settings.blocking.selection).toEqual({ apps: 2, categories: 1, webDomains: 0 });
    });
    expect(await within(overlay).findByTestId('screen-time-summary')).toHaveTextContent('2 apps · 1 category');

    fireEvent.click(within(overlay).getByRole('button', { name: 'Choose apps with Screen Time' }));
    await waitFor(() => expect(native.plugin.presentAppPicker).toHaveBeenCalledTimes(2));
    fireEvent.click(within(overlay).getByRole('button', { name: 'Clear selection' }));
    await waitFor(() => expect(native.plugin.clearBlockingSelection).toHaveBeenCalled());
    await waitFor(async () => {
      const settings = (await storage.get('mobileSettings', 'mobile')) as MobileSettings;
      expect(settings.blocking.selection).toEqual({ apps: 0, categories: 0, webDomains: 0 });
    });

    fireEvent.click(within(overlay).getByRole('button', { name: 'Open Screen Time access settings' }));
    expect(native.plugin.openSettings).toHaveBeenCalledWith({ target: 'screenTime' });

    fireEvent.click(within(overlay).getByRole('switch', { name: 'Block distracting apps during focus' }));
    await waitFor(async () => {
      const settings = (await storage.get('mobileSettings', 'mobile')) as MobileSettings;
      expect(settings.blocking.enabled).toBe(true);
    });
  });

  it('explains when Screen Time blocking is unavailable without the Family Controls entitlement', async () => {
    const native = installFakeNative({ platform: 'ios', status: { screenTime: false, screenTimeAvailable: false } });
    renderMobile({ platform: 'ios' });
    await screen.findByRole('region', { name: 'Calendar' });
    fireEvent.click(screen.getByRole('button', { name: 'Open settings' }));
    const settingsOverlay = await screen.findByTestId('overlay-settings');
    fireEvent.click(within(settingsOverlay).getByRole('button', { name: /App blocking/ }));
    const overlay = await screen.findByTestId('overlay-blocking');
    expect(within(overlay).getByText('Unavailable')).toBeInTheDocument();
    expect(within(overlay).getByText(/Family Controls entitlement/i)).toBeInTheDocument();
    expect(within(overlay).getByRole('button', { name: 'Choose apps with Screen Time' })).toBeDisabled();
    fireEvent.click(within(overlay).getByRole('button', { name: 'Allow Screen Time access' }));
    expect(native.plugin.requestPermissions).not.toHaveBeenCalled();
    expect(screen.queryByTestId('screen-time-disclosure')).not.toBeInTheDocument();
  });

  it('saves quiet hours and lock-screen privacy and passes them to native reminders', async () => {
    const native = installFakeNative();
    const { storage } = renderMobile();
    await screen.findByRole('region', { name: 'Calendar' });

    fireEvent.click(screen.getByRole('button', { name: 'Open settings' }));
    const overlay = await screen.findByTestId('overlay-settings');
    fireEvent.click(within(overlay).getByRole('switch', { name: 'Quiet hours' }));
    const start = await within(overlay).findByLabelText('Quiet hours start');
    const end = within(overlay).getByLabelText('Quiet hours end');
    expect(start).toHaveValue('22:00');
    expect(end).toHaveValue('07:00');
    fireEvent.change(start, { target: { value: '23:30' } });
    fireEvent.change(end, { target: { value: '06:15' } });
    const hideDetails = within(overlay).getByRole('switch', { name: 'Hide block details in notifications' });
    expect(hideDetails).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(hideDetails);
    await waitFor(async () => {
      const settings = (await storage.get('mobileSettings', 'mobile')) as MobileSettings;
      expect(settings.notifications.hideDetails).toBe(false);
    });
    fireEvent.click(hideDetails);

    await waitFor(async () => {
      const settings = (await storage.get('mobileSettings', 'mobile')) as MobileSettings;
      expect(settings.notifications.quietHours).toEqual({ enabled: true, startMinutes: 1410, endMinutes: 375 });
      expect(settings.notifications.hideDetails).toBe(true);
    });
    await waitFor(() => {
      const calls = native.plugin.scheduleReminders.mock.calls;
      const last = calls[calls.length - 1]?.[0] as { hideDetails?: boolean } | undefined;
      expect(last?.hideDetails).toBe(true);
    });
  });

  it('syncs the focus session to the iOS Live Activity through start, pause, resume and end', async () => {
    const native = installFakeNative({ platform: 'ios', status: { screenTime: true, screenTimeAvailable: true } });
    renderMobile({ platform: 'ios' });
    await screen.findByRole('region', { name: 'Calendar' });
    await waitFor(() => {
      const calls = native.plugin.updateLiveActivity.mock.calls;
      expect((calls[calls.length - 1]?.[0] as { status?: string } | undefined)?.status).toBe('idle');
    });

    const blockButtons = await screen.findAllByRole('button', { name: /^lunch,/ });
    fireEvent.click(blockButtons[0] as HTMLElement);
    const sheet = await screen.findByTestId('block-detail-sheet');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Start focus' }));
    const overlay = await screen.findByTestId('overlay-focus');
    await waitFor(() => {
      const calls = native.plugin.updateLiveActivity.mock.calls;
      const last = calls[calls.length - 1]?.[0] as { status?: string; title?: string; chronometerBase?: number } | undefined;
      expect(last?.status).toBe('running');
      expect(last?.title).toBeTruthy();
      expect(typeof last?.chronometerBase).toBe('number');
    });

    fireEvent.click(within(overlay).getByRole('button', { name: 'Pause' }));
    await waitFor(() => {
      const calls = native.plugin.updateLiveActivity.mock.calls;
      const last = calls[calls.length - 1]?.[0] as { status?: string; paused?: boolean } | undefined;
      expect(last?.status).toBe('paused');
      expect(last?.paused).toBe(true);
    });

    fireEvent.click(within(overlay).getByRole('button', { name: 'Resume' }));
    await waitFor(() => {
      const calls = native.plugin.updateLiveActivity.mock.calls;
      expect((calls[calls.length - 1]?.[0] as { status?: string } | undefined)?.status).toBe('running');
    });

    fireEvent.click(within(overlay).getByRole('button', { name: 'Complete' }));
    const summary = await screen.findByRole('dialog', { name: 'Focus session complete' });
    fireEvent.click(within(summary).getByRole('button', { name: 'Close' }));
    await waitFor(() => {
      const calls = native.plugin.updateLiveActivity.mock.calls;
      expect((calls[calls.length - 1]?.[0] as { status?: string } | undefined)?.status).toBe('idle');
    });
  });

  it('opens a shared image in brain dump and saves it with the journal entry', async () => {
    const native = installFakeNative({ platform: 'ios' });
    const { storage } = renderMobile({ platform: 'ios' });
    await screen.findByRole('region', { name: 'Calendar' });
    const baselineEntries = (await listCollection(storage, 'journalEntries')).length;

    native.setLaunchIntent({
      action: 'share',
      text: 'Call the plumber tomorrow',
      image: 'data:image/png;base64,iVBORw0KGgo=',
    });
    native.emit('intent', {});
    const overlay = await screen.findByTestId('overlay-braindump');
    expect(within(overlay).getByLabelText('Brain dump text')).toHaveValue('Call the plumber tomorrow');
    expect(await within(overlay).findByAltText('Shared image')).toBeInTheDocument();
    await within(overlay).findByRole('list', { name: 'Brain dump drafts' });
    fireEvent.click(within(overlay).getByRole('button', { name: /^Add 1 task$/ }));
    await waitFor(() => expect(screen.queryByTestId('overlay-braindump')).not.toBeInTheDocument());
    await waitFor(async () => {
      const entries = await listCollection<JournalEntry>(storage, 'journalEntries');
      expect(entries).toHaveLength(baselineEntries + 1);
      const saved = entries.find((entry) => entry.attachments.some((attachment) => attachment.name === 'Shared image'));
      expect(saved?.attachments[0]?.mimeType).toBe('image/png');
    });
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


describe('Mobile report notifications', () => {
  async function storageWithWeeklyReport(
    options: { enabled?: boolean; reportNotifications?: boolean; hideDetails?: boolean } = {},
  ) {
    const storage = new MemoryStorageAdapter();
    seedCompletedOnboarding(storage);
    const store = createLocalStore(storage);
    const { report } = await createWeeklyReport(store, {
      dateKey: '2026-12-27',
      summary: 'Strong week.',
      wentWell: ['Finished blocks.'],
      notWell: [],
      recommendations: ['Protect mornings.'],
      now: new Date(),
    });
    await saveMobileSettings(store, {
      notifications: {
        enabled: options.enabled ?? true,
        reportNotifications: options.reportNotifications ?? false,
        hideDetails: options.hideDetails ?? false,
      },
    });
    return { storage, report };
  }

  it('schedules report notifications only when the opt-in is on', async () => {
    const native = installFakeNative({ status: { notifications: true } });
    const off = await storageWithWeeklyReport();
    renderMobile({ storage: off.storage });
    await screen.findByRole('region', { name: 'Calendar' });
    await waitFor(() => expect(native.plugin.scheduleReportNotifications).toHaveBeenCalled());
    expect(native.plugin.scheduleReportNotifications.mock.calls.at(-1)?.[0]).toEqual({ notifications: [] });
  });

  it('schedules report notifications while pre-block reminders are off without enabling them', async () => {
    const native = installFakeNative({ status: { notifications: true } });
    const { storage, report } = await storageWithWeeklyReport({
      enabled: false,
      reportNotifications: true,
      hideDetails: false,
    });
    renderMobile({ storage });
    await screen.findByRole('region', { name: 'Calendar' });
    await waitFor(() => {
      const calls = native.plugin.scheduleReportNotifications.mock.calls;
      const last = calls[calls.length - 1]?.[0] as { notifications?: unknown[] } | undefined;
      expect(last?.notifications).toEqual([
        {
          id: expect.any(String),
          reportId: report.id,
          title: 'Weekly report ready',
          body: 'Strong week.',
          url: mobileReportUrl(report.id),
        },
      ]);
    });
    await waitFor(() => expect(native.plugin.scheduleReminders).toHaveBeenCalled());
    const lastReminders = native.plugin.scheduleReminders.mock.calls.at(-1)?.[0] as { reminders?: unknown[] } | undefined;
    expect(lastReminders?.reminders).toEqual([]);
  });

  it('waits for notices to load before scheduling report notifications', async () => {
    const native = installFakeNative({ status: { notifications: true } });
    const { storage, report } = await storageWithWeeklyReport({ reportNotifications: true, hideDetails: false });
    const originalList = storage.list.bind(storage);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let gated = false;
    storage.list = async (collection) => {
      if (collection === 'notices' && !gated) {
        gated = true;
        await gate;
      }
      return originalList(collection);
    };
    renderMobile({ storage, seeded: false });
    await screen.findByRole('region', { name: 'Calendar' });
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(native.plugin.scheduleReportNotifications).not.toHaveBeenCalled();
    release();
    await waitFor(() => {
      const calls = native.plugin.scheduleReportNotifications.mock.calls;
      const last = calls[calls.length - 1]?.[0] as { notifications?: unknown[] } | undefined;
      expect(last?.notifications).toEqual([
        expect.objectContaining({ reportId: report.id, title: 'Weekly report ready' }),
      ]);
    });
  });

  it('passes unread report notifications to native and respects hide details', async () => {
    const native = installFakeNative({ status: { notifications: true } });
    const { storage, report } = await storageWithWeeklyReport({ reportNotifications: true, hideDetails: false });
    renderMobile({ storage });
    await screen.findByRole('region', { name: 'Calendar' });
    await waitFor(() => {
      const calls = native.plugin.scheduleReportNotifications.mock.calls;
      const last = calls[calls.length - 1]?.[0] as { notifications?: unknown[] } | undefined;
      expect(last?.notifications).toEqual([
        {
          id: expect.any(String),
          reportId: report.id,
          title: 'Weekly report ready',
          body: 'Strong week.',
          url: mobileReportUrl(report.id),
        },
      ]);
    });
  });

  it('hides report details when hide details is on', async () => {
    const native = installFakeNative({ status: { notifications: true } });
    const { storage, report } = await storageWithWeeklyReport({ reportNotifications: true, hideDetails: true });
    renderMobile({ storage });
    await screen.findByRole('region', { name: 'Calendar' });
    await waitFor(() => {
      const calls = native.plugin.scheduleReportNotifications.mock.calls;
      const last = calls[calls.length - 1]?.[0] as { notifications?: unknown[] } | undefined;
      expect(last?.notifications).toEqual([
        {
          id: expect.any(String),
          reportId: report.id,
          title: 'Superfocus',
          body: 'A new report is ready.',
          url: mobileReportUrl(report.id),
        },
      ]);
    });
  });

  it('opens a report from a notification deep link, adds an action item and marks the notice read', async () => {
    const storage = new MemoryStorageAdapter();
    seedCompletedOnboarding(storage);
    const store = createLocalStore(storage);
    const { report } = await ingestReport(store, {
      kind: 'meeting',
      text: "Alice: We decided to launch Friday.\nBob: I'll draft the release notes by Wednesday.",
      now: new Date(),
    });
    await saveMobileSettings(store, { notifications: { reportNotifications: true, hideDetails: false } });
    const native = installFakeNative({
      status: { notifications: true },
      launchIntent: { action: 'openUrl', url: mobileReportUrl(report.id) },
    });
    renderMobile({ storage });

    const sheet = await screen.findByRole('dialog', { name: 'Report' });
    expect(await within(sheet).findByRole('heading', { name: report.title })).toBeInTheDocument();
    expect(within(sheet).getByText(report.summary)).toBeInTheDocument();
    fireEvent.click(within(sheet).getByRole('button', { name: /Add “I'll draft the release notes by Wednesday\.” as a task/ }));
    expect(await within(sheet).findByText('Added to tasks')).toBeInTheDocument();
    await waitFor(async () => {
      const tasks = await listCollection<Task>(storage, 'tasks');
      expect(tasks.some((task) => task.title === "I'll draft the release notes by Wednesday.")).toBe(true);
      const notices = (await storage.list('notices')) as unknown as { reportId?: string; readAt: string | null }[];
      expect(notices.find((notice) => notice.reportId === report.id)?.readAt).not.toBeNull();
    });
    await waitFor(() => {
      const calls = native.plugin.scheduleReportNotifications.mock.calls;
      const last = calls[calls.length - 1]?.[0] as { notifications?: unknown[] } | undefined;
      expect(last?.notifications).toEqual([]);
    });
  });

  it('lists reports in the coach tab and opens one', async () => {
    installFakeNative();
    const { storage } = await storageWithWeeklyReport();
    renderMobile({ storage });
    await screen.findByRole('region', { name: 'Calendar' });
    await openTab('Coach');
    const reportsSection = await screen.findByText('Reports');
    expect(reportsSection).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: /Weekly report · 2026-12-27/ }));
    const sheet = await screen.findByRole('dialog', { name: 'Report' });
    expect(within(sheet).getByText('Strong week.')).toBeInTheDocument();
    expect(within(sheet).getByText('Finished blocks.')).toBeInTheDocument();
    expect(within(sheet).getByText('Protect mornings.')).toBeInTheDocument();
  });

  it('toggles report notifications from mobile settings and requests permission when needed', async () => {
    const native = installFakeNative({ status: { notifications: false }, grantNotifications: true });
    const storage = new MemoryStorageAdapter();
    seedCompletedOnboarding(storage);
    const store = createLocalStore(storage);
    await saveMobileSettings(store, { notifications: { enabled: false, reportNotifications: false } });
    renderMobile({ storage, seeded: false });
    await screen.findByRole('region', { name: 'Calendar' });
    fireEvent.click(screen.getByRole('button', { name: 'Open settings' }));
    const settingsOverlay = await screen.findByTestId('overlay-settings');
    const toggle = await within(settingsOverlay).findByRole('switch', { name: 'Report notifications' });
    expect(toggle).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(toggle);
    await waitFor(() => expect(native.plugin.requestPermissions).toHaveBeenCalledWith({ notifications: true }));
    await waitFor(async () => {
      const settings = (await storage.get('mobileSettings', 'mobile')) as MobileSettings;
      expect(settings.notifications.reportNotifications).toBe(true);
      expect(settings.notifications.enabled).toBe(false);
    });
    expect(await within(settingsOverlay).findByRole('switch', { name: 'Report notifications' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
  });
});
