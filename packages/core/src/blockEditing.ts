import {
  addDays,
  dateKeyOfTimestamp,
  fromDateKey,
  minutesBetween,
  minutesOfDay,
  startOfWeek,
  timestampFor,
} from './date';
import {
  blockSchema,
  type Block,
  type BlockType,
  type CalendarSettings,
  type DateKey,
  type Ritual,
  type Subtask,
  type Task,
} from './domain';
import { newBlockId, type BlockId, type GoalId, type TaskId } from './ids';
import {
  expandBlock,
  expandBlocks,
  matchesRecurrence,
  parseRecurrence,
  recurrenceCount,
  splitBlockOccurrence,
  type RecurrenceRule,
} from './recurrence';
import type { LocalStore } from './store';
import { canCompleteTask, createSubtask, createTask, isTaskCompletedOn, nextOrder, setTaskCompletion } from './tasks';
import { createUndoEntry, type UndoEntry } from './undo';

export type RecurrenceScope = 'occurrence' | 'following' | 'series';

export interface BlockMutation {
  save: Block[];
  delete: BlockId[];
}

export interface BlockMoveTarget {
  dateKey: DateKey;
  startMinutes: number;
  endMinutes: number;
}

export const RITUAL_BLOCK_DURATION_MINUTES = 30;

export interface CreateBlockInput {
  title: string;
  dateKey: DateKey;
  startMinutes: number;
  endMinutes: number;
  type?: BlockType;
  goalId?: GoalId | null;
  taskId?: TaskId | null;
  notes?: string;
  isAllDay?: boolean;
  ritual?: Ritual | null;
  recurrence?: string | null;
  excludedFromFocusScore?: boolean;
  isCompleted?: boolean;
}

export function createBlock(input: CreateBlockInput): Block {
  const start = Math.max(0, Math.min(1440 - 15, Math.round(input.startMinutes)));
  const end = Math.max(start + 15, Math.min(1440, Math.round(input.endMinutes)));
  return blockSchema.parse({
    id: newBlockId(),
    title: input.title,
    notes: input.notes ?? '',
    type: input.type ?? 'task',
    startTime: timestampFor(input.dateKey, start),
    endTime: timestampFor(input.dateKey, end),
    goalId: input.goalId ?? null,
    taskId: input.taskId ?? null,
    isCompleted: input.isCompleted ?? false,
    isAllDay: input.isAllDay ?? false,
    ritual: input.ritual ?? null,
    recurrence: input.recurrence ?? null,
    recurrenceExceptions: [],
    excludedFromFocusScore: input.excludedFromFocusScore ?? false,
  });
}

export function ritualTitle(kind: Ritual): string {
  return kind === 'dailySync' ? 'Daily sync' : 'Weekly sync';
}

export function ritualRecurrence(kind: Ritual): string {
  return kind === 'dailySync' ? 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR' : 'FREQ=WEEKLY';
}

export function createRitualBlock(kind: Ritual, dateKey: DateKey, startMinutes: number): Block {
  const start = Math.max(0, Math.min(1440 - RITUAL_BLOCK_DURATION_MINUTES, Math.round(startMinutes)));
  return createBlock({
    title: ritualTitle(kind),
    dateKey,
    startMinutes: start,
    endMinutes: start + RITUAL_BLOCK_DURATION_MINUTES,
    type: 'ritual',
    ritual: kind,
    recurrence: ritualRecurrence(kind),
    excludedFromFocusScore: true,
  });
}

export function duplicateBlockToNextDay(block: Block, occurrenceDate: DateKey): Block {
  const occurrence = expandBlock(block, occurrenceDate, occurrenceDate).find((item) => item.block.id === block.id);
  const startMinutes = occurrence?.startMinutes ?? minutesOfDay(new Date(block.startTime));
  const endMinutes =
    occurrence?.endMinutes ?? startMinutes + Math.max(15, minutesBetween(block.startTime, block.endTime));
  const targetDate = addDays(occurrenceDate, 1);
  if (block.isAllDay) {
    const days = Math.max(1, Math.ceil((endMinutes - startMinutes) / 1440));
    return blockSchema.parse({
      ...block,
      id: newBlockId(),
      startTime: timestampFor(targetDate, 0),
      endTime: timestampFor(addDays(targetDate, days), 0),
      isCompleted: false,
      recurrence: null,
      recurrenceExceptions: [],
      source: 'local',
      externalId: null,
    });
  }
  return blockSchema.parse({
    ...block,
    id: newBlockId(),
    startTime: timestampFor(targetDate, startMinutes),
    endTime: timestampFor(targetDate, endMinutes),
    isCompleted: false,
    recurrence: null,
    recurrenceExceptions: [],
    source: 'local',
    externalId: null,
  });
}

export function pasteBlockAt(
  source: Block,
  targetDate: DateKey,
  targetStartMinutes: number,
  targetEndMinutes?: number,
): Block {
  if (source.isAllDay) {
    const days = Math.max(1, Math.ceil(minutesBetween(source.startTime, source.endTime) / 1440));
    return blockSchema.parse({
      ...source,
      id: newBlockId(),
      startTime: timestampFor(targetDate, 0),
      endTime: timestampFor(addDays(targetDate, days), 0),
      isCompleted: false,
      recurrence: null,
      recurrenceExceptions: [],
      source: 'local',
      externalId: null,
    });
  }
  const duration = Math.max(15, minutesBetween(source.startTime, source.endTime));
  const start = Math.max(0, Math.min(1440 - 15, Math.round(targetStartMinutes)));
  const end =
    targetEndMinutes !== undefined && targetEndMinutes > targetStartMinutes
      ? Math.max(start + 15, Math.min(1440, Math.round(targetEndMinutes)))
      : Math.min(1440, start + duration);
  return blockSchema.parse({
    ...source,
    id: newBlockId(),
    startTime: timestampFor(targetDate, start),
    endTime: timestampFor(targetDate, end),
    isCompleted: false,
    recurrence: null,
    recurrenceExceptions: [],
    source: 'local',
    externalId: null,
  });
}

export function blockToAllDay(block: Block, dateKey: DateKey): Block {
  const days = block.isAllDay
    ? Math.max(1, Math.ceil(minutesBetween(block.startTime, block.endTime) / 1440))
    : 1;
  return blockSchema.parse({
    ...block,
    isAllDay: true,
    startTime: timestampFor(dateKey, 0),
    endTime: timestampFor(addDays(dateKey, days), 0),
  });
}

export function blockFromAllDay(block: Block, dateKey: DateKey, startMinutes: number, durationMinutes = 60): Block {
  const start = Math.max(0, Math.min(1440 - 15, Math.round(startMinutes)));
  const end = Math.min(1440, start + Math.max(15, Math.round(durationMinutes)));
  return blockSchema.parse({
    ...block,
    isAllDay: false,
    startTime: timestampFor(dateKey, start),
    endTime: timestampFor(dateKey, end),
  });
}

function normalizeRecurrenceRule(rule: string): string {
  const shortcut = rule.trim().toLowerCase();
  if (shortcut === 'daily') return 'FREQ=DAILY';
  if (shortcut === 'weekly') return 'FREQ=WEEKLY';
  if (shortcut === 'weekdays') return 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR';
  if (shortcut === 'weekends') return 'FREQ=WEEKLY;BYDAY=SU,SA';
  return rule;
}

function withoutRecurrenceCount(rule: string): string {
  return normalizeRecurrenceRule(rule)
    .split(';')
    .map((part) => part.trim())
    .filter(Boolean)
    .filter((part) => !/^COUNT=/i.test(part))
    .join(';');
}

export function withRecurrenceCount(rule: string, count: number): string {
  const parts = normalizeRecurrenceRule(rule)
    .split(';')
    .map((part) => part.trim())
    .filter(Boolean)
    .filter((part) => !/^COUNT=/i.test(part));
  parts.push(`COUNT=${Math.max(1, Math.floor(count))}`);
  return parts.join(';');
}

function ensureRecurrenceIncludesDate(rule: string, dateKey: DateKey): string {
  const normalized = normalizeRecurrenceRule(rule);
  const parsed = parseRecurrence(normalized);
  if (!parsed || parsed.frequency !== 'weekly' || !parsed.weekdays) return normalized;
  const weekday = fromDateKey(dateKey).getDay();
  if (parsed.weekdays.includes(weekday)) return normalized;
  const codes = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
  const weekdays = [...new Set([...parsed.weekdays, weekday])].sort((a, b) => a - b);
  const parts = normalized
    .split(';')
    .map((part) => part.trim())
    .filter(Boolean)
    .filter((part) => !/^BYDAY=/i.test(part));
  parts.push(`BYDAY=${weekdays.map((day) => codes[day]).join(',')}`);
  return parts.join(';');
}

function shiftContainedWeekdays(rule: string, deltaDays: number, affectedDates: readonly DateKey[]): string {
  const normalized = normalizeRecurrenceRule(rule);
  const parsed = parseRecurrence(normalized);
  if (!parsed || parsed.frequency !== 'weekly' || !parsed.weekdays) return normalized;
  const shift = ((deltaDays % 7) + 7) % 7;
  if (shift === 0) return normalized;
  const affectedWeekdays = new Set(affectedDates.map((date) => fromDateKey(date).getDay()));
  const codes = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
  const weekdays = [
    ...new Set(parsed.weekdays.map((day) => (affectedWeekdays.has(day) ? (day + shift) % 7 : day))),
  ].sort((a, b) => a - b);
  const parts = normalized
    .split(';')
    .map((part) => part.trim())
    .filter(Boolean)
    .filter((part) => !/^BYDAY=/i.test(part));
  parts.push(`BYDAY=${weekdays.map((day) => codes[day]).join(',')}`);
  return parts.join(';');
}

function calendarDayNumber(key: DateKey): number {
  const date = fromDateKey(key);
  return Math.round(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000);
}

function isRepresentableDateKey(key: DateKey): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(key);
}

function ruleWeekdayOffsets(rule: RecurrenceRule, seriesStartKey: DateKey): number[] {
  const weekdays = rule.weekdays
    ? [...new Set(rule.weekdays)].sort((a, b) => a - b)
    : [fromDateKey(seriesStartKey).getDay()];
  return weekdays.map((weekday) => (weekday + 6) % 7).sort((a, b) => a - b);
}

