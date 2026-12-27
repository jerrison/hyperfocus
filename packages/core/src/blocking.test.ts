import { describe, expect, it } from 'vitest';
import {
  MAC_SYSTEM,
  SHIELD_COPY,
  SHIELD_INITIAL_HEIGHT,
  SHIELD_WIDTH,
  TIMED_UNLOCK_MS,
  WINDOWS_SYSTEM,
  activeLockWindows,
  addBlockingUnlock,
  allowedAppsForWindows,
  blockingHelperArgs,
  canUnlockWindow,
  computeLockWindows,
  createBlockingPreset,
  deleteBlockingPreset,
  desktopSystem,
  duplicateBlockingPreset,
  findWindowForApp,
  forceUnlockBlocking,
  formatUnlockUntil,
  getBlockingSettings,
  isExemptApp,
  listBlockingPresets,
  loadBlockingState,
  nextCopyName,
  nextPresetName,
  normalizeUnlockReason,
  presetLocksDuringLabels,
  presetModeLabel,
  presetSummary,
  pruneBlockingUnlocks,
  saveBlockingSettings,
  shieldMinutesLeft,
  shieldPosition,
  shieldTimeLeftCopy,
  sleepWindowAt,
  updateBlockingPreset,
  windowBlocksApp,
  type LockWindow,
} from './blocking';
import { toDateKey } from './date';
import {
  blockSchema,
  blockingPresetSchema,
  defaultCalendarSettings,
  defaultTopThingSettings,
  focusSessionSchema,
  taskSchema,
  topThingDaySchema,
  type Block,
  type BlockingPreset,
  type FocusSession,
  type Task,
  type TopThingDay,
} from './domain';
import { newBlockingPresetId, newBlockId, newFocusSessionId, newTaskId } from './ids';
import { MemoryStorageAdapter } from './storage';
import { createLocalStore } from './store';
import { saveToolkitSettings } from './settings';
import { setTopThing } from './topThing';

const NOW = new Date('2026-12-27T10:00:00');
const at = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000).toISOString();

function preset(overrides: Partial<BlockingPreset> = {}): BlockingPreset {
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
    ...overrides,
  });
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

function block(overrides: Partial<Block> = {}): Block {
  return blockSchema.parse({
    id: newBlockId(),
    title: 'Deep work',
    notes: '',
    type: 'protected',
    startTime: at(-30),
    endTime: at(30),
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
  });
}

function session(overrides: Partial<FocusSession> = {}): FocusSession {
  return focusSessionSchema.parse({
    id: newFocusSessionId(),
    blockId: null,
    taskId: null,
    status: 'active',
    startedAt: at(-10),
    plannedDurationMs: null,
    pauses: [],
    endedAt: null,
    actualFocusDurationMs: null,
    pomodoro: null,
    durationOffsetMs: 0,
    focusQuality: null,
    label: null,
    assessment: null,
    energyRating: null,
    reflection: null,
    taskFinished: null,
    summaryDismissedAt: null,
    blockEndDismissed: false,
    occurrenceDate: null,
    ...overrides,
  });
}

function topThingDay(overrides: Partial<TopThingDay> = {}): TopThingDay {
  return topThingDaySchema.parse({
    id: toDateKey(NOW),
    date: toDateKey(NOW),
    state: 'planned',
    taskId: newTaskId(),
    presetId: null,
    lockOff: false,
    doneNote: null,
    doneAt: null,
    keepTaskOpen: false,
    createdAt: NOW.toISOString(),
    updatedAt: NOW.toISOString(),
    ...overrides,
  });
}

function baseInput(overrides: Partial<Parameters<typeof computeLockWindows>[0]> = {}) {
  return {
    nowMs: NOW.getTime(),
    presets: [] as BlockingPreset[],
    focusSession: null,
    blocks: [] as Block[],
    calendarSettings: defaultCalendarSettings,
    topThingDay: null,
    topThingTask: null,
    topThingSettings: defaultTopThingSettings,
    distractionBlockingEnabled: true,
    topThingEnabled: true,
    ...overrides,
  };
}

