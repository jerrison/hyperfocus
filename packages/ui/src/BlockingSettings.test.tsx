import { createMemoryHistory } from '@tanstack/react-router';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MemoryStorageAdapter,
  blockingPresetSchema,
  createBudgetLimit,
  createLocalStore,
  getAttentionBudgetDay,
  newBlockingPresetId,
  newTaskId,
  saveAttentionBudgetDay,
  taskSchema,
  toDateKey,
  topThingDaySchema,
  topThingSettingsSchema,
  type BlockingPreset,
  type BlockingSettings,
  type ToolkitSettings,
  type TopThingSettings,
} from '@superfocus/core';
import { App } from './App';
import type { BlockingBridge } from './lib/windows';
import { createAppRouter } from './router';
import { useUiStore, type SettingsTab } from './state/uiStore';
import { createTestBridge, seedCompletedOnboarding } from './test/helpers';

function renderSettings(
  platform = 'darwin',
  options: { storage?: MemoryStorageAdapter; bridge?: ReturnType<typeof createTestBridge> } = {},
) {
  const storage = options.storage ?? new MemoryStorageAdapter();
  seedCompletedOnboarding(storage);
  const router = createAppRouter({ history: createMemoryHistory({ initialEntries: ['/'] }) });
  render(<App router={router} storage={storage} environment={{ platform, bridge: options.bridge }} />);
  return { storage };
}

async function openTab(tab: SettingsTab) {
  act(() => useUiStore.getState().openSettings(tab));
  return await screen.findByRole('dialog', { name: 'Settings' });
}

async function list<T>(
  storage: MemoryStorageAdapter,
  collection: 'blockingPresets' | 'blockingSettings' | 'toolkitSettings' | 'topThingSettings' | 'attentionBudgetSettings',
): Promise<T[]> {
  return (await storage.list(collection)) as unknown as T[];
}

beforeEach(() => {
  useUiStore.setState({
    theme: 'light',
    view: 'day',
    currentDate: toDateKey(new Date()),
    settingsOpen: false,
    walkthroughActive: false,
    shortcutsHelpOpen: false,
    toolkitSection: null,
  });
});

