import { describe, expect, it } from 'vitest';
import { blockingPresetSchema, taskSchema, type BlockingPreset, type Task } from './domain';
import { newBlockingPresetId, newTaskId } from './ids';
import { MemoryStorageAdapter } from './storage';
import { createLocalStore } from './store';
import {
  clearTopThing,
  completeTopThing,
  forceUnlockTopThing,
  getTopThingDay,
  getTopThingSettings,
  saveTopThingSettings,
  setTopThing,
  topThingHistory,
  topThingHistorySummary,
  topThingLockPreset,
} from './topThing';

const NOW = new Date('2026-12-27T10:00:00');
const TODAY = '2026-12-27';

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

function preset(overrides: Partial<BlockingPreset> = {}): BlockingPreset {
  return blockingPresetSchema.parse({
    id: newBlockingPresetId(),
    name: 'Deep work',
    mode: 'block',
    websites: [],
    desktopApps: [],
    locksDuring: { focus: false, sleep: false, protectedTime: false, topThing: false },
    order: 0,
    createdAt: NOW.toISOString(),
    updatedAt: NOW.toISOString(),
    ...overrides,
  });
}

describe('Top Thing settings and days', () => {
  it('saves settings and sets, clears and force-unlocks a day', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    expect(await getTopThingSettings(store)).toMatchObject({ doneNote: true, keepClosed: true, presetId: null });
    await saveTopThingSettings(store, { doneNote: false, keepClosed: false });
    expect(await getTopThingSettings(store)).toMatchObject({ doneNote: false, keepClosed: false });

    const t = task();
    await store.tasks.save(t);
    const day = await setTopThing(store, { date: TODAY, taskId: t.id, now: NOW });
    expect(day).toMatchObject({ id: TODAY, date: TODAY, state: 'planned', taskId: t.id, lockOff: false });
    expect(await getTopThingDay(store, TODAY)).toEqual(day);

    await expect(setTopThing(store, { date: TODAY, taskId: newTaskId(), now: NOW })).rejects.toThrow('Task not found');

    expect(await clearTopThing(store, TODAY)).toBe(true);
    expect(await clearTopThing(store, TODAY)).toBe(false);

    await setTopThing(store, { date: TODAY, taskId: t.id, now: NOW });
    expect(await forceUnlockTopThing(store, TODAY)).toBe(true);
    expect(await getTopThingDay(store, TODAY)).toBeNull();
  });

  it('replaces the day record when a new Top Thing is set and clears presetId explicitly', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    const t = task();
    await store.tasks.save(t);
    const presetId = newBlockingPresetId();
    const first = await setTopThing(store, { date: TODAY, taskId: t.id, presetId, lockOff: true, now: NOW });
    expect(first).toMatchObject({ presetId, lockOff: true, createdAt: NOW.toISOString() });
    const later = new Date(NOW.getTime() + 60_000);
    const second = await setTopThing(store, { date: TODAY, taskId: t.id, presetId: null, now: later });
    expect(second.presetId).toBeNull();
    expect(second.lockOff).toBe(false);
    expect(second.createdAt).toBe(later.toISOString());
  });

  it('completes the Top Thing with a required done note, task completion and journal entry', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    const t = task();
    await store.tasks.save(t);
    await setTopThing(store, { date: TODAY, taskId: t.id, now: NOW });

    await expect(completeTopThing(store, { date: TODAY, doneNote: '  ', now: NOW })).rejects.toThrow(
      'Share what you got done to mark it done.',
    );

    const result = await completeTopThing(store, { date: TODAY, doneNote: 'Shipped the draft', now: NOW });
    expect(result.day).toMatchObject({ state: 'done', doneNote: 'Shipped the draft', keepTaskOpen: false });
    expect(result.day.doneAt).toBe(NOW.toISOString());
    expect(result.task?.completedAt).toBe(NOW.toISOString());
    expect((await store.tasks.get(t.id))?.completedAt).toBe(NOW.toISOString());
    expect(result.journalEntry).toMatchObject({
      body: 'Shipped the draft',
      date: TODAY,
      kind: 'reflection',
      title: 'Top Thing: Write the report',
    });
    expect(await store.journalEntries.list()).toHaveLength(1);

    const again = await completeTopThing(store, { date: TODAY, doneNote: 'Second note', now: NOW });
    expect(again.day).toEqual(result.day);
    expect(again.journalEntry).toBeNull();
    expect(await store.journalEntries.list()).toHaveLength(1);
  });

  it('can keep the task open and allows an empty note when done notes are off', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    const t = task();
    await store.tasks.save(t);
    await setTopThing(store, { date: TODAY, taskId: t.id, now: NOW });
    const kept = await completeTopThing(store, { date: TODAY, doneNote: 'Good progress', keepTaskOpen: true, now: NOW });
    expect(kept.day.keepTaskOpen).toBe(true);
    expect(kept.task?.completedAt).toBeNull();
    expect((await store.tasks.get(t.id))?.completedAt).toBeNull();

    await saveTopThingSettings(store, { doneNote: false });
    await setTopThing(store, { date: TODAY, taskId: t.id, now: NOW });
    const noNote = await completeTopThing(store, { date: TODAY, doneNote: '', now: NOW });
    expect(noNote.day.state).toBe('done');
    expect(noNote.day.doneNote).toBeNull();
    expect(noNote.journalEntry).toBeNull();
    expect((await store.tasks.get(t.id))?.completedAt).toBe(NOW.toISOString());
  });

  it('rejects completing a day with no Top Thing', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    await expect(completeTopThing(store, { date: TODAY, doneNote: 'Done', now: NOW })).rejects.toThrow(
      'No top thing set for this day',
    );
  });
});

