import { addDays, dateKeyOfTimestamp, endOfWeekOn, fromDateKey, startOfWeekOn, timestampFor, toDateKey, type WeekStart } from './date';
import { findFreeSlot } from './blockEditing';
import { createWeeklyReport } from './reports';
import {
  coachMemoryEntrySchema,
  coachMessageSchema,
  coachSyncSchema,
  coachThreadSchema,
  syncSessionSchema,
  type Block,
  type CoachMemoryEntry,
  type CoachMessage,
  type CoachProposal,
  type CoachProviderSettings,
  type CoachSync,
  type CoachSyncKind,
  type CoachThread,
  type CoachThreadKind,
  type DateKey,
  type FocusSession,
  type Goal,
  type Milestone,
  type Season,
  type SyncSession,
  type Task,
} from './domain';
import { computeFocusScore } from './focusScore';
import {
  newBlockId,
  newCoachMemoryId,
  newCoachMessageId,
  newCoachThreadId,
  newSyncSessionId,
  type BlockId,
  type CoachMemoryId,
  type CoachThreadId,
  type GoalId,
  type SyncSessionId,
  type TaskId,
} from './ids';
import { expandBlocks, splitBlockOccurrence, type BlockOccurrence } from './recurrence';
import { getAppSettings } from './settings';
import type { LocalStore } from './store';
import { createTask, goalProgress, isTaskCompletedOn, nextOrder, sortGoals, sortTasks } from './tasks';

export const COACH_MEMORY_QUESTIONS = [
  { key: 'focusTime', question: 'When do you focus best?', placeholder: 'e.g. Early morning, after a walk' },
  { key: 'energyDrain', question: 'What drains your energy?', placeholder: 'e.g. Back-to-back meetings' },
  { key: 'energyGive', question: 'What gives you energy?', placeholder: 'e.g. Finishing a hard problem' },
  { key: 'seasonFocus', question: 'What matters most to you this season?', placeholder: 'e.g. Shipping the calendar' },
  { key: 'workStyle', question: 'How do you like to plan your day?', placeholder: 'e.g. One big block in the morning' },
  { key: 'accountability', question: 'How should your coach keep you accountable?', placeholder: 'e.g. A gentle nudge at the end of the day' },
] as const;

export const COACH_SUGGESTIONS = [
  { id: 'week', title: "How's my week going?", subtitle: 'Goal progress and where your time went', prompt: "How's my week going?" },
  { id: 'loop', title: 'Set up a loop', subtitle: 'Your coach runs it on a schedule', prompt: 'Set up a loop' },
  { id: 'first', title: 'What should I do first?', subtitle: 'Your next open block or task', prompt: 'What should I do first?' },
  { id: 'plan', title: 'Plan my day', subtitle: 'Run a daily sync', prompt: 'Plan my day' },
  { id: 'review', title: 'Review my week', subtitle: 'Run a weekly sync', prompt: 'Review my week' },
  { id: 'change', title: 'Tell me what to change', subtitle: 'Propose a plan change', prompt: 'Tell me what to change' },
  { id: 'tomorrow', title: 'Prepare for tomorrow', subtitle: 'Preview tomorrow and line up your first block', prompt: 'Prepare for tomorrow' },
  { id: 'nextweek', title: 'Plan next week', subtitle: 'Pick what matters next week', prompt: 'Plan next week' },
] as const;

export const COACH_LANGUAGES = [
  { id: 'auto', label: 'Match my language' },
  { id: 'en', label: 'English' },
  { id: 'es', label: 'Español' },
  { id: 'fr', label: 'Français' },
  { id: 'de', label: 'Deutsch' },
  { id: 'pt', label: 'Português' },
  { id: 'zh', label: '中文' },
  { id: 'ja', label: '日本語' },
] as const;

export async function listCoachMemory(store: LocalStore): Promise<CoachMemoryEntry[]> {
  const entries = await store.coachMemory.list();
  return entries.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
}

export interface AddCoachMemoryInput {
  text: string;
  kind?: CoachMemoryEntry['kind'];
  source?: CoachMemoryEntry['source'];
  questionKey?: string | null;
  now?: Date;
}

export async function addCoachMemory(store: LocalStore, input: AddCoachMemoryInput): Promise<CoachMemoryEntry> {
  const now = input.now ?? new Date();
  const text = input.text.trim();
  if (!text) throw new Error('Memory text is required');
  const existing = await store.coachMemory.list();
  if (input.questionKey) {
    const match = existing.find((entry) => entry.questionKey === input.questionKey);
    if (match) {
      const updated = coachMemoryEntrySchema.parse({
        ...match,
        text,
        kind: input.kind ?? match.kind,
        source: input.source ?? match.source,
        updatedAt: now.toISOString(),
      });
      await store.coachMemory.save(updated);
      return updated;
    }
  }
  const entry = coachMemoryEntrySchema.parse({
    id: newCoachMemoryId(),
    questionKey: input.questionKey ?? null,
    text,
    kind: input.kind ?? 'fact',
    source: input.source ?? 'manual',
    createdAt: now.toISOString(),
    updatedAt: null,
  });
  await store.coachMemory.save(entry);
  return entry;
}

export async function updateCoachMemory(
  store: LocalStore,
  id: CoachMemoryId,
  text: string,
  now: Date = new Date(),
): Promise<CoachMemoryEntry | null> {
  const existing = await store.coachMemory.get(id);
  const trimmed = text.trim();
  if (!existing || !trimmed) return existing;
  const updated = coachMemoryEntrySchema.parse({ ...existing, text: trimmed, updatedAt: now.toISOString() });
  await store.coachMemory.save(updated);
  return updated;
}

export async function deleteCoachMemory(store: LocalStore, id: CoachMemoryId): Promise<void> {
  await store.coachMemory.delete(id);
}

export function coachUnderstanding(memory: readonly CoachMemoryEntry[]): {
  percent: number;
  answered: number;
  total: number;
  remaining: readonly (typeof COACH_MEMORY_QUESTIONS)[number][];
} {
  const answeredKeys = new Set(memory.map((entry) => entry.questionKey).filter((key): key is string => Boolean(key)));
  const total = COACH_MEMORY_QUESTIONS.length;
  const answered = COACH_MEMORY_QUESTIONS.filter((question) => answeredKeys.has(question.key)).length;
  const remaining = COACH_MEMORY_QUESTIONS.filter((question) => !answeredKeys.has(question.key));
  return { percent: Math.round((answered / total) * 100), answered, total, remaining };
}

export const DEFAULT_COACH_SYNCS: readonly Omit<CoachSync, 'createdAt' | 'updatedAt'>[] = [
  {
    id: 'daily',
    kind: 'daily',
    name: 'Daily sync',
    enabled: true,
    time: '08:00',
    weekdays: [1, 2, 3, 4, 5],
    instructions: "Review today's plan and pick one thing to finish.",
    builtIn: true,
  },
  {
    id: 'weekly',
    kind: 'weekly',
    name: 'Weekly sync',
    enabled: true,
    time: '16:30',
    weekdays: [5],
    instructions: 'Review the week and choose what to change next week.',
    builtIn: true,
  },
];

export async function ensureCoachSyncs(store: LocalStore, now: Date = new Date()): Promise<CoachSync[]> {
  const existing = await store.coachSyncs.list();
  const created: CoachSync[] = [];
  for (const template of DEFAULT_COACH_SYNCS) {
    if (existing.some((sync) => sync.id === template.id)) continue;
    const sync = coachSyncSchema.parse({
      ...template,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    });
    await store.coachSyncs.save(sync);
    created.push(sync);
  }
  const all = [...existing, ...created];
  return all.sort((a, b) => {
    const rank = (sync: CoachSync) => (sync.id === 'daily' ? 0 : sync.id === 'weekly' ? 1 : 2);
    return rank(a) - rank(b) || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);
  });
}

export async function saveCoachSync(store: LocalStore, sync: CoachSync, now: Date = new Date()): Promise<CoachSync> {
  const next = coachSyncSchema.parse({ ...sync, updatedAt: now.toISOString() });
  await store.coachSyncs.save(next);
  return next;
}

export interface CreateCoachSyncInput {
  kind: CoachSyncKind;
  name: string;
  time?: string;
  weekdays?: number[];
  instructions?: string;
  enabled?: boolean;
}

export async function createCoachSync(
  store: LocalStore,
  input: CreateCoachSyncInput,
  now: Date = new Date(),
): Promise<CoachSync> {
  const sync = coachSyncSchema.parse({
    id: crypto.randomUUID(),
    kind: input.kind,
    name: input.name.trim() || (input.kind === 'daily' ? 'Daily sync' : 'Weekly sync'),
    enabled: input.enabled ?? true,
    time: input.time ?? (input.kind === 'daily' ? '08:00' : '16:30'),
    weekdays: input.weekdays ?? (input.kind === 'daily' ? [1, 2, 3, 4, 5] : [5]),
    instructions: input.instructions ?? '',
    builtIn: false,
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
  });
  await store.coachSyncs.save(sync);
  return sync;
}

