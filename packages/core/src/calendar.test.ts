import { describe, expect, it } from 'vitest';
import {
  addDays,
  addMonths,
  computeFocusScore,
  createSampleData,
  dateKeyOfTimestamp,
  endOfWeek,
  ensureSampleData,
  expandBlocks,
  fromDateKey,
  monthGridKeys,
  parseRecurrence,
  seasonRecap,
  seedSampleData,
  startOfWeek,
  timestampFor,
  toDateKey,
} from './index';
import { MemoryStorageAdapter } from './storage';
import { createLocalStore } from './store';

const TODAY = '2026-12-26' as const;

describe('date helpers', () => {
  it('starts weeks on Monday', () => {
    expect(startOfWeek(TODAY)).toBe('2026-12-21');
    expect(endOfWeek(TODAY)).toBe('2026-12-27');
    expect(startOfWeek('2026-12-21')).toBe('2026-12-21');
    expect(startOfWeek('2026-12-27')).toBe('2026-12-21');
  });

  it('builds a month grid that covers whole weeks', () => {
    const keys = monthGridKeys(TODAY);
    expect(keys[0]).toBe('2026-11-30');
    expect(keys[keys.length - 1]).toBe('2027-01-03');
    expect(keys).toHaveLength(35);
  });

  it('adds days and months across boundaries', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-12-01', -1)).toBe('2026-11-30');
    expect(addMonths('2026-12-26', 1)).toBe('2027-01-26');
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
  });

  it('round-trips timestamps and date keys', () => {
    const timestamp = timestampFor(TODAY, 11 * 60 + 15);
    expect(dateKeyOfTimestamp(timestamp)).toBe(TODAY);
    expect(toDateKey(fromDateKey(TODAY))).toBe(TODAY);
  });
});

describe('recurrence', () => {
  it('parses shortcuts and RRULE-style rules', () => {
    expect(parseRecurrence('daily')).toEqual({ frequency: 'daily', interval: 1, weekdays: null });
    expect(parseRecurrence('weekdays')).toEqual({ frequency: 'weekly', interval: 1, weekdays: [1, 2, 3, 4, 5] });
    expect(parseRecurrence('FREQ=WEEKLY;BYDAY=MO,WE,FR')).toEqual({
      frequency: 'weekly',
      interval: 1,
      weekdays: [1, 3, 5],
    });
    expect(parseRecurrence('FREQ=DAILY;INTERVAL=2')).toEqual({ frequency: 'daily', interval: 2, weekdays: null });
    expect(parseRecurrence('nonsense')).toBeNull();
    expect(parseRecurrence(null)).toBeNull();
  });

  it('expands daily and weekday series across a range', () => {
    const { blocks } = createSampleData(TODAY, new Date('2026-12-26T12:00:00.000Z'));
    const lunch = blocks.find((block) => block.title === 'lunch');
    const deepWork = blocks.find((block) => block.title === 'Deep work');
    if (!lunch || !deepWork) throw new Error('expected sample blocks');

    const lunches = expandBlocks([lunch], '2026-12-21', '2026-12-27');
    expect(lunches).toHaveLength(7);
    expect(lunches[0]?.startMinutes).toBe(11 * 60 + 15);
    expect(lunches[0]?.endMinutes).toBe(12 * 60 + 30);
    expect(lunches.every((occurrence) => occurrence.isRecurring)).toBe(true);

    const deepWorkOccurrences = expandBlocks([deepWork], '2026-12-21', '2026-12-27');
    expect(deepWorkOccurrences.map((occurrence) => occurrence.dateKey)).toEqual([
      '2026-12-21',
      '2026-12-22',
      '2026-12-23',
      '2026-12-24',
      '2026-12-25',
    ]);
  });

  it('skips exception dates', () => {
    const { blocks } = createSampleData(TODAY, new Date('2026-12-26T12:00:00.000Z'));
    const lunch = blocks.find((block) => block.title === 'lunch');
    if (!lunch) throw new Error('expected lunch');
    const occurrences = expandBlocks([{ ...lunch, recurrenceExceptions: ['2026-12-25'] }], '2026-12-21', '2026-12-27');
    expect(occurrences.map((occurrence) => occurrence.dateKey)).not.toContain('2026-12-25');
    expect(occurrences).toHaveLength(6);
  });

  it('returns non-recurring blocks only when they fall in range', () => {
    const { blocks } = createSampleData(TODAY, new Date('2026-12-26T12:00:00.000Z'));
    const dinner = blocks.find((block) => block.title === 'Dinner at Aziza (4 people)');
    if (!dinner) throw new Error('expected dinner');
    expect(expandBlocks([dinner], '2026-12-21', '2026-12-27')).toHaveLength(1);
    expect(expandBlocks([dinner], '2026-12-28', '2027-01-03')).toHaveLength(0);
  });
});

