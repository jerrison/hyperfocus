import { addDays, dateKeyOfTimestamp, fromDateKey, toDateKey } from './date';
import type {
  Block,
  DateKey,
  FocusSession,
  Goal,
  Milestone,
  Season,
  SeasonPlan,
  SeasonPlanDraftGoal,
  SeasonPlanFollowup,
  SeasonPlanStep,
  Task,
} from './domain';
import { newSeasonId, newSeasonPlanId, type GoalId } from './ids';
import { expandBlocks } from './recurrence';
import { GOAL_COLOR_CYCLE, createGoal, nextOrder } from './tasks';

export function seasonNameFor(startDate: DateKey): string {
  const year = startDate.slice(0, 4);
  const month = Number(startDate.slice(5, 7));
  if (month === 12 || month <= 2) return `Winter ${year}`;
  if (month <= 5) return `Spring ${year}`;
  if (month <= 8) return `Summer ${year}`;
  return `Fall ${year}`;
}

export function diffDays(from: DateKey, to: DateKey): number {
  const a = fromDateKey(from);
  const b = fromDateKey(to);
  return Math.round(
    (Date.UTC(b.getFullYear(), b.getMonth(), b.getDate()) - Date.UTC(a.getFullYear(), a.getMonth(), a.getDate())) /
      86_400_000,
  );
}

export function activeSeason(seasons: readonly Season[]): Season | null {
  const active = seasons
    .filter((season) => season.status === 'active')
    .sort((a, b) => b.startDate.localeCompare(a.startDate) || b.number - a.number);
  return active[0] ?? null;
}

export function latestSeasonNumber(seasons: readonly Season[]): number {
  return seasons.reduce((max, season) => Math.max(max, season.number), 0);
}

export interface SeasonDayInfo {
  totalDays: number;
  dayNumber: number;
  daysLeft: number;
  progress: number;
  isEnded: boolean;
  isUpcoming: boolean;
}

export function seasonDayInfo(season: Season, todayKey: DateKey): SeasonDayInfo {
  const totalDays = Math.max(1, diffDays(season.startDate, season.endDate) + 1);
  const rawDay = diffDays(season.startDate, todayKey) + 1;
  const dayNumber = Math.max(0, Math.min(totalDays, rawDay));
  const daysLeft = Math.max(0, diffDays(todayKey, season.endDate));
  return {
    totalDays,
    dayNumber,
    daysLeft,
    progress: Math.max(0, Math.min(1, dayNumber / totalDays)),
    isEnded: todayKey > season.endDate,
    isUpcoming: todayKey < season.startDate,
  };
}

export interface CreateSeasonPlanInput {
  startDate?: DateKey;
  now?: Date;
  step?: SeasonPlanStep;
  durationWeeks?: number;
  keepCoachMemory?: boolean;
  selectedGoalIds?: GoalId[];
}