describe('Distraction Blocking settings', () => {
  it('creates, edits, duplicates and deletes presets and saves hold duration', async () => {
    const { storage } = renderSettings();
    await screen.findByRole('region', { name: 'Calendar' });
    const dialog = await openTab('blocking');
    expect(await within(dialog).findByRole('heading', { name: 'Distraction Blocking' })).toBeInTheDocument();
    expect(within(dialog).getByText('No presets yet. Add the apps and sites you want to block.')).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Add preset' }));
    const editor = await within(dialog).findByRole('region', { name: 'Preset editor' });
    fireEvent.change(within(editor).getByLabelText('Preset name'), { target: { value: 'Deep work' } });
    await waitFor(async () => {
      const presets = await list<BlockingPreset>(storage, 'blockingPresets');
      expect(presets[0]?.name).toBe('Deep work');
    });

    fireEvent.change(within(editor).getByLabelText('Add website'), { target: { value: 'not a site' } });
    fireEvent.click(within(editor).getByRole('button', { name: 'Add website' }));
    expect(await screen.findByText('Enter a website like x.com')).toBeInTheDocument();

    fireEvent.change(within(editor).getByLabelText('Add website'), { target: { value: 'https://www.x.com/home' } });
    fireEvent.click(within(editor).getByRole('button', { name: 'Add website' }));
    expect(await within(editor).findByText('x.com')).toBeInTheDocument();

    fireEvent.change(within(editor).getByLabelText('App name'), { target: { value: 'Slack' } });
    fireEvent.change(within(editor).getByLabelText('Bundle id'), { target: { value: 'com.tinyspeck.slackmacgap' } });
    fireEvent.click(within(editor).getByRole('button', { name: 'Add desktop app' }));
    expect(await within(editor).findByText(/Slack/)).toBeInTheDocument();

    fireEvent.click(within(editor).getByLabelText('Focus sessions'));
    fireEvent.click(within(editor).getByRole('button', { name: 'Allowlist' }));
    await waitFor(async () => {
      const presets = await list<BlockingPreset>(storage, 'blockingPresets');
      expect(presets[0]?.websites).toEqual(['x.com']);
      expect(presets[0]?.desktopApps[0]?.bundleId).toBe('com.tinyspeck.slackmacgap');
      expect(presets[0]?.locksDuring.focus).toBe(true);
      expect(presets[0]?.mode).toBe('allow');
    });

    expect(within(dialog).queryByRole('group', { name: 'Hold duration' })).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('switch', { name: 'Hold to unlock' }));
    expect(await within(dialog).findByRole('group', { name: 'Hold duration' })).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: '30 seconds' }));
    await waitFor(async () => {
      const settings = await list<BlockingSettings>(storage, 'blockingSettings');
      expect(settings[0]?.holdSeconds).toBe(30);
    });
    fireEvent.click(within(dialog).getByRole('switch', { name: 'Hold to unlock' }));
    await waitFor(async () => {
      const settings = await list<BlockingSettings>(storage, 'blockingSettings');
      expect(settings[0]?.holdSeconds).toBeNull();
    });

    fireEvent.click(within(dialog).getByRole('switch', { name: 'Turn on Distraction Blocking' }));
    await waitFor(async () => {
      const toolkit = await list<ToolkitSettings>(storage, 'toolkitSettings');
      expect(toolkit[0]?.extensions.distractionBlocking).toBe(true);
    });

    fireEvent.click(within(dialog).getByRole('button', { name: 'Duplicate Deep work' }));
    await waitFor(async () => {
      expect(await list<BlockingPreset>(storage, 'blockingPresets')).toHaveLength(2);
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete Deep work copy' }));
    await waitFor(async () => {
      expect(await list<BlockingPreset>(storage, 'blockingPresets')).toHaveLength(1);
    });

    expect(within(dialog).getByRole('button', { name: 'Unlock everything now' })).toBeDisabled();
    expect(within(dialog).getByText('Nothing is blocked right now.')).toBeInTheDocument();
    expect(within(dialog).getByText("Websites aren't closed yet.")).toBeInTheDocument();
  });

  it('points Windows users to the browser extension instead of the hosts file', async () => {
    renderSettings('win32');
    await screen.findByRole('region', { name: 'Calendar' });
    const dialog = await openTab('blocking');
    expect(
      await within(dialog).findByText(
        'Hosts file blocking is available on macOS. On this computer, use the browser extension.',
      ),
    ).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Block websites in hosts file' })).toBeDisabled();
    expect(within(dialog).getByRole('button', { name: 'Remove from hosts file' })).toBeDisabled();
  });

  it('names the Windows helper when app blocking is unavailable on Windows', async () => {
    const bridge = createTestBridge({
      platform: 'win32',
      blocking: {
        listInstalledApps: vi.fn(async () => []),
        listRunningApps: vi.fn(async () => []),
        getStatus: vi.fn(async () => ({
          platform: 'win32',
          helperAvailable: false,
          helperPath: null,
          enforcing: false,
          activeWindowCount: 0,
        })),
        showShield: vi.fn(async () => false),
        applyHosts: vi.fn(async () => ({
          applied: false,
          websites: [],
          hostsFilePath: 'C:\\Windows\\System32\\drivers\\etc\\hosts',
        })),
        removeHosts: vi.fn(async () => ({
          applied: false,
          hostsFilePath: 'C:\\Windows\\System32\\drivers\\etc\\hosts',
        })),
        generateExtension: vi.fn(async () => ({ dir: '', websites: [] })),
        getWebsiteStatus: vi.fn(async () => ({
          running: false,
          port: null,
          baseUrl: null,
          extensionDir: '',
          hostsFilePath: 'C:\\Windows\\System32\\drivers\\etc\\hosts',
          hostsApplied: false,
          extensionGeneratedAt: null,
        })),
        forceUnlockBudget: vi.fn(async () => ({
          localDate: '2026-12-27',
          usedMs: {},
          sentSeconds: {},
          reached: [],
          warned: [],
          extended: {},
          unlocked: {},
        })),
      } as unknown as BlockingBridge,
    });
    renderSettings('win32', { bridge });
    await screen.findByRole('region', { name: 'Calendar' });
    const dialog = await openTab('blocking');
    expect(
      await within(dialog).findByText(
        'App blocking needs the Windows helper, which is not available on this computer. Presets can still block websites through the browser extension.',
      ),
    ).toBeInTheDocument();
  });
});

