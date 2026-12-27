import { format } from 'date-fns';
import { addDays, fromDateKey, type DateKey } from '@superfocus/core';

export function formatEstimate(minutes: number | null): string | null {
  if (minutes === null || minutes <= 0) return null;
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  if (hours === 0) return `${mins}m`;
  if (mins === 0) return `${hours}h`;
  return `${hours}h ${mins}m`;
}

export function formatMinutes(minutes: number): string {
  return formatEstimate(Math.max(0, Math.round(minutes))) ?? '0m';
}

export function formatLongDate(dateKey: DateKey): string {
  return format(fromDateKey(dateKey), 'MMMM d, yyyy');
}

export function formatShortDate(dateKey: DateKey): string {
  return format(fromDateKey(dateKey), 'MMM d');
}

export function formatDeadline(dateKey: DateKey, todayKey: DateKey): string {
  if (dateKey === todayKey) return 'Due today';
  if (dateKey === addDays(todayKey, 1)) return 'Due tomorrow';
  if (dateKey === addDays(todayKey, -1)) return 'Due yesterday';
  const date = fromDateKey(dateKey);
  const sameYear = dateKey.slice(0, 4) === todayKey.slice(0, 4);
  return `Due ${format(date, sameYear ? 'EEE, MMM d' : 'MMM d, yyyy')}`;
}

export function formatDateRange(startDate: DateKey, endDate: DateKey): string {
  const start = fromDateKey(startDate);
  const end = fromDateKey(endDate);
  if (startDate.slice(0, 4) === endDate.slice(0, 4)) {
    return `${format(start, 'MMM d')} – ${format(end, 'MMM d, yyyy')}`;
  }
  return `${format(start, 'MMM d, yyyy')} – ${format(end, 'MMM d, yyyy')}`;
}

export function formatSignedDate(timestamp: string): string {
  return format(new Date(timestamp), 'MMMM d, yyyy');
}

export function timeOfDayPhrase(timeOfDay: 'morning' | 'afternoon' | 'evening' | 'night' | null): string {
  switch (timeOfDay) {
    case 'morning':
      return 'before noon';
    case 'afternoon':
      return 'between noon and 5pm';
    case 'evening':
      return 'between 5 and 9pm';
    case 'night':
      return 'after 9pm';
    default:
      return '';
  }
}

export function pluralize(count: number, singular: string, plural = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : plural}`;
}