describe('desktop systems and exempt apps', () => {
  it('maps platforms and never blocks the clone or system apps', () => {
    expect(desktopSystem('darwin')).toBe(MAC_SYSTEM);
    expect(desktopSystem('win32')).toBe(WINDOWS_SYSTEM);
    expect(desktopSystem('linux')).toBeNull();
    for (const id of [
      'me.superfocus.clone',
      'me.superfocus.desktop',
      'com.github.electron',
      'com.apple.finder',
      'com.apple.systempreferences',
      'com.apple.screenshot.launcher',
      'com.apple.voiceoverutility',
    ]) {
      expect(isExemptApp(id, MAC_SYSTEM)).toBe(true);
    }
    expect(isExemptApp('com.apple.Safari', MAC_SYSTEM)).toBe(false);
    expect(isExemptApp('superfocus.exe', WINDOWS_SYSTEM)).toBe(true);
    expect(isExemptApp('superfocus staging.exe', WINDOWS_SYSTEM)).toBe(true);
    expect(isExemptApp('superfocus clone.exe', WINDOWS_SYSTEM)).toBe(true);
    expect(isExemptApp('explorer.exe', WINDOWS_SYSTEM)).toBe(true);
    expect(isExemptApp('sffocuswatch.exe', WINDOWS_SYSTEM)).toBe(true);
    expect(isExemptApp('chrome.exe', WINDOWS_SYSTEM)).toBe(false);
  });

  it('blocks listed apps in block mode and everything else in allow mode', () => {
    const blockWindow = { mode: 'block' as const, desktopApps: ['com.tinyspeck.slackmacgap'] };
    expect(windowBlocksApp(blockWindow, 'com.tinyspeck.slackmacgap', MAC_SYSTEM)).toBe(true);
    expect(windowBlocksApp(blockWindow, 'COM.TINYSPECK.SLACKMACGAP', MAC_SYSTEM)).toBe(true);
    expect(windowBlocksApp(blockWindow, 'com.apple.Safari', MAC_SYSTEM)).toBe(false);
    expect(windowBlocksApp(blockWindow, 'com.apple.finder', MAC_SYSTEM)).toBe(false);

    const allowWindow = { mode: 'allow' as const, desktopApps: ['com.apple.Safari'] };
    expect(windowBlocksApp(allowWindow, 'com.apple.Safari', MAC_SYSTEM)).toBe(false);
    expect(windowBlocksApp(allowWindow, 'com.tinyspeck.slackmacgap', MAC_SYSTEM)).toBe(true);
    expect(windowBlocksApp(allowWindow, 'com.apple.finder', MAC_SYSTEM)).toBe(false);

    const emptyAllow = { mode: 'allow' as const, desktopApps: [] };
    expect(windowBlocksApp(emptyAllow, 'com.tinyspeck.slackmacgap', MAC_SYSTEM)).toBe(false);
  });

  it('intersects allowlists across windows and builds helper args', () => {
    const allowA: LockWindow = {
      id: 'a',
      kind: 'focus',
      presetId: newBlockingPresetId(),
      presetName: 'A',
      mode: 'allow',
      desktopApps: ['com.apple.Safari', 'com.apple.Notes'],
      websites: [],
      startMs: 1,
      endMs: null,
      title: 'A',
    };
    const allowB: LockWindow = { ...allowA, id: 'b', desktopApps: ['com.apple.Safari', 'com.apple.Mail'] };
    const blockC: LockWindow = {
      ...allowA,
      id: 'c',
      mode: 'block',
      desktopApps: ['com.tinyspeck.slackmacgap', 'com.apple.finder'],
    };
    expect(allowedAppsForWindows([allowA, allowB], MAC_SYSTEM)).toEqual(['com.apple.safari']);
    expect(allowedAppsForWindows([blockC], MAC_SYSTEM)).toBeNull();
    expect(blockingHelperArgs([allowA, blockC], ['com.discord'], MAC_SYSTEM)).toEqual({
      apps: ['com.apple.notes', 'com.apple.safari', 'com.discord', 'com.tinyspeck.slackmacgap'],
      allow: ['com.apple.notes', 'com.apple.safari'],
    });
    expect(blockingHelperArgs([allowA, allowB, blockC], [], MAC_SYSTEM).allow).toEqual(['com.apple.safari']);
    const allowC: LockWindow = { ...allowA, id: 'd', desktopApps: ['com.apple.Mail'] };
    expect(blockingHelperArgs([allowA, allowC], [], MAC_SYSTEM).allow).toEqual([]);
    expect(blockingHelperArgs([blockC], [], MAC_SYSTEM)).toEqual({
      apps: ['com.tinyspeck.slackmacgap'],
      allow: null,
    });
  });
});