describe('Attention Budget settings', () => {
  it('starts a new daily limit at 30 minutes', async () => {
    const { storage } = renderSettings();
    await screen.findByRole('region', { name: 'Calendar' });
    const dialog = await openTab('budget');
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Add limit' }));
    await waitFor(async () => {
      const settings = await list<{ limits: Array<{ limitMinutes: number }> }>(storage, 'attentionBudgetSettings');
      expect(settings[0]?.limits[0]?.limitMinutes).toBe(30);
    });
  });

  it('creates and edits a daily limit and shows today’s status', async () => {
    const { storage } = renderSettings();
    await screen.findByRole('region', { name: 'Calendar' });
    const dialog = await openTab('budget');
    expect(await within(dialog).findByRole('heading', { name: 'Attention Budget' })).toBeInTheDocument();
    expect(
      within(dialog).getByText('No limits yet. Add the apps and sites you want a daily allowance for.'),
    ).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Add limit' }));
    const editor = await within(dialog).findByRole('region', { name: 'Limit editor' });
    fireEvent.change(within(editor).getByLabelText('Limit name'), { target: { value: 'Social' } });
    fireEvent.change(within(editor).getByLabelText('Minutes per day'), { target: { value: '15' } });
    fireEvent.click(within(editor).getByRole('button', { name: 'Monday' }));
    fireEvent.change(within(editor).getByLabelText('Add website'), { target: { value: 'reddit.com' } });
    fireEvent.click(within(editor).getByRole('button', { name: 'Add website' }));
    expect(await within(editor).findByText('reddit.com')).toBeInTheDocument();
    fireEvent.change(within(editor).getByLabelText('App name'), { target: { value: 'Slack' } });
    fireEvent.change(within(editor).getByLabelText('Bundle id'), { target: { value: 'com.tinyspeck.slackmacgap' } });
    fireEvent.click(within(editor).getByRole('button', { name: 'Add desktop app' }));
    expect(await within(editor).findByText(/Slack/)).toBeInTheDocument();

    await waitFor(async () => {
      const settings = await list<{ limits: Array<{ name: string; limitMinutes: number; weekdays: number[]; items: unknown[] }> }>(
        storage,
        'attentionBudgetSettings',
      );
      const limit = settings[0]?.limits[0];
      expect(limit?.name).toBe('Social');
      expect(limit?.limitMinutes).toBe(15);
      expect(limit?.weekdays).not.toContain(1);
      expect(limit?.items).toHaveLength(2);
    });

    fireEvent.click(within(dialog).getByRole('switch', { name: 'Turn on Attention Budget' }));
    await waitFor(async () => {
      const toolkit = await list<ToolkitSettings>(storage, 'toolkitSettings');
      expect(toolkit[0]?.extensions.attentionBudget).toBe(true);
    });

    expect(await within(dialog).findByText(/0 min of 15 min used · Open/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Reopen apps and sites today' })).toBeDisabled();
    expect(within(dialog).getByText('Nothing is closed right now.')).toBeInTheDocument();
  });

  it('force unlocks today’s budget through the desktop bridge', async () => {
    const storage = new MemoryStorageAdapter();
    const store = createLocalStore(storage);
    const limit = await createBudgetLimit(
      store,
      {
        name: 'Social',
        limitMinutes: 1,
        items: [{ kind: 'desktop_app', bundleId: 'com.tinyspeck.slackmacgap', name: 'Slack', icon: null }],
      },
      new Date(),
    );
    const today = toDateKey(new Date());
    const day = await getAttentionBudgetDay(store, today);
    await saveAttentionBudgetDay(store, { ...day, usedMs: { [limit.id]: 60_000 }, reached: [limit.id] });
    const forceUnlockBudget = vi.fn(async () => day);
    const bridge = createTestBridge({
      blocking: { forceUnlockBudget, listInstalledApps: vi.fn(async () => []) } as unknown as BlockingBridge,
    });
    renderSettings('darwin', { storage, bridge });
    await screen.findByRole('region', { name: 'Calendar' });
    const dialog = await openTab('budget');
    const button = await within(dialog).findByRole('button', { name: 'Reopen apps and sites today' });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    await waitFor(() => expect(forceUnlockBudget).toHaveBeenCalledTimes(1));
    const stored = await getAttentionBudgetDay(store, today);
    expect(stored.usedMs[limit.id]).toBe(60_000);
    expect(stored.unlockedToday[limit.id]).toBeUndefined();
  });
});

describe('Top Thing settings', () => {
  it('toggles options, enables the extension and shows the 7 day history', async () => {
    const { storage } = renderSettings();
    await screen.findByRole('region', { name: 'Calendar' });
    const dialog = await openTab('top-thing');
    expect(await within(dialog).findByRole('heading', { name: 'Top Thing' })).toBeInTheDocument();
    expect(within(dialog).getByText(/No top thing yet/)).toBeInTheDocument();
    expect(within(dialog).getByText('Last 7 days · set on 0, done on 0')).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('switch', { name: 'Turn on Top Thing' }));
    await waitFor(async () => {
      const toolkit = await list<ToolkitSettings>(storage, 'toolkitSettings');
      expect(toolkit[0]?.extensions.topThing).toBe(true);
    });

    fireEvent.click(within(dialog).getByRole('switch', { name: 'Ask what you got done' }));
    fireEvent.click(within(dialog).getByRole('switch', { name: "Lock distractions until it's done" }));
    await waitFor(async () => {
      const settings = await list<TopThingSettings>(storage, 'topThingSettings');
      expect(settings[0]?.doneNote).toBe(false);
      expect(settings[0]?.keepClosed).toBe(false);
    });

    expect(within(dialog).getByRole('button', { name: "Clear today's top thing" })).toBeDisabled();
    expect(within(dialog).getByText('Nothing is locked right now.')).toBeInTheDocument();
  });

  it('reports a planned Top Thing as not locking when no preset locks during Top Thing', async () => {
    const storage = new MemoryStorageAdapter();
    const store = createLocalStore(storage);
    const now = new Date();
    const today = toDateKey(now);
    const task = taskSchema.parse({
      id: newTaskId(),
      title: 'Write the report',
      notes: '',
      goalId: null,
      estimatedMinutes: null,
      deadline: null,
      plannedFor: null,
      plannedOrder: null,
      isHabit: false,
      recurrence: null,
      completedAt: null,
      createdAt: now.toISOString(),
    });
    await store.tasks.save(task);
    await store.topThingDays.save(
      topThingDaySchema.parse({
        id: today,
        date: today,
        state: 'planned',
        taskId: task.id,
        presetId: null,
        lockOff: false,
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
      }),
    );
    await store.topThingSettings.save(topThingSettingsSchema.parse({ id: 'topThing', keepClosed: true }));
    await store.blockingPresets.save(
      blockingPresetSchema.parse({
        id: newBlockingPresetId(),
        name: 'Focus only',
        mode: 'block',
        websites: [],
        desktopApps: [],
        locksDuring: { focus: true, sleep: false, protectedTime: false, topThing: false },
        order: 0,
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
      }),
    );
    renderSettings('darwin', { storage });
    await screen.findByRole('region', { name: 'Calendar' });
    const dialog = await openTab('top-thing');
    expect(await within(dialog).findByText('Write the report')).toBeInTheDocument();
    expect(within(dialog).getByText('Planned · not locking')).toBeInTheDocument();
  });

  it('reports a planned Top Thing as locking when a preset locks during Top Thing', async () => {
    const storage = new MemoryStorageAdapter();
    const store = createLocalStore(storage);
    const now = new Date();
    const today = toDateKey(now);
    const task = taskSchema.parse({
      id: newTaskId(),
      title: 'Write the report',
      notes: '',
      goalId: null,
      estimatedMinutes: null,
      deadline: null,
      plannedFor: null,
      plannedOrder: null,
      isHabit: false,
      recurrence: null,
      completedAt: null,
      createdAt: now.toISOString(),
    });
    await store.tasks.save(task);
    await store.topThingDays.save(
      topThingDaySchema.parse({
        id: today,
        date: today,
        state: 'planned',
        taskId: task.id,
        presetId: null,
        lockOff: false,
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
      }),
    );
    await store.topThingSettings.save(topThingSettingsSchema.parse({ id: 'topThing', keepClosed: true }));
    await store.blockingPresets.save(
      blockingPresetSchema.parse({
        id: newBlockingPresetId(),
        name: 'Top Thing lock',
        mode: 'block',
        websites: [],
        desktopApps: [],
        locksDuring: { focus: false, sleep: false, protectedTime: false, topThing: true },
        order: 0,
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
      }),
    );
    renderSettings('darwin', { storage });
    await screen.findByRole('region', { name: 'Calendar' });
    const dialog = await openTab('top-thing');
    expect(await within(dialog).findByText('Write the report')).toBeInTheDocument();
    expect(within(dialog).getByText('Planned · locking')).toBeInTheDocument();
  });

  it('lists the new tabs in the settings navigation', async () => {
    renderSettings();
    await screen.findByRole('region', { name: 'Calendar' });
    const dialog = await openTab('general');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Distraction Blocking' }));
    expect(await within(dialog).findByRole('heading', { name: 'Distraction Blocking' })).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Attention Budget' }));
    expect(await within(dialog).findByRole('heading', { name: 'Attention Budget' })).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Top Thing' }));
    expect(await within(dialog).findByRole('heading', { name: 'Top Thing' })).toBeInTheDocument();
  });
});
