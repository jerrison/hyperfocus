import { describe, expect, it } from 'vitest';
import { newGoalId } from './ids';
import {
  filterGoalsForToken,
  formatQuickTaskWhen,
  goalTokenQuery,
  nextQuarterHour,
  parseQuickTask,
  quickTaskDateKey,
  SPOTLIGHT_PLACEHOLDER,
  stripToken,
} from './spotlight';

const NOW = new Date(2026, 11, 26, 10, 7, 0, 0);
const inbox = { id: newGoalId(), name: 'Inbox' };
const backtest = { id: newGoalId(), name: 'Fully backtest 5 PMT strategies' };
const goals = [inbox, backtest];

function parse(input: string, now: Date = NOW) {
  return parseQuickTask(input, { now, goals });
}

describe('parseQuickTask', () => {
  it('parses the placeholder example: title, tomorrow at 2pm, 90m and goal', () => {
    const parsed = parse('Deep work tomorrow at 2pm for 90m #inbox');
    expect(parsed.title).toBe('Deep work');
    expect(parsed.startTime).toEqual(new Date(2026, 11, 27, 14, 0, 0, 0));
    expect(parsed.endTime).toEqual(new Date(2026, 11, 27, 15, 30, 0, 0));
    expect(parsed.durationMinutes).toBe(90);
    expect(parsed.isAllDay).toBe(false);
    expect(parsed.dateKind).toBeNull();
    expect(parsed.goalId).toBe(inbox.id);
    expect(parsed.goalTitle).toBe('Inbox');
    expect(parsed.matches).toEqual([
      { type: 'goal', text: '#inbox' },
      { type: 'duration', text: 'for 90m' },
      { type: 'time', text: 'tomorrow at 2pm' },
    ]);
    expect(SPOTLIGHT_PLACEHOLDER).toBe('Deep work tomorrow at 2pm for 90m #goal');
  });

  it('keeps a plain title with no date, time or duration', () => {
    const parsed = parse('Buy milk');
    expect(parsed).toMatchObject({
      title: 'Buy milk',
      startTime: null,
      endTime: null,
      durationMinutes: null,
      isAllDay: false,
      dateKind: null,
      goalId: null,
      matches: [],
    });
  });

  it('schedules a duration-only task at the next quarter hour', () => {
    const parsed = parse('Write report for 45m');
    expect(parsed.title).toBe('Write report');
    expect(parsed.startTime).toEqual(new Date(2026, 11, 26, 10, 15, 0, 0));
    expect(parsed.endTime).toEqual(new Date(2026, 11, 26, 11, 0, 0, 0));
    expect(parsed.durationMinutes).toBe(45);
    expect(parsed.matches).toEqual([{ type: 'duration', text: 'for 45m' }]);
  });

  it('parses hour and minute durations', () => {
    expect(parse('Deep work for 1.5h').durationMinutes).toBe(90);
    expect(parse('Deep work for 2 hours').durationMinutes).toBe(120);
    expect(parse('Deep work for 30 minutes').durationMinutes).toBe(30);
    expect(parse('Deep work for 90 min').durationMinutes).toBe(90);
  });

  it('parses a time-only task and rolls past times to tomorrow', () => {
    const today = parse('Call mom at 3pm');
    expect(today.startTime).toEqual(new Date(2026, 11, 26, 15, 0, 0, 0));
    expect(today.endTime).toEqual(new Date(2026, 11, 26, 15, 30, 0, 0));
    expect(today.durationMinutes).toBe(30);
    expect(today.title).toBe('Call mom');

    const past = parse('Call mom at 9am');
    expect(past.startTime).toEqual(new Date(2026, 11, 27, 9, 0, 0, 0));
  });

  it('parses 24-hour times and bare hours after at', () => {
    expect(parse('Deep work at 14:00 for 1.5h').startTime).toEqual(new Date(2026, 11, 26, 14, 0, 0, 0));
    expect(parse('Deep work at 14:00 for 1.5h').endTime).toEqual(new Date(2026, 11, 26, 15, 30, 0, 0));
    expect(parse('Deep work at 2').startTime).toEqual(new Date(2026, 11, 26, 14, 0, 0, 0));
    expect(parse('Deep work at 9').startTime).toEqual(new Date(2026, 11, 27, 9, 0, 0, 0));
    expect(parse('Standup at 9:30').startTime).toEqual(new Date(2026, 11, 27, 9, 30, 0, 0));
  });

  it('parses named times', () => {
    expect(parse('Lunch at noon').startTime).toEqual(new Date(2026, 11, 26, 12, 0, 0, 0));
    expect(parse('Deploy at midnight').startTime).toEqual(new Date(2026, 11, 27, 0, 0, 0, 0));
    expect(parse('Review in the morning').startTime).toEqual(new Date(2026, 11, 27, 9, 0, 0, 0));
    expect(parse('Call tonight').startTime).toEqual(new Date(2026, 11, 26, 20, 0, 0, 0));
  });

  it('treats a date without a time as an all-day planned task', () => {
    const parsed = parse('Lunch tomorrow');
    expect(parsed.title).toBe('Lunch');
    expect(parsed.isAllDay).toBe(true);
    expect(parsed.dateKind).toBe('planned');
    expect(parsed.startTime).toEqual(new Date(2026, 11, 27, 0, 0, 0, 0));
    expect(parsed.endTime).toEqual(new Date(2026, 11, 27, 23, 59, 59, 999));
    expect(parsed.durationMinutes).toBeNull();
    expect(quickTaskDateKey(parsed)).toBe('2026-12-27');
  });

  it('marks due/by dates as deadlines', () => {
    const parsed = parse('Submit taxes due by friday');
    expect(parsed.title).toBe('Submit taxes');
    expect(parsed.isAllDay).toBe(true);
    expect(parsed.dateKind).toBe('deadline');
    expect(parsed.startTime).toEqual(new Date(2026, 12, 1, 0, 0, 0, 0));
    expect(parsed.matches).toEqual([{ type: 'time', text: 'due by friday' }]);

    const by = parse('Send invoice by tomorrow');
    expect(by.title).toBe('Send invoice');
    expect(by.dateKind).toBe('deadline');
    expect(by.startTime).toEqual(new Date(2026, 11, 27, 0, 0, 0, 0));
  });

  it('treats due/by with a time as a deadline instead of a calendar block', () => {
    const parsed = parse('Submit taxes due by friday at 5pm');
    expect(parsed.title).toBe('Submit taxes');
    expect(parsed.isAllDay).toBe(true);
    expect(parsed.dateKind).toBe('deadline');
    expect(parsed.startTime).toEqual(new Date(2026, 12, 1, 0, 0, 0, 0));
    expect(parsed.endTime).toEqual(new Date(2026, 12, 1, 23, 59, 59, 999));
    expect(parsed.durationMinutes).toBeNull();
    expect(parsed.matches).toEqual([{ type: 'time', text: 'due by friday at 5pm' }]);

    const by = parse('Send invoice by tomorrow at 9am');
    expect(by.title).toBe('Send invoice');
    expect(by.isAllDay).toBe(true);
    expect(by.dateKind).toBe('deadline');
    expect(by.startTime).toEqual(new Date(2026, 11, 27, 0, 0, 0, 0));
  });

  it('parses weekdays and next weekday', () => {
    const saturday = new Date(2026, 11, 26, 10, 0, 0, 0);
    expect(parse('Review monday', saturday).startTime).toEqual(new Date(2026, 11, 28, 0, 0, 0, 0));
    expect(parse('Review next monday', saturday).startTime).toEqual(new Date(2026, 11, 28, 0, 0, 0, 0));
    expect(parse('Review saturday', saturday).startTime).toEqual(new Date(2026, 11, 26, 0, 0, 0, 0));
    expect(parse('Review next saturday', saturday).startTime).toEqual(new Date(2027, 0, 2, 0, 0, 0, 0));
    expect(parse('Plan sprint next monday at 9am for 1h', saturday)).toMatchObject({
      title: 'Plan sprint',
      durationMinutes: 60,
    });
    expect(parse('Plan sprint next monday at 9am for 1h', saturday).startTime).toEqual(new Date(2026, 11, 28, 9, 0, 0, 0));
  });

  it('parses next week, in N days and in N hours/minutes', () => {
    expect(parse('Plan next week').startTime).toEqual(new Date(2027, 0, 2, 0, 0, 0, 0));
    expect(parse('Plan next week').isAllDay).toBe(true);
    expect(parse('Follow up in 3 days').startTime).toEqual(new Date(2026, 11, 29, 0, 0, 0, 0));
    expect(parse('Follow up in 3 days').isAllDay).toBe(true);
    const inTwoHours = parse('Call in 2 hours');
    expect(inTwoHours.startTime).toEqual(new Date(2026, 11, 26, 12, 7, 0, 0));
    expect(inTwoHours.endTime).toEqual(new Date(2026, 11, 26, 12, 37, 0, 0));
    const inMinutes = parse('Stretch in 30 minutes');
    expect(inMinutes.startTime).toEqual(new Date(2026, 11, 26, 10, 37, 0, 0));
  });

  it('parses month names, day-month, ISO dates and slash dates', () => {
    expect(parse('Dentist jan 5 at 10am').startTime).toEqual(new Date(2027, 0, 5, 10, 0, 0, 0));
    expect(parse('Dentist 5 jan at 10am').startTime).toEqual(new Date(2027, 0, 5, 10, 0, 0, 0));
    expect(parse('Retro on 2027-01-05').startTime).toEqual(new Date(2027, 0, 5, 0, 0, 0, 0));
    expect(parse('Retro on 2027-01-05').title).toBe('Retro');
    expect(parse('Party 12/31').startTime).toEqual(new Date(2026, 11, 31, 0, 0, 0, 0));
    expect(parse('Party 1/2').startTime).toEqual(new Date(2027, 0, 2, 0, 0, 0, 0));
  });

  it('supports time before date and date + duration without a time', () => {
    expect(parse('Deep work 2pm friday').startTime).toEqual(new Date(2027, 0, 1, 14, 0, 0, 0));
    const dateAndDuration = parse('Workshop tomorrow for 2h');
    expect(dateAndDuration.startTime).toEqual(new Date(2026, 11, 27, 12, 0, 0, 0));
    expect(dateAndDuration.endTime).toEqual(new Date(2026, 11, 27, 14, 0, 0, 0));
    expect(dateAndDuration.isAllDay).toBe(false);
  });

  it('matches goals by normalized name and leaves unknown hashtags in the title', () => {
    const matched = parse('Backtest #fully-backtest-5-pmt-strategies');
    expect(matched.goalId).toBe(backtest.id);
    expect(matched.title).toBe('Backtest');

    const unknown = parse('Deep work #unknown');
    expect(unknown.goalId).toBeNull();
    expect(unknown.title).toBe('Deep work #unknown');
  });

  it('falls back to Untitled when only a date or duration is given', () => {
    expect(parse('tomorrow').title).toBe('Untitled');
    expect(parse('for 30m').title).toBe('Untitled');
  });

  it('strips trailing prepositions left behind by removed tokens', () => {
    expect(parse('Review on 2027-01-05').title).toBe('Review');
    expect(parse('Deep work at 2pm').title).toBe('Deep work');
  });

  it('combines a time and a weekday separated by on or by', () => {
    const onFriday = parse('Deep work at 2pm on friday');
    expect(onFriday.title).toBe('Deep work');
    expect(onFriday.startTime).toEqual(new Date(2027, 0, 1, 14, 0, 0, 0));
    expect(onFriday.endTime).toEqual(new Date(2027, 0, 1, 14, 30, 0, 0));
    expect(onFriday.isAllDay).toBe(false);

    const byFriday = parse('Deep work friday by 2pm');
    expect(byFriday.title).toBe('Deep work');
    expect(byFriday.startTime).toEqual(new Date(2027, 0, 1, 14, 0, 0, 0));
    expect(byFriday.isAllDay).toBe(false);
  });

  it('rolls tonight to tomorrow once 8pm has passed', () => {
    const evening = parse('Deep work tonight', new Date(2026, 11, 26, 18, 0, 0, 0));
    expect(evening.startTime).toEqual(new Date(2026, 11, 26, 20, 0, 0, 0));
    const late = parse('Deep work tonight', new Date(2026, 11, 26, 21, 0, 0, 0));
    expect(late.startTime).toEqual(new Date(2026, 11, 27, 20, 0, 0, 0));
    const explicit = parse('Deep work tonight at 9pm', new Date(2026, 11, 26, 18, 0, 0, 0));
    expect(explicit.startTime).toEqual(new Date(2026, 11, 26, 21, 0, 0, 0));
  });

  it('ignores invalid calendar dates instead of rolling them over', () => {
    expect(parse('Deep work on 2026-02-31').startTime).toBeNull();
    expect(parse('Deep work on 4/31').startTime).toBeNull();
    expect(parse('Deep work on February 31').startTime).toBeNull();
    expect(parse('Deep work on 2026-02-28').startTime).toEqual(new Date(2026, 1, 28, 0, 0, 0, 0));
  });
});

