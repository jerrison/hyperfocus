import { toDateKey } from './date';
import type { GoalId } from './ids';

export const SPOTLIGHT_MODES = ['task', 'journal', 'coach'] as const;
export type SpotlightMode = (typeof SPOTLIGHT_MODES)[number];

export const SPOTLIGHT_PLACEHOLDER = 'Deep work tomorrow at 2pm for 90m #goal';
export const DEFAULT_QUICK_TASK_DURATION_MINUTES = 30;

export type QuickTaskMatchType = 'time' | 'duration' | 'goal';

export interface QuickTaskMatch {
  type: QuickTaskMatchType;
  text: string;
}

export type QuickTaskDateKind = 'planned' | 'deadline';

export interface ParsedQuickTask {
  title: string;
  startTime: Date | null;
  endTime: Date | null;
  durationMinutes: number | null;
  isAllDay: boolean;
  dateKind: QuickTaskDateKind | null;
  goalId: GoalId | null;
  goalTitle: string | null;
  raw: string;
  matches: QuickTaskMatch[];
}

export interface QuickTaskGoal {
  id: GoalId;
  name: string;
}

export interface ParseQuickTaskOptions {
  now?: Date;
  goals?: readonly QuickTaskGoal[];
  defaultDurationMinutes?: number;
}

const DURATION_RE = /\bfor\s+(\d+(?:\.\d+)?)\s*(minutes?|mins?|m|hours?|hrs?|h)\b/i;
const GOAL_RE = /#(\S+)/;
const DUE_PREFIX_RE = /\b(due\s+by|due|by)\s+$/i;
const TRAILING_PREP_RE = /\s*\b(at|by|in|on|for|from)\s*$/i;

const WEEKDAYS: Record<string, number> = {
  sunday: 0,
  sun: 0,
  monday: 1,
  mon: 1,
  tuesday: 2,
  tue: 2,
  tues: 2,
  wednesday: 3,
  wed: 3,
  thursday: 4,
  thu: 4,
  thur: 4,
  thurs: 4,
  friday: 5,
  fri: 5,
  saturday: 6,
  sat: 6,
};

const MONTHS: Record<string, number> = {
  jan: 0,
  january: 0,
  feb: 1,
  february: 1,
  mar: 2,
  march: 2,
  apr: 3,
  april: 3,
  may: 4,
  jun: 5,
  june: 5,
  jul: 6,
  july: 6,
  aug: 7,
  august: 7,
  sep: 8,
  sept: 8,
  september: 8,
  oct: 9,
  october: 9,
  nov: 10,
  november: 10,
  dec: 11,
  december: 11,
};

const MONTH_PATTERN =
  'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?';
const WEEKDAY_PATTERN =
  'monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tues?|wed|thur?s?|fri|sat|sun';

interface SpanMatch {
  index: number;
  length: number;
  text: string;
}

function removeSpan(input: string, index: number, length: number): string {
  return `${input.slice(0, index)}${input.slice(index + length)}`.replace(/\s{2,}/g, ' ').trim();
}

function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, 0, 0, 0);
}

function endOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), 23, 59, 59, 999);
}

function atTime(date: Date, hours: number, minutes: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), hours, minutes, 0, 0);
}

function addDaysDate(date: Date, days: number): Date {
  const next = new Date(date.getFullYear(), date.getMonth(), date.getDate(), date.getHours(), date.getMinutes(), 0, 0);
  next.setDate(next.getDate() + days);
  return next;
}

export function nextQuarterHour(date: Date): Date {
  const next = new Date(date.getTime());
  const minutes = date.getMinutes();
  const rounded = Math.ceil(minutes / 15) * 15;
  if (rounded >= 60) {
    next.setHours(date.getHours() + 1, 0, 0, 0);
  } else {
    next.setHours(date.getHours(), rounded, 0, 0);
  }
  return next;
}

function parseDuration(input: string): { minutes: number; match: SpanMatch } | null {
  const match = DURATION_RE.exec(input);
  if (!match || match.index === undefined) return null;
  const amount = Number.parseFloat(match[1] ?? '');
  if (!Number.isFinite(amount) || amount <= 0) return null;
  const unit = (match[2] ?? 'm').toLowerCase();
  const minutes = unit.startsWith('h') ? amount * 60 : amount;
  return {
    minutes: Math.round(minutes),
    match: { index: match.index, length: match[0].length, text: match[0] },
  };
}

