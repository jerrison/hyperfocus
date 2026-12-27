import { describe, expect, it } from 'vitest';
import {
  BUDGET_EXTEND_SECONDS,
  BUDGET_FORCE_UNLOCK_REASON,
  MemoryStorageAdapter,
  createBudgetLimit,
  createLocalStore,
  getAttentionBudgetDay,
  toDateKey,
  type AttentionBudgetLimit,
  type BudgetHeadsUpCandidate,
  type BudgetLimitStatus,
  type CollectionName,
  type LocalStore,
} from '@superfocus/core';
import { BudgetTracker } from './budgetTracker';

const NOW = new Date(2026, 11, 27, 10, 0, 0);
const SLACK = 'com.tinyspeck.slackmacgap';

function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

interface Harness {
  store: LocalStore;
  limit: AttentionBudgetLimit;
  tracker: BudgetTracker;
  headsUp: BudgetHeadsUpCandidate[];
  reached: Array<{ status: BudgetLimitStatus; appName: string | null }>;
  changed: CollectionName[][];
  setNow: (ms: number) => void;
  advance: (ms: number) => void;
  setIdle: (seconds: number) => void;
}

async function createHarness(options: { limitMinutes?: number; maxAccrualGapMs?: number } = {}): Promise<Harness> {
  const store = createLocalStore(new MemoryStorageAdapter());
  const limit = await createBudgetLimit(
    store,
    {
      name: 'Social',
      limitMinutes: options.limitMinutes ?? 10,
      items: [{ kind: 'desktop_app', bundleId: SLACK, name: 'Slack', icon: null }],
    },
    NOW,
  );
  let nowMs = NOW.getTime();
  let idle = 0;
  const harness: Harness = {
    store,
    limit,
    tracker: null as unknown as BudgetTracker,
    headsUp: [],
    reached: [],
    changed: [],
    setNow: (ms) => {
      nowMs = ms;
    },
    advance: (ms) => {
      nowMs += ms;
    },
    setIdle: (seconds) => {
      idle = seconds;
    },
  };
  harness.tracker = new BudgetTracker({
    store,
    now: () => nowMs,
    idleSeconds: () => idle,
    maxAccrualGapMs: options.maxAccrualGapMs ?? 600_000,
    onStoreChanged: (collections) => harness.changed.push(collections),
    onHeadsUp: (candidate) => harness.headsUp.push(candidate),
    onReached: (status, appName) => harness.reached.push({ status, appName }),
  });
  return harness;
}

