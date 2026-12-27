import { format } from 'date-fns';
import {
  addDays,
  addMonths,
  fromDateKey,
  isSameMonth,
  monthGridKeysOn,
  startOfWeekOn,
  type DateKey,
  type WeekStart,
} from '@superfocus/core';
import type { CalendarView } from '../state/uiStore';

export const HOUR_HEIGHT = 72;
export const FIRST_HOUR = 0;
export const LAST_HOUR = 24;
export const MIN_DURATION_HOURS = 0.25;
export const TIME_COLUMN_WIDTH = 64;
export const ALL_DAY_ROW_HEIGHT = 28;
export const SNAP_HOURS = 0.25;
export const DRAG_THRESHOLD_PX = 5;
export const LANE_INDENT_PCT = 25;
export const MAX_LANES = 6;
export const MIN_LANE_WIDTH_PCT = 20;

export const HOUR_HEIGHT_PRESETS = [
  { id: 'compact', label: 'Compact', value: 48 },
  { id: 'default', label: 'Default', value: 72 },
  { id: 'spacious', label: 'Spacious', value: 96 },
  { id: 'expanded', label: 'Expanded', value: 144 },
] as const;

export interface LayoutInput {
  id: string;
  start: number;
  end: number;
  isProtected?: boolean;
}

export interface SlotLayout {
  left: number;
  width: number;
  zIndex: number;
}

export function layoutDayBlocks(items: LayoutInput[]): Map<string, SlotLayout> {
  const result = new Map<string, SlotLayout>();
  for (const item of items) {
    if (item.isProtected) result.set(item.id, { left: 0, width: 100, zIndex: 0 });
  }
  const regular = items
    .filter((item) => !item.isProtected)
    .map((item) => ({ ...item, end: Math.max(item.end, item.start + MIN_DURATION_HOURS) }))
    .sort((a, b) => a.start - b.start || b.end - b.start - (a.end - a.start) || a.id.localeCompare(b.id));

  const laneEnds: number[] = [];
  for (const item of regular) {
    let lane = laneEnds.findIndex((end) => end <= item.start);
    if (lane === -1) {
      lane = laneEnds.length;
      laneEnds.push(item.end);
    } else {
      laneEnds[lane] = item.end;
    }
    const capped = Math.min(lane, MAX_LANES);
    const left = Math.min(capped * LANE_INDENT_PCT, 100 - MIN_LANE_WIDTH_PCT);
    const width = Math.max(100 - left, MIN_LANE_WIDTH_PCT);
    result.set(item.id, { left, width, zIndex: capped + 1 });
  }
  return result;
}

export function visibleDates(
  view: CalendarView,
  currentDate: DateKey,
  weekStartsOn: WeekStart = 'monday',
): DateKey[] {
  if (view === 'day') return [currentDate];
  if (view === 'threeDays') return Array.from({ length: 3 }, (_, index) => addDays(currentDate, index));
  if (view === 'week') {
    const start = startOfWeekOn(currentDate, weekStartsOn);
    return Array.from({ length: 7 }, (_, index) => addDays(start, index));
  }
  return monthGridKeysOn(currentDate, weekStartsOn);
}

export function viewTitle(
  view: CalendarView,
  currentDate: DateKey,
  weekStartsOn: WeekStart = 'monday',
): string {
  if (view === 'day') return format(fromDateKey(currentDate), 'EEE, MMM d');
  if (view === 'threeDays') {
    const end = addDays(currentDate, 2);
    if (isSameMonth(currentDate, end)) {
      return `${format(fromDateKey(currentDate), 'MMM d')} – ${format(fromDateKey(end), 'd')}`;
    }
    return `${format(fromDateKey(currentDate), 'MMM d')} – ${format(fromDateKey(end), 'MMM d')}`;
  }
  if (view === 'month') return format(fromDateKey(currentDate), 'MMMM yyyy');
  const start = startOfWeekOn(currentDate, weekStartsOn);
  const end = addDays(start, 6);
  if (isSameMonth(start, end)) return format(fromDateKey(start), 'MMMM yyyy');
  return `${format(fromDateKey(start), 'MMM d')} – ${format(fromDateKey(end), 'MMM d, yyyy')}`;
}

export function shiftDate(view: CalendarView, currentDate: DateKey, direction: 1 | -1): DateKey {
  if (view === 'day') return addDays(currentDate, direction);
  if (view === 'threeDays') return addDays(currentDate, 3 * direction);
  if (view === 'week') return addDays(currentDate, 7 * direction);
  return addMonths(currentDate, direction);
}

export function formatTime(minutes: number, clock24: boolean): string {
  const total = ((Math.round(minutes) % 1440) + 1440) % 1440;
  const hours = Math.floor(total / 60);
  const mins = total % 60;
  if (clock24) return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}`;
  const suffix = hours < 12 ? 'AM' : 'PM';
  const hour12 = hours % 12 === 0 ? 12 : hours % 12;
  return `${hour12}:${String(mins).padStart(2, '0')} ${suffix}`;
}

export function formatHourLabel(hour: number, clock24: boolean): string {
  if (clock24) return `${String(hour).padStart(2, '0')}:00`;
  const suffix = hour < 12 ? 'AM' : 'PM';
  const hour12 = hour % 12 === 0 ? 12 : hour % 12;
  return `${hour12} ${suffix}`;
}

export function formatTimeRange(startMinutes: number, endMinutes: number, clock24: boolean): string {
  return `${formatTime(startMinutes, clock24)} - ${formatTime(endMinutes, clock24)}`;
}

export function snapHours(hours: number): number {
  return Math.round(hours / SNAP_HOURS) * SNAP_HOURS;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

export function formatDuration(minutes: number): string {
  const rounded = Math.round(minutes);
  const hours = Math.floor(rounded / 60);
  const mins = rounded % 60;
  if (hours === 0) return `${mins}m`;
  if (mins === 0) return `${hours}h`;
  return `${hours}h ${mins}m`;
}
