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

export interface BraindumpResult {
  drafts: BraindumpDraft[];
  skippedLines: number;
  hadContent: boolean;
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

function splitLines(text: string): string[] {
  return text.split('\n').flatMap((line) => {
    const protectedLine = line
      .replace(ABBREVIATIONS, (match) => `${match.slice(0, -1)}\u0000`)
      .replace(/^(\s*\d+[.)])\s+/, (match) => `${match.slice(0, -1)}\u0001`);
    return protectedLine
      .split(/(?<=[.!?])\s+(?=[A-Z])/)
      .map((part) => part.replace(/\u0000/g, '.').replace(/\u0001/g, ' ').trim())
      .filter((part) => part.length > 0);
  });
}

function parseDeadline(text: string, todayKey: DateKey): { deadline: DateKey | null; rest: string } {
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
    return { deadline, rest };
  }
  const bare = /\b(today|tonight|tomorrow)\b/i.exec(text);
  if (bare) {
    const token = (bare[1] ?? '').toLowerCase();
    const deadline = token === 'tomorrow' ? addDays(todayKey, 1) : todayKey;
    const rest = `${text.slice(0, bare.index)} ${text.slice(bare.index + bare[0].length)}`.replace(/\s+/g, ' ').trim();
    return { deadline, rest };
  }
  return { deadline: null, rest: text };
}

function parseEstimate(text: string): { estimatedMinutes: number | null; rest: string } {
  const hourMatch = /\b(?:for\s+)?(\d+(?:\.\d+)?)\s*(?:h|hr|hrs|hour|hours)\b/i.exec(text);
  if (hourMatch) {
    const minutes = Math.round(Number(hourMatch[1]) * 60);
    if (minutes > 0) {
      const rest = `${text.slice(0, hourMatch.index)} ${text.slice(hourMatch.index + hourMatch[0].length)}`.replace(/\s+/g, ' ').trim();
      return { estimatedMinutes: minutes, rest };
    }
  }
  const minuteMatch = /\b(?:for\s+)?(\d+)\s*(?:m|min|mins|minute|minutes)\b/i.exec(text);
  if (minuteMatch) {
    const minutes = Number(minuteMatch[1]);
    if (minutes > 0) {
      const rest = `${text.slice(0, minuteMatch.index)} ${text.slice(minuteMatch.index + minuteMatch[0].length)}`.replace(/\s+/g, ' ').trim();
      return { estimatedMinutes: minutes, rest };
    }
  }
  return { estimatedMinutes: null, rest: text };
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

export function parseBraindump(
  text: string,
  input: { goals: readonly Goal[]; todayKey: DateKey; autoAssignGoals?: boolean },
): BraindumpResult {
  const autoAssign = input.autoAssignGoals ?? true;
  const inbox = input.goals.find((goal) => goal.kind === 'inbox' && !goal.archived) ?? null;
  const lines = splitLines(text.replace(/\r\n/g, '\n'));
  const drafts: BraindumpDraft[] = [];
  const seen = new Set<string>();
  let skippedLines = 0;
  let index = 0;
  for (const line of lines) {
    let working = stripListMarker(line);
    if (!working || !/[a-z0-9]/i.test(working)) {
      skippedLines += 1;
      continue;
    }
    let goal: Goal | null = null;
    const goalToken = /#([\w-]+)/.exec(working);
    if (goalToken) {
      goal = matchGoalToken(goalToken[1] ?? '', input.goals);
      if (goal) {
        working = `${working.slice(0, goalToken.index)} ${working.slice(goalToken.index + goalToken[0].length)}`.trim();
      }
    }
    const deadlineResult = parseDeadline(working, input.todayKey);
    working = deadlineResult.rest;
    const estimateResult = parseEstimate(working);
    working = estimateResult.rest;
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
    if (!goal && autoAssign) goal = autoAssignGoal(title, input.goals);
    if (!goal) goal = inbox;
    drafts.push({
      key: `draft-${index}`,
      title,
      goalId: goal?.id ?? null,
      goalName: goal?.name ?? null,
      estimatedMinutes: estimateResult.estimatedMinutes,
      deadline: deadlineResult.deadline,
      notes: '',
    });
    index += 1;
  }
  return { drafts, skippedLines, hadContent: lines.length > 0 };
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