function occurrenceIndex(rule: RecurrenceRule, seriesStartKey: DateKey, dateKey: DateKey): number | null {
  const startDay = calendarDayNumber(seriesStartKey);
  const day = calendarDayNumber(dateKey);
  if (day < startDay) return null;
  if (rule.frequency === 'daily') {
    const diff = day - startDay;
    if (diff % rule.interval !== 0) return null;
    return diff / rule.interval + 1;
  }
  const weekdays = rule.weekdays ? [...new Set(rule.weekdays)] : [fromDateKey(seriesStartKey).getDay()];
  const weekday = fromDateKey(dateKey).getDay();
  if (!weekdays.includes(weekday)) return null;
  const weekStart = startOfWeek(seriesStartKey);
  const weekStartDay = calendarDayNumber(weekStart);
  const weekDiffDays = calendarDayNumber(startOfWeek(dateKey)) - weekStartDay;
  if (weekDiffDays < 0 || weekDiffDays % (rule.interval * 7) !== 0) return null;
  const weekIndex = weekDiffDays / (rule.interval * 7);
  const offsets = ruleWeekdayOffsets(rule, seriesStartKey);
  const firstWeekOffsets = offsets.filter((offset) => weekStartDay + offset >= startDay);
  const targetOffset = (weekday + 6) % 7;
  const before =
    weekIndex === 0
      ? firstWeekOffsets.filter((offset) => offset < targetOffset).length
      : firstWeekOffsets.length +
        (weekIndex - 1) * offsets.length +
        offsets.filter((offset) => offset < targetOffset).length;
  return before + 1;
}

function occurrenceDateAt(rule: RecurrenceRule, seriesStartKey: DateKey, index: number): DateKey {
  if (rule.frequency === 'daily') return addDays(seriesStartKey, (index - 1) * rule.interval);
  const weekStart = startOfWeek(seriesStartKey);
  const weekStartDay = calendarDayNumber(weekStart);
  const startDay = calendarDayNumber(seriesStartKey);
  const offsets = ruleWeekdayOffsets(rule, seriesStartKey);
  const firstWeekOffsets = offsets.filter((offset) => weekStartDay + offset >= startDay);
  if (index <= firstWeekOffsets.length) return addDays(weekStart, firstWeekOffsets[index - 1]!);
  const remaining = index - firstWeekOffsets.length;
  const weekIndex = 1 + Math.floor((remaining - 1) / offsets.length);
  const offsetIndex = (remaining - 1) % offsets.length;
  return addDays(weekStart, weekIndex * rule.interval * 7 + offsets[offsetIndex]!);
}

function countOccurrencesUpTo(rule: RecurrenceRule, seriesStartKey: DateKey, dateKey: DateKey): number {
  const startDay = calendarDayNumber(seriesStartKey);
  const day = calendarDayNumber(dateKey);
  if (day < startDay) return 0;
  if (rule.frequency === 'daily') return Math.floor((day - startDay) / rule.interval) + 1;
  const weekStart = startOfWeek(seriesStartKey);
  const weekStartDay = calendarDayNumber(weekStart);
  const offsets = ruleWeekdayOffsets(rule, seriesStartKey);
  const firstWeekOffsets = offsets.filter((offset) => weekStartDay + offset >= startDay);
  const weekDiffDays = calendarDayNumber(startOfWeek(dateKey)) - weekStartDay;
  if (weekDiffDays < 0) return 0;
  const weekIndex = Math.floor(weekDiffDays / 7);
  const fullActiveWeeks = weekIndex <= 0 ? 0 : Math.floor((weekIndex - 1) / rule.interval) + 1;
  let total = fullActiveWeeks === 0 ? 0 : firstWeekOffsets.length + (fullActiveWeeks - 1) * offsets.length;
  if (weekIndex % rule.interval === 0) {
    const dayOffset = day - (weekStartDay + weekIndex * 7);
    total +=
      weekIndex === 0
        ? firstWeekOffsets.filter((offset) => offset <= dayOffset).length
        : offsets.filter((offset) => offset <= dayOffset).length;
  }
  return total;
}

function countWithExceptions(baseCount: number, exceptionIndices: readonly number[]): number {
  let count = baseCount;
  for (const index of [...exceptionIndices].sort((a, b) => a - b)) {
    if (index <= count) count += 1;
    else break;
  }
  return Math.max(1, count);
}

function buildWeeklyRule(interval: number, weekdays: readonly number[]): string {
  const codes = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
  const parts = ['FREQ=WEEKLY'];
  if (interval > 1) parts.push(`INTERVAL=${interval}`);
  const sorted = [...new Set(weekdays)].sort((a, b) => a - b);
  if (sorted.length > 0) parts.push(`BYDAY=${sorted.map((day) => codes[day]).join(',')}`);
  return parts.join(';');
}

interface AffectedPattern {
  weekdays: Set<number>;
  end: DateKey | null;
  deviations: Set<DateKey>;
}

function computeAffectedPattern(
  protectedBlock: Block,
  movedProtectedBlock: Block,
  splitDate: DateKey,
  deltaDays: number,
  spanEnd: DateKey | null,
): AffectedPattern | null {
  const protectedRule = parseRecurrence(protectedBlock.recurrence);
  const movedRule = parseRecurrence(movedProtectedBlock.recurrence);
  if (!protectedRule || !movedRule) return null;
  if (protectedRule.interval !== 1 || movedRule.interval !== 1) return null;
  const protectedStart = dateKeyOfTimestamp(protectedBlock.startTime);
  const movedStart = dateKeyOfTimestamp(movedProtectedBlock.startTime);
  const protectedWeekdays =
    protectedRule.frequency === 'daily'
      ? [0, 1, 2, 3, 4, 5, 6]
      : (protectedRule.weekdays ?? [fromDateKey(protectedStart).getDay()]);
  const movedWeekdays =
    movedRule.frequency === 'daily'
      ? [0, 1, 2, 3, 4, 5, 6]
      : (movedRule.weekdays ?? [fromDateKey(movedStart).getDay()]);
  const weekdays = new Set(
    protectedWeekdays.filter((weekday) => movedWeekdays.includes((weekday + deltaDays) % 7)),
  );
  let end: DateKey | null = null;
  const movedCount = recurrenceCount(movedProtectedBlock.recurrence);
  if (movedCount !== null) {
    const movedEnd = addDays(occurrenceDateAt(movedRule, movedStart, movedCount), -deltaDays);
    if (isRepresentableDateKey(movedEnd)) end = movedEnd;
  }
  const protectedCount = recurrenceCount(protectedBlock.recurrence);
  if (protectedCount !== null) {
    const protectedEnd = occurrenceDateAt(protectedRule, protectedStart, protectedCount);
    if (
      isRepresentableDateKey(protectedEnd) &&
      (end === null || calendarDayNumber(protectedEnd) < calendarDayNumber(end))
    ) {
      end = protectedEnd;
    }
  }
  if (spanEnd !== null && (end === null || calendarDayNumber(spanEnd) < calendarDayNumber(end))) {
    end = spanEnd;
  }
  const deviations = new Set<DateKey>();
  const endDay = end === null ? null : calendarDayNumber(end);
  for (const date of protectedBlock.recurrenceExceptions) {
    if (date < splitDate) continue;
    if (endDay !== null && calendarDayNumber(date) > endDay) continue;
    if (!weekdays.has(fromDateKey(date).getDay())) continue;
    if (!matchesRecurrence(protectedRule, date, protectedStart)) continue;
    deviations.add(date);
  }
  for (const date of movedProtectedBlock.recurrenceExceptions) {
    const originalDate = addDays(date, -deltaDays);
    if (originalDate < splitDate) continue;
    if (endDay !== null && calendarDayNumber(originalDate) > endDay) continue;
    if (!weekdays.has(fromDateKey(originalDate).getDay())) continue;
    if (!matchesRecurrence(protectedRule, originalDate, protectedStart)) continue;
    deviations.add(originalDate);
  }
  return { weekdays, end, deviations };
}

interface MappedOccupancyInput {
  dateKey: DateKey;
  rule: RecurrenceRule;
  seriesStartKey: DateKey;
  firstIndex: number;
  lastIndex: number | null;
  exceptions: Set<DateKey>;
  affectedWeekdays: Set<number>;
  affectedEnd: DateKey | null;
  deviations: Set<DateKey>;
  deltaDays: number;
}

function isMappedDateOccupied(input: MappedOccupancyInput): boolean {
  const {
    dateKey,
    rule,
    seriesStartKey,
    firstIndex,
    lastIndex,
    exceptions,
    affectedWeekdays,
    affectedEnd,
    deviations,
    deltaDays,
  } = input;
  const inRange = (index: number | null): index is number =>
    index !== null && index >= firstIndex && (lastIndex === null || index <= lastIndex);
  const isOccurrence = (date: DateKey): boolean => {
    if (exceptions.has(date)) return false;
    return inRange(occurrenceIndex(rule, seriesStartKey, date));
  };
  const isAffected = (date: DateKey): boolean =>
    affectedWeekdays.has(fromDateKey(date).getDay()) &&
    (affectedEnd === null || date <= affectedEnd) &&
    !deviations.has(date);
  if (isOccurrence(dateKey) && !isAffected(dateKey)) return true;
  const source = addDays(dateKey, -deltaDays);
  return isOccurrence(source) && isAffected(source);
}

function makeFollowingBlock(
  template: Block,
  id: BlockId,
  startDate: DateKey,
  startMinutes: number,
  duration: number,
  rule: string | null,
  exceptions: readonly DateKey[],
): Block {
  return blockSchema.parse({
    ...template,
    id,
    startTime: timestampFor(startDate, startMinutes),
    endTime: timestampFor(startDate, startMinutes + duration),
    isCompleted: false,
    recurrence: rule,
    recurrenceExceptions: [...exceptions],
  });
}

interface ContainedFollowingInput {
  block: Block;
  split: SplitSeriesResult;
  baseRule: string;
  protectedBlock: Block;
  movedProtectedBlock: Block;
  splitDate: DateKey;
  deltaDays: number;
  startMinutes: number;
  duration: number;
}

interface ContainedFollowingResult {
  blocks: Block[];
  deleteId: BlockId | null;
}

