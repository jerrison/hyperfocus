import { describe, expect, it } from 'vitest';
import type { Milestone, Season, SeasonPlan, Task } from './domain';
import { newGoalId, newMilestoneId, newSeasonId, newSeasonPlanId, newTaskId } from './ids';
import { MemoryStorageAdapter } from './storage';
import { createLocalStore } from './store';

const now = '2026-12-26T12:00:00.000Z';

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: newTaskId(),
    title: 'Draft the season plan',
    notes: '',
    goalId: newGoalId(),
    milestoneId: null,
    estimatedMinutes: 45,
    deadline: null,
    plannedFor: '2026-12-26',
    plannedOrder: 0,
    isHabit: false,
    recurrence: null,
    completedAt: null,
    completionDates: [],
    order: 0,
    createdAt: now,
    ...overrides,
  };
}

describe('local store', () => {
  it('saves, reads, lists, and deletes entities', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    const task = makeTask();

    await store.tasks.save(task);
    expect(await store.tasks.get(task.id)).toEqual(task);
    expect(await store.tasks.list()).toEqual([task]);

    await store.tasks.delete(task.id);
    expect(await store.tasks.get(task.id)).toBeNull();
    expect(await store.tasks.list()).toEqual([]);
  });

  it('shares data between stores backed by the same adapter', async () => {
    const adapter = new MemoryStorageAdapter();
    const first = createLocalStore(adapter);
    const second = createLocalStore(adapter);
    const season: Season = {
      id: newSeasonId(),
      name: 'Winter 2026',
      number: 1,
      startDate: '2026-12-01',
      endDate: '2027-02-28',
      status: 'active',
      manifesto: 'Finish what matters.',
      manifestoSignerName: null,
      manifestoSignedAt: null,
      wrappedAt: null,
      keepCoachMemory: true,
      createdAt: now,
    };

    await first.seasons.save(season);
    expect(await second.seasons.get(season.id)).toEqual(season);
  });

  it('rejects malformed entities at the boundary', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    await expect(store.tasks.save(makeTask({ title: '' }))).rejects.toThrow();
  });

  it('returns copies so callers cannot mutate stored state', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    const task = makeTask();

    await store.tasks.save(task);
    const loaded = await store.tasks.get(task.id);
    if (!loaded) throw new Error('expected task');
    loaded.title = 'Changed';

    expect((await store.tasks.get(task.id))?.title).toBe('Draft the season plan');
  });

  it('stores milestones and season plans', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    const milestone: Milestone = {
      id: newMilestoneId(),
      goalId: newGoalId(),
      title: 'Ship the beta',
      dueDate: '2026-12-30',
      completedAt: null,
      order: 0,
      createdAt: now,
    };
    const plan: SeasonPlan = {
      id: newSeasonPlanId(),
      step: 'ramble',
      durationWeeks: 12,
      startDate: '2026-12-26',
      selectedGoalIds: [],
      draftGoals: [],
      rambleText: 'Run a half marathon',
      followups: [],
      manifestoText: '',
      signerName: '',
      keepCoachMemory: true,
      createdAt: now,
      updatedAt: now,
    };

    await store.milestones.save(milestone);
    await store.seasonPlans.save(plan);
    expect(await store.milestones.list()).toEqual([milestone]);
    expect(await store.seasonPlans.list()).toEqual([plan]);

    await store.milestones.delete(milestone.id);
    await store.seasonPlans.delete(plan.id);
    expect(await store.milestones.list()).toEqual([]);
    expect(await store.seasonPlans.list()).toEqual([]);
  });

  it('clears a collection without touching others', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    const task = makeTask();
    const season: Season = {
      id: newSeasonId(),
      name: 'Winter 2026',
      number: 1,
      startDate: '2026-12-01',
      endDate: '2027-02-28',
      status: 'active',
      manifesto: null,
      manifestoSignerName: null,
      manifestoSignedAt: null,
      wrappedAt: null,
      keepCoachMemory: true,
      createdAt: now,
    };

    await store.tasks.save(task);
    await store.seasons.save(season);
    await store.tasks.clear();

    expect(await store.tasks.list()).toEqual([]);
    expect(await store.seasons.list()).toEqual([season]);
  });
});
