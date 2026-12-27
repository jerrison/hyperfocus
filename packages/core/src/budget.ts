import { fromDateKey } from './date';
import {
  attentionBudgetDaySchema,
  attentionBudgetLimitSchema,
  attentionBudgetSettingsSchema,
  defaultAttentionBudgetSettings,
  type AttentionBudgetDay,
  type AttentionBudgetItem,
  type AttentionBudgetLimit,
  type AttentionBudgetSettings,
  type DateKey,
  type DesktopAppRef,
} from './domain';
import { newAttentionBudgetLimitId, type AttentionBudgetLimitId } from './ids';
import { BUDGET_HEADS_UP_MINUTES } from './reminders';
import type { LocalStore } from './store';
import { normalizeWebsite, websiteMatches } from './websites';

export const BUDGET_EXTEND_SECONDS = 5 * 60;
export const BUDGET_HEADS_UP_SECONDS = BUDGET_HEADS_UP_MINUTES * 60;
export const BUDGET_FORCE_UNLOCK_REASON = 'Force unlock from Troubleshooting';

export type BudgetLimitState = 'open' | 'reached' | 'unlocked_for_today' | 'not_today';

export interface BudgetLimitStatus {
  limit: AttentionBudgetLimit;
  title: string;
  state: BudgetLimitState;
  activeToday: boolean;
  usedSeconds: number;
  allowedSeconds: number;
  remainingSeconds: number;
  extendedSeconds: number;
  unlockedReason: string | null;
}

export async function getAttentionBudgetSettings(store: LocalStore): Promise<AttentionBudgetSettings> {
  return (await store.attentionBudgetSettings.get('budget')) ?? defaultAttentionBudgetSettings;
}

export async function saveAttentionBudgetSettings(
  store: LocalStore,
  patch: Partial<Omit<AttentionBudgetSettings, 'id'>>,
): Promise<AttentionBudgetSettings> {
  const current = await getAttentionBudgetSettings(store);
  const next = attentionBudgetSettingsSchema.parse({ ...current, ...patch, id: 'budget' });
  await store.attentionBudgetSettings.save(next);
  return next;
}

export interface CreateBudgetLimitInput {
  name?: string;
  limitMinutes: number;
  weekdays?: number[];
  enabled?: boolean;
  items?: AttentionBudgetItem[];
}

export async function createBudgetLimit(
  store: LocalStore,
  input: CreateBudgetLimitInput,
  now: Date = new Date(),
): Promise<AttentionBudgetLimit> {
  const current = await getAttentionBudgetSettings(store);
  const timestamp = now.toISOString();
  const limit = attentionBudgetLimitSchema.parse({
    id: newAttentionBudgetLimitId(),
    name: input.name ?? '',
    limitMinutes: input.limitMinutes,
    weekdays: input.weekdays ?? [0, 1, 2, 3, 4, 5, 6],
    enabled: input.enabled ?? true,
    items: input.items ?? [],
    createdAt: timestamp,
    updatedAt: timestamp,
  });
  await saveAttentionBudgetSettings(store, { limits: [...current.limits, limit] });
  return limit;
}

export async function updateBudgetLimit(
  store: LocalStore,
  id: AttentionBudgetLimitId,
  patch: Partial<Omit<AttentionBudgetLimit, 'id' | 'createdAt'>>,
  now: Date = new Date(),
): Promise<AttentionBudgetLimit | null> {
  const current = await getAttentionBudgetSettings(store);
  const existing = current.limits.find((limit) => limit.id === id);
  if (!existing) return null;
  const next = attentionBudgetLimitSchema.parse({ ...existing, ...patch, id, updatedAt: now.toISOString() });
  await saveAttentionBudgetSettings(store, {
    limits: current.limits.map((limit) => (limit.id === id ? next : limit)),
  });
  return next;
}

export async function deleteBudgetLimit(store: LocalStore, id: AttentionBudgetLimitId): Promise<boolean> {
  const current = await getAttentionBudgetSettings(store);
  if (!current.limits.some((limit) => limit.id === id)) return false;
  await saveAttentionBudgetSettings(store, { limits: current.limits.filter((limit) => limit.id !== id) });
  return true;
}

export function emptyBudgetDay(dateKey: DateKey): AttentionBudgetDay {
  return attentionBudgetDaySchema.parse({
    id: dateKey,
    localDate: dateKey,
    usedMs: {},
    warned: [],
    reached: [],
    extendedSeconds: {},
    unlockedToday: {},
  });
}