interface WeeklyFollowingInput {
  blockId: BlockId;
  split: SplitSeriesResult;
  rule: RecurrenceRule;
  seriesStartKey: DateKey;
  splitDate: DateKey;
  deltaDays: number;
  startMinutes: number;
  duration: number;
  existingCount: number | null;
  exceptionsSet: Set<DateKey>;
  pattern: AffectedPattern;
}

function firstWeekdayOccurrence(rule: RecurrenceRule, seriesStartKey: DateKey, weekday: number): DateKey {
  const weekStart = startOfWeek(seriesStartKey);
  const startDay = calendarDayNumber(seriesStartKey);
  const weekStartDay = calendarDayNumber(weekStart);
  const offset = (weekday + 6) % 7;
  if (weekStartDay + offset >= startDay) return addDays(weekStart, offset);
  return addDays(weekStart, rule.interval * 7 + offset);
}

function weekdaySlotIndex(firstW: DateKey, interval: number, dateKey: DateKey): number | null {
  const diff = calendarDayNumber(dateKey) - calendarDayNumber(firstW);
  if (diff < 0) return null;
  const step = interval * 7;
  if (diff % step !== 0) return null;
  return diff / step + 1;
}

function weekdaySlotDate(firstW: DateKey, interval: number, slotIndex: number): DateKey {
  return addDays(firstW, (slotIndex - 1) * interval * 7);
}

function weekdaySlotsUpTo(firstW: DateKey, interval: number, dateKey: DateKey): number {
  const diff = calendarDayNumber(dateKey) - calendarDayNumber(firstW);
  if (diff < 0) return 0;
  return Math.floor(diff / (interval * 7)) + 1;
}

function buildWeeklyFollowingBlocks(input: WeeklyFollowingInput): ContainedFollowingResult {
  const {
    blockId,
    split,
    rule,
    seriesStartKey,
    splitDate,
    deltaDays,
    startMinutes,
    duration,
    existingCount,
    exceptionsSet,
    pattern,
  } = input;
  const containedWeekdays = rule.weekdays
    ? [...new Set(rule.weekdays)].sort((a, b) => a - b)
    : [fromDateKey(seriesStartKey).getDay()];
  const affectedWeekdays = pattern.weekdays;
  const affectedEnd = pattern.end;
  const deviations = pattern.deviations;
  const interval = rule.interval;
  const step = interval * 7;
  const weekdayCount = containedWeekdays.length;
  const splitDay = calendarDayNumber(splitDate);
  const blocks: Block[] = [];

  for (const weekday of containedWeekdays) {
    const firstW = firstWeekdayOccurrence(rule, seriesStartKey, weekday);
    const firstWDay = calendarDayNumber(firstW);
    const globalFirst = occurrenceIndex(rule, seriesStartKey, firstW);
    if (globalFirst === null) continue;
    const countWInSeries =
      existingCount === null
        ? null
        : existingCount < globalFirst
          ? 0
          : Math.floor((existingCount - globalFirst) / weekdayCount) + 1;
    if (countWInSeries !== null && countWInSeries <= 0) continue;
    const slotsBeforeSplit =
      firstWDay >= splitDay ? 0 : Math.floor((splitDay - 1 - firstWDay) / step) + 1;
    const firstRemainingSlot = slotsBeforeSplit + 1;
    if (countWInSeries !== null && firstRemainingSlot > countWInSeries) continue;
    const inRemainingRange = (slotIndex: number): boolean =>
      slotIndex >= firstRemainingSlot && (countWInSeries === null || slotIndex <= countWInSeries);
    const exceptionsW: Array<{ date: DateKey; slot: number }> = [];
    for (const date of exceptionsSet) {
      if (fromDateKey(date).getDay() !== weekday) continue;
      const slot = weekdaySlotIndex(firstW, interval, date);
      if (slot === null || !inRemainingRange(slot)) continue;
      exceptionsW.push({ date, slot });
    }
    exceptionsW.sort((a, b) => a.slot - b.slot);
    const deviationsW: Array<{ date: DateKey; slot: number }> = [];
    for (const date of deviations) {
      if (exceptionsSet.has(date)) continue;
      if (fromDateKey(date).getDay() !== weekday) continue;
      const slot = weekdaySlotIndex(firstW, interval, date);
      if (slot === null || !inRemainingRange(slot)) continue;
      deviationsW.push({ date, slot });
    }
    deviationsW.sort((a, b) => a.slot - b.slot);
    const isAffected = affectedWeekdays.has(weekday);
    const mappedWeekday = isAffected ? (weekday + deltaDays) % 7 : weekday;
    const originalRuleString = buildWeeklyRule(interval, [weekday]);
    const mappedRuleString = buildWeeklyRule(interval, [mappedWeekday]);

    const buildSegment = (
      segmentFirstSlot: number,
      segmentLastSlot: number | null,
      segmentExceptions: Array<{ date: DateKey; slot: number }>,
      segmentDeviations: Array<{ date: DateKey; slot: number }>,
      mapped: boolean,
    ): void => {
      const excludedSlots = new Set<number>();
      for (const item of segmentExceptions) excludedSlots.add(item.slot);
      for (const item of segmentDeviations) excludedSlots.add(item.slot);
      let firstActualSlot = segmentFirstSlot;
      while (
        excludedSlots.has(firstActualSlot) &&
        (segmentLastSlot === null || firstActualSlot <= segmentLastSlot)
      ) {
        firstActualSlot += 1;
      }
      if (segmentLastSlot !== null && firstActualSlot > segmentLastSlot) return;
      const segmentSlots = segmentLastSlot === null ? null : segmentLastSlot - segmentFirstSlot + 1;
      const actualCount =
        segmentSlots === null
          ? null
          : segmentSlots - segmentExceptions.length - segmentDeviations.length;
      if (actualCount !== null && actualCount <= 0) return;
      const firstActualDate = weekdaySlotDate(firstW, interval, firstActualSlot);
      const startDate = mapped ? addDays(firstActualDate, deltaDays) : firstActualDate;
      const exceptions = new Set<DateKey>();
      for (const item of segmentExceptions) {
        if (item.slot < firstActualSlot) continue;
        exceptions.add(mapped ? addDays(item.date, deltaDays) : item.date);
      }
      for (const item of segmentDeviations) {
        if (item.slot < firstActualSlot) continue;
        exceptions.add(addDays(item.date, deltaDays));
      }
      const exceptionIndices: number[] = [];
      for (const date of exceptions) {
        const index = (calendarDayNumber(date) - calendarDayNumber(startDate)) / step + 1;
        if (Number.isInteger(index) && index >= 1) exceptionIndices.push(index);
      }
      const ruleString = mapped ? mappedRuleString : originalRuleString;
      const finalRule =
        actualCount === null
          ? ruleString
          : withRecurrenceCount(ruleString, countWithExceptions(actualCount, exceptionIndices));
      blocks.push(
        makeFollowingBlock(
          split.following,
          newBlockId(),
          startDate,
          startMinutes,
          duration,
          finalRule,
          [...exceptions].sort(),
        ),
      );
    };

    if (!isAffected) {
      buildSegment(firstRemainingSlot, countWInSeries, exceptionsW, [], false);
      continue;
    }

    let affectedLastSlot: number | null;
    if (affectedEnd === null) {
      affectedLastSlot = countWInSeries;
    } else {
      const slotsUpToEnd = weekdaySlotsUpTo(firstW, interval, affectedEnd);
      const affectedSlots = Math.max(0, slotsUpToEnd - slotsBeforeSplit);
      affectedLastSlot =
        countWInSeries === null
          ? slotsBeforeSplit + affectedSlots
          : Math.min(countWInSeries, slotsBeforeSplit + affectedSlots);
    }
    const hasAffectedSegment = affectedLastSlot === null || affectedLastSlot >= firstRemainingSlot;
    const affectedExceptions = hasAffectedSegment
      ? exceptionsW.filter((item) => affectedLastSlot === null || item.slot <= affectedLastSlot)
      : [];
    const affectedDeviations = hasAffectedSegment
      ? deviationsW.filter((item) => affectedLastSlot === null || item.slot <= affectedLastSlot)
      : [];
    if (hasAffectedSegment) {
      buildSegment(firstRemainingSlot, affectedLastSlot, affectedExceptions, affectedDeviations, true);
    }
    for (const item of affectedDeviations) {
      blocks.push(
        makeFollowingBlock(split.following, newBlockId(), item.date, startMinutes, duration, null, []),
      );
    }
    if (affectedEnd !== null) {
      const slotsUpToEnd = weekdaySlotsUpTo(firstW, interval, affectedEnd);
      const unaffectedFirstSlot = Math.max(firstRemainingSlot, slotsUpToEnd + 1);
      if (countWInSeries === null || unaffectedFirstSlot <= countWInSeries) {
        const unaffectedExceptions = exceptionsW.filter((item) => item.slot >= unaffectedFirstSlot);
        buildSegment(unaffectedFirstSlot, countWInSeries, unaffectedExceptions, [], false);
      }
    }
  }

  if (blocks.length === 0) {
    return { blocks: [], deleteId: split.before ? null : blockId };
  }
  return { blocks, deleteId: null };
}

interface DailyFollowingInput {
  blockId: BlockId;
  split: SplitSeriesResult;
  baseRule: string;
  rule: RecurrenceRule;
  seriesStartKey: DateKey;
  splitDate: DateKey;
  deltaDays: number;
  startMinutes: number;
  duration: number;
  existingCount: number | null;
  firstRemainingIndex: number;
  totalRemaining: number | null;
  exceptionsSet: Set<DateKey>;
  pattern: AffectedPattern;
}

