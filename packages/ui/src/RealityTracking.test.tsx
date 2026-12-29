import { createMemoryHistory } from '@tanstack/react-router';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MemoryStorageAdapter,
  TRACKING_FILLED_IN_LABEL,
  TRACKING_HIDDEN_TITLE,
  blockSchema,
  focusSessionSchema,
  newBlockId,
  newFocusSessionId,
  newGoalId,
  newTaskId,
  taskSchema,
  toDateKey,
  type Block,
  type FocusQualityBreakdown,
  type FocusSession,
  type Goal,
  type PrivacyBlocklist,
  type Task,
  type TrackingCard,
  type TrackingChunk,
  type TrackingPrefs,
} from '@superfocus/core';
import { App } from './App';
import { FocusSummary } from './components/focus/FocusSummary';
import { createAppRouter } from './router';
import { useUiStore } from './state/uiStore';
import { createTestBridge, seedCompletedOnboarding } from './test/helpers';
import { renderWithProviders } from './test/render';
import type { TrackingBridge } from './lib/windows';

let NOW: Date;
let TODAY: string;

function denseBeats(
  startMs: number,
  endMs: number,
  fields: { front: string; frontName: string; title: string; blocked?: boolean; allowed?: boolean },
) {
  const beats = [];
  for (let ms = startMs; ms < endMs; ms += 5_000) {
    beats.push({
      ts: new Date(ms).toISOString(),
      afk: false,
      front: fields.front,
      frontName: fields.frontName,
      title: fields.title,
      blocked: fields.blocked ?? false,
      allowed: fields.allowed ?? true,
      idleSeconds: 0,
    });
  }
  return beats;
}

function seedTrackingFixture() {
  const goalId = newGoalId();
  const taskId = newTaskId();
  const blockId = newBlockId();
  const sessionId = newFocusSessionId();
  const start = NOW.getTime() - 60 * 60_000;
  const task: Task = taskSchema.parse({
    id: taskId,
    title: 'Write tracking tests',
    notes: '',
    goalId,
    estimatedMinutes: 60,
    deadline: null,
    plannedFor: TODAY,
    plannedOrder: 0,
    completedAt: null,
    isHabit: false,
    recurrence: null,
    createdAt: new Date(start).toISOString(),
    updatedAt: new Date(start).toISOString(),
    order: 0,
  });
  const block: Block = blockSchema.parse({
    id: blockId,
    title: 'Write tracking tests',
    notes: '',
    type: 'task',
    startTime: new Date(start).toISOString(),
    endTime: new Date(start + 60 * 60_000).toISOString(),
    goalId,
    taskId,
    isCompleted: false,
    isAllDay: false,
    ritual: null,
    recurrence: null,
    createdAt: new Date(start).toISOString(),
  });
  const session: FocusSession = focusSessionSchema.parse({
    id: sessionId,
    blockId,
    taskId,
    status: 'ended',
    startedAt: new Date(start).toISOString(),
    endedAt: new Date(start + 60 * 60_000).toISOString(),
    pauses: [],
    plannedDurationMs: 60 * 60_000,
    actualFocusDurationMs: 60 * 60_000,
    occurrenceDate: TODAY,
  });
  const chunk: TrackingChunk = {
    id: `chunk-${start}`,
    startedAtMs: start,
    endedAtMs: start + 35 * 60_000,
    frameTimestampsMs: [],
    heartbeats: [
      ...denseBeats(start, start + 20 * 60_000, {
        front: 'com.microsoft.VSCode',
        frontName: 'Code',
        title: 'tracking.test.ts — hyperfocus',
      }),
      ...denseBeats(start + 20 * 60_000, start + 30 * 60_000, {
        front: 'com.tinyspeck.slackmacgap',
        frontName: 'Slack',
        title: '#general — Slack',
      }),
      ...denseBeats(start + 30 * 60_000, start + 35 * 60_000, {
        front: 'com.1password.1password',
        frontName: '1Password',
        title: TRACKING_HIDDEN_TITLE,
        blocked: true,
        allowed: false,
      }),
    ],
    videoFile: `videos/${start}.mp4`,
    videoBytes: 1234,
    timezone: 'local',
    platform: 'darwin',
    createdAt: new Date(start).toISOString(),
  };
  const idle = {
    id: `idle-${start + 35 * 60_000}`,
    startedAtMs: start + 35 * 60_000,
    endedAtMs: start + 40 * 60_000,
    timezone: 'local',
    createdAt: new Date(start).toISOString(),
  };
  return { goalId, task, block, session, chunk, idle };
}