export async function getAttentionBudgetDay(store: LocalStore, dateKey: DateKey): Promise<AttentionBudgetDay> {
  return (await store.attentionBudgetDays.get(dateKey)) ?? emptyBudgetDay(dateKey);
}

export async function saveAttentionBudgetDay(store: LocalStore, day: AttentionBudgetDay): Promise<void> {
  await store.attentionBudgetDays.save(attentionBudgetDaySchema.parse(day));
}

export function budgetLimitTitle(limit: AttentionBudgetLimit): string {
  const name = limit.name.trim();
  if (name) return name;
  const names = limit.items.flatMap((item) => (item.kind === 'website' ? [item.urlPattern] : [item.name]));
  if (names.length === 0) return 'Budget';
  if (names.length <= 2) return names.join(', ');
  return `${names.slice(0, 2).join(', ')} +${names.length - 2}`;
}

export function budgetLimitWebsites(limit: AttentionBudgetLimit): string[] {
  return limit.items.flatMap((item) => (item.kind === 'website' ? [item.urlPattern] : []));
}

export function budgetLimitApps(limit: AttentionBudgetLimit): DesktopAppRef[] {
  return limit.items.flatMap((item) =>
    item.kind === 'desktop_app' ? [{ bundleId: item.bundleId, name: item.name, icon: item.icon }] : [],
  );
}

export function weekdayOfDateKey(dateKey: DateKey): number {
  return fromDateKey(dateKey).getDay();
}

export function isBudgetLimitActiveOn(limit: AttentionBudgetLimit, dateKey: DateKey): boolean {
  return limit.enabled && limit.weekdays.includes(weekdayOfDateKey(dateKey));
}

export function budgetStatusForDay(
  settings: AttentionBudgetSettings,
  day: AttentionBudgetDay,
  dateKey: DateKey,
): BudgetLimitStatus[] {
  return settings.limits.map((limit) => {
    const activeToday = isBudgetLimitActiveOn(limit, dateKey);
    const usedSeconds = Math.floor((day.usedMs[limit.id] ?? 0) / 1000);
    const extendedSeconds = day.extendedSeconds[limit.id] ?? 0;
    const allowedSeconds = limit.limitMinutes * 60 + extendedSeconds;
    const unlocked = day.unlockedToday[limit.id] ?? null;
    let state: BudgetLimitState;
    if (!activeToday) state = 'not_today';
    else if (unlocked) state = 'unlocked_for_today';
    else if (usedSeconds >= allowedSeconds) state = 'reached';
    else state = 'open';
    return {
      limit,
      title: budgetLimitTitle(limit),
      state,
      activeToday,
      usedSeconds,
      allowedSeconds,
      remainingSeconds: Math.max(0, allowedSeconds - usedSeconds),
      extendedSeconds,
      unlockedReason: unlocked?.reason ?? null,
    };
  });
}

export function budgetLimitForApp(statuses: readonly BudgetLimitStatus[], bundleId: string): BudgetLimitStatus | null {
  const id = bundleId.toLowerCase();
  return (
    statuses.find(
      (status) =>
        status.state === 'reached' &&
        status.limit.items.some((item) => item.kind === 'desktop_app' && item.bundleId.toLowerCase() === id),
    ) ?? null
  );
}

export function budgetLimitForWebsite(statuses: readonly BudgetLimitStatus[], host: string): BudgetLimitStatus | null {
  return (
    statuses.find(
      (status) =>
        status.state === 'reached' &&
        status.limit.items.some((item) => item.kind === 'website' && websiteMatches(host, item.urlPattern)),
    ) ?? null
  );
}

export interface ClosedBudgetApp {
  bundleId: string;
  name: string;
  icon: string | null;
  limitId: AttentionBudgetLimitId;
  limitTitle: string;
  allowedSeconds: number;
}

export function budgetClosedApps(statuses: readonly BudgetLimitStatus[]): ClosedBudgetApp[] {
  const closed: ClosedBudgetApp[] = [];
  for (const status of statuses) {
    if (status.state !== 'reached') continue;
    for (const item of status.limit.items) {
      if (item.kind !== 'desktop_app') continue;
      closed.push({
        bundleId: item.bundleId,
        name: item.name,
        icon: item.icon,
        limitId: status.limit.id,
        limitTitle: status.title,
        allowedSeconds: status.allowedSeconds,
      });
    }
  }
  return closed;
}