describe('BudgetTracker', () => {
  it('accrues only while a budgeted app is frontmost', async () => {
    const h = await createHarness();
    await h.tracker.tick();
    h.tracker.setFront(SLACK);
    await flush();
    h.advance(10_000);
    await h.tracker.tick();
    let day = await getAttentionBudgetDay(h.store, toDateKey(NOW));
    expect(day.usedMs[h.limit.id]).toBe(10_000);

    h.tracker.setFront('com.apple.finder');
    await flush();
    h.advance(10_000);
    await h.tracker.tick();
    day = await getAttentionBudgetDay(h.store, toDateKey(NOW));
    expect(day.usedMs[h.limit.id]).toBe(10_000);

    h.tracker.setFront(SLACK);
    await flush();
    h.advance(5_000);
    await h.tracker.tick();
    day = await getAttentionBudgetDay(h.store, toDateKey(NOW));
    expect(day.usedMs[h.limit.id]).toBe(15_000);
    expect(h.changed.length).toBeGreaterThan(0);
  });

  it('caps a single accrual gap', async () => {
    const h = await createHarness({ maxAccrualGapMs: 60_000 });
    h.tracker.setFront(SLACK);
    await flush();
    h.advance(5 * 60_000);
    await h.tracker.tick();
    const day = await getAttentionBudgetDay(h.store, toDateKey(NOW));
    expect(day.usedMs[h.limit.id]).toBe(60_000);
  });

  it('pauses accrual while idle, locked or suspended', async () => {
    const h = await createHarness();
    h.tracker.setFront(SLACK);
    await flush();
    h.setIdle(400);
    h.advance(10_000);
    await h.tracker.tick();
    let day = await getAttentionBudgetDay(h.store, toDateKey(NOW));
    expect(day.usedMs[h.limit.id] ?? 0).toBe(0);

    h.setIdle(0);
    h.tracker.setLocked(true);
    await flush();
    h.advance(10_000);
    await h.tracker.tick();
    day = await getAttentionBudgetDay(h.store, toDateKey(NOW));
    expect(day.usedMs[h.limit.id] ?? 0).toBe(0);

    h.tracker.setLocked(false);
    await flush();
    h.tracker.setSuspended(true);
    await flush();
    h.advance(10_000);
    await h.tracker.tick();
    day = await getAttentionBudgetDay(h.store, toDateKey(NOW));
    expect(day.usedMs[h.limit.id] ?? 0).toBe(0);

    h.tracker.setSuspended(false);
    await flush();
    h.advance(10_000);
    await h.tracker.tick();
    day = await getAttentionBudgetDay(h.store, toDateKey(NOW));
    expect(day.usedMs[h.limit.id]).toBe(10_000);
  });

  it('warns once per limit per day when five minutes remain', async () => {
    const h = await createHarness();
    h.tracker.setFront(SLACK);
    await flush();
    h.advance(4 * 60_000);
    await h.tracker.tick();
    expect(h.headsUp).toHaveLength(0);

    h.advance(60_000);
    await h.tracker.tick();
    expect(h.headsUp).toHaveLength(1);
    expect(h.headsUp[0]).toMatchObject({ limitId: h.limit.id, minutesLeft: 5, title: 'Social' });

    h.advance(10_000);
    await h.tracker.tick();
    expect(h.headsUp).toHaveLength(1);
    const day = await getAttentionBudgetDay(h.store, toDateKey(NOW));
    expect(day.warned).toContain(h.limit.id);
  });

  it('reports reached once and closes the app in snapshots', async () => {
    const h = await createHarness();
    h.tracker.setFront(SLACK);
    await flush();
    h.advance(10 * 60_000);
    await h.tracker.tick();
    expect(h.reached).toHaveLength(1);
    expect(h.reached[0]?.appName).toBe('Slack');
    expect(h.reached[0]?.status.state).toBe('reached');

    h.advance(10_000);
    await h.tracker.tick();
    expect(h.reached).toHaveLength(1);

    const snapshot = await h.tracker.snapshot(toDateKey(NOW));
    expect(snapshot.closedApps.map((app) => app.bundleId)).toEqual([SLACK]);
    expect(snapshot.statuses[0]?.state).toBe('reached');
    const day = await getAttentionBudgetDay(h.store, toDateKey(NOW));
    expect(day.reached).toContain(h.limit.id);
  });

  it('extends, unlocks for today and force unlocks', async () => {
    const h = await createHarness();
    const dateKey = toDateKey(NOW);
    h.tracker.setFront(SLACK);
    await flush();
    h.advance(10 * 60_000);
    await h.tracker.tick();
    expect(h.reached).toHaveLength(1);

    await h.tracker.extend(h.limit.id, dateKey);
    let snapshot = await h.tracker.snapshot(dateKey);
    expect(snapshot.statuses[0]?.state).toBe('open');
    expect(snapshot.statuses[0]?.allowedSeconds).toBe(600 + BUDGET_EXTEND_SECONDS);

    await h.tracker.unlockToday(h.limit.id, dateKey, 'Client call', NOW);
    snapshot = await h.tracker.snapshot(dateKey);
    expect(snapshot.statuses[0]?.state).toBe('unlocked_for_today');
    expect(snapshot.statuses[0]?.unlockedReason).toBe('Client call');

    await h.tracker.forceUnlock(dateKey, NOW);
    const day = await getAttentionBudgetDay(h.store, dateKey);
    expect(day.unlockedToday[h.limit.id]?.reason).toBe(BUDGET_FORCE_UNLOCK_REASON);
  });
});
