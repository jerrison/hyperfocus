import { afterEach, describe, expect, it } from 'vitest';
import {
  MemoryStorageAdapter,
  createLocalStore,
  createTask,
  defaultTrackingSettings,
  newBlockId,
  newGoalId,
  newTaskId,
  toDateKey,
  type Block,
  type ChimePhase,
  type ChimeStyle,
  type CollectionName,
  type DesktopCommand,
  type DesktopSnapshot,
  type LocalStore,
  type SpotlightMode,
} from '@superfocus/core';
import { FocusEngine } from './focusEngine';

const NOW = new Date(2026, 11, 26, 10, 0, 0);

function makeBlock(overrides: Partial<Block> = {}): Block {
  const start = new Date(2026, 11, 26, 10, 0, 0);
  const end = new Date(2026, 11, 26, 11, 0, 0);
  return {
    id: newBlockId(),
    title: 'Deep work',
    notes: '',
    type: 'task',
    startTime: start.toISOString(),
    endTime: end.toISOString(),
    goalId: null,
    taskId: null,
    isCompleted: false,
    isAllDay: false,
    ritual: null,
    recurrence: null,
    recurrenceExceptions: [],
    excludedFromFocusScore: false,
    energyRating: null,
    reflection: null,
    source: 'local',
    externalId: null,
    ...overrides,
  };
}

interface Harness {
  store: LocalStore;
  engine: FocusEngine;
  snapshots: DesktopSnapshot[];
  chimes: { style: ChimeStyle; phase: ChimePhase }[];
  changed: CollectionName[][];
  widgetCommands: DesktopCommand[];
  spotlights: SpotlightMode[];
  openMain: number;
  quit: number;
  setNow: (date: Date) => void;
  setWidgetVisible: (visible: boolean) => void;
}

function createHarness(
  store = createLocalStore(new MemoryStorageAdapter()),
  resolveSummaryOwner?: (command: DesktopCommand) => 'main' | 'widget',
): Harness {
  let now = NOW;
  let widgetVisible = false;
  const harness: Harness = {
    store,
    engine: null as unknown as FocusEngine,
    snapshots: [],
    chimes: [],
    changed: [],
    widgetCommands: [],
    spotlights: [],
    openMain: 0,
    quit: 0,
    setNow: (date) => {
      now = date;
    },
    setWidgetVisible: (visible) => {
      widgetVisible = visible;
    },
  };
  harness.engine = new FocusEngine({
    store,
    theme: () => 'light',
    widgetVisible: () => widgetVisible,
    onSnapshot: (snapshot) => harness.snapshots.push(snapshot),
    onChime: (chime) => harness.chimes.push(chime),
    onStoreChanged: (collections) => harness.changed.push(collections),
    onWidgetCommand: (command) => {
      harness.widgetCommands.push(command);
    },
    onOpenSpotlight: (mode) => harness.spotlights.push(mode),
    onOpenMain: () => {
      harness.openMain += 1;
    },
    onQuit: () => {
      harness.quit += 1;
    },
    resolveSummaryOwner,
    now: () => now,
  });
  return harness;
}

const engines: FocusEngine[] = [];
afterEach(() => {
  for (const engine of engines.splice(0)) engine.stop();
});

