import { describe, expect, it } from 'vitest';
import {
  PLAN_MY_DAY_TASK_LIMIT,
  UndoHistory,
  addBlockAsSubtaskInStore,
  addDays,
  answerSync,
  applyBlockAllDayChange,
  applyBlockAllDayMove,
  applyBlockDelete,
  applyBlockEdit,
  applyBlockMove,
  applyContainedBlockMoves,
  blockFromAllDay,
  blockToAllDay,
  computeDailyPlan,
  countOccurrencesBefore,
  createBlock,
  createBlockInStore,
  createLocalStore,
  createRitualBlock,
  createRitualBlockInStore,
  createTask,
  createTaskWithDeadlineInStore,
  defaultCalendarSettings,
  deleteBlockInStore,
  duplicateBlockToNextDay,
  duplicateBlockToNextDayInStore,
  editBlockInStore,
  expandBlocks,
  isOccurrenceVisible,
  mergeBlockMutations,
  moveBlockInStore,
  pasteBlockAt,
  pasteBlockInStore,
  pinTaskToCalendarInStore,
  planMyDay,
  setBlockCompletionInStore,
  setTaskCompletionInStore,
  splitSeriesForFollowing,
  startSync,
  timestampFor,
  truncateSeriesBefore,
  unpinBlockToStackInStore,
  withRecurrenceCount,
  type Block,
  type CoachContext,
  type DateKey,
  type Task,
} from './index';
import { MemoryStorageAdapter } from './storage';

const MONDAY = '2026-12-21' as const;
const TUESDAY = '2026-12-22' as const;
const WEDNESDAY = '2026-12-23' as const;
const THURSDAY = '2026-12-24' as const;
const FRIDAY = '2026-12-25' as const;
const TODAY = '2026-12-23' as const;

function lunch(overrides: Partial<Block> = {}): Block {
  return {
    ...createBlock({
      title: 'lunch',
      dateKey: MONDAY,
      startMinutes: 11 * 60 + 15,
      endMinutes: 12 * 60 + 30,
      type: 'event',
      recurrence: 'FREQ=DAILY',
      excludedFromFocusScore: true,
    }),
    ...overrides,
  };
}

function weekdayProtected(overrides: Partial<Block> = {}): Block {
  return {
    ...createBlock({
      title: 'Deep work',
      dateKey: MONDAY,
      startMinutes: 9 * 60,
      endMinutes: 11 * 60,
      type: 'protected',
      recurrence: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR',
    }),
    ...overrides,
  };
}

function task(overrides: Partial<Task> & { title: string }): Task {
  return createTask(overrides);
}

describe('block builders', () => {
  it('creates blocks with schema defaults and clamps times', () => {
    const block = createBlock({ title: 'Write spec', dateKey: MONDAY, startMinutes: 9 * 60, endMinutes: 10 * 60 });
    expect(block.type).toBe('task');
    expect(block.recurrence).toBeNull();
    expect(block.recurrenceExceptions).toEqual([]);
    expect(new Date(block.startTime).getHours()).toBe(9);
    expect(new Date(block.endTime).getHours()).toBe(10);

    const clamped = createBlock({ title: 'Late', dateKey: MONDAY, startMinutes: 1430, endMinutes: 1500 });
    expect(new Date(clamped.startTime).getHours()).toBe(23);
    expect(new Date(clamped.startTime).getMinutes()).toBe(45);
    expect(new Date(clamped.endTime).getHours()).toBe(0);
    expect(new Date(clamped.endTime).getDate()).toBe(22);
  });

  it('creates ritual blocks for daily and weekly syncs', () => {
    const daily = createRitualBlock('dailySync', MONDAY, 9 * 60);
    expect(daily.type).toBe('ritual');
    expect(daily.ritual).toBe('dailySync');
    expect(daily.title).toBe('Daily sync');
    expect(daily.recurrence).toBe('FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR');
    expect(daily.excludedFromFocusScore).toBe(true);
    expect(new Date(daily.endTime).getTime() - new Date(daily.startTime).getTime()).toBe(30 * 60_000);
    expect(expandBlocks([daily], MONDAY, FRIDAY)).toHaveLength(5);

    const weekly = createRitualBlock('weeklySync', FRIDAY, 16 * 60);
    expect(weekly.ritual).toBe('weeklySync');
    expect(weekly.title).toBe('Weekly sync');
    expect(weekly.recurrence).toBe('FREQ=WEEKLY');
    expect(expandBlocks([weekly], MONDAY, '2026-12-31').map((item) => item.dateKey)).toEqual([FRIDAY]);
  });

  it('duplicates a block to the next day as a single copy', () => {
    const source = lunch();
    const copy = duplicateBlockToNextDay(source, TUESDAY);
    expect(copy.id).not.toBe(source.id);
    expect(copy.recurrence).toBeNull();
    expect(copy.recurrenceExceptions).toEqual([]);
    expect(copy.isCompleted).toBe(false);
    const start = new Date(copy.startTime);
    expect(start.getDate()).toBe(23);
    expect(start.getHours()).toBe(11);
    expect(start.getMinutes()).toBe(15);
    expect(new Date(copy.endTime).getHours()).toBe(12);
    expect(new Date(copy.endTime).getMinutes()).toBe(30);

    const allDay = createBlock({
      title: 'Winter break',
      dateKey: FRIDAY,
      startMinutes: 0,
      endMinutes: 1440,
      isAllDay: true,
    });
    const allDayCopy = duplicateBlockToNextDay(allDay, FRIDAY);
    expect(allDayCopy.isAllDay).toBe(true);
    expect(new Date(allDayCopy.startTime).getDate()).toBe(26);
    expect(new Date(allDayCopy.endTime).getDate()).toBe(27);
  });

  it('duplicates a resized block with the new end time and keeps multi-day all-day spans', () => {
    const source = lunch();
    const copy = pasteBlockAt(source, TUESDAY, 14 * 60, 16 * 60);
    expect(new Date(copy.startTime).getHours()).toBe(14);
    expect(new Date(copy.endTime).getHours()).toBe(16);
    const multi = {
      ...createBlock({
        title: 'Trip',
        dateKey: MONDAY,
        startMinutes: 0,
        endMinutes: 1440,
        isAllDay: true,
      }),
      endTime: timestampFor(addDays(MONDAY, 3), 0),
    };
    const moved = blockToAllDay(multi, THURSDAY);
    expect(new Date(moved.startTime).getDate()).toBe(24);
    expect(new Date(moved.endTime).getDate()).toBe(27);
  });

  it('pastes a block at a target date and hour, clamping to the day', () => {
    const source = lunch();
    const pasted = pasteBlockAt(source, THURSDAY, 14 * 60);
    expect(pasted.id).not.toBe(source.id);
    expect(pasted.recurrence).toBeNull();
    const start = new Date(pasted.startTime);
    expect(start.getDate()).toBe(24);
    expect(start.getHours()).toBe(14);
    expect(start.getMinutes()).toBe(0);
    expect(new Date(pasted.endTime).getHours()).toBe(15);
    expect(new Date(pasted.endTime).getMinutes()).toBe(15);

    const late = pasteBlockAt(source, THURSDAY, 23 * 60 + 30);
    expect(new Date(late.endTime).getHours()).toBe(0);
    expect(new Date(late.endTime).getDate()).toBe(25);

    const allDay = createBlock({
      title: 'Winter break',
      dateKey: FRIDAY,
      startMinutes: 0,
      endMinutes: 1440,
      isAllDay: true,
    });
    const pastedAllDay = pasteBlockAt(allDay, MONDAY, 600);
    expect(pastedAllDay.isAllDay).toBe(true);
    expect(new Date(pastedAllDay.startTime).getDate()).toBe(21);
    expect(new Date(pastedAllDay.endTime).getDate()).toBe(22);
  });

  it('converts blocks between all-day and timed', () => {
    const timed = createBlock({ title: 'Write spec', dateKey: MONDAY, startMinutes: 9 * 60, endMinutes: 10 * 60 });
    const allDay = blockToAllDay(timed, TUESDAY);
    expect(allDay.isAllDay).toBe(true);
    expect(new Date(allDay.startTime).getDate()).toBe(22);
    expect(new Date(allDay.endTime).getDate()).toBe(23);
    const back = blockFromAllDay(allDay, WEDNESDAY, 14 * 60, 90);
    expect(back.isAllDay).toBe(false);
    expect(new Date(back.startTime).getHours()).toBe(14);
    expect(new Date(back.endTime).getHours()).toBe(15);
    expect(new Date(back.endTime).getMinutes()).toBe(30);
  });
});