function buildDailyFollowingBlocks(input: DailyFollowingInput): ContainedFollowingResult {
  const {
    blockId,
    split,
    baseRule,
    rule,
    seriesStartKey,
    splitDate,
    deltaDays,
    startMinutes,
    duration,
    existingCount,
    firstRemainingIndex,
    totalRemaining,
    exceptionsSet,
    pattern,
  } = input;
  const affectedWeekdays = pattern.weekdays;
  const affectedEnd = pattern.end;
  const deviations = pattern.deviations;
  const isAffectedDate = (date: DateKey): boolean =>
    affectedWeekdays.has(fromDateKey(date).getDay()) &&
    (affectedEnd === null || date <= affectedEnd) &&
    !deviations.has(date);
  const mappedDate = (date: DateKey): DateKey => (isAffectedDate(date) ? addDays(date, deltaDays) : date);
  const occupancyInput = (dateKey: DateKey): MappedOccupancyInput => ({
    dateKey,
    rule,
    seriesStartKey,
    firstIndex: firstRemainingIndex,
    lastIndex: existingCount,
    exceptions: exceptionsSet,
    affectedWeekdays,
    affectedEnd,
    deviations,
    deltaDays,
  });
  let firstActualIndex = firstRemainingIndex;
  while (
    (existingCount === null || firstActualIndex <= existingCount) &&
    exceptionsSet.has(occurrenceDateAt(rule, seriesStartKey, firstActualIndex))
  ) {
    firstActualIndex += 1;
  }
  if (existingCount !== null && firstActualIndex > existingCount) {
    return { blocks: [], deleteId: split.before ? null : blockId };
  }
  let followingStartDate: DateKey | null = null;
  let scanned = 0;
  for (
    let index = firstActualIndex;
    (existingCount === null || index <= existingCount) && scanned <= deltaDays;
    index += 1
  ) {
    const date = occurrenceDateAt(rule, seriesStartKey, index);
    if (exceptionsSet.has(date)) continue;
    scanned += 1;
    const mapped = mappedDate(date);
    if (followingStartDate === null || mapped < followingStartDate) followingStartDate = mapped;
  }
  if (followingStartDate === null) {
    return { blocks: [], deleteId: split.before ? null : blockId };
  }
  const exceptions = new Set<DateKey>();
  for (const date of exceptionsSet) {
    if (date < splitDate) continue;
    const index = occurrenceIndex(rule, seriesStartKey, date);
    if (index === null || index < firstRemainingIndex) continue;
    if (existingCount !== null && index > existingCount) continue;
    const mapped = mappedDate(date);
    if (mapped < followingStartDate) continue;
    if (isMappedDateOccupied(occupancyInput(mapped))) continue;
    exceptions.add(mapped);
  }
  for (const date of deviations) {
    if (exceptionsSet.has(date)) continue;
    const index = occurrenceIndex(rule, seriesStartKey, date);
    if (index === null || index < firstRemainingIndex) continue;
    if (existingCount !== null && index > existingCount) continue;
    const mapped = addDays(date, deltaDays);
    if (mapped < followingStartDate) continue;
    if (isMappedDateOccupied(occupancyInput(mapped))) continue;
    exceptions.add(mapped);
  }
  if (existingCount === null) {
    return {
      blocks: [
        makeFollowingBlock(
          split.following,
          newBlockId(),
          followingStartDate,
          startMinutes,
          duration,
          normalizeRecurrenceRule(baseRule),
          [...exceptions].sort(),
        ),
      ],
      deleteId: null,
    };
  }
  const startDay = calendarDayNumber(followingStartDate);
  const exceptionIndices: number[] = [];
  for (const date of exceptions) {
    const index = calendarDayNumber(date) - startDay + 1;
    if (index >= 1) exceptionIndices.push(index);
  }
  const finalCount = countWithExceptions(totalRemaining ?? 1, exceptionIndices);
  return {
    blocks: [
      makeFollowingBlock(
        split.following,
        newBlockId(),
        followingStartDate,
        startMinutes,
        duration,
        withRecurrenceCount(normalizeRecurrenceRule(baseRule), finalCount),
        [...exceptions].sort(),
      ),
    ],
    deleteId: null,
  };
}

function buildContainedFollowingBlocks(input: ContainedFollowingInput): ContainedFollowingResult | null {
  const {
    block,
    split,
    baseRule,
    protectedBlock,
    movedProtectedBlock,
    splitDate,
    deltaDays,
    startMinutes,
    duration,
  } = input;
  const rule = parseRecurrence(baseRule);
  if (!rule) return null;
  const seriesStartKey = dateKeyOfTimestamp(block.startTime);
  const existingCount = recurrenceCount(block.recurrence);
  const countBefore = countOccurrencesUpTo(rule, seriesStartKey, addDays(splitDate, -1));
  const firstRemainingIndex = countBefore + 1;
  const remainingCount = existingCount !== null ? existingCount - countBefore : null;
  const exceptionsSet = new Set(block.recurrenceExceptions);
  const remainingExceptionDates: DateKey[] = [];
  for (const date of exceptionsSet) {
    if (date < splitDate) continue;
    const index = occurrenceIndex(rule, seriesStartKey, date);
    if (index === null || index < firstRemainingIndex) continue;
    if (existingCount !== null && index > existingCount) continue;
    remainingExceptionDates.push(date);
  }
  const totalRemaining =
    remainingCount !== null ? remainingCount - remainingExceptionDates.length : null;
  if (totalRemaining !== null && totalRemaining <= 0) {
    return { blocks: [], deleteId: split.before ? null : block.id };
  }
  let firstActualIndex = firstRemainingIndex;
  while (
    (existingCount === null || firstActualIndex <= existingCount) &&
    exceptionsSet.has(occurrenceDateAt(rule, seriesStartKey, firstActualIndex))
  ) {
    firstActualIndex += 1;
  }
  if (existingCount !== null && firstActualIndex > existingCount) {
    return { blocks: [], deleteId: split.before ? null : block.id };
  }
  const firstActualDate = occurrenceDateAt(rule, seriesStartKey, firstActualIndex);
  if (deltaDays === 0) {
    const keptExceptions = remainingExceptionDates.filter((date) => date >= firstActualDate).sort();
    const finalRule =
      remainingCount !== null
        ? withRecurrenceCount(baseRule, (totalRemaining ?? 1) + keptExceptions.length)
        : normalizeRecurrenceRule(baseRule);
    return {
      blocks: [
        makeFollowingBlock(
          split.following,
          newBlockId(),
          firstActualDate,
          startMinutes,
          duration,
          finalRule,
          keptExceptions,
        ),
      ],
      deleteId: null,
    };
  }
  const lastSlotDate = existingCount !== null ? occurrenceDateAt(rule, seriesStartKey, existingCount) : null;
  const pattern = computeAffectedPattern(
    protectedBlock,
    movedProtectedBlock,
    splitDate,
    deltaDays,
    lastSlotDate !== null && isRepresentableDateKey(lastSlotDate) ? lastSlotDate : null,
  );
  if (!pattern) return null;
  if (rule.frequency === 'weekly') {
    return buildWeeklyFollowingBlocks({
      blockId: block.id,
      split,
      rule,
      seriesStartKey,
      splitDate,
      deltaDays,
      startMinutes,
      duration,
      existingCount,
      exceptionsSet,
      pattern,
    });
  }
  if (rule.frequency === 'daily' && rule.interval === 1) {
    return buildDailyFollowingBlocks({
      blockId: block.id,
      split,
      baseRule,
      rule,
      seriesStartKey,
      splitDate,
      deltaDays,
      startMinutes,
      duration,
      existingCount,
      firstRemainingIndex,
      totalRemaining,
      exceptionsSet,
      pattern,
    });
  }
  return null;
}

export function countOccurrencesBefore(block: Block, occurrenceDate: DateKey): number {
  if (!block.recurrence) return 0;
  const rule = parseRecurrence(block.recurrence);
  if (!rule) return 0;
  const seriesStart = dateKeyOfTimestamp(block.startTime);
  if (occurrenceDate <= seriesStart) return 0;
  const limit = recurrenceCount(block.recurrence);
  let count = 0;
  for (let cursor = seriesStart; cursor < occurrenceDate; cursor = addDays(cursor, 1)) {
    if (!matchesRecurrence(rule, cursor, seriesStart)) continue;
    count += 1;
    if (limit !== null && count >= limit) break;
  }
  return count;
}

export function truncateSeriesBefore(block: Block, occurrenceDate: DateKey): Block | null {
  if (!block.recurrence) return null;
  const countBefore = countOccurrencesBefore(block, occurrenceDate);
  if (countBefore === 0) return null;
  const existing = recurrenceCount(block.recurrence);
  if (existing !== null && countBefore >= existing) return block;
  return blockSchema.parse({ ...block, recurrence: withRecurrenceCount(block.recurrence, countBefore) });
}

export interface SplitSeriesResult {
  before: Block | null;
  following: Block;
}

export function splitSeriesForFollowing(block: Block, occurrenceDate: DateKey): SplitSeriesResult | null {
  if (!block.recurrence) return null;
  const countBefore = countOccurrencesBefore(block, occurrenceDate);
  const existing = recurrenceCount(block.recurrence);
  const before = countBefore > 0 ? truncateSeriesBefore(block, occurrenceDate) : null;
  const remaining = existing !== null ? existing - countBefore : null;
  const rule =
    remaining !== null
      ? withRecurrenceCount(block.recurrence, Math.max(1, remaining))
      : normalizeRecurrenceRule(block.recurrence);
  const nextOccurrence = expandBlock(block, occurrenceDate, addDays(occurrenceDate, 366))[0];
  const startDate = nextOccurrence?.dateKey ?? occurrenceDate;
  const startMinutes = nextOccurrence?.startMinutes ?? minutesOfDay(new Date(block.startTime));
  const duration = nextOccurrence
    ? nextOccurrence.endMinutes - nextOccurrence.startMinutes
    : Math.max(15, minutesBetween(block.startTime, block.endTime));
  const following = blockSchema.parse({
    ...block,
    id: newBlockId(),
    startTime: timestampFor(startDate, startMinutes),
    endTime: timestampFor(startDate, startMinutes + duration),
    isCompleted: false,
    recurrence: rule,
    recurrenceExceptions: block.recurrenceExceptions.filter((date) => date > occurrenceDate),
  });
  return { before, following };
}

function dayDiff(from: DateKey, to: DateKey): number {
  const a = fromDateKey(from);
  const b = fromDateKey(to);
  return Math.round(
    (Date.UTC(b.getFullYear(), b.getMonth(), b.getDate()) - Date.UTC(a.getFullYear(), a.getMonth(), a.getDate())) /
      86_400_000,
  );
}

function shiftTimestamp(timestamp: string, deltaDays: number, deltaMinutes: number): string {
  const date = new Date(timestamp);
  date.setDate(date.getDate() + deltaDays);
  date.setMinutes(date.getMinutes() + deltaMinutes);
  return date.toISOString();
}