describe('Top Thing history and lock preset', () => {
  it('summarises the last seven days', () => {
    const days = [
      { date: '2026-12-21', state: 'done' as const },
      { date: '2026-12-22', state: 'planned' as const },
      { date: '2026-12-24', state: 'done' as const },
      { date: '2026-12-27', state: 'planned' as const },
    ].map((entry) => ({
      id: entry.date,
      date: entry.date,
      state: entry.state,
      taskId: newTaskId(),
      presetId: null,
      lockOff: false,
      doneNote: null,
      doneAt: null,
      keepTaskOpen: false,
      createdAt: NOW.toISOString(),
      updatedAt: NOW.toISOString(),
    }));
    const history = topThingHistory(days, TODAY, 7);
    expect(history.map((entry) => entry.state)).toEqual([
      'done',
      'missed',
      'notPlanned',
      'done',
      'notPlanned',
      'notPlanned',
      'planned',
    ]);
    expect(topThingHistorySummary(history)).toEqual({ setOn: 4, doneOn: 2 });
  });

  it('picks the lock preset from the day, settings or a preset that locks during Top Thing', () => {
    const first = preset({ name: 'First', order: 0 });
    const flagged = preset({
      name: 'Flagged',
      order: 1,
      locksDuring: { focus: false, sleep: false, protectedTime: false, topThing: true },
    });
    const chosen = preset({ name: 'Chosen', order: 2 });
    const baseDay = {
      id: TODAY,
      date: TODAY,
      state: 'planned' as const,
      taskId: newTaskId(),
      presetId: null,
      lockOff: false,
      doneNote: null,
      doneAt: null,
      keepTaskOpen: false,
      createdAt: NOW.toISOString(),
      updatedAt: NOW.toISOString(),
    };
    const settings = { id: 'topThing' as const, doneNote: true, keepClosed: true, presetId: null };
    expect(topThingLockPreset(baseDay, settings, [first, flagged, chosen])?.name).toBe('Flagged');
    expect(topThingLockPreset({ ...baseDay, presetId: chosen.id }, settings, [first, flagged, chosen])?.name).toBe('Chosen');
    expect(topThingLockPreset(baseDay, { ...settings, presetId: chosen.id }, [first, flagged, chosen])?.name).toBe('Chosen');
    expect(topThingLockPreset(baseDay, { ...settings, keepClosed: false }, [first, flagged, chosen])).toBeNull();
    expect(
      topThingLockPreset({ ...baseDay, presetId: chosen.id }, { ...settings, keepClosed: false }, [first, flagged, chosen]),
    ).toBeNull();
    expect(topThingLockPreset({ ...baseDay, state: 'done' }, settings, [first, flagged, chosen])).toBeNull();
    expect(topThingLockPreset({ ...baseDay, lockOff: true }, settings, [first, flagged, chosen])).toBeNull();
    expect(topThingLockPreset(baseDay, settings, [first, chosen])).toBeNull();
    expect(topThingLockPreset(baseDay, settings, [])).toBeNull();
  });
});
