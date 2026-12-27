import { describe, expect, it } from 'vitest';
import {
  formatDateRange,
  formatDeadline,
  formatEstimate,
  formatLongDate,
  formatMinutes,
  formatShortDate,
  formatSignedDate,
  pluralize,
  timeOfDayPhrase,
} from './format';

describe('format helpers', () => {
  it('formats estimates and minutes', () => {
    expect(formatEstimate(null)).toBeNull();
    expect(formatEstimate(0)).toBeNull();
    expect(formatEstimate(45)).toBe('45m');
    expect(formatEstimate(60)).toBe('1h');
    expect(formatEstimate(90)).toBe('1h 30m');
    expect(formatEstimate(125)).toBe('2h 5m');
    expect(formatMinutes(0)).toBe('0m');
    expect(formatMinutes(50)).toBe('50m');
    expect(formatMinutes(90)).toBe('1h 30m');
  });

  it('formats deadlines relative to today', () => {
    expect(formatDeadline('2026-12-26', '2026-12-26')).toBe('Due today');
    expect(formatDeadline('2026-12-27', '2026-12-26')).toBe('Due tomorrow');
    expect(formatDeadline('2026-12-25', '2026-12-26')).toBe('Due yesterday');
    expect(formatDeadline('2026-12-30', '2026-12-26')).toBe('Due Wed, Dec 30');
    expect(formatDeadline('2027-01-04', '2026-12-26')).toBe('Due Jan 4, 2027');
  });

  it('formats dates and ranges', () => {
    expect(formatLongDate('2026-12-26')).toBe('December 26, 2026');
    expect(formatShortDate('2026-12-26')).toBe('Dec 26');
    expect(formatDateRange('2026-12-01', '2027-02-28')).toBe('Dec 1, 2026 – Feb 28, 2027');
    expect(formatDateRange('2026-12-01', '2026-12-31')).toBe('Dec 1 – Dec 31, 2026');
    expect(formatSignedDate('2026-12-26T12:00:00.000Z')).toMatch(/December (26|27), 2026/);
  });

  it('formats time of day phrases and plurals', () => {
    expect(timeOfDayPhrase('morning')).toBe('before noon');
    expect(timeOfDayPhrase('afternoon')).toBe('between noon and 5pm');
    expect(timeOfDayPhrase('evening')).toBe('between 5 and 9pm');
    expect(timeOfDayPhrase('night')).toBe('after 9pm');
    expect(timeOfDayPhrase(null)).toBe('');
    expect(pluralize(1, 'task')).toBe('1 task');
    expect(pluralize(3, 'task')).toBe('3 tasks');
  });
});
