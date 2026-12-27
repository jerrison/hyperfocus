import type { DateKey } from './domain';

export function toDateKey(date: Date): DateKey {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}` as DateKey;
}

export function fromDateKey(key: DateKey): Date {
  const [year, month, day] = key.split('-').map(Number);
  return new Date(year ?? 1970, (month ?? 1) - 1, day ?? 1, 0, 0, 0, 0);
}

export function addDays(key: DateKey, days: number): DateKey {
  const date = fromDateKey(key);
  date.setDate(date.getDate() + days);
  return toDateKey(date);
}

export function addMonths(key: DateKey, months: number): DateKey {
  const date = fromDateKey(key);
  const day = date.getDate();
  date.setDate(1);
  date.setMonth(date.getMonth() + months);
  const lastDay = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
  date.setDate(Math.min(day, lastDay));
  return toDateKey(date);
}

export function startOfWeek(key: DateKey): DateKey {
  const date = fromDateKey(key);
  const offset = (date.getDay() + 6) % 7;
  date.setDate(date.getDate() - offset);
  return toDateKey(date);
}

export function endOfWeek(key: DateKey): DateKey {
  return addDays(startOfWeek(key), 6);
}

export function startOfMonth(key: DateKey): DateKey {
  return `${key.slice(0, 7)}-01` as DateKey;
}

export function endOfMonth(key: DateKey): DateKey {
  const date = fromDateKey(key);
  date.setMonth(date.getMonth() + 1, 0);
  return toDateKey(date);
}

export function monthGridKeys(key: DateKey): DateKey[] {
  const start = startOfWeek(startOfMonth(key));
  const end = endOfWeek(endOfMonth(key));
  const keys: DateKey[] = [];
  for (let cursor = start; cursor <= end; cursor = addDays(cursor, 1)) {
    keys.push(cursor);
  }
  return keys;
}

export function isSameMonth(a: DateKey, b: DateKey): boolean {
  return a.slice(0, 7) === b.slice(0, 7);
}

export function dateKeyOfTimestamp(timestamp: string): DateKey {
  return toDateKey(new Date(timestamp));
}

export function minutesOfDay(date: Date): number {
  return date.getHours() * 60 + date.getMinutes() + date.getSeconds() / 60;
}

export function timestampFor(dateKey: DateKey, minutes: number): string {
  const date = fromDateKey(dateKey);
  date.setMinutes(date.getMinutes() + Math.round(minutes));
  return date.toISOString();
}

export function minutesBetween(startTime: string, endTime: string): number {
  const start = new Date(startTime).getTime();
  const end = new Date(endTime).getTime();
  return Math.max(end - start, 0) / 60_000;
}