export function applyBlockEdit(
  block: Block,
  occurrenceDate: DateKey,
  changes: Partial<Block>,
  scope: RecurrenceScope = 'occurrence',
): BlockMutation {
  if (!block.recurrence) {
    return { save: [blockSchema.parse({ ...block, ...changes })], delete: [] };
  }
  const occurrence = expandBlock(block, occurrenceDate, occurrenceDate).find((item) => item.block.id === block.id);
  if (!occurrence) return { save: [], delete: [] };
  if (scope === 'series') {
    const seriesStart = dateKeyOfTimestamp(block.startTime);
    const allDayChange = changes.isAllDay !== undefined && changes.isAllDay !== block.isAllDay;
    if (allDayChange) {
      if (changes.isAllDay) {
        return {
          save: [
            blockSchema.parse({
              ...block,
              ...changes,
              startTime: timestampFor(seriesStart, 0),
              endTime: timestampFor(addDays(seriesStart, 1), 0),
            }),
          ],
          delete: [],
        };
      }
      const newStart = changes.startTime ?? timestampFor(seriesStart, 9 * 60);
      const newEnd = changes.endTime ?? timestampFor(seriesStart, 10 * 60);
      const startDate = dateKeyOfTimestamp(newStart);
      const endDate = dateKeyOfTimestamp(newEnd);
      return {
        save: [
          blockSchema.parse({
            ...block,
            ...changes,
            startTime: timestampFor(seriesStart, minutesOfDay(new Date(newStart))),
            endTime: timestampFor(addDays(seriesStart, dayDiff(startDate, endDate)), minutesOfDay(new Date(newEnd))),
          }),
        ],
        delete: [],
      };
    }
    let nextChanges: Partial<Block> = { ...changes };
    if (changes.startTime !== undefined || changes.endTime !== undefined) {
      const newStart = changes.startTime ?? timestampFor(occurrenceDate, occurrence.startMinutes);
      const newEnd = changes.endTime ?? timestampFor(occurrenceDate, occurrence.endMinutes);
      const startDate = dateKeyOfTimestamp(newStart);
      const endDate = dateKeyOfTimestamp(newEnd);
      const deltaStartDays = dayDiff(occurrenceDate, startDate);
      const deltaEndDays = dayDiff(occurrenceDate, endDate);
      const deltaStartMinutes = minutesOfDay(new Date(newStart)) - occurrence.startMinutes;
      const deltaEndMinutes = minutesOfDay(new Date(newEnd)) - occurrence.endMinutes;
      const nextStart = shiftTimestamp(block.startTime, deltaStartDays, deltaStartMinutes);
      const nextEnd = shiftTimestamp(block.endTime, deltaEndDays, deltaEndMinutes);
      const nextStartDate = dateKeyOfTimestamp(nextStart);
      nextChanges = {
        ...changes,
        startTime: nextStart,
        endTime: nextEnd,
        recurrenceExceptions: block.recurrenceExceptions
          .map((date) => addDays(date, deltaStartDays))
          .filter((date) => date >= nextStartDate),
      };
    }
    return { save: [blockSchema.parse({ ...block, ...nextChanges })], delete: [] };
  }
  if (scope === 'following') {
    const targetDate = changes.startTime ? dateKeyOfTimestamp(changes.startTime) : occurrenceDate;
    const splitDate = targetDate < occurrenceDate ? targetDate : occurrenceDate;
    const split = splitSeriesForFollowing(block, splitDate);
    if (!split) return { save: [], delete: [] };
    const allDayChange = changes.isAllDay !== undefined && changes.isAllDay !== block.isAllDay;
    const followingChanges: Partial<Block> = allDayChange
      ? changes.isAllDay
        ? {
            ...changes,
            startTime: timestampFor(splitDate, 0),
            endTime: timestampFor(addDays(splitDate, 1), 0),
          }
        : {
            ...changes,
            startTime: changes.startTime ?? timestampFor(splitDate, 9 * 60),
            endTime: changes.endTime ?? timestampFor(splitDate, 10 * 60),
          }
      : { ...changes };
    const rule = changes.startTime
      ? ensureRecurrenceIncludesDate(split.following.recurrence ?? block.recurrence, targetDate)
      : split.following.recurrence;
    if (split.before === null) {
      return { save: [blockSchema.parse({ ...block, ...followingChanges, recurrence: rule })], delete: [] };
    }
    return {
      save: [split.before, blockSchema.parse({ ...split.following, ...followingChanges, recurrence: rule })],
      delete: [],
    };
  }
  const split = splitBlockOccurrence(block, occurrenceDate);
  if (!split) return { save: [], delete: [] };
  return {
    save: [split.series, blockSchema.parse({ ...split.single, ...changes })],
    delete: [],
  };
}

export function applyBlockMove(
  block: Block,
  occurrenceDate: DateKey,
  target: BlockMoveTarget,
  scope: RecurrenceScope = 'occurrence',
): BlockMutation {
  const occurrence = expandBlock(block, occurrenceDate, occurrenceDate).find((item) => item.block.id === block.id);
  if (!occurrence) return { save: [], delete: [] };
  const start = Math.max(0, Math.min(1440 - 15, Math.round(target.startMinutes)));
  const end = Math.max(start + 15, Math.min(1440, Math.round(target.endMinutes)));
  const targetStart = timestampFor(target.dateKey, start);
  const targetEnd = timestampFor(target.dateKey, end);
  if (!block.recurrence) {
    return { save: [blockSchema.parse({ ...block, startTime: targetStart, endTime: targetEnd })], delete: [] };
  }
  if (scope === 'series') {
    const deltaDays = dayDiff(occurrenceDate, target.dateKey);
    const deltaStartMinutes = start - occurrence.startMinutes;
    const deltaEndMinutes = end - occurrence.endMinutes;
    const nextStart = shiftTimestamp(block.startTime, deltaDays, deltaStartMinutes);
    const nextEnd = shiftTimestamp(block.endTime, deltaDays, deltaEndMinutes);
    const nextStartDate = dateKeyOfTimestamp(nextStart);
    return {
      save: [
        blockSchema.parse({
          ...block,
          startTime: nextStart,
          endTime: nextEnd,
          recurrenceExceptions: block.recurrenceExceptions
            .map((date) => addDays(date, deltaDays))
            .filter((date) => date >= nextStartDate),
        }),
      ],
      delete: [],
    };
  }
  if (scope === 'following') {
    const splitDate = target.dateKey < occurrenceDate ? target.dateKey : occurrenceDate;
    const split = splitSeriesForFollowing(block, splitDate);
    if (!split) return { save: [], delete: [] };
    const deltaDays = dayDiff(splitDate, target.dateKey);
    const movedExceptions = split.following.recurrenceExceptions
      .map((date) => addDays(date, deltaDays))
      .filter((date) => date >= target.dateKey);
    const rule = ensureRecurrenceIncludesDate(split.following.recurrence ?? block.recurrence, target.dateKey);
    if (split.before === null) {
      return {
        save: [
          blockSchema.parse({
            ...block,
            startTime: targetStart,
            endTime: targetEnd,
            recurrence: rule,
            recurrenceExceptions: movedExceptions,
          }),
        ],
        delete: [],
      };
    }
    return {
      save: [
        split.before,
        blockSchema.parse({
          ...split.following,
          startTime: targetStart,
          endTime: targetEnd,
          recurrence: rule,
          recurrenceExceptions: movedExceptions,
        }),
      ],
      delete: [],
    };
  }
  const split = splitBlockOccurrence(block, occurrenceDate);
  if (!split) return { save: [], delete: [] };
  return {
    save: [split.series, blockSchema.parse({ ...split.single, startTime: targetStart, endTime: targetEnd })],
    delete: [],
  };
}

export function applyBlockDelete(
  block: Block,
  occurrenceDate: DateKey,
  scope: RecurrenceScope = 'occurrence',
): BlockMutation {
  if (!block.recurrence || scope === 'series') return { save: [], delete: [block.id] };
  if (scope === 'following') {
    const before = truncateSeriesBefore(block, occurrenceDate);
    if (!before) return { save: [], delete: [block.id] };
    return { save: [before], delete: [] };
  }
  return {
    save: [
      blockSchema.parse({
        ...block,
        recurrenceExceptions: [...new Set([...block.recurrenceExceptions, occurrenceDate])],
      }),
    ],
    delete: [],
  };
}

export function applyBlockAllDayChange(
  block: Block,
  occurrenceDate: DateKey,
  toAllDay: boolean,
  scope: RecurrenceScope = 'occurrence',
): BlockMutation {
  const changes: Partial<Block> = toAllDay
    ? {
        isAllDay: true,
        startTime: timestampFor(occurrenceDate, 0),
        endTime: timestampFor(addDays(occurrenceDate, 1), 0),
      }
    : {
        isAllDay: false,
        startTime: timestampFor(occurrenceDate, 9 * 60),
        endTime: timestampFor(occurrenceDate, 10 * 60),
      };
  return applyBlockEdit(block, occurrenceDate, changes, scope);
}

export function applyBlockAllDayMove(
  block: Block,
  occurrenceDate: DateKey,
  targetDate: DateKey,
  scope: RecurrenceScope = 'occurrence',
): BlockMutation {
  if (!block.recurrence) {
    return { save: [blockToAllDay(block, targetDate)], delete: [] };
  }
  const moved = applyBlockMove(
    block,
    occurrenceDate,
    { dateKey: targetDate, startMinutes: 0, endMinutes: 1440 },
    scope,
  );
  const movedId = moved.save.find((item) => item.id !== block.id)?.id ?? block.id;
  return {
    save: moved.save.map((item) => {
      if (item.id !== movedId) return item;
      const dateKey = dateKeyOfTimestamp(item.startTime);
      return {
        ...item,
        isAllDay: true,
        startTime: timestampFor(dateKey, 0),
        endTime: timestampFor(addDays(dateKey, 1), 0),
      };
    }),
    delete: moved.delete,
  };
}

