import { addDays, toDateKey } from './date';
import {
  defaultTopThingSettings,
  topThingDaySchema,
  topThingSettingsSchema,
  type BlockingPreset,
  type DateKey,
  type JournalEntry,
  type Task,
  type TopThingDay,
  type TopThingSettings,
} from './domain';
import type { BlockingPresetId, TaskId } from './ids';
import { createJournalEntry } from './journal';
import type { LocalStore } from './store';

export async function getTopThingSettings(store: LocalStore): Promise<TopThingSettings> {
  return (await store.topThingSettings.get('topThing')) ?? defaultTopThingSettings;
}

export async function saveTopThingSettings(
  store: LocalStore,
  patch: Partial<Omit<TopThingSettings, 'id'>>,
): Promise<TopThingSettings> {
  const current = await getTopThingSettings(store);
  const next = topThingSettingsSchema.parse({ ...current, ...patch, id: 'topThing' });
  await store.topThingSettings.save(next);
  return next;
}

export async function getTopThingDay(store: LocalStore, date: DateKey): Promise<TopThingDay | null> {
  return store.topThingDays.get(date);
}

export interface SetTopThingInput {
  date: DateKey;
  taskId: TaskId;
  presetId?: BlockingPresetId | null;
  lockOff?: boolean;
  now?: Date;
}

export async function setTopThing(store: LocalStore, input: SetTopThingInput): Promise<TopThingDay> {
  const now = input.now ?? new Date();
  const task = await store.tasks.get(input.taskId);
  if (!task) throw new Error('Task not found');
  const existing = await store.topThingDays.get(input.date);
  const timestamp = now.toISOString();
  const day = topThingDaySchema.parse({
    id: input.date,
    date: input.date,
    state: 'planned',
    taskId: input.taskId,
    presetId: input.presetId !== undefined ? input.presetId : (existing?.presetId ?? null),
    lockOff: input.lockOff ?? false,
    doneNote: null,
    doneAt: null,
    keepTaskOpen: false,
    createdAt: timestamp,
    updatedAt: timestamp,
  });
  await store.topThingDays.save(day);
  return day;
}

export async function clearTopThing(store: LocalStore, date: DateKey): Promise<boolean> {
  const existing = await store.topThingDays.get(date);
  if (!existing) return false;
  await store.topThingDays.delete(date);
  return true;
}

export async function forceUnlockTopThing(store: LocalStore, date: DateKey): Promise<boolean> {
  return clearTopThing(store, date);
}

export interface CompleteTopThingInput {
  date: DateKey;
  doneNote?: string | null;
  keepTaskOpen?: boolean;
  now?: Date;
}

export interface CompleteTopThingResult {
  day: TopThingDay;
  journalEntry: JournalEntry | null;
  task: Task | null;
}

export async function completeTopThing(store: LocalStore, input: CompleteTopThingInput): Promise<CompleteTopThingResult> {
  const now = input.now ?? new Date();
  const day = await store.topThingDays.get(input.date);
  if (!day) throw new Error('No top thing set for this day');
  if (day.state === 'done') {
    return { day, journalEntry: null, task: await store.tasks.get(day.taskId) };
  }
  const settings = await getTopThingSettings(store);
  const note = (input.doneNote ?? '').trim();
  if (settings.doneNote && note.length === 0) {
    throw new Error('Share what you got done to mark it done.');
  }
  const keepTaskOpen = input.keepTaskOpen === true;
  const timestamp = now.toISOString();
  const nextDay = topThingDaySchema.parse({
    ...day,
    state: 'done',
    doneNote: note.length > 0 ? note : null,
    doneAt: timestamp,
    keepTaskOpen,
    updatedAt: timestamp,
  });
  await store.topThingDays.save(nextDay);

  let task: Task | null = await store.tasks.get(day.taskId);
  if (task && !keepTaskOpen && task.completedAt === null) {
    task = { ...task, completedAt: timestamp };
    await store.tasks.save(task);
  }

  let journalEntry: JournalEntry | null = null;
  if (note.length > 0) {
    journalEntry = createJournalEntry({
      body: note,
      date: input.date,
      kind: 'reflection',
      title: task ? `Top Thing: ${task.title}` : 'Top Thing',
      now,
    });
    await store.journalEntries.save(journalEntry);
  }
  return { day: nextDay, journalEntry, task };
}

export type TopThingHistoryState = 'done' | 'planned' | 'missed' | 'notPlanned';

export interface TopThingHistoryEntry {
  date: DateKey;
  state: TopThingHistoryState;
}

export function topThingHistory(
  days: readonly TopThingDay[],
  todayKey: DateKey,
  count = 7,
): TopThingHistoryEntry[] {
  const byDate = new Map(days.map((day) => [day.date, day]));
  const entries: TopThingHistoryEntry[] = [];
  for (let offset = count - 1; offset >= 0; offset -= 1) {
    const date = addDays(todayKey, -offset);
    const day = byDate.get(date);
    let state: TopThingHistoryState = 'notPlanned';
    if (day?.state === 'done') state = 'done';
    else if (day?.state === 'planned') state = date === todayKey ? 'planned' : 'missed';
    entries.push({ date, state });
  }
  return entries;
}

export function topThingHistorySummary(entries: readonly TopThingHistoryEntry[]): { setOn: number; doneOn: number } {
  let setOn = 0;
  let doneOn = 0;
  for (const entry of entries) {
    if (entry.state !== 'notPlanned') setOn += 1;
    if (entry.state === 'done') doneOn += 1;
  }
  return { setOn, doneOn };
}

export function topThingLockPreset(
  day: TopThingDay | null,
  settings: TopThingSettings,
  presets: readonly BlockingPreset[],
): BlockingPreset | null {
  if (!day || day.state !== 'planned' || day.lockOff) return null;
  if (!settings.keepClosed) return null;
  const explicitId = day.presetId ?? settings.presetId;
  if (explicitId) {
    const explicit = presets.find((preset) => preset.id === explicitId);
    if (explicit) return explicit;
  }
  return presets.find((preset) => preset.locksDuring.topThing) ?? presets[0] ?? null;
}

export function todayDateKey(now: Date = new Date()): DateKey {
  return toDateKey(now);
}
