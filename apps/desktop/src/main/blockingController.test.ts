import { describe, expect, it, vi } from 'vitest';
import {
  TIMED_UNLOCK_MS,
  MemoryStorageAdapter,
  blockSchema,
  createBlockingPreset,
  createBudgetLimit,
  createLocalStore,
  deleteBudgetLimit,
  focusSessionSchema,
  getAttentionBudgetDay,
  newBlockId,
  newFocusSessionId,
  newTaskId,
  saveToolkitSettings,
  setTopThing,
  taskSchema,
  toDateKey,
  type CollectionName,
  type LocalStore,
  type ShieldWindowData,
} from '@superfocus/core';
import { BlockingController } from './blockingController';
import { BudgetTracker } from './budgetTracker';
import type { HelperEvent, HelperProcess, HelperRunner } from './helper';
import type { ShieldWindowController } from './shieldWindow';

const NOW = new Date(2026, 11, 27, 10, 0, 0);
const SLACK = 'com.tinyspeck.slackmacgap';

function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

interface SpawnedProcess extends HelperProcess {
  args: string[];
  emit: (event: HelperEvent) => void;
  exit: () => void;
}

class FakeHelper implements HelperRunner {
  readonly spawned: SpawnedProcess[] = [];
  readonly jsonCalls: string[][] = [];
  readonly jsonResults = new Map<string, unknown>();
  readonly jsonGates = new Map<string, Promise<void>>();
  pathValue: string | null = '/fake/sffocuswatch';

  path(): string | null {
    return this.pathValue;
  }

  available(): boolean {
    return this.pathValue !== null;
  }

  async runJson<T>(args: string[]): Promise<T | null> {
    this.jsonCalls.push(args);
    const gate = this.jsonGates.get(args[0] ?? '');
    if (gate) await gate;
    return (this.jsonResults.get(args[0] ?? '') as T) ?? null;
  }

  spawnStream(
    args: string[],
    onEvent: (event: HelperEvent) => void,
    onExit?: () => void,
  ): HelperProcess | null {
    let stopped = false;
    const process: SpawnedProcess = {
      args,
      emit: (event) => onEvent(event),
      exit: () => {
        if (stopped) return;
        stopped = true;
        onExit?.();
      },
      get stopped() {
        return stopped;
      },
      stop() {
        stopped = true;
      },
    };
    this.spawned.push(process);
    return process;
  }

  last(kind: string): SpawnedProcess | undefined {
    return [...this.spawned].reverse().find((process) => process.args[0] === kind);
  }
}

class FakeShield {
  shown: ShieldWindowData[] = [];
  pushed: ShieldWindowData[] = [];
  hidden = 0;
  focused = 0;

  show(data: ShieldWindowData): void {
    this.shown.push(data);
  }

  focus(): void {
    this.focused += 1;
  }

  push(data: ShieldWindowData): void {
    this.pushed.push(data);
  }

  hide(): void {
    this.hidden += 1;
  }
}

interface Harness {
  store: LocalStore;
  helper: FakeHelper;
  shield: FakeShield;
  budget: BudgetTracker;
  controller: BlockingController;
  changed: CollectionName[][];
  paused: () => number;
  advance: (ms: number) => void;
}

async function setup(options: { tickMs?: number } = {}): Promise<Harness> {
  const store = createLocalStore(new MemoryStorageAdapter());
  await saveToolkitSettings(store, {
    extensions: {
      distractionBlocking: true,
      attentionBudget: true,
      topThing: true,
      pomodoro: false,
      realityTracking: false,
      meetingsCoach: false,
      writingCoach: false,
      stack: true,
    },
  });
  const helper = new FakeHelper();
  const shield = new FakeShield();
  let nowMs = NOW.getTime();
  let pauseCount = 0;
  const budget = new BudgetTracker({ store, now: () => nowMs, idleSeconds: () => 0 });
  const changed: CollectionName[][] = [];
  const controller = new BlockingController({
    store,
    helper,
    shield: shield as unknown as ShieldWindowController,
    budget,
    platform: 'darwin',
    theme: () => 'light',
    now: () => new Date(nowMs),
    onStoreChanged: (collections) => changed.push(collections),
    pauseFocusSession: async () => {
      pauseCount += 1;
    },
    tickMs: options.tickMs,
  });
  return {
    store,
    helper,
    shield,
    budget,
    controller,
    changed,
    paused: () => pauseCount,
    advance: (ms) => {
      nowMs += ms;
    },
  };
}

