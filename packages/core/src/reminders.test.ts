import { describe, expect, it } from 'vitest';
import {
  BUDGET_HEADS_UP_MINUTES,
  budgetHeadsUp,
  budgetHeadsUpKey,
  DEFAULT_BLOCK_REMINDERS,
  desktopNoticeCtaLabel,
  pickReminderCandidate,
  REMINDER_LINGER_MS,
  reminderCountdown,
  reminderCta,
  reminderDismissKey,
  reminderPhase,
  reminderProgress,
  reminderSubline,
  rolloverDismissed,
} from './reminders';

const MIN = 60_000;
const START = new Date('2026-12-26T10:00:00.000Z').getTime();

describe('block reminders', () => {
  it('defaults to on with a 120 second lead', () => {
    expect(DEFAULT_BLOCK_REMINDERS).toEqual({ enabled: true, leadSeconds: 120 });
  });

  it('builds a dismiss key from block id and start time', () => {
    expect(reminderDismissKey('block-1', START)).toBe(`block-1:${START}`);
  });

  it('picks the earliest block inside the lead window', () => {
    const blocks = [
      { blockId: 'later', startMs: START + 10 * MIN },
      { blockId: 'soon', startMs: START + 60_000 },
      { blockId: 'past-window', startMs: START - 20 * MIN },
    ];
    const candidate = pickReminderCandidate(blocks, {
      leadSeconds: 120,
      nowMs: START,
      dismissed: new Set(),
    });
    expect(candidate?.blockId).toBe('soon');
  });

  it('shows a reminder from 120 seconds before start until 10 minutes after', () => {
    const block = { blockId: 'a', startMs: START };
    const pick = (nowMs: number) =>
      pickReminderCandidate([block], { leadSeconds: 120, nowMs, dismissed: new Set() })?.blockId ?? null;
    expect(pick(START - 121_000)).toBeNull();
    expect(pick(START - 120_000)).toBe('a');
    expect(pick(START)).toBe('a');
    expect(pick(START + REMINDER_LINGER_MS - 1)).toBe('a');
    expect(pick(START + REMINDER_LINGER_MS)).toBeNull();
  });

  it('skips blocks dismissed by id or by block:start key', () => {
    const block = { blockId: 'a', startMs: START };
    expect(
      pickReminderCandidate([block], { leadSeconds: 120, nowMs: START, dismissed: new Set(['a']) }),
    ).toBeNull();
    expect(
      pickReminderCandidate([block], {
        leadSeconds: 120,
        nowMs: START,
        dismissed: new Set([reminderDismissKey('a', START)]),
      }),
    ).toBeNull();
  });

  it('reports countdown, now, linger and expired phases', () => {
    expect(reminderPhase(START, START - 60_000)).toBe('countdown');
    expect(reminderPhase(START, START)).toBe('now');
    expect(reminderPhase(START, START + 30_000)).toBe('now');
    expect(reminderPhase(START, START + 60_000)).toBe('linger');
    expect(reminderPhase(START, START + REMINDER_LINGER_MS)).toBe('expired');
  });

  it('formats the countdown and subline copy', () => {
    expect(reminderCountdown(START, START - 90_000)).toBe('1:30');
    expect(reminderCountdown(START, START - 5_000)).toBe('0:05');
    expect(reminderCountdown(START, START + 5_000)).toBe('0:00');
    expect(reminderSubline('countdown', START, START - 90_000)).toBe('Starts in 1:30');
    expect(reminderSubline('now', START, START)).toBe('Starts now');
    expect(reminderSubline('linger', START, START + 3 * MIN)).toBe('Started 3 min ago');
  });

  it('chooses the CTA from the block kind and session state', () => {
    expect(reminderCta('task', false)).toEqual({ label: 'Start focus', action: 'start' });
    expect(reminderCta('task', true)).toBeNull();
    expect(reminderCta('event', false)).toEqual({ label: 'Start focus', action: 'start' });
    expect(reminderCta('event', true)).toBeNull();
    expect(reminderCta('dailySync', false)).toEqual({ label: 'Start', action: 'openSync' });
    expect(reminderCta('weeklySync', true)).toEqual({ label: 'Start', action: 'openSync' });
  });

  it('computes countdown progress from the lead time', () => {
    expect(reminderProgress(START, 120, START - 120_000)).toBe(0);
    expect(reminderProgress(START, 120, START - 60_000)).toBe(0.5);
    expect(reminderProgress(START, 120, START)).toBe(1);
    expect(reminderProgress(START, 0, START - 10_000)).toBe(1);
  });

  it('rolls dismissed keys over at midnight', () => {
    const dismissed = { day: '2026-12-26', keys: ['a'] };
    expect(rolloverDismissed(dismissed, '2026-12-26')).toBe(dismissed);
    expect(rolloverDismissed(dismissed, '2026-12-27')).toEqual({ day: '2026-12-27', keys: [] });
  });
});

describe('budget heads-up', () => {
  it('warns five minutes before the limit, once per day', () => {
    expect(BUDGET_HEADS_UP_MINUTES).toBe(5);
    expect(budgetHeadsUp({ title: 'Reddit', limitMinutes: 30, usedMinutes: 24, warned: new Set() })).toBeNull();
    const result = budgetHeadsUp({ title: 'Reddit', limitMinutes: 30, usedMinutes: 26, warned: new Set() });
    expect(result).toEqual({
      key: budgetHeadsUpKey('Reddit'),
      minutesLeft: 4,
      message: '4 minutes left on Reddit today',
    });
    expect(
      budgetHeadsUp({ title: 'Reddit', limitMinutes: 30, usedMinutes: 26, warned: new Set([budgetHeadsUpKey('Reddit')]) }),
    ).toBeNull();
    expect(budgetHeadsUp({ title: 'Reddit', limitMinutes: 30, usedMinutes: 30, warned: new Set() })).toBeNull();
    expect(budgetHeadsUp({ title: 'Reddit', limitMinutes: 30, usedMinutes: 25, warned: new Set() })?.minutesLeft).toBe(5);
    expect(budgetHeadsUp({ title: 'Reddit', limitMinutes: 30, usedMinutes: 29, warned: new Set() })?.message).toBe(
      '1 minute left on Reddit today',
    );
  });
});

describe('desktop notice CTA', () => {
  it('labels report notices View report and others Open', () => {
    expect(desktopNoticeCtaLabel('meeting_report', '/journal')).toBe('View report');
    expect(desktopNoticeCtaLabel('writing_report', '/journal')).toBe('View report');
    expect(desktopNoticeCtaLabel('coach_reminder', '/coach')).toBe('Open');
    expect(desktopNoticeCtaLabel('system', '/')).toBe('Open');
    expect(desktopNoticeCtaLabel('coach_reminder', null)).toBeNull();
  });
});
