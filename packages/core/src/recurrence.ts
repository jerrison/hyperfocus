import { addDays, fromDateKey, minutesBetween, minutesOfDay, startOfWeek, timestampFor, toDateKey } from './date';
import type { Block, DateKey } from './domain';
import { newBlockId } from './ids';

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
  const limit = recurrenceCount(block.recurrence);
  const occurrences: BlockOccurrence[] = [];
  const pushOccurrence = (cursor: DateKey) => {
    occurrences.push({
      block,
      dateKey: cursor,
      startTime: timestampFor(cursor, startMinutes),
      endTime: timestampFor(cursor, startMinutes + duration),
      startMinutes,
      endMinutes: startMinutes + duration,
      isRecurring: true,
    });
  };
  if (limit === null) {
    const first = rangeStart < seriesStartKey ? seriesStartKey : rangeStart;
    for (let cursor = first; cursor <= rangeEnd; cursor = addDays(cursor, 1)) {
      if (exceptions.has(cursor)) continue;
      if (!matchesRecurrence(rule, cursor, seriesStartKey)) continue;
      pushOccurrence(cursor);
    }
    return occurrences;
  }
  let matched = 0;
  for (let cursor = seriesStartKey; cursor <= rangeEnd; cursor = addDays(cursor, 1)) {
    if (!matchesRecurrence(rule, cursor, seriesStartKey)) continue;
    matched += 1;
    if (matched > limit) break;
    if (cursor < rangeStart) continue;
    if (exceptions.has(cursor)) continue;
    pushOccurrence(cursor);
  }
  return occurrences;
}

export function expandBlocks(blocks: Block[], rangeStart: DateKey, rangeEnd: DateKey): BlockOccurrence[] {
  return blocks
    .flatMap((block) => expandBlock(block, rangeStart, rangeEnd))
    .sort((a, b) => a.startTime.localeCompare(b.startTime) || a.block.id.localeCompare(b.block.id));
}

export interface SplitBlockOccurrenceResult {
  series: Block;
  single: Block;
}

export function splitBlockOccurrence(block: Block, occurrenceDate: DateKey): SplitBlockOccurrenceResult | null {
  if (!block.recurrence) return null;
  const occurrence = expandBlock(block, occurrenceDate, occurrenceDate).find((item) => item.block.id === block.id);
  if (!occurrence) return null;
  const series: Block = {
    ...block,
    recurrenceExceptions: [...new Set([...block.recurrenceExceptions, occurrenceDate])],
  };
  const single: Block = {
    ...block,
    id: newBlockId(),
    startTime: timestampFor(occurrenceDate, occurrence.startMinutes),
    endTime: timestampFor(occurrenceDate, occurrence.endMinutes),
    isCompleted: false,
    recurrence: null,
    recurrenceExceptions: [],
  };
  return { series, single };
}

const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const WEEKDAY_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const WEEKDAY_CODES_BY_INDEX = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

export function recurrenceCount(rule: string | null): number | null {
  if (!rule) return null;
  for (const chunk of rule.trim().split(';')) {
    const [key, value] = chunk.split('=');
    if (key && value && key.trim().toUpperCase() === 'COUNT') {
      const parsed = Number(value.trim());
      return Number.isFinite(parsed) && parsed >= 1 ? Math.floor(parsed) : null;
    }
  }
  return null;
}

export function describeRecurrence(rule: string | null): string | null {
  const parsed = parseRecurrence(rule);
  if (!parsed) return null;
  let label: string;
  if (parsed.frequency === 'daily') {
    label = parsed.interval === 1 ? 'Every day' : `Every ${parsed.interval} days`;
  } else if (!parsed.weekdays) {
    label = parsed.interval === 1 ? 'Every week' : `Every ${parsed.interval} weeks`;
  } else {
    const days = [...parsed.weekdays].sort((a, b) => a - b);
    const key = days.join(',');
    if (parsed.interval === 1 && key === '1,2,3,4,5') {
      label = 'Every weekday';
    } else if (parsed.interval === 1 && key === '0,6') {
      label = 'Weekends';
    } else if (days.length === 1) {
      const day = WEEKDAY_LONG[days[0] ?? 0];
      label = parsed.interval === 1 ? `Every ${day}` : `Every ${parsed.interval} weeks on ${day}`;
    } else {
      const prefix = parsed.interval === 1 ? 'Every' : `Every ${parsed.interval} weeks on`;
      label = `${prefix} ${days.map((day) => WEEKDAY_SHORT[day] ?? '').join(', ')}`;
    }
  }
  const count = recurrenceCount(rule);
  return count === null ? label : `${label} · ${count} ${count === 1 ? 'time' : 'times'}`;
}

export interface RecurrenceInput {
  frequency: 'daily' | 'weekly';
  interval: number;
  weekdays?: number[] | null;
  count?: number | null;
}

export function buildRecurrence(input: RecurrenceInput): string {
  const interval = Math.max(1, Math.floor(input.interval));
  const parts = [`FREQ=${input.frequency === 'daily' ? 'DAILY' : 'WEEKLY'}`];
  if (interval > 1) parts.push(`INTERVAL=${interval}`);
  if (input.frequency === 'weekly' && input.weekdays && input.weekdays.length > 0) {
    const codes = [...new Set(input.weekdays)]
      .sort((a, b) => a - b)
      .map((day) => WEEKDAY_CODES_BY_INDEX[day])
      .filter((code): code is string => Boolean(code));
    if (codes.length > 0) parts.push(`BYDAY=${codes.join(',')}`);
  }
  if (input.count && input.count >= 1) parts.push(`COUNT=${Math.floor(input.count)}`);
  return parts.join(';');
}