describe('focus score', () => {
  it('matches the original formula for the sample day', () => {
    const data = createSampleData(TODAY, new Date('2026-12-26T12:00:00.000Z'));
    const score = computeFocusScore({ dateKey: TODAY, blocks: data.blocks, tasks: data.tasks });
    expect(score.score).toBe(0);
    expect(score.detail.completedBlocks).toBe(0);
    expect(score.detail.totalBlocks).toBe(1);
    expect(score.detail.totalMinutes).toBe(60);
  });

  it('reaches 100% when the planned task is completed', () => {
    const data = createSampleData(TODAY, new Date('2026-12-26T12:00:00.000Z'));
    const tasks = data.tasks.map((task) =>
      task.plannedFor === TODAY ? { ...task, completedAt: '2026-12-26T18:00:00.000Z' } : task,
    );
    const score = computeFocusScore({ dateKey: TODAY, blocks: data.blocks, tasks });
    expect(score.score).toBe(100);
    expect(score.detail.completedBlocks).toBe(1);
    expect(score.detail.totalBlocks).toBe(1);
  });

  it('counts task blocks by minutes and ignores protected, all-day and excluded blocks', () => {
    const data = createSampleData(TODAY, new Date('2026-12-26T12:00:00.000Z'));
    const monday = '2026-12-21';
    const score = computeFocusScore({ dateKey: monday, blocks: data.blocks, tasks: data.tasks });
    // Monday: Backtest block 90 min (not completed) + planned habit excluded + protected/lunch excluded.
    expect(score.detail.totalMinutes).toBe(90);
    expect(score.detail.totalBlocks).toBe(1);
    expect(score.score).toBe(0);

    const completed = data.blocks.map((block) =>
      block.title === 'Backtest PMT strategy v2' ? { ...block, isCompleted: true } : block,
    );
    const completedScore = computeFocusScore({ dateKey: monday, blocks: completed, tasks: data.tasks });
    expect(completedScore.score).toBe(100);
  });

  it('does not double count a planned task that already has a block', () => {
    const data = createSampleData(TODAY, new Date('2026-12-26T12:00:00.000Z'));
    const tuesday = '2026-12-22';
    const score = computeFocusScore({ dateKey: tuesday, blocks: data.blocks, tasks: data.tasks });
    // Tuesday: Draft block 60 min completed + fantasy block 60 min open; dinner/reservation excluded.
    expect(score.detail.totalMinutes).toBe(120);
    expect(score.detail.completedMinutes).toBe(60);
    expect(score.score).toBe(50);
    expect(score.detail.totalBlocks).toBe(2);
  });
});

