import { describe, expect, it } from 'vitest';
import {
  BUDGET_EXTEND_SECONDS,
  BUDGET_FORCE_UNLOCK_REASON,
  accrueBudgetUsage,
  budgetClosedApps,
  budgetClosedWebsites,
  budgetHeadsUpCandidates,
  budgetLimitApps,
  budgetLimitForApp,
  budgetLimitForWebsite,
  budgetLimitForWebsiteInput,
  budgetLimitTitle,
  budgetLimitWebsites,
  budgetStatusForDay,
  budgetWeekdaysLabel,
  createBudgetLimit,
  deleteBudgetLimit,
  emptyBudgetDay,
  extendBudgetLimit,
  forceUnlockBudgetToday,
  formatBudgetMinutes,
  getAttentionBudgetDay,
  getAttentionBudgetSettings,
  isBudgetLimitActiveOn,
  saveAttentionBudgetDay,
  unlockBudgetLimitToday,
  updateBudgetLimit,
} from './budget';
import { defaultAttentionBudgetSettings, type AttentionBudgetDay, type AttentionBudgetLimit } from './domain';
import { newAttentionBudgetLimitId } from './ids';
import { MemoryStorageAdapter } from './storage';
import { createLocalStore } from './store';

const NOW = new Date('2026-12-27T10:00:00');
const TODAY = '2026-12-27';

function limit(overrides: Partial<AttentionBudgetLimit> = {}): AttentionBudgetLimit {
  return {
    id: newAttentionBudgetLimitId(),
    name: '',
    limitMinutes: 30,
    weekdays: [0, 1, 2, 3, 4, 5, 6],
    enabled: true,
    items: [
      { kind: 'desktop_app', bundleId: 'com.tinyspeck.slackmacgap', name: 'Slack', icon: null },
      { kind: 'website', urlPattern: 'x.com' },
    ],
    createdAt: NOW.toISOString(),
    updatedAt: NOW.toISOString(),
    ...overrides,
  };
}

function day(overrides: Partial<AttentionBudgetDay> = {}): AttentionBudgetDay {
  return { ...emptyBudgetDay(TODAY), ...overrides };
}

describe('budget limits', () => {
  it('creates, updates and deletes limits in the store', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    expect((await getAttentionBudgetSettings(store)).limits).toEqual([]);
    const created = await createBudgetLimit(
      store,
      {
        limitMinutes: 20,
        items: [
          { kind: 'desktop_app', bundleId: 'com.tinyspeck.slackmacgap', name: 'Slack', icon: null },
          { kind: 'website', urlPattern: 'x.com' },
        ],
      },
      NOW,
    );
    expect(created.limitMinutes).toBe(20);
    expect(created.weekdays).toEqual([0, 1, 2, 3, 4, 5, 6]);
    const updated = await updateBudgetLimit(store, created.id, { name: 'Social', limitMinutes: 45 }, NOW);
    expect(updated?.name).toBe('Social');
    expect(updated?.limitMinutes).toBe(45);
    expect(await updateBudgetLimit(store, newAttentionBudgetLimitId(), { name: 'Nope' }, NOW)).toBeNull();
    expect(await deleteBudgetLimit(store, created.id)).toBe(true);
    expect(await deleteBudgetLimit(store, created.id)).toBe(false);
    expect((await getAttentionBudgetSettings(store)).limits).toEqual([]);
  });

  it('builds titles, item lists and weekday labels', () => {
    expect(budgetLimitTitle(limit({ name: '  Social  ' }))).toBe('Social');
    expect(budgetLimitTitle(limit())).toBe('Slack, x.com');
    expect(
      budgetLimitTitle(
        limit({
          items: [
            { kind: 'website', urlPattern: 'a.com' },
            { kind: 'website', urlPattern: 'b.com' },
            { kind: 'website', urlPattern: 'c.com' },
          ],
        }),
      ),
    ).toBe('a.com, b.com +1');
    expect(budgetLimitTitle(limit({ items: [] }))).toBe('Budget');
    expect(budgetLimitWebsites(limit())).toEqual(['x.com']);
    expect(budgetLimitApps(limit())).toEqual([
      { bundleId: 'com.tinyspeck.slackmacgap', name: 'Slack', icon: null },
    ]);
    expect(budgetWeekdaysLabel([0, 1, 2, 3, 4, 5, 6])).toBe('Every day');
    expect(budgetWeekdaysLabel([1, 2, 3, 4, 5])).toBe('Weekdays');
    expect(budgetWeekdaysLabel([0, 6])).toBe('Weekends');
    expect(budgetWeekdaysLabel([1, 3, 5])).toBe('Mon, Wed, Fri');
    expect(budgetWeekdaysLabel([])).toBe('No days');
    expect(formatBudgetMinutes(90)).toBe('2 min');
    expect(formatBudgetMinutes(3600)).toBe('1 h');
    expect(formatBudgetMinutes(5400)).toBe('1 h 30 min');
  });

  it('checks active weekdays and website matching', () => {
    const weekdayOnly = limit({ weekdays: [1, 2, 3, 4, 5] });
    expect(isBudgetLimitActiveOn(weekdayOnly, '2026-12-28')).toBe(true);
    expect(isBudgetLimitActiveOn(weekdayOnly, '2026-12-27')).toBe(false);
    expect(isBudgetLimitActiveOn(limit({ enabled: false }), '2026-12-28')).toBe(false);
    expect(budgetLimitForWebsiteInput(limit(), 'https://www.x.com/home')).toBe(true);
    expect(budgetLimitForWebsiteInput(limit(), 'mobile.x.com')).toBe(true);
    expect(budgetLimitForWebsiteInput(limit(), 'notx.com')).toBe(false);
  });
});

