import { addDays, fromDateKey, minutesBetween, minutesOfDay, startOfWeek, timestampFor, toDateKey } from './date';
import type { Block, DateKey } from './domain';

export interface BlockOccurrence {
  block: Block;
  dateKey: DateKey;
  startTime: string;
  endTime: string;
  startMinutes: number;
  endMinutes: number;
  isRecurring: boolean;
}

export interface RecurrenceRule {
  frequency: 'daily' | 'weekly';
  interval: number;
  weekdays: number[] | null;
}

const WEEKDAY_CODES: Record<string, number> = {
  SU: 0,
  MO: 1,
  TU: 2,
  WE: 3,
  TH: 4,
  FR: 5,
  SA: 6,
};

export function parseRecurrence(rule: string | null): RecurrenceRule | null {
  if (!rule) return null;
  const trimmed = rule.trim();
  if (!trimmed) return null;
  const shortcut = trimmed.toLowerCase();
  if (shortcut === 'daily') return { frequency: 'daily', interval: 1, weekdays: null };
  if (shortcut === 'weekly') return { frequency: 'weekly', interval: 1, weekdays: null };
  if (shortcut === 'weekdays') return { frequency: 'weekly', interval: 1, weekdays: [1, 2, 3, 4, 5] };
  if (shortcut === 'weekends') return { frequency: 'weekly', interval: 1, weekdays: [0, 6] };

  const parts = new Map<string, string>();
  for (const chunk of trimmed.split(';')) {
    const [key, value] = chunk.split('=');
    if (key && value) parts.set(key.trim().toUpperCase(), value.trim().toUpperCase());
  }
  const frequency = parts.get('FREQ');
  if (frequency !== 'DAILY' && frequency !== 'WEEKLY') return null;
  const intervalRaw = Number(parts.get('INTERVAL') ?? '1');
  const interval = Number.isFinite(intervalRaw) && intervalRaw >= 1 ? Math.floor(intervalRaw) : 1;
  const byDay = parts.get('BYDAY');
  let weekdays: number[] | null = null;
  if (byDay) {
    const parsed = byDay
      .split(',')
      .map((code) => WEEKDAY_CODES[code.trim()])
      .filter((day): day is number => day !== undefined);
    if (parsed.length > 0) weekdays = parsed;
  }
  return { frequency: frequency === 'DAILY' ? 'daily' : 'weekly', interval, weekdays };
}

function dayNumber(key: DateKey): number {
  const date = fromDateKey(key);
  return Math.round(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000);
}

export function matchesRecurrence(rule: RecurrenceRule, dateKey: DateKey, seriesStartKey: DateKey): boolean {
  if (dateKey < seriesStartKey) return false;
  const diffDays = dayNumber(dateKey) - dayNumber(seriesStartKey);
  if (rule.frequency === 'daily') {
    return diffDays % rule.interval === 0;
  }
  const weekday = fromDateKey(dateKey).getDay();
  if (rule.weekdays) {
    if (!rule.weekdays.includes(weekday)) return false;
  } else if (weekday !== fromDateKey(seriesStartKey).getDay()) {
    return false;
  }
  if (rule.interval === 1) return true;
  const weeks = (dayNumber(startOfWeek(dateKey)) - dayNumber(startOfWeek(seriesStartKey))) / 7;
  return weeks % rule.interval === 0;
}

export function expandBlock(block: Block, rangeStart: DateKey, rangeEnd: DateKey): BlockOccurrence[] {
  const startDate = new Date(block.startTime);
  const seriesStartKey = toDateKey(startDate);
  const startMinutes = block.isAllDay ? 0 : minutesOfDay(startDate);
  const duration = block.isAllDay
    ? Math.max(1440, minutesBetween(block.startTime, block.endTime))
    : Math.max(minutesBetween(block.startTime, block.endTime), 15);
  const rule = parseRecurrence(block.recurrence);

  if (!rule) {
    const endMinutes = startMinutes + duration;
    const lastCovered = addDays(seriesStartKey, Math.max(0, Math.ceil(endMinutes / 1440) - 1));
    if (seriesStartKey > rangeEnd || lastCovered < rangeStart) return [];
    return [
      {
        block,
        dateKey: seriesStartKey,
        startTime: block.startTime,
        endTime: block.endTime,
        startMinutes,
        endMinutes,
        isRecurring: false,
      },
    ];
  }

  const exceptions = new Set(block.recurrenceExceptions);
  const occurrences: BlockOccurrence[] = [];
  for (let cursor = rangeStart; cursor <= rangeEnd; cursor = addDays(cursor, 1)) {
    if (cursor < seriesStartKey) continue;
    if (exceptions.has(cursor)) continue;
    if (!matchesRecurrence(rule, cursor, seriesStartKey)) continue;
    occurrences.push({
      block,
      dateKey: cursor,
      startTime: timestampFor(cursor, startMinutes),
      endTime: timestampFor(cursor, startMinutes + duration),
      startMinutes,
      endMinutes: startMinutes + duration,
      isRecurring: true,
    });
  }
  return occurrences;
}

export function expandBlocks(blocks: Block[], rangeStart: DateKey, rangeEnd: DateKey): BlockOccurrence[] {
  return blocks
    .flatMap((block) => expandBlock(block, rangeStart, rangeEnd))
    .sort((a, b) => a.startTime.localeCompare(b.startTime) || a.block.id.localeCompare(b.block.id));
}
