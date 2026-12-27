import { describe, expect, it } from 'vitest';
import {
  formatHourLabel,
  formatTime,
  formatTimeRange,
  layoutDayBlocks,
  shiftDate,
  snapHours,
  viewTitle,
  visibleDates,
} from './calendar';

describe('layoutDayBlocks', () => {
  it('gives non-overlapping blocks the full width', () => {
    const slots = layoutDayBlocks([
      { id: 'a', start: 9, end: 10 },
      { id: 'b', start: 11, end: 12 },
    ]);
    expect(slots.get('a')).toEqual({ left: 0, width: 100, zIndex: 1 });
    expect(slots.get('b')).toEqual({ left: 0, width: 100, zIndex: 1 });
  });

  it('indents overlapping blocks by 25% per lane', () => {
    const slots = layoutDayBlocks([
      { id: 'a', start: 9, end: 11 },
      { id: 'b', start: 10, end: 12 },
    ]);
    expect(slots.get('a')).toEqual({ left: 0, width: 100, zIndex: 1 });
    expect(slots.get('b')).toEqual({ left: 25, width: 75, zIndex: 2 });
  });

  it('caps the indent at 80% so deeper lanes stay inside the column', () => {
    const items = Array.from({ length: 7 }, (_, index) => ({ id: `b${index}`, start: 9, end: 10 }));
    const slots = layoutDayBlocks(items);
    expect(slots.get('b0')).toEqual({ left: 0, width: 100, zIndex: 1 });
    expect(slots.get('b3')).toEqual({ left: 75, width: 25, zIndex: 4 });
    expect(slots.get('b4')).toEqual({ left: 80, width: 20, zIndex: 5 });
    expect(slots.get('b5')).toEqual({ left: 80, width: 20, zIndex: 6 });
    expect(slots.get('b6')).toEqual({ left: 80, width: 20, zIndex: 7 });
    for (const slot of slots.values()) {
      expect(slot.left + slot.width).toBeLessThanOrEqual(100);
      expect(slot.width).toBeGreaterThanOrEqual(20);
    }
  });

  it('sorts by start, then longer duration, then id', () => {
    const slots = layoutDayBlocks([
      { id: 'short', start: 9, end: 9.5 },
      { id: 'long', start: 9, end: 11 },
    ]);
    expect(slots.get('long')).toEqual({ left: 0, width: 100, zIndex: 1 });
    expect(slots.get('short')).toEqual({ left: 25, width: 75, zIndex: 2 });
  });

  it('draws protected time full width behind everything', () => {
    const slots = layoutDayBlocks([
      { id: 'p', start: 9, end: 11, isProtected: true },
      { id: 'a', start: 9.5, end: 10.5 },
    ]);
    expect(slots.get('p')).toEqual({ left: 0, width: 100, zIndex: 0 });
    expect(slots.get('a')).toEqual({ left: 0, width: 100, zIndex: 1 });
  });

  it('reuses a lane once the earlier block ends', () => {
    const slots = layoutDayBlocks([
      { id: 'a', start: 9, end: 10 },
      { id: 'b', start: 9.5, end: 10.5 },
      { id: 'c', start: 10, end: 11 },
    ]);
    expect(slots.get('a')).toEqual({ left: 0, width: 100, zIndex: 1 });
    expect(slots.get('b')).toEqual({ left: 25, width: 75, zIndex: 2 });
    expect(slots.get('c')).toEqual({ left: 0, width: 100, zIndex: 1 });
  });
});

describe('calendar helpers', () => {
  it('computes visible dates for each view', () => {
    expect(visibleDates('day', '2026-12-26')).toEqual(['2026-12-26']);
    expect(visibleDates('threeDays', '2026-12-26')).toEqual(['2026-12-26', '2026-12-27', '2026-12-28']);
    expect(visibleDates('week', '2026-12-26')).toEqual([
      '2026-12-21',
      '2026-12-22',
      '2026-12-23',
      '2026-12-24',
      '2026-12-25',
      '2026-12-26',
      '2026-12-27',
    ]);
    expect(visibleDates('month', '2026-12-26')).toHaveLength(35);
  });

  it('titles and shifts dates', () => {
    expect(viewTitle('day', '2026-12-26')).toBe('Sat, Dec 26');
    expect(viewTitle('threeDays', '2026-12-26')).toBe('Dec 26 – 28');
    expect(viewTitle('threeDays', '2026-12-30')).toBe('Dec 30 – Jan 1');
    expect(viewTitle('week', '2026-12-26')).toBe('December 2026');
    expect(viewTitle('month', '2026-12-26')).toBe('December 2026');
    expect(shiftDate('day', '2026-12-26', 1)).toBe('2026-12-27');
    expect(shiftDate('threeDays', '2026-12-26', 1)).toBe('2026-12-29');
    expect(shiftDate('threeDays', '2026-12-26', -1)).toBe('2026-12-23');
    expect(shiftDate('week', '2026-12-26', -1)).toBe('2026-12-19');
    expect(shiftDate('month', '2026-12-26', 1)).toBe('2027-01-26');
  });

  it('formats times in 24-hour and 12-hour clocks', () => {
    expect(formatTime(11 * 60 + 15, true)).toBe('11:15');
    expect(formatTime(11 * 60 + 15, false)).toBe('11:15 AM');
    expect(formatTime(0, false)).toBe('12:00 AM');
    expect(formatTime(12 * 60 + 30, false)).toBe('12:30 PM');
    expect(formatHourLabel(13, false)).toBe('1 PM');
    expect(formatHourLabel(13, true)).toBe('13:00');
    expect(formatTimeRange(11 * 60 + 15, 12 * 60 + 30, true)).toBe('11:15 - 12:30');
    expect(formatTimeRange(11 * 60 + 15, 12 * 60 + 30, false)).toBe('11:15 AM - 12:30 PM');
  });

  it('snaps hours to the nearest quarter', () => {
    expect(snapHours(0.1)).toBe(0);
    expect(snapHours(0.14)).toBe(0.25);
    expect(snapHours(0.5)).toBe(0.5);
    expect(snapHours(1.2)).toBe(1.25);
  });
});
