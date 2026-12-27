import { describe, expect, it } from 'vitest';
import { buildRecurrence, describeRecurrence, recurrenceCount } from './index';

describe('task recurrence helpers', () => {
  it('describes common rules in plain words', () => {
    expect(describeRecurrence(null)).toBeNull();
    expect(describeRecurrence('')).toBeNull();
    expect(describeRecurrence('FREQ=DAILY')).toBe('Every day');
    expect(describeRecurrence('FREQ=DAILY;INTERVAL=3')).toBe('Every 3 days');
    expect(describeRecurrence('FREQ=WEEKLY')).toBe('Every week');
    expect(describeRecurrence('FREQ=WEEKLY;INTERVAL=2')).toBe('Every 2 weeks');
    expect(describeRecurrence('FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR')).toBe('Every weekday');
    expect(describeRecurrence('FREQ=WEEKLY;BYDAY=SA,SU')).toBe('Weekends');
    expect(describeRecurrence('FREQ=WEEKLY;BYDAY=MO')).toBe('Every Monday');
    expect(describeRecurrence('FREQ=WEEKLY;INTERVAL=2;BYDAY=MO')).toBe('Every 2 weeks on Monday');
    expect(describeRecurrence('FREQ=WEEKLY;BYDAY=MO,WE,FR')).toBe('Every Mon, Wed, Fri');
    expect(describeRecurrence('FREQ=WEEKLY;INTERVAL=2;BYDAY=TU,TH')).toBe('Every 2 weeks on Tue, Thu');
  });

  it('includes the occurrence count when present', () => {
    expect(recurrenceCount('FREQ=DAILY;COUNT=5')).toBe(5);
    expect(recurrenceCount('FREQ=DAILY')).toBeNull();
    expect(describeRecurrence('FREQ=DAILY;COUNT=1')).toBe('Every day · 1 time');
    expect(describeRecurrence('FREQ=DAILY;COUNT=5')).toBe('Every day · 5 times');
  });

  it('builds rules that parse back to the same description', () => {
    expect(buildRecurrence({ frequency: 'daily', interval: 1 })).toBe('FREQ=DAILY');
    expect(buildRecurrence({ frequency: 'daily', interval: 3 })).toBe('FREQ=DAILY;INTERVAL=3');
    expect(buildRecurrence({ frequency: 'weekly', interval: 1, weekdays: [5, 1, 3] })).toBe(
      'FREQ=WEEKLY;BYDAY=MO,WE,FR',
    );
    expect(buildRecurrence({ frequency: 'weekly', interval: 2, weekdays: [2, 4], count: 4 })).toBe(
      'FREQ=WEEKLY;INTERVAL=2;BYDAY=TU,TH;COUNT=4',
    );
    expect(describeRecurrence(buildRecurrence({ frequency: 'weekly', interval: 2, weekdays: [2, 4], count: 4 }))).toBe(
      'Every 2 weeks on Tue, Thu · 4 times',
    );
  });
});