describe('sleep window', () => {
  it('handles evening-to-morning windows across midnight', () => {
    const settings = { sleepWakeUpMinutes: 7 * 60, sleepWindDownMinutes: 23 * 60 };
    const evening = sleepWindowAt(new Date('2026-12-27T23:30:00').getTime(), settings);
    expect(evening).not.toBeNull();
    expect(new Date(evening!.startMs).getHours()).toBe(23);
    expect(new Date(evening!.endMs).getDate()).toBe(28);
    expect(new Date(evening!.endMs).getHours()).toBe(7);

    const earlyMorning = sleepWindowAt(new Date('2026-12-28T02:00:00').getTime(), settings);
    expect(earlyMorning).not.toBeNull();
    expect(new Date(earlyMorning!.startMs).getDate()).toBe(27);
    expect(new Date(earlyMorning!.endMs).getDate()).toBe(28);
    expect(earlyMorning!.dateKey).toBe('2026-12-27');

    expect(sleepWindowAt(new Date('2026-12-27T12:00:00').getTime(), settings)).toBeNull();
  });

  it('handles same-day windows and disabled windows', () => {
    const settings = { sleepWakeUpMinutes: 7 * 60, sleepWindDownMinutes: 60 };
    expect(sleepWindowAt(new Date('2026-12-27T03:00:00').getTime(), settings)).not.toBeNull();
    expect(sleepWindowAt(new Date('2026-12-27T08:00:00').getTime(), settings)).toBeNull();
    expect(sleepWindowAt(NOW.getTime(), { sleepWakeUpMinutes: 420, sleepWindDownMinutes: 420 })).toBeNull();
  });
});