describe('sample data', () => {
  it('seeds a season, four season goals, support areas, tasks, blocks and a focus session', () => {
    const data = createSampleData(TODAY, new Date('2026-12-26T12:00:00.000Z'));
    expect(data.season.name).toBe('Winter 2026');
    expect(data.goals.filter((goal) => goal.kind === 'season')).toHaveLength(4);
    expect(data.goals.filter((goal) => goal.kind === 'support')).toHaveLength(2);
    expect(data.goals.filter((goal) => goal.kind === 'inbox')).toHaveLength(1);
    expect(data.tasks.length).toBeGreaterThanOrEqual(8);
    expect(data.blocks.some((block) => block.type === 'protected')).toBe(true);
    expect(data.blocks.some((block) => block.type === 'task')).toBe(true);
    expect(data.blocks.some((block) => block.type === 'event')).toBe(true);
    expect(data.blocks.some((block) => block.isAllDay)).toBe(true);
    expect(data.focusSessions).toHaveLength(1);
    expect(data.focusSessions[0]?.status).toBe('ended');
    expect(data.milestones).toHaveLength(4);
    expect(data.milestones.filter((milestone) => milestone.completedAt === null)).toHaveLength(3);
    expect(data.milestones.some((milestone) => milestone.dueDate === '2026-12-25')).toBe(true);
    expect(data.tasks.some((task) => task.milestoneId !== null)).toBe(true);
    expect(data.season).toMatchObject({ number: 1, manifestoSignerName: 'Jerrison Li' });
    expect(data.season.startDate).toBe(startOfWeek(TODAY));
  });

  it('starts the sample season on the current week so the wrap recap includes this week on any date', () => {
    const friday = '2027-01-01' as const;
    const data = createSampleData(friday, new Date('2027-01-01T12:00:00.000Z'));
    expect(data.season.startDate).toBe('2026-12-28');
    expect(data.season.name).toBe('Winter 2026');
    const recap = seasonRecap({
      season: data.season,
      goals: data.goals,
      tasks: data.tasks,
      milestones: data.milestones,
      blocks: data.blocks,
      focusSessions: data.focusSessions,
    });
    expect(recap.tasksCompleted).toBeGreaterThanOrEqual(1);
    expect(recap.focusMinutes).toBeGreaterThan(0);
    expect(recap.goals.some((entry) => entry.minutes > 0)).toBe(true);
  });

  it('seeds once and leaves existing data alone', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    expect(await ensureSampleData(store, TODAY)).toBe(true);
    expect(await ensureSampleData(store, TODAY)).toBe(false);
    expect(await store.goals.list()).toHaveLength(7);
    expect(await store.milestones.list()).toHaveLength(4);
    expect(await store.blocks.list()).toHaveLength(11);
    expect(await store.seasons.list()).toHaveLength(1);
  });

  it('does not reseed after goals and seasons are deleted while other data remains', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    expect(await ensureSampleData(store, TODAY)).toBe(true);
    await store.seasons.clear();
    await store.goals.clear();
    expect(await ensureSampleData(store, TODAY)).toBe(false);
    expect(await store.goals.list()).toHaveLength(0);
    expect(await store.blocks.list()).toHaveLength(11);
  });

  it('rolls back a failed seed so the next attempt can retry', async () => {
    const base = new MemoryStorageAdapter();
    let failNextBlock = true;
    const flaky = {
      get: (collection: Parameters<typeof base.get>[0], id: string) => base.get(collection, id),
      put: async (collection: Parameters<typeof base.put>[0], id: string, value: unknown) => {
        if (collection === 'blocks' && failNextBlock) {
          failNextBlock = false;
          throw new Error('disk full');
        }
        return base.put(collection, id, value);
      },
      delete: (collection: Parameters<typeof base.delete>[0], id: string) => base.delete(collection, id),
      list: (collection: Parameters<typeof base.list>[0]) => base.list(collection),
      clear: (collection: Parameters<typeof base.clear>[0]) => base.clear(collection),
    };
    const store = createLocalStore(flaky);
    await expect(seedSampleData(store, TODAY)).rejects.toThrow('disk full');
    expect(await store.seasons.list()).toHaveLength(0);
    expect(await store.goals.list()).toHaveLength(0);
    expect(await store.blocks.list()).toHaveLength(0);
    expect(await ensureSampleData(store, TODAY)).toBe(true);
    expect(await store.blocks.list()).toHaveLength(11);
  });
});