function parseGoal(
  input: string,
  goals: readonly QuickTaskGoal[],
): { goalId: GoalId; goalTitle: string; match: SpanMatch } | null {
  const match = GOAL_RE.exec(input);
  if (!match || match.index === undefined) return null;
  const token = (match[1] ?? '').toLowerCase().replace(/-/g, ' ');
  const normalize = (name: string) => name.toLowerCase().replace(/-/g, ' ');
  const goal = goals.find((item) => normalize(item.name) === token);
  if (!goal) return null;
  return {
    goalId: goal.id,
    goalTitle: goal.name,
    match: { index: match.index, length: match[0].length, text: match[0] },
  };
}

interface TimeMatch {
  index: number;
  length: number;
  text: string;
  hours: number;
  minutes: number;
  explicitDate?: Date;
}

function parseTime(input: string, now: Date): TimeMatch | null {
  const candidates: TimeMatch[] = [];

  const meridiem = /\b(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i.exec(input);
  if (meridiem && meridiem.index !== undefined) {
    const rawHour = Number.parseInt(meridiem[1] ?? '', 10);
    const rawMinutes = meridiem[2] ? Number.parseInt(meridiem[2], 10) : 0;
    if (rawHour >= 1 && rawHour <= 12 && rawMinutes >= 0 && rawMinutes < 60) {
      const isPm = (meridiem[3] ?? '').toLowerCase() === 'pm';
      const hours = rawHour === 12 ? (isPm ? 12 : 0) : isPm ? rawHour + 12 : rawHour;
      candidates.push({
        index: meridiem.index,
        length: meridiem[0].length,
        text: meridiem[0],
        hours,
        minutes: rawMinutes,
      });
    }
  }

  const colon = /\b(?:at\s+)?([01]?\d|2[0-3]):([0-5]\d)\b/i.exec(input);
  if (colon && colon.index !== undefined) {
    candidates.push({
      index: colon.index,
      length: colon[0].length,
      text: colon[0],
      hours: Number.parseInt(colon[1] ?? '0', 10),
      minutes: Number.parseInt(colon[2] ?? '0', 10),
    });
  }

  const bareHour = /\bat\s+(\d{1,2})\b/i.exec(input);
  if (bareHour && bareHour.index !== undefined) {
    const raw = Number.parseInt(bareHour[1] ?? '', 10);
    if (raw >= 0 && raw <= 23) {
      const hours = raw >= 1 && raw <= 6 ? raw + 12 : raw;
      candidates.push({
        index: bareHour.index,
        length: bareHour[0].length,
        text: bareHour[0],
        hours,
        minutes: 0,
      });
    }
  }

  const named: readonly { pattern: RegExp; hours: number; minutes: number }[] = [
    { pattern: /\bnoon\b/i, hours: 12, minutes: 0 },
    { pattern: /\bmidnight\b/i, hours: 0, minutes: 0 },
    { pattern: /\bmorning\b/i, hours: 9, minutes: 0 },
    { pattern: /\bafternoon\b/i, hours: 14, minutes: 0 },
    { pattern: /\bevening\b/i, hours: 18, minutes: 0 },
  ];
  for (const item of named) {
    const match = item.pattern.exec(input);
    if (match && match.index !== undefined) {
      candidates.push({
        index: match.index,
        length: match[0].length,
        text: match[0],
        hours: item.hours,
        minutes: item.minutes,
      });
    }
  }

  const inTime = /\bin\s+(\d+(?:\.\d+)?)\s*(minutes?|mins?|m|hours?|hrs?|h)\b/i.exec(input);
  if (inTime && inTime.index !== undefined) {
    const amount = Number.parseFloat(inTime[1] ?? '');
    const unit = (inTime[2] ?? 'm').toLowerCase();
    if (Number.isFinite(amount) && amount > 0) {
      const ms = (unit.startsWith('h') ? amount * 3_600_000 : amount * 60_000);
      const target = new Date(now.getTime() + ms);
      candidates.push({
        index: inTime.index,
        length: inTime[0].length,
        text: inTime[0],
        hours: target.getHours(),
        minutes: target.getMinutes(),
        explicitDate: startOfDay(target),
      });
    }
  }

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => a.index - b.index || b.length - a.length);
  return candidates[0] ?? null;
}

interface DateMatch {
  index: number;
  length: number;
  text: string;
  date: Date;
  explicitTime?: { hours: number; minutes: number };
}

function makeValidDate(year: number, month: number, day: number): Date | null {
  const date = new Date(year, month, day, 0, 0, 0, 0);
  if (Number.isNaN(date.getTime())) return null;
  if (date.getFullYear() !== year || date.getMonth() !== month || date.getDate() !== day) return null;
  return date;
}