describe('computeLockWindows', () => {
  it('returns nothing when distraction blocking is off', () => {
    const windows = computeLockWindows(
      baseInput({ presets: [preset()], focusSession: session(), distractionBlockingEnabled: false }),
    );
    expect(windows).toEqual([]);
  });

  it('locks during an active focus session and stops when paused', () => {
    const p = preset();
    const active = session();
    const windows = computeLockWindows(baseInput({ presets: [p], focusSession: active }));
    expect(windows).toHaveLength(1);
    expect(windows[0]).toMatchObject({
      id: `focus:${active.id}:${p.id}`,
      kind: 'focus',
      presetName: 'Deep work',
      mode: 'block',
      desktopApps: ['com.tinyspeck.slackmacgap'],
      websites: ['x.com'],
      endMs: null,
    });
    expect(computeLockWindows(baseInput({ presets: [p], focusSession: session({ status: 'paused' }) }))).toEqual([]);
    expect(
      computeLockWindows(
        baseInput({ presets: [preset({ locksDuring: { focus: false, sleep: false, protectedTime: false, topThing: false } })], focusSession: active }),
      ),
    ).toEqual([]);
  });

  it('locks during protected time blocks that are in progress', () => {
    const p = preset({ locksDuring: { focus: false, sleep: false, protectedTime: true, topThing: false } });
    const current = block({ title: 'Deep work' });
    const windows = computeLockWindows(baseInput({ presets: [p], blocks: [current] }));
    expect(windows).toHaveLength(1);
    expect(windows[0]).toMatchObject({
      id: `protected:${current.id}:${toDateKey(NOW)}:${p.id}`,
      kind: 'block',
      title: 'Deep work',
      endMs: new Date(current.endTime).getTime(),
    });
    expect(
      computeLockWindows(baseInput({ presets: [p], blocks: [block({ startTime: at(10), endTime: at(70) })] })),
    ).toEqual([]);
    expect(computeLockWindows(baseInput({ presets: [p], blocks: [block({ isCompleted: true })] }))).toEqual([]);
    expect(computeLockWindows(baseInput({ presets: [p], blocks: [block({ type: 'task' })] }))).toEqual([]);
  });

  it('locks during the sleep window', () => {
    const p = preset({ locksDuring: { focus: false, sleep: true, protectedTime: false, topThing: false } });
    const calendarSettings = { sleepWakeUpMinutes: 7 * 60, sleepWindDownMinutes: 23 * 60 };
    const windows = computeLockWindows(
      baseInput({ presets: [p], calendarSettings, nowMs: new Date('2026-12-27T23:30:00').getTime() }),
    );
    expect(windows).toHaveLength(1);
    expect(windows[0]).toMatchObject({ kind: 'sleep', presetName: 'Deep work' });
    expect(windows[0]!.endMs).not.toBeNull();
    expect(
      computeLockWindows(baseInput({ presets: [p], calendarSettings, nowMs: new Date('2026-12-27T12:00:00').getTime() })),
    ).toEqual([]);
  });

  it('locks distractions for the Top Thing until it is done', () => {
    const p = preset({ locksDuring: { focus: false, sleep: false, protectedTime: false, topThing: true } });
    const t = task();
    const day = topThingDay({ taskId: t.id });
    const windows = computeLockWindows(baseInput({ presets: [p], topThingDay: day, topThingTask: t }));
    expect(windows).toHaveLength(1);
    expect(windows[0]).toMatchObject({
      id: `top-thing:${day.date}:${day.createdAt}:${p.id}`,
      kind: 'top-thing',
      title: 'Write the report',
      endMs: null,
    });
    expect(
      computeLockWindows(baseInput({ presets: [p], topThingDay: day, topThingTask: { ...t, completedAt: at(0) } })),
    ).toEqual([]);
    expect(
      computeLockWindows(baseInput({ presets: [p], topThingDay: { ...day, state: 'done' }, topThingTask: t })),
    ).toEqual([]);
    expect(
      computeLockWindows(baseInput({ presets: [p], topThingDay: { ...day, lockOff: true }, topThingTask: t })),
    ).toEqual([]);
    expect(
      computeLockWindows(
        baseInput({ presets: [p], topThingDay: day, topThingTask: t, topThingEnabled: false }),
      ),
    ).toEqual([]);
  });

  it('uses the Top Thing preset preference and keepClosed setting', () => {
    const first = preset({ name: 'First', order: 0 });
    const chosen = preset({ name: 'Chosen', order: 1 });
    const t = task();
    const day = topThingDay({ taskId: t.id, presetId: chosen.id });
    const windows = computeLockWindows(baseInput({ presets: [first, chosen], topThingDay: day, topThingTask: t }));
    expect(windows[0]!.presetName).toBe('Chosen');

    const settingsChosen = { ...defaultTopThingSettings, presetId: chosen.id };
    const viaSettings = computeLockWindows(
      baseInput({
        presets: [first, chosen],
        topThingDay: topThingDay({ taskId: t.id }),
        topThingTask: t,
        topThingSettings: settingsChosen,
      }),
    );
    expect(viaSettings[0]!.presetName).toBe('Chosen');

    const unflagged = computeLockWindows(
      baseInput({
        presets: [first, chosen],
        topThingDay: topThingDay({ taskId: t.id }),
        topThingTask: t,
        topThingSettings: { ...defaultTopThingSettings, keepClosed: true },
      }),
    );
    expect(unflagged).toEqual([]);

    const noLock = computeLockWindows(
      baseInput({
        presets: [first],
        topThingDay: topThingDay({ taskId: t.id }),
        topThingTask: t,
        topThingSettings: { ...defaultTopThingSettings, keepClosed: false },
      }),
    );
    expect(noLock).toEqual([]);
    const noLockWithPreset = computeLockWindows(
      baseInput({
        presets: [first, chosen],
        topThingDay: day,
        topThingTask: t,
        topThingSettings: { ...defaultTopThingSettings, keepClosed: false },
      }),
    );
    expect(noLockWithPreset).toEqual([]);
  });

  it('orders windows by earliest start with focus first on ties', () => {
    const p = preset({
      locksDuring: { focus: true, sleep: false, protectedTime: true, topThing: true },
    });
    const t = task();
    const day = topThingDay({ taskId: t.id });
    const windows = computeLockWindows(
      baseInput({
        presets: [p],
        focusSession: session({ startedAt: at(-5) }),
        blocks: [block({ startTime: at(-30), endTime: at(30) })],
        topThingDay: day,
        topThingTask: t,
      }),
    );
    expect(windows.map((window) => window.kind)).toEqual(['block', 'focus', 'top-thing']);
  });
});