async function addFocusLock(h: Harness): Promise<void> {
  await createBlockingPreset(
    h.store,
    {
      name: 'Deep work',
      websites: ['x.com'],
      desktopApps: [{ bundleId: SLACK, name: 'Slack', icon: null }],
      locksDuring: { focus: true },
    },
    NOW,
  );
  await h.store.focusSessions.save(
    focusSessionSchema.parse({
      id: newFocusSessionId(),
      blockId: null,
      taskId: null,
      status: 'active',
      startedAt: new Date(NOW.getTime() - 60_000).toISOString(),
      plannedDurationMs: null,
      pauses: [],
      endedAt: null,
      actualFocusDurationMs: null,
    }),
  );
}

async function addProtectedLock(h: Harness): Promise<void> {
  await createBlockingPreset(
    h.store,
    {
      name: 'Deep work',
      websites: ['x.com'],
      desktopApps: [{ bundleId: SLACK, name: 'Slack', icon: null }],
      locksDuring: { protectedTime: true },
    },
    NOW,
  );
  await h.store.blocks.save(
    blockSchema.parse({
      id: newBlockId(),
      title: 'Deep work block',
      notes: '',
      type: 'protected',
      startTime: new Date(NOW.getTime() - 30 * 60_000).toISOString(),
      endTime: new Date(NOW.getTime() + 30 * 60_000).toISOString(),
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
    }),
  );
}