describe('recurrence expansion and scopes', () => {
  it('stops expanding a recurring block at its COUNT', () => {
    const block = lunch({ recurrence: 'FREQ=DAILY;COUNT=3' });
    expect(expandBlocks([block], MONDAY, '2027-01-10').map((item) => item.dateKey)).toEqual([
      MONDAY,
      TUESDAY,
      WEDNESDAY,
    ]);
    const withException = lunch({ recurrence: 'FREQ=DAILY;COUNT=3', recurrenceExceptions: [TUESDAY] });
    expect(expandBlocks([withException], MONDAY, '2027-01-10').map((item) => item.dateKey)).toEqual([
      MONDAY,
      WEDNESDAY,
    ]);
  });

  it('counts occurrences before a date and truncates a series with COUNT', () => {
    const block = lunch();
    expect(countOccurrencesBefore(block, MONDAY)).toBe(0);
    expect(countOccurrencesBefore(block, WEDNESDAY)).toBe(2);
    expect(countOccurrencesBefore(block, THURSDAY)).toBe(3);
    const truncated = truncateSeriesBefore(block, WEDNESDAY);
    expect(truncated?.recurrence).toBe('FREQ=DAILY;COUNT=2');
    expect(expandBlocks([truncated as Block], MONDAY, FRIDAY).map((item) => item.dateKey)).toEqual([
      MONDAY,
      TUESDAY,
    ]);
    expect(truncateSeriesBefore(block, MONDAY)).toBeNull();
    expect(withRecurrenceCount('FREQ=WEEKLY;BYDAY=MO,WE;COUNT=9', 4)).toBe('FREQ=WEEKLY;BYDAY=MO,WE;COUNT=4');
  });

  it('splits a series for this-and-following edits', () => {
    const block = weekdayProtected();
    const split = splitSeriesForFollowing(block, WEDNESDAY);
    expect(split?.before?.recurrence).toBe('FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;COUNT=2');
    expect(split?.following.id).not.toBe(block.id);
    expect(split?.following.recurrence).toBe('FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR');
    expect(expandBlocks([split?.before as Block], MONDAY, FRIDAY).map((item) => item.dateKey)).toEqual([
      MONDAY,
      TUESDAY,
    ]);
    expect(expandBlocks([split?.following as Block], MONDAY, FRIDAY).map((item) => item.dateKey)).toEqual([
      WEDNESDAY,
      THURSDAY,
      FRIDAY,
    ]);

    const counted = lunch({ recurrence: 'FREQ=DAILY;COUNT=5' });
    const countedSplit = splitSeriesForFollowing(counted, WEDNESDAY);
    expect(countedSplit?.before?.recurrence).toBe('FREQ=DAILY;COUNT=2');
    expect(countedSplit?.following.recurrence).toBe('FREQ=DAILY;COUNT=3');
    expect(expandBlocks([countedSplit?.following as Block], MONDAY, '2027-01-10')).toHaveLength(3);

    const first = splitSeriesForFollowing(block, MONDAY);
    expect(first?.before).toBeNull();
    expect(first?.following.recurrence).toBe(block.recurrence);
  });

  it('applies edits to one occurrence, this and following, or all instances', () => {
    const block = weekdayProtected();
    const occurrence = applyBlockEdit(block, WEDNESDAY, { title: 'Deep work (moved)' }, 'occurrence');
    expect(occurrence.save).toHaveLength(2);
    const series = occurrence.save.find((item) => item.id === block.id);
    const single = occurrence.save.find((item) => item.id !== block.id);
    expect(series?.recurrenceExceptions).toContain(WEDNESDAY);
    expect(single?.title).toBe('Deep work (moved)');
    expect(single?.recurrence).toBeNull();
    expect(new Date(single?.startTime ?? '').getHours()).toBe(9);

    const following = applyBlockEdit(block, WEDNESDAY, { title: 'Deep work v2' }, 'following');
    expect(following.save).toHaveLength(2);
    const before = following.save.find((item) => item.id === block.id);
    const after = following.save.find((item) => item.id !== block.id);
    expect(before?.recurrence).toBe('FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;COUNT=2');
    expect(before?.title).toBe('Deep work');
    expect(after?.title).toBe('Deep work v2');
    expect(expandBlocks([after as Block], MONDAY, FRIDAY).map((item) => item.dateKey)).toEqual([
      WEDNESDAY,
      THURSDAY,
      FRIDAY,
    ]);

    const all = applyBlockEdit(block, WEDNESDAY, { title: 'Deep work all' }, 'series');
    expect(all.save).toHaveLength(1);
    expect(all.save[0]?.id).toBe(block.id);
    expect(all.save[0]?.title).toBe('Deep work all');
    expect(all.save[0]?.recurrence).toBe(block.recurrence);
  });

  it('shifts the whole series when a time edit applies to all instances', () => {
    const block = weekdayProtected();
    const changes = {
      startTime: new Date(2026, 11, 23, 10, 0).toISOString(),
      endTime: new Date(2026, 11, 23, 12, 0).toISOString(),
    };
    const all = applyBlockEdit(block, WEDNESDAY, changes, 'series');
    const updated = all.save[0] as Block;
    expect(new Date(updated.startTime).getDate()).toBe(21);
    expect(new Date(updated.startTime).getHours()).toBe(10);
    expect(new Date(updated.endTime).getHours()).toBe(12);
    const occurrences = expandBlocks([updated], MONDAY, FRIDAY);
    expect(occurrences.every((item) => item.startMinutes === 10 * 60 && item.endMinutes === 12 * 60)).toBe(true);

    const following = applyBlockEdit(block, WEDNESDAY, changes, 'following');
    const after = following.save.find((item) => item.id !== block.id) as Block;
    expect(new Date(after.startTime).getHours()).toBe(10);
    expect(new Date(after.endTime).getHours()).toBe(12);
    const before = following.save.find((item) => item.id === block.id) as Block;
    expect(new Date(before.startTime).getHours()).toBe(9);
  });

  it('applies independent start and end changes to all instances', () => {
    const block = weekdayProtected();
    const endOnly = applyBlockEdit(
      block,
      WEDNESDAY,
      {
        startTime: new Date(2026, 11, 23, 9, 0).toISOString(),
        endTime: new Date(2026, 11, 23, 12, 0).toISOString(),
      },
      'series',
    ).save[0] as Block;
    expect(new Date(endOnly.startTime).getHours()).toBe(9);
    expect(new Date(endOnly.endTime).getHours()).toBe(12);

    const shorter = applyBlockEdit(
      block,
      WEDNESDAY,
      {
        startTime: new Date(2026, 11, 23, 10, 0).toISOString(),
        endTime: new Date(2026, 11, 23, 11, 0).toISOString(),
      },
      'series',
    ).save[0] as Block;
    expect(new Date(shorter.startTime).getHours()).toBe(10);
    expect(new Date(shorter.endTime).getHours()).toBe(11);
    const occurrences = expandBlocks([shorter], MONDAY, FRIDAY);
    expect(occurrences.every((item) => item.startMinutes === 10 * 60 && item.endMinutes === 11 * 60)).toBe(true);
  });

  it('applies independent start and end resizes to all instances', () => {
    const block = weekdayProtected();
    const resizedEnd = applyBlockMove(
      block,
      WEDNESDAY,
      { dateKey: WEDNESDAY, startMinutes: 9 * 60, endMinutes: 12 * 60 },
      'series',
    ).save[0] as Block;
    expect(new Date(resizedEnd.startTime).getHours()).toBe(9);
    expect(new Date(resizedEnd.endTime).getHours()).toBe(12);

    const resizedStart = applyBlockMove(
      block,
      WEDNESDAY,
      { dateKey: WEDNESDAY, startMinutes: 8 * 60, endMinutes: 11 * 60 },
      'series',
    ).save[0] as Block;
    expect(new Date(resizedStart.startTime).getHours()).toBe(8);
    expect(new Date(resizedStart.endTime).getHours()).toBe(11);
  });

  it('keeps earlier occurrences when an all-day series becomes timed for all instances', () => {
    const allDay = blockToAllDay(weekdayProtected(), MONDAY);
    const timed = applyBlockEdit(
      allDay,
      WEDNESDAY,
      {
        isAllDay: false,
        startTime: new Date(2026, 11, 23, 14, 0).toISOString(),
        endTime: new Date(2026, 11, 23, 15, 0).toISOString(),
      },
      'series',
    ).save[0] as Block;
    expect(timed.isAllDay).toBe(false);
    const occurrences = expandBlocks([timed], MONDAY, FRIDAY);
    expect(occurrences.map((item) => item.dateKey)).toEqual([MONDAY, TUESDAY, WEDNESDAY, THURSDAY, FRIDAY]);
    expect(occurrences.every((item) => item.startMinutes === 14 * 60 && item.endMinutes === 15 * 60)).toBe(true);
  });

  it('does not duplicate occurrences when this-and-following moves earlier', () => {
    const block = weekdayProtected();
    const moved = applyBlockMove(
      block,
      WEDNESDAY,
      { dateKey: TUESDAY, startMinutes: 10 * 60, endMinutes: 12 * 60 },
      'following',
    );
    const before = moved.save.find((item) => item.id === block.id) as Block;
    const after = moved.save.find((item) => item.id !== block.id) as Block;
    expect(before.recurrence).toBe('FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;COUNT=1');
    expect(expandBlocks([before], MONDAY, FRIDAY).map((item) => item.dateKey)).toEqual([MONDAY]);
    expect(expandBlocks([after], MONDAY, FRIDAY).map((item) => item.dateKey)).toEqual([
      TUESDAY,
      WEDNESDAY,
      THURSDAY,
      FRIDAY,
    ]);
  });

  it('converts only the moved occurrence or following part to all-day', () => {
    const block = weekdayProtected();
    const occurrence = applyBlockAllDayMove(block, WEDNESDAY, WEDNESDAY, 'occurrence');
    const series = occurrence.save.find((item) => item.id === block.id) as Block;
    const single = occurrence.save.find((item) => item.id !== block.id) as Block;
    expect(series.isAllDay).toBe(false);
    expect(series.recurrenceExceptions).toContain(WEDNESDAY);
    expect(single.isAllDay).toBe(true);
    expect(expandBlocks([series], MONDAY, FRIDAY).map((item) => item.dateKey)).toEqual([
      MONDAY,
      TUESDAY,
      THURSDAY,
      FRIDAY,
    ]);

    const following = applyBlockAllDayMove(block, WEDNESDAY, WEDNESDAY, 'following');
    const before = following.save.find((item) => item.id === block.id) as Block;
    const after = following.save.find((item) => item.id !== block.id) as Block;
    expect(before.isAllDay).toBe(false);
    expect(after.isAllDay).toBe(true);
    expect(expandBlocks([before], MONDAY, FRIDAY).map((item) => item.dateKey)).toEqual([MONDAY, TUESDAY]);

    const all = applyBlockAllDayMove(block, WEDNESDAY, THURSDAY, 'series');
    const updated = all.save[0] as Block;
    expect(updated.isAllDay).toBe(true);
    expect(new Date(updated.startTime).getDate()).toBe(22);
    expect(new Date(updated.endTime).getDate()).toBe(23);
  });

  it('moves this-and-following to dates that are not part of the recurrence', () => {
    const series = createBlock({
      title: 'Standup',
      dateKey: MONDAY,
      startMinutes: 9 * 60,
      endMinutes: 10 * 60,
      recurrence: 'FREQ=WEEKLY;BYDAY=MO,WE,FR',
    });
    const earlier = applyBlockMove(
      series,
      WEDNESDAY,
      { dateKey: TUESDAY, startMinutes: 10 * 60, endMinutes: 11 * 60 },
      'following',
    );
    const before = earlier.save.find((item) => item.id === series.id) as Block;
    const after = earlier.save.find((item) => item.id !== series.id) as Block;
    expect(expandBlocks([before], MONDAY, FRIDAY).map((item) => item.dateKey)).toEqual([MONDAY]);
    const earlierOccurrences = expandBlocks([after], MONDAY, FRIDAY);
    expect(earlierOccurrences.map((item) => item.dateKey)).toEqual([TUESDAY, WEDNESDAY, FRIDAY]);
    expect(earlierOccurrences.find((item) => item.dateKey === TUESDAY)?.startMinutes).toBe(10 * 60);

    const later = applyBlockMove(
      series,
      WEDNESDAY,
      { dateKey: '2026-12-26', startMinutes: 10 * 60, endMinutes: 11 * 60 },
      'following',
    );
    const beforeLater = later.save.find((item) => item.id === series.id) as Block;
    const afterLater = later.save.find((item) => item.id !== series.id) as Block;
    expect(expandBlocks([beforeLater], MONDAY, '2026-12-27').map((item) => item.dateKey)).toEqual([MONDAY]);
    const laterDates = expandBlocks([afterLater], MONDAY, '2026-12-31').map((item) => item.dateKey);
    expect(laterDates).toContain('2026-12-26');
    expect(laterDates).toContain('2026-12-28');
    expect(laterDates).not.toContain(WEDNESDAY);
  });

  it('moves recurring contained blocks once per occurrence without duplicating them', () => {
    const protectedBlock = weekdayProtected();
    const standup = createBlock({
      title: 'Standup',
      dateKey: MONDAY,
      startMinutes: 9 * 60 + 30,
      endMinutes: 10 * 60 + 30,
      recurrence: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR',
    });
    const blocks = [protectedBlock, standup];
    const mutation = applyContainedBlockMoves(
      blocks,
      protectedBlock,
      WEDNESDAY,
      { dateKey: WEDNESDAY, startMinutes: 10 * 60, endMinutes: 12 * 60 },
      'series',
    );
    const merged = mergeBlockMutations(mutation);
    const series = merged.save.find((item) => item.id === standup.id) as Block;
    expect(series.recurrenceExceptions).toEqual([]);
    expect(merged.save.filter((item) => item.title === 'Standup' && item.recurrence === null)).toHaveLength(0);
    const occurrences = expandBlocks([protectedBlock, series], MONDAY, FRIDAY).filter(
      (item) => item.block.title === 'Standup',
    );
    expect(occurrences).toHaveLength(5);
    expect(occurrences.every((item) => item.startMinutes === 10 * 60 + 30 && item.endMinutes === 11 * 60 + 30)).toBe(
      true,
    );

    const following = mergeBlockMutations(
      applyContainedBlockMoves(
        blocks,
        protectedBlock,
        WEDNESDAY,
        { dateKey: WEDNESDAY, startMinutes: 10 * 60, endMinutes: 12 * 60 },
        'following',
      ),
    );
    const followingOccurrences = expandBlocks(following.save, MONDAY, FRIDAY).filter(
      (item) => item.block.title === 'Standup',
    );
    expect(followingOccurrences.map((item) => [item.dateKey, item.startMinutes])).toEqual([
      [MONDAY, 9 * 60 + 30],
      [TUESDAY, 9 * 60 + 30],
      [WEDNESDAY, 10 * 60 + 30],
      [THURSDAY, 10 * 60 + 30],
      [FRIDAY, 10 * 60 + 30],
    ]);
    expect(
      applyContainedBlockMoves(
        blocks,
        protectedBlock,
        WEDNESDAY,
        { dateKey: WEDNESDAY, startMinutes: 9 * 60, endMinutes: 12 * 60 },
        'series',
      ),
    ).toEqual({ save: [], delete: [] });
  });

  it('does not duplicate a recurring contained block when following split has no earlier part', () => {
    const protectedBlock = weekdayProtected();
    const standup = createBlock({
      title: 'Standup',
      dateKey: WEDNESDAY,
      startMinutes: 9 * 60 + 30,
      endMinutes: 10 * 60 + 30,
      recurrence: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR',
    });
    const mutation = applyContainedBlockMoves(
      [protectedBlock, standup],
      protectedBlock,
      WEDNESDAY,
      { dateKey: WEDNESDAY, startMinutes: 10 * 60, endMinutes: 12 * 60 },
      'following',
    );
    expect(mutation.save).toHaveLength(1);
    expect(mutation.save[0]!.id).toBe(standup.id);
    expect(expandBlocks(mutation.save, MONDAY, FRIDAY).map((item) => [item.dateKey, item.startMinutes])).toEqual([
      [WEDNESDAY, 10 * 60 + 30],
      [THURSDAY, 10 * 60 + 30],
      [FRIDAY, 10 * 60 + 30],
    ]);
  });

  it('keeps a contained weekly series on its own weekday when a protected block shifts time following', () => {
    const protectedBlock = weekdayProtected();
    const thursdayStandup = createBlock({
      title: 'Thursday standup',
      dateKey: THURSDAY,
      startMinutes: 9 * 60 + 30,
      endMinutes: 10 * 60 + 30,
      recurrence: 'FREQ=WEEKLY;BYDAY=TH',
    });
    const mutation = applyContainedBlockMoves(
      [protectedBlock, thursdayStandup],
      protectedBlock,
      WEDNESDAY,
      { dateKey: WEDNESDAY, startMinutes: 10 * 60, endMinutes: 12 * 60 },
      'following',
    );
    const moved = mutation.save.find((item) => item.id === thursdayStandup.id) as Block;
    expect(moved).toBeDefined();
    expect(moved.recurrence).toBe('FREQ=WEEKLY;BYDAY=TH');
    expect(expandBlocks([moved], MONDAY, '2027-01-10').map((item) => [item.dateKey, item.startMinutes])).toEqual([
      [THURSDAY, 10 * 60 + 30],
      ['2026-12-31', 10 * 60 + 30],
      ['2027-01-07', 10 * 60 + 30],
    ]);

    const mondayStandup = createBlock({
      title: 'Monday standup',
      dateKey: MONDAY,
      startMinutes: 9 * 60 + 30,
      endMinutes: 10 * 60 + 30,
      recurrence: 'FREQ=WEEKLY;BYDAY=MO',
    });
    const mondayMutation = applyContainedBlockMoves(
      [protectedBlock, mondayStandup],
      protectedBlock,
      WEDNESDAY,
      { dateKey: WEDNESDAY, startMinutes: 10 * 60, endMinutes: 12 * 60 },
      'following',
    );
    const mondayMoved = mondayMutation.save.find((item) => item.id !== mondayStandup.id) as Block;
    expect(mondayMoved).toBeDefined();
    expect(mondayMoved.recurrence).toBe('FREQ=WEEKLY;BYDAY=MO');
    expect(
      expandBlocks(mondayMutation.save, MONDAY, '2027-01-11').map((item) => [item.dateKey, item.startMinutes]),
    ).toEqual([
      [MONDAY, 9 * 60 + 30],
      ['2026-12-28', 10 * 60 + 30],
      ['2027-01-04', 10 * 60 + 30],
      ['2027-01-11', 10 * 60 + 30],
    ]);
  });

  it('moves a contained weekly series to the shifted weekday when a protected block moves following', () => {
    const protectedBlock = weekdayProtected();
    const thursdayStandup = createBlock({
      title: 'Thursday standup',
      dateKey: THURSDAY,
      startMinutes: 9 * 60 + 30,
      endMinutes: 10 * 60 + 30,
      recurrence: 'FREQ=WEEKLY;BYDAY=TH',
    });
    const mutation = applyContainedBlockMoves(
      [protectedBlock, thursdayStandup],
      protectedBlock,
      WEDNESDAY,
      { dateKey: THURSDAY, startMinutes: 9 * 60, endMinutes: 11 * 60 },
      'following',
    );
    const moved = mutation.save.find((item) => item.id === thursdayStandup.id) as Block;
    expect(moved).toBeDefined();
    expect(moved.recurrence).toBe('FREQ=WEEKLY;BYDAY=FR');
    expect(expandBlocks([moved], MONDAY, '2027-01-10').map((item) => [item.dateKey, item.startMinutes])).toEqual([
      [FRIDAY, 9 * 60 + 30],
      ['2027-01-01', 9 * 60 + 30],
      ['2027-01-08', 9 * 60 + 30],
    ]);
  });

  it('keeps non-contained weekdays when a protected block shifts time following', () => {
    const protectedBlock = weekdayProtected();
    const study = createBlock({
      title: 'Study',
      dateKey: MONDAY,
      startMinutes: 9 * 60 + 30,
      endMinutes: 10 * 60 + 30,
      recurrence: 'FREQ=WEEKLY;BYDAY=MO,TH,SA',
    });
    const mutation = applyContainedBlockMoves(
      [protectedBlock, study],
      protectedBlock,
      WEDNESDAY,
      { dateKey: WEDNESDAY, startMinutes: 10 * 60, endMinutes: 12 * 60 },
      'following',
    );
    const moved = mutation.save.find((item) => item.id !== study.id) as Block;
    expect(moved).toBeDefined();
    expect(moved.recurrence).toBe('FREQ=WEEKLY;BYDAY=MO,TH,SA');
    const occurrences = expandBlocks(mutation.save, MONDAY, '2027-01-10').filter(
      (item) => item.block.title === 'Study',
    );
    expect(occurrences.map((item) => [item.dateKey, item.startMinutes])).toEqual([
      [MONDAY, 9 * 60 + 30],
      [THURSDAY, 10 * 60 + 30],
      ['2026-12-26', 10 * 60 + 30],
      ['2026-12-28', 10 * 60 + 30],
      ['2026-12-31', 10 * 60 + 30],
      ['2027-01-02', 10 * 60 + 30],
      ['2027-01-04', 10 * 60 + 30],
      ['2027-01-07', 10 * 60 + 30],
      ['2027-01-09', 10 * 60 + 30],
    ]);
  });

  it('keeps deleted Saturdays deleted when a contained series shifts following', () => {
    const protectedBlock = weekdayProtected();
    const study = createBlock({
      title: 'Study',
      dateKey: MONDAY,
      startMinutes: 9 * 60 + 30,
      endMinutes: 10 * 60 + 30,
      recurrence: 'FREQ=WEEKLY;BYDAY=MO,SA',
    });
    const withException: Block = { ...study, recurrenceExceptions: ['2027-01-02'] };
    const mutation = applyContainedBlockMoves(
      [protectedBlock, withException],
      protectedBlock,
      WEDNESDAY,
      { dateKey: THURSDAY, startMinutes: 9 * 60, endMinutes: 11 * 60 },
      'following',
    );
    const occurrences = expandBlocks(mutation.save, MONDAY, '2027-01-10').filter(
      (item) => item.block.title === 'Study',
    );
    expect(occurrences.map((item) => item.dateKey)).toEqual([
      MONDAY,
      '2026-12-26',
      '2026-12-29',
      '2027-01-05',
      '2027-01-09',
    ]);
  });

  it('does not add a premature shifted weekday before the first moved occurrence', () => {
    const protectedBlock = weekdayProtected();
    const series = createBlock({
      title: 'Tuesday Thursday',
      dateKey: TUESDAY,
      startMinutes: 9 * 60 + 30,
      endMinutes: 10 * 60 + 30,
      recurrence: 'FREQ=WEEKLY;BYDAY=TU,TH',
    });
    const mutation = applyContainedBlockMoves(
      [protectedBlock, series],
      protectedBlock,
      WEDNESDAY,
      { dateKey: '2026-12-26', startMinutes: 9 * 60, endMinutes: 11 * 60 },
      'following',
    );
    const occurrences = expandBlocks(mutation.save, MONDAY, '2027-01-10').filter(
      (item) => item.block.title === 'Tuesday Thursday',
    );
    expect(occurrences.map((item) => item.dateKey)).toEqual([
      TUESDAY,
      THURSDAY,
      '2026-12-31',
      '2027-01-01',
      '2027-01-07',
      '2027-01-08',
    ]);
  });

  it('keeps daily contained blocks on every weekday when a protected block moves following', () => {
    const protectedBlock = weekdayProtected();
    const daily = createBlock({
      title: 'Daily block',
      dateKey: MONDAY,
      startMinutes: 9 * 60 + 30,
      endMinutes: 10 * 60 + 30,
      recurrence: 'FREQ=DAILY',
    });
    const mutation = applyContainedBlockMoves(
      [protectedBlock, daily],
      protectedBlock,
      WEDNESDAY,
      { dateKey: THURSDAY, startMinutes: 9 * 60, endMinutes: 11 * 60 },
      'following',
    );
    const occurrences = expandBlocks(mutation.save, MONDAY, '2027-01-10').filter(
      (item) => item.block.title === 'Daily block',
    );
    const dates = occurrences.map((item) => item.dateKey);
    expect(dates).toContain('2026-12-28');
    expect(dates).toContain('2027-01-04');
    expect(dates).toHaveLength(20);
  });

  it('keeps the final occurrence of a counted contained series when following shifts', () => {
    const protectedBlock = weekdayProtected();
    const series = createBlock({
      title: 'Counted series',
      dateKey: TUESDAY,
      startMinutes: 9 * 60 + 30,
      endMinutes: 10 * 60 + 30,
      recurrence: 'FREQ=WEEKLY;BYDAY=TU,TH;COUNT=4',
    });
    const mutation = applyContainedBlockMoves(
      [protectedBlock, series],
      protectedBlock,
      WEDNESDAY,
      { dateKey: '2026-12-26', startMinutes: 9 * 60, endMinutes: 11 * 60 },
      'following',
    );
    const occurrences = expandBlocks(mutation.save, MONDAY, '2027-01-10').filter(
      (item) => item.block.title === 'Counted series',
    );
    expect(occurrences.map((item) => item.dateKey)).toEqual([
      TUESDAY,
      THURSDAY,
      '2026-12-31',
      '2027-01-01',
    ]);
  });

  it('keeps a moved daily occurrence when its target date was deleted', () => {
    const protectedBlock = weekdayProtected();
    const daily = createBlock({
      title: 'Daily block',
      dateKey: MONDAY,
      startMinutes: 9 * 60 + 30,
      endMinutes: 10 * 60 + 30,
      recurrence: 'FREQ=DAILY',
    });
    const withDeletedFriday: Block = { ...daily, recurrenceExceptions: [FRIDAY] };
    const mutation = applyContainedBlockMoves(
      [protectedBlock, withDeletedFriday],
      protectedBlock,
      WEDNESDAY,
      { dateKey: THURSDAY, startMinutes: 9 * 60, endMinutes: 11 * 60 },
      'following',
    );
    const occurrences = expandBlocks(mutation.save, MONDAY, '2027-01-03').filter(
      (item) => item.block.title === 'Daily block',
    );
    expect(occurrences.map((item) => item.dateKey)).toEqual([
      MONDAY,
      TUESDAY,
      THURSDAY,
      FRIDAY,
      '2026-12-26',
      '2026-12-27',
      '2026-12-28',
      '2026-12-29',
      '2026-12-30',
      '2026-12-31',
      '2027-01-01',
      '2027-01-02',
      '2027-01-03',
    ]);
  });

  it('keeps the remaining count of a counted daily contained series when following shifts', () => {
    const protectedBlock = weekdayProtected();
    const daily = createBlock({
      title: 'Daily block',
      dateKey: MONDAY,
      startMinutes: 9 * 60 + 30,
      endMinutes: 10 * 60 + 30,
      recurrence: 'FREQ=DAILY;COUNT=10',
    });
    const mutation = applyContainedBlockMoves(
      [protectedBlock, daily],
      protectedBlock,
      WEDNESDAY,
      { dateKey: THURSDAY, startMinutes: 9 * 60, endMinutes: 11 * 60 },
      'following',
    );
    const occurrences = expandBlocks(mutation.save, MONDAY, '2027-01-10').filter(
      (item) => item.block.title === 'Daily block',
    );
    expect(occurrences.map((item) => item.dateKey)).toEqual([
      MONDAY,
      TUESDAY,
      THURSDAY,
      FRIDAY,
      '2026-12-26',
      '2026-12-27',
      '2026-12-28',
      '2026-12-29',
      '2026-12-30',
      '2026-12-31',
    ]);
  });

  it('keeps every occurrence of a long counted weekly contained series when following shifts time', () => {
    const protectedBlock = weekdayProtected();
    const series = createBlock({
      title: 'Weekly series',
      dateKey: WEDNESDAY,
      startMinutes: 9 * 60 + 30,
      endMinutes: 10 * 60 + 30,
      recurrence: 'FREQ=WEEKLY;BYDAY=WE;COUNT=1000',
    });
    const mutation = applyContainedBlockMoves(
      [protectedBlock, series],
      protectedBlock,
      WEDNESDAY,
      { dateKey: WEDNESDAY, startMinutes: 10 * 60, endMinutes: 12 * 60 },
      'following',
    );
    const occurrences = expandBlocks(mutation.save, WEDNESDAY, addDays(WEDNESDAY, 7 * 1000)).filter(
      (item) => item.block.title === 'Weekly series',
    );
    expect(occurrences).toHaveLength(1000);
    expect(occurrences[0]?.dateKey).toBe(WEDNESDAY);
    expect(occurrences[999]?.dateKey).toBe(addDays(WEDNESDAY, 7 * 999));
    expect(occurrences.every((item) => item.startMinutes === 10 * 60 + 30)).toBe(true);
  });

  it('keeps every occurrence of a long counted weekly contained series when following moves across days', () => {
    const protectedBlock = weekdayProtected();
    const series = createBlock({
      title: 'Weekly series',
      dateKey: WEDNESDAY,
      startMinutes: 9 * 60 + 30,
      endMinutes: 10 * 60 + 30,
      recurrence: 'FREQ=WEEKLY;BYDAY=WE;COUNT=1000',
    });
    const mutation = applyContainedBlockMoves(
      [protectedBlock, series],
      protectedBlock,
      WEDNESDAY,
      { dateKey: THURSDAY, startMinutes: 9 * 60, endMinutes: 11 * 60 },
      'following',
    );
    const occurrences = expandBlocks(mutation.save, WEDNESDAY, addDays(THURSDAY, 7 * 1000)).filter(
      (item) => item.block.title === 'Weekly series',
    );
    expect(occurrences).toHaveLength(1000);
    expect(occurrences[0]?.dateKey).toBe(THURSDAY);
    expect(occurrences[999]?.dateKey).toBe(addDays(THURSDAY, 7 * 999));
  });

  it('keeps every occurrence of a large counted weekly contained series when following moves across days', () => {
    const protectedBlock = weekdayProtected();
    const series = createBlock({
      title: 'Large series',
      dateKey: WEDNESDAY,
      startMinutes: 9 * 60 + 30,
      endMinutes: 10 * 60 + 30,
      recurrence: 'FREQ=WEEKLY;BYDAY=WE;COUNT=500000',
    });
    const mutation = applyContainedBlockMoves(
      [protectedBlock, series],
      protectedBlock,
      WEDNESDAY,
      { dateKey: THURSDAY, startMinutes: 9 * 60, endMinutes: 11 * 60 },
      'following',
    );
    const moved = mutation.save.find((item) => item.title === 'Large series') as Block;
    expect(moved.recurrence).toBe('FREQ=WEEKLY;BYDAY=TH;COUNT=500000');
    expect(expandBlocks([moved], WEDNESDAY, '2027-01-15').map((item) => item.dateKey)).toEqual([
      THURSDAY,
      '2026-12-31',
      '2027-01-07',
      '2027-01-14',
    ]);
  });

  it('keeps every occurrence of a large counted weekly contained series when following shifts time', () => {
    const protectedBlock = weekdayProtected();
    const series = createBlock({
      title: 'Large series',
      dateKey: WEDNESDAY,
      startMinutes: 9 * 60 + 30,
      endMinutes: 10 * 60 + 30,
      recurrence: 'FREQ=WEEKLY;BYDAY=WE;COUNT=1000000',
    });
    const mutation = applyContainedBlockMoves(
      [protectedBlock, series],
      protectedBlock,
      WEDNESDAY,
      { dateKey: WEDNESDAY, startMinutes: 10 * 60, endMinutes: 12 * 60 },
      'following',
    );
    const moved = mutation.save.find((item) => item.title === 'Large series') as Block;
    expect(moved.recurrence).toBe('FREQ=WEEKLY;BYDAY=WE;COUNT=1000000');
    expect(new Date(moved.startTime).getHours()).toBe(10);
    expect(new Date(moved.startTime).getMinutes()).toBe(30);
  });

  it('keeps every occurrence of a large counted weekly contained series with an interval', () => {
    const protectedBlock = weekdayProtected();
    const series = createBlock({
      title: 'Yearly series',
      dateKey: WEDNESDAY,
      startMinutes: 9 * 60 + 30,
      endMinutes: 10 * 60 + 30,
      recurrence: 'FREQ=WEEKLY;INTERVAL=52;BYDAY=WE;COUNT=10000',
    });
    const mutation = applyContainedBlockMoves(
      [protectedBlock, series],
      protectedBlock,
      WEDNESDAY,
      { dateKey: THURSDAY, startMinutes: 9 * 60, endMinutes: 11 * 60 },
      'following',
    );
    const moved = mutation.save.find((item) => item.title === 'Yearly series') as Block;
    expect(moved.recurrence).toBe('FREQ=WEEKLY;INTERVAL=52;BYDAY=TH;COUNT=10000');
    expect(expandBlocks([moved], WEDNESDAY, addDays(THURSDAY, 365)).map((item) => item.dateKey)).toEqual([
      THURSDAY,
      addDays(THURSDAY, 364),
    ]);
  });

  it('keeps the remaining count and weekdays of a counted multi-weekday contained series when following collides weekdays', () => {
    const protectedBlock = weekdayProtected();
    const series = createBlock({
      title: 'Midweek series',
      dateKey: WEDNESDAY,
      startMinutes: 9 * 60 + 30,
      endMinutes: 10 * 60 + 30,
      recurrence: 'FREQ=WEEKLY;BYDAY=WE,TH,FR;COUNT=1000',
    });
    const mutation = applyContainedBlockMoves(
      [protectedBlock, series],
      protectedBlock,
      WEDNESDAY,
      { dateKey: THURSDAY, startMinutes: 9 * 60, endMinutes: 11 * 60 },
      'following',
    );
    const moved = mutation.save.filter((item) => item.title === 'Midweek series');
    expect(moved.map((item) => item.recurrence).sort()).toEqual([
      'FREQ=WEEKLY;BYDAY=FR;COUNT=333',
      'FREQ=WEEKLY;BYDAY=FR;COUNT=333',
      'FREQ=WEEKLY;BYDAY=TH;COUNT=334',
    ]);
    const occurrences = expandBlocks(moved, WEDNESDAY, addDays(THURSDAY, 7 * 334)).filter(
      (item) => item.block.title === 'Midweek series',
    );
    expect(occurrences).toHaveLength(1000);
    expect(occurrences.slice(0, 6).map((item) => item.dateKey)).toEqual([
      THURSDAY,
      FRIDAY,
      FRIDAY,
      addDays(THURSDAY, 7),
      addDays(FRIDAY, 7),
      addDays(FRIDAY, 7),
    ]);
    expect(occurrences[999]?.dateKey).toBe(addDays(THURSDAY, 7 * 333));
  });

  it('keeps the remaining count of a counted contained series when following merges two weekdays', () => {
    const protectedBlock = weekdayProtected();
    const series = createBlock({
      title: 'Thursday Friday series',
      dateKey: THURSDAY,
      startMinutes: 9 * 60 + 30,
      endMinutes: 10 * 60 + 30,
      recurrence: 'FREQ=WEEKLY;BYDAY=TH,FR;COUNT=1000',
    });
    const mutation = applyContainedBlockMoves(
      [protectedBlock, series],
      protectedBlock,
      WEDNESDAY,
      { dateKey: THURSDAY, startMinutes: 9 * 60, endMinutes: 11 * 60 },
      'following',
    );
    const moved = mutation.save.filter((item) => item.title === 'Thursday Friday series');
    expect(moved.map((item) => item.recurrence)).toEqual([
      'FREQ=WEEKLY;BYDAY=FR;COUNT=500',
      'FREQ=WEEKLY;BYDAY=FR;COUNT=500',
    ]);
    const occurrences = expandBlocks(moved, WEDNESDAY, addDays(FRIDAY, 7 * 500)).filter(
      (item) => item.block.title === 'Thursday Friday series',
    );
    expect(occurrences).toHaveLength(1000);
    expect(occurrences.slice(0, 4).map((item) => item.dateKey)).toEqual([
      FRIDAY,
      FRIDAY,
      addDays(FRIDAY, 7),
      addDays(FRIDAY, 7),
    ]);
    expect(occurrences[999]?.dateKey).toBe(addDays(FRIDAY, 7 * 499));
  });

  it('keeps every occurrence of an uncounted multi-weekday contained series when following collides weekdays', () => {
    const protectedBlock = weekdayProtected();
    const series = createBlock({
      title: 'Midweek series',
      dateKey: WEDNESDAY,
      startMinutes: 9 * 60 + 30,
      endMinutes: 10 * 60 + 30,
      recurrence: 'FREQ=WEEKLY;BYDAY=WE,TH,FR',
    });
    const mutation = applyContainedBlockMoves(
      [protectedBlock, series],
      protectedBlock,
      WEDNESDAY,
      { dateKey: THURSDAY, startMinutes: 9 * 60, endMinutes: 11 * 60 },
      'following',
    );
    const moved = mutation.save.filter((item) => item.title === 'Midweek series');
    expect(moved.map((item) => item.recurrence).sort()).toEqual([
      'FREQ=WEEKLY;BYDAY=FR',
      'FREQ=WEEKLY;BYDAY=FR',
      'FREQ=WEEKLY;BYDAY=TH',
    ]);
    const occurrences = expandBlocks(moved, WEDNESDAY, '2027-01-17').filter(
      (item) => item.block.title === 'Midweek series',
    );
    expect(occurrences.map((item) => item.dateKey)).toEqual([
      THURSDAY,
      FRIDAY,
      FRIDAY,
      addDays(THURSDAY, 7),
      addDays(FRIDAY, 7),
      addDays(FRIDAY, 7),
      addDays(THURSDAY, 14),
      addDays(FRIDAY, 14),
      addDays(FRIDAY, 14),
      addDays(THURSDAY, 21),
      addDays(FRIDAY, 21),
      addDays(FRIDAY, 21),
    ]);
  });

  it('keeps every occurrence of a counted multi-weekday contained series with an interval', () => {
    const protectedBlock = weekdayProtected();
    const series = createBlock({
      title: 'Yearly series',
      dateKey: WEDNESDAY,
      startMinutes: 9 * 60 + 30,
      endMinutes: 10 * 60 + 30,
      recurrence: 'FREQ=WEEKLY;INTERVAL=52;BYDAY=WE,TH;COUNT=10',
    });
    const mutation = applyContainedBlockMoves(
      [protectedBlock, series],
      protectedBlock,
      WEDNESDAY,
      { dateKey: THURSDAY, startMinutes: 9 * 60, endMinutes: 11 * 60 },
      'following',
    );
    const moved = mutation.save.filter((item) => item.title === 'Yearly series');
    expect(moved.map((item) => item.recurrence).sort()).toEqual([
      'FREQ=WEEKLY;INTERVAL=52;BYDAY=FR;COUNT=5',
      'FREQ=WEEKLY;INTERVAL=52;BYDAY=TH;COUNT=5',
    ]);
    const occurrences = expandBlocks(moved, WEDNESDAY, '2031-01-01').filter(
      (item) => item.block.title === 'Yearly series',
    );
    expect(occurrences.map((item) => item.dateKey)).toEqual([
      THURSDAY,
      FRIDAY,
      '2027-12-23',
      '2027-12-24',
      '2028-12-21',
      '2028-12-22',
      '2029-12-20',
      '2029-12-21',
      '2030-12-19',
      '2030-12-20',
    ]);
  });

  it('keeps a huge counted weekly series with an interval without overflowing the date range', () => {
    const protectedBlock = weekdayProtected();
    const series = createBlock({
      title: 'Huge yearly series',
      dateKey: WEDNESDAY,
      startMinutes: 9 * 60 + 30,
      endMinutes: 10 * 60 + 30,
      recurrence: 'FREQ=WEEKLY;INTERVAL=52;BYDAY=WE;COUNT=1000000',
    });
    const mutation = applyContainedBlockMoves(
      [protectedBlock, series],
      protectedBlock,
      WEDNESDAY,
      { dateKey: THURSDAY, startMinutes: 9 * 60, endMinutes: 11 * 60 },
      'following',
    );
    const moved = mutation.save.find((item) => item.title === 'Huge yearly series') as Block;
    expect(moved.recurrence).toBe('FREQ=WEEKLY;INTERVAL=52;BYDAY=TH;COUNT=1000000');
    expect(expandBlocks([moved], WEDNESDAY, addDays(THURSDAY, 365)).map((item) => item.dateKey)).toEqual([
      THURSDAY,
      addDays(THURSDAY, 364),
    ]);
  });

  it('keeps every occurrence of a counted multi-weekday contained series when the protected series ends', () => {
    const protectedBlock = weekdayProtected({ recurrence: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;COUNT=5' });
    const series = createBlock({
      title: 'Midweek series',
      dateKey: WEDNESDAY,
      startMinutes: 9 * 60 + 30,
      endMinutes: 10 * 60 + 30,
      recurrence: 'FREQ=WEEKLY;BYDAY=WE,TH,FR;COUNT=10',
    });
    const mutation = applyContainedBlockMoves(
      [protectedBlock, series],
      protectedBlock,
      WEDNESDAY,
      { dateKey: THURSDAY, startMinutes: 9 * 60, endMinutes: 11 * 60 },
      'following',
    );
    const moved = mutation.save.filter((item) => item.title === 'Midweek series');
    expect(moved.map((item) => item.recurrence).sort()).toEqual([
      'FREQ=WEEKLY;BYDAY=FR;COUNT=1',
      'FREQ=WEEKLY;BYDAY=FR;COUNT=3',
      'FREQ=WEEKLY;BYDAY=TH;COUNT=1',
      'FREQ=WEEKLY;BYDAY=TH;COUNT=2',
      'FREQ=WEEKLY;BYDAY=WE;COUNT=3',
    ]);
    const occurrences = expandBlocks(moved, WEDNESDAY, '2027-02-01').filter(
      (item) => item.block.title === 'Midweek series',
    );
    expect(occurrences.map((item) => item.dateKey)).toEqual([
      THURSDAY,
      FRIDAY,
      FRIDAY,
      '2026-12-30',
      '2026-12-31',
      '2027-01-01',
      '2027-01-06',
      '2027-01-07',
      '2027-01-08',
      '2027-01-13',
    ]);
  });

  it('keeps every occurrence of a counted multi-weekday contained series when the protected series skips a date', () => {
    const protectedBlock: Block = { ...weekdayProtected(), recurrenceExceptions: ['2026-12-30'] };
    const series = createBlock({
      title: 'Midweek series',
      dateKey: WEDNESDAY,
      startMinutes: 9 * 60 + 30,
      endMinutes: 10 * 60 + 30,
      recurrence: 'FREQ=WEEKLY;BYDAY=WE,TH,FR;COUNT=10',
    });
    const mutation = applyContainedBlockMoves(
      [protectedBlock, series],
      protectedBlock,
      WEDNESDAY,
      { dateKey: THURSDAY, startMinutes: 9 * 60, endMinutes: 11 * 60 },
      'following',
    );
    const moved = mutation.save.filter((item) => item.title === 'Midweek series');
    expect(moved.map((item) => item.recurrence).sort()).toEqual([
      'FREQ=WEEKLY;BYDAY=FR;COUNT=3',
      'FREQ=WEEKLY;BYDAY=FR;COUNT=3',
      'FREQ=WEEKLY;BYDAY=TH;COUNT=4',
      null,
    ]);
    const occurrences = expandBlocks(moved, WEDNESDAY, '2027-02-01').filter(
      (item) => item.block.title === 'Midweek series',
    );
    expect(occurrences.map((item) => item.dateKey)).toEqual([
      THURSDAY,
      FRIDAY,
      FRIDAY,
      '2026-12-30',
      '2027-01-01',
      '2027-01-01',
      '2027-01-07',
      '2027-01-08',
      '2027-01-08',
      '2027-01-14',
    ]);
  });

  it('keeps the remaining occurrences of a contained weekly series when the protected series ends', () => {
    const protectedBlock = weekdayProtected({ recurrence: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;COUNT=5' });
    const series = createBlock({
      title: 'Weekly series',
      dateKey: WEDNESDAY,
      startMinutes: 9 * 60 + 30,
      endMinutes: 10 * 60 + 30,
      recurrence: 'FREQ=WEEKLY;BYDAY=WE;COUNT=1000',
    });
    const mutation = applyContainedBlockMoves(
      [protectedBlock, series],
      protectedBlock,
      WEDNESDAY,
      { dateKey: THURSDAY, startMinutes: 9 * 60, endMinutes: 11 * 60 },
      'following',
    );
    const occurrences = expandBlocks(mutation.save, MONDAY, addDays(WEDNESDAY, 7 * 1000)).filter(
      (item) => item.block.title === 'Weekly series',
    );
    expect(occurrences).toHaveLength(1000);
    expect(occurrences[0]?.dateKey).toBe(THURSDAY);
    expect(occurrences[1]?.dateKey).toBe(addDays(WEDNESDAY, 7));
    expect(occurrences[999]?.dateKey).toBe(addDays(WEDNESDAY, 7 * 999));
  });

  it('keeps the original weekday of an uncounted contained series after the protected series ends', () => {
    const protectedBlock = weekdayProtected({ recurrence: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;COUNT=5' });
    const series = createBlock({
      title: 'Weekly series',
      dateKey: WEDNESDAY,
      startMinutes: 9 * 60 + 30,
      endMinutes: 10 * 60 + 30,
      recurrence: 'FREQ=WEEKLY;BYDAY=WE',
    });
    const mutation = applyContainedBlockMoves(
      [protectedBlock, series],
      protectedBlock,
      WEDNESDAY,
      { dateKey: THURSDAY, startMinutes: 9 * 60, endMinutes: 11 * 60 },
      'following',
    );
    const occurrences = expandBlocks(mutation.save, MONDAY, '2027-01-31').filter(
      (item) => item.block.title === 'Weekly series',
    );
    expect(occurrences.map((item) => item.dateKey)).toEqual([
      THURSDAY,
      addDays(WEDNESDAY, 7),
      addDays(WEDNESDAY, 14),
      addDays(WEDNESDAY, 21),
      addDays(WEDNESDAY, 28),
      addDays(WEDNESDAY, 35),
    ]);
  });

  it('keeps a contained weekly occurrence on its original weekday when the protected series skips that date', () => {
    const protectedBlock: Block = { ...weekdayProtected(), recurrenceExceptions: ['2026-12-30'] };
    const series = createBlock({
      title: 'Weekly series',
      dateKey: WEDNESDAY,
      startMinutes: 9 * 60 + 30,
      endMinutes: 10 * 60 + 30,
      recurrence: 'FREQ=WEEKLY;BYDAY=WE;COUNT=10',
    });
    const mutation = applyContainedBlockMoves(
      [protectedBlock, series],
      protectedBlock,
      WEDNESDAY,
      { dateKey: THURSDAY, startMinutes: 9 * 60, endMinutes: 11 * 60 },
      'following',
    );
    const occurrences = expandBlocks(mutation.save, MONDAY, '2027-03-10').filter(
      (item) => item.block.title === 'Weekly series',
    );
    expect(occurrences.map((item) => item.dateKey)).toEqual([
      THURSDAY,
      '2026-12-30',
      '2027-01-07',
      '2027-01-14',
      '2027-01-21',
      '2027-01-28',
      '2027-02-04',
      '2027-02-11',
      '2027-02-18',
      '2027-02-25',
    ]);
  });

  it('keeps the remaining count of a counted daily contained series when following moves two days', () => {
    const protectedBlock = weekdayProtected();
    const daily = createBlock({
      title: 'Daily block',
      dateKey: MONDAY,
      startMinutes: 9 * 60 + 30,
      endMinutes: 10 * 60 + 30,
      recurrence: 'FREQ=DAILY;COUNT=10',
    });
    const mutation = applyContainedBlockMoves(
      [protectedBlock, daily],
      protectedBlock,
      WEDNESDAY,
      { dateKey: FRIDAY, startMinutes: 9 * 60, endMinutes: 11 * 60 },
      'following',
    );
    const occurrences = expandBlocks(mutation.save, MONDAY, '2027-01-10').filter(
      (item) => item.block.title === 'Daily block',
    );
    expect(occurrences.map((item) => item.dateKey)).toEqual([
      MONDAY,
      TUESDAY,
      THURSDAY,
      FRIDAY,
      '2026-12-26',
      '2026-12-27',
      '2026-12-28',
      '2026-12-29',
      '2026-12-30',
      '2026-12-31',
    ]);
  });

  it('keeps counted daily contained series with deleted occurrences from adding extra occurrences', () => {
    const protectedBlock = weekdayProtected();
    const withFridayDeleted: Block = {
      ...createBlock({
        title: 'Daily block',
        dateKey: MONDAY,
        startMinutes: 9 * 60 + 30,
        endMinutes: 10 * 60 + 30,
        recurrence: 'FREQ=DAILY;COUNT=10',
      }),
      recurrenceExceptions: [FRIDAY],
    };
    const fridayMutation = applyContainedBlockMoves(
      [protectedBlock, withFridayDeleted],
      protectedBlock,
      WEDNESDAY,
      { dateKey: THURSDAY, startMinutes: 9 * 60, endMinutes: 11 * 60 },
      'following',
    );
    expect(
      expandBlocks(fridayMutation.save, MONDAY, '2027-01-10')
        .filter((item) => item.block.title === 'Daily block')
        .map((item) => item.dateKey),
    ).toEqual([
      MONDAY,
      TUESDAY,
      THURSDAY,
      FRIDAY,
      '2026-12-26',
      '2026-12-27',
      '2026-12-28',
      '2026-12-29',
      '2026-12-30',
    ]);

    const withSplitDeleted: Block = {
      ...createBlock({
        title: 'Daily block',
        dateKey: MONDAY,
        startMinutes: 9 * 60 + 30,
        endMinutes: 10 * 60 + 30,
        recurrence: 'FREQ=DAILY;COUNT=10',
      }),
      recurrenceExceptions: [WEDNESDAY],
    };
    const splitMutation = applyContainedBlockMoves(
      [protectedBlock, withSplitDeleted],
      protectedBlock,
      WEDNESDAY,
      { dateKey: THURSDAY, startMinutes: 9 * 60, endMinutes: 11 * 60 },
      'following',
    );
    expect(
      expandBlocks(splitMutation.save, MONDAY, '2027-01-10')
        .filter((item) => item.block.title === 'Daily block')
        .map((item) => item.dateKey),
    ).toEqual([
      MONDAY,
      TUESDAY,
      FRIDAY,
      '2026-12-26',
      '2026-12-27',
      '2026-12-28',
      '2026-12-29',
      '2026-12-30',
      '2026-12-31',
    ]);

    const withLaterRemainingDeleted: Block = {
      ...createBlock({
        title: 'Daily block',
        dateKey: MONDAY,
        startMinutes: 9 * 60 + 30,
        endMinutes: 10 * 60 + 30,
        recurrence: 'FREQ=DAILY;COUNT=10',
      }),
      recurrenceExceptions: [
        THURSDAY,
        FRIDAY,
        '2026-12-26',
        '2026-12-27',
        '2026-12-28',
        '2026-12-29',
        '2026-12-30',
      ],
    };
    const laterDeletedMutation = applyContainedBlockMoves(
      [protectedBlock, withLaterRemainingDeleted],
      protectedBlock,
      WEDNESDAY,
      { dateKey: THURSDAY, startMinutes: 9 * 60, endMinutes: 11 * 60 },
      'following',
    );
    expect(
      expandBlocks(laterDeletedMutation.save, MONDAY, '2027-01-10')
        .filter((item) => item.block.title === 'Daily block')
        .map((item) => item.dateKey),
    ).toEqual([MONDAY, TUESDAY, THURSDAY]);

    const withAllRemainingDeleted: Block = {
      ...createBlock({
        title: 'Daily block',
        dateKey: MONDAY,
        startMinutes: 9 * 60 + 30,
        endMinutes: 10 * 60 + 30,
        recurrence: 'FREQ=DAILY;COUNT=10',
      }),
      recurrenceExceptions: [
        WEDNESDAY,
        THURSDAY,
        FRIDAY,
        '2026-12-26',
        '2026-12-27',
        '2026-12-28',
        '2026-12-29',
        '2026-12-30',
      ],
    };
    const allDeletedMutation = applyContainedBlockMoves(
      [protectedBlock, withAllRemainingDeleted],
      protectedBlock,
      WEDNESDAY,
      { dateKey: THURSDAY, startMinutes: 9 * 60, endMinutes: 11 * 60 },
      'following',
    );
    expect(
      expandBlocks(allDeletedMutation.save.length > 0 ? allDeletedMutation.save : [withAllRemainingDeleted], MONDAY, '2027-01-10')
        .filter((item) => item.block.title === 'Daily block')
        .map((item) => item.dateKey),
    ).toEqual([MONDAY, TUESDAY]);
  });

  it('keeps counted weekly contained series with deleted occurrences from adding extra occurrences', () => {
    const protectedBlock = weekdayProtected();
    const withSplitDeleted: Block = {
      ...createBlock({
        title: 'Weekly series',
        dateKey: WEDNESDAY,
        startMinutes: 9 * 60 + 30,
        endMinutes: 10 * 60 + 30,
        recurrence: 'FREQ=WEEKLY;COUNT=10',
      }),
      recurrenceExceptions: [WEDNESDAY],
    };
    const splitMutation = applyContainedBlockMoves(
      [protectedBlock, withSplitDeleted],
      protectedBlock,
      WEDNESDAY,
      { dateKey: THURSDAY, startMinutes: 9 * 60, endMinutes: 11 * 60 },
      'following',
    );
    expect(
      expandBlocks(splitMutation.save, MONDAY, '2027-03-10')
        .filter((item) => item.block.title === 'Weekly series')
        .map((item) => item.dateKey),
    ).toEqual([
      addDays(THURSDAY, 7),
      addDays(THURSDAY, 14),
      addDays(THURSDAY, 21),
      addDays(THURSDAY, 28),
      addDays(THURSDAY, 35),
      addDays(THURSDAY, 42),
      addDays(THURSDAY, 49),
      addDays(THURSDAY, 56),
      addDays(THURSDAY, 63),
    ]);

    const withLaterDeleted: Block = {
      ...createBlock({
        title: 'Weekly series',
        dateKey: WEDNESDAY,
        startMinutes: 9 * 60 + 30,
        endMinutes: 10 * 60 + 30,
        recurrence: 'FREQ=WEEKLY;BYDAY=WE;COUNT=10',
      }),
      recurrenceExceptions: Array.from({ length: 9 }, (_, index) => addDays(WEDNESDAY, (index + 1) * 7)),
    };
    const laterDeletedMutation = applyContainedBlockMoves(
      [protectedBlock, withLaterDeleted],
      protectedBlock,
      WEDNESDAY,
      { dateKey: THURSDAY, startMinutes: 9 * 60, endMinutes: 11 * 60 },
      'following',
    );
    expect(
      expandBlocks(laterDeletedMutation.save, MONDAY, '2027-03-10')
        .filter((item) => item.block.title === 'Weekly series')
        .map((item) => item.dateKey),
    ).toEqual([THURSDAY]);

    const allDeleted: Block = {
      ...createBlock({
        title: 'Weekly series',
        dateKey: WEDNESDAY,
        startMinutes: 9 * 60 + 30,
        endMinutes: 10 * 60 + 30,
        recurrence: 'FREQ=WEEKLY;BYDAY=WE;COUNT=10',
      }),
      recurrenceExceptions: Array.from({ length: 10 }, (_, index) => addDays(WEDNESDAY, index * 7)),
    };
    const allDeletedMutation = applyContainedBlockMoves(
      [protectedBlock, allDeleted],
      protectedBlock,
      WEDNESDAY,
      { dateKey: THURSDAY, startMinutes: 9 * 60, endMinutes: 11 * 60 },
      'following',
    );
    expect(allDeletedMutation.save.filter((item) => item.title === 'Weekly series')).toEqual([]);
    expect(
      expandBlocks(allDeletedMutation.save.length > 0 ? allDeletedMutation.save : [allDeleted], MONDAY, '2027-03-10')
        .filter((item) => item.block.title === 'Weekly series'),
    ).toEqual([]);
  });

  it('keeps the remaining count of a counted daily contained series when a biweekly protected series moves following', () => {
    const protectedBlock = weekdayProtected({ recurrence: 'FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TU,WE,TH,FR' });
    const daily: Block = {
      ...createBlock({
        title: 'Daily block',
        dateKey: MONDAY,
        startMinutes: 9 * 60 + 30,
        endMinutes: 10 * 60 + 30,
        recurrence: 'FREQ=DAILY;COUNT=10',
      }),
      recurrenceExceptions: [WEDNESDAY],
    };
    const mutation = applyContainedBlockMoves(
      [protectedBlock, daily],
      protectedBlock,
      WEDNESDAY,
      { dateKey: THURSDAY, startMinutes: 9 * 60, endMinutes: 11 * 60 },
      'following',
    );
    const moved = mutation.save.filter((item) => item.title === 'Daily block');
    expect(moved.map((item) => item.recurrence).sort()).toEqual(['FREQ=DAILY;COUNT=2', 'FREQ=DAILY;COUNT=7']);
    const occurrences = expandBlocks(mutation.save, MONDAY, '2027-01-10').filter(
      (item) => item.block.title === 'Daily block',
    );
    expect(occurrences.map((item) => item.dateKey)).toEqual([
      MONDAY,
      TUESDAY,
      '2026-12-25',
      '2026-12-26',
      '2026-12-27',
      '2026-12-28',
      '2026-12-29',
      '2026-12-30',
      '2026-12-31',
    ]);
  });

  it('keeps the remaining count of a counted daily contained series when a biweekly protected series skips the split date', () => {
    const protectedBlock = weekdayProtected({ recurrence: 'FREQ=WEEKLY;INTERVAL=2;BYDAY=WE,TH' });
    const daily: Block = {
      ...createBlock({
        title: 'Daily block',
        dateKey: MONDAY,
        startMinutes: 9 * 60 + 30,
        endMinutes: 10 * 60 + 30,
        recurrence: 'FREQ=DAILY;COUNT=20',
      }),
      recurrenceExceptions: [WEDNESDAY],
    };
    const mutation = applyContainedBlockMoves(
      [protectedBlock, daily],
      protectedBlock,
      WEDNESDAY,
      { dateKey: THURSDAY, startMinutes: 9 * 60, endMinutes: 11 * 60 },
      'following',
    );
    const moved = mutation.save.filter((item) => item.title === 'Daily block');
    expect(moved.map((item) => item.recurrence).sort()).toEqual(['FREQ=DAILY;COUNT=17', 'FREQ=DAILY;COUNT=2']);
    const occurrences = expandBlocks(mutation.save, MONDAY, '2027-02-01').filter(
      (item) => item.block.title === 'Daily block',
    );
    expect(occurrences).toHaveLength(19);
    expect(occurrences[0]?.dateKey).toBe(MONDAY);
    expect(occurrences[1]?.dateKey).toBe(TUESDAY);
    expect(occurrences[2]?.dateKey).toBe(THURSDAY);
    expect(occurrences[18]?.dateKey).toBe('2027-01-09');
  });

  it('keeps every occurrence of a weekly interval contained series when following shifts time', () => {
    const protectedBlock = weekdayProtected();
    const series = createBlock({
      title: 'Biweekly series',
      dateKey: WEDNESDAY,
      startMinutes: 9 * 60 + 30,
      endMinutes: 10 * 60 + 30,
      recurrence: 'FREQ=WEEKLY;INTERVAL=2;BYDAY=WE;COUNT=10',
    });
    const mutation = applyContainedBlockMoves(
      [protectedBlock, series],
      protectedBlock,
      '2027-01-07',
      { dateKey: '2027-01-07', startMinutes: 9 * 60 + 30, endMinutes: 11 * 60 + 30 },
      'following',
    );
    const moved = mutation.save.filter((item) => item.title === 'Biweekly series');
    expect(moved.map((item) => item.recurrence).sort()).toEqual([
      'FREQ=WEEKLY;INTERVAL=2;BYDAY=WE;COUNT=2',
      'FREQ=WEEKLY;INTERVAL=2;BYDAY=WE;COUNT=8',
    ]);
    const occurrences = expandBlocks(mutation.save, WEDNESDAY, '2027-05-10').filter(
      (item) => item.block.title === 'Biweekly series',
    );
    expect(occurrences.map((item) => item.dateKey)).toEqual([
      WEDNESDAY,
      '2027-01-06',
      '2027-01-20',
      '2027-02-03',
      '2027-02-17',
      '2027-03-03',
      '2027-03-17',
      '2027-03-31',
      '2027-04-14',
      '2027-04-28',
    ]);
    expect(occurrences.slice(2).every((item) => item.startMinutes === 10 * 60)).toBe(true);

    const uncounted = createBlock({
      title: 'Uncounted biweekly series',
      dateKey: WEDNESDAY,
      startMinutes: 9 * 60 + 30,
      endMinutes: 10 * 60 + 30,
      recurrence: 'FREQ=WEEKLY;INTERVAL=2;BYDAY=WE',
    });
    const uncountedMutation = applyContainedBlockMoves(
      [protectedBlock, uncounted],
      protectedBlock,
      '2027-01-07',
      { dateKey: '2027-01-07', startMinutes: 9 * 60 + 30, endMinutes: 11 * 60 + 30 },
      'following',
    );
    const uncountedDates = expandBlocks(uncountedMutation.save, WEDNESDAY, '2027-03-10')
      .filter((item) => item.block.title === 'Uncounted biweekly series')
      .map((item) => item.dateKey);
    expect(uncountedDates).toEqual([
      WEDNESDAY,
      '2027-01-06',
      '2027-01-20',
      '2027-02-03',
      '2027-02-17',
      '2027-03-03',
    ]);
  });

  it('matches a brute-force mapping for random weekly and daily contained series', () => {
    const rand = (() => {
      let state = 20261228;
      return () => {
        state = (state * 1664525 + 1013904223) >>> 0;
        return state / 0x100000000;
      };
    })();
    const pick = <T,>(items: readonly T[]): T => items[Math.floor(rand() * items.length)]!;
    const randomDate = (start: DateKey, spanDays: number): DateKey =>
      addDays(start, Math.floor(rand() * spanDays));
    const weekdays = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'] as const;
    const makeProtected = (): Block => {
      const isDaily = rand() < 0.3;
      const start = randomDate('2026-11-15', 40);
      let recurrence: string;
      if (isDaily) {
        recurrence = 'FREQ=DAILY';
      } else {
        const count = 1 + Math.floor(rand() * 5);
        const days = new Set<string>();
        while (days.size < count) days.add(pick(weekdays));
        recurrence = `FREQ=WEEKLY;BYDAY=${[...days].join(',')}`;
      }
      if (rand() < 0.4) recurrence += `;COUNT=${3 + Math.floor(rand() * 20)}`;
      const base = createBlock({
        title: 'Protected',
        dateKey: start,
        startMinutes: 9 * 60,
        endMinutes: 11 * 60,
        type: 'protected',
        recurrence,
      });
      const occurrences = expandBlocks([base], start, addDays(start, 400)).map((item) => item.dateKey);
      const exceptions: DateKey[] = [];
      const exceptionCount = Math.floor(rand() * 3);
      for (let i = 0; i < exceptionCount && occurrences.length > 0; i += 1) {
        const date = pick(occurrences);
        if (!exceptions.includes(date)) exceptions.push(date);
      }
      return { ...base, recurrenceExceptions: exceptions };
    };
    const makeContained = (): Block => {
      const isDaily = rand() < 0.4;
      const start = randomDate('2026-11-10', 50);
      let recurrence: string;
      if (isDaily) {
        recurrence = 'FREQ=DAILY';
      } else {
        const interval = 1 + Math.floor(rand() * 3);
        const count = 1 + Math.floor(rand() * 3);
        const days = new Set<string>();
        while (days.size < count) days.add(pick(weekdays));
        recurrence = `FREQ=WEEKLY;${interval > 1 ? `INTERVAL=${interval};` : ''}BYDAY=${[...days].join(',')}`;
      }
      if (rand() < 0.5) recurrence += `;COUNT=${5 + Math.floor(rand() * 35)}`;
      const base = createBlock({
        title: 'Contained',
        dateKey: start,
        startMinutes: 9 * 60 + 30,
        endMinutes: 10 * 60 + 30,
        recurrence,
      });
      const occurrences = expandBlocks([base], start, addDays(start, 500)).map((item) => item.dateKey);
      const exceptions: DateKey[] = [];
      const exceptionCount = Math.floor(rand() * 3);
      for (let i = 0; i < exceptionCount && occurrences.length > 0; i += 1) {
        const date = pick(occurrences);
        if (!exceptions.includes(date)) exceptions.push(date);
      }
      return { ...base, recurrenceExceptions: exceptions };
    };
    const resultingBlocks = (original: Block[], mutation: { save: Block[]; delete: readonly string[] }): Block[] => {
      const map = new Map(original.map((block) => [block.id, block]));
      for (const id of mutation.delete) map.delete(id as Block['id']);
      for (const block of mutation.save) map.set(block.id, block);
      return [...map.values()];
    };
    let checked = 0;
    for (let caseIndex = 0; caseIndex < 80; caseIndex += 1) {
      const protectedBlock = makeProtected();
      const contained = makeContained();
      const protectedDates = expandBlocks([protectedBlock], '2026-11-01', '2028-12-01').map((item) => item.dateKey);
      const candidates = protectedDates.filter((date) => date >= '2026-12-15' && date <= '2027-01-15');
      if (candidates.length === 0) continue;
      const splitDate = pick(candidates);
      const deltaDays = Math.floor(rand() * 15);
      const targetDate = addDays(splitDate, deltaDays);
      const targetStartMinutes = rand() < 0.5 ? 9 * 60 : 10 * 60;
      const target = {
        dateKey: targetDate,
        startMinutes: targetStartMinutes,
        endMinutes: targetStartMinutes + 120,
      };
      const movedProtectedMutation = applyBlockMove(protectedBlock, splitDate, target, 'following');
      const movedProtected = movedProtectedMutation.save.find((item) => item.id !== protectedBlock.id);
      if (!movedProtected) continue;
      const horizon = addDays(targetDate, 600);
      const compareEnd = addDays(horizon, 10);
      const movedDates = new Set(
        expandBlocks([movedProtected], targetDate, addDays(compareEnd, deltaDays)).map((item) => item.dateKey),
      );
      const protectedSet = new Set(protectedDates);
      const protectedExceptions = new Set(protectedBlock.recurrenceExceptions);
      const containedDates = expandBlocks([contained], '2026-11-01', compareEnd).map((item) => item.dateKey);
      const before = containedDates.filter((date) => date < splitDate);
      const remaining = containedDates.filter((date) => date >= splitDate);
      if (remaining.length === 0) continue;
      const mapped = remaining.map((date) => {
        const affected =
          protectedSet.has(date) &&
          date >= splitDate &&
          !protectedExceptions.has(date) &&
          movedDates.has(addDays(date, deltaDays));
        return affected ? addDays(date, deltaDays) : date;
      });
      const expected = [...before, ...mapped].filter((date) => date <= compareEnd).sort();
      const mutation = applyContainedBlockMoves([protectedBlock, contained], protectedBlock, splitDate, target, 'following');
      const result = resultingBlocks([protectedBlock, contained], mutation);
      const actual = expandBlocks(result, '2026-11-01', compareEnd)
        .filter((item) => item.block.title === 'Contained')
        .map((item) => item.dateKey)
        .sort();
      const containedRule = contained.recurrence ?? '';
      const isCounted = containedRule.includes('COUNT=');
      const isWeekly = containedRule.startsWith('FREQ=WEEKLY');
      const isDaily = containedRule.startsWith('FREQ=DAILY');
      const hasCollision = new Set(mapped).size !== mapped.length;
      const expectedDistinct = [...new Set(expected)].sort();
      const checkExact = (!hasCollision || isWeekly) && !(isDaily && isCounted && deltaDays > 0);
      checked += 1;
      if (checkExact) {
        expect(actual, `case ${caseIndex}`).toEqual(expected);
      } else if (isDaily && !isCounted) {
        const actualSet = new Set(actual);
        expect(expectedDistinct.filter((date) => !actualSet.has(date)), `case ${caseIndex}`).toEqual([]);
        expect(actual.filter((date) => date < splitDate), `case ${caseIndex}`).toEqual(before);
        const allowedGaps = new Set<string>();
        for (const date of contained.recurrenceExceptions) {
          if (date < splitDate) continue;
          const affected =
            protectedSet.has(date) &&
            date >= splitDate &&
            !protectedExceptions.has(date) &&
            movedDates.has(addDays(date, deltaDays));
          allowedGaps.add(affected ? addDays(date, deltaDays) : date);
        }
        for (const date of protectedBlock.recurrenceExceptions) {
          if (date >= splitDate) allowedGaps.add(addDays(date, deltaDays));
        }
        const following = actual.filter((date) => date >= splitDate);
        if (following.length > 0) {
          const gaps: string[] = [];
          for (let date = following[0]!; date <= following[following.length - 1]!; date = addDays(date, 1)) {
            if (!actualSet.has(date) && !allowedGaps.has(date)) gaps.push(date);
          }
          expect(gaps, `case ${caseIndex}`).toEqual([]);
        }
      } else {
        expect(actual.length, `case ${caseIndex}`).toBe(expected.length);
        expect(actual.filter((date) => date < splitDate), `case ${caseIndex}`).toEqual(before);
      }
    }
    expect(checked).toBeGreaterThan(40);
  }, 30_000);

  it('moves contained blocks near the dragged occurrence when an old protected series shifts', () => {
    const protectedBlock = createBlock({
      title: 'Deep work',
      dateKey: '2024-01-01',
      startMinutes: 9 * 60,
      endMinutes: 11 * 60,
      type: 'protected',
      recurrence: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR',
    });
    const contained = createBlock({
      title: 'Contained',
      dateKey: WEDNESDAY,
      startMinutes: 9 * 60 + 30,
      endMinutes: 10 * 60 + 30,
    });
    const mutation = applyContainedBlockMoves(
      [protectedBlock, contained],
      protectedBlock,
      WEDNESDAY,
      { dateKey: WEDNESDAY, startMinutes: 10 * 60, endMinutes: 12 * 60 },
      'series',
    );
    const moved = mutation.save.find((item) => item.id === contained.id) as Block;
    expect(moved).toBeDefined();
    expect(new Date(moved.startTime).getDate()).toBe(23);
    expect(new Date(moved.startTime).getHours()).toBe(10);
    expect(new Date(moved.startTime).getMinutes()).toBe(30);
  });

  it('keeps contained blocks on the target date when following moves earlier', () => {
    const protectedBlock = weekdayProtected();
    const contained = createBlock({
      title: 'Contained',
      dateKey: TUESDAY,
      startMinutes: 9 * 60 + 30,
      endMinutes: 10 * 60 + 30,
    });
    const mutation = applyContainedBlockMoves(
      [protectedBlock, contained],
      protectedBlock,
      WEDNESDAY,
      { dateKey: TUESDAY, startMinutes: 10 * 60, endMinutes: 12 * 60 },
      'following',
    );
    expect(mutation.save).toHaveLength(1);
    const moved = mutation.save[0]!;
    expect(new Date(moved.startTime).getDate()).toBe(22);
    expect(new Date(moved.startTime).getHours()).toBe(10);
    expect(new Date(moved.startTime).getMinutes()).toBe(30);
  });

  it('keeps contained recurring weekdays aligned when a protected series moves across days', () => {
    const protectedBlock = weekdayProtected();
    const standup = createBlock({
      title: 'Standup',
      dateKey: MONDAY,
      startMinutes: 9 * 60 + 30,
      endMinutes: 10 * 60 + 30,
      recurrence: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR',
    });
    const mutation = applyContainedBlockMoves(
      [protectedBlock, standup],
      protectedBlock,
      WEDNESDAY,
      { dateKey: THURSDAY, startMinutes: 10 * 60, endMinutes: 12 * 60 },
      'series',
    );
    const moved = mutation.save.find((item) => item.id === standup.id) as Block;
    expect(moved.recurrence).toBe('FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR');
    expect(expandBlocks([moved], MONDAY, '2026-12-27').map((item) => item.dateKey)).toEqual([
      TUESDAY,
      WEDNESDAY,
      THURSDAY,
      FRIDAY,
    ]);
  });

  it('does not move contained blocks onto dates without a moved protected occurrence', () => {
    const protectedBlock = weekdayProtected();
    const thursday = createBlock({
      title: 'Thursday block',
      dateKey: THURSDAY,
      startMinutes: 9 * 60 + 30,
      endMinutes: 10 * 60 + 30,
    });
    const friday = createBlock({
      title: 'Friday block',
      dateKey: FRIDAY,
      startMinutes: 9 * 60 + 30,
      endMinutes: 10 * 60 + 30,
    });
    const mutation = applyContainedBlockMoves(
      [protectedBlock, thursday, friday],
      protectedBlock,
      WEDNESDAY,
      { dateKey: '2026-12-26', startMinutes: 10 * 60, endMinutes: 12 * 60 },
      'following',
    );
    expect(mutation.save.find((item) => item.id === thursday.id)).toBeUndefined();
    const movedFriday = mutation.save.find((item) => item.id === friday.id);
    expect(movedFriday).toBeDefined();
    expect(new Date(movedFriday!.startTime).getDate()).toBe(28);
  });

  it('shifts recurrence exceptions when a series moves across days', () => {
    const series = {
      ...createBlock({
        title: 'Standup',
        dateKey: MONDAY,
        startMinutes: 9 * 60,
        endMinutes: 10 * 60,
        recurrence: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR',
      }),
      recurrenceExceptions: [WEDNESDAY],
    };
    const moved = applyBlockMove(
      series,
      TUESDAY,
      { dateKey: WEDNESDAY, startMinutes: 10 * 60, endMinutes: 11 * 60 },
      'series',
    ).save[0] as Block;
    expect(moved.recurrenceExceptions).toEqual([THURSDAY]);
    const edited = applyBlockEdit(
      series,
      TUESDAY,
      {
        startTime: timestampFor(WEDNESDAY, 10 * 60),
        endTime: timestampFor(WEDNESDAY, 11 * 60),
      },
      'series',
    ).save[0] as Block;
    expect(edited.recurrenceExceptions).toEqual([THURSDAY]);
  });

  it('normalizes shortcut recurrence rules when truncating or splitting', () => {
    const daily = lunch({ recurrence: 'daily' });
    const truncated = truncateSeriesBefore(daily, WEDNESDAY);
    expect(truncated?.recurrence).toBe('FREQ=DAILY;COUNT=2');
    expect(expandBlocks([truncated as Block], MONDAY, FRIDAY).map((item) => item.dateKey)).toEqual([MONDAY, TUESDAY]);
    const split = splitSeriesForFollowing(daily, WEDNESDAY);
    expect(split?.before?.recurrence).toBe('FREQ=DAILY;COUNT=2');
    expect(split?.following.recurrence).toBe('FREQ=DAILY');
  });

  it('ignores edits for an occurrence that does not exist', () => {
    const block = lunch({ recurrenceExceptions: [WEDNESDAY] });
    expect(applyBlockEdit(block, WEDNESDAY, { title: 'Nope' }, 'occurrence')).toEqual({ save: [], delete: [] });
    expect(applyBlockEdit(block, WEDNESDAY, { title: 'Nope' }, 'series')).toEqual({ save: [], delete: [] });
  });

  it('converts a recurring block to all-day for one, following, or all instances', () => {
    const block = weekdayProtected();
    const occurrence = applyBlockAllDayChange(block, WEDNESDAY, true, 'occurrence');
    const single = occurrence.save.find((item) => item.id !== block.id) as Block;
    expect(single.isAllDay).toBe(true);
    expect(new Date(single.startTime).getDate()).toBe(23);
    expect(new Date(single.endTime).getDate()).toBe(24);

    const following = applyBlockAllDayChange(block, WEDNESDAY, true, 'following');
    const after = following.save.find((item) => item.id !== block.id) as Block;
    expect(after.isAllDay).toBe(true);
    expect(new Date(after.startTime).getDate()).toBe(23);
    expect(new Date(after.endTime).getDate()).toBe(24);

    const all = applyBlockAllDayChange(block, WEDNESDAY, true, 'series');
    const updated = all.save[0] as Block;
    expect(updated.isAllDay).toBe(true);
    expect(new Date(updated.startTime).getDate()).toBe(21);
    expect(new Date(updated.endTime).getDate()).toBe(22);
  });

  it('moves one occurrence, this and following, or all instances', () => {
    const block = weekdayProtected();
    const target = { dateKey: THURSDAY, startMinutes: 10 * 60, endMinutes: 12 * 60 };

    const occurrence = applyBlockMove(block, WEDNESDAY, target, 'occurrence');
    const single = occurrence.save.find((item) => item.id !== block.id) as Block;
    expect(new Date(single.startTime).getDate()).toBe(24);
    expect(new Date(single.startTime).getHours()).toBe(10);
    expect(occurrence.save.find((item) => item.id === block.id)?.recurrenceExceptions).toContain(WEDNESDAY);

    const following = applyBlockMove(block, WEDNESDAY, target, 'following');
    const before = following.save.find((item) => item.id === block.id) as Block;
    const after = following.save.find((item) => item.id !== block.id) as Block;
    expect(before.recurrence).toBe('FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;COUNT=2');
    expect(new Date(after.startTime).getDate()).toBe(24);
    expect(new Date(after.startTime).getHours()).toBe(10);
    expect(new Date(after.endTime).getHours()).toBe(12);
    expect(expandBlocks([after], MONDAY, FRIDAY).map((item) => item.dateKey)).toEqual([THURSDAY, FRIDAY]);

    const all = applyBlockMove(block, WEDNESDAY, { dateKey: THURSDAY, startMinutes: 10 * 60, endMinutes: 12 * 60 }, 'series');
    const updated = all.save[0] as Block;
    expect(new Date(updated.startTime).getDate()).toBe(22);
    expect(new Date(updated.startTime).getHours()).toBe(10);
    expect(new Date(updated.endTime).getHours()).toBe(12);
    const occurrences = expandBlocks([updated], MONDAY, FRIDAY);
    expect(occurrences.map((item) => item.dateKey)).toEqual([TUESDAY, WEDNESDAY, THURSDAY, FRIDAY]);
    expect(occurrences.every((item) => item.startMinutes === 10 * 60)).toBe(true);
  });

  it('deletes one occurrence, this and following, or all instances', () => {
    const block = lunch();
    const occurrence = applyBlockDelete(block, WEDNESDAY, 'occurrence');
    expect(occurrence.delete).toEqual([]);
    expect(occurrence.save[0]?.recurrenceExceptions).toContain(WEDNESDAY);

    const following = applyBlockDelete(block, WEDNESDAY, 'following');
    expect(following.delete).toEqual([]);
    expect(following.save[0]?.recurrence).toBe('FREQ=DAILY;COUNT=2');
    expect(expandBlocks(following.save, MONDAY, FRIDAY).map((item) => item.dateKey)).toEqual([MONDAY, TUESDAY]);

    const firstFollowing = applyBlockDelete(block, MONDAY, 'following');
    expect(firstFollowing.delete).toEqual([block.id]);

    const series = applyBlockDelete(block, WEDNESDAY, 'series');
    expect(series.delete).toEqual([block.id]);
  });
});

describe('block visibility on the calendar', () => {
  const baseSettings = defaultCalendarSettings;

  it('filters protected time by scope', () => {
    const block = weekdayProtected();
    const visible = (dateKey: DateKey, scope: 'full-week' | 'remaining-week' | 'today') =>
      isOccurrenceVisible({
        block,
        occurrenceDate: dateKey,
        todayKey: TODAY,
        settings: { ...baseSettings, protectedTimeScope: scope },
      });
    expect(visible(MONDAY, 'full-week')).toBe(true);
    expect(visible(FRIDAY, 'full-week')).toBe(true);
    expect(visible(MONDAY, 'remaining-week')).toBe(false);
    expect(visible(TODAY, 'remaining-week')).toBe(true);
    expect(visible(FRIDAY, 'remaining-week')).toBe(true);
    expect(visible(MONDAY, 'today')).toBe(false);
    expect(visible(TODAY, 'today')).toBe(true);
    expect(visible(FRIDAY, 'today')).toBe(false);
    const nextMonday = addDays(FRIDAY, 3);
    expect(visible(nextMonday, 'remaining-week')).toBe(false);
    expect(visible(nextMonday, 'full-week')).toBe(true);
  });

  it('hides scheduled tasks when the toggle is off', () => {
    const taskBlock = createBlock({ title: 'Backtest', dateKey: TODAY, startMinutes: 13 * 60, endMinutes: 14 * 60 });
    expect(
      isOccurrenceVisible({
        block: taskBlock,
        occurrenceDate: TODAY,
        todayKey: TODAY,
        settings: { ...baseSettings, showScheduledTasks: false },
      }),
    ).toBe(false);
    const event = createBlock({ title: 'Dinner', dateKey: TODAY, startMinutes: 18 * 60, endMinutes: 19 * 60, type: 'event' });
    expect(
      isOccurrenceVisible({
        block: event,
        occurrenceDate: TODAY,
        todayKey: TODAY,
        settings: { ...baseSettings, showScheduledTasks: false },
      }),
    ).toBe(true);
  });

  it('filters finished tasks by finished today and all finished toggles', () => {
    const completedToday = createBlock({
      title: 'Done today',
      dateKey: TODAY,
      startMinutes: 13 * 60,
      endMinutes: 14 * 60,
      isCompleted: true,
    });
    const completedEarlier = createBlock({
      title: 'Done earlier',
      dateKey: MONDAY,
      startMinutes: 13 * 60,
      endMinutes: 14 * 60,
      isCompleted: true,
    });
    const check = (block: Block, occurrenceDate: DateKey, settings: Partial<typeof baseSettings>) =>
      isOccurrenceVisible({
        block,
        occurrenceDate,
        todayKey: TODAY,
        settings: { ...baseSettings, ...settings },
      });
    expect(check(completedToday, TODAY, {})).toBe(true);
    expect(check(completedToday, TODAY, { showTasksFinishedToday: false })).toBe(false);
    expect(check(completedEarlier, MONDAY, {})).toBe(false);
    expect(check(completedEarlier, MONDAY, { showAllFinishedTasks: true })).toBe(true);
    expect(check(completedEarlier, MONDAY, { showAllFinishedTasks: true, showTasksFinishedToday: false })).toBe(true);
    expect(check(completedToday, TODAY, { showAllFinishedTasks: true, showTasksFinishedToday: false })).toBe(true);
  });

  it('uses the linked task completion date when present', () => {
    const linked = task({ title: 'Linked task', completedAt: new Date(2026, 11, 21, 12, 0).toISOString() });
    const block = createBlock({
      title: 'Linked task',
      dateKey: MONDAY,
      startMinutes: 13 * 60,
      endMinutes: 14 * 60,
      taskId: linked.id,
    });
    expect(
      isOccurrenceVisible({
        block,
        occurrenceDate: MONDAY,
        todayKey: TODAY,
        settings: baseSettings,
        task: linked,
      }),
    ).toBe(false);
    expect(
      isOccurrenceVisible({
        block,
        occurrenceDate: MONDAY,
        todayKey: TODAY,
        settings: { ...baseSettings, showAllFinishedTasks: true },
        task: linked,
      }),
    ).toBe(true);
  });

  it('keeps other occurrences of a recurring task block hidden when the task finished today', () => {
    const linked = task({ title: 'Recurring linked task', completedAt: new Date(2026, 11, 23, 12, 0).toISOString() });
    const block = createBlock({
      title: 'Recurring linked task',
      dateKey: MONDAY,
      startMinutes: 13 * 60,
      endMinutes: 14 * 60,
      taskId: linked.id,
      recurrence: 'FREQ=DAILY',
    });
    const check = (occurrenceDate: DateKey) =>
      isOccurrenceVisible({
        block,
        occurrenceDate,
        todayKey: TODAY,
        settings: baseSettings,
        task: linked,
      });
    expect(check(TODAY)).toBe(true);
    expect(check(MONDAY)).toBe(false);
    expect(check(FRIDAY)).toBe(false);
  });

  it('tracks habit completion per occurrence date', () => {
    const habit = task({
      title: 'Morning run',
      isHabit: true,
      completionDates: [MONDAY],
      completedAt: new Date(2026, 11, 21, 7, 0).toISOString(),
    });
    const block = createBlock({
      title: 'Morning run',
      dateKey: MONDAY,
      startMinutes: 7 * 60,
      endMinutes: 8 * 60,
      type: 'habit',
      taskId: habit.id,
      recurrence: 'FREQ=DAILY',
    });
    const check = (occurrenceDate: DateKey, settings: Partial<typeof baseSettings> = {}) =>
      isOccurrenceVisible({
        block,
        occurrenceDate,
        todayKey: TODAY,
        settings: { ...baseSettings, ...settings },
        task: habit,
      });
    expect(check(TUESDAY)).toBe(true);
    expect(check(TODAY)).toBe(true);
    expect(check(MONDAY)).toBe(false);
    expect(check(MONDAY, { showAllFinishedTasks: true })).toBe(true);
  });

  it('hides today’s occurrence of a recurring task finished on an earlier day', () => {
    const linked = task({
      title: 'Daily report',
      completedAt: new Date(2026, 11, 22, 12, 0).toISOString(),
    });
    const block = createBlock({
      title: 'Daily report',
      dateKey: MONDAY,
      startMinutes: 9 * 60,
      endMinutes: 10 * 60,
      taskId: linked.id,
      recurrence: 'FREQ=DAILY',
    });
    const check = (settings: Partial<typeof defaultCalendarSettings> = {}) =>
      isOccurrenceVisible({
        block,
        occurrenceDate: TODAY,
        todayKey: TODAY,
        settings: { ...defaultCalendarSettings, ...settings },
        task: linked,
      });
    expect(check()).toBe(false);
    expect(check({ showAllFinishedTasks: true })).toBe(true);
  });

  it('shows a task block completed today even when its occurrence is on another date', () => {
    const linked = task({ title: 'Past block', completedAt: new Date(2026, 11, 23, 12, 0).toISOString() });
    const block = createBlock({
      title: 'Past block',
      dateKey: MONDAY,
      startMinutes: 13 * 60,
      endMinutes: 14 * 60,
      taskId: linked.id,
    });
    const check = (settings: Partial<typeof baseSettings> = {}) =>
      isOccurrenceVisible({
        block,
        occurrenceDate: MONDAY,
        todayKey: TODAY,
        settings: { ...baseSettings, ...settings },
        task: linked,
      });
    expect(check()).toBe(true);
    expect(check({ showTasksFinishedToday: false })).toBe(false);
  });
});

describe('undoable block operations in the store', () => {
  async function setup() {
    const store = createLocalStore(new MemoryStorageAdapter());
    const history = new UndoHistory();
    const block = lunch();
    await store.blocks.save(block);
    return { store, history, block };
  }

  it('undoes and redoes create, edit, move and delete', async () => {
    const { store, history, block } = await setup();

    const created = await createBlockInStore(
      store,
      createBlock({ title: 'Write spec', dateKey: TUESDAY, startMinutes: 9 * 60, endMinutes: 10 * 60 }),
    );
    history.push(created.entry);
    expect(await store.blocks.get(created.block.id)).not.toBeNull();
    await history.undo();
    expect(await store.blocks.get(created.block.id)).toBeNull();
    await history.redo();
    expect(await store.blocks.get(created.block.id)).not.toBeNull();

    const edited = await editBlockInStore(store, block, TUESDAY, { title: 'Lunch break' }, 'occurrence');
    history.push(edited.entry);
    expect((await store.blocks.list()).some((item) => item.title === 'Lunch break')).toBe(true);
    await history.undo();
    expect((await store.blocks.list()).some((item) => item.title === 'Lunch break')).toBe(false);
    expect((await store.blocks.get(block.id))?.recurrenceExceptions).toEqual([]);
    await history.redo();
    expect((await store.blocks.list()).some((item) => item.title === 'Lunch break')).toBe(true);

    const moved = await moveBlockInStore(
      store,
      block,
      WEDNESDAY,
      { dateKey: THURSDAY, startMinutes: 10 * 60, endMinutes: 11 * 60 },
      'occurrence',
    );
    history.push(moved.entry);
    const movedSingle = (await store.blocks.list()).find((item) => item.title === 'lunch' && item.recurrence === null);
    expect(movedSingle).toBeDefined();
    await history.undo();
    expect((await store.blocks.list()).some((item) => item.title === 'lunch' && item.recurrence === null)).toBe(false);
    await history.redo();
    expect((await store.blocks.list()).some((item) => item.title === 'lunch' && item.recurrence === null)).toBe(true);

    const deleted = await deleteBlockInStore(store, block, WEDNESDAY, 'series');
    history.push(deleted.entry);
    expect(await store.blocks.get(block.id)).toBeNull();
    await history.undo();
    expect(await store.blocks.get(block.id)).not.toBeNull();
    await history.redo();
    expect(await store.blocks.get(block.id)).toBeNull();
  });

  it('undoes and redoes duplicate and paste', async () => {
    const { store, history, block } = await setup();
    const duplicated = await duplicateBlockToNextDayInStore(store, block, TUESDAY);
    history.push(duplicated.entry);
    expect(await store.blocks.get(duplicated.block.id)).not.toBeNull();
    await history.undo();
    expect(await store.blocks.get(duplicated.block.id)).toBeNull();
    await history.redo();
    expect(await store.blocks.get(duplicated.block.id)).not.toBeNull();

    const pasted = await pasteBlockInStore(store, block, FRIDAY, 15 * 60);
    history.push(pasted.entry);
    expect(await store.blocks.get(pasted.block.id)).not.toBeNull();
    await history.undo();
    expect(await store.blocks.get(pasted.block.id)).toBeNull();
    await history.redo();
    expect(await store.blocks.get(pasted.block.id)).not.toBeNull();
  });

  it('merges mutations so the last write for an id wins', () => {
    const block = lunch();
    const merged = mergeBlockMutations(
      { save: [{ ...block, title: 'first' }], delete: [] },
      { save: [{ ...block, title: 'second' }], delete: [] },
    );
    expect(merged.save).toHaveLength(1);
    expect(merged.save[0]?.title).toBe('second');
    const removed = mergeBlockMutations({ save: [block], delete: [] }, { save: [], delete: [block.id] });
    expect(removed.save).toEqual([]);
    expect(removed.delete).toEqual([block.id]);
  });

  it('adds a dragged block as a subtask and undoes it', async () => {
    const { store, history, block } = await setup();
    const parent = task({ title: 'Parent task' });
    await store.tasks.save(parent);
    const result = await addBlockAsSubtaskInStore(store, block, TUESDAY, parent.id);
    if (!result) throw new Error('expected subtask');
    history.push(result.entry);
    expect(result.subtask.title).toBe('lunch');
    expect(result.subtask.taskId).toBe(parent.id);
    expect((await store.subtasks.list()).filter((item) => item.taskId === parent.id)).toHaveLength(1);
    expect((await store.blocks.get(block.id))?.recurrenceExceptions).toContain(TUESDAY);
    await history.undo();
    expect(await store.subtasks.list()).toHaveLength(0);
    expect((await store.blocks.get(block.id))?.recurrenceExceptions).toEqual([]);
    await history.redo();
    expect(await store.subtasks.list()).toHaveLength(1);
    expect((await store.blocks.get(block.id))?.recurrenceExceptions).toContain(TUESDAY);
  });

  it('pins a stack task to the calendar at the first free slot and unpins it back', async () => {
    const { store, history } = await setup();
    const planned = task({ title: 'Plan the offsite', estimatedMinutes: 60, plannedFor: TODAY, plannedOrder: 0 });
    await store.tasks.save(planned);
    const pinned = await pinTaskToCalendarInStore(store, planned, TODAY);
    history.push(pinned.entry);
    const start = new Date(pinned.block.startTime);
    expect(start.getHours()).toBe(9);
    expect(start.getMinutes()).toBe(0);
    expect(pinned.block.taskId).toBe(planned.id);
    expect(pinned.block.type).toBe('task');
    await history.undo();
    expect(await store.blocks.get(pinned.block.id)).toBeNull();
    await history.redo();
    expect(await store.blocks.get(pinned.block.id)).not.toBeNull();

    const unpinned = await unpinBlockToStackInStore(store, pinned.block, TODAY);
    history.push(unpinned.entry);
    expect(unpinned.task.id).toBe(planned.id);
    expect(unpinned.task.plannedFor).toBe(TODAY);
    expect(await store.blocks.get(pinned.block.id)).toBeNull();
    await history.undo();
    expect(await store.blocks.get(pinned.block.id)).not.toBeNull();
    expect((await store.tasks.get(planned.id))?.plannedFor).toBe(TODAY);
    await history.redo();
    expect(await store.blocks.get(pinned.block.id)).toBeNull();
  });

  it('unpins a block without a task by creating a stack task', async () => {
    const { store, history, block } = await setup();
    const unpinned = await unpinBlockToStackInStore(store, block, TUESDAY);
    history.push(unpinned.entry);
    expect(unpinned.task.title).toBe('lunch');
    expect(unpinned.task.plannedFor).toBe(TUESDAY);
    expect(unpinned.task.estimatedMinutes).toBe(75);
    expect((await store.blocks.get(block.id))?.recurrenceExceptions).toContain(TUESDAY);
    await history.undo();
    expect(await store.tasks.get(unpinned.task.id)).toBeNull();
    expect((await store.blocks.get(block.id))?.recurrenceExceptions).toEqual([]);
  });

  it('records habit completion on the completed occurrence date', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    const habit = task({ title: 'Morning run', isHabit: true });
    await store.tasks.save(habit);
    const block = createBlock({
      title: 'Morning run',
      dateKey: MONDAY,
      startMinutes: 7 * 60,
      endMinutes: 8 * 60,
      type: 'habit',
      taskId: habit.id,
      recurrence: 'FREQ=DAILY',
    });
    await store.blocks.save(block);
    const now = new Date(2026, 11, 23, 9, 0);
    const result = await setBlockCompletionInStore(store, block, MONDAY, true, habit, now);
    expect(result.task?.completionDates).toEqual([MONDAY]);
    expect(result.task?.completedAt).toBeNull();
    expect(
      isOccurrenceVisible({
        block,
        occurrenceDate: TODAY,
        todayKey: TODAY,
        settings: defaultCalendarSettings,
        task: result.task,
      }),
    ).toBe(true);
  });

  it('does not mark a habit block on another date when completing the habit from the Stack', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    const habit = task({ title: 'Morning run', isHabit: true, plannedFor: TODAY });
    await store.tasks.save(habit);
    const mondayBlock = createBlock({
      title: 'Morning run',
      dateKey: MONDAY,
      startMinutes: 7 * 60,
      endMinutes: 8 * 60,
      type: 'habit',
      taskId: habit.id,
    });
    await store.blocks.save(mondayBlock);
    const result = await setTaskCompletionInStore(store, habit, true, [mondayBlock], TODAY, new Date(2026, 11, 23, 9, 0));
    expect(result.task.completionDates).toEqual([TODAY]);
    const saved = await store.blocks.get(mondayBlock.id);
    expect(saved?.isCompleted).toBe(false);
  });

  it('does not split a recurring task block when completing the task from the Stack', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    const linked = task({ title: 'Daily report', plannedFor: TODAY });
    await store.tasks.save(linked);
    const block = createBlock({
      title: 'Daily report',
      dateKey: MONDAY,
      startMinutes: 9 * 60,
      endMinutes: 10 * 60,
      taskId: linked.id,
      recurrence: 'FREQ=DAILY',
    });
    await store.blocks.save(block);
    const result = await setTaskCompletionInStore(store, linked, true, [block], TODAY, new Date(2026, 11, 23, 9, 0));
    const blocks = await store.blocks.list();
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toEqual(block);
    expect(result.task.completedAt).not.toBeNull();
  });

  it('creates a task with a deadline and a ritual block with undo', async () => {
    const { store, history } = await setup();
    const created = await createTaskWithDeadlineInStore(store, FRIDAY, { title: 'New task' });
    history.push(created.entry);
    expect(created.task.deadline).toBe(FRIDAY);
    expect(created.task.title).toBe('New task');
    await history.undo();
    expect(await store.tasks.get(created.task.id)).toBeNull();
    await history.redo();
    expect(await store.tasks.get(created.task.id)).not.toBeNull();

    const ritual = await createRitualBlockInStore(store, 'dailySync', TODAY, 8 * 60);
    history.push(ritual.entry);
    expect(ritual.block.ritual).toBe('dailySync');
    expect(ritual.block.type).toBe('ritual');
    expect(await store.blocks.get(ritual.block.id)).not.toBeNull();
    await history.undo();
    expect(await store.blocks.get(ritual.block.id)).toBeNull();
    await history.redo();
    expect(await store.blocks.get(ritual.block.id)).not.toBeNull();
  });
});

describe('plan my day cap', () => {
  function context(tasks: Task[], blocks: Block[] = []): CoachContext {
    return {
      todayKey: TODAY,
      now: new Date(2026, 11, 23, 9, 0),
      profileName: 'Friend',
      season: null,
      goals: [],
      milestones: [],
      tasks,
      blocks,
      focusSessions: [],
      memory: [],
      syncs: [],
      language: 'auto',
      weekStartsOn: 'monday',
    };
  }

  it('fits at most six tasks into the plan and reports the rest', () => {
    const tasks = Array.from({ length: 8 }, (_, index) =>
      task({ title: `Task ${index + 1}`, plannedFor: TODAY, plannedOrder: index }),
    );
    const plan = planMyDay(context(tasks));
    expect(PLAN_MY_DAY_TASK_LIMIT).toBe(6);
    expect(plan.tasks).toHaveLength(6);
    expect(plan.tasks.map((item) => item.title)).toEqual(['Task 1', 'Task 2', 'Task 3', 'Task 4', 'Task 5', 'Task 6']);
    expect(plan.omitted).toBe(2);
  });

  it('counts today’s task blocks first and dedupes tasks', () => {
    const scheduled = task({ title: 'Scheduled task', plannedFor: TODAY, plannedOrder: 0 });
    const block = createBlock({
      title: 'Scheduled task',
      dateKey: TODAY,
      startMinutes: 9 * 60,
      endMinutes: 10 * 60,
      taskId: scheduled.id,
    });
    const extra = Array.from({ length: 6 }, (_, index) =>
      task({ title: `Open ${index + 1}`, plannedFor: TODAY, plannedOrder: index + 1 }),
    );
    const plan = planMyDay(context([scheduled, ...extra], [block]));
    expect(plan.tasks[0]).toMatchObject({ kind: 'block', title: 'Scheduled task', taskId: scheduled.id });
    expect(plan.tasks).toHaveLength(6);
    expect(plan.omitted).toBe(1);
    expect(new Set(plan.tasks.map((item) => item.title)).size).toBe(6);
  });

  it('skips completed linked task blocks and ritual blocks in daily planning', () => {
    const done = task({
      title: 'Done task',
      plannedFor: TODAY,
      completedAt: new Date(2026, 11, 23, 8, 0).toISOString(),
    });
    const block = createBlock({
      title: 'Done task',
      dateKey: TODAY,
      startMinutes: 9 * 60,
      endMinutes: 10 * 60,
      taskId: done.id,
    });
    const ritual = createRitualBlock('dailySync', TODAY, 8 * 60);
    const ctx = context([done], [block, ritual]);
    expect(planMyDay(ctx).tasks.map((item) => item.title)).not.toContain('Done task');
    expect(planMyDay(ctx).tasks.map((item) => item.title)).not.toContain('Daily sync');
    const plan = computeDailyPlan(ctx);
    expect(plan.todayBlocks.map((item) => item.block.title)).not.toContain('Done task');
    expect(plan.todayBlocks.map((item) => item.block.title)).not.toContain('Daily sync');
  });

  it('mentions the capped plan in the daily sync summary', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    const tasks = Array.from({ length: 8 }, (_, index) =>
      task({ title: `Plan task ${index + 1}`, plannedFor: TODAY, plannedOrder: index }),
    );
    for (const item of tasks) await store.tasks.save(item);
    const now = new Date(2026, 11, 23, 9, 0);
    const started = await startSync(store, 'daily', now);
    await answerSync(store, started.session.id, 'Finish the plan', now);
    const done = await answerSync(store, started.session.id, 'Slack', now);
    expect(done.session.summary).toContain('Your plan fits 6 tasks');
    expect(done.session.summary).toContain('“Plan task 1”');
    expect(done.session.summary).toContain('“Plan task 6”');
    expect(done.session.summary).not.toContain('“Plan task 7”');
    expect(done.session.summary).toContain('2 more tasks are waiting');
  });
});