async function seedFixture(storage: MemoryStorageAdapter) {
  const fixture = seedTrackingFixture();
  await storage.put('tasks', fixture.task.id, fixture.task);
  await storage.put('blocks', fixture.block.id, fixture.block);
  await storage.put('focusSessions', fixture.session.id, fixture.session);
  await storage.put('trackingChunks', fixture.chunk.id, fixture.chunk);
  await storage.put('trackingIdleSpans', fixture.idle.id, fixture.idle);
  return fixture;
}

function renderApp(options: { storage?: MemoryStorageAdapter; bridge?: ReturnType<typeof createTestBridge> } = {}) {
  const storage = options.storage ?? new MemoryStorageAdapter();
  seedCompletedOnboarding(storage);
  const router = createAppRouter({ history: createMemoryHistory({ initialEntries: ['/'] }) });
  render(
    <App
      router={router}
      storage={storage}
      environment={{ platform: 'darwin', bridge: options.bridge ?? createTestBridge() }}
    />,
  );
  return { router, storage };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 29, 12, 0, 0));
  NOW = new Date();
  TODAY = toDateKey(NOW);
  useUiStore.setState({
    theme: 'light',
    view: 'day',
    currentDate: TODAY,
    settingsOpen: false,
    settingsTab: 'general',
    rightPanelVisible: true,
    selectedBlockId: null,
    selectedOccurrenceDate: null,
    selectedGoalId: null,
    walkthroughActive: false,
    walkthroughStep: 0,
    shortcutsHelpOpen: false,
    seasonFlow: null,
    coachHandoff: null,
    railCollapsed: false,
    railWidth: 224,
    allDayCollapsed: false,
    stackRowCollapsed: false,
  });
  document.documentElement.classList.remove('dark');
  document.documentElement.removeAttribute('data-theme');
});

afterEach(() => {
  vi.useRealTimers();
});

function trackingBridge(options: {
  prefs?: Partial<TrackingPrefs>;
  storage?: MemoryStorageAdapter;
  blocklist?: PrivacyBlocklist;
} = {}) {
  let blocklist: PrivacyBlocklist = options.blocklist ?? {
    blockedIdentifiers: ['com.tinyspeck.slackmacgap'],
    urlPatterns: [],
    useDefaults: true,
  };
  let prefs: TrackingPrefs = {
    canTrack: true,
    autoTracking: true,
    screenGranted: false,
    screenPrompted: false,
    axGranted: false,
    introSeen: true,
    blocklist,
    captureStartedMs: NOW.getTime() - 60 * 60_000,
    ...options.prefs,
  };
  const bridge: TrackingBridge = {
    getPrefs: vi.fn(async () => ({ ...prefs, blocklist })),
    toggleAutoTracking: vi.fn(async () => {
      prefs = { ...prefs, autoTracking: !prefs.autoTracking };
      return prefs.autoTracking;
    }),
    setPrivacyBlocklist: vi.fn(async (next: PrivacyBlocklist) => {
      blocklist = next;
      prefs = { ...prefs, blocklist: next };
      return next;
    }),
    listApps: vi.fn(async () => [
      { bundleId: 'com.tinyspeck.slackmacgap', name: 'Slack' },
      { bundleId: 'com.apple.Safari', name: 'Safari' },
      { bundleId: 'com.1password.1password', name: '1Password' },
    ]),
    requestScreenRecording: vi.fn(async () => {
      prefs = { ...prefs, screenGranted: true };
      return true;
    }),
    requestAccessibility: vi.fn(async () => {
      prefs = { ...prefs, axGranted: true };
      return true;
    }),
    deleteData: vi.fn(async () => {
      if (options.storage) {
        await options.storage.clear('trackingChunks');
        await options.storage.clear('trackingIdleSpans');
        await options.storage.clear('trackingCards');
      }
    }),
  };
  return { bridge, getBlocklist: () => blocklist };
}