describe('budget status', () => {
  it('computes open, reached, unlocked and not-today states', () => {
    const open = limit({ name: 'Open' });
    const reached = limit({ name: 'Reached', limitMinutes: 5 });
    const unlocked = limit({ name: 'Unlocked', limitMinutes: 5 });
    const weekend = limit({ name: 'Weekend', weekdays: [1, 2, 3, 4, 5] });
    const settings = { ...defaultAttentionBudgetSettings, limits: [open, reached, unlocked, weekend] };
    const statuses = budgetStatusForDay(
      settings,
      day({
        usedMs: { [open.id]: 10 * 60_000, [reached.id]: 5 * 60_000, [unlocked.id]: 5 * 60_000 },
        unlockedToday: { [unlocked.id]: { reason: 'Work', at: NOW.toISOString() } },
      }),
      TODAY,
    );
    const byId = new Map(statuses.map((status) => [status.limit.id, status]));
    expect(byId.get(open.id)).toMatchObject({ state: 'open', usedSeconds: 600, allowedSeconds: 1800, remainingSeconds: 1200 });
    expect(byId.get(reached.id)).toMatchObject({ state: 'reached', remainingSeconds: 0 });
    expect(byId.get(unlocked.id)).toMatchObject({ state: 'unlocked_for_today', unlockedReason: 'Work' });
    expect(byId.get(weekend.id)).toMatchObject({ state: 'not_today', activeToday: false });
  });

  it('adds extended seconds to the allowance', () => {
    const l = limit({ limitMinutes: 5 });
    const settings = { ...defaultAttentionBudgetSettings, limits: [l] };
    const statuses = budgetStatusForDay(
      settings,
      day({ usedMs: { [l.id]: 5 * 60_000 }, extendedSeconds: { [l.id]: BUDGET_EXTEND_SECONDS } }),
      TODAY,
    );
    expect(statuses[0]).toMatchObject({ state: 'open', allowedSeconds: 600, remainingSeconds: 300 });
  });

  it('finds closed limits for apps and websites', () => {
    const l = limit({ limitMinutes: 5 });
    const settings = { ...defaultAttentionBudgetSettings, limits: [l] };
    const closed = budgetStatusForDay(settings, day({ usedMs: { [l.id]: 5 * 60_000 } }), TODAY);
    expect(budgetLimitForApp(closed, 'COM.TINYSPECK.SLACKMACGAP')?.limit.id).toBe(l.id);
    expect(budgetLimitForApp(closed, 'com.apple.Safari')).toBeNull();
    expect(budgetLimitForWebsite(closed, 'www.x.com')?.limit.id).toBe(l.id);
    expect(budgetLimitForWebsite(closed, 'example.com')).toBeNull();
    expect(budgetClosedApps(closed)).toEqual([
      {
        bundleId: 'com.tinyspeck.slackmacgap',
        name: 'Slack',
        icon: null,
        limitId: l.id,
        limitTitle: 'Slack, x.com',
        allowedSeconds: 300,
      },
    ]);
    expect(budgetClosedWebsites(closed)).toEqual(['x.com']);

    const open = budgetStatusForDay(settings, day(), TODAY);
    expect(budgetLimitForApp(open, 'com.tinyspeck.slackmacgap')).toBeNull();
    expect(budgetClosedApps(open)).toEqual([]);
  });

  it('raises a heads-up once when five minutes or less remain', () => {
    const l = limit({ limitMinutes: 30 });
    const settings = { ...defaultAttentionBudgetSettings, limits: [l] };
    const at25 = budgetStatusForDay(settings, day({ usedMs: { [l.id]: 25 * 60_000 } }), TODAY);
    const candidates = budgetHeadsUpCandidates(at25, day());
    expect(candidates).toEqual([
      { limitId: l.id, title: 'Slack, x.com', minutesLeft: 5, message: '5 minutes left on Slack, x.com today' },
    ]);
    expect(budgetHeadsUpCandidates(at25, day({ warned: [l.id] }))).toEqual([]);
    const at20 = budgetStatusForDay(settings, day({ usedMs: { [l.id]: 20 * 60_000 } }), TODAY);
    expect(budgetHeadsUpCandidates(at20, day())).toEqual([]);
    const reached = budgetStatusForDay(settings, day({ usedMs: { [l.id]: 30 * 60_000 } }), TODAY);
    expect(budgetHeadsUpCandidates(reached, day())).toEqual([]);
    const at26 = budgetStatusForDay(settings, day({ usedMs: { [l.id]: 26 * 60_000 + 30_000 } }), TODAY);
    expect(budgetHeadsUpCandidates(at26, day())[0]?.minutesLeft).toBe(4);
    const at29 = budgetStatusForDay(settings, day({ usedMs: { [l.id]: 29 * 60_000 } }), TODAY);
    expect(budgetHeadsUpCandidates(at29, day())[0]?.message).toBe('1 minute left on Slack, x.com today');
  });
});

