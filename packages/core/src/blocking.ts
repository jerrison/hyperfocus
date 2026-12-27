import { addDays, toDateKey } from './date';
import {
  blockingPresetSchema,
  blockingSettingsSchema,
  blockingUnlockSchema,
  defaultBlockingSettings,
  defaultCalendarSettings,
  type Block,
  type BlockingLocksDuring,
  type BlockingPreset,
  type BlockingPresetMode,
  type BlockingSettings,
  type BlockingUnlock,
  type BlockingUnlockKind,
  type CalendarSettings,
  type DateKey,
  type FocusSession,
  type HoldSeconds,
  type Task,
  type TopThingDay,
  type TopThingSettings,
} from './domain';
import type { DesktopTheme, Point, Rect } from './desktop';
import { getOpenFocusSession } from './focusStore';
import {
  newBlockingPresetId,
  newBlockingUnlockId,
  type AttentionBudgetLimitId,
  type BlockingPresetId,
} from './ids';
import { expandBlocks } from './recurrence';
import { getToolkitSettings } from './settings';
import type { LocalStore } from './store';
import { getTopThingDay, getTopThingSettings, topThingLockPreset } from './topThing';

export const TIMED_UNLOCK_MS = 5 * 60_000;
export const REASON_MAX_LENGTH = 500;
export const SHIELD_WIDTH = 420;
export const SHIELD_INITIAL_HEIGHT = 340;
export const SHIELD_REVEAL_FALLBACK_MS = 600;
export const SHIELD_TOP_RATIO = 1 / 3;
export const HOLD_DURATIONS: readonly HoldSeconds[] = [10, 20, 30, 60];
export const FORCE_UNLOCK_MS = 24 * 60 * 60_000;

export type ShieldWindowKind = 'focus' | 'block' | 'sleep' | 'top-thing';
export type ShieldUnlockState = 'idle' | 'pending' | 'offline' | 'failed';
export type ShieldUnlockMethod = 'reason' | 'timed';

export interface DesktopSystem {
  platform: 'mac' | 'windows';
  exemptAppIds: ReadonlySet<string>;
  ownsApp: (appId: string) => boolean;
  skipsAdminApps: boolean;
}

const WINDOWS_APP_SUFFIX = '.exe';

export function isWindowsApp(appId: string): boolean {
  return appId.toLowerCase().endsWith(WINDOWS_APP_SUFFIX);
}

export const MAC_SYSTEM: DesktopSystem = {
  platform: 'mac',
  exemptAppIds: new Set([
    'me.superfocus.clone',
    'me.superfocus.desktop',
    'me.superfocus.desktop.staging',
    'com.github.electron',
    'com.apple.finder',
    'com.apple.systempreferences',
    'com.apple.screenshot.launcher',
    'com.apple.voiceoverutility',
  ]),
  ownsApp: (appId) => !isWindowsApp(appId),
  skipsAdminApps: false,
};

export const WINDOWS_SYSTEM: DesktopSystem = {
  platform: 'windows',
  exemptAppIds: new Set([
    'superfocus.exe',
    'superfocus staging.exe',
    'superfocus clone.exe',
    'explorer.exe',
    'sffocuswatch.exe',
  ]),
  ownsApp: isWindowsApp,
  skipsAdminApps: true,
};

export function desktopSystem(platform: string): DesktopSystem | null {
  if (platform === 'darwin') return MAC_SYSTEM;
  if (platform === 'win32') return WINDOWS_SYSTEM;
  return null;
}

export function isExemptApp(appId: string, system: DesktopSystem): boolean {
  return system.exemptAppIds.has(appId.toLowerCase());
}

export interface LockWindow {
  id: string;
  kind: ShieldWindowKind;
  presetId: BlockingPresetId;
  presetName: string;
  mode: BlockingPresetMode;
  desktopApps: string[];
  websites: string[];
  startMs: number;
  endMs: number | null;
  title: string;
}