export function applyContainedBlockMoves(
  blocks: readonly Block[],
  protectedBlock: Block,
  occurrenceDate: DateKey,
  target: BlockMoveTarget,
  scope: RecurrenceScope = 'occurrence',
): BlockMutation {
  if (!protectedBlock.recurrence && scope !== 'occurrence') return { save: [], delete: [] };
  const original = expandBlock(protectedBlock, occurrenceDate, occurrenceDate).find(
    (item) => item.block.id === protectedBlock.id,
  );
  if (!original) return { save: [], delete: [] };
  const duration = original.endMinutes - original.startMinutes;
  if (target.endMinutes - target.startMinutes !== duration) return { save: [], delete: [] };
  const deltaMinutes = target.startMinutes - original.startMinutes;
  const splitDate = scope === 'following' && target.dateKey < occurrenceDate ? target.dateKey : occurrenceDate;
  const deltaDays = scope === 'following' ? dayDiff(splitDate, target.dateKey) : dayDiff(occurrenceDate, target.dateKey);
  if (deltaMinutes === 0 && deltaDays === 0) return { save: [], delete: [] };
  const affectedStart = scope === 'series' ? addDays(occurrenceDate, -366) : splitDate;
  const affectedEnd = scope === 'series' ? addDays(occurrenceDate, 366) : addDays(splitDate, 366);
  let affectedDates =
    scope === 'occurrence'
      ? [occurrenceDate]
      : expandBlock(protectedBlock, affectedStart, affectedEnd)
          .filter((occurrence) => occurrence.block.id === protectedBlock.id)
          .map((occurrence) => occurrence.dateKey);
  let movedProtectedBlock: Block | null = null;
  if (scope !== 'occurrence') {
    const movedProtected = applyBlockMove(protectedBlock, occurrenceDate, target, scope);
    const movedBlock = movedProtected.save.find((item) => item.id !== protectedBlock.id) ?? movedProtected.save[0];
    if (movedBlock) {
      movedProtectedBlock = movedBlock;
      const mappedOccurrence = addDays(occurrenceDate, deltaDays);
      const movedStart = scope === 'series' ? addDays(mappedOccurrence, -366) : splitDate;
      const movedEnd = scope === 'series' ? addDays(mappedOccurrence, 366) : addDays(splitDate, 366);
      const movedDates = new Set(
        expandBlock(movedBlock, movedStart, movedEnd).map((occurrence) => occurrence.dateKey),
      );
      affectedDates = affectedDates.filter((date) => movedDates.has(addDays(date, deltaDays)));
    }
  }
  const affectedDateSet = new Set(affectedDates);
  const containedBlocks = new Map<BlockId, Block>();
  for (const dateKey of affectedDates) {
    for (const occurrence of expandBlocks([...blocks], dateKey, dateKey)) {
      if (occurrence.block.id === protectedBlock.id) continue;
      if (occurrence.block.type === 'protected' || occurrence.block.isAllDay) continue;
      if (occurrence.startMinutes < original.startMinutes || occurrence.endMinutes > original.endMinutes) continue;
      containedBlocks.set(occurrence.block.id, occurrence.block);
    }
  }
  const save: Block[] = [];
  const remove: BlockId[] = [];
  for (const block of containedBlocks.values()) {
    if (!block.recurrence) {
      const dateKey = affectedDates.find((date) =>
        expandBlock(block, date, date).some(
          (occurrence) =>
            occurrence.block.id === block.id &&
            occurrence.startMinutes >= original.startMinutes &&
            occurrence.endMinutes <= original.endMinutes,
        ),
      );
      if (!dateKey) continue;
      const occurrence = expandBlock(block, dateKey, dateKey).find((item) => item.block.id === block.id);
      if (!occurrence) continue;
      const start = Math.max(0, Math.min(1440 - 15, occurrence.startMinutes + deltaMinutes));
      const end = Math.max(start + 15, Math.min(1440, occurrence.endMinutes + deltaMinutes));
      save.push(
        blockSchema.parse({
          ...block,
          startTime: timestampFor(addDays(dateKey, deltaDays), start),
          endTime: timestampFor(addDays(dateKey, deltaDays), end),
        }),
      );
      continue;
    }
    if (scope === 'occurrence' || !protectedBlock.recurrence) {
      const occurrence = expandBlock(block, occurrenceDate, occurrenceDate).find((item) => item.block.id === block.id);
      if (!occurrence) continue;
      const split = splitBlockOccurrence(block, occurrenceDate);
      if (!split) continue;
      const start = Math.max(0, Math.min(1440 - 15, occurrence.startMinutes + deltaMinutes));
      const end = Math.max(start + 15, Math.min(1440, occurrence.endMinutes + deltaMinutes));
      save.push(
        split.series,
        blockSchema.parse({
          ...split.single,
          startTime: timestampFor(addDays(occurrenceDate, deltaDays), start),
          endTime: timestampFor(addDays(occurrenceDate, deltaDays), end),
        }),
      );
      continue;
    }
    if (scope === 'series') {
      const newStart = shiftTimestamp(block.startTime, deltaDays, deltaMinutes);
      const newEnd = shiftTimestamp(block.endTime, deltaDays, deltaMinutes);
      const newStartDate = dateKeyOfTimestamp(newStart);
      const exceptions = block.recurrenceExceptions
        .map((date) => addDays(date, deltaDays))
        .filter((date) => date >= newStartDate);
      save.push(
        blockSchema.parse({
          ...block,
          startTime: newStart,
          endTime: newEnd,
          recurrenceExceptions: exceptions,
        }),
      );
      continue;
    }
    const split = splitSeriesForFollowing(block, splitDate);
    if (!split) continue;
    const baseRule = split.following.recurrence ?? block.recurrence;
    const startMinutes = minutesOfDay(new Date(split.following.startTime)) + deltaMinutes;
    const duration = Math.max(15, minutesBetween(split.following.startTime, split.following.endTime));
    const built = movedProtectedBlock
      ? buildContainedFollowingBlocks({
          block,
          split,
          baseRule,
          protectedBlock,
          movedProtectedBlock,
          splitDate,
          deltaDays,
          startMinutes,
          duration,
        })
      : null;
    if (built) {
      if (split.before) save.push(split.before);
      const ordered = [...built.blocks].sort(
        (a, b) => a.startTime.localeCompare(b.startTime) || a.id.localeCompare(b.id),
      );
      ordered.forEach((followingBlock, index) => {
        if (split.before) {
          save.push(
            blockSchema.parse({
              ...followingBlock,
              id: index === 0 ? split.following.id : followingBlock.id,
            }),
          );
        } else {
          save.push(
            blockSchema.parse({
              ...followingBlock,
              id: index === 0 ? block.id : followingBlock.id,
              isCompleted: index === 0 ? block.isCompleted : followingBlock.isCompleted,
            }),
          );
        }
      });
      if (built.deleteId) remove.push(built.deleteId);
      continue;
    }
    const remainingCount = recurrenceCount(baseRule);
    let remainingExceptionCount = 0;
    if (remainingCount !== null) {
      const blockRule = parseRecurrence(block.recurrence);
      const existingCount = recurrenceCount(block.recurrence);
      if (blockRule && existingCount !== null) {
        const seriesStart = dateKeyOfTimestamp(block.startTime);
        const firstRemainingIndex = countOccurrencesBefore(block, splitDate) + 1;
        for (const date of block.recurrenceExceptions) {
          if (date < splitDate) continue;
          const index = occurrenceIndex(blockRule, seriesStart, date);
          if (index === null || index < firstRemainingIndex) continue;
          if (index > existingCount) continue;
          remainingExceptionCount += 1;
        }
      }
    }
    const actualRemainingCount =
      remainingCount !== null ? Math.max(0, remainingCount - remainingExceptionCount) : null;
    if (actualRemainingCount !== null && actualRemainingCount <= 0) {
      if (split.before) save.push(split.before);
      else remove.push(block.id);
      continue;
    }
    const parsedBase = parseRecurrence(baseRule);
    const gapDays = parsedBase ? (parsedBase.frequency === 'daily' ? parsedBase.interval : parsedBase.interval * 7) : 7;
    const horizonDays =
      remainingCount !== null ? Math.min(366 * 100, Math.max(366, remainingCount * gapDays + gapDays)) : 366;
    let blockAffectedDates = affectedDates;
    let blockAffectedDateSet = affectedDateSet;
    if (remainingCount !== null && deltaDays !== 0 && movedProtectedBlock) {
      const blockEnd = addDays(splitDate, horizonDays);
      const movedDates = new Set(
        expandBlock(movedProtectedBlock, splitDate, addDays(blockEnd, deltaDays)).map(
          (occurrence) => occurrence.dateKey,
        ),
      );
      blockAffectedDates = expandBlock(protectedBlock, splitDate, blockEnd)
        .filter((occurrence) => occurrence.block.id === protectedBlock.id)
        .map((occurrence) => occurrence.dateKey)
        .filter((date) => movedDates.has(addDays(date, deltaDays)));
      blockAffectedDateSet = new Set(blockAffectedDates);
    }
    const mappedDates = new Set<DateKey>();
    let followingStartDate: DateKey | null = null;
    let followingEndDate: DateKey | null = null;
    for (const occurrence of expandBlock(block, splitDate, addDays(splitDate, horizonDays))) {
      const mappedDate = blockAffectedDateSet.has(occurrence.dateKey)
        ? addDays(occurrence.dateKey, deltaDays)
        : occurrence.dateKey;
      mappedDates.add(mappedDate);
      if (followingStartDate === null || mappedDate < followingStartDate) followingStartDate = mappedDate;
      if (followingEndDate === null || mappedDate > followingEndDate) followingEndDate = mappedDate;
    }
    const startDate =
      followingStartDate ?? dateKeyOfTimestamp(shiftTimestamp(split.following.startTime, deltaDays, 0));
    const newStart = timestampFor(startDate, startMinutes);
    const newEnd = timestampFor(startDate, startMinutes + duration);
    const newStartDate = dateKeyOfTimestamp(newStart);
    const rule = ensureRecurrenceIncludesDate(
      shiftContainedWeekdays(baseRule, deltaDays, blockAffectedDates),
      newStartDate,
    );
    const exceptions = new Set<DateKey>();
    let generatedExceptionCount = 0;
    if (parseRecurrence(rule)?.weekdays && followingStartDate !== null && followingEndDate !== null) {
      const generated = blockSchema.parse({
        ...split.following,
        startTime: newStart,
        endTime: newEnd,
        recurrence: withoutRecurrenceCount(rule),
        recurrenceExceptions: [],
      });
      for (const occurrence of expandBlock(generated, followingStartDate, followingEndDate)) {
        if (!mappedDates.has(occurrence.dateKey)) {
          exceptions.add(occurrence.dateKey);
          generatedExceptionCount += 1;
        }
      }
    }
    const affectedWeekdays = new Set(blockAffectedDates.map((date) => fromDateKey(date).getDay()));
    for (const date of block.recurrenceExceptions) {
      if (date <= splitDate) continue;
      const mappedDate = affectedWeekdays.has(fromDateKey(date).getDay()) ? addDays(date, deltaDays) : date;
      if (mappedDate >= newStartDate && !mappedDates.has(mappedDate)) exceptions.add(mappedDate);
    }
    const parsedRule = parseRecurrence(rule);
    const exceptionIndices: number[] = [];
    if (parsedRule && !parsedRule.weekdays) {
      for (const date of exceptions) {
        const index = occurrenceIndex(parsedRule, newStartDate, date);
        if (index !== null && index >= 1) exceptionIndices.push(index);
      }
    }
    const finalRule =
      remainingCount !== null
        ? withRecurrenceCount(
            rule,
            parsedRule?.weekdays
              ? Math.max(1, mappedDates.size + generatedExceptionCount)
              : countWithExceptions(Math.max(1, actualRemainingCount ?? 1), exceptionIndices),
          )
        : rule;
    const exceptionDates = [...exceptions].sort();
    if (split.before) {
      save.push(split.before);
      save.push(
        blockSchema.parse({
          ...split.following,
          startTime: newStart,
          endTime: newEnd,
          recurrence: finalRule,
          recurrenceExceptions: exceptionDates,
        }),
      );
    } else {
      save.push(
        blockSchema.parse({
          ...block,
          startTime: newStart,
          endTime: newEnd,
          recurrence: finalRule,
          recurrenceExceptions: exceptionDates,
        }),
      );
    }
  }
  return { save, delete: remove };
}