export function budgetClosedWebsites(statuses: readonly BudgetLimitStatus[]): string[] {
  return [
    ...new Set(
      statuses
        .filter((status) => status.state === 'reached')
        .flatMap((status) => budgetLimitWebsites(status.limit)),
    ),
  ];
}

export interface BudgetHeadsUpCandidate {
  limitId: AttentionBudgetLimitId;
  title: string;
  minutesLeft: number;
  message: string;
}

export function budgetHeadsUpCandidates(
  statuses: readonly BudgetLimitStatus[],
  day: AttentionBudgetDay,
): BudgetHeadsUpCandidate[] {
  const candidates: BudgetHeadsUpCandidate[] = [];
  for (const status of statuses) {
    if (status.state !== 'open' || !status.activeToday) continue;
    if (day.warned.includes(status.limit.id)) continue;
    if (status.remainingSeconds <= 0 || status.remainingSeconds > BUDGET_HEADS_UP_SECONDS) continue;
    const minutesLeft = Math.max(1, Math.ceil(status.remainingSeconds / 60));
    candidates.push({
      limitId: status.limit.id,
      title: status.title,
      minutesLeft,
      message: `${minutesLeft} ${minutesLeft === 1 ? 'minute' : 'minutes'} left on ${status.title} today`,
    });
  }
  return candidates;
}

export function accrueBudgetUsage(
  day: AttentionBudgetDay,
  limitIds: readonly AttentionBudgetLimitId[],
  elapsedMs: number,
): AttentionBudgetDay {
  if (elapsedMs <= 0 || limitIds.length === 0) return day;
  const usedMs = { ...day.usedMs };
  for (const limitId of limitIds) {
    usedMs[limitId] = (usedMs[limitId] ?? 0) + elapsedMs;
  }
  return { ...day, usedMs };
}

export function extendBudgetLimit(
  day: AttentionBudgetDay,
  limitId: AttentionBudgetLimitId,
  seconds: number = BUDGET_EXTEND_SECONDS,
): AttentionBudgetDay {
  return {
    ...day,
    extendedSeconds: { ...day.extendedSeconds, [limitId]: (day.extendedSeconds[limitId] ?? 0) + seconds },
    reached: day.reached.filter((id) => id !== limitId),
  };
}

export function unlockBudgetLimitToday(
  day: AttentionBudgetDay,
  limitId: AttentionBudgetLimitId,
  reason: string | null,
  now: Date = new Date(),
): AttentionBudgetDay {
  const trimmed = (reason ?? '').trim();
  return {
    ...day,
    unlockedToday: {
      ...day.unlockedToday,
      [limitId]: { reason: trimmed.length > 0 ? trimmed : null, at: now.toISOString() },
    },
  };
}

export function forceUnlockBudgetToday(
  settings: AttentionBudgetSettings,
  day: AttentionBudgetDay,
  dateKey: DateKey,
  now: Date = new Date(),
): AttentionBudgetDay {
  let next = day;
  for (const limit of settings.limits) {
    if (!isBudgetLimitActiveOn(limit, dateKey)) continue;
    next = unlockBudgetLimitToday(next, limit.id, BUDGET_FORCE_UNLOCK_REASON, now);
  }
  return next;
}

export function budgetLimitForWebsiteInput(limit: AttentionBudgetLimit, host: string): boolean {
  const normalized = normalizeWebsite(host);
  if (!normalized) return false;
  return budgetLimitWebsites(limit).some((pattern) => websiteMatches(normalized, pattern));
}

const WEEKDAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

export function budgetWeekdaysLabel(weekdays: readonly number[]): string {
  const sorted = [...new Set(weekdays)].sort((a, b) => a - b);
  const joined = sorted.join(',');
  if (joined === '0,1,2,3,4,5,6') return 'Every day';
  if (joined === '1,2,3,4,5') return 'Weekdays';
  if (joined === '0,6') return 'Weekends';
  if (sorted.length === 0) return 'No days';
  return sorted.map((day) => WEEKDAY_LABELS[day] ?? '').filter(Boolean).join(', ');
}

export function formatBudgetMinutes(seconds: number): string {
  const totalMinutes = Math.max(0, Math.round(seconds / 60));
  if (totalMinutes < 60) return `${totalMinutes} min`;
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return minutes === 0 ? `${hours} h` : `${hours} h ${minutes} min`;
}