describe('BlockingController', () => {
  it('spawns the shield helper for locked apps and stops it when the lock ends', async () => {
    const h = await setup();
    await addFocusLock(h);
    await h.controller.refresh();
    const shieldHelper = h.helper.last('shield');
    expect(shieldHelper?.args).toEqual(['shield', '--apps', SLACK]);
    expect(h.controller.getStatus().enforcing).toBe(true);
    expect(h.controller.getStatus().activeWindowCount).toBe(1);

    const session = (await h.store.focusSessions.list())[0];
    await h.store.focusSessions.save({ ...session!, status: 'ended', endedAt: new Date().toISOString() });
    await h.controller.refresh();
    expect(shieldHelper?.stopped).toBe(true);
    expect(h.controller.getStatus().enforcing).toBe(false);
    expect(h.controller.getStatus().activeWindowCount).toBe(0);
  });

  it('shows the lock shield when the helper reports a blocked app', async () => {
    const h = await setup();
    await addFocusLock(h);
    await h.controller.refresh();
    h.helper.last('shield')?.emit({ blocked: SLACK, name: 'Slack' });
    await vi.waitFor(() => expect(h.shield.shown).toHaveLength(1));
    const data = h.shield.shown[0];
    expect(data?.kind).toBe('lock');
    if (data?.kind !== 'lock') throw new Error('expected lock shield');
    expect(data.window.kind).toBe('focus');
    expect(data.appName).toBe('Slack');
    expect(data.holdSeconds).toBeNull();
    expect(data.unlockState).toBe('idle');
  });

  it('does not re-show the same shield while it is already visible', async () => {
    const h = await setup();
    await addProtectedLock(h);
    await h.controller.refresh();
    const helper = h.helper.last('shield');
    helper?.emit({ blocked: SLACK, name: 'Slack' });
    await vi.waitFor(() => expect(h.shield.shown).toHaveLength(1));
    helper?.emit({ blocked: SLACK, name: 'Slack' });
    await flush();
    expect(h.shield.shown).toHaveLength(1);
    expect(h.shield.focused).toBe(1);
  });

  it('never lets a timed unlock run past the end of the protected time', async () => {
    const h = await setup();
    await createBlockingPreset(
      h.store,
      {
        name: 'Deep work',
        websites: ['x.com'],
        desktopApps: [{ bundleId: SLACK, name: 'Slack', icon: null }],
        locksDuring: { protectedTime: true },
      },
      NOW,
    );
    await h.store.blocks.save(
      blockSchema.parse({
        id: newBlockId(),
        title: 'Short block',
        notes: '',
        type: 'protected',
        startTime: new Date(NOW.getTime() - 30 * 60_000).toISOString(),
        endTime: new Date(NOW.getTime() + 2 * 60_000).toISOString(),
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
      }),
    );
    await h.controller.refresh();
    h.helper.last('shield')?.emit({ blocked: SLACK, name: 'Slack' });
    await vi.waitFor(() => expect(h.shield.shown).toHaveLength(1));
    await h.controller.handleShieldCommand({ type: 'unlockTimed' });
    const unlocks = await h.store.blockingUnlocks.list();
    expect(unlocks[0]?.until).toBe(new Date(NOW.getTime() + 2 * 60_000).toISOString());
  });

  it('unlocks for five minutes with a timed unlock', async () => {
    const h = await setup();
    await addProtectedLock(h);
    await h.controller.refresh();
    h.helper.last('shield')?.emit({ blocked: SLACK, name: 'Slack' });
    await vi.waitFor(() => expect(h.shield.shown).toHaveLength(1));

    await h.controller.handleShieldCommand({ type: 'unlockTimed' });
    expect(h.shield.hidden).toBe(1);
    const unlocks = await h.store.blockingUnlocks.list();
    expect(unlocks).toHaveLength(1);
    expect(unlocks[0]?.kind).toBe('timed');
    expect(unlocks[0]?.until).toBe(new Date(NOW.getTime() + TIMED_UNLOCK_MS).toISOString());
    expect(h.changed).toContainEqual(['blockingUnlocks']);
    expect(h.helper.last('shield')?.stopped).toBe(true);
  });

  it('saves the reason in the journal and unlocks until the window ends', async () => {
    const h = await setup();
    await addProtectedLock(h);
    await h.controller.refresh();
    h.helper.last('shield')?.emit({ blocked: SLACK, name: 'Slack' });
    await vi.waitFor(() => expect(h.shield.shown).toHaveLength(1));

    await h.controller.handleShieldCommand({ type: 'unlock', reason: '  Waiting on a deploy  ' });
    const unlocks = await h.store.blockingUnlocks.list();
    expect(unlocks[0]?.kind).toBe('reason');
    expect(unlocks[0]?.reason).toBe('Waiting on a deploy');
    expect(unlocks[0]?.until).toBe(new Date(NOW.getTime() + 30 * 60_000).toISOString());
    const entries = await h.store.journalEntries.list();
    expect(entries).toHaveLength(1);
    expect(entries[0]?.kind).toBe('unlockReason');
    expect(entries[0]?.body).toBe('Waiting on a deploy');
    expect(entries[0]?.title).toMatch(/^Unlocked /);
    expect(h.changed).toContainEqual(['blockingUnlocks']);
    expect(h.changed).toContainEqual(['journalEntries']);
  });

  it('ignores an empty unlock reason', async () => {
    const h = await setup();
    await addProtectedLock(h);
    await h.controller.refresh();
    h.helper.last('shield')?.emit({ blocked: SLACK, name: 'Slack' });
    await vi.waitFor(() => expect(h.shield.shown).toHaveLength(1));
    await h.controller.handleShieldCommand({ type: 'unlock', reason: '   ' });
    expect(await h.store.blockingUnlocks.list()).toHaveLength(0);
    expect(h.shield.hidden).toBe(0);
  });

  it('records a local unlock when the store is offline', async () => {
    const h = await setup();
    await addProtectedLock(h);
    await h.controller.refresh();
    h.helper.last('shield')?.emit({ blocked: SLACK, name: 'Slack' });
    await vi.waitFor(() => expect(h.shield.shown).toHaveLength(1));
    await h.controller.handleShieldCommand({ type: 'unlockLocal', timed: true });
    const unlocks = await h.store.blockingUnlocks.list();
    expect(unlocks[0]?.kind).toBe('local');
    expect(unlocks[0]?.until).toBe(new Date(NOW.getTime() + TIMED_UNLOCK_MS).toISOString());
    expect(h.changed).toContainEqual(['blockingUnlocks']);
  });

  it('shows the offline state when saving the unlock fails', async () => {
    const h = await setup();
    await addProtectedLock(h);
    await h.controller.refresh();
    h.helper.last('shield')?.emit({ blocked: SLACK, name: 'Slack' });
    await vi.waitFor(() => expect(h.shield.shown).toHaveLength(1));
    vi.spyOn(h.store.blockingUnlocks, 'save').mockRejectedValueOnce(new Error('disk full'));
    await h.controller.handleShieldCommand({ type: 'unlockTimed' });
    expect(h.shield.pushed).toHaveLength(1);
    expect(h.shield.pushed[0]?.unlockState).toBe('offline');
    expect(h.shield.hidden).toBe(0);
  });

  it('keeps the unlock when saving the journal entry fails', async () => {
    const h = await setup();
    await addProtectedLock(h);
    await h.controller.refresh();
    h.helper.last('shield')?.emit({ blocked: SLACK, name: 'Slack' });
    await vi.waitFor(() => expect(h.shield.shown).toHaveLength(1));
    vi.spyOn(h.store.journalEntries, 'save').mockRejectedValueOnce(new Error('disk full'));
    await h.controller.handleShieldCommand({ type: 'unlock', reason: 'Waiting on a deploy' });
    const unlocks = await h.store.blockingUnlocks.list();
    expect(unlocks[0]?.kind).toBe('reason');
    expect(unlocks[0]?.reason).toBe('Waiting on a deploy');
    expect(h.shield.hidden).toBe(1);
    expect(h.shield.pushed).toHaveLength(0);
    expect(h.helper.last('shield')?.stopped).toBe(true);
  });

  it('pauses the focus session and dismisses without unlocking', async () => {
    const h = await setup();
    await addFocusLock(h);
    await h.controller.refresh();
    h.helper.last('shield')?.emit({ blocked: SLACK, name: 'Slack' });
    await vi.waitFor(() => expect(h.shield.shown).toHaveLength(1));
    await h.controller.handleShieldCommand({ type: 'dismiss' });
    expect(h.shield.hidden).toBe(1);
    expect(await h.store.blockingUnlocks.list()).toHaveLength(0);

    h.helper.last('shield')?.emit({ blocked: SLACK, name: 'Slack' });
    await vi.waitFor(() => expect(h.shield.shown).toHaveLength(2));
    await h.controller.handleShieldCommand({ type: 'pauseSession' });
    expect(h.paused()).toBe(1);
    expect(h.shield.hidden).toBe(2);
  });

  it('shows the budget shield for a closed app and extends the budget', async () => {
    const h = await setup();
    const limit = await createBudgetLimit(
      h.store,
      { name: 'Social', limitMinutes: 1, items: [{ kind: 'desktop_app', bundleId: SLACK, name: 'Slack', icon: null }] },
      NOW,
    );
    await h.controller.refresh();
    const watchHelper = h.helper.last('watch');
    expect(watchHelper?.args).toEqual(['watch', '--apps', SLACK]);
    watchHelper?.emit({ front: SLACK });
    await flush();
    await h.budget.tick();
    h.advance(60_000);
    await h.budget.tick();

    await h.controller.showBlocked(SLACK, 'Slack');
    const data = h.shield.shown.at(-1);
    expect(data?.kind).toBe('budget');
    if (data?.kind !== 'budget') throw new Error('expected budget shield');
    expect(data.appName).toBe('Slack');
    expect(data.budget.id).toBe(limit.id);
    expect(data.budget.allowedSeconds).toBe(60);

    await h.controller.handleShieldCommand({ type: 'extendBudget' });
    const day = await getAttentionBudgetDay(h.store, toDateKey(NOW));
    expect(day.extendedSeconds[limit.id]).toBe(300);
    expect(h.shield.hidden).toBe(1);
  });

  it('blocks every app when allowlists do not overlap', async () => {
    const h = await setup();
    await createBlockingPreset(
      h.store,
      {
        name: 'Focus allow',
        mode: 'allow',
        desktopApps: [{ bundleId: 'com.apple.Safari', name: 'Safari', icon: null }],
        locksDuring: { focus: true },
      },
      NOW,
    );
    await createBlockingPreset(
      h.store,
      {
        name: 'Protected allow',
        mode: 'allow',
        desktopApps: [{ bundleId: 'com.apple.Mail', name: 'Mail', icon: null }],
        locksDuring: { protectedTime: true },
      },
      NOW,
    );
    await h.store.focusSessions.save(
      focusSessionSchema.parse({
        id: newFocusSessionId(),
        blockId: null,
        taskId: null,
        status: 'active',
        startedAt: new Date(NOW.getTime() - 60_000).toISOString(),
        plannedDurationMs: null,
        pauses: [],
        endedAt: null,
        actualFocusDurationMs: null,
      }),
    );
    await h.store.blocks.save(
      blockSchema.parse({
        id: newBlockId(),
        title: 'Deep work block',
        notes: '',
        type: 'protected',
        startTime: new Date(NOW.getTime() - 30 * 60_000).toISOString(),
        endTime: new Date(NOW.getTime() + 30 * 60_000).toISOString(),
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
      }),
    );
    await h.controller.refresh();
    expect(h.helper.last('shield')?.args).toEqual(['shield', '--apps', 'com.apple.mail,com.apple.safari', '--block-all']);
  });

  it('shows an active lock before a reached budget for the same app', async () => {
    const h = await setup();
    await addFocusLock(h);
    const limit = await createBudgetLimit(
      h.store,
      { name: 'Social', limitMinutes: 1, items: [{ kind: 'desktop_app', bundleId: SLACK, name: 'Slack', icon: null }] },
      NOW,
    );
    await h.controller.refresh();
    h.helper.last('watch')?.emit({ front: SLACK });
    await flush();
    await h.budget.tick();
    h.advance(60_000);
    await h.budget.tick();
    const snapshot = await h.budget.snapshot(toDateKey(NOW));
    const status = snapshot.statuses.find((item) => item.limit.id === limit.id);
    if (!status) throw new Error('expected budget status');

    await h.controller.showBlocked(SLACK, 'Slack');
    expect(h.shield.shown.at(-1)?.kind).toBe('lock');
  });

  it('shows the shield before the installed-app icon scan finishes', async () => {
    const h = await setup();
    await addFocusLock(h);
    let release: () => void = () => undefined;
    h.helper.jsonGates.set(
      'installed-apps',
      new Promise<void>((resolve) => {
        release = resolve;
      }),
    );
    h.helper.jsonResults.set('installed-apps', [
      { name: 'Slack', bundleId: SLACK, icon: 'data:image/png;base64,AA==' },
    ]);
    await h.controller.refresh();

    await h.controller.showBlocked(SLACK, 'Slack');
    expect(h.shield.shown.at(-1)?.kind).toBe('lock');
    expect(h.shield.shown.at(-1)?.appIcon).toBeNull();

    release();
    await flush();
    await flush();
    expect(h.shield.pushed.at(-1)?.appIcon).toBe('data:image/png;base64,AA==');
  });

  it('unlocks a budget limit for today with a journal reason', async () => {
    const h = await setup();
    const limit = await createBudgetLimit(
      h.store,
      { name: 'Social', limitMinutes: 1, items: [{ kind: 'desktop_app', bundleId: SLACK, name: 'Slack', icon: null }] },
      NOW,
    );
    await h.controller.refresh();
    h.helper.last('watch')?.emit({ front: SLACK });
    await flush();
    await h.budget.tick();
    h.advance(60_000);
    await h.budget.tick();
    await h.controller.showBlocked(SLACK, 'Slack');

    await h.controller.handleShieldCommand({ type: 'unlockBudgetToday', reason: 'Client call' });
    const day = await getAttentionBudgetDay(h.store, toDateKey(NOW));
    expect(day.unlockedToday[limit.id]?.reason).toBe('Client call');
    const entries = await h.store.journalEntries.list();
    expect(entries[0]?.kind).toBe('unlockReason');
    expect(entries[0]?.body).toBe('Client call');
  });

  it('keeps the budget unlock when saving the journal entry fails', async () => {
    const h = await setup();
    const limit = await createBudgetLimit(
      h.store,
      { name: 'Social', limitMinutes: 1, items: [{ kind: 'desktop_app', bundleId: SLACK, name: 'Slack', icon: null }] },
      NOW,
    );
    await h.controller.refresh();
    h.helper.last('watch')?.emit({ front: SLACK });
    await flush();
    await h.budget.tick();
    h.advance(60_000);
    await h.budget.tick();
    await h.controller.showBlocked(SLACK, 'Slack');
    vi.spyOn(h.store.journalEntries, 'save').mockRejectedValueOnce(new Error('disk full'));
    await h.controller.handleShieldCommand({ type: 'unlockBudgetToday', reason: 'Client call' });
    const day = await getAttentionBudgetDay(h.store, toDateKey(NOW));
    expect(day.unlockedToday[limit.id]?.reason).toBe('Client call');
    expect(h.shield.hidden).toBe(1);
    expect(h.shield.pushed).toHaveLength(0);
  });

  it('shows the shield for the active lock or closed budget app on demand', async () => {
    const h = await setup();
    expect(await h.controller.showShieldForActive()).toBe(false);
    await addFocusLock(h);
    expect(await h.controller.showShieldForActive()).toBe(true);
    const data = h.shield.shown.at(-1);
    expect(data?.kind).toBe('lock');
  });

  it('re-locks when a timed unlock expires on the periodic refresh', async () => {
    const h = await setup({ tickMs: 20 });
    await addProtectedLock(h);
    await h.controller.start();
    h.helper.last('shield')?.emit({ blocked: SLACK, name: 'Slack' });
    await vi.waitFor(() => expect(h.shield.shown).toHaveLength(1));
    await h.controller.handleShieldCommand({ type: 'unlockTimed' });
    expect(h.helper.last('shield')?.stopped).toBe(true);
    expect(await h.store.blockingUnlocks.list()).toHaveLength(1);

    h.advance(TIMED_UNLOCK_MS + 1);
    await vi.waitFor(() => expect(h.helper.last('shield')?.stopped).toBe(false));
    expect(h.helper.last('shield')?.args).toEqual(['shield', '--apps', SLACK]);
    expect(await h.store.blockingUnlocks.list()).toHaveLength(0);
    expect(h.changed).toContainEqual(['blockingUnlocks']);
    h.controller.destroy();
  });

  it('refreshes the helper when a budget limit is reached so the app closes', async () => {
    const h = await setup();
    const limit = await createBudgetLimit(
      h.store,
      { name: 'Social', limitMinutes: 1, items: [{ kind: 'desktop_app', bundleId: SLACK, name: 'Slack', icon: null }] },
      NOW,
    );
    await h.controller.refresh();
    expect(h.helper.last('shield')).toBeUndefined();
    h.helper.last('watch')?.emit({ front: SLACK });
    await flush();
    await h.budget.tick();
    h.advance(60_000);
    await h.budget.tick();
    const snapshot = await h.budget.snapshot(toDateKey(NOW));
    const status = snapshot.statuses.find((item) => item.limit.id === limit.id);
    if (!status) throw new Error('expected budget status');
    await h.controller.showBudgetReached(status, 'Slack');
    expect(h.helper.last('shield')?.args).toEqual(['shield', '--apps', SLACK]);
    expect(h.shield.shown.at(-1)?.kind).toBe('budget');
  });

  it('caps unlock reasons at 500 characters', async () => {
    const h = await setup();
    await addProtectedLock(h);
    await h.controller.refresh();
    h.helper.last('shield')?.emit({ blocked: SLACK, name: 'Slack' });
    await vi.waitFor(() => expect(h.shield.shown).toHaveLength(1));
    await h.controller.handleShieldCommand({ type: 'unlock', reason: `  ${'x'.repeat(600)}  ` });
    const entries = await h.store.journalEntries.list();
    expect(entries[0]?.body).toHaveLength(500);
    const unlocks = await h.store.blockingUnlocks.list();
    expect(unlocks[0]?.reason).toHaveLength(500);
  });

  it('clears the tracked front app when the watch helper stops', async () => {
    const h = await setup();
    const limit = await createBudgetLimit(
      h.store,
      { name: 'Social', limitMinutes: 1, items: [{ kind: 'desktop_app', bundleId: SLACK, name: 'Slack', icon: null }] },
      NOW,
    );
    await h.controller.refresh();
    const watchHelper = h.helper.last('watch');
    watchHelper?.emit({ front: SLACK });
    await flush();
    expect(h.budget.front).toBe(SLACK);
    await deleteBudgetLimit(h.store, limit.id);
    await h.controller.refresh();
    expect(watchHelper?.stopped).toBe(true);
    expect(h.budget.front).toBeNull();
  });

  it('shows the blocked app name for a Top Thing opened from the Focus page', async () => {
    const h = await setup();
    h.helper.jsonResults.set('installed-apps', [{ name: 'Slack', bundleId: SLACK, icon: null }]);
    await createBlockingPreset(
      h.store,
      {
        name: 'Deep work',
        desktopApps: [{ bundleId: SLACK, name: 'Slack', icon: null }],
        locksDuring: { topThing: true },
      },
      NOW,
    );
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
      order: 0,
      createdAt: NOW.toISOString(),
      updatedAt: NOW.toISOString(),
    });
    await h.store.tasks.save(task);
    await setTopThing(h.store, { date: toDateKey(NOW), taskId: task.id, now: NOW });
    expect(await h.controller.showShieldForActive()).toBe(true);
    const data = h.shield.shown.at(-1);
    if (data?.kind !== 'lock') throw new Error('expected lock shield');
    expect(data.window.kind).toBe('top-thing');
    expect(data.appName).toBe('Slack');
  });

  it('uses the preset name for an allowlist Top Thing opened from the Focus page', async () => {
    const h = await setup();
    h.helper.jsonResults.set('installed-apps', [{ name: 'Slack', bundleId: SLACK, icon: null }]);
    await createBlockingPreset(
      h.store,
      {
        name: 'Only Slack',
        mode: 'allow',
        desktopApps: [{ bundleId: SLACK, name: 'Slack', icon: null }],
        locksDuring: { topThing: true },
      },
      NOW,
    );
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
      order: 0,
      createdAt: NOW.toISOString(),
      updatedAt: NOW.toISOString(),
    });
    await h.store.tasks.save(task);
    await setTopThing(h.store, { date: toDateKey(NOW), taskId: task.id, now: NOW });
    expect(await h.controller.showShieldForActive()).toBe(true);
    const data = h.shield.shown.at(-1);
    if (data?.kind !== 'lock') throw new Error('expected lock shield');
    expect(data.appName).toBe('Only Slack');
  });

  it('lists installed apps through the helper and caches the result', async () => {
    const h = await setup();
    h.helper.jsonResults.set('installed-apps', [{ name: 'Slack', bundleId: SLACK, icon: 'data:image/png;base64,AA==' }]);
    const first = await h.controller.listInstalledApps();
    const second = await h.controller.listInstalledApps();
    expect(first).toEqual([{ name: 'Slack', bundleId: SLACK, icon: 'data:image/png;base64,AA==' }]);
    expect(second).toBe(first);
    expect(h.helper.jsonCalls.filter((args) => args[0] === 'installed-apps')).toHaveLength(1);
  });

  it('reports helper availability in its status', async () => {
    const h = await setup();
    h.helper.pathValue = null;
    expect(h.controller.getStatus()).toMatchObject({ helperAvailable: false, helperPath: null, platform: 'darwin' });
  });
});