describe('budget day mutations', () => {
  it('accrues usage, extends, unlocks and force-unlocks', () => {
    const l = limit({ limitMinutes: 5 });
    const base = day();
    const accrued = accrueBudgetUsage(base, [l.id], 10_000);
    expect(accrued.usedMs[l.id]).toBe(10_000);
    expect(accrueBudgetUsage(accrued, [l.id], 0)).toBe(accrued);
    expect(accrueBudgetUsage(accrued, [], 10_000)).toBe(accrued);

    const extended = extendBudgetLimit(accrued, l.id);
    expect(extended.extendedSeconds[l.id]).toBe(300);
    expect(extendBudgetLimit(extended, l.id, 60).extendedSeconds[l.id]).toBe(360);
    const reachedDay = day({ reached: [l.id] });
    expect(extendBudgetLimit(reachedDay, l.id).reached).toEqual([]);

    const unlocked = unlockBudgetLimitToday(accrued, l.id, '  Work call  ', NOW);
    expect(unlocked.unlockedToday[l.id]).toEqual({ reason: 'Work call', at: NOW.toISOString() });
    expect(unlockBudgetLimitToday(accrued, l.id, '   ', NOW).unlockedToday[l.id]?.reason).toBeNull();

    const settings = { ...defaultAttentionBudgetSettings, limits: [l, limit({ weekdays: [1] })] };
    const forced = forceUnlockBudgetToday(settings, accrued, TODAY, NOW);
    expect(forced.unlockedToday[l.id]?.reason).toBe(BUDGET_FORCE_UNLOCK_REASON);
    expect(Object.keys(forced.unlockedToday)).toHaveLength(1);
  });

  it('stores and loads the day record', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    const empty = await getAttentionBudgetDay(store, TODAY);
    expect(empty).toEqual(emptyBudgetDay(TODAY));
    await saveAttentionBudgetDay(store, { ...empty, usedMs: { a: 1000 } });
    expect((await getAttentionBudgetDay(store, TODAY)).usedMs).toEqual({ a: 1000 });
    expect((await getAttentionBudgetDay(store, '2026-12-28')).usedMs).toEqual({});
  });
});