export async function deleteCoachSync(store: LocalStore, id: string): Promise<void> {
  if (id === 'daily' || id === 'weekly') return;
  await store.coachSyncs.delete(id);
}

export async function listCoachThreads(store: LocalStore): Promise<CoachThread[]> {
  const threads = await store.coachThreads.list();
  return threads.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id));
}

export async function getCoachMessages(store: LocalStore, threadId: CoachThreadId): Promise<CoachMessage[]> {
  const messages = await store.coachMessages.list();
  return messages
    .filter((message) => message.threadId === threadId)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
}

export interface CreateCoachThreadInput {
  title?: string;
  kind?: CoachThreadKind;
  loopId?: CoachThread['loopId'];
  now?: Date;
}

export async function createCoachThread(store: LocalStore, input: CreateCoachThreadInput = {}): Promise<CoachThread> {
  const now = input.now ?? new Date();
  const thread = coachThreadSchema.parse({
    id: newCoachThreadId(),
    title: input.title?.trim() || 'New conversation',
    kind: input.kind ?? 'chat',
    loopId: input.loopId ?? null,
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
  });
  await store.coachThreads.save(thread);
  return thread;
}

export async function deleteCoachThread(store: LocalStore, threadId: CoachThreadId): Promise<void> {
  const messages = await store.coachMessages.list();
  for (const message of messages) {
    if (message.threadId === threadId) await store.coachMessages.delete(message.id);
  }
  const sessions = await store.syncSessions.list();
  for (const session of sessions) {
    if (session.threadId === threadId) await store.syncSessions.delete(session.id);
  }
  await store.coachThreads.delete(threadId);
}

export interface AppendCoachMessageInput {
  threadId: CoachThreadId;
  role: CoachMessage['role'];
  body: string;
  suggestions?: string[];
  proposal?: CoachProposal | null;
  attachments?: CoachMessage['attachments'];
  source?: CoachMessage['source'];
  now?: Date;
}

export async function appendCoachMessage(store: LocalStore, input: AppendCoachMessageInput): Promise<CoachMessage> {
  const now = input.now ?? new Date();
  const existing = (await store.coachMessages.list()).filter((message) => message.threadId === input.threadId);
  const latest = existing.reduce((max, message) => (message.createdAt > max ? message.createdAt : max), '');
  const createdAt = now.toISOString() <= latest ? new Date(new Date(latest).getTime() + 1).toISOString() : now.toISOString();
  const message = coachMessageSchema.parse({
    id: newCoachMessageId(),
    threadId: input.threadId,
    role: input.role,
    body: input.body,
    createdAt,
    suggestions: input.suggestions ?? [],
    proposal: input.proposal ?? null,
    attachments: input.attachments ?? [],
    source: input.source ?? 'local',
  });
  await store.coachMessages.save(message);
  const thread = await store.coachThreads.get(input.threadId);
  if (thread) {
    const title =
      thread.title === 'New conversation' && input.role === 'user'
        ? input.body.trim().slice(0, 48) || 'New conversation'
        : thread.title;
    await store.coachThreads.save({ ...thread, title, updatedAt: now.toISOString() });
  }
  return message;
}

export interface CoachContext {
  todayKey: DateKey;
  now: Date;
  profileName: string;
  season: Season | null;
  goals: Goal[];
  milestones: Milestone[];
  tasks: Task[];
  blocks: Block[];
  focusSessions: FocusSession[];
  memory: CoachMemoryEntry[];
  syncs: CoachSync[];
  language: string;
  weekStartsOn: WeekStart;
}

export async function loadCoachContext(store: LocalStore, now: Date = new Date()): Promise<CoachContext> {
  const [settings, seasons, goals, milestones, tasks, blocks, focusSessions, memory, syncs] = await Promise.all([
    getAppSettings(store),
    store.seasons.list(),
    store.goals.list(),
    store.milestones.list(),
    store.tasks.list(),
    store.blocks.list(),
    store.focusSessions.list(),
    listCoachMemory(store),
    ensureCoachSyncs(store, now),
  ]);
  const active = seasons.find((season) => season.status === 'active') ?? null;
  return {
    todayKey: toDateKey(now),
    now,
    profileName: settings.profile.displayName.trim() || 'Friend',
    season: active,
    goals,
    milestones,
    tasks,
    blocks,
    focusSessions,
    memory,
    syncs,
    language: settings.coach.language,
    weekStartsOn: settings.time.weekStartsOn,
  };
}

export type CoachReadStatus = 'on_track' | 'needs_some_adjustments' | 'needs_major_adjustments';

export interface CoachGoalLine {
  goalId: GoalId;
  goalName: string;
  color: string;
  status: 'on_track' | 'needs_attention' | 'off_track';
  progress: number;
  text: string;
}

export interface CoachRead {
  status: CoachReadStatus;
  label: string;
  summary: string;
  goalLines: CoachGoalLine[];
  focusScore: number;
  weekFocusMinutes: number;
}

function weekRange(todayKey: DateKey, weekStartsOn: WeekStart = 'monday'): { start: DateKey; end: DateKey } {
  return { start: startOfWeekOn(todayKey, weekStartsOn), end: endOfWeekOn(todayKey, weekStartsOn) };
}

function weekFocusMinutes(ctx: CoachContext): number {
  const { start, end } = weekRange(ctx.todayKey, ctx.weekStartsOn);
  let ms = 0;
  for (const session of ctx.focusSessions) {
    if (session.status !== 'ended' || !session.endedAt) continue;
    const key = dateKeyOfTimestamp(session.endedAt);
    if (key >= start && key <= end) ms += session.actualFocusDurationMs ?? 0;
  }
  return Math.round(ms / 60_000);
}

export function computeCoachRead(ctx: CoachContext): CoachRead {
  const seasonGoals = sortGoals(ctx.goals.filter((goal) => goal.kind === 'season' && !goal.archived));
  const goalLines: CoachGoalLine[] = seasonGoals.map((goal) => {
    const progress = goalProgress(goal.id, ctx.tasks, ctx.milestones, ctx.todayKey);
    const total = progress.totalTasks + progress.totalMilestones;
    const done = progress.completedTasks + progress.completedMilestones;
    const fraction = total === 0 ? 0 : done / total;
    const status: CoachGoalLine['status'] = total === 0 ? 'needs_attention' : fraction >= 0.6 ? 'on_track' : fraction >= 0.3 ? 'needs_attention' : 'off_track';
    const text =
      total === 0
        ? 'No tasks or milestones planned yet.'
        : status === 'on_track'
          ? 'is on track.'
          : status === 'needs_attention'
            ? 'needs attention this week.'
            : 'needs a fresh plan.';
    return {
      goalId: goal.id,
      goalName: goal.name,
      color: goal.color,
      status,
      progress: Math.round(fraction * 100),
      text,
    };
  });
  const score = computeFocusScore({ dateKey: ctx.todayKey, blocks: ctx.blocks, tasks: ctx.tasks });
  const goalAverage =
    goalLines.length === 0 ? score.score : Math.round(goalLines.reduce((sum, line) => sum + line.progress, 0) / goalLines.length);
  const combined = Math.round((goalAverage + score.score) / 2);
  const status: CoachReadStatus = combined >= 70 ? 'on_track' : combined >= 40 ? 'needs_some_adjustments' : 'needs_major_adjustments';
  const label =
    status === 'on_track' ? 'On track' : status === 'needs_some_adjustments' ? 'Needs some adjustments' : 'Needs major adjustments';
  const summary =
    status === 'on_track'
      ? "Most of your focused time went where you planned it. I'd keep the sessions that work and hold one more block for what slipped."
      : status === 'needs_some_adjustments'
        ? "A few things slipped this week. Pick one goal to protect tomorrow and move the rest without guilt."
        : 'Your plan and your time are out of step. Let’s pick one thing that matters and give it a real block.';
  return { status, label, summary, goalLines, focusScore: score.score, weekFocusMinutes: weekFocusMinutes(ctx) };
}

export interface WeeklySummary {
  focusMinutes: number;
  focusScore: number;
  completedBlocks: number;
  totalBlocks: number;
  completedTasks: number;
  openTasks: number;
  byGoal: { goalId: GoalId | null; goalName: string; color: string; minutes: number }[];
  topGoalName: string | null;
  bestDay: { dateKey: DateKey; minutes: number } | null;
  text: string;
}