describe('FocusEngine', () => {
  it('starts idle and exposes remaining blocks and planned tasks', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    const block = makeBlock();
    await store.blocks.save(block);
    const task = createTask({ title: 'Plan the week', plannedFor: toDateKey(NOW), now: NOW });
    await store.tasks.save(task);
    const harness = createHarness(store);
    engines.push(harness.engine);

    await harness.engine.start();

    expect(harness.engine.snapshot.status).toBe('idle');
    expect(harness.engine.snapshot.remainingBlocks.map((item) => item.taskTitle)).toEqual(['Deep work']);
    expect(harness.engine.snapshot.plannedTasks.map((item) => item.taskTitle)).toEqual(['Plan the week']);
    expect(harness.snapshots.length).toBeGreaterThan(0);
  });

  it('starts a block session, pauses, resumes and finishes with a summary', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    const goalId = newGoalId();
    const task = createTask({ title: 'Ship the timer', goalId, now: NOW });
    await store.tasks.save(task);
    const block = makeBlock({ taskId: task.id, goalId });
    await store.blocks.save(block);
    const harness = createHarness(store);
    engines.push(harness.engine);
    await harness.engine.start();

    await harness.engine.handleCommand({ type: 'startBlock', blockId: block.id });
    expect(harness.engine.snapshot.status).toBe('active');
    expect(harness.engine.snapshot.currentTask?.title).toBe('Ship the timer');
    expect(harness.engine.snapshot.plannedMs).toBe(60 * 60_000);
    expect(harness.changed.at(-1)).toEqual(['focusSessions']);

    harness.setNow(new Date(NOW.getTime() + 10 * 60_000));
    await harness.engine.handleCommand({ type: 'pause' });
    expect(harness.engine.snapshot.status).toBe('paused');
    expect(harness.engine.snapshot.elapsedMs).toBe(10 * 60_000);

    harness.setNow(new Date(NOW.getTime() + 15 * 60_000));
    await harness.engine.handleCommand({ type: 'resume' });
    expect(harness.engine.snapshot.status).toBe('active');

    harness.setNow(new Date(NOW.getTime() + 25 * 60_000));
    await harness.engine.handleCommand({ type: 'finish', origin: 'main' });
    const snapshot = harness.engine.snapshot;
    expect(snapshot.status).toBe('idle');
    expect(snapshot.summary).toMatchObject({
      label: 'Ship the timer',
      focusedMs: 20 * 60_000,
      pausedMs: 5 * 60_000,
      quality: 31,
      qualityCopy: 'Tough one. The distractions won today',
      taskTitle: 'Ship the timer',
      finishable: true,
    });
    expect(harness.engine.summarySessionId).toBe(snapshot.summary?.sessionId);
    expect(harness.changed.at(-1)).toEqual(['focusSessions', 'blocks']);

    const savedBlock = await store.blocks.get(block.id);
    expect(savedBlock?.isCompleted).toBe(true);
    expect(savedBlock?.startTime).toBe(NOW.toISOString());
    expect(savedBlock?.endTime).toBe(new Date(NOW.getTime() + 20 * 60_000).toISOString());

    await harness.engine.handleCommand({ type: 'dismissSummary', sessionId: snapshot.summary?.sessionId as never });
    expect(harness.engine.snapshot.summary).toBeNull();
    expect(harness.engine.summarySessionId).toBeNull();
  });

  it('restores an undismissed summary on start and ignores dismissed ones', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    const harness = createHarness(store);
    engines.push(harness.engine);
    await harness.engine.start();
    expect(harness.engine.snapshot.summary).toBeNull();

    const block = makeBlock();
    await store.blocks.save(block);
    await harness.engine.handleCommand({ type: 'startBlock', blockId: block.id });
    harness.setNow(new Date(NOW.getTime() + 5 * 60_000));
    await harness.engine.handleCommand({ type: 'finish' });
    const summaryId = harness.engine.snapshot.summary?.sessionId;
    expect(summaryId).toBeTruthy();

    const restored = createHarness(store);
    engines.push(restored.engine);
    await restored.engine.start();
    expect(restored.engine.snapshot.summary?.sessionId).toBe(summaryId);
  });

  it('auto-starts a break when the pomodoro work phase ends and chimes once per phase', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    const block = makeBlock();
    await store.blocks.save(block);
    const harness = createHarness(store);
    engines.push(harness.engine);
    await harness.engine.start();
    await harness.engine.handleCommand({
      type: 'setPomodoro',
      pref: { enabled: true, workMinutes: 25, breakMinutes: 5 },
    });
    await harness.engine.handleCommand({ type: 'startBlock', blockId: block.id });
    expect(harness.engine.snapshot.pomodoro?.phase).toBe('work');

    harness.setNow(new Date(NOW.getTime() + 25 * 60_000));
    await harness.engine.tick();
    expect(harness.engine.snapshot.status).toBe('paused');
    expect(harness.engine.snapshot.pomodoro?.phase).toBe('break');
    expect(harness.chimes).toEqual([{ style: 'chime', phase: 'focus-end' }]);

    harness.setNow(new Date(NOW.getTime() + 30 * 60_000));
    await harness.engine.tick();
    expect(harness.chimes).toEqual([
      { style: 'chime', phase: 'focus-end' },
      { style: 'chime', phase: 'break-end' },
    ]);
    await harness.engine.tick();
    expect(harness.chimes).toHaveLength(2);
    expect(harness.engine.snapshot.pomodoro?.phase).toBe('overtime');
  });

  it('updates music state and settings through commands', async () => {
    const harness = createHarness();
    engines.push(harness.engine);
    await harness.engine.start();

    await harness.engine.handleCommand({ type: 'selectStation', station: 'lofi', track: 'jazzhop' });
    expect(harness.engine.snapshot.music).toEqual({
      isPlaying: true,
      station: 'lofi',
      track: 'jazzhop',
      volume: 30,
    });
    expect(harness.changed.at(-1)).toEqual(['musicSettings']);

    await harness.engine.handleCommand({ type: 'setMusicVolume', volume: 55 });
    await harness.engine.handleCommand({ type: 'toggleMusic' });
    expect(harness.engine.snapshot.music.volume).toBe(55);
    expect(harness.engine.snapshot.music.isPlaying).toBe(false);

    await harness.engine.handleCommand({ type: 'selectTrack', track: 'dusty' });
    expect(harness.engine.snapshot.music.track).toBe('dusty');

    await harness.engine.handleCommand({ type: 'toggleAutoShow' });
    await harness.engine.handleCommand({ type: 'toggleWidgetMini' });
    await harness.engine.handleCommand({ type: 'setChimeStyle', style: 'bowl' });
    expect(harness.changed.at(-1)).toEqual(['focusSettings']);
  });

  it('delegates widget, spotlight, main-window and quit commands', async () => {
    const harness = createHarness();
    engines.push(harness.engine);
    await harness.engine.start();

    await harness.engine.handleCommand({ type: 'hideWidget' });
    await harness.engine.handleCommand({ type: 'showWidget' });
    await harness.engine.handleCommand({ type: 'toggleWidget' });
    expect(harness.widgetCommands.map((command) => command.type)).toEqual(['hideWidget', 'showWidget', 'toggleWidget']);

    await harness.engine.handleCommand({ type: 'openSpotlight', mode: 'journal' });
    expect(harness.spotlights).toEqual(['journal']);
    await harness.engine.handleCommand({ type: 'openMain' });
    expect(harness.openMain).toBe(1);
    await harness.engine.handleCommand({ type: 'quit' });
    expect(harness.quit).toBe(1);
  });

  it('reflects widget visibility in snapshots', async () => {
    const harness = createHarness();
    engines.push(harness.engine);
    await harness.engine.start();
    harness.setWidgetVisible(true);
    await harness.engine.refresh();
    expect(harness.engine.snapshot.widgetVisible).toBe(true);
  });

  it('marks a task finished from the summary and records reflection and assessment', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    const task = createTask({ title: 'Write the report', now: NOW });
    await store.tasks.save(task);
    const block = makeBlock({ taskId: task.id });
    await store.blocks.save(block);
    const harness = createHarness(store);
    engines.push(harness.engine);
    await harness.engine.start();
    await harness.engine.handleCommand({ type: 'startBlock', blockId: block.id });
    harness.setNow(new Date(NOW.getTime() + 30 * 60_000));
    await harness.engine.handleCommand({ type: 'finish' });
    const summary = harness.engine.snapshot.summary;
    expect(summary).toBeTruthy();
    const sessionId = summary?.sessionId as never;

    await harness.engine.handleCommand({ type: 'setTaskFinished', sessionId, finished: true });
    expect((await store.tasks.get(task.id))?.completedAt).toBe(new Date(NOW.getTime() + 30 * 60_000).toISOString());
    expect(harness.engine.snapshot.summary?.taskFinished).toBe(true);

    await harness.engine.handleCommand({
      type: 'submitReflection',
      sessionId,
      energyRating: 'energizing',
      reflection: 'Flow state',
    });
    expect(harness.engine.snapshot.summary?.energyRating).toBe('energizing');
    expect(harness.engine.snapshot.summary?.reflection).toBe('Flow state');
    expect((await store.blocks.get(block.id))?.reflection).toBe('Flow state');

    await harness.engine.handleCommand({
      type: 'submitAssessment',
      sessionId,
      rating: 'down',
      feedback: 'Too generous',
    });
    expect(harness.engine.snapshot.summary?.assessment).toEqual({ rating: 'down', feedback: 'Too generous' });
  });

  it('starts a planned task session and clears the previous summary', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    const task = createTask({ title: 'Plan the week', plannedFor: toDateKey(NOW), estimatedMinutes: 45, now: NOW });
    await store.tasks.save(task);
    const harness = createHarness(store);
    engines.push(harness.engine);
    await harness.engine.start();

    await harness.engine.handleCommand({ type: 'startTask', taskId: task.id });
    expect(harness.engine.snapshot.status).toBe('active');
    expect(harness.engine.snapshot.currentTask?.title).toBe('Plan the week');
    expect(harness.engine.snapshot.plannedMs).toBe(45 * 60_000);
    expect(harness.engine.snapshot.plannedTasks).toEqual([]);
  });

  it('ignores unknown task ids without starting an orphan session', async () => {
    const harness = createHarness();
    engines.push(harness.engine);
    await harness.engine.start();
    await harness.engine.handleCommand({ type: 'startTask', taskId: newTaskId() });
    expect(harness.engine.snapshot.status).toBe('idle');
    expect(harness.engine.snapshot.currentTask).toBeNull();
    expect(await harness.store.focusSessions.list()).toEqual([]);
  });

  it('anchors a delayed pomodoro tick to the end of the work stretch', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    const block = makeBlock();
    await store.blocks.save(block);
    const harness = createHarness(store);
    engines.push(harness.engine);
    await harness.engine.start();
    await harness.engine.handleCommand({
      type: 'setPomodoro',
      pref: { enabled: true, workMinutes: 25, breakMinutes: 5 },
    });
    await harness.engine.handleCommand({ type: 'startBlock', blockId: block.id });

    harness.setNow(new Date(NOW.getTime() + 40 * 60_000));
    await harness.engine.tick();
    expect(harness.engine.snapshot.status).toBe('paused');
    expect(harness.engine.snapshot.pomodoro?.phase).toBe('overtime');
    expect(harness.engine.snapshot.pomodoro?.overtimeMs).toBe(10 * 60_000);
    expect(harness.engine.snapshot.elapsedMs).toBe(25 * 60_000);
    expect(harness.chimes).toEqual([{ style: 'chime', phase: 'focus-end' }]);
  });

  it('does not replay the break-end chime after a restart during overtime', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    const block = makeBlock();
    await store.blocks.save(block);
    const first = createHarness(store);
    engines.push(first.engine);
    await first.engine.start();
    await first.engine.handleCommand({
      type: 'setPomodoro',
      pref: { enabled: true, workMinutes: 25, breakMinutes: 5 },
    });
    await first.engine.handleCommand({ type: 'startBlock', blockId: block.id });
    first.setNow(new Date(NOW.getTime() + 25 * 60_000));
    await first.engine.tick();
    first.setNow(new Date(NOW.getTime() + 30 * 60_000));
    await first.engine.tick();
    expect(first.chimes.map((chime) => chime.phase)).toEqual(['focus-end', 'break-end']);

    const restarted = createHarness(store);
    engines.push(restarted.engine);
    restarted.setNow(new Date(NOW.getTime() + 35 * 60_000));
    await restarted.engine.start();
    await restarted.engine.tick();
    expect(restarted.chimes).toEqual([]);
  });

  it('does not restore a summary over an active session', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    const first = makeBlock({ title: 'First' });
    const second = makeBlock({ title: 'Second' });
    await store.blocks.save(first);
    await store.blocks.save(second);
    const harness = createHarness(store);
    engines.push(harness.engine);
    await harness.engine.start();
    await harness.engine.handleCommand({ type: 'startBlock', blockId: first.id });
    harness.setNow(new Date(NOW.getTime() + 5 * 60_000));
    await harness.engine.handleCommand({ type: 'finish', origin: 'main' });
    expect(harness.engine.snapshot.summary).toBeTruthy();
    await harness.engine.handleCommand({ type: 'startBlock', blockId: second.id });

    const restarted = createHarness(store);
    engines.push(restarted.engine);
    await restarted.engine.start();
    expect(restarted.engine.snapshot.status).toBe('active');
    expect(restarted.engine.snapshot.summary).toBeNull();
  });

  it('dismisses the previous summary when starting the next session', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    const first = makeBlock({ title: 'First' });
    const second = makeBlock({ title: 'Second' });
    await store.blocks.save(first);
    await store.blocks.save(second);
    const harness = createHarness(store);
    engines.push(harness.engine);
    await harness.engine.start();
    await harness.engine.handleCommand({ type: 'startBlock', blockId: first.id });
    harness.setNow(new Date(NOW.getTime() + 5 * 60_000));
    await harness.engine.handleCommand({ type: 'finish', origin: 'main' });
    const summaryId = harness.engine.snapshot.summary?.sessionId as string;
    await harness.engine.handleCommand({ type: 'startBlock', blockId: second.id });
    expect((await store.focusSessions.get(summaryId as never))?.summaryDismissedAt).not.toBeNull();
    expect(harness.engine.snapshot.summary).toBeNull();
  });

  it('persists the summary owner across a restart', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    const block = makeBlock();
    await store.blocks.save(block);
    const harness = createHarness(store, () => 'widget');
    engines.push(harness.engine);
    await harness.engine.start();
    await harness.engine.handleCommand({ type: 'startBlock', blockId: block.id });
    harness.setNow(new Date(NOW.getTime() + 5 * 60_000));
    await harness.engine.handleCommand({ type: 'finish', origin: 'widget' });
    expect(harness.engine.snapshot.summaryOwner).toBe('widget');

    const restarted = createHarness(store);
    engines.push(restarted.engine);
    await restarted.engine.start();
    expect(restarted.engine.snapshot.summaryOwner).toBe('widget');
  });

  it('migrates old ended sessions so they do not open a summary on first launch', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    const block = makeBlock();
    await store.blocks.save(block);
    const harness = createHarness(store);
    engines.push(harness.engine);
    await harness.engine.start();
    await harness.engine.handleCommand({ type: 'startBlock', blockId: block.id });
    harness.setNow(new Date(NOW.getTime() + 5 * 60_000));
    await harness.engine.handleCommand({ type: 'finish', origin: 'main' });
    const ended = await store.focusSessions.list();
    await store.focusSessions.save({ ...ended[0]!, summaryDismissedAt: null });
    await store.desktopSettings.save({
      id: 'desktop',
      notificationPermissionPrimed: true,
      budgetHeadsUp: { day: '1970-01-01', keys: [] },
      summaryOwner: null,
      summaryMigrationDone: false,
      tracking: defaultTrackingSettings,
    });

    const upgraded = createHarness(store);
    engines.push(upgraded.engine);
    await upgraded.engine.start();
    expect(upgraded.engine.snapshot.summary).toBeNull();
    expect((await store.focusSessions.get(ended[0]!.id))?.summaryDismissedAt).not.toBeNull();
  });

  it('keeps the current summary owner when finish runs while idle', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    const block = makeBlock();
    await store.blocks.save(block);
    const harness = createHarness(store, () => 'widget');
    engines.push(harness.engine);
    await harness.engine.start();
    await harness.engine.handleCommand({ type: 'startBlock', blockId: block.id });
    harness.setNow(new Date(NOW.getTime() + 5 * 60_000));
    await harness.engine.handleCommand({ type: 'finish', origin: 'widget' });
    expect(harness.engine.snapshot.summaryOwner).toBe('widget');
    await harness.engine.handleCommand({ type: 'finish', origin: 'main' });
    expect(harness.engine.snapshot.summaryOwner).toBe('widget');
    expect(harness.engine.snapshot.summary).not.toBeNull();
  });

  it('clears the summary session when the session record is deleted', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    const block = makeBlock();
    await store.blocks.save(block);
    const harness = createHarness(store);
    engines.push(harness.engine);
    await harness.engine.start();
    await harness.engine.handleCommand({ type: 'startBlock', blockId: block.id });
    harness.setNow(new Date(NOW.getTime() + 5 * 60_000));
    await harness.engine.handleCommand({ type: 'finish', origin: 'main' });
    const sessionId = harness.engine.summarySessionId;
    expect(sessionId).toBeTruthy();
    await store.focusSessions.delete(sessionId!);
    await harness.engine.refresh();
    expect(harness.engine.summarySessionId).toBeNull();
    expect(harness.engine.snapshot.summary).toBeNull();
  });
});
