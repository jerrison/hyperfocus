import { addDays, toDateKey } from './date';
import type { DateKey, Goal, Task } from './domain';
import type { GoalId } from './ids';
import type { LocalStore } from './store';
import { createTask, nextOrder } from './tasks';

export interface BraindumpDraft {
  key: string;
  title: string;
  goalId: GoalId | null;
  goalName: string | null;
  estimatedMinutes: number | null;
  deadline: DateKey | null;
  notes: string;
}

export type BraindumpHighlightKind = 'title' | 'date' | 'duration' | 'goal';

export interface BraindumpHighlight {
  draftKey: string;
  kind: BraindumpHighlightKind;
  start: number;
  end: number;
  text: string;
}

export interface BraindumpResult {
  drafts: BraindumpDraft[];
  skippedLines: number;
  hadContent: boolean;
  highlights: BraindumpHighlight[];
}

interface TextSegment {
  text: string;
  start: number;
  end: number;
}

interface TextRange {
  start: number;
  end: number;
}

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

const STOPWORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'that',
  'this',
  'from',
  'into',
  'about',
  'have',
  'need',
  'todo',
  'task',
  'some',
  'then',
  'also',
  'just',
  'make',
  'get',
  'all',
  'one',
  'out',
  'not',
  'but',
  'are',
  'was',
  'will',
  'can',
  'should',
  'must',
  'today',
  'tomorrow',
  'week',
]);

function nextWeekday(todayKey: DateKey, weekday: number, includeToday = false): DateKey {
  const [year, month, day] = todayKey.split('-').map(Number);
  const date = new Date(year ?? 1970, (month ?? 1) - 1, day ?? 1, 12);
  const current = date.getDay();
  let delta = (weekday - current + 7) % 7;
  if (delta === 0 && !includeToday) delta = 7;
  return addDays(todayKey, delta);
}

function isValidDateKey(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
}

function stripListMarker(value: string): string {
  const trimmed = value.replace(/^\s+/, '');
  if (/^[-*•]\s*$/.test(trimmed) || /^\d+[.)]\s*$/.test(trimmed)) return '';
  return trimmed
    .replace(/^[-*•]\s*/, '')
    .replace(/^\d+[.)]\s+/, '')
    .replace(/^\[\s*[xX ]?\s*\]\s*/, '')
    .trim();
}

const ABBREVIATIONS = /\b(?:Dr|Mr|Mrs|Ms|Prof|Sr|Jr|St|vs|etc|e\.g|i\.e|No|Fig|approx|dept|Inc|Ltd|Co|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)\./gi;

function splitLines(text: string): TextSegment[] {
  const segments: TextSegment[] = [];
  let lineStart = 0;
  for (const rawLine of text.split('\n')) {
    const protectedLine = rawLine
      .replace(ABBREVIATIONS, (match) => `${match.slice(0, -1)}\u0000`)
      .replace(/^(\s*\d+[.)])\s+/, (match) => `${match.slice(0, -1)}\u0001`);
    const pushPart = (from: number, to: number) => {
      const restored = protectedLine.slice(from, to).replace(/\u0000/g, '.').replace(/\u0001/g, ' ');
      const trimmed = restored.trim();
      if (!trimmed) return;
      const leading = restored.length - restored.trimStart().length;
      const start = lineStart + from + leading;
      segments.push({ text: trimmed, start, end: start + trimmed.length });
    };
    let cursor = 0;
    const splitter = /(?<=[.!?])\s+(?=[A-Z])/g;
    let match: RegExpExecArray | null;
    while ((match = splitter.exec(protectedLine))) {
      pushPart(cursor, match.index);
      cursor = match.index + match[0].length;
    }
    pushPart(cursor, protectedLine.length);
    lineStart += rawLine.length + 1;
  }
  return segments;
}

