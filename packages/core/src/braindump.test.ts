import { describe, expect, it } from 'vitest';
import { applyBraindump, parseBraindump } from './braindump';
import { createGoal } from './tasks';
import { MemoryStorageAdapter } from './storage';
import { createLocalStore } from './store';

const NOW = new Date('2026-12-26T15:00:00.000Z');

function goals() {
  return [
    createGoal({ name: 'Inbox', kind: 'inbox', color: 'gray', icon: 'inbox', order: 0, now: NOW }),
    createGoal({ name: 'Fully backtest 5 PMT strategies', kind: 'season', color: 'teal', icon: 'chart', order: 0, now: NOW }),
    createGoal({ name: 'Health & Habits', kind: 'support', color: 'orange', icon: 'activity', order: 1, now: NOW }),
  ];
}

describe('braindump', () => {
  it('turns lines into drafts with estimates, deadlines and goals', () => {
    const result = parseBraindump(
      [
        '- Backtest PMT strategy v4 for 90 min by friday',
        '1. Go for a run tomorrow #health',
        'Email Sam about the invoice by 2026-12-30',
        'Backtest PMT strategy v4 for 90 min by friday',
        '   ',
      ].join('\n'),
      { goals: goals(), todayKey: '2026-12-26' },
    );
    expect(result.drafts).toHaveLength(3);
    expect(result.skippedLines).toBe(1);
    expect(result.drafts[0]).toMatchObject({
      title: 'Backtest PMT strategy v4',
      estimatedMinutes: 90,
      deadline: '2027-01-01',
      goalName: 'Fully backtest 5 PMT strategies',
    });
    expect(result.drafts[1]).toMatchObject({
      title: 'Go for a run',
      deadline: '2026-12-27',
      goalName: 'Health & Habits',
    });
    expect(result.drafts[2]).toMatchObject({
      title: 'Email Sam about the invoice',
      deadline: '2026-12-30',
      goalName: 'Inbox',
    });
  });

  it('handles hours, today, next week and #goal tokens', () => {
    const result = parseBraindump('Write the report for 1.5h by today #backtest\nPlan the week by next week', {
      goals: goals(),
      todayKey: '2026-12-26',
    });
    expect(result.drafts[0]).toMatchObject({ title: 'Write the report', estimatedMinutes: 90, deadline: '2026-12-26' });
    expect(result.drafts[0]?.goalName).toBe('Fully backtest 5 PMT strategies');
    expect(result.drafts[1]).toMatchObject({ title: 'Plan the week', deadline: '2027-01-02' });
  });

  it('respects autoAssignGoals off and reports empty content', () => {
    const off = parseBraindump('Backtest PMT strategy v4', { goals: goals(), todayKey: '2026-12-26', autoAssignGoals: false });
    expect(off.drafts[0]?.goalName).toBe('Inbox');
    const empty = parseBraindump('   \n  ', { goals: goals(), todayKey: '2026-12-26' });
    expect(empty.hadContent).toBe(false);
    expect(empty.drafts).toEqual([]);
  });

  it('returns highlight spans for parsed titles, dates, durations and goals', () => {
    const input = [
      '- Backtest PMT strategy v4 for 90 min by friday',
      'Email Sam about the invoice tomorrow #health',
      'Call Dr. Smith tomorrow. Plan offsite by 2026-12-30 for 2h #backtest',
    ].join('\n');
    const result = parseBraindump(input, { goals: goals(), todayKey: '2026-12-26' });
    expect(result.drafts).toHaveLength(4);
    const byDraft = (key: string) => result.highlights.filter((highlight) => highlight.draftKey === key);
    const first = byDraft('draft-0');
    expect(first.map((item) => [item.kind, item.text])).toEqual(
      expect.arrayContaining([
        ['title', 'Backtest PMT strategy v4'],
        ['duration', 'for 90 min'],
        ['date', 'by friday'],
      ]),
    );
    const second = byDraft('draft-1');
    expect(second.map((item) => [item.kind, item.text])).toEqual(
      expect.arrayContaining([
        ['title', 'Email Sam about the invoice'],
        ['date', 'tomorrow'],
        ['goal', '#health'],
      ]),
    );
    const third = byDraft('draft-2');
    expect(third.map((item) => [item.kind, item.text])).toEqual(
      expect.arrayContaining([
        ['title', 'Call Dr. Smith'],
        ['date', 'tomorrow'],
      ]),
    );
    const fourth = byDraft('draft-3');
    expect(fourth.map((item) => [item.kind, item.text])).toEqual(
      expect.arrayContaining([
        ['title', 'Plan offsite'],
        ['duration', 'for 2h'],
        ['date', 'by 2026-12-30'],
        ['goal', '#backtest'],
      ]),
    );
    for (const highlight of result.highlights) {
      expect(input.slice(highlight.start, highlight.end)).toBe(highlight.text);
      expect(highlight.start).toBeLessThan(highlight.end);
    }
  });

  it('splits date highlights around a removed goal token so they do not cover it', () => {
    const input = 'Call Sam by #health friday';
    const result = parseBraindump(input, { goals: goals(), todayKey: '2026-12-26' });
    expect(result.drafts[0]?.title).toBe('Call Sam');
    const goal = result.highlights.find((highlight) => highlight.kind === 'goal');
    const dates = result.highlights.filter((highlight) => highlight.kind === 'date');
    expect(goal?.text).toBe('#health');
    expect(dates.length).toBeGreaterThan(0);
    for (const highlight of result.highlights) {
      expect(input.slice(highlight.start, highlight.end)).toBe(highlight.text);
    }
    for (const date of dates) {
      expect(date.start < (goal?.end ?? 0) && date.end > (goal?.start ?? 0)).toBe(false);
      expect(date.text).not.toContain('#health');
    }
  });

  it('leaves unknown hashtags in the title without a goal highlight', () => {
    const result = parseBraindump('Ship the beta #mystery tomorrow', { goals: goals(), todayKey: '2026-12-26' });
    expect(result.drafts[0]?.title).toBe('Ship the beta #mystery');
    expect(result.highlights.some((highlight) => highlight.kind === 'goal')).toBe(false);
    expect(result.highlights.find((highlight) => highlight.kind === 'date')?.text).toBe('tomorrow');
  });

  it('applies drafts as tasks in the store', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    const goalList = goals();
    for (const goal of goalList) await store.goals.save(goal);
    const parsed = parseBraindump('Backtest PMT strategy v4 for 45 min by tomorrow\nGo for a run', {
      goals: goalList,
      todayKey: '2026-12-26',
    });
    const created = await applyBraindump(store, parsed.drafts, NOW);
    expect(created).toHaveLength(2);
    const stored = await store.tasks.list();
    expect(stored.map((task) => task.title).sort()).toEqual(['Backtest PMT strategy v4', 'Go for a run']);
    const backtest = stored.find((task) => task.title === 'Backtest PMT strategy v4');
    expect(backtest?.estimatedMinutes).toBe(45);
    expect(backtest?.deadline).toBe('2026-12-27');
    expect(backtest?.goalId).toBe(goalList[1]?.id);
  });

  it('keeps leading digits and only strips list markers', () => {
    const result = parseBraindump('3D print prototype\n2026 taxes\n2FA setup\n1. Call mom\n- Buy milk\n• Water plants\n1) Finish report', {
      goals: goals(),
      todayKey: '2026-12-26',
    });
    expect(result.drafts.map((draft) => draft.title)).toEqual([
      '3D print prototype',
      '2026 taxes',
      '2FA setup',
      'Call mom',
      'Buy milk',
      'Water plants',
      'Finish report',
    ]);
  });

  it('does not split on abbreviations and resolves by friday on a Friday to today', () => {
    const result = parseBraindump('Call Dr. Smith tomorrow. Email Sam about the invoice.', {
      goals: goals(),
      todayKey: '2026-12-26',
    });
    expect(result.drafts.map((draft) => draft.title)).toEqual(['Call Dr. Smith', 'Email Sam about the invoice']);
    const friday = parseBraindump('Call mom by friday\nPlan by next friday', { goals: goals(), todayKey: '2026-12-25' });
    expect(friday.drafts[0]?.deadline).toBe('2026-12-25');
    expect(friday.drafts[1]?.deadline).toBe('2027-01-01');
  });

  it('ignores invalid ISO deadlines instead of throwing', () => {
    const result = parseBraindump('File taxes by 2026-13-45', { goals: goals(), todayKey: '2026-12-26' });
    expect(result.drafts[0]?.deadline).toBeNull();
    expect(result.drafts[0]?.title).toBe('File taxes by 2026-13-45');
  });

  it('parses full weekday names and rejects invalid slash dates', () => {
    const result = parseBraindump('Dentist by wednesday\nCall mom by saturday\nFile taxes by 2/31', {
      goals: goals(),
      todayKey: '2026-12-26',
    });
    expect(result.drafts[0]?.deadline).toBe('2026-12-30');
    expect(result.drafts[1]?.deadline).toBe('2026-12-26');
    expect(result.drafts[2]?.deadline).toBeNull();
    expect(result.drafts[2]?.title).toBe('File taxes by 2/31');
  });

  it('sanitizes invalid estimates and deadlines when applying drafts', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    const goalList = goals();
    for (const goal of goalList) await store.goals.save(goal);
    const created = await applyBraindump(
      store,
      [
        {
          key: 'draft-0',
          title: 'Bad numbers',
          goalId: goalList[0]!.id,
          goalName: goalList[0]!.name,
          estimatedMinutes: 0,
          deadline: '2026-02-31' as never,
          notes: '',
        },
      ],
      NOW,
    );
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({ title: 'Bad numbers', estimatedMinutes: null, deadline: null });
  });
});