export function computeWeeklySummary(ctx: CoachContext): WeeklySummary {
  const { start, end } = weekRange(ctx.todayKey, ctx.weekStartsOn);
  const occurrences = expandBlocks(ctx.blocks, start, end).filter(
    (occurrence) => !occurrence.block.isAllDay && occurrence.block.type !== 'protected' && !occurrence.block.excludedFromFocusScore,
  );
  const completed = occurrences.filter((occurrence) => occurrence.block.isCompleted);
  const totalMinutes = occurrences.reduce((sum, occurrence) => sum + Math.max(0, occurrence.endMinutes - occurrence.startMinutes), 0);
  const completedMinutes = completed.reduce((sum, occurrence) => sum + Math.max(0, occurrence.endMinutes - occurrence.startMinutes), 0);
  const focusScore = totalMinutes === 0 ? 0 : Math.max(0, Math.min(100, Math.round((completedMinutes / totalMinutes) * 100)));
  const goalMap = new Map<string, { goalId: GoalId | null; goalName: string; color: string; minutes: number }>();
  for (const occurrence of completed) {
    const goal = occurrence.block.goalId ? ctx.goals.find((item) => item.id === occurrence.block.goalId) : undefined;
    const key = goal?.id ?? 'none';
    const entry = goalMap.get(key) ?? {
      goalId: goal?.id ?? null,
      goalName: goal?.name ?? 'No goal',
      color: goal?.color ?? 'gray',
      minutes: 0,
    };
    entry.minutes += Math.max(0, occurrence.endMinutes - occurrence.startMinutes);
    goalMap.set(key, entry);
  }
  const byGoal = [...goalMap.values()].sort((a, b) => b.minutes - a.minutes);
  const topGoalName = byGoal[0]?.goalName ?? null;
  const dayMinutes = new Map<DateKey, number>();
  for (const session of ctx.focusSessions) {
    if (session.status !== 'ended' || !session.endedAt) continue;
    const key = dateKeyOfTimestamp(session.endedAt);
    if (key < start || key > end) continue;
    dayMinutes.set(key, (dayMinutes.get(key) ?? 0) + Math.round((session.actualFocusDurationMs ?? 0) / 60_000));
  }
  let bestDay: WeeklySummary['bestDay'] = null;
  for (const [dateKey, minutes] of dayMinutes) {
    if (!bestDay || minutes > bestDay.minutes) bestDay = { dateKey, minutes };
  }
  const completedTasks = ctx.tasks.filter(
    (task) => task.completedAt !== null && dateKeyOfTimestamp(task.completedAt) >= start && dateKeyOfTimestamp(task.completedAt) <= end,
  ).length;
  const openTasks = ctx.tasks.filter((task) => task.completedAt === null && !task.isHabit).length;
  const focusMinutes = weekFocusMinutes(ctx);
  const parts: string[] = [];
  parts.push(
    completed.length === 0
      ? 'No blocks are marked done this week yet.'
      : `You finished ${completed.length} of ${occurrences.length} blocks this week (${focusScore}% follow-through).`,
  );
  if (topGoalName) parts.push(`Most of your completed time went to “${topGoalName}”.`);
  if (bestDay) parts.push(`Your best focus day was ${bestDay.dateKey} with ${bestDay.minutes} focused minutes.`);
  parts.push(openTasks === 0 ? 'Nothing is left open on your task list.' : `${openTasks} open ${openTasks === 1 ? 'task is' : 'tasks are'} still waiting.`);
  return {
    focusMinutes,
    focusScore,
    completedBlocks: completed.length,
    totalBlocks: occurrences.length,
    completedTasks,
    openTasks,
    byGoal,
    topGoalName,
    bestDay,
    text: parts.join(' '),
  };
}

export interface DailyPlan {
  todayBlocks: BlockOccurrence[];
  plannedTasks: Task[];
  openTasks: Task[];
  nextUp: { kind: 'block' | 'task'; title: string; timeLabel: string | null } | null;
}

function formatMinutesLabel(minutes: number): string {
  const total = ((Math.round(minutes) % 1440) + 1440) % 1440;
  const hours = Math.floor(total / 60);
  const mins = total % 60;
  return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}`;
}

export function computeDailyPlan(ctx: CoachContext): DailyPlan {
  const archivedGoalIds = new Set(ctx.goals.filter((goal) => goal.archived).map((goal) => goal.id));
  const taskById = new Map(ctx.tasks.map((task) => [task.id, task]));
  const todayBlocks = expandBlocks(ctx.blocks, ctx.todayKey, ctx.todayKey)
    .filter((occurrence) => {
      if (occurrence.dateKey !== ctx.todayKey) return false;
      if (occurrence.block.isCompleted || occurrence.block.isAllDay) return false;
      if (occurrence.block.type === 'protected' || occurrence.block.type === 'ritual') return false;
      if (occurrence.block.goalId && archivedGoalIds.has(occurrence.block.goalId)) return false;
      const linkedTask = occurrence.block.taskId ? taskById.get(occurrence.block.taskId) : undefined;
      if (linkedTask) {
        const completed = linkedTask.isHabit
          ? isTaskCompletedOn(linkedTask, ctx.todayKey)
          : linkedTask.completedAt !== null;
        if (completed) return false;
      }
      return true;
    })
    .sort((a, b) => a.startMinutes - b.startMinutes || a.block.id.localeCompare(b.block.id));
  const plannedTasks = ctx.tasks
    .filter(
      (task) =>
        task.plannedFor === ctx.todayKey &&
        (task.isHabit ? !isTaskCompletedOn(task, ctx.todayKey) : task.completedAt === null) &&
        (!task.goalId || !archivedGoalIds.has(task.goalId)),
    )
    .sort(
      (a, b) =>
        (a.plannedOrder ?? 0) - (b.plannedOrder ?? 0) ||
        a.order - b.order ||
        a.createdAt.localeCompare(b.createdAt) ||
        a.id.localeCompare(b.id),
    );
  const scheduledTaskIds = new Set(
    expandBlocks(ctx.blocks, ctx.todayKey, addDays(ctx.todayKey, 60))
      .filter((occurrence) => occurrence.block.taskId !== null)
      .map((occurrence) => occurrence.block.taskId),
  );
  const openTasks = sortTasks(
    ctx.tasks.filter(
      (task) =>
        task.completedAt === null &&
        !task.isHabit &&
        !scheduledTaskIds.has(task.id) &&
        (!task.goalId || !archivedGoalIds.has(task.goalId)),
    ),
  );
  const firstBlock = todayBlocks[0];
  const nextUp: DailyPlan['nextUp'] = firstBlock
    ? {
        kind: 'block',
        title: firstBlock.block.title,
        timeLabel: formatMinutesLabel(firstBlock.startMinutes),
      }
    : plannedTasks[0]
      ? { kind: 'task', title: plannedTasks[0].title, timeLabel: null }
      : openTasks[0]
        ? { kind: 'task', title: openTasks[0].title, timeLabel: null }
        : null;
  return { todayBlocks, plannedTasks, openTasks, nextUp };
}

export const PLAN_MY_DAY_TASK_LIMIT = 6;

export interface PlanMyDayTask {
  kind: 'block' | 'task';
  title: string;
  taskId: TaskId | null;
  blockId: BlockId | null;
  startMinutes: number | null;
  endMinutes: number | null;
  estimatedMinutes: number | null;
}

export interface PlanMyDay {
  tasks: PlanMyDayTask[];
  omitted: number;
}

export function planMyDay(ctx: CoachContext): PlanMyDay {
  const archivedGoalIds = new Set(ctx.goals.filter((goal) => goal.archived).map((goal) => goal.id));
  const items: PlanMyDayTask[] = [];
  const seenTaskIds = new Set<string>();
  const seenTitles = new Set<string>();
  const push = (item: PlanMyDayTask) => {
    if (item.taskId && seenTaskIds.has(item.taskId)) return;
    const key = item.title.trim().toLowerCase();
    if (!item.taskId && seenTitles.has(key)) return;
    if (item.taskId) seenTaskIds.add(item.taskId);
    seenTitles.add(key);
    items.push(item);
  };
  const taskById = new Map(ctx.tasks.map((task) => [task.id, task]));
  const todayBlocks = expandBlocks(ctx.blocks, ctx.todayKey, ctx.todayKey)
    .filter((occurrence) => {
      if (occurrence.dateKey !== ctx.todayKey) return false;
      if (occurrence.block.isCompleted || occurrence.block.isAllDay) return false;
      if (occurrence.block.type === 'protected' || occurrence.block.type === 'ritual') return false;
      if (
        occurrence.block.type !== 'task' &&
        occurrence.block.type !== 'habit' &&
        occurrence.block.taskId === null
      ) {
        return false;
      }
      if (occurrence.block.goalId && archivedGoalIds.has(occurrence.block.goalId)) return false;
      const linkedTask = occurrence.block.taskId ? taskById.get(occurrence.block.taskId) : undefined;
      if (linkedTask) {
        const completed = linkedTask.isHabit
          ? isTaskCompletedOn(linkedTask, ctx.todayKey)
          : linkedTask.completedAt !== null;
        if (completed) return false;
      }
      return true;
    })
    .sort((a, b) => a.startMinutes - b.startMinutes || a.block.id.localeCompare(b.block.id));
  for (const occurrence of todayBlocks) {
    push({
      kind: 'block',
      title: occurrence.block.title,
      taskId: occurrence.block.taskId,
      blockId: occurrence.block.id,
      startMinutes: occurrence.startMinutes,
      endMinutes: occurrence.endMinutes,
      estimatedMinutes: occurrence.endMinutes - occurrence.startMinutes,
    });
  }
  const scheduledTaskIds = new Set(
    expandBlocks(ctx.blocks, ctx.todayKey, addDays(ctx.todayKey, 60))
      .filter((occurrence) => occurrence.block.taskId !== null)
      .map((occurrence) => occurrence.block.taskId),
  );
  const plannedTasks = ctx.tasks
    .filter(
      (task) =>
        task.plannedFor === ctx.todayKey &&
        (task.isHabit ? !isTaskCompletedOn(task, ctx.todayKey) : task.completedAt === null) &&
        (!task.goalId || !archivedGoalIds.has(task.goalId)),
    )
    .sort(
      (a, b) =>
        (a.plannedOrder ?? 0) - (b.plannedOrder ?? 0) ||
        a.order - b.order ||
        a.createdAt.localeCompare(b.createdAt) ||
        a.id.localeCompare(b.id),
    );
  for (const task of plannedTasks) {
    if (scheduledTaskIds.has(task.id)) continue;
    push({
      kind: 'task',
      title: task.title,
      taskId: task.id,
      blockId: null,
      startMinutes: null,
      endMinutes: null,
      estimatedMinutes: task.estimatedMinutes,
    });
  }
  const openTasks = sortTasks(
    ctx.tasks.filter(
      (task) =>
        task.completedAt === null &&
        !task.isHabit &&
        !scheduledTaskIds.has(task.id) &&
        (!task.goalId || !archivedGoalIds.has(task.goalId)),
    ),
  );
  for (const task of openTasks) {
    push({
      kind: 'task',
      title: task.title,
      taskId: task.id,
      blockId: null,
      startMinutes: null,
      endMinutes: null,
      estimatedMinutes: task.estimatedMinutes,
    });
  }
  const limited = items.slice(0, PLAN_MY_DAY_TASK_LIMIT);
  return { tasks: limited, omitted: Math.max(0, items.length - limited.length) };
}

export interface CoachReply {
  intent: string;
  body: string;
  suggestions: string[];
  proposal: CoachProposal | null;
  action: 'startDailySync' | 'startWeeklySync' | 'openLoops' | null;
  memory: { text: string; kind: 'fact' | 'preference' } | null;
}

function memoryValue(ctx: CoachContext, key: string): string | null {
  return ctx.memory.find((entry) => entry.questionKey === key)?.text ?? null;
}

function proposalId(): string {
  return crypto.randomUUID();
}

function proposeChange(ctx: CoachContext): CoachProposal | null {
  const yesterday = addDays(ctx.todayKey, -1);
  const tomorrow = addDays(ctx.todayKey, 1);
  const overdue = expandBlocks(ctx.blocks, addDays(ctx.todayKey, -7), ctx.todayKey)
    .filter(
      (occurrence) =>
        !occurrence.block.isCompleted &&
        !occurrence.block.isAllDay &&
        occurrence.block.type !== 'protected' &&
        occurrence.dateKey <= ctx.todayKey,
    )
    .sort((a, b) => a.dateKey.localeCompare(b.dateKey) || a.startMinutes - b.startMinutes)[0];
  if (overdue) {
    const duration = Math.max(15, overdue.endMinutes - overdue.startMinutes);
    const startMinutes = Math.min(overdue.startMinutes, 1440 - duration);
    return {
      id: proposalId(),
      kind: 'moveBlock',
      title: `Move “${overdue.block.title}” to tomorrow`,
      detail: `It was planned for ${overdue.dateKey} at ${formatMinutesLabel(overdue.startMinutes)} and is still open. I'll move it to ${tomorrow} at ${formatMinutesLabel(startMinutes)}.`,
      status: 'pending',
      payload: {
        blockId: overdue.block.id,
        occurrenceDate: overdue.dateKey,
        dateKey: tomorrow,
        startMinutes,
        endMinutes: startMinutes + duration,
      },
    };
  }
  const scheduledTaskIds = new Set(
    expandBlocks(ctx.blocks, ctx.todayKey, addDays(ctx.todayKey, 60))
      .filter((occurrence) => occurrence.block.taskId !== null)
      .map((occurrence) => occurrence.block.taskId),
  );
  const unscheduled = sortTasks(ctx.tasks.filter((task) => task.completedAt === null && !task.isHabit && !scheduledTaskIds.has(task.id)))[0];
  if (unscheduled) {
    const duration = Math.min(240, Math.max(30, unscheduled.estimatedMinutes ?? 60));
    return {
      id: proposalId(),
      kind: 'createBlock',
      title: `Schedule “${unscheduled.title}” tomorrow`,
      detail: `It has no block on your calendar yet. I'll hold ${formatMinutesLabel(9 * 60)}–${formatMinutesLabel(9 * 60 + duration)} on ${tomorrow} for it.`,
      status: 'pending',
      payload: { taskId: unscheduled.id, dateKey: tomorrow, startMinutes: 9 * 60, durationMinutes: duration },
    };
  }
  void yesterday;
  return null;
}