export interface CalendarVisibilitySettings {
  protectedTimeVisible: boolean;
  protectedTimeScope: CalendarSettings['protectedTimeScope'];
  showScheduledTasks: boolean;
  showTasksFinishedToday: boolean;
  showAllFinishedTasks: boolean;
  weekStartsOn?: 'monday' | 'sunday';
}

function endOfWeekKey(dateKey: DateKey, weekStartsOn: 'monday' | 'sunday'): DateKey {
  const day = fromDateKey(dateKey).getDay();
  const startDay = weekStartsOn === 'sunday' ? 0 : 1;
  const offset = (day - startDay + 7) % 7;
  return addDays(dateKey, 6 - offset);
}

export function isTaskBlock(block: Block): boolean {
  return block.type === 'task' || block.type === 'habit' || block.taskId !== null;
}

export function isOccurrenceVisible(input: {
  block: Block;
  occurrenceDate: DateKey;
  todayKey: DateKey;
  settings: CalendarVisibilitySettings;
  task?: Task | null;
}): boolean {
  const { block, occurrenceDate, todayKey, settings, task } = input;
  if (block.type === 'protected') {
    if (!settings.protectedTimeVisible) return false;
    if (settings.protectedTimeScope === 'remaining-week') {
      return occurrenceDate >= todayKey && occurrenceDate <= endOfWeekKey(todayKey, settings.weekStartsOn ?? 'monday');
    }
    if (settings.protectedTimeScope === 'today') return occurrenceDate === todayKey;
    return true;
  }
  if (!isTaskBlock(block)) return true;
  if (!settings.showScheduledTasks) return false;
  const taskCompleted = task
    ? task.isHabit
      ? isTaskCompletedOn(task, occurrenceDate)
      : task.completedAt !== null
    : false;
  const completed = block.isCompleted || taskCompleted;
  if (!completed) return true;
  if (settings.showAllFinishedTasks) return true;
  let completedToday: boolean;
  if (block.recurrence) {
    const taskCompletedToday = task
      ? task.isHabit
        ? isTaskCompletedOn(task, todayKey)
        : task.completedAt !== null && dateKeyOfTimestamp(task.completedAt) === todayKey
      : true;
    completedToday = occurrenceDate === todayKey && taskCompletedToday;
  } else if (task?.isHabit) {
    completedToday = occurrenceDate === todayKey && isTaskCompletedOn(task, todayKey);
  } else if (task?.completedAt) {
    completedToday = dateKeyOfTimestamp(task.completedAt) === todayKey;
  } else {
    completedToday = occurrenceDate === todayKey;
  }
  return completedToday && settings.showTasksFinishedToday;
}

export function mergeBlockMutations(...mutations: BlockMutation[]): BlockMutation {
  const map = new Map<BlockId, Block | null>();
  for (const mutation of mutations) {
    for (const block of mutation.save) map.set(block.id, block);
    for (const id of mutation.delete) map.set(id, null);
  }
  const save: Block[] = [];
  const remove: BlockId[] = [];
  for (const [id, block] of map) {
    if (block) save.push(block);
    else remove.push(id);
  }
  return { save, delete: remove };
}

export async function applyBlockMutation(
  store: LocalStore,
  mutation: BlockMutation,
  description: string,
): Promise<UndoEntry> {
  const ids = new Set<BlockId>([...mutation.save.map((block) => block.id), ...mutation.delete]);
  const before = new Map<BlockId, Block | null>();
  for (const id of ids) before.set(id, await store.blocks.get(id));
  const after = new Map<BlockId, Block | null>();
  for (const block of mutation.save) after.set(block.id, block);
  for (const id of mutation.delete) after.set(id, null);
  const apply = async (state: Map<BlockId, Block | null>) => {
    for (const [id, block] of state) {
      if (block) await store.blocks.save(block);
      else await store.blocks.delete(id);
    }
  };
  await apply(after);
  return createUndoEntry(
    description,
    () => apply(before),
    () => apply(after),
  );
}

export async function createBlockInStore(
  store: LocalStore,
  block: Block,
  description = 'Created block',
): Promise<{ block: Block; entry: UndoEntry }> {
  const entry = await applyBlockMutation(store, { save: [block], delete: [] }, description);
  return { block, entry };
}

export async function editBlockInStore(
  store: LocalStore,
  block: Block,
  occurrenceDate: DateKey,
  changes: Partial<Block>,
  scope: RecurrenceScope = 'occurrence',
  description = 'Edited block',
): Promise<{ mutation: BlockMutation; entry: UndoEntry }> {
  const mutation = applyBlockEdit(block, occurrenceDate, changes, scope);
  const entry = await applyBlockMutation(store, mutation, description);
  return { mutation, entry };
}

export async function moveBlockInStore(
  store: LocalStore,
  block: Block,
  occurrenceDate: DateKey,
  target: BlockMoveTarget,
  scope: RecurrenceScope = 'occurrence',
  description = 'Moved block',
): Promise<{ mutation: BlockMutation; entry: UndoEntry }> {
  const mutation = applyBlockMove(block, occurrenceDate, target, scope);
  const entry = await applyBlockMutation(store, mutation, description);
  return { mutation, entry };
}

export async function deleteBlockInStore(
  store: LocalStore,
  block: Block,
  occurrenceDate: DateKey,
  scope: RecurrenceScope = 'occurrence',
  description = 'Deleted block',
): Promise<{ mutation: BlockMutation; entry: UndoEntry }> {
  const mutation = applyBlockDelete(block, occurrenceDate, scope);
  const entry = await applyBlockMutation(store, mutation, description);
  return { mutation, entry };
}

export async function duplicateBlockToNextDayInStore(
  store: LocalStore,
  block: Block,
  occurrenceDate: DateKey,
): Promise<{ block: Block; entry: UndoEntry }> {
  const copy = duplicateBlockToNextDay(block, occurrenceDate);
  const entry = await applyBlockMutation(store, { save: [copy], delete: [] }, 'Duplicated block to next day');
  return { block: copy, entry };
}

export async function pasteBlockInStore(
  store: LocalStore,
  source: Block,
  targetDate: DateKey,
  startMinutes: number,
): Promise<{ block: Block; entry: UndoEntry }> {
  const block = pasteBlockAt(source, targetDate, startMinutes);
  const entry = await applyBlockMutation(store, { save: [block], delete: [] }, 'Pasted block');
  return { block, entry };
}

export async function convertBlockAllDayInStore(
  store: LocalStore,
  block: Block,
  occurrenceDate: DateKey,
  toAllDay: boolean,
  scope: RecurrenceScope = 'occurrence',
  target?: { dateKey?: DateKey; startMinutes?: number; durationMinutes?: number },
): Promise<{ mutation: BlockMutation; entry: UndoEntry }> {
  let mutation: BlockMutation;
  if (toAllDay) {
    mutation = applyBlockAllDayChange(block, occurrenceDate, true, scope);
  } else {
    const dateKey = target?.dateKey ?? occurrenceDate;
    const startMinutes = target?.startMinutes ?? 9 * 60;
    const durationMinutes = target?.durationMinutes ?? 60;
    const start = Math.max(0, Math.min(1440 - 15, Math.round(startMinutes)));
    const end = Math.min(1440, start + Math.max(15, Math.round(durationMinutes)));
    mutation = applyBlockEdit(
      block,
      occurrenceDate,
      {
        isAllDay: false,
        startTime: timestampFor(dateKey, start),
        endTime: timestampFor(dateKey, end),
      },
      scope,
    );
  }
  const entry = await applyBlockMutation(store, mutation, toAllDay ? 'Moved block to all-day' : 'Moved block to calendar');
  return { mutation, entry };
}

export async function addBlockAsSubtaskInStore(
  store: LocalStore,
  block: Block,
  occurrenceDate: DateKey,
  targetTaskId: TaskId,
): Promise<{ subtask: Subtask; entry: UndoEntry } | null> {
  const target = await store.tasks.get(targetTaskId);
  if (!target) return null;
  const existing = (await store.subtasks.list()).filter((subtask) => subtask.taskId === targetTaskId);
  const subtask = createSubtask({ taskId: targetTaskId, title: block.title, order: nextOrder(existing) });
  const mutation = applyBlockDelete(block, occurrenceDate, block.recurrence ? 'occurrence' : 'series');
  const ids = new Set<BlockId>([...mutation.save.map((item) => item.id), ...mutation.delete]);
  const before = new Map<BlockId, Block | null>();
  for (const id of ids) before.set(id, await store.blocks.get(id));
  const after = new Map<BlockId, Block | null>();
  for (const item of mutation.save) after.set(item.id, item);
  for (const id of mutation.delete) after.set(id, null);
  const applyBlocks = async (state: Map<BlockId, Block | null>) => {
    for (const [id, item] of state) {
      if (item) await store.blocks.save(item);
      else await store.blocks.delete(id);
    }
  };
  await applyBlocks(after);
  await store.subtasks.save(subtask);
  const entry = createUndoEntry(
    `Added “${block.title}” as a subtask`,
    async () => {
      await store.subtasks.delete(subtask.id);
      await applyBlocks(before);
    },
    async () => {
      await applyBlocks(after);
      await store.subtasks.save(subtask);
    },
  );
  return { subtask, entry };
}