export interface LockWindowInput {
  nowMs: number;
  presets: readonly BlockingPreset[];
  focusSession: FocusSession | null;
  blocks: readonly Block[];
  calendarSettings: Pick<CalendarSettings, 'sleepWakeUpMinutes' | 'sleepWindDownMinutes'>;
  topThingDay: TopThingDay | null;
  topThingTask: Task | null;
  topThingSettings: TopThingSettings;
  distractionBlockingEnabled: boolean;
  topThingEnabled: boolean;
}

export interface SleepWindow {
  startMs: number;
  endMs: number;
  dateKey: DateKey;
}

export function sleepWindowAt(
  nowMs: number,
  calendarSettings: Pick<CalendarSettings, 'sleepWakeUpMinutes' | 'sleepWindDownMinutes'>,
): SleepWindow | null {
  const wake = calendarSettings.sleepWakeUpMinutes;
  const wind = calendarSettings.sleepWindDownMinutes;
  if (wake === wind) return null;
  const now = new Date(nowMs);
  const minutes = now.getHours() * 60 + now.getMinutes() + now.getSeconds() / 60 + now.getMilliseconds() / 60_000;
  const base = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const at = (dayOffset: number, mins: number): number =>
    new Date(base.getFullYear(), base.getMonth(), base.getDate() + dayOffset, 0, mins, 0, 0).getTime();
  if (wind > wake) {
    if (minutes >= wind) {
      const startMs = at(0, wind);
      return { startMs, endMs: at(1, wake), dateKey: toDateKey(new Date(startMs)) };
    }
    if (minutes < wake) {
      const startMs = at(-1, wind);
      return { startMs, endMs: at(0, wake), dateKey: toDateKey(new Date(startMs)) };
    }
    return null;
  }
  if (minutes >= wind && minutes < wake) {
    const startMs = at(0, wind);
    return { startMs, endMs: at(0, wake), dateKey: toDateKey(new Date(startMs)) };
  }
  return null;
}

const KIND_ORDER: Record<ShieldWindowKind, number> = { focus: 0, block: 1, sleep: 2, 'top-thing': 3 };

function sortPresets(presets: readonly BlockingPreset[]): BlockingPreset[] {
  return [...presets].sort(
    (a, b) => a.order - b.order || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id),
  );
}

export function computeLockWindows(input: LockWindowInput): LockWindow[] {
  if (!input.distractionBlockingEnabled) return [];
  const windows: LockWindow[] = [];
  const nowMs = input.nowMs;
  const presets = sortPresets(input.presets);
  const appsOf = (preset: BlockingPreset): string[] => preset.desktopApps.map((app) => app.bundleId);

  const session = input.focusSession;
  if (session && session.status === 'active') {
    const startMs = new Date(session.startedAt).getTime();
    for (const preset of presets) {
      if (!preset.locksDuring.focus) continue;
      windows.push({
        id: `focus:${session.id}:${preset.id}`,
        kind: 'focus',
        presetId: preset.id,
        presetName: preset.name,
        mode: preset.mode,
        desktopApps: appsOf(preset),
        websites: [...preset.websites],
        startMs,
        endMs: null,
        title: preset.name,
      });
    }
  }

  const todayKey = toDateKey(new Date(nowMs));
  const occurrences = expandBlocks([...input.blocks], addDays(todayKey, -1), todayKey);
  for (const occurrence of occurrences) {
    const block = occurrence.block;
    if (block.type !== 'protected' || block.isCompleted || block.isAllDay) continue;
    const startMs = new Date(occurrence.startTime).getTime();
    const endMs = new Date(occurrence.endTime).getTime();
    if (!(startMs <= nowMs && nowMs < endMs)) continue;
    for (const preset of presets) {
      if (!preset.locksDuring.protectedTime) continue;
      windows.push({
        id: `protected:${block.id}:${occurrence.dateKey}:${preset.id}`,
        kind: 'block',
        presetId: preset.id,
        presetName: preset.name,
        mode: preset.mode,
        desktopApps: appsOf(preset),
        websites: [...preset.websites],
        startMs,
        endMs,
        title: block.title || preset.name,
      });
    }
  }

  const sleep = sleepWindowAt(nowMs, input.calendarSettings);
  if (sleep) {
    for (const preset of presets) {
      if (!preset.locksDuring.sleep) continue;
      windows.push({
        id: `sleep:${sleep.dateKey}:${preset.id}`,
        kind: 'sleep',
        presetId: preset.id,
        presetName: preset.name,
        mode: preset.mode,
        desktopApps: appsOf(preset),
        websites: [...preset.websites],
        startMs: sleep.startMs,
        endMs: sleep.endMs,
        title: preset.name,
      });
    }
  }

  if (input.topThingEnabled) {
    const day = input.topThingDay;
    const task = input.topThingTask;
    if (day && task && task.completedAt === null) {
      const preset = topThingLockPreset(day, input.topThingSettings, presets);
      if (preset) {
        windows.push({
          id: `top-thing:${day.date}:${day.createdAt}:${preset.id}`,
          kind: 'top-thing',
          presetId: preset.id,
          presetName: preset.name,
          mode: preset.mode,
          desktopApps: appsOf(preset),
          websites: [...preset.websites],
          startMs: new Date(day.createdAt).getTime(),
          endMs: null,
          title: task.title,
        });
      }
    }
  }

  return windows.sort(
    (a, b) => a.startMs - b.startMs || KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.id.localeCompare(b.id),
  );
}