function archivedGoalIdSet(ctx: CoachContext): Set<string> {
  return new Set(ctx.goals.filter((goal) => goal.archived).map((goal) => goal.id));
}

function unscheduledOpenTasks(ctx: CoachContext): Task[] {
  const archived = archivedGoalIdSet(ctx);
  const scheduledTaskIds = new Set(
    expandBlocks(ctx.blocks, ctx.todayKey, addDays(ctx.todayKey, 60))
      .filter((occurrence) => occurrence.block.taskId !== null)
      .map((occurrence) => occurrence.block.taskId),
  );
  return sortTasks(
    ctx.tasks.filter(
      (task) =>
        task.completedAt === null &&
        !task.isHabit &&
        !scheduledTaskIds.has(task.id) &&
        (!task.goalId || !archived.has(task.goalId)),
    ),
  );
}

function openOccurrencesBetween(ctx: CoachContext, start: DateKey, end: DateKey): BlockOccurrence[] {
  const archived = archivedGoalIdSet(ctx);
  return expandBlocks(ctx.blocks, start, end)
    .filter(
      (occurrence) =>
        !occurrence.block.isCompleted &&
        !occurrence.block.isAllDay &&
        occurrence.block.type !== 'protected' &&
        !(occurrence.block.goalId && archived.has(occurrence.block.goalId)),
    )
    .sort((a, b) => a.dateKey.localeCompare(b.dateKey) || a.startMinutes - b.startMinutes || a.block.id.localeCompare(b.block.id));
}

function describeBlocks(occurrences: readonly BlockOccurrence[], max = 4): string {
  const shown = occurrences
    .slice(0, max)
    .map((occurrence) => `${formatMinutesLabel(occurrence.startMinutes)} ${occurrence.block.title}`)
    .join(', ');
  const rest = occurrences.length - Math.min(occurrences.length, max);
  return rest > 0 ? `${shown} and ${rest} more` : shown;
}

function scheduleProposalForTask(ctx: CoachContext, task: Task, dateKey: DateKey): CoachProposal {
  const duration = Math.min(240, Math.max(30, task.estimatedMinutes ?? 60));
  const startMinutes = findFreeSlot(ctx.blocks, dateKey, duration, 9 * 60);
  return {
    id: proposalId(),
    kind: 'createBlock',
    title: `Schedule “${task.title}” on ${dateKey}`,
    detail: `It has no block yet. I'll hold ${formatMinutesLabel(startMinutes)}–${formatMinutesLabel(startMinutes + duration)} on ${dateKey} for it.`,
    status: 'pending',
    payload: { taskId: task.id, dateKey, startMinutes, durationMinutes: duration },
  };
}

export const WEEKLY_REVIEW_CUTOFF_HOUR = 14;

export function effectiveSyncDayKey(now: Date, cutoffHour: number = WEEKLY_REVIEW_CUTOFF_HOUR): DateKey {
  const key = toDateKey(now);
  return now.getHours() < cutoffHour ? addDays(key, -1) : key;
}

export interface WeeklyReviewCta {
  date: DateKey;
  syncId: string;
  label: string;
  detail: string;
}

export function weeklyReviewCta(
  syncs: readonly CoachSync[],
  sessions: readonly SyncSession[],
  now: Date = new Date(),
): WeeklyReviewCta | null {
  const weekly = syncs.find((sync) => sync.kind === 'weekly' && sync.enabled);
  if (!weekly) return null;
  const todayKey = toDateKey(now);
  const effectiveKey = effectiveSyncDayKey(now);
  const weekdays = weekly.weekdays.length > 0 ? weekly.weekdays : [0, 1, 2, 3, 4, 5, 6];
  const [hours, minutes] = weekly.time.split(':').map(Number);
  const syncMinutes = (hours ?? 0) * 60 + (minutes ?? 0);
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  for (let offset = 0; offset < 8; offset += 1) {
    const dateKey = addDays(effectiveKey, -offset);
    const weekday = fromDateKey(dateKey).getDay();
    if (!weekdays.includes(weekday)) continue;
    if (dateKey === todayKey && nowMinutes < syncMinutes) return null;
    const done = sessions.some(
      (session) =>
        session.kind === 'weekly' &&
        session.status === 'completed' &&
        session.date >= dateKey &&
        session.date <= todayKey,
    );
    if (done) return null;
    return {
      date: dateKey,
      syncId: weekly.id,
      label: 'Review week',
      detail: `Your weekly review for ${dateKey} is ready.`,
    };
  }
  return null;
}