function parseDate(input: string, now: Date): DateMatch | null {
  const today = startOfDay(now);
  const candidates: DateMatch[] = [];

  const relative = /\b(today|tonight|tomorrow)\b/i.exec(input);
  if (relative && relative.index !== undefined) {
    const word = (relative[1] ?? '').toLowerCase();
    if (word === 'tonight') {
      const tonight = new Date(today.getFullYear(), today.getMonth(), today.getDate(), 20, 0, 0, 0);
      candidates.push({
        index: relative.index,
        length: relative[0].length,
        text: relative[0],
        date: now.getTime() >= tonight.getTime() ? addDaysDate(today, 1) : today,
        explicitTime: { hours: 20, minutes: 0 },
      });
    } else {
      candidates.push({
        index: relative.index,
        length: relative[0].length,
        text: relative[0],
        date: word === 'tomorrow' ? addDaysDate(today, 1) : today,
      });
    }
  }

  const nextWeek = /\bnext\s+week\b/i.exec(input);
  if (nextWeek && nextWeek.index !== undefined) {
    candidates.push({
      index: nextWeek.index,
      length: nextWeek[0].length,
      text: nextWeek[0],
      date: addDaysDate(today, 7),
    });
  }

  const inDays = /\bin\s+(\d+)\s*(days?|d|weeks?|w)\b/i.exec(input);
  if (inDays && inDays.index !== undefined) {
    const amount = Number.parseInt(inDays[1] ?? '0', 10);
    const unit = (inDays[2] ?? 'd').toLowerCase();
    if (amount > 0) {
      const days = unit.startsWith('w') ? amount * 7 : amount;
      candidates.push({
        index: inDays.index,
        length: inDays[0].length,
        text: inDays[0],
        date: addDaysDate(today, days),
      });
    }
  }

  const iso = /\b(\d{4})-(\d{2})-(\d{2})\b/.exec(input);
  if (iso && iso.index !== undefined) {
    const year = Number.parseInt(iso[1] ?? '0', 10);
    const month = Number.parseInt(iso[2] ?? '1', 10) - 1;
    const day = Number.parseInt(iso[3] ?? '1', 10);
    const date = makeValidDate(year, month, day);
    if (date) {
      candidates.push({ index: iso.index, length: iso[0].length, text: iso[0], date });
    }
  }

  const monthDay = new RegExp(`\\b(${MONTH_PATTERN})\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b`, 'i').exec(input);
  if (monthDay && monthDay.index !== undefined) {
    const month = MONTHS[(monthDay[1] ?? '').toLowerCase()];
    const day = Number.parseInt(monthDay[2] ?? '1', 10);
    if (month !== undefined && day >= 1 && day <= 31) {
      let date = makeValidDate(today.getFullYear(), month, day);
      if (date && date.getTime() < today.getTime()) date = makeValidDate(today.getFullYear() + 1, month, day);
      if (date) candidates.push({ index: monthDay.index, length: monthDay[0].length, text: monthDay[0], date });
    }
  }

  const dayMonth = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(${MONTH_PATTERN})\\b`, 'i').exec(input);
  if (dayMonth && dayMonth.index !== undefined) {
    const day = Number.parseInt(dayMonth[1] ?? '1', 10);
    const month = MONTHS[(dayMonth[2] ?? '').toLowerCase()];
    if (month !== undefined && day >= 1 && day <= 31) {
      let date = makeValidDate(today.getFullYear(), month, day);
      if (date && date.getTime() < today.getTime()) date = makeValidDate(today.getFullYear() + 1, month, day);
      if (date) candidates.push({ index: dayMonth.index, length: dayMonth[0].length, text: dayMonth[0], date });
    }
  }

  const slash = /\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/.exec(input);
  if (slash && slash.index !== undefined) {
    const month = Number.parseInt(slash[1] ?? '1', 10) - 1;
    const day = Number.parseInt(slash[2] ?? '1', 10);
    const yearRaw = slash[3] ? Number.parseInt(slash[3], 10) : today.getFullYear();
    const year = yearRaw < 100 ? 2000 + yearRaw : yearRaw;
    if (month >= 0 && month <= 11 && day >= 1 && day <= 31) {
      let date = makeValidDate(year, month, day);
      if (!slash[3] && date && date.getTime() < today.getTime()) date = makeValidDate(year + 1, month, day);
      if (date) candidates.push({ index: slash.index, length: slash[0].length, text: slash[0], date });
    }
  }

  const nextWeekday = new RegExp(`\\bnext\\s+(${WEEKDAY_PATTERN})\\b`, 'i').exec(input);
  if (nextWeekday && nextWeekday.index !== undefined) {
    const target = WEEKDAYS[(nextWeekday[1] ?? '').toLowerCase()];
    if (target !== undefined) {
      let delta = (target - today.getDay() + 7) % 7;
      if (delta === 0) delta = 7;
      candidates.push({
        index: nextWeekday.index,
        length: nextWeekday[0].length,
        text: nextWeekday[0],
        date: addDaysDate(today, delta),
      });
    }
  }

  const weekday = new RegExp(`\\b(${WEEKDAY_PATTERN})\\b`, 'i').exec(input);
  if (weekday && weekday.index !== undefined) {
    const target = WEEKDAYS[(weekday[1] ?? '').toLowerCase()];
    if (target !== undefined) {
      const delta = (target - today.getDay() + 7) % 7;
      candidates.push({
        index: weekday.index,
        length: weekday[0].length,
        text: weekday[0],
        date: addDaysDate(today, delta),
      });
    }
  }

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => a.index - b.index || b.length - a.length);
  return candidates[0] ?? null;
}

function combineDateAndTime(input: string, dateMatch: DateMatch | null, timeMatch: TimeMatch | null): {
  date: Date | null;
  hasExplicitTime: boolean;
  span: SpanMatch | null;
  dateKindPrefix: boolean;
} {
  if (dateMatch && timeMatch) {
    const dateStart = dateMatch.index;
    const dateEnd = dateMatch.index + dateMatch.length;
    const timeStart = timeMatch.index;
    const timeEnd = timeMatch.index + timeMatch.length;
    const between = (from: number, to: number) => input.slice(from, to);
    const adjacentAfter = timeStart >= dateEnd && /^[\s,]*((at|on|by)\s+)?$/i.test(between(dateEnd, timeStart));
    const adjacentBefore = dateStart >= timeEnd && /^[\s,]*((at|on|by)\s+)?$/i.test(between(timeEnd, dateStart));
    if (adjacentAfter || adjacentBefore) {
      const start = Math.min(dateStart, timeStart);
      const end = Math.max(dateEnd, timeEnd);
      return {
        date: dateMatch.date,
        hasExplicitTime: true,
        span: { index: start, length: end - start, text: input.slice(start, end) },
        dateKindPrefix: false,
      };
    }
  }
  if (dateMatch) {
    if (dateMatch.explicitTime) {
      return {
        date: dateMatch.date,
        hasExplicitTime: true,
        span: { index: dateMatch.index, length: dateMatch.length, text: dateMatch.text },
        dateKindPrefix: false,
      };
    }
    return {
      date: dateMatch.date,
      hasExplicitTime: false,
      span: { index: dateMatch.index, length: dateMatch.length, text: dateMatch.text },
      dateKindPrefix: false,
    };
  }
  if (timeMatch) {
    return {
      date: timeMatch.explicitDate ?? null,
      hasExplicitTime: true,
      span: { index: timeMatch.index, length: timeMatch.length, text: timeMatch.text },
      dateKindPrefix: false,
    };
  }
  return { date: null, hasExplicitTime: false, span: null, dateKindPrefix: false };
}

export function parseQuickTask(input: string, options: ParseQuickTaskOptions = {}): ParsedQuickTask {
  const now = options.now ?? new Date();
  const goals = options.goals ?? [];
  const defaultDuration = options.defaultDurationMinutes ?? DEFAULT_QUICK_TASK_DURATION_MINUTES;
  const raw = input;
  let remaining = input.trim();
  const matches: QuickTaskMatch[] = [];

  const goal = parseGoal(remaining, goals);
  if (goal) {
    matches.push({ type: 'goal', text: goal.match.text });
    remaining = removeSpan(remaining, goal.match.index, goal.match.length);
  }

  const duration = parseDuration(remaining);
  if (duration) {
    matches.push({ type: 'duration', text: duration.match.text });
    remaining = removeSpan(remaining, duration.match.index, duration.match.length);
  }

  const dateMatch = parseDate(remaining, now);
  const timeMatch = parseTime(remaining, now);
  const combined = combineDateAndTime(remaining, dateMatch, timeMatch);

  let startTime: Date | null = null;
  let endTime: Date | null = null;
  let durationMinutes: number | null = duration?.minutes ?? null;
  let isAllDay = false;
  let dateKind: QuickTaskDateKind | null = null;
  let dateKindPrefix = false;

  if (combined.span) {
    const baseSpan = combined.span;
    let dateSpan: SpanMatch = baseSpan;
    const before = remaining.slice(0, baseSpan.index);
    const dueMatch = DUE_PREFIX_RE.exec(before);
    if (dueMatch && dueMatch.index !== undefined) {
      dateKindPrefix = true;
      dateSpan = {
        index: dueMatch.index,
        length: baseSpan.index + baseSpan.length - dueMatch.index,
        text: remaining.slice(dueMatch.index, baseSpan.index + baseSpan.length),
      };
    }
    matches.push({ type: 'time', text: dateSpan.text });
    remaining = removeSpan(remaining, dateSpan.index, dateSpan.length);
  }

  if (combined.date && combined.hasExplicitTime) {
    if (dateKindPrefix) {
      isAllDay = true;
      startTime = startOfDay(combined.date);
      endTime = endOfDay(combined.date);
      dateKind = 'deadline';
      durationMinutes = null;
    } else {
      const explicit = timeMatch
        ? { hours: timeMatch.hours, minutes: timeMatch.minutes }
        : (dateMatch?.explicitTime ?? null);
      if (explicit) {
        startTime = atTime(combined.date, explicit.hours, explicit.minutes);
        const minutes = durationMinutes ?? defaultDuration;
        durationMinutes = minutes;
        endTime = new Date(startTime.getTime() + minutes * 60_000);
      }
    }
  } else if (combined.date && !combined.hasExplicitTime) {
    if (durationMinutes !== null && !dateKindPrefix) {
      startTime = atTime(combined.date, 12, 0);
      endTime = new Date(startTime.getTime() + durationMinutes * 60_000);
    } else {
      isAllDay = true;
      startTime = startOfDay(combined.date);
      endTime = endOfDay(combined.date);
      dateKind = dateKindPrefix ? 'deadline' : 'planned';
      if (dateKindPrefix) durationMinutes = null;
    }
  } else if (combined.hasExplicitTime && timeMatch) {
    const explicit = dateMatch?.explicitTime ?? { hours: timeMatch.hours, minutes: timeMatch.minutes };
    let baseDate: Date;
    if (timeMatch.explicitDate) {
      baseDate = timeMatch.explicitDate;
    } else {
      const candidate = atTime(now, explicit.hours, explicit.minutes);
      baseDate = candidate.getTime() > now.getTime() ? startOfDay(now) : addDaysDate(startOfDay(now), 1);
    }
    if (dateKindPrefix) {
      isAllDay = true;
      startTime = startOfDay(baseDate);
      endTime = endOfDay(baseDate);
      dateKind = 'deadline';
      durationMinutes = null;
    } else {
      startTime = atTime(baseDate, explicit.hours, explicit.minutes);
      const minutes = durationMinutes ?? defaultDuration;
      durationMinutes = minutes;
      endTime = new Date(startTime.getTime() + minutes * 60_000);
    }
  } else if (durationMinutes !== null) {
    startTime = nextQuarterHour(now);
    endTime = new Date(startTime.getTime() + durationMinutes * 60_000);
  }

  let title = remaining.replace(TRAILING_PREP_RE, '').replace(/\s{2,}/g, ' ').trim();
  if (!title) title = 'Untitled';

  return {
    title,
    startTime,
    endTime,
    durationMinutes,
    isAllDay,
    dateKind,
    goalId: goal?.goalId ?? null,
    goalTitle: goal?.goalTitle ?? null,
    raw,
    matches,
  };
}

export function goalTokenQuery(input: string): string | null {
  const match = /#(\S*)$/.exec(input);
  return match ? (match[1] ?? '') : null;
}

export function stripToken(input: string, token: string): string {
  const index = input.indexOf(token);
  if (index === -1) return input;
  return removeSpan(input, index, token.length);
}

export function filterGoalsForToken<T extends QuickTaskGoal>(goals: readonly T[], query: string): T[] {
  const normalized = query.toLowerCase();
  if (normalized.length === 0) return [...goals];
  return goals.filter((goal) => {
    const name = goal.name.toLowerCase();
    return name.startsWith(normalized) || name.includes(normalized);
  });
}

export function formatQuickTaskWhen(parsed: ParsedQuickTask): string | null {
  if (!parsed.startTime) return null;
  const date = parsed.startTime;
  const dateLabel = date.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  if (parsed.isAllDay) return `${dateLabel} · All day`;
  const time = date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  const end = parsed.endTime;
  const endTime = end ? end.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) : null;
  return endTime ? `${dateLabel} · ${time} – ${endTime}` : `${dateLabel} · ${time}`;
}

export function quickTaskDateKey(parsed: ParsedQuickTask): string | null {
  return parsed.startTime ? toDateKey(parsed.startTime) : null;
}