describe('Reality Tracking in Day view', () => {
  it('shows reality lane segments, tracking since, fill idle time and the focus quality breakdown', async () => {
    const storage = new MemoryStorageAdapter();
    await seedFixture(storage);
    renderApp({ storage });

    await screen.findByRole('region', { name: 'Calendar' });
    const lane = await waitFor(() => {
      const element = document.querySelector(`[data-testid="reality-lane-${TODAY}"]`);
      if (!element) throw new Error('lane missing');
      return element as HTMLElement;
    });
    await within(lane).findByText('tracking.test.ts — hyperfocus');
    expect(within(lane).getByText('Distraction · Slack: #general — Slack')).toBeInTheDocument();
    expect(within(lane).getByText('Hidden by your privacy settings')).toBeInTheDocument();
    expect(within(lane).getByText('Idle')).toBeInTheDocument();
    expect(within(lane).getByText('Not tracked')).toBeInTheDocument();
    expect(screen.getAllByText(/Tracking since/).length).toBeGreaterThan(0);

    const breakdown = await screen.findByTestId('focus-quality-breakdown');
    await within(breakdown).findByText('Focus quality breakdown');
    expect(within(breakdown).getByText('57%')).toBeInTheDocument();
    expect(within(breakdown).getByText('Write tracking tests')).toBeInTheDocument();
    expect(breakdown.querySelector('[data-breakdown-row="distraction"]')).toHaveTextContent(
      'Distraction · Slack: #general — Slack',
    );
    expect(breakdown.querySelector('[data-breakdown-row="not-tracked"]')).toHaveTextContent('Not tracked');

    fireEvent.click(within(lane).getByRole('button', { name: 'Fill in idle time' }));
    const dialog = await screen.findByRole('dialog', { name: 'Fill in idle time' });
    const input = within(dialog).getByPlaceholderText('What were you doing?');
    fireEvent.change(input, { target: { value: 'Deep work' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(async () => {
      const cards = (await storage.list('trackingCards')) as unknown as TrackingCard[];
      expect(cards).toHaveLength(1);
      expect(cards[0]).toMatchObject({ label: 'Deep work', kind: 'idle-fill' });
    });
    await within(lane).findByText('Deep work');
    expect(within(lane).getByText('Filled in')).toBeInTheDocument();
    await waitFor(() => expect(within(breakdown).getByText('63%')).toBeInTheDocument());
    expect(breakdown.querySelector('[data-breakdown-row="filled"]')).toHaveTextContent(
      `${TRACKING_FILLED_IN_LABEL}: Deep work`,
    );
  });

  it('fills idle time from the focus quality breakdown button', async () => {
    const storage = new MemoryStorageAdapter();
    await seedFixture(storage);
    renderApp({ storage });
    const breakdown = await screen.findByTestId('focus-quality-breakdown');
    await within(breakdown).findByText('Fill in idle time');
    fireEvent.click(within(breakdown).getByRole('button', { name: /Fill in idle time/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Fill in idle time' });
    fireEvent.change(within(dialog).getByLabelText('What were you doing?'), { target: { value: 'Planning' } });
    fireEvent.keyDown(within(dialog).getByLabelText('What were you doing?'), { key: 'Enter' });
    await waitFor(async () => {
      const cards = (await storage.list('trackingCards')) as unknown as TrackingCard[];
      expect(cards[0]?.label).toBe('Planning');
    });
  });

  it('shows Tracking since and toggles tracking from the Reality Tracking popover', async () => {
    const storage = new MemoryStorageAdapter();
    const tracking = trackingBridge();
    const bridge = createTestBridge({
      getAppInfo: vi.fn(async () => ({
        platform: 'darwin',
        version: '1.0.0',
        openAtLogin: false,
        screenPermission: 'granted',
        accessibilityPermission: true,
        shortcutsRegistered: {},
      })),
      tracking: tracking.bridge,
    });
    renderApp({ storage, bridge });
    await screen.findByRole('region', { name: 'Calendar' });
    fireEvent.click(screen.getByRole('button', { name: 'Reality Tracking' }));
    expect(await screen.findByTestId('tracking-since')).toHaveTextContent('Tracking since');
    const toggle = screen.getByRole('switch', { name: 'Track what you work on during focus' });
    expect(toggle).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(toggle);
    await waitFor(() => expect(tracking.bridge.toggleAutoTracking).toHaveBeenCalled());
    await waitFor(() => expect(toggle).toHaveAttribute('aria-checked', 'false'));
  });
});

describe('Reality Tracking settings', () => {
  async function openDesktopTab() {
    act(() => useUiStore.getState().openSettings('desktop'));
    return await screen.findByRole('dialog', { name: 'Settings' });
  }

  it('edits the privacy blocklist, requests permissions and deletes stored tracking data', async () => {
    const storage = new MemoryStorageAdapter();
    await seedFixture(storage);
    const tracking = trackingBridge({ storage });
    const bridge = createTestBridge({
      getAppInfo: vi.fn(async () => ({
        platform: 'darwin',
        version: '1.0.0',
        openAtLogin: false,
        screenPermission: 'denied',
        accessibilityPermission: false,
        shortcutsRegistered: {},
      })),
      tracking: tracking.bridge,
    });
    renderApp({ storage, bridge });
    const dialog = await openDesktopTab();
    await within(dialog).findByText('Privacy blocklist');

    expect(within(dialog).getByText(/Screen Recording: Denied/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Request Screen Recording' }));
    await waitFor(() => expect(tracking.bridge.requestScreenRecording).toHaveBeenCalled());
    await waitFor(() => expect(within(dialog).getByText(/Screen Recording: Granted/)).toBeInTheDocument());
    fireEvent.click(within(dialog).getByRole('button', { name: 'Request Accessibility' }));
    await waitFor(() => expect(tracking.bridge.requestAccessibility).toHaveBeenCalled());
    await waitFor(() => expect(within(dialog).getByText(/Accessibility: Granted/)).toBeInTheDocument());

    await within(dialog).findByText('1Password');
    const removeSlack = await within(dialog).findByRole('button', {
      name: 'Remove Slack from privacy blocklist',
    });
    fireEvent.click(removeSlack);
    await waitFor(() => expect(tracking.bridge.setPrivacyBlocklist).toHaveBeenCalled());
    expect(tracking.getBlocklist().blockedIdentifiers).toEqual([]);

    const select = within(dialog).getByLabelText('Add blocked app') as HTMLSelectElement;
    await waitFor(() => expect(within(select).getByRole('option', { name: 'Safari' })).toBeInTheDocument());
    fireEvent.change(select, { target: { value: 'com.apple.Safari' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add app' }));
    await waitFor(() => expect(tracking.getBlocklist().blockedIdentifiers).toContain('com.apple.Safari'));
    await within(dialog).findByRole('button', { name: 'Remove Safari from privacy blocklist' });

    const stored = within(dialog).getByTestId('stored-tracking-data');
    expect(stored).toHaveTextContent('1 chunk · 0 cards');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete stored tracking data' }));
    const confirm = await screen.findByRole('dialog', { name: 'Delete stored tracking data' });
    fireEvent.click(within(confirm).getByRole('button', { name: 'Cancel' }));
    expect(tracking.bridge.deleteData).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete stored tracking data' }));
    const confirmAgain = await screen.findByRole('dialog', { name: 'Delete stored tracking data' });
    fireEvent.click(within(confirmAgain).getByRole('button', { name: 'Delete tracking data' }));
    await waitFor(() => expect(tracking.bridge.deleteData).toHaveBeenCalled());
    await waitFor(() => expect(stored).toHaveTextContent('0 chunks · 0 cards'));
  });

  it('shows live permission status from tracking prefs and toggles tracking through the bridge', async () => {
    const storage = new MemoryStorageAdapter();
    const tracking = trackingBridge({
      prefs: { autoTracking: false, screenGranted: true, axGranted: true },
    });
    const bridge = createTestBridge({
      getAppInfo: vi.fn(async () => ({
        platform: 'darwin',
        version: '1.0.0',
        openAtLogin: false,
        screenPermission: 'denied',
        accessibilityPermission: false,
        shortcutsRegistered: {},
      })),
      tracking: tracking.bridge,
    });
    renderApp({ storage, bridge });
    const dialog = await openDesktopTab();
    await within(dialog).findByText('Privacy blocklist');
    await waitFor(() =>
      expect(within(dialog).getByText('Screen Recording: Granted · Accessibility: Granted')).toBeInTheDocument(),
    );
    fireEvent.click(within(dialog).getByRole('switch', { name: 'Track what you work on during focus' }));
    await waitFor(() => expect(tracking.bridge.toggleAutoTracking).toHaveBeenCalledTimes(1));
  });

  it('shows default-covered apps as non-removable until the default list is turned off', async () => {
    const storage = new MemoryStorageAdapter();
    const blocklist: PrivacyBlocklist = {
      blockedIdentifiers: ['com.1password.1password'],
      urlPatterns: [],
      useDefaults: true,
    };
    const tracking = trackingBridge({ blocklist });
    renderApp({ storage, bridge: createTestBridge({ tracking: tracking.bridge }) });
    const dialog = await openDesktopTab();
    await within(dialog).findByText('Privacy blocklist');
    await waitFor(() => expect(within(dialog).getAllByText('1Password')).toHaveLength(1));
    expect(
      within(dialog).queryByRole('button', { name: 'Remove 1Password from privacy blocklist' }),
    ).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('switch', { name: 'Use default privacy list' }));
    await waitFor(() => expect(tracking.getBlocklist().useDefaults).toBe(false));
    const remove = await within(dialog).findByRole('button', {
      name: 'Remove 1Password from privacy blocklist',
    });
    fireEvent.click(remove);
    await waitFor(() => expect(tracking.getBlocklist().blockedIdentifiers).toEqual([]));
    expect(tracking.bridge.setPrivacyBlocklist).toHaveBeenLastCalledWith({
      blockedIdentifiers: [],
      urlPatterns: [],
      useDefaults: false,
    });
  });

  it('keeps a custom entry matching a default hint visible and non-removable while defaults are on', async () => {
    const storage = new MemoryStorageAdapter();
    const blocklist: PrivacyBlocklist = {
      blockedIdentifiers: ['1password'],
      urlPatterns: [],
      useDefaults: true,
    };
    const tracking = trackingBridge({ blocklist });
    renderApp({ storage, bridge: createTestBridge({ tracking: tracking.bridge }) });
    const dialog = await openDesktopTab();
    await within(dialog).findByText('Privacy blocklist');
    await waitFor(() => expect(within(dialog).getAllByText('1Password')).toHaveLength(1));
    expect(
      within(dialog).queryByRole('button', { name: 'Remove 1Password from privacy blocklist' }),
    ).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('switch', { name: 'Use default privacy list' }));
    await waitFor(() => expect(tracking.getBlocklist().useDefaults).toBe(false));
    const remove = await within(dialog).findByRole('button', {
      name: 'Remove 1Password from privacy blocklist',
    });
    fireEvent.click(remove);
    await waitFor(() => expect(tracking.getBlocklist().blockedIdentifiers).toEqual([]));
  });

  it('waits for tracking prefs before allowing privacy blocklist edits', async () => {
    const storage = new MemoryStorageAdapter();
    let resolvePrefs: (prefs: TrackingPrefs) => void = () => undefined;
    const pending = new Promise<TrackingPrefs>((resolve) => {
      resolvePrefs = resolve;
    });
    const blocklist: PrivacyBlocklist = {
      blockedIdentifiers: ['com.apple.Safari'],
      urlPatterns: [],
      useDefaults: false,
    };
    const tracking = trackingBridge({ blocklist });
    tracking.bridge.getPrefs = vi.fn(() => pending);
    renderApp({ storage, bridge: createTestBridge({ tracking: tracking.bridge }) });
    const dialog = await openDesktopTab();
    await within(dialog).findByText('Privacy blocklist');
    expect(within(dialog).getByText('Loading privacy blocklist…')).toBeInTheDocument();
    expect(within(dialog).getByRole('switch', { name: 'Use default privacy list' })).toBeDisabled();
    expect(
      within(dialog).queryByRole('button', { name: 'Remove Safari from privacy blocklist' }),
    ).not.toBeInTheDocument();
    expect(within(dialog).queryByLabelText('Add blocked app')).not.toBeInTheDocument();
    resolvePrefs({
      canTrack: true,
      autoTracking: false,
      screenGranted: true,
      screenPrompted: false,
      axGranted: true,
      introSeen: true,
      blocklist,
      captureStartedMs: null,
    });
    await within(dialog).findByRole('button', { name: 'Remove Safari from privacy blocklist' });
    expect(within(dialog).getByRole('switch', { name: 'Use default privacy list' })).toBeEnabled();
    expect(tracking.bridge.setPrivacyBlocklist).not.toHaveBeenCalled();
  });

  it('deletes local tracking data and shows defaults when no desktop bridge is present', async () => {
    const storage = new MemoryStorageAdapter();
    await seedFixture(storage);
    renderApp({ storage, bridge: createTestBridge() });
    const dialog = await openDesktopTab();
    await within(dialog).findByText('Privacy blocklist');
    expect(within(dialog).getByText('Editing the privacy blocklist is available in the desktop app.')).toBeInTheDocument();
    expect(within(dialog).getByText('1password')).toBeInTheDocument();
    const stored = within(dialog).getByTestId('stored-tracking-data');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete stored tracking data' }));
    const confirm = await screen.findByRole('dialog', { name: 'Delete stored tracking data' });
    fireEvent.click(within(confirm).getByRole('button', { name: 'Delete tracking data' }));
    await waitFor(async () => {
      expect(await storage.list('trackingChunks')).toEqual([]);
      expect(await storage.list('trackingIdleSpans')).toEqual([]);
    });
    await waitFor(() => expect(stored).toHaveTextContent('0 chunks · 0 cards'));
  });
});

describe('Focus summary breakdown', () => {
  it('renders the session focus quality breakdown rows', () => {
    const breakdown: FocusQualityBreakdown = {
      startedAtMs: NOW.getTime() - 30 * 60_000,
      endedAtMs: NOW.getTime(),
      totalMinutes: 25,
      trackedMinutes: 25,
      untrackedMinutes: 5,
      taskWork: [
        {
          key: 'task:1',
          label: 'Write tracking tests',
          app: null,
          title: null,
          minutes: 15,
          durationMs: 15 * 60_000,
          taskId: null,
          blockId: null,
          goalId: null,
          filled: false,
        },
      ],
      blockWork: [],
      otherWork: [
        {
          key: 'Filled in|Deep work',
          label: 'Deep work',
          app: 'Filled in',
          title: 'Deep work',
          minutes: 5,
          durationMs: 5 * 60_000,
          taskId: null,
          blockId: null,
          goalId: null,
          filled: true,
        },
      ],
      pulledAway: [
        {
          key: 'Slack|#general',
          label: '#general',
          app: 'Slack',
          title: '#general',
          minutes: 5,
          durationMs: 5 * 60_000,
          taskId: null,
          blockId: null,
          goalId: null,
          filled: false,
        },
      ],
      filledMinutes: 5,
      focusScore: 80,
      fillableSpans: [],
    };
    const goals: Goal[] = [];
    const { getByTestId } = renderWithProviders(
      <FocusSummary
        summary={{
          sessionId: 'session-1' as never,
          label: 'Write tracking tests',
          focusedMs: 30 * 60_000,
          pausedMs: 0,
          quality: 80,
          qualityCopy: 'Solid focus with a few distractions',
          taskId: null,
          blockId: null,
          taskTitle: 'Write tracking tests',
          finishable: true,
          taskFinished: null,
          energyRating: null,
          reflection: null,
          assessment: null,
        }}
        remainingBlocks={[]}
        plannedTasks={[]}
        onCommand={vi.fn()}
        onClose={vi.fn()}
        breakdown={breakdown}
        goals={goals}
      />,
    );
    const section = getByTestId('session-focus-breakdown');
    expect(section).toHaveTextContent('Focus quality breakdown');
    expect(section).toHaveTextContent('Write tracking tests');
    expect(section).toHaveTextContent('Filled in: Deep work');
    expect(section).toHaveTextContent('Distraction · Slack: #general');
    expect(section).toHaveTextContent('Not tracked');
  });

  it('renders sub-minute breakdown rows with duration percentages', () => {
    const breakdown: FocusQualityBreakdown = {
      startedAtMs: NOW.getTime() - 30_000,
      endedAtMs: NOW.getTime(),
      totalMinutes: 1,
      trackedMinutes: 1,
      untrackedMinutes: 0,
      taskWork: [
        {
          key: 'task:short',
          label: 'Quick task',
          app: null,
          title: null,
          minutes: 0,
          durationMs: 20_000,
          taskId: null,
          blockId: null,
          goalId: null,
          filled: false,
        },
      ],
      blockWork: [],
      otherWork: [],
      pulledAway: [
        {
          key: 'Slack|#general',
          label: '#general',
          app: 'Slack',
          title: '#general',
          minutes: 0,
          durationMs: 10_000,
          taskId: null,
          blockId: null,
          goalId: null,
          filled: false,
        },
      ],
      filledMinutes: 0,
      focusScore: 67,
      fillableSpans: [],
    };
    const { getByTestId } = renderWithProviders(
      <FocusSummary
        summary={{
          sessionId: 'session-short' as never,
          label: 'Quick task',
          focusedMs: 30_000,
          pausedMs: 0,
          quality: 67,
          qualityCopy: 'Short session',
          taskId: null,
          blockId: null,
          taskTitle: 'Quick task',
          finishable: true,
          taskFinished: null,
          energyRating: null,
          reflection: null,
          assessment: null,
        }}
        remainingBlocks={[]}
        plannedTasks={[]}
        onCommand={vi.fn()}
        onClose={vi.fn()}
        breakdown={breakdown}
        goals={[]}
      />,
    );
    const section = getByTestId('session-focus-breakdown');
    expect(section).toHaveTextContent('Focus quality breakdown');
    expect(section).toHaveTextContent('Quick task');
    expect(section).toHaveTextContent('67%');
    expect(section).toHaveTextContent('Distraction · Slack: #general');
    expect(section).toHaveTextContent('33%');
  });
});
