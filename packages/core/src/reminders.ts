import type { DateKey, DismissedKeys, NoticeType } from './domain';

export const REMINDER_LINGER_MS = 10 * 60_000;
export const REMINDER_NOW_MS = 60_000;
export const DEFAULT_BLOCK_REMINDERS = { enabled: true, leadSeconds: 120 } as const;
export const BUDGET_HEADS_UP_MINUTES = 5;

export type ReminderBlockKind = 'task' | 'event' | 'dailySync' | 'weeklySync';

export interface ReminderCandidateBlock {
  blockId: string;
  startMs: number;
  kind?: ReminderBlockKind;
}

export function reminderDismissKey(blockId: string, startMs: number): string {
  return `${blockId}:${startMs}`;
}

export function pickReminderCandidate<T extends ReminderCandidateBlock>(
  blocks: readonly T[],
  options: { leadSeconds: number; nowMs: number; dismissed: ReadonlySet<string> },
): T | null {
  const leadMs = options.leadSeconds * 1_000;
  const eligible = blocks.filter(
    (block) =>
      !options.dismissed.has(block.blockId) &&
      !options.dismissed.has(reminderDismissKey(block.blockId, block.startMs)) &&
      options.nowMs >= block.startMs - leadMs &&
      options.nowMs < block.startMs + REMINDER_LINGER_MS,
  );
  if (eligible.length === 0) return null;
  return eligible.reduce((earliest, block) => (block.startMs < earliest.startMs ? block : earliest));
}

export type ReminderPhase = 'countdown' | 'now' | 'linger' | 'expired';

export function reminderPhase(startMs: number, nowMs: number): ReminderPhase {
  if (nowMs < startMs) return 'countdown';
  if (nowMs < startMs + REMINDER_NOW_MS) return 'now';
  if (nowMs < startMs + REMINDER_LINGER_MS) return 'linger';
  return 'expired';
}

export function reminderCountdown(startMs: number, nowMs: number): string {
  const totalSeconds = Math.max(0, Math.ceil((startMs - nowMs) / 1_000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

export function reminderSubline(phase: ReminderPhase, startMs: number, nowMs: number): string {
  if (phase === 'countdown') return `Starts in ${reminderCountdown(startMs, nowMs)}`;
  if (phase === 'now') return 'Starts now';
  const minutes = Math.max(1, Math.floor((nowMs - startMs) / 60_000));
  return `Started ${minutes} min ago`;
}

export interface ReminderCta {
  label: string;
  action: 'start' | 'join' | 'openSync';
}

export function reminderCta(kind: ReminderBlockKind, sessionRunning: boolean): ReminderCta | null {
  if (kind === 'event') return sessionRunning ? null : { label: 'Start focus', action: 'start' };
  if (kind === 'dailySync' || kind === 'weeklySync') return { label: 'Start', action: 'openSync' };
  return sessionRunning ? null : { label: 'Start focus', action: 'start' };
}

export function reminderProgress(startMs: number, leadSeconds: number, nowMs: number): number {
  const leadMs = leadSeconds * 1_000;
  if (leadMs <= 0) return 1;
  return Math.min(1, Math.max(0, 1 - (startMs - nowMs) / leadMs));
}

export function rolloverDismissed(dismissed: DismissedKeys, day: DateKey): DismissedKeys {
  if (dismissed.day === day) return dismissed;
  return { day, keys: [] };
}

export function budgetHeadsUpKey(title: string): string {
  return `budget:${title.trim().toLowerCase()}`;
}

export interface BudgetHeadsUpInput {
  title: string;
  limitMinutes: number;
  usedMinutes: number;
  warned: ReadonlySet<string>;
}

export interface BudgetHeadsUpResult {
  key: string;
  minutesLeft: number;
  message: string;
}

export function budgetHeadsUp(input: BudgetHeadsUpInput): BudgetHeadsUpResult | null {
  const key = budgetHeadsUpKey(input.title);
  if (input.warned.has(key)) return null;
  const remaining = input.limitMinutes - input.usedMinutes;
  if (remaining <= 0 || remaining > BUDGET_HEADS_UP_MINUTES) return null;
  const minutesLeft = Math.ceil(remaining);
  return {
    key,
    minutesLeft,
    message: `${minutesLeft} ${minutesLeft === 1 ? 'minute' : 'minutes'} left on ${input.title} today`,
  };
}

export function desktopNoticeCtaLabel(type: NoticeType, route: string | null): string | null {
  if (!route) return null;
  return type === 'meeting_report' || type === 'writing_report' || type === 'weekly_report' || type === 'season_report'
    ? 'View report'
    : 'Open';
}