describe('spotlight helpers', () => {
  it('finds the goal token being typed', () => {
    expect(goalTokenQuery('Deep work #inb')).toBe('inb');
    expect(goalTokenQuery('Deep work #')).toBe('');
    expect(goalTokenQuery('Deep work')).toBeNull();
  });

  it('filters goals by prefix or substring', () => {
    expect(filterGoalsForToken(goals, '').map((goal) => goal.name)).toEqual(['Inbox', 'Fully backtest 5 PMT strategies']);
    expect(filterGoalsForToken(goals, 'in').map((goal) => goal.name)).toEqual(['Inbox']);
    expect(filterGoalsForToken(goals, 'backtest').map((goal) => goal.name)).toEqual(['Fully backtest 5 PMT strategies']);
  });

  it('strips a token from the input', () => {
    expect(stripToken('Deep work #inb', '#inb')).toBe('Deep work');
    expect(stripToken('Deep work', '#inb')).toBe('Deep work');
  });

  it('rounds up to the next quarter hour', () => {
    expect(nextQuarterHour(new Date(2026, 11, 26, 10, 0, 0, 0))).toEqual(new Date(2026, 11, 26, 10, 0, 0, 0));
    expect(nextQuarterHour(new Date(2026, 11, 26, 10, 1, 0, 0))).toEqual(new Date(2026, 11, 26, 10, 15, 0, 0));
    expect(nextQuarterHour(new Date(2026, 11, 26, 10, 46, 0, 0))).toEqual(new Date(2026, 11, 26, 11, 0, 0, 0));
    expect(nextQuarterHour(new Date(2026, 11, 26, 23, 50, 0, 0))).toEqual(new Date(2026, 11, 27, 0, 0, 0, 0));
  });

  it('formats the parsed when line', () => {
    const timed = parse('Deep work tomorrow at 2pm for 90m');
    expect(formatQuickTaskWhen(timed)).toContain('–');
    expect(formatQuickTaskWhen(parse('Lunch tomorrow'))).toContain('All day');
    expect(formatQuickTaskWhen(parse('Buy milk'))).toBeNull();
  });
});