export function isWindowUnlocked(
  window: Pick<LockWindow, 'id'>,
  unlocks: readonly BlockingUnlock[],
  nowMs: number,
): boolean {
  return unlocks.some((unlock) => {
    if (unlock.windowId !== window.id) return false;
    if (unlock.until === null) return true;
    return new Date(unlock.until).getTime() > nowMs;
  });
}

export function activeLockWindows(
  windows: readonly LockWindow[],
  unlocks: readonly BlockingUnlock[],
  nowMs: number,
): LockWindow[] {
  return windows.filter((window) => !isWindowUnlocked(window, unlocks, nowMs));
}

export function canUnlockWindow(window: Pick<LockWindow, 'kind'>): boolean {
  return window.kind !== 'focus';
}

export function normalizeUnlockReason(reason: string): string {
  return reason.trim().slice(0, REASON_MAX_LENGTH);
}

export function windowBlocksApp(
  window: Pick<LockWindow, 'mode' | 'desktopApps'>,
  appId: string,
  system: DesktopSystem,
): boolean {
  const id = appId.toLowerCase();
  if (system.exemptAppIds.has(id)) return false;
  const listed = (apps: readonly string[]): boolean => apps.some((app) => app.toLowerCase() === id);
  if (window.mode !== 'allow') return listed(window.desktopApps);
  const allowed = window.desktopApps.filter((app) => system.ownsApp(app));
  if (allowed.length === 0) return false;
  return !listed(allowed);
}

export function allowedAppsForWindows(windows: readonly LockWindow[], system: DesktopSystem): string[] | null {
  const lists: string[][] = [];
  for (const window of windows) {
    if (window.mode !== 'allow') continue;
    const allowed = window.desktopApps
      .map((app) => app.toLowerCase())
      .filter((id) => system.ownsApp(id) && !system.exemptAppIds.has(id));
    if (allowed.length > 0) lists.push(allowed);
  }
  if (lists.length === 0) return null;
  const [first, ...rest] = lists;
  const shared = (first ?? []).filter((id) => rest.every((list) => list.includes(id)));
  return [...new Set(shared)].sort();
}

export function blockedAppsForWindows(windows: readonly LockWindow[], system: DesktopSystem): string[] {
  const ids = new Set<string>();
  for (const window of windows) {
    for (const app of window.desktopApps) {
      const id = app.toLowerCase();
      if (system.ownsApp(id) && !system.exemptAppIds.has(id)) ids.add(id);
    }
  }
  return [...ids].sort();
}

