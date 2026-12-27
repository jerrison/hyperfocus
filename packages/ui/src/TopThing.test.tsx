import { createMemoryHistory } from '@tanstack/react-router';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MemoryStorageAdapter,
  attentionBudgetDaySchema,
  blockingPresetSchema,
  createLocalStore,
  defaultToolkitSettings,
  focusSessionSchema,
  newBlockingPresetId,
  newFocusSessionId,
  newTaskId,
  taskSchema,
  toDateKey,
  type AttentionBudgetLimitId,
  type BlockingPreset,
  type FocusSession,
  type Task,
  type TopThingDay,
} from '@superfocus/core';
import { App } from './App';
import type { BlockingBridge, DesktopBridge } from './lib/windows';
import { createAppRouter } from './router';
import { useUiStore } from './state/uiStore';
import { createTestBridge, seedCompletedOnboarding } from './test/helpers';

const NOW = new Date();
const TODAY = toDateKey(NOW);

function createBlockingBridge(showShieldResult = true) {
  const blocking: BlockingBridge = {
    listInstalledApps: vi.fn(async () => []),
    listRunningApps: vi.fn(async () => []),
    getStatus: vi.fn(async () => ({
      platform: 'darwin',
      helperAvailable: true,
      helperPath: '/fake/sffocuswatch',
      enforcing: false,
      activeWindowCount: 0,
    })),
    showShield: vi.fn(async () => showShieldResult),
    applyHosts: vi.fn(async () => ({ applied: true, websites: ['x.com'], hostsFilePath: '/tmp/hosts' })),
    removeHosts: vi.fn(async () => ({ applied: false, hostsFilePath: '/tmp/hosts' })),
    generateExtension: vi.fn(async () => ({ dir: '/tmp/ext', websites: ['x.com'] })),
    getWebsiteStatus: vi.fn(async () => ({
      running: true,
      port: 47821,
      baseUrl: 'http://127.0.0.1:47821',
      extensionDir: '/tmp/ext',
      hostsFilePath: '/tmp/hosts',
      hostsApplied: false,
      extensionGeneratedAt: null,
    })),
    forceUnlockBudget: vi.fn(async () => ({
      id: TODAY,
      localDate: TODAY,
      usedMs: {},
      warned: [],
      reached: [],
      extendedSeconds: {},
      unlockedToday: {},
    })),
  };
  return blocking;
}

function task(overrides: Partial<Task> = {}): Task {
  return taskSchema.parse({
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
    order: 0,
    createdAt: NOW.toISOString(),
    ...overrides,
  });
}

function session(): FocusSession {
  return focusSessionSchema.parse({
    id: newFocusSessionId(),
    blockId: null,
    taskId: null,
    status: 'active',
    startedAt: new Date(NOW.getTime() - 60_000).toISOString(),
    plannedDurationMs: null,
    pauses: [],
    endedAt: null,
    actualFocusDurationMs: null,
  });
}

function preset(): BlockingPreset {
  return blockingPresetSchema.parse({
    id: newBlockingPresetId(),
    name: 'Deep work',
    mode: 'block',
    websites: ['x.com'],
    desktopApps: [{ bundleId: 'com.tinyspeck.slackmacgap', name: 'Slack', icon: null }],
    locksDuring: { focus: true, sleep: false, protectedTime: false, topThing: false },
    order: 0,
    createdAt: NOW.toISOString(),
    updatedAt: NOW.toISOString(),
  });
}

async function seedStorage(options: { task?: Task; focus?: boolean; preset?: boolean; budgetReached?: boolean } = {}) {
  const storage = new MemoryStorageAdapter();
  seedCompletedOnboarding(storage);
  const store = createLocalStore(storage);
  await store.toolkitSettings.save({
    ...defaultToolkitSettings,
    extensions: {
      ...defaultToolkitSettings.extensions,
      topThing: true,
      distractionBlocking: true,
      attentionBudget: true,
    },
  });
  if (options.task) await store.tasks.save(options.task);
  if (options.focus) await store.focusSessions.save(session());
  if (options.preset) await store.blockingPresets.save(preset());
  if (options.budgetReached) {
    const limitId = '11111111-1111-4111-8111-111111111111' as AttentionBudgetLimitId;
    await store.attentionBudgetSettings.save({
      id: 'budget',
      limits: [
        {
          id: limitId,
          name: 'Social',
          limitMinutes: 10,
          weekdays: [0, 1, 2, 3, 4, 5, 6],
          enabled: true,
          items: [{ kind: 'website', urlPattern: 'x.com' }],
          createdAt: NOW.toISOString(),
          updatedAt: NOW.toISOString(),
        },
      ],
    });
    await store.attentionBudgetDays.save(
      attentionBudgetDaySchema.parse({
        id: TODAY,
        localDate: TODAY,
        usedMs: { [limitId]: 10 * 60_000 },
      }),
    );
  }
  return storage;
}