describe('unlocks', () => {
  const window: LockWindow = {
    id: 'focus:s1:p1',
    kind: 'focus',
    presetId: newBlockingPresetId(),
    presetName: 'Deep work',
    mode: 'block',
    desktopApps: ['com.tinyspeck.slackmacgap'],
    websites: [],
    startMs: NOW.getTime() - 60_000,
    endMs: null,
    title: 'Deep work',
  };

  it('hides windows with active timed or open unlocks and restores them after expiry', () => {
    const timed = {
      id: 'u1' as never,
      windowId: window.id,
      kind: 'timed' as const,
      until: new Date(NOW.getTime() + TIMED_UNLOCK_MS).toISOString(),
      reason: null,
      createdAt: NOW.toISOString(),
    };
    expect(activeLockWindows([window], [timed], NOW.getTime())).toEqual([]);
    expect(activeLockWindows([window], [timed], NOW.getTime() + TIMED_UNLOCK_MS + 1)).toHaveLength(1);
    const open = { ...timed, kind: 'reason' as const, until: null, reason: 'Urgent' };
    expect(activeLockWindows([window], [open], NOW.getTime() + 10 * 24 * 3600_000)).toEqual([]);
  });

  it('only allows unlocking non-focus windows from the shield', () => {
    expect(canUnlockWindow(window)).toBe(false);
    expect(canUnlockWindow({ kind: 'block' })).toBe(true);
    expect(canUnlockWindow({ kind: 'sleep' })).toBe(true);
    expect(canUnlockWindow({ kind: 'top-thing' })).toBe(true);
  });

  it('finds the earliest-started window blocking an app', () => {
    const later: LockWindow = { ...window, id: 'later', startMs: NOW.getTime() - 10_000 };
    const earlier: LockWindow = { ...window, id: 'earlier', startMs: NOW.getTime() - 50_000 };
    expect(findWindowForApp([later, earlier], 'com.tinyspeck.slackmacgap', MAC_SYSTEM)?.id).toBe('earlier');
    expect(findWindowForApp([later, earlier], 'com.apple.Safari', MAC_SYSTEM)).toBeNull();
  });
});

describe('shield geometry and copy', () => {
  it('centers the shield horizontally one third down the display', () => {
    expect(shieldPosition({ x: 0, y: 0, width: 1440, height: 900 }, { width: SHIELD_WIDTH, height: SHIELD_INITIAL_HEIGHT })).toEqual({
      x: 510,
      y: 187,
    });
    expect(shieldPosition({ x: 100, y: 50, width: 1000, height: 800 }, { width: 420, height: 340 })).toEqual({
      x: 390,
      y: 203,
    });
  });

  it('formats time left and unlock times', () => {
    expect(shieldMinutesLeft(null, NOW.getTime())).toBeNull();
    expect(shieldMinutesLeft(NOW.getTime() + 30_000, NOW.getTime())).toBe(1);
    expect(shieldMinutesLeft(NOW.getTime() + 25 * 60_000, NOW.getTime())).toBe(25);
    expect(shieldTimeLeftCopy(0)).toBe('Less than a minute left');
    expect(shieldTimeLeftCopy(1)).toBe('1 minute left');
    expect(shieldTimeLeftCopy(25)).toBe('25 minutes left');
    expect(shieldTimeLeftCopy(120)).toBe('2 hours left');
    const end = new Date('2026-12-27T17:30:00').getTime();
    expect(formatUnlockUntil(end)).toMatch(/5:30/);
  });

  it('trims and caps unlock reasons at 500 characters', () => {
    expect(normalizeUnlockReason('  Waiting on a deploy  ')).toBe('Waiting on a deploy');
    expect(normalizeUnlockReason('x'.repeat(600))).toHaveLength(500);
  });

  it('keeps the original shield copy', () => {
    expect(SHIELD_COPY.focusLockedNote).toBe('Pause or end the session to unlock distractions.');
    expect(SHIELD_COPY.holdHint(10)).toBe('Press and hold for 10 seconds, then tell your coach why.');
    expect(SHIELD_COPY.holdButton).toBe('Hold to unlock');
    expect(SHIELD_COPY.timedUnlock).toBe('Unlock for 5 minutes');
    expect(SHIELD_COPY.budgetTitle(30, 'Slack')).toBe('You’ve used your 30 minutes on Slack today');
    expect(SHIELD_COPY.budgetTitle(1, 'Slack')).toBe('You’ve used your 1 minute on Slack today');
    expect(SHIELD_COPY.unlockAnywayMac).toBe(
      'We couldn’t save that unlock just now. Try again, or unlock on this computer only.',
    );
    expect(SHIELD_COPY.budgetSubline).toBe('It opens again tomorrow.');
    expect(SHIELD_COPY.budgetMoreMinutes).toBe('5 more minutes');
    expect(SHIELD_COPY.budgetRestOfToday).toBe('Open for the rest of today');
    expect(SHIELD_COPY.topThingTitle('Write the report')).toBe('Write the report first');
    expect(SHIELD_COPY.topThingSubline('Slack')).toBe('As agreed with your coach. Slack opens once it’s done.');
    expect(SHIELD_COPY.allowOnlyNote('Deep work')).toBe('Only apps in Deep work open right now.');
    expect(SHIELD_COPY.holdDurations[60]).toBe('1 minute');
  });
});