export function findWindowForApp(
  windows: readonly LockWindow[],
  appId: string,
  system: DesktopSystem,
): LockWindow | null {
  const sorted = [...windows].sort(
    (a, b) => a.startMs - b.startMs || KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.id.localeCompare(b.id),
  );
  return sorted.find((window) => windowBlocksApp(window, appId, system)) ?? null;
}

export interface BlockingHelperArgs {
  apps: string[];
  allow: string[] | null;
}

export function blockingHelperArgs(
  windows: readonly LockWindow[],
  closedBudgetApps: readonly string[],
  system: DesktopSystem,
): BlockingHelperArgs {
  const blockIds = new Set<string>();
  const add = (app: string): void => {
    const id = app.toLowerCase();
    if (system.ownsApp(id) && !system.exemptAppIds.has(id)) blockIds.add(id);
  };
  for (const window of windows) for (const app of window.desktopApps) add(app);
  for (const app of closedBudgetApps) add(app);
  return { apps: [...blockIds].sort(), allow: allowedAppsForWindows(windows, system) };
}

export function shieldPosition(workArea: Rect, size: { width: number; height: number }): Point {
  return {
    x: Math.round(workArea.x + (workArea.width - size.width) / 2),
    y: Math.round(workArea.y + (workArea.height - size.height) * SHIELD_TOP_RATIO),
  };
}

export function shieldMinutesLeft(endMs: number | null, nowMs: number): number | null {
  if (endMs === null) return null;
  return Math.max(0, Math.ceil((endMs - nowMs) / 60_000));
}

export function shieldTimeLeftCopy(minutes: number): string {
  if (minutes < 1) return 'Less than a minute left';
  if (minutes < 90) return `${minutes} ${minutes === 1 ? 'minute' : 'minutes'} left`;
  const hours = Math.round(minutes / 60);
  return `${hours} ${hours === 1 ? 'hour' : 'hours'} left`;
}