export function createSeasonPlan(input: CreateSeasonPlanInput = {}): SeasonPlan {
  const now = input.now ?? new Date();
  const nowIso = now.toISOString();
  return {
    id: newSeasonPlanId(),
    step: input.step ?? 'intro',
    durationWeeks: input.durationWeeks ?? 12,
    startDate: input.startDate ?? toDateKey(now),
    selectedGoalIds: input.selectedGoalIds ?? [],
    draftGoals: [],
    rambleText: '',
    followups: [],
    manifestoText: '',
    signerName: '',
    keepCoachMemory: input.keepCoachMemory ?? true,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

export function followupQuestionsFor(rambleText: string): string[] {
  const lower = rambleText.toLowerCase();
  const questions: string[] = [];
  if (/\b(habit|routine|daily|every day|each day|practice)\b/.test(lower)) {
    questions.push('Which habit will you practice, and how often?');
  }
  if (/\b(project|build|ship|launch|app|product|write|book|course|business)\b/.test(lower)) {
    questions.push('What does done look like for each project?');
  }
  if (/\b(learn|study|read|course|skill|language)\b/.test(lower)) {
    questions.push('How will you know you have learned it?');
  }
  if (rambleText.trim().length < 40) {
    questions.push('What else would you like to have achieved or experienced by then?');
  }
  questions.push('What would make this season feel like a success?');
  questions.push('What might get in the way, and how will you handle it?');
  return [...new Set(questions)].slice(0, 3);
}

const ICON_RULES: readonly { icon: string; pattern: RegExp }[] = [
  {
    icon: 'activity',
    pattern: /\b(run|running|gym|workout|exercise|walk|sleep|health|eat|cook|meditat|stretch|yoga|bike|swim|marathon|habit)\b/i,
  },
  { icon: 'book', pattern: /\b(read|book|write|blog|journal|study|learn|course|language)\b/i },
  { icon: 'code', pattern: /\b(code|build|ship|app|software|website|deploy|prototype|clone)\b/i },
  { icon: 'dollar', pattern: /\b(finance|tax|budget|save|invest|money|invoice|billing|admin)\b/i },
  { icon: 'heart', pattern: /\b(date|relationship|family|friend|love|partner|parents)\b/i },
  { icon: 'rocket', pattern: /\b(launch|market|grow|audience|youtube|podcast|channel|business)\b/i },
  { icon: 'users', pattern: /\b(hire|team|interview|network|community)\b/i },
  { icon: 'chart', pattern: /\b(backtest|research|analy[sz]e|data|strategy|report)\b/i },
];

function iconForGoal(text: string): string {
  for (const rule of ICON_RULES) {
    if (rule.pattern.test(text)) return rule.icon;
  }
  return 'target';
}

function cleanClause(raw: string): string {
  const stripped = raw
    .replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '')
    .replace(/\s+/g, ' ')
    .replace(/[.!?,;:]+$/, '')
    .trim();
  if (!stripped) return '';
  return stripped.charAt(0).toUpperCase() + stripped.slice(1);
}

export function draftGoalsFromRamble(rambleText: string, existingNames: readonly string[] = []): SeasonPlanDraftGoal[] {
  const seen = new Set(existingNames.map((name) => name.trim().toLowerCase()));
  const clauses = rambleText
    .split(/\r?\n|;|\.(?=\s|$)|,(?=\s|$)|\s+(?:and|&)\s+/i)
    .map(cleanClause)
    .filter((clause) => {
      if (clause.length < 4) return false;
      const words = clause.split(/\s+/).filter(Boolean);
      return words.length >= 2 || clause.length >= 5;
    });
  const drafts: SeasonPlanDraftGoal[] = [];
  for (const clause of clauses) {
    const key = clause.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const index = drafts.length;
    drafts.push({
      key: `draft-${index}`,
      name: clause,
      kind: 'season',
      color: GOAL_COLOR_CYCLE[index % GOAL_COLOR_CYCLE.length] ?? 'blue',
      icon: iconForGoal(clause),
    });
    if (drafts.length >= 6) break;
  }
  return drafts;
}

export function draftManifesto(input: {
  goalNames: readonly string[];
  followups: readonly SeasonPlanFollowup[];
}): string {
  const names = input.goalNames.map((name) => name.trim()).filter(Boolean);
  const list =
    names.length === 0
      ? 'what matters most'
      : names.length === 1
        ? (names[0] ?? '')
        : names.length === 2
          ? `${names[0]} and ${names[1]}`
          : `${names.slice(0, -1).join(', ')}, and ${names[names.length - 1]}`;
  const lines = [
    `I commit to ${list}.`,
    'I will protect the time that makes it real, and finish what matters.',
  ];
  const answer = input.followups.map((followup) => followup.answer.trim()).find(Boolean);
  if (answer) {
    lines.push('', `What success looks like: ${answer}`);
  }
  return lines.join('\n');
}

export interface ApplySeasonPlanInput {
  plan: SeasonPlan;
  seasons: readonly Season[];
  goals: readonly Goal[];
  now?: Date;
}

export interface ApplySeasonPlanResult {
  season: Season;
  seasons: Season[];
  goals: Goal[];
  createdGoalIds: GoalId[];
}

export function applySeasonPlan(input: ApplySeasonPlanInput): ApplySeasonPlanResult {
  const now = input.now ?? new Date();
  const nowIso = now.toISOString();
  const startDate = input.plan.startDate;
  const endDate = addDays(startDate, input.plan.durationWeeks * 7 - 1);
  const season: Season = {
    id: newSeasonId(),
    name: seasonNameFor(startDate),
    number: latestSeasonNumber(input.seasons) + 1,
    startDate,
    endDate,
    status: 'active',
    manifesto: input.plan.manifestoText.trim() || null,
    manifestoSignerName: input.plan.signerName.trim() || null,
    manifestoSignedAt: nowIso,
    wrappedAt: null,
    keepCoachMemory: input.plan.keepCoachMemory,
    createdAt: nowIso,
  };
  const seasons = input.seasons.map((existing) =>
    existing.status === 'active'
      ? { ...existing, status: 'completed' as const, wrappedAt: existing.wrappedAt ?? nowIso }
      : existing,
  );
  seasons.push(season);

  const selected = new Set(input.plan.selectedGoalIds);
  const goals = input.goals.map((goal) => {
    if (goal.kind === 'inbox' || goal.archived) return goal;
    if (selected.has(goal.id)) return { ...goal, kind: 'season' as const, archived: false };
    if (goal.kind === 'season') return { ...goal, kind: 'support' as const };
    return goal;
  });

  let order = nextOrder(goals);
  const createdGoalIds: GoalId[] = [];
  for (const draft of input.plan.draftGoals) {
    const name = draft.name.trim();
    if (!name) continue;
    const goal = createGoal({
      name,
      kind: draft.kind,
      color: draft.color,
      icon: draft.icon,
      order,
      now,
    });
    order += 1;
    goals.push(goal);
    createdGoalIds.push(goal.id);
  }

  return { season, seasons, goals, createdGoalIds };
}

export type GoalHandoffAction = 'keep' | 'retarget' | 'archive';

export interface GoalHandoffEntry {
  goalId: GoalId;
  completed: boolean;
  action: GoalHandoffAction;
}

export function applyGoalHandoff(
  goals: readonly Goal[],
  handoff: readonly GoalHandoffEntry[],
  now: Date = new Date(),
): Goal[] {
  const nowIso = now.toISOString();
  const byId = new Map(handoff.map((entry) => [entry.goalId, entry]));
  return goals.map((goal) => {
    const entry = byId.get(goal.id);
    if (!entry) return goal;
    if (entry.action === 'archive') {
      return { ...goal, archived: true, completedAt: entry.completed ? nowIso : goal.completedAt };
    }
    if (entry.action === 'retarget') {
      return { ...goal, archived: false, completedAt: null };
    }
    return { ...goal, archived: false, completedAt: entry.completed ? nowIso : null };
  });
}

export interface SeasonGoalRecap {
  goal: Goal;
  completedTasks: number;
  totalTasks: number;
  completedMilestones: number;
  totalMilestones: number;
  minutes: number;
  share: number;
}

export interface SeasonRecap {
  season: Season;
  totalDays: number;
  weeks: number;
  tasksCompleted: number;
  tasksTotal: number;
  blocksCompleted: number;
  focusSessions: number;
  focusMinutes: number;
  goals: SeasonGoalRecap[];
  topGoal: SeasonGoalRecap | null;
  bestDay: { dateKey: DateKey; minutes: number } | null;
  timeOfDay: 'morning' | 'afternoon' | 'evening' | 'night' | null;
  manifesto: string | null;
  signerName: string | null;
  signedAt: string | null;
}

export interface SeasonRecapInput {
  season: Season;
  goals: readonly Goal[];
  tasks: readonly Task[];
  milestones: readonly Milestone[];
  blocks: readonly Block[];
  focusSessions: readonly FocusSession[];
}

function inRange(dateKey: DateKey, start: DateKey, end: DateKey): boolean {
  return dateKey >= start && dateKey <= end;
}

function timeOfDayForHour(hour: number): 'morning' | 'afternoon' | 'evening' | 'night' {
  if (hour < 12) return 'morning';
  if (hour < 17) return 'afternoon';
  if (hour < 21) return 'evening';
  return 'night';
}

export function seasonRecap(input: SeasonRecapInput): SeasonRecap {
  const { season } = input;
  const start = season.startDate;
  const end = season.endDate;
  const totalDays = Math.max(1, diffDays(start, end) + 1);
  const taskById = new Map(input.tasks.map((task) => [task.id, task]));
  const blockById = new Map(input.blocks.map((block) => [block.id, block]));

  const seasonGoalIds = new Set(
    input.goals.filter((goal) => goal.kind === 'season' && !goal.archived).map((goal) => goal.id),
  );
  const tasksCompleted = input.tasks.filter(
    (task) => task.completedAt !== null && inRange(dateKeyOfTimestamp(task.completedAt), start, end),
  ).length;
  const tasksTotal = input.tasks.filter((task) => task.goalId !== null && seasonGoalIds.has(task.goalId)).length;

  const occurrences = expandBlocks([...input.blocks], start, end);
  const completedOccurrences = occurrences.filter(
    (occurrence) =>
      occurrence.block.isCompleted &&
      !occurrence.block.isAllDay &&
      occurrence.block.type !== 'protected' &&
      inRange(occurrence.dateKey, start, end),
  );
  const blocksCompleted = completedOccurrences.length;

  const sessions = input.focusSessions.filter((session) =>
    inRange(dateKeyOfTimestamp(session.startedAt), start, end),
  );
  const focusMinutes = Math.round(
    sessions.reduce((sum, session) => sum + (session.actualFocusDurationMs ?? 0), 0) / 60_000,
  );

  const minutesByGoal = new Map<GoalId, number>();
  const minutesByDay = new Map<DateKey, number>();
  const timeOfDayMinutes: Record<'morning' | 'afternoon' | 'evening' | 'night', number> = {
    morning: 0,
    afternoon: 0,
    evening: 0,
    night: 0,
  };

  const addMinutes = (goalId: GoalId | null | undefined, dateKey: DateKey, minutes: number, hour: number) => {
    if (minutes <= 0) return;
    if (goalId) minutesByGoal.set(goalId, (minutesByGoal.get(goalId) ?? 0) + minutes);
    minutesByDay.set(dateKey, (minutesByDay.get(dateKey) ?? 0) + minutes);
    timeOfDayMinutes[timeOfDayForHour(hour)] += minutes;
  };

  for (const session of sessions) {
    const minutes = (session.actualFocusDurationMs ?? 0) / 60_000;
    const started = new Date(session.startedAt);
    const dateKey = dateKeyOfTimestamp(session.startedAt);
    const task = session.taskId ? taskById.get(session.taskId) : undefined;
    const block = session.blockId ? blockById.get(session.blockId) : undefined;
    const goalId = task?.goalId ?? block?.goalId ?? null;
    addMinutes(goalId, dateKey, minutes, started.getHours());
  }

  if (sessions.length === 0) {
    for (const occurrence of completedOccurrences) {
      const minutes = Math.max(0, occurrence.endMinutes - occurrence.startMinutes);
      const hour = Math.floor(occurrence.startMinutes / 60);
      addMinutes(occurrence.block.goalId, occurrence.dateKey, minutes, hour);
    }
  }

  const totalMinutes = [...minutesByGoal.values()].reduce((sum, value) => sum + value, 0);
  const goals: SeasonGoalRecap[] = input.goals
    .filter((goal) => goal.kind === 'season' && !goal.archived)
    .sort((a, b) => a.order - b.order || a.createdAt.localeCompare(b.createdAt))
    .map((goal) => {
      const goalTaskList = input.tasks.filter((task) => task.goalId === goal.id);
      const goalMilestoneList = input.milestones.filter((milestone) => milestone.goalId === goal.id);
      const minutes = Math.round(minutesByGoal.get(goal.id) ?? 0);
      return {
        goal,
        completedTasks: goalTaskList.filter((task) => task.completedAt !== null).length,
        totalTasks: goalTaskList.length,
        completedMilestones: goalMilestoneList.filter((milestone) => milestone.completedAt !== null).length,
        totalMilestones: goalMilestoneList.length,
        minutes,
        share: totalMinutes > 0 ? minutes / totalMinutes : 0,
      };
    });

  const topGoal = [...goals].filter((entry) => entry.minutes > 0).sort((a, b) => b.minutes - a.minutes)[0] ?? null;

  let bestDay: { dateKey: DateKey; minutes: number } | null = null;
  for (const [dateKey, minutes] of minutesByDay) {
    if (minutes > 0 && (!bestDay || minutes > bestDay.minutes)) {
      bestDay = { dateKey, minutes: Math.round(minutes) };
    }
  }

  const timeOfDayEntries = Object.entries(timeOfDayMinutes) as [
    'morning' | 'afternoon' | 'evening' | 'night',
    number,
  ][];
  const topTimeOfDay = timeOfDayEntries.sort((a, b) => b[1] - a[1])[0];
  const timeOfDay = topTimeOfDay && topTimeOfDay[1] > 0 ? topTimeOfDay[0] : null;

  return {
    season,
    totalDays,
    weeks: Math.ceil(totalDays / 7),
    tasksCompleted,
    tasksTotal,
    blocksCompleted,
    focusSessions: sessions.length,
    focusMinutes,
    goals,
    topGoal,
    bestDay,
    timeOfDay,
    manifesto: season.manifesto,
    signerName: season.manifestoSignerName,
    signedAt: season.manifestoSignedAt,
  };
}

export function seasonGoalNames(goals: readonly Goal[], selectedGoalIds: readonly GoalId[]): string[] {
  const selected = new Set(selectedGoalIds);
  return goals
    .filter((goal) => selected.has(goal.id))
    .sort((a, b) => a.order - b.order)
    .map((goal) => goal.name);
}

export function goalNameMap(goals: readonly Goal[]): Map<GoalId, Goal> {
  return new Map(goals.map((goal) => [goal.id, goal]));
}