function renderFocus(storage: MemoryStorageAdapter, bridge?: DesktopBridge) {
  const router = createAppRouter({ history: createMemoryHistory({ initialEntries: ['/focus'] }) });
  render(<App router={router} storage={storage} environment={{ platform: 'darwin', bridge }} />);
}

beforeEach(() => {
  useUiStore.setState({
    theme: 'light',
    view: 'day',
    currentDate: TODAY,
    settingsOpen: false,
    walkthroughActive: false,
    shortcutsHelpOpen: false,
    toolkitSection: null,
  });
});

describe('Top Thing on the Focus page', () => {
  it('sets a top thing, marks it done with a note and saves it to the journal', async () => {
    const item = task();
    const storage = await seedStorage({ task: item });
    renderFocus(storage);

    const card = await screen.findByRole('region', { name: 'Top Thing' });
    expect(within(card).getByText('No top thing yet')).toBeInTheDocument();
    expect(within(card).getByText('Pick one task to be your one thing for today.')).toBeInTheDocument();

    fireEvent.change(within(card).getByLabelText('Top Thing task'), { target: { value: item.id } });
    fireEvent.click(within(card).getByRole('button', { name: 'Set as top thing' }));
    expect(await screen.findByText('Top Thing set')).toBeInTheDocument();
    await waitFor(() => expect(within(card).getByText('Write the report')).toBeInTheDocument());
    expect(within(card).getByText('Lock distractions until it’s done')).toBeInTheDocument();

    fireEvent.click(within(card).getByRole('button', { name: 'Mark done' }));
    const dialog = await screen.findByRole('dialog', { name: 'What did you get done?' });
    expect(within(dialog).getByText("Your coach will see it. It's saved in your Journal too.")).toBeInTheDocument();
    const markDone = within(dialog).getByRole('button', { name: 'Mark done' });
    expect(markDone).toBeDisabled();
    expect(
      within(dialog).getByText('This is your top thing. Share what you got done to mark it done.'),
    ).toBeInTheDocument();

    fireEvent.change(within(dialog).getByLabelText('What did you get done?'), {
      target: { value: 'Finished the draft' },
    });
    fireEvent.click(markDone);
    expect(await screen.findByText('Saved to your Journal too')).toBeInTheDocument();
    await waitFor(() => expect(within(card).getByText('Done for today')).toBeInTheDocument());
    expect(within(card).getByText('Finished the draft')).toBeInTheDocument();

    const store = createLocalStore(storage);
    const days = await store.topThingDays.list();
    expect(days[0]?.state).toBe('done');
    expect(days[0]?.doneNote).toBe('Finished the draft');
    const tasks = await store.tasks.list();
    expect(tasks[0]?.completedAt).not.toBeNull();
    const entries = await store.journalEntries.list();
    expect(entries[0]?.kind).toBe('reflection');
    expect(entries[0]?.body).toBe('Finished the draft');
    expect(entries[0]?.title).toBe('Top Thing: Write the report');
  });

  it('keeps the task open when done for today', async () => {
    const item = task();
    const storage = await seedStorage({ task: item });
    renderFocus(storage);
    const card = await screen.findByRole('region', { name: 'Top Thing' });
    fireEvent.change(within(card).getByLabelText('Top Thing task'), { target: { value: item.id } });
    fireEvent.click(within(card).getByRole('button', { name: 'Set as top thing' }));
    await waitFor(() => expect(within(card).getByText('Write the report')).toBeInTheDocument());

    fireEvent.click(within(card).getByRole('button', { name: 'Mark done' }));
    const dialog = await screen.findByRole('dialog', { name: 'What did you get done?' });
    fireEvent.change(within(dialog).getByLabelText('What did you get done?'), { target: { value: 'Shipped it' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Done for today, keep task open' }));
    await waitFor(() => expect(within(card).getByText('Done for today')).toBeInTheDocument());

    const store = createLocalStore(storage);
    const days = await store.topThingDays.list();
    expect(days[0]?.keepTaskOpen).toBe(true);
    const tasks = await store.tasks.list();
    expect(tasks[0]?.completedAt).toBeNull();
  });

  it('removes the top thing and can skip locking', async () => {
    const item = task();
    const storage = await seedStorage({ task: item });
    renderFocus(storage);
    const card = await screen.findByRole('region', { name: 'Top Thing' });
    fireEvent.change(within(card).getByLabelText('Top Thing task'), { target: { value: item.id } });
    fireEvent.click(within(card).getByLabelText("Lock distractions until it's done"));
    fireEvent.click(within(card).getByRole('button', { name: 'Set as top thing' }));
    await waitFor(() => expect(within(card).getByText('Write the report')).toBeInTheDocument());
    expect(within(card).getByText('Not locking distractions')).toBeInTheDocument();

    fireEvent.click(within(card).getByRole('button', { name: 'Remove as top thing' }));
    expect(await screen.findByText('Removed as top thing')).toBeInTheDocument();
    await waitFor(() => expect(within(card).getByText('No top thing yet')).toBeInTheDocument());
    const store = createLocalStore(storage);
    expect(await store.topThingDays.list()).toHaveLength(0);
  });

  it('shows not locking when the Top Thing lock switch is off', async () => {
    const item = task();
    const storage = await seedStorage({ task: item });
    await createLocalStore(storage).topThingSettings.save({
      id: 'topThing',
      doneNote: true,
      keepClosed: false,
      presetId: null,
    });
    renderFocus(storage);
    const card = await screen.findByRole('region', { name: 'Top Thing' });
    fireEvent.change(within(card).getByLabelText('Top Thing task'), { target: { value: item.id } });
    fireEvent.click(within(card).getByRole('button', { name: 'Set as top thing' }));
    await waitFor(() => expect(within(card).getByText('Write the report')).toBeInTheDocument());
    expect(within(card).getByText('Not locking distractions')).toBeInTheDocument();
  });
});

describe('Blocking and budget card on the Focus page', () => {
  it('lists active locks, opens the shield and links to blocking settings', async () => {
    const storage = await seedStorage({ preset: true, focus: true });
    const blocking = createBlockingBridge(true);
    renderFocus(storage, createTestBridge({ blocking }));

    const card = await screen.findByRole('region', { name: 'Blocking and budget' });
    expect(await within(card).findByText('Deep work')).toBeInTheDocument();
    expect(within(card).getByText(/Focus session/)).toBeInTheDocument();

    fireEvent.click(within(card).getByRole('button', { name: 'Unlock distractions early' }));
    await waitFor(() => expect(blocking.showShield).toHaveBeenCalled());
    expect(screen.queryByText('Nothing is blocked right now.')).not.toBeInTheDocument();

    fireEvent.click(within(card).getByRole('button', { name: 'Manage blocking' }));
    const dialog = await screen.findByRole('dialog', { name: 'Settings' });
    expect(await within(dialog).findByRole('heading', { name: 'Distraction Blocking' })).toBeInTheDocument();
  });

  it('shows nothing blocked when no lock or budget is active', async () => {
    const storage = await seedStorage({});
    const blocking = createBlockingBridge(false);
    renderFocus(storage, createTestBridge({ blocking }));
    const card = await screen.findByRole('region', { name: 'Blocking and budget' });
    expect(within(card).getByText('Nothing is blocked right now.')).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: 'Unlock distractions early' })).toBeDisabled();
  });

  it('shows a closed budget limit and reports when there is no shield to show', async () => {
    const storage = await seedStorage({ budgetReached: true });
    const blocking = createBlockingBridge(false);
    renderFocus(storage, createTestBridge({ blocking }));
    const card = await screen.findByRole('region', { name: 'Blocking and budget' });
    expect(await within(card).findByText('Social')).toBeInTheDocument();
    expect(within(card).getByText(/Closed for today/)).toBeInTheDocument();

    fireEvent.click(within(card).getByRole('button', { name: 'Unlock distractions early' }));
    expect(await screen.findByText('Nothing is blocked right now.')).toBeInTheDocument();
  });
});

describe('Top Thing day records', () => {
  it('renders a planned day from storage', async () => {
    const item = task();
    const storage = await seedStorage({ task: item });
    const store = createLocalStore(storage);
    await store.topThingDays.save({
      id: TODAY,
      date: TODAY,
      state: 'planned',
      taskId: item.id,
      presetId: null,
      lockOff: false,
      doneNote: null,
      doneAt: null,
      keepTaskOpen: false,
      createdAt: NOW.toISOString(),
      updatedAt: NOW.toISOString(),
    } as TopThingDay);
    renderFocus(storage);
    const card = await screen.findByRole('region', { name: 'Top Thing' });
    expect(await within(card).findByText('Write the report')).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: 'Mark done' })).toBeInTheDocument();
  });
});