export function formatUnlockUntil(endMs: number): string {
  return new Date(endMs).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

export const SHIELD_COPY = {
  focusLockedNote: 'Pause or end the session to unlock distractions.',
  holdHint: (seconds: number): string => `Press and hold for ${seconds} seconds, then tell your coach why.`,
  holdButton: 'Hold to unlock',
  holdAnnounceStart: 'Holding to unlock',
  holdAnnounceHalf: 'Five seconds left',
  holdAnnounceCancel: 'Hold cancelled',
  holdButtonActive: (seconds: number): string => `Keep holding (${seconds})`,
  reasonLabel: 'What came up?',
  reasonPlaceholder: 'I need to reply to an urgent message',
  reasonCaption: 'Your coach reads it and remembers what tends to pull you out of protected time.',
  unlock: 'Unlock',
  unlocking: 'Unlocking…',
  keepLocked: 'Keep locked',
  back: 'Back',
  timedUnlock: 'Unlock for 5 minutes',
  unlockUntil: (time: string): string => `Unlock until ${time}`,
  holdHintTimed: (seconds: number): string => `Press and hold for ${seconds} seconds.`,
  lockNow: 'Lock now',
  keepBlocking: 'Keep blocking',
  lockedForNow: 'Locked for now',
  unlockEarly: 'Unlock distractions early',
  unlockEarlyShort: 'Unlock early',
  pauseSession: 'Pause session',
  resumeSession: 'Resume session',
  openSuperfocus: 'Open Superfocus',
  allowOnlyNote: (presetName: string | null): string => `Only apps in ${presetName ?? 'Custom'} open right now.`,
  couldNotUnlock: 'Could not unlock',
  retry: 'Try again',
  unlockAnyway: 'Unlock anyway',
  unlockAnywayMac:
    'We couldn’t save that unlock just now. Try again, or unlock on this computer only.',
  budgetTitle: (minutes: number, name: string): string =>
    `You’ve used your ${minutes} ${minutes === 1 ? 'minute' : 'minutes'} on ${name} today`,
  budgetSubline: 'It opens again tomorrow.',
  budgetGotIt: 'Got it',
  budgetMoreMinutes: '5 more minutes',
  budgetRestOfToday: 'Open for the rest of today',
  budgetReasonLabel: 'What came up?',
  budgetReasonCaption: 'Your coach will see it, then it stays open for the rest of today.',
  budgetReasonPlaceholder: 'I need it for work this afternoon',
  topThingTitle: (title: string): string => `${title} first`,
  topThingSubline: (appName: string): string => `As agreed with your coach. ${appName} opens once it’s done.`,
  holdDurations: { 10: '10 seconds', 20: '20 seconds', 30: '30 seconds', 60: '1 minute' } as Record<HoldSeconds, string>,
} as const;

export interface ShieldLockWindowInfo {
  id: string;
  kind: ShieldWindowKind;
  mode: BlockingPresetMode;
  presetName: string;
  title: string;
  endMs: number | null;
}

export interface ShieldLockData {
  kind: 'lock';
  window: ShieldLockWindowInfo;
  appName: string;
  appIcon: string | null;
  holdSeconds: HoldSeconds | null;
  unlockState: ShieldUnlockState;
  error: string | null;
  theme: DesktopTheme;
}

export interface ShieldBudgetData {
  kind: 'budget';
  budget: { id: AttentionBudgetLimitId; localDate: DateKey; allowedSeconds: number };
  appName: string;
  appIcon: string | null;
  holdSeconds: HoldSeconds | null;
  unlockState: ShieldUnlockState;
  error: string | null;
  theme: DesktopTheme;
}

export type ShieldWindowData = ShieldLockData | ShieldBudgetData;

export type ShieldCommand =
  | { type: 'dismiss' }
  | { type: 'unlockTimed' }
  | { type: 'unlock'; reason: string }
  | { type: 'unlockLocal'; timed?: boolean }
  | { type: 'pauseSession' }
  | { type: 'extendBudget' }
  | { type: 'unlockBudgetToday'; reason: string };

export async function getBlockingSettings(store: LocalStore): Promise<BlockingSettings> {
  return (await store.blockingSettings.get('blocking')) ?? defaultBlockingSettings;
}

export async function saveBlockingSettings(
  store: LocalStore,
  patch: Partial<Omit<BlockingSettings, 'id'>>,
): Promise<BlockingSettings> {
  const current = await getBlockingSettings(store);
  const next = blockingSettingsSchema.parse({ ...current, ...patch, id: 'blocking' });
  await store.blockingSettings.save(next);
  return next;
}

export async function listBlockingPresets(store: LocalStore): Promise<BlockingPreset[]> {
  return sortPresets(await store.blockingPresets.list());
}

export function nextPresetName(existing: readonly BlockingPreset[]): string {
  const names = new Set(existing.map((preset) => preset.name));
  if (!names.has('New preset')) return 'New preset';
  let index = 2;
  while (names.has(`New preset ${index}`)) index += 1;
  return `New preset ${index}`;
}

export function nextCopyName(existing: readonly BlockingPreset[], name: string): string {
  const names = new Set(existing.map((preset) => preset.name));
  const base = `${name} copy`;
  if (!names.has(base)) return base;
  let index = 2;
  while (names.has(`${base} ${index}`)) index += 1;
  return `${base} ${index}`;
}

export interface CreateBlockingPresetInput {
  name?: string;
  mode?: BlockingPresetMode;
  websites?: string[];
  desktopApps?: BlockingPreset['desktopApps'];
  locksDuring?: Partial<BlockingLocksDuring>;
}

export async function createBlockingPreset(
  store: LocalStore,
  input: CreateBlockingPresetInput = {},
  now: Date = new Date(),
): Promise<BlockingPreset> {
  const existing = await listBlockingPresets(store);
  const timestamp = now.toISOString();
  const preset = blockingPresetSchema.parse({
    id: newBlockingPresetId(),
    name: input.name?.trim() || nextPresetName(existing),
    mode: input.mode ?? 'block',
    websites: input.websites ?? [],
    desktopApps: input.desktopApps ?? [],
    locksDuring: { ...input.locksDuring },
    order: existing.length,
    createdAt: timestamp,
    updatedAt: timestamp,
  });
  await store.blockingPresets.save(preset);
  return preset;
}

export async function updateBlockingPreset(
  store: LocalStore,
  id: BlockingPresetId,
  patch: Partial<Omit<BlockingPreset, 'id' | 'createdAt'>>,
  now: Date = new Date(),
): Promise<BlockingPreset | null> {
  const existing = await store.blockingPresets.get(id);
  if (!existing) return null;
  const next = blockingPresetSchema.parse({ ...existing, ...patch, id, updatedAt: now.toISOString() });
  await store.blockingPresets.save(next);
  return next;
}

export async function duplicateBlockingPreset(
  store: LocalStore,
  id: BlockingPresetId,
  now: Date = new Date(),
): Promise<BlockingPreset | null> {
  const existing = await store.blockingPresets.get(id);
  if (!existing) return null;
  const all = await listBlockingPresets(store);
  const timestamp = now.toISOString();
  const copy = blockingPresetSchema.parse({
    ...existing,
    id: newBlockingPresetId(),
    name: nextCopyName(all, existing.name),
    order: all.length,
    createdAt: timestamp,
    updatedAt: timestamp,
  });
  await store.blockingPresets.save(copy);
  return copy;
}

export async function deleteBlockingPreset(store: LocalStore, id: BlockingPresetId): Promise<boolean> {
  const existing = await store.blockingPresets.get(id);
  if (!existing) return false;
  await store.blockingPresets.delete(id);
  const topThingSettings = await getTopThingSettings(store);
  if (topThingSettings.presetId === id) {
    await store.topThingSettings.save({ ...topThingSettings, presetId: null });
  }
  const days = await store.topThingDays.list();
  for (const day of days) {
    if (day.presetId === id) await store.topThingDays.save({ ...day, presetId: null });
  }
  return true;
}

export interface AddBlockingUnlockInput {
  windowId: string;
  kind: BlockingUnlockKind;
  until: string | null;
  reason?: string | null;
}

export async function addBlockingUnlock(
  store: LocalStore,
  input: AddBlockingUnlockInput,
  now: Date = new Date(),
): Promise<BlockingUnlock> {
  const unlock = blockingUnlockSchema.parse({
    id: newBlockingUnlockId(),
    windowId: input.windowId,
    kind: input.kind,
    until: input.until,
    reason: input.reason ?? null,
    createdAt: now.toISOString(),
  });
  await store.blockingUnlocks.save(unlock);
  return unlock;
}

export async function pruneBlockingUnlocks(store: LocalStore, now: Date = new Date()): Promise<number> {
  const unlocks = await store.blockingUnlocks.list();
  const nowMs = now.getTime();
  let removed = 0;
  for (const unlock of unlocks) {
    if (unlock.until !== null && new Date(unlock.until).getTime() <= nowMs) {
      await store.blockingUnlocks.delete(unlock.id);
      removed += 1;
    }
  }
  return removed;
}

export interface BlockingState {
  nowMs: number;
  presets: BlockingPreset[];
  settings: BlockingSettings;
  unlocks: BlockingUnlock[];
  windows: LockWindow[];
  activeWindows: LockWindow[];
  focusSession: FocusSession | null;
  topThingDay: TopThingDay | null;
  topThingTask: Task | null;
  topThingSettings: TopThingSettings;
  distractionBlockingEnabled: boolean;
  topThingEnabled: boolean;
}

export async function loadBlockingState(store: LocalStore, now: Date = new Date()): Promise<BlockingState> {
  const nowMs = now.getTime();
  const todayKey = toDateKey(now);
  const [presets, settings, unlocks, focusSession, blocks, calendarSettings, toolkit, topThingDay, topThingSettings] =
    await Promise.all([
      listBlockingPresets(store),
      getBlockingSettings(store),
      store.blockingUnlocks.list(),
      getOpenFocusSession(store),
      store.blocks.list(),
      store.settings.get('calendar'),
      getToolkitSettings(store),
      getTopThingDay(store, todayKey),
      getTopThingSettings(store),
    ]);
  const topThingTask = topThingDay ? await store.tasks.get(topThingDay.taskId) : null;
  const distractionBlockingEnabled = toolkit.extensions.distractionBlocking;
  const topThingEnabled = toolkit.extensions.topThing;
  const windows = computeLockWindows({
    nowMs,
    presets,
    focusSession,
    blocks,
    calendarSettings: calendarSettings ?? defaultCalendarSettings,
    topThingDay,
    topThingTask,
    topThingSettings,
    distractionBlockingEnabled,
    topThingEnabled,
  });
  const activeWindows = activeLockWindows(windows, unlocks, nowMs);
  return {
    nowMs,
    presets,
    settings,
    unlocks,
    windows,
    activeWindows,
    focusSession,
    topThingDay,
    topThingTask,
    topThingSettings,
    distractionBlockingEnabled,
    topThingEnabled,
  };
}

export async function forceUnlockBlocking(store: LocalStore, now: Date = new Date()): Promise<number> {
  const state = await loadBlockingState(store, now);
  let count = 0;
  for (const window of state.activeWindows) {
    if (!canUnlockWindow(window)) continue;
    await addBlockingUnlock(store, { windowId: window.id, kind: 'local', until: null, reason: null }, now);
    count += 1;
  }
  return count;
}

export function presetSummary(preset: Pick<BlockingPreset, 'websites' | 'desktopApps'>): string {
  const parts: string[] = [];
  if (preset.websites.length > 0) {
    parts.push(`${preset.websites.length} ${preset.websites.length === 1 ? 'site' : 'sites'}`);
  }
  if (preset.desktopApps.length > 0) {
    parts.push(`${preset.desktopApps.length} ${preset.desktopApps.length === 1 ? 'desktop app' : 'desktop apps'}`);
  }
  return parts.length > 0 ? parts.join(', ') : 'Nothing in it yet';
}

export function presetLocksDuringLabels(locksDuring: BlockingLocksDuring): string[] {
  const labels: string[] = [];
  if (locksDuring.focus) labels.push('Focus sessions');
  if (locksDuring.sleep) labels.push('Sleep');
  if (locksDuring.protectedTime) labels.push('Protected time');
  if (locksDuring.topThing) labels.push('Top Thing');
  return labels;
}

export function presetModeLabel(mode: BlockingPresetMode): string {
  return mode === 'allow' ? 'Allowlist' : 'Blocklist';
}

export interface InstalledAppInfo {
  name: string;
  bundleId: string;
  icon?: string | null;
}

export interface RunningAppInfo {
  name: string;
  bundleId: string;
}

export interface BlockingStatusInfo {
  platform: string;
  helperAvailable: boolean;
  helperPath: string | null;
  enforcing: boolean;
  activeWindowCount: number;
}

export interface WebsiteBlockerStatus {
  running: boolean;
  port: number | null;
  baseUrl: string | null;
  extensionDir: string;
  hostsFilePath: string;
  hostsApplied: boolean;
  extensionGeneratedAt: string | null;
}

export interface HostsApplyResult {
  applied: boolean;
  websites: string[];
  hostsFilePath: string;
}

export interface HostsRemoveResult {
  applied: boolean;
  hostsFilePath: string;
}

export interface ExtensionGenerateResult {
  dir: string;
  websites: string[];
}