function parseDeadline(text: string, todayKey: DateKey): { deadline: DateKey | null; rest: string; range: TextRange | null } {
  const patterns: { regex: RegExp; resolve: (match: RegExpExecArray) => DateKey | null }[] = [
    {
      regex: /\b(?:by|due(?:\s+by)?|before)\s+(\d{4}-\d{2}-\d{2})\b/i,
      resolve: (match) => {
        const value = match[1] ?? '';
        return isValidDateKey(value) ? (value as DateKey) : null;
      },
    },
    {
      regex: /\b(?:by|due(?:\s+by)?|before)\s+(\d{1,2})\/(\d{1,2})\b/i,
      resolve: (match) => {
        const [year] = todayKey.split('-').map(Number);
        const month = Number(match[1]);
        const day = Number(match[2]);
        if (month < 1 || month > 12 || day < 1 || day > 31) return null;
        const candidate = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}` as DateKey;
        if (!isValidDateKey(candidate)) return null;
        return candidate < todayKey ? (addDays(candidate, 365) as DateKey) : candidate;
      },
    },
    {
      regex: /\b(?:by|due(?:\s+by)?|before)\s+(today|tonight|tomorrow|next week|next\s+(?:sun(?:day)?|mon(?:day)?|tues?(?:day)?|wed(?:nesday)?|thu(?:rs?)?(?:day)?|fri(?:day)?|sat(?:urday)?)|(?:sun(?:day)?|mon(?:day)?|tues?(?:day)?|wed(?:nesday)?|thu(?:rs?)?(?:day)?|fri(?:day)?|sat(?:urday)?))\b/i,
      resolve: (match) => {
        const token = (match[1] ?? '').toLowerCase().replace(/\s+/g, ' ');
        if (token === 'today' || token === 'tonight') return todayKey;
        if (token === 'tomorrow') return addDays(todayKey, 1);
        if (token === 'next week') return addDays(todayKey, 7);
        const weekdayToken = token.replace(/^next\s+/, '');
        const weekday = WEEKDAYS[weekdayToken];
        if (weekday === undefined) return null;
        return nextWeekday(todayKey, weekday, !token.startsWith('next '));
      },
    },
  ];
  for (const pattern of patterns) {
    const match = pattern.regex.exec(text);
    if (!match) continue;
    const deadline = pattern.resolve(match);
    if (!deadline) continue;
    const rest = `${text.slice(0, match.index)} ${text.slice(match.index + match[0].length)}`.replace(/\s+/g, ' ').trim();
    return { deadline, rest, range: { start: match.index, end: match.index + match[0].length } };
  }
  const bare = /\b(today|tonight|tomorrow)\b/i.exec(text);
  if (bare) {
    const token = (bare[1] ?? '').toLowerCase();
    const deadline = token === 'tomorrow' ? addDays(todayKey, 1) : todayKey;
    const rest = `${text.slice(0, bare.index)} ${text.slice(bare.index + bare[0].length)}`.replace(/\s+/g, ' ').trim();
    return { deadline, rest, range: { start: bare.index, end: bare.index + bare[0].length } };
  }
  return { deadline: null, rest: text, range: null };
}

function parseEstimate(text: string): { estimatedMinutes: number | null; rest: string; range: TextRange | null } {
  const hourMatch = /\b(?:for\s+)?(\d+(?:\.\d+)?)\s*(?:h|hr|hrs|hour|hours)\b/i.exec(text);
  if (hourMatch) {
    const minutes = Math.round(Number(hourMatch[1]) * 60);
    if (minutes > 0) {
      const rest = `${text.slice(0, hourMatch.index)} ${text.slice(hourMatch.index + hourMatch[0].length)}`.replace(/\s+/g, ' ').trim();
      return { estimatedMinutes: minutes, rest, range: { start: hourMatch.index, end: hourMatch.index + hourMatch[0].length } };
    }
  }
  const minuteMatch = /\b(?:for\s+)?(\d+)\s*(?:m|min|mins|minute|minutes)\b/i.exec(text);
  if (minuteMatch) {
    const minutes = Number(minuteMatch[1]);
    if (minutes > 0) {
      const rest = `${text.slice(0, minuteMatch.index)} ${text.slice(minuteMatch.index + minuteMatch[0].length)}`.replace(/\s+/g, ' ').trim();
      return { estimatedMinutes: minutes, rest, range: { start: minuteMatch.index, end: minuteMatch.index + minuteMatch[0].length } };
    }
  }
  return { estimatedMinutes: null, rest: text, range: null };
}

function normalize(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
}

function matchGoalToken(token: string, goals: readonly Goal[]): Goal | null {
  const query = normalize(token);
  if (!query) return null;
  const candidates = goals.filter((goal) => !goal.archived && goal.kind !== 'inbox');
  const exact = candidates.find((goal) => normalize(goal.name) === query);
  if (exact) return exact;
  const prefix = candidates.find((goal) => normalize(goal.name).startsWith(query));
  if (prefix) return prefix;
  const contains = candidates.find((goal) => normalize(goal.name).includes(query));
  return contains ?? null;
}

function autoAssignGoal(title: string, goals: readonly Goal[]): Goal | null {
  const titleWords = new Set(
    normalize(title)
      .split(' ')
      .filter((word) => word.length > 2 && !STOPWORDS.has(word)),
  );
  if (titleWords.size === 0) return null;
  let best: { goal: Goal; score: number } | null = null;
  let tie = false;
  for (const goal of goals) {
    if (goal.archived || goal.kind === 'inbox') continue;
    const goalWords = normalize(goal.name)
      .split(' ')
      .filter((word) => word.length > 2 && !STOPWORDS.has(word));
    let score = 0;
    for (const word of goalWords) {
      if (titleWords.has(word)) score += 1;
      else if (word.length >= 5 && [...titleWords].some((candidate) => candidate.startsWith(word.slice(0, 5)))) score += 1;
    }
    if (score === 0) continue;
    if (!best || score > best.score) {
      best = { goal, score };
      tie = false;
    } else if (score === best.score) {
      tie = true;
    }
  }
  return best && !tie ? best.goal : null;
}

function cleanTitle(value: string): string {
  const trimmed = stripListMarker(value)
    .replace(/\s+/g, ' ')
    .replace(/^[,;:\-–—\s]+|[,;:\-–—.!?\s]+$/g, '')
    .trim();
  if (!trimmed) return '';
  return trimmed[0]?.toUpperCase() + trimmed.slice(1);
}

function stripListMarkerWithOffset(value: string): { text: string; offset: number } {
  let start = 0;
  while (start < value.length && /\s/.test(value[start] ?? '')) start += 1;
  const rest = value.slice(start);
  if (/^[-*•]\s*$/.test(rest) || /^\d+[.)]\s*$/.test(rest)) return { text: '', offset: start };
  let cursor = start;
  const bullet = /^[-*•]\s+/.exec(value.slice(cursor));
  if (bullet) cursor += bullet[0].length;
  else {
    const numbered = /^\d+[.)]\s+/.exec(value.slice(cursor));
    if (numbered) cursor += numbered[0].length;
  }
  const checkbox = /^\[\s*[xX ]?\s*\]\s*/.exec(value.slice(cursor));
  if (checkbox) cursor += checkbox[0].length;
  let end = value.length;
  while (end > cursor && /\s/.test(value[end - 1] ?? '')) end -= 1;
  return { text: value.slice(cursor, end), offset: cursor };
}

export function parseBraindump(
  text: string,
  input: { goals: readonly Goal[]; todayKey: DateKey; autoAssignGoals?: boolean },
): BraindumpResult {
  const autoAssign = input.autoAssignGoals ?? true;
  const inbox = input.goals.find((goal) => goal.kind === 'inbox' && !goal.archived) ?? null;
  const source = text.replace(/\r\n/g, '\n');
  const lines = splitLines(source);
  const drafts: BraindumpDraft[] = [];
  const highlights: BraindumpHighlight[] = [];
  const seen = new Set<string>();
  let skippedLines = 0;
  let index = 0;
  for (const segment of lines) {
    const stripped = stripListMarkerWithOffset(segment.text);
    let working = stripped.text;
    if (!working || !/[a-z0-9]/i.test(working)) {
      skippedLines += 1;
      continue;
    }
    let map: number[] = Array.from({ length: working.length }, (_, position) => segment.start + stripped.offset + position);
    const draftKey = `draft-${index}`;
    const draftHighlights: BraindumpHighlight[] = [];
    const addHighlight = (kind: BraindumpHighlightKind, start: number, end: number) => {
      if (start < 0 || end <= start || end > map.length) return;
      let runStart = -1;
      let runEnd = -1;
      const flushRun = () => {
        if (runStart === -1) return;
        const sourceStart = map[runStart];
        const sourceEnd = map[runEnd];
        if (sourceStart !== undefined && sourceEnd !== undefined) {
          draftHighlights.push({
            draftKey,
            kind,
            start: sourceStart,
            end: sourceEnd + 1,
            text: source.slice(sourceStart, sourceEnd + 1),
          });
        }
        runStart = -1;
        runEnd = -1;
      };
      for (let position = start; position < end; position += 1) {
        const sourceIndex = map[position];
        if (sourceIndex === undefined) {
          flushRun();
          continue;
        }
        if (runStart !== -1 && sourceIndex !== (map[runEnd] ?? -10) + 1) flushRun();
        if (runStart === -1) runStart = position;
        runEnd = position;
      }
      flushRun();
    };
    const removeRange = (start: number, end: number) => {
      working = `${working.slice(0, start)}${working.slice(end)}`;
      map = [...map.slice(0, start), ...map.slice(end)];
    };
    let goal: Goal | null = null;
    const goalToken = /#([\w-]+)/.exec(working);
    if (goalToken) {
      goal = matchGoalToken(goalToken[1] ?? '', input.goals);
      if (goal) {
        addHighlight('goal', goalToken.index, goalToken.index + goalToken[0].length);
        removeRange(goalToken.index, goalToken.index + goalToken[0].length);
      }
    }
    const deadlineResult = parseDeadline(working, input.todayKey);
    if (deadlineResult.deadline && deadlineResult.range) {
      addHighlight('date', deadlineResult.range.start, deadlineResult.range.end);
      removeRange(deadlineResult.range.start, deadlineResult.range.end);
    }
    const estimateResult = parseEstimate(working);
    if (estimateResult.estimatedMinutes && estimateResult.range) {
      addHighlight('duration', estimateResult.range.start, estimateResult.range.end);
      removeRange(estimateResult.range.start, estimateResult.range.end);
    }
    const title = cleanTitle(working);
    if (!title) {
      skippedLines += 1;
      continue;
    }
    const key = normalize(title);
    if (seen.has(key)) {
      skippedLines += 1;
      continue;
    }
    seen.add(key);
    let titleStart = 0;
    while (titleStart < working.length && /[\s,;:\-–—]/.test(working[titleStart] ?? '')) titleStart += 1;
    let titleEnd = working.length;
    while (titleEnd > titleStart && /[\s,;:\-–—.!?]/.test(working[titleEnd - 1] ?? '')) titleEnd -= 1;
    let runStart: number | null = null;
    let runEnd = -1;
    const flushRun = () => {
      if (runStart !== null && runEnd >= runStart) addHighlight('title', runStart, runEnd + 1);
      runStart = null;
      runEnd = -1;
    };
    for (let position = titleStart; position < titleEnd; position += 1) {
      const sourceIndex = map[position];
      if (sourceIndex === undefined) {
        flushRun();
        continue;
      }
      if (runStart === null) {
        runStart = position;
      } else if (runEnd >= 0 && map[runEnd] !== undefined && sourceIndex !== (map[runEnd] ?? -10) + 1) {
        flushRun();
        runStart = position;
      }
      runEnd = position;
    }
    flushRun();
    if (!goal && autoAssign) goal = autoAssignGoal(title, input.goals);
    if (!goal) goal = inbox;
    drafts.push({
      key: draftKey,
      title,
      goalId: goal?.id ?? null,
      goalName: goal?.name ?? null,
      estimatedMinutes: estimateResult.estimatedMinutes,
      deadline: deadlineResult.deadline,
      notes: '',
    });
    highlights.push(...draftHighlights);
    index += 1;
  }
  return { drafts, skippedLines, hadContent: lines.length > 0, highlights };
}

export async function applyBraindump(
  store: LocalStore,
  drafts: readonly BraindumpDraft[],
  now: Date = new Date(),
): Promise<Task[]> {
  const existing = await store.tasks.list();
  const created: Task[] = [];
  for (const draft of drafts) {
    const title = draft.title.trim();
    if (!title) continue;
    const estimatedMinutes =
      typeof draft.estimatedMinutes === 'number' && Number.isFinite(draft.estimatedMinutes) && draft.estimatedMinutes > 0
        ? Math.round(draft.estimatedMinutes)
        : null;
    const deadline =
      draft.deadline && /^\d{4}-\d{2}-\d{2}$/.test(draft.deadline) && isValidDateKey(draft.deadline) ? draft.deadline : null;
    const siblings = existing.filter((task) => task.goalId === draft.goalId);
    const task = createTask({
      title,
      goalId: draft.goalId,
      notes: draft.notes,
      estimatedMinutes,
      deadline,
      order: nextOrder(siblings),
      now,
    });
    await store.tasks.save(task);
    existing.push(task);
    created.push(task);
  }
  return created;
}

export function braindumpTodayKey(now: Date = new Date()): DateKey {
  return toDateKey(now);
}