describe('blocking store actions', () => {
  it('creates, updates, duplicates and deletes presets', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    const first = await createBlockingPreset(store, {}, NOW);
    expect(first.name).toBe('New preset');
    expect(first.mode).toBe('block');
    expect(first.locksDuring).toEqual({ focus: false, sleep: false, protectedTime: false, topThing: false });
    const second = await createBlockingPreset(store, {}, NOW);
    expect(second.name).toBe('New preset 2');
    expect(nextPresetName([first, second])).toBe('New preset 3');
    expect(nextCopyName([first], 'New preset')).toBe('New preset copy');

    const updated = await updateBlockingPreset(
      store,
      first.id,
      { mode: 'allow', websites: ['x.com'], locksDuring: { focus: true, sleep: false, protectedTime: false, topThing: false } },
      NOW,
    );
    expect(updated?.mode).toBe('allow');
    expect(presetSummary(updated!)).toBe('1 site');
    expect(presetLocksDuringLabels(updated!.locksDuring)).toEqual(['Focus sessions']);
    expect(presetModeLabel(updated!.mode)).toBe('Allowlist');

    const copy = await duplicateBlockingPreset(store, first.id, NOW);
    expect(copy?.name).toBe('New preset copy');
    expect(copy?.websites).toEqual(['x.com']);
    expect(await listBlockingPresets(store)).toHaveLength(3);

    expect(await deleteBlockingPreset(store, first.id)).toBe(true);
    expect(await deleteBlockingPreset(store, first.id)).toBe(false);
    expect(await listBlockingPresets(store)).toHaveLength(2);
  });

  it('clears Top Thing references when a preset is deleted', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    const p = await createBlockingPreset(store, { name: 'Lock' }, NOW);
    const t = task();
    await store.tasks.save(t);
    await store.topThingDays.save(topThingDay({ taskId: t.id, presetId: p.id }));
    await store.topThingSettings.save({ ...defaultTopThingSettings, presetId: p.id });
    await deleteBlockingPreset(store, p.id);
    expect((await store.topThingDays.get(toDateKey(NOW)))?.presetId).toBeNull();
    expect((await store.topThingSettings.get('topThing'))?.presetId).toBeNull();
  });

  it('saves blocking settings and prunes expired unlocks', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    expect((await getBlockingSettings(store)).holdSeconds).toBeNull();
    const saved = await saveBlockingSettings(store, { holdSeconds: 30 });
    expect(saved.holdSeconds).toBe(30);
    await addBlockingUnlock(store, { windowId: 'w1', kind: 'timed', until: at(5) }, NOW);
    await addBlockingUnlock(store, { windowId: 'w2', kind: 'reason', until: null, reason: 'Urgent' }, NOW);
    expect(await pruneBlockingUnlocks(store, new Date(NOW.getTime() + 10 * 60_000))).toBe(1);
    expect(await store.blockingUnlocks.list()).toHaveLength(1);
  });

  it('loads blocking state and force-unlocks active windows', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    await saveToolkitSettings(store, {
      extensions: {
        distractionBlocking: true,
        attentionBudget: false,
        topThing: true,
        pomodoro: false,
        realityTracking: false,
        meetingsCoach: false,
        writingCoach: false,
        stack: true,
      },
    });
    const p = await createBlockingPreset(
      store,
      { name: 'Focus lock', locksDuring: { focus: true, topThing: true } },
      NOW,
    );
    const t = task();
    await store.tasks.save(t);
    await setTopThing(store, { date: toDateKey(NOW), taskId: t.id, now: NOW });
    const s = session();
    await store.focusSessions.save(s);
    const state = await loadBlockingState(store, NOW);
    expect(state.activeWindows.map((window) => window.kind).sort()).toEqual(['focus', 'top-thing']);
    expect(state.presets[0]!.id).toBe(p.id);

    expect(await forceUnlockBlocking(store, NOW)).toBe(1);
    const after = await loadBlockingState(store, NOW);
    expect(after.activeWindows.map((window) => window.kind)).toEqual(['focus']);
    expect(after.unlocks).toHaveLength(1);
  });
});