export function respondLocally(ctx: CoachContext, prompt: string): CoachReply {
  const text = prompt.trim();
  const lower = text.toLowerCase();
  const name = ctx.profileName;
  const baseSuggestions = ["How's my week going?", 'What should I do first?', 'Tell me what to change'];
  const greeting = (() => {
    const hour = ctx.now.getHours();
    if (hour < 12) return 'Good morning';
    if (hour < 18) return 'Good afternoon';
    return 'Good evening';
  })();

  const rememberMatch = /^(?:remember(?:\s+that)?|note that|keep in mind)\b[\s:,]*(.*)$/i.exec(text);
  if (rememberMatch) {
    const memoryText = (rememberMatch[1] ?? '').trim();
    if (!memoryText) {
      return {
        intent: 'remember',
        body: 'What should I remember? Try “Remember that I focus best in the morning.”',
        suggestions: baseSuggestions,
        proposal: null,
        action: null,
        memory: null,
      };
    }
    return {
      intent: 'remember',
      body: `I'll remember that: “${memoryText}”. You can edit or remove it any time in Coach settings.`,
      suggestions: baseSuggestions,
      proposal: null,
      action: null,
      memory: { text: memoryText, kind: 'fact' },
    };
  }

  if (/(what do you (know|remember)|my memory|coach memory)/i.test(lower)) {
    if (ctx.memory.length === 0) {
      return {
        intent: 'memory',
        body: "I don't know much about you yet. Answer a few questions in Coach settings and I'll tailor my suggestions.",
        suggestions: ['Remember that I focus best in the morning', ...baseSuggestions],
        proposal: null,
        action: null,
        memory: null,
      };
    }
    const lines = ctx.memory.map((entry) => `• ${entry.text}`).join('\n');
    return {
      intent: 'memory',
      body: `Here's what I know about you:\n${lines}`,
      suggestions: baseSuggestions,
      proposal: null,
      action: null,
      memory: null,
    };
  }

  if (/(how('s| is) my week|week going|how did (my|the) week|week look)/i.test(lower)) {
    const summary = computeWeeklySummary(ctx);
    return {
      intent: 'weeklySummary',
      body: summary.text,
      suggestions: ['Review my week', 'What should I do first?', 'Tell me what to change'],
      proposal: null,
      action: null,
      memory: null,
    };
  }

  if (/(what should i do (first|next)|what'?s next|what next|first thing)/i.test(lower)) {
    const plan = computeDailyPlan(ctx);
    const focusTime = memoryValue(ctx, 'focusTime');
    if (!plan.nextUp) {
      return {
        intent: 'nextUp',
        body: 'Nothing is scheduled or waiting today. Tell me what’s on your plate and I’ll help you turn it into tasks.',
        suggestions: ['Plan my day', 'Set up a loop'],
        proposal: null,
        action: null,
        memory: null,
      };
    }
    const when = plan.nextUp.timeLabel ? ` at ${plan.nextUp.timeLabel}` : '';
    const memoryNote = focusTime ? ` You told me you focus best ${focusTime.toLowerCase()} — protect that window if you can.` : '';
    return {
      intent: 'nextUp',
      body: `Start with “${plan.nextUp.title}”${when}. It's the next open ${plan.nextUp.kind === 'block' ? 'block' : 'task'} on your plan.${memoryNote}`,
      suggestions: ['Plan my day', "How's my week going?", 'Tell me what to change'],
      proposal: null,
      action: null,
      memory: null,
    };
  }

  if (/(prepare for tomorrow|plan tomorrow|tomorrow'?s plan)/i.test(lower)) {
    const tomorrowKey = addDays(ctx.todayKey, 1);
    const occurrences = openOccurrencesBetween(ctx, tomorrowKey, tomorrowKey);
    const plannedTasks = ctx.tasks
      .filter(
        (task) =>
          task.plannedFor === tomorrowKey &&
          (task.isHabit ? !isTaskCompletedOn(task, tomorrowKey) : task.completedAt === null) &&
          (!task.goalId || !archivedGoalIdSet(ctx).has(task.goalId)),
      )
      .sort((a, b) => (a.plannedOrder ?? 0) - (b.plannedOrder ?? 0) || a.order - b.order);
    const openTask = unscheduledOpenTasks(ctx)[0] ?? null;
    const parts: string[] = [];
    parts.push(
      occurrences.length > 0
        ? `Tomorrow has ${occurrences.length} open ${occurrences.length === 1 ? 'block' : 'blocks'}: ${describeBlocks(occurrences)}.`
        : 'Tomorrow has no blocks yet.',
    );
    if (plannedTasks.length > 0) {
      parts.push(`Planned tasks: ${plannedTasks.slice(0, 3).map((task) => `“${task.title}”`).join(', ')}.`);
    }
    const proposal = openTask ? scheduleProposalForTask(ctx, openTask, tomorrowKey) : null;
    if (proposal) parts.push(`Want me to hold a block for “${openTask?.title ?? ''}”? Keep it or skip it.`);
    else if (occurrences.length === 0) parts.push('Tell me what’s on your plate and I’ll turn it into tasks.');
    return {
      intent: 'prepareTomorrow',
      body: parts.join(' '),
      suggestions: ['Plan next week', 'What should I do first?', "How's my week going?"],
      proposal,
      action: null,
      memory: null,
    };
  }

  if (/(plan next week|next week'?s plan|plan for next week|maximize next week)/i.test(lower)) {
    const nextWeekStart = startOfWeekOn(addDays(ctx.todayKey, 7), ctx.weekStartsOn);
    const nextWeekEnd = addDays(nextWeekStart, 6);
    const occurrences = openOccurrencesBetween(ctx, nextWeekStart, nextWeekEnd);
    const openTask = unscheduledOpenTasks(ctx)[0] ?? null;
    const goalMinutes = new Map<string, number>();
    for (const occurrence of occurrences) {
      const goal = occurrence.block.goalId ? ctx.goals.find((item) => item.id === occurrence.block.goalId) : undefined;
      if (!goal) continue;
      goalMinutes.set(goal.name, (goalMinutes.get(goal.name) ?? 0) + Math.max(0, occurrence.endMinutes - occurrence.startMinutes));
    }
    const topGoal = [...goalMinutes.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
    const read = computeCoachRead(ctx);
    const struggling = read.goalLines.find((line) => line.status !== 'on_track');
    const parts: string[] = [];
    parts.push(
      occurrences.length > 0
        ? `Next week (${nextWeekStart} to ${nextWeekEnd}) has ${occurrences.length} ${occurrences.length === 1 ? 'block' : 'blocks'} planned.`
        : `Next week (${nextWeekStart} to ${nextWeekEnd}) is open.`,
    );
    if (topGoal) parts.push(`Most planned time goes to “${topGoal[0]}”.`);
    if (struggling) parts.push(`“${struggling.goalName}” needs attention (${struggling.progress}% done).`);
    const proposal = openTask ? scheduleProposalForTask(ctx, openTask, nextWeekStart) : null;
    if (proposal) parts.push(`I can hold a block for “${openTask?.title ?? ''}” — keep it or skip it.`);
    else parts.push('Pick one thing that matters and give it a real block.');
    return {
      intent: 'planNextWeek',
      body: parts.join(' '),
      suggestions: ['Review my week', 'Prepare for tomorrow', 'What should I do first?'],
      proposal,
      action: null,
      memory: null,
    };
  }

  if (/(plan my day|daily sync|start daily|daily review)/i.test(lower)) {
    return {
      intent: 'dailySync',
      body: "Let's run your daily sync. I'll ask you two quick questions and turn your answers into a plan for today.",
      suggestions: [],
      proposal: null,
      action: 'startDailySync',
      memory: null,
    };
  }

  if (/(review my week|weekly sync|start weekly|weekly review)/i.test(lower)) {
    return {
      intent: 'weeklySync',
      body: "Let's run your weekly sync. I'll ask how the week went, then we'll pick what to change next week.",
      suggestions: [],
      proposal: null,
      action: 'startWeeklySync',
      memory: null,
    };
  }

  if (/(set up a loop|new loop|loops?\b)/i.test(lower)) {
    return {
      intent: 'loops',
      body: 'Loops are routines I run for you on a schedule — a morning brief, a nudge for open tasks, or a weekly focus trend. Open Toolkit › Loops to pick a template or build your own.',
      suggestions: ['Open loops', "How's my week going?"],
      proposal: null,
      action: 'openLoops',
      memory: null,
    };
  }

  if (/(tell me what to change|what should i change|change my plan|adjust my plan|fix my plan|what to change)/i.test(lower)) {
    const proposal = proposeChange(ctx);
    if (!proposal) {
      return {
        intent: 'proposeChange',
        body: 'Nothing looks off right now — your open work is already on the calendar. Add a task or tell me what’s on your plate.',
        suggestions: baseSuggestions,
        proposal: null,
        action: null,
        memory: null,
      };
    }
    return {
      intent: 'proposeChange',
      body: `Here's one change that would help: ${proposal.detail} Keep it or skip it.`,
      suggestions: [],
      proposal,
      action: null,
      memory: null,
    };
  }

  const addTaskMatch = /^(?:add task|add a task|remind me to|todo)[:\s]+(.+)$/i.exec(text);
  if (addTaskMatch) {
    const title = (addTaskMatch[1] ?? '').trim();
    const inbox = ctx.goals.find((goal) => goal.kind === 'inbox' && !goal.archived) ?? null;
    const proposal: CoachProposal = {
      id: proposalId(),
      kind: 'createTask',
      title: `Add “${title}” to Inbox`,
      detail: `I'll add “${title}” as a task in ${inbox?.name ?? 'Inbox'}.`,
      status: 'pending',
      payload: { title, goalId: inbox?.id ?? null },
    };
    return {
      intent: 'createTask',
      body: `I can add that for you: ${proposal.detail} Keep it or skip it.`,
      suggestions: [],
      proposal,
      action: null,
      memory: null,
    };
  }

  if (/^(hi|hello|hey|good (morning|afternoon|evening))\b/i.test(lower)) {
    return {
      intent: 'greeting',
      body: `${greeting}, ${name}. What's on your mind?`,
      suggestions: ["How's my week going?", 'What should I do first?', 'Set up a loop'],
      proposal: null,
      action: null,
      memory: null,
    };
  }

  if (/(help|what can you do|who are you)/i.test(lower)) {
    return {
      intent: 'help',
      body: `I'm your local coach, ${name}. I work offline with your calendar, tasks and season. Ask me how your week is going, what to do first, to plan your day or review your week, or tell me what to change. You can also say “Remember that…” and I'll keep it in your coach memory.`,
      suggestions: baseSuggestions,
      proposal: null,
      action: null,
      memory: null,
    };
  }

  const focusTime = memoryValue(ctx, 'focusTime');
  const memoryNote = focusTime ? ` You told me you focus best ${focusTime.toLowerCase()}.` : '';
  return {
    intent: 'fallback',
    body: `I'm your local coach, so I answer from your calendar, tasks and season.${memoryNote} Try “How's my week going?”, “What should I do first?”, or “Tell me what to change.”`,
    suggestions: baseSuggestions,
    proposal: null,
    action: null,
    memory: null,
  };
}

export interface ApplyProposalResult {
  applied: boolean;
  message: string;
  blockId?: string;
}

async function applyProposal(
  store: LocalStore,
  proposal: CoachProposal,
  now: Date,
): Promise<ApplyProposalResult> {
  switch (proposal.kind) {
    case 'moveBlock': {
      const blockId = proposal.payload.blockId as BlockId | undefined;
      const occurrenceDate = proposal.payload.occurrenceDate as DateKey | undefined;
      const dateKey = proposal.payload.dateKey as DateKey | undefined;
      const startMinutes = proposal.payload.startMinutes as number | undefined;
      const endMinutes = proposal.payload.endMinutes as number | undefined;
      if (!blockId || !dateKey || startMinutes === undefined || endMinutes === undefined) {
        return { applied: false, message: 'That block is no longer available.' };
      }
      const block = await store.blocks.get(blockId);
      if (!block) return { applied: false, message: 'That block is no longer available.' };
      if (block.recurrence && occurrenceDate) {
        const split = splitBlockOccurrence(block, occurrenceDate);
        if (split) {
          await store.blocks.save(split.series);
          const moved: Block = {
            ...split.single,
            startTime: timestampFor(dateKey, startMinutes),
            endTime: timestampFor(dateKey, endMinutes),
          };
          await store.blocks.save(moved);
          return { applied: true, message: `Moved “${block.title}” to ${dateKey}.`, blockId: moved.id };
        }
      }
      const moved: Block = {
        ...block,
        startTime: timestampFor(dateKey, startMinutes),
        endTime: timestampFor(dateKey, endMinutes),
      };
      await store.blocks.save(moved);
      return { applied: true, message: `Moved “${block.title}” to ${dateKey}.`, blockId: moved.id };
    }
    case 'createBlock': {
      const taskId = proposal.payload.taskId as TaskId | undefined;
      const dateKey = proposal.payload.dateKey as DateKey | undefined;
      const startMinutes = proposal.payload.startMinutes as number | undefined;
      const durationMinutes = (proposal.payload.durationMinutes as number | undefined) ?? 60;
      if (!taskId || !dateKey || startMinutes === undefined) {
        return { applied: false, message: 'That task is no longer available.' };
      }
      const task = await store.tasks.get(taskId);
      if (!task) return { applied: false, message: 'That task is no longer available.' };
      const block: Block = {
        id: newBlockId(),
        title: task.title,
        notes: '',
        type: 'task',
        startTime: timestampFor(dateKey, startMinutes),
        endTime: timestampFor(dateKey, startMinutes + durationMinutes),
        goalId: task.goalId,
        taskId: task.id,
        isCompleted: false,
        isAllDay: false,
        ritual: null,
        recurrence: null,
        recurrenceExceptions: [],
        excludedFromFocusScore: false,
        energyRating: null,
        reflection: null,
        source: 'local',
        externalId: null,
      };
      await store.blocks.save(block);
      return { applied: true, message: `Scheduled “${task.title}” on ${dateKey}.`, blockId: block.id };
    }
    case 'createTask': {
      const title = (proposal.payload.title as string | undefined)?.trim();
      if (!title) return { applied: false, message: 'That task has no title.' };
      const goalId = (proposal.payload.goalId as GoalId | null | undefined) ?? null;
      const existing = await store.tasks.list();
      const task = createTask({
        title,
        goalId,
        order: nextOrder(existing.filter((item) => item.goalId === goalId)),
        now,
      });
      await store.tasks.save(task);
      return { applied: true, message: `Added “${title}” to your tasks.` };
    }
    case 'completeTask': {
      const taskId = proposal.payload.taskId as TaskId | undefined;
      if (!taskId) return { applied: false, message: 'That task is no longer available.' };
      const task = await store.tasks.get(taskId);
      if (!task) return { applied: false, message: 'That task is no longer available.' };
      await store.tasks.save({ ...task, completedAt: now.toISOString() });
      return { applied: true, message: `Marked “${task.title}” done.` };
    }
  }
}

const proposalQueues = new WeakMap<LocalStore, Promise<unknown>>();

async function applyCoachProposalNow(
  store: LocalStore,
  proposal: CoachProposal,
  now: Date,
): Promise<ApplyProposalResult> {
  const messages = await store.coachMessages.list();
  const stored = messages.find((message) => message.proposal?.id === proposal.id)?.proposal;
  const current = stored ?? proposal;
  if (current.status !== 'pending') return { applied: false, message: 'This change was already settled.' };
  const result = await applyProposal(store, current, now);
  if (result.applied) {
    for (const message of messages) {
      if (message.proposal?.id === current.id) {
        await store.coachMessages.save({ ...message, proposal: { ...message.proposal, status: 'kept' } });
      }
    }
  }
  return result;
}

export async function applyCoachProposal(
  store: LocalStore,
  proposal: CoachProposal,
  now: Date = new Date(),
): Promise<ApplyProposalResult> {
  const previous = proposalQueues.get(store) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(() => applyCoachProposalNow(store, proposal, now));
  proposalQueues.set(store, next);
  try {
    return await next;
  } finally {
    if (proposalQueues.get(store) === next) proposalQueues.delete(store);
  }
}

export interface CoachProviderMessage {
  role: 'user' | 'assistant';
  content: string;
  images?: { dataUrl: string; name?: string }[];
}

export interface CoachProviderRequest {
  system: string;
  messages: CoachProviderMessage[];
  settings: CoachProviderSettings;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export interface CoachProvider {
  id: string;
  complete(request: CoachProviderRequest): Promise<string>;
}

export const openAiCompatibleProvider: CoachProvider = {
  id: 'openai-compatible',
  async complete(request) {
    const { settings } = request;
    const baseUrl = settings.baseUrl.trim().replace(/\/+$/, '');
    if (!/^https?:\/\//i.test(baseUrl)) throw new Error('Add an http(s) endpoint URL for your provider.');
    if (!settings.model.trim()) throw new Error('Add a model name for your provider.');
    const fetchImpl = request.fetchImpl ?? fetch;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), request.timeoutMs ?? 15_000);
    try {
      const response = await fetchImpl(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(settings.apiKey.trim() ? { Authorization: `Bearer ${settings.apiKey.trim()}` } : {}),
        },
        body: JSON.stringify({
          model: settings.model.trim(),
          messages: [
            { role: 'system', content: request.system },
            ...request.messages.map((message) => ({
              role: message.role,
              content:
                message.images && message.images.length > 0
                  ? [
                      { type: 'text', text: message.content || 'Shared a photo' },
                      ...message.images.map((image) => ({ type: 'image_url', image_url: { url: image.dataUrl } })),
                    ]
                  : message.content,
            })),
          ],
          temperature: 0.4,
        }),
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(`Provider returned ${response.status}`);
      const data = (await response.json()) as {
        choices?: { message?: { content?: string | null } }[];
      };
      const content = data.choices?.[0]?.message?.content?.trim();
      if (!content) throw new Error('Provider returned an empty answer.');
      return content;
    } finally {
      clearTimeout(timeout);
    }
  },
};

export function buildCoachSystemPrompt(ctx: CoachContext): string {
  const plan = computeDailyPlan(ctx);
  const goals = sortGoals(ctx.goals.filter((goal) => !goal.archived))
    .map((goal) => `- ${goal.name} (${goal.kind})`)
    .join('\n');
  const memory = ctx.memory.map((entry) => `- ${entry.text}`).join('\n');
  const todayBlocks = plan.todayBlocks
    .map((occurrence) => `- ${formatMinutesLabel(occurrence.startMinutes)} ${occurrence.block.title}`)
    .join('\n');
  const openTasks = plan.openTasks
    .slice(0, 12)
    .map((task) => `- ${task.title}`)
    .join('\n');
  const language =
    ctx.language === 'auto' ? 'Answer in the language the user writes in.' : `Answer in language code ${ctx.language}.`;
  return [
    `You are the Superfocus coach for ${ctx.profileName}. You are local-first and concise.`,
    language,
    ctx.season ? `Active season: ${ctx.season.name} (${ctx.season.startDate} to ${ctx.season.endDate}).` : 'No active season.',
    `Today is ${ctx.todayKey}.`,
    goals ? `Goals:\n${goals}` : 'No goals yet.',
    todayBlocks ? `Today's open blocks:\n${todayBlocks}` : 'No open blocks today.',
    openTasks ? `Open tasks:\n${openTasks}` : 'No open tasks.',
    memory ? `What you know about the user:\n${memory}` : 'You have no memory notes about the user yet.',
    'Suggest concrete, small next steps grounded in this data. Never invent tasks or blocks that are not listed.',
  ].join('\n\n');
}

export interface AskCoachInput {
  threadId?: CoachThreadId | null;
  prompt: string;
  attachments?: CoachMessage['attachments'];
  now?: Date;
  fetchImpl?: typeof fetch;
  localOnly?: boolean;
}

export interface AskCoachResult {
  thread: CoachThread | null;
  userMessage: CoachMessage | null;
  coachMessage: CoachMessage | null;
  reply: CoachReply;
  usedProvider: boolean;
}

export async function askCoach(store: LocalStore, input: AskCoachInput): Promise<AskCoachResult> {
  const now = input.now ?? new Date();
  const prompt = input.prompt.trim();
  const attachments = input.attachments ?? [];
  if (!prompt && attachments.length === 0) throw new Error('A prompt is required');
  const ctx = await loadCoachContext(store, now);
  const reply = respondLocally(ctx, prompt || (attachments.some((item) => item.kind === 'photo') ? 'I shared a photo with you.' : 'I shared a voice note with you.'));
  if (attachments.length > 0 && reply.intent === 'fallback') {
    const hasPhoto = attachments.some((item) => item.kind === 'photo');
    const hasVoice = attachments.some((item) => item.kind === 'voice');
    const lead = hasPhoto && hasVoice ? 'I got your photo and voice note. ' : hasPhoto ? 'I can see the photo you shared. ' : 'I got your voice note. ';
    reply.body = `${lead}${reply.body}`;
  }

  if (reply.action === 'startDailySync' || reply.action === 'startWeeklySync') {
    return { thread: null, userMessage: null, coachMessage: null, reply, usedProvider: false };
  }

  const titleSource = prompt || (attachments.some((item) => item.kind === 'photo') ? 'Shared a photo' : 'Shared a voice note');
  const thread = input.threadId
    ? (await store.coachThreads.get(input.threadId)) ?? (await createCoachThread(store, { title: titleSource.slice(0, 48), now }))
    : await createCoachThread(store, { title: titleSource.slice(0, 48), now });
  const userMessage = await appendCoachMessage(store, {
    threadId: thread.id,
    role: 'user',
    body: prompt || (attachments.some((item) => item.kind === 'photo') ? 'Shared a photo' : 'Shared a voice note'),
    attachments,
    now,
  });
  const settings = await getAppSettings(store);
  const provider = settings.coach.provider;

  if (!input.localOnly && provider.mode === 'openai-compatible' && provider.baseUrl.trim() && provider.model.trim()) {
    try {
      const recentMessages = (await getCoachMessages(store, thread.id)).slice(-12);
      let imageBudget = 4;
      const history: CoachProviderMessage[] = new Array(recentMessages.length);
      for (let index = recentMessages.length - 1; index >= 0; index -= 1) {
        const message = recentMessages[index] as CoachMessage;
        const photos = message.attachments.filter((attachment) => attachment.kind === 'photo').slice(0, imageBudget);
        imageBudget -= photos.length;
        history[index] = {
          role: message.role === 'user' ? 'user' : 'assistant',
          content: message.body,
          ...(photos.length > 0 ? { images: photos.map((photo) => ({ dataUrl: photo.dataUrl, name: photo.name })) } : {}),
        };
      }
      const answer = await openAiCompatibleProvider.complete({
        system: buildCoachSystemPrompt(ctx),
        messages: history,
        settings: provider,
        fetchImpl: input.fetchImpl,
      });
      if (reply.memory) await addCoachMemory(store, { text: reply.memory.text, kind: reply.memory.kind, source: 'chat', now });
      const coachMessage = await appendCoachMessage(store, {
        threadId: thread.id,
        role: 'coach',
        body: answer,
        suggestions: reply.suggestions,
        proposal: reply.proposal,
        source: 'llm',
        now,
      });
      return { thread, userMessage, coachMessage, reply: { ...reply, body: answer }, usedProvider: true };
    } catch {
      const body = `${reply.body}\n\nYour provider couldn't be reached, so I answered locally.`;
      const coachMessage = await appendCoachMessage(store, {
        threadId: thread.id,
        role: 'coach',
        body,
        suggestions: reply.suggestions,
        proposal: reply.proposal,
        source: 'local',
        now,
      });
      if (reply.memory) await addCoachMemory(store, { text: reply.memory.text, kind: reply.memory.kind, source: 'chat', now });
      return { thread, userMessage, coachMessage, reply: { ...reply, body }, usedProvider: false };
    }
  }

  if (reply.memory) {
    await addCoachMemory(store, { text: reply.memory.text, kind: reply.memory.kind, source: 'chat', now });
  }
  const coachMessage = await appendCoachMessage(store, {
    threadId: thread.id,
    role: 'coach',
    body: reply.body,
    suggestions: reply.suggestions,
    proposal: reply.proposal,
    source: 'local',
    now,
  });
  return { thread, userMessage, coachMessage, reply, usedProvider: false };
}

export function syncQuestions(kind: CoachSyncKind): string[] {
  return kind === 'daily'
    ? ["What's one thing you want to finish today?", 'What might get in the way today?']
    : ['How did this week go — what worked and what slipped?', 'What will you change next week?'];
}

export async function findActiveSync(
  store: LocalStore,
  kind: CoachSyncKind,
  todayKey: DateKey,
  syncId?: string,
): Promise<SyncSession | null> {
  const sessions = await store.syncSessions.list();
  return (
    sessions.find(
      (session) =>
        session.kind === kind &&
        session.date === todayKey &&
        session.status === 'in_progress' &&
        (syncId ? session.syncId === syncId : true),
    ) ?? null
  );
}

export function isSyncScheduledNow(sync: Pick<CoachSync, 'enabled' | 'time' | 'weekdays'>, now: Date): boolean {
  if (!sync.enabled) return false;
  if (sync.weekdays.length > 0 && !sync.weekdays.includes(now.getDay())) return false;
  const [hours, minutes] = sync.time.split(':').map(Number);
  const scheduled = (hours ?? 0) * 60 + (minutes ?? 0);
  return now.getHours() * 60 + now.getMinutes() >= scheduled;
}

export function syncPromptDue(
  syncs: readonly CoachSync[],
  sessions: readonly SyncSession[],
  now: Date,
): CoachSync | null {
  const todayKey = toDateKey(now);
  for (const sync of syncs) {
    if (!isSyncScheduledNow(sync, now)) continue;
    const done = sessions.some(
      (session) =>
        session.kind === sync.kind &&
        session.date === todayKey &&
        session.status === 'completed' &&
        (session.syncId === sync.id || (session.syncId === null && sync.id === sync.kind)),
    );
    if (!done) return sync;
  }
  return null;
}

export async function syncDue(store: LocalStore, kind: CoachSyncKind, todayKey: DateKey): Promise<boolean> {
  const syncs = await ensureCoachSyncs(store);
  const enabled = syncs.some((sync) => sync.kind === kind && sync.enabled);
  if (!enabled) return false;
  const sessions = await store.syncSessions.list();
  return !sessions.some((session) => session.kind === kind && session.date === todayKey);
}

export interface StartSyncResult {
  session: SyncSession;
  thread: CoachThread;
  messages: CoachMessage[];
}

const syncQueues = new WeakMap<LocalStore, Promise<unknown>>();

async function startSyncNow(
  store: LocalStore,
  kind: CoachSyncKind,
  now: Date,
  syncId?: string,
): Promise<StartSyncResult> {
  const todayKey = toDateKey(now);
  const syncs = await ensureCoachSyncs(store, now);
  const requested = syncId ? syncs.find((item) => item.id === syncId) ?? null : null;
  if (requested && !requested.enabled) throw new Error('That sync is paused.');
  const sync =
    requested ??
    syncs.find((item) => item.id === kind && item.enabled) ??
    syncs.find((item) => item.kind === kind && item.enabled) ??
    syncs.find((item) => item.id === kind) ??
    null;
  const existing = await findActiveSync(store, kind, todayKey, sync?.id);
  if (existing) {
    const thread = existing.threadId ? await store.coachThreads.get(existing.threadId) : null;
    if (thread) {
      return { session: existing, thread, messages: await getCoachMessages(store, thread.id) };
    }
  }
  const label = sync?.name ?? (kind === 'daily' ? 'Daily sync' : 'Weekly sync');
  const thread = await createCoachThread(store, { title: `${label} · ${todayKey}`, kind: kind === 'daily' ? 'dailySync' : 'weeklySync', now });
  const session = syncSessionSchema.parse({
    id: newSyncSessionId(),
    kind,
    syncId: sync?.id ?? null,
    date: todayKey,
    threadId: thread.id,
    status: 'in_progress',
    answers: [],
    summary: null,
    startedAt: now.toISOString(),
    completedAt: null,
  });
  await store.syncSessions.save(session);
  const question = syncQuestions(kind)[0] ?? '';
  const greeting = sync && !sync.builtIn ? `Ready for ${sync.name}?` : kind === 'daily' ? 'Ready for our sync?' : 'Ready for our weekly sync?';
  const instructions = sync?.instructions.trim();
  const message = await appendCoachMessage(store, {
    threadId: thread.id,
    role: 'coach',
    body: `${greeting} ${question}${instructions ? `\n\n${instructions}` : ''}`,
    now,
  });
  return { session, thread, messages: [message] };
}

export async function startSync(
  store: LocalStore,
  kind: CoachSyncKind,
  now: Date = new Date(),
  syncId?: string,
): Promise<StartSyncResult> {
  const previous = syncQueues.get(store) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(() => startSyncNow(store, kind, now, syncId));
  syncQueues.set(store, next);
  try {
    return await next;
  } finally {
    if (syncQueues.get(store) === next) syncQueues.delete(store);
  }
}

export interface AnswerSyncResult {
  session: SyncSession;
  messages: CoachMessage[];
  completed: boolean;
}

export async function answerSync(
  store: LocalStore,
  sessionId: SyncSessionId,
  answer: string,
  now: Date = new Date(),
): Promise<AnswerSyncResult> {
  const session = await store.syncSessions.get(sessionId);
  if (!session) throw new Error('Sync session not found');
  if (session.status === 'completed') throw new Error('This sync is already complete.');
  const threadId = session.threadId;
  if (!threadId) throw new Error('Sync session has no thread');
  const trimmed = answer.trim();
  const questions = syncQuestions(session.kind);
  const messages: CoachMessage[] = [];
  messages.push(await appendCoachMessage(store, { threadId, role: 'user', body: trimmed || '(no answer)', now }));
  const answers = [...session.answers, { question: questions[session.answers.length] ?? '', answer: trimmed }];
  if (answers.length < questions.length) {
    const nextQuestion = questions[answers.length] ?? '';
    const ctx = await loadCoachContext(store, now);
    const plan = computeDailyPlan(ctx);
    const ack =
      session.kind === 'daily'
        ? `Got it — “${trimmed}”. You have ${plan.todayBlocks.length} open ${plan.todayBlocks.length === 1 ? 'block' : 'blocks'} today.`
        : `Thanks. ${computeWeeklySummary(ctx).text}`;
    messages.push(
      await appendCoachMessage(store, {
        threadId,
        role: 'coach',
        body: `${ack}\n\n${nextQuestion}`,
        now,
      }),
    );
    const updated = syncSessionSchema.parse({ ...session, answers });
    await store.syncSessions.save(updated);
    return { session: updated, messages, completed: false };
  }
  const ctx = await loadCoachContext(store, now);
  let summary: string;
  if (session.kind === 'daily') {
    const plan = computeDailyPlan(ctx);
    const next = plan.nextUp ? `Start with “${plan.nextUp.title}”.` : 'Add a block for it when you are ready.';
    const dayPlan = planMyDay(ctx);
    const planLine =
      dayPlan.tasks.length > 0
        ? `Your plan fits ${dayPlan.tasks.length} ${dayPlan.tasks.length === 1 ? 'task' : 'tasks'}: ${dayPlan.tasks
            .map((item) => `“${item.title}”`)
            .join(', ')}.${dayPlan.omitted > 0 ? ` ${dayPlan.omitted} more ${dayPlan.omitted === 1 ? 'task is' : 'tasks are'} waiting outside today's plan.` : ''}`
        : '';
    summary = `Today's plan: ${answers[0]?.answer || 'pick one thing that matters'}. Watch out for ${answers[1]?.answer || 'the usual distractions'}. ${next}${planLine ? ` ${planLine}` : ''}`;
  } else {
    const weekly = computeWeeklySummary(ctx);
    summary = `${weekly.text} Next week: ${answers[1]?.answer || 'keep what worked and change one thing'}.`;
    const wentWell: string[] = [];
    if (weekly.totalBlocks > 0) {
      wentWell.push(
        `You finished ${weekly.completedBlocks} of ${weekly.totalBlocks} blocks this week (${weekly.focusScore}% follow-through).`,
      );
    }
    if (answers[0]?.answer) wentWell.push(`What worked: ${answers[0].answer}`);
    if (weekly.bestDay) {
      wentWell.push(`Your best focus day was ${weekly.bestDay.dateKey} with ${weekly.bestDay.minutes} focused minutes.`);
    }
    if (wentWell.length === 0) wentWell.push('You made time to review your week.');
    const notWell: string[] = [];
    const slipped = weekly.totalBlocks - weekly.completedBlocks;
    if (slipped > 0) notWell.push(`${slipped} ${slipped === 1 ? 'block' : 'blocks'} slipped this week.`);
    if (weekly.openTasks > 0) {
      notWell.push(`${weekly.openTasks} open ${weekly.openTasks === 1 ? 'task is' : 'tasks are'} still waiting.`);
    }
    const recommendations: string[] = [
      `Next week: ${answers[1]?.answer || 'keep what worked and change one thing'}.`,
    ];
    if (weekly.topGoalName) recommendations.push(`Protect time for “${weekly.topGoalName}”.`);
    else recommendations.push('Block one thing that matters next week.');
    await createWeeklyReport(store, {
      dateKey: session.date,
      summary,
      wentWell: wentWell.slice(0, 4),
      notWell,
      recommendations,
      rawText: answers.map((entry) => `${entry.question} ${entry.answer}`).join('\n'),
      now,
    });
  }
  const updated = syncSessionSchema.parse({
    ...session,
    answers,
    status: 'completed',
    summary,
    completedAt: now.toISOString(),
  });
  await store.syncSessions.save(updated);
  messages.push(
    await appendCoachMessage(store, {
      threadId,
      role: 'coach',
      body: summary,
      suggestions: session.kind === 'daily' ? ['What should I do first?', "How's my week going?"] : ['Plan my day', 'Tell me what to change'],
      now,
    }),
  );
  return { session: updated, messages, completed: true };
}

export async function listSyncSessions(store: LocalStore): Promise<SyncSession[]> {
  const sessions = await store.syncSessions.list();
  return sessions.sort((a, b) => b.startedAt.localeCompare(a.startedAt) || a.id.localeCompare(b.id));
}

export function coachGreeting(now: Date = new Date()): string {
  const hour = now.getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 18) return 'Good afternoon';
  return 'Good evening';
}

export function formatCoachTime(minutes: number): string {
  return formatMinutesLabel(minutes);
}

export function formatDateLabel(dateKey: DateKey): string {
  const date = fromDateKey(dateKey);
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}