export function findFreeSlot(
  blocks: readonly Block[],
  dateKey: DateKey,
  durationMinutes: number,
  preferredStartMinutes = 9 * 60,
): number {
  const duration = Math.max(15, Math.ceil(Math.round(durationMinutes) / 15) * 15);
  const intervals = blocks
    .flatMap((block) => expandBlock(block, dateKey, dateKey))
    .filter((occurrence) => occurrence.dateKey === dateKey && !occurrence.block.isAllDay)
    .map((occurrence) => ({ start: occurrence.startMinutes, end: occurrence.endMinutes }))
    .sort((a, b) => a.start - b.start);
  let start = Math.max(0, Math.min(1440 - duration, Math.ceil(preferredStartMinutes / 15) * 15));
  for (let guard = 0; guard < 200; guard += 1) {
    const conflict = intervals.find((interval) => start < interval.end && start + duration > interval.start);
    if (!conflict) return start;
    const next = Math.ceil(conflict.end / 15) * 15;
    if (next + duration > 1440) return Math.max(0, Math.min(1440 - duration, Math.ceil(preferredStartMinutes / 15) * 15));
    start = next;
  }
  return Math.max(0, Math.min(1440 - duration, Math.ceil(preferredStartMinutes / 15) * 15));
}

function nextStackOrder(tasks: readonly Task[], dateKey: DateKey): number {
  return (
    tasks
      .filter((task) => task.plannedFor === dateKey)
      .reduce((max, task) => Math.max(max, task.plannedOrder ?? 0), -1) + 1
  );
}

export async function pinTaskToCalendarInStore(
  store: LocalStore,
  task: Task,
  dateKey: DateKey,
  startMinutes?: number,
): Promise<{ block: Block; entry: UndoEntry }> {
  const blocks = await store.blocks.list();
  const duration = task.estimatedMinutes ?? 60;
  const start = findFreeSlot(blocks, dateKey, duration, startMinutes ?? 9 * 60);
  const block = createBlock({
    title: task.title,
    dateKey,
    startMinutes: start,
    endMinutes: start + duration,
    type: task.isHabit ? 'habit' : 'task',
    goalId: task.goalId,
    taskId: task.id,
  });
  const entry = await applyBlockMutation(store, { save: [block], delete: [] }, `Pinned “${task.title}” to the calendar`);
  return { block, entry };
}

export async function unpinBlockToStackInStore(
  store: LocalStore,
  block: Block,
  occurrenceDate: DateKey,
): Promise<{ task: Task; entry: UndoEntry }> {
  const tasks = await store.tasks.list();
  const existingTask = block.taskId ? (tasks.find((task) => task.id === block.taskId) ?? null) : null;
  const beforeTask = existingTask;
  let task: Task;
  if (existingTask) {
    const plannedOrder =
      existingTask.plannedFor === occurrenceDate && existingTask.plannedOrder !== null
        ? existingTask.plannedOrder
        : nextStackOrder(tasks, occurrenceDate);
    task = { ...existingTask, plannedFor: occurrenceDate, plannedOrder };
  } else {
    const duration = block.isAllDay
      ? null
      : Math.max(15, Math.round(minutesBetween(block.startTime, block.endTime)));
    task = createTask({
      title: block.title,
      goalId: block.goalId,
      estimatedMinutes: duration,
      plannedFor: occurrenceDate,
      plannedOrder: nextStackOrder(tasks, occurrenceDate),
      isHabit: block.type === 'habit',
    });
  }
  const mutation = applyBlockDelete(block, occurrenceDate, block.recurrence ? 'occurrence' : 'series');
  const ids = new Set<BlockId>([...mutation.save.map((item) => item.id), ...mutation.delete]);
  const beforeBlocks = new Map<BlockId, Block | null>();
  for (const id of ids) beforeBlocks.set(id, await store.blocks.get(id));
  const afterBlocks = new Map<BlockId, Block | null>();
  for (const item of mutation.save) afterBlocks.set(item.id, item);
  for (const id of mutation.delete) afterBlocks.set(id, null);
  const applyBlocks = async (state: Map<BlockId, Block | null>) => {
    for (const [id, item] of state) {
      if (item) await store.blocks.save(item);
      else await store.blocks.delete(id);
    }
  };
  await applyBlocks(afterBlocks);
  await store.tasks.save(task);
  const entry = createUndoEntry(
    `Unpinned “${block.title}” from the Stack`,
    async () => {
      if (beforeTask) await store.tasks.save(beforeTask);
      else await store.tasks.delete(task.id);
      await applyBlocks(beforeBlocks);
    },
    async () => {
      await applyBlocks(afterBlocks);
      await store.tasks.save(task);
    },
  );
  return { task, entry };
}

export async function createTaskWithDeadlineInStore(
  store: LocalStore,
  dateKey: DateKey,
  options: { title?: string; goalId?: GoalId | null } = {},
): Promise<{ task: Task; entry: UndoEntry }> {
  const tasks = await store.tasks.list();
  const goalId = options.goalId ?? null;
  const task = createTask({
    title: options.title ?? 'New task',
    deadline: dateKey,
    goalId,
    order: nextOrder(tasks.filter((item) => item.goalId === goalId)),
  });
  await store.tasks.save(task);
  const entry = createUndoEntry(
    'Created task with deadline',
    () => store.tasks.delete(task.id),
    () => store.tasks.save(task),
  );
  return { task, entry };
}

export async function createRitualBlockInStore(
  store: LocalStore,
  kind: Ritual,
  dateKey: DateKey,
  startMinutes: number,
): Promise<{ block: Block; entry: UndoEntry }> {
  const block = createRitualBlock(kind, dateKey, startMinutes);
  const entry = await applyBlockMutation(store, { save: [block], delete: [] }, `Created ${ritualTitle(kind).toLowerCase()} block`);
  return { block, entry };
}

export async function saveTaskWithUndo(
  store: LocalStore,
  before: Task | null,
  after: Task,
  description: string,
): Promise<UndoEntry> {
  await store.tasks.save(after);
  return createUndoEntry(
    description,
    async () => {
      if (before) await store.tasks.save(before);
      else await store.tasks.delete(after.id);
    },
    () => store.tasks.save(after),
  );
}

export async function setBlockCompletionInStore(
  store: LocalStore,
  block: Block,
  occurrenceDate: DateKey,
  completed: boolean,
  task?: Task | null,
  now: Date = new Date(),
): Promise<{ block: Block; task: Task | null; entry: UndoEntry }> {
  const mutation = applyBlockEdit(block, occurrenceDate, { isCompleted: completed }, 'occurrence');
  const updatedBlock = mutation.save.find((item) => item.id !== block.id) ?? mutation.save[0] ?? block;
  const updatedTask =
    task && canCompleteTask(task) ? setTaskCompletion(task, completed, occurrenceDate, now.toISOString()) : null;
  const ids = new Set<BlockId>([...mutation.save.map((item) => item.id), ...mutation.delete]);
  const beforeBlocks = new Map<BlockId, Block | null>();
  for (const id of ids) beforeBlocks.set(id, await store.blocks.get(id));
  const afterBlocks = new Map<BlockId, Block | null>();
  for (const item of mutation.save) afterBlocks.set(item.id, item);
  for (const id of mutation.delete) afterBlocks.set(id, null);
  const applyBlocks = async (state: Map<BlockId, Block | null>) => {
    for (const [id, item] of state) {
      if (item) await store.blocks.save(item);
      else await store.blocks.delete(id);
    }
  };
  await applyBlocks(afterBlocks);
  if (updatedTask) await store.tasks.save(updatedTask);
  const entry = createUndoEntry(
    completed ? 'Completed block' : 'Reopened block',
    async () => {
      if (updatedTask && task) await store.tasks.save(task);
      await applyBlocks(beforeBlocks);
    },
    async () => {
      await applyBlocks(afterBlocks);
      if (updatedTask) await store.tasks.save(updatedTask);
    },
  );
  return { block: updatedBlock, task: updatedTask, entry };
}

export async function setTaskCompletionInStore(
  store: LocalStore,
  task: Task,
  completed: boolean,
  blocks: readonly Block[],
  dateKey: DateKey,
  now: Date = new Date(),
): Promise<{ task: Task; entry: UndoEntry }> {
  const updatedTask = setTaskCompletion(task, completed, dateKey, now.toISOString());
  const linked = blocks.filter(
    (block) =>
      block.taskId === task.id &&
      !block.recurrence &&
      (!task.isHabit || dateKeyOfTimestamp(block.startTime) === dateKey),
  );
  const mutation = mergeBlockMutations(
    ...linked.map((block) =>
      applyBlockEdit(block, dateKeyOfTimestamp(block.startTime), { isCompleted: completed }, 'occurrence'),
    ),
  );
  const ids = new Set<BlockId>([...mutation.save.map((item) => item.id), ...mutation.delete]);
  const beforeBlocks = new Map<BlockId, Block | null>();
  for (const id of ids) beforeBlocks.set(id, await store.blocks.get(id));
  const afterBlocks = new Map<BlockId, Block | null>();
  for (const item of mutation.save) afterBlocks.set(item.id, item);
  for (const id of mutation.delete) afterBlocks.set(id, null);
  const applyBlocks = async (state: Map<BlockId, Block | null>) => {
    for (const [id, item] of state) {
      if (item) await store.blocks.save(item);
      else await store.blocks.delete(id);
    }
  };
  await applyBlocks(afterBlocks);
  await store.tasks.save(updatedTask);
  const entry = createUndoEntry(
    completed ? 'Completed task' : 'Reopened task',
    async () => {
      await store.tasks.save(task);
      await applyBlocks(beforeBlocks);
    },
    async () => {
      await applyBlocks(afterBlocks);
      await store.tasks.save(updatedTask);
    },
  );
  return { task: updatedTask, entry };
}
