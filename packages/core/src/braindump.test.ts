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
    expect(result.skippedLines).toBe(2);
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
});
