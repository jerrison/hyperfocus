import {
  appendCoachMessage,
  computeDailyPlan,
  computeWeeklySummary,
  createCoachThread,
  loadCoachContext,
  type CoachContext,
} from './coach';
import { addDays, dateKeyOfTimestamp, toDateKey } from './date';
import {
  loopRunSchema,
  loopSchema,
  type CoachMessage,
  type CoachThread,
  type DateKey,
  type Loop,
  type LoopRun,
  type LoopSchedule,
} from './domain';
import { newLoopId, newLoopRunId, type LoopId } from './ids';
import type { LocalStore } from './store';

export interface LoopTemplate {
  id: string;
  name: string;
  description: string;
  schedule: LoopSchedule;
  time: string;
  weekdays: number[];
  instructions: string;
}

export const LOOP_TEMPLATES: readonly LoopTemplate[] = [
  {
    id: 'morning-brief',
    name: 'Morning brief',
    description: 'Five lines on today: your meetings, the one block worth protecting, and what can wait.',
    schedule: 'daily',
    time: '07:45',
    weekdays: [1, 2, 3, 4, 5],
    instructions: 'Summarize today: open blocks, planned tasks, and the one block worth protecting.',
  },
  {
    id: 'never-miss-a-task',
    name: 'Never miss a task',
    description: 'Turns the promises and requests hiding in your email and team chat into tasks.',
    schedule: 'daily',
    time: '09:00',
    weekdays: [1, 2, 3, 4, 5],
    instructions: 'List open tasks and anything due soon.',
  },
  {
    id: 'focus-trend',
    name: 'Focus trend',
    description: 'One chart: your focused time per day this week against last week.',
    schedule: 'weekly',
    time: '16:30',
    weekdays: [5],
    instructions: 'Compare focused time this week against last week.',
  },
  {
    id: 'weekly-review',
    name: 'Weekly review',
    description: 'A short recap of what got done and what to carry into next week.',
    schedule: 'weekly',
    time: '16:00',
    weekdays: [5],
    instructions: 'Recap completed work and open items for next week.',
  },
  {
    id: 'daily-wrap',
    name: 'Wrap your day',
    description: 'Close the loop on today and pick tomorrow’s first block.',
    schedule: 'daily',
    time: '17:30',
    weekdays: [1, 2, 3, 4, 5],
    instructions: 'Review what got done today and suggest tomorrow’s first block.',
  },
];

export function loopTemplate(id: string | null | undefined): LoopTemplate | null {
  if (!id) return null;
  return LOOP_TEMPLATES.find((template) => template.id === id) ?? null;
}

export function createLoopFromTemplate(templateId: string, now: Date = new Date()): Loop {
  const template = loopTemplate(templateId);
  if (!template) throw new Error(`Unknown loop template: ${templateId}`);
  return loopSchema.parse({
    id: newLoopId(),
    name: template.name,
    description: template.description,
    templateId: template.id,
    schedule: template.schedule,
    time: template.time,
    weekdays: template.weekdays,
    enabled: true,
    instructions: template.instructions,
    lastRunAt: null,
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
  });
}

export interface CreateCustomLoopInput {
  name: string;
  description?: string;
  schedule?: LoopSchedule;
  time?: string;
  weekdays?: number[];
  instructions?: string;
  enabled?: boolean;
}

export function createCustomLoop(input: CreateCustomLoopInput, now: Date = new Date()): Loop {
  const name = input.name.trim();
  if (!name) throw new Error('A loop needs a name');
  return loopSchema.parse({
    id: newLoopId(),
    name,
    description: input.description?.trim() ?? '',
    templateId: null,
    schedule: input.schedule ?? 'daily',
    time: input.time ?? '09:00',
    weekdays: input.schedule === 'once' ? [] : (input.weekdays ?? [1, 2, 3, 4, 5]),
    enabled: input.enabled ?? true,
    instructions: input.instructions?.trim() ?? '',
    lastRunAt: null,
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
  });
}

export async function listLoops(store: LocalStore): Promise<Loop[]> {
  const loops = await store.loops.list();
  return loops.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
}

const loopWriteQueues = new WeakMap<LocalStore, Promise<void>>();

function withLoopWriteLock<T>(store: LocalStore, task: () => Promise<T>): Promise<T> {
  const previous = loopWriteQueues.get(store) ?? Promise.resolve();
  const result = previous.then(() => task());
  loopWriteQueues.set(
    store,
    result.then(
      () => undefined,
      () => undefined,
    ),
  );
  return result;
}

async function saveLoopUnlocked(store: LocalStore, loop: Loop, now: Date): Promise<Loop> {
  const existing = await store.loops.get(loop.id);
  const lastRunAt =
    existing?.lastRunAt && (!loop.lastRunAt || existing.lastRunAt > loop.lastRunAt)
      ? existing.lastRunAt
      : loop.lastRunAt;
  const next = loopSchema.parse({
    ...loop,
    lastRunAt,
    weekdays: loop.schedule === 'once' ? [] : loop.weekdays,
    updatedAt: now.toISOString(),
  });
  await store.loops.save(next);
  return next;
}

export async function saveLoop(store: LocalStore, loop: Loop, now: Date = new Date()): Promise<Loop> {
  return withLoopWriteLock(store, () => saveLoopUnlocked(store, loop, now));
}

async function deleteLoopUnlocked(store: LocalStore, id: LoopId): Promise<void> {
  const runs = await store.loopRuns.list();
  for (const run of runs) {
    if (run.loopId === id) await store.loopRuns.delete(run.id);
  }
  const threads = await store.coachThreads.list();
  const messages = await store.coachMessages.list();
  for (const thread of threads) {
    if (thread.loopId !== id) continue;
    for (const message of messages) {
      if (message.threadId === thread.id) await store.coachMessages.delete(message.id);
    }
    await store.coachThreads.delete(thread.id);
  }
  await store.loops.delete(id);
}

export async function deleteLoop(store: LocalStore, id: LoopId): Promise<void> {
  return withLoopWriteLock(store, () => deleteLoopUnlocked(store, id));
}

export async function listLoopRuns(store: LocalStore, loopId?: LoopId): Promise<LoopRun[]> {
  const runs = await store.loopRuns.list();
  return runs
    .filter((run) => !loopId || run.loopId === loopId)
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt) || a.id.localeCompare(b.id));
}

export function parseLoopTime(time: string): number {
  const [hours, minutes] = time.split(':').map(Number);
  return (hours ?? 0) * 60 + (minutes ?? 0);
}

export function isLoopDue(loop: Loop, now: Date = new Date()): boolean {
  if (!loop.enabled) return false;
  const todayKey = toDateKey(now);
  const weekday = now.getDay();
  const minutes = now.getHours() * 60 + now.getMinutes();
  if (loop.schedule === 'once') {
    if (loop.lastRunAt) return false;
    if (loop.weekdays.length > 0 && !loop.weekdays.includes(weekday)) return false;
    return minutes >= parseLoopTime(loop.time);
  }
  if (!loop.weekdays.includes(weekday)) return false;
  if (minutes < parseLoopTime(loop.time)) return false;
  if (!loop.lastRunAt) return true;
  return dateKeyOfTimestamp(loop.lastRunAt) < todayKey;
}

function focusMinutesBetween(ctx: CoachContext, start: DateKey, end: DateKey): number {
  let ms = 0;
  for (const session of ctx.focusSessions) {
    if (session.status !== 'ended' || !session.endedAt) continue;
    const key = dateKeyOfTimestamp(session.endedAt);
    if (key >= start && key <= end) ms += session.actualFocusDurationMs ?? 0;
  }
  return Math.round(ms / 60_000);
}

export interface LoopSummary {
  status: 'ok' | 'skipped_empty';
  summary: string;
}

export function buildLoopSummary(loop: Loop, ctx: CoachContext): LoopSummary {
  const plan = computeDailyPlan(ctx);
  const templateId = loop.templateId ?? '';
  if (templateId === 'morning-brief') {
    if (plan.todayBlocks.length === 0 && plan.plannedTasks.length === 0) {
      return { status: 'skipped_empty', summary: 'Nothing is scheduled today yet. Add a block or a task and I will brief you next time.' };
    }
    const lines: string[] = [];
    lines.push(`Today: ${plan.todayBlocks.length} open ${plan.todayBlocks.length === 1 ? 'block' : 'blocks'} and ${plan.plannedTasks.length} planned ${plan.plannedTasks.length === 1 ? 'task' : 'tasks'}.`);
    for (const occurrence of plan.todayBlocks.slice(0, 4)) {
      const hours = String(Math.floor(occurrence.startMinutes / 60)).padStart(2, '0');
      const mins = String(occurrence.startMinutes % 60).padStart(2, '0');
      lines.push(`• ${hours}:${mins} ${occurrence.block.title}`);
    }
    if (plan.nextUp) lines.push(`Protect your first block: “${plan.nextUp.title}”.`);
    return { status: 'ok', summary: lines.join('\n') };
  }
  if (templateId === 'never-miss-a-task') {
    const open = plan.openTasks;
    if (open.length === 0) {
      return { status: 'skipped_empty', summary: 'No open tasks — you are all caught up.' };
    }
    const lines = [`${open.length} open ${open.length === 1 ? 'task' : 'tasks'}:`];
    for (const task of open.slice(0, 6)) lines.push(`• ${task.title}`);
    if (open.length > 6) lines.push(`…and ${open.length - 6} more.`);
    return { status: 'ok', summary: lines.join('\n') };
  }
  if (templateId === 'focus-trend') {
    const thisWeek = focusMinutesBetween(ctx, addDays(ctx.todayKey, -6), ctx.todayKey);
    const lastWeek = focusMinutesBetween(ctx, addDays(ctx.todayKey, -13), addDays(ctx.todayKey, -7));
    if (thisWeek === 0 && lastWeek === 0) {
      return { status: 'skipped_empty', summary: 'No focus sessions yet. Start a focus session and I will chart your trend.' };
    }
    const delta = thisWeek - lastWeek;
    const trend = delta === 0 ? 'the same as last week' : delta > 0 ? `up ${delta} min from last week` : `down ${Math.abs(delta)} min from last week`;
    return { status: 'ok', summary: `Focus trend: ${thisWeek} focused minutes in the last 7 days — ${trend} (last week: ${lastWeek} min).` };
  }
  if (templateId === 'weekly-review') {
    const weekly = computeWeeklySummary(ctx);
    return { status: 'ok', summary: weekly.text };
  }
  if (templateId === 'daily-wrap') {
    const completed = ctx.blocks.filter(
      (block) => block.isCompleted && !block.isAllDay && dateKeyOfTimestamp(block.startTime) === ctx.todayKey,
    ).length;
    const open = plan.todayBlocks.length;
    if (completed === 0 && open === 0) {
      return { status: 'skipped_empty', summary: 'Nothing on today’s calendar to wrap up.' };
    }
    const tomorrow = addDays(ctx.todayKey, 1);
    const firstTomorrow = plan.openTasks[0] ?? plan.plannedTasks[0];
    const suggestion = firstTomorrow ? ` Tomorrow, start with “${firstTomorrow.title}”.` : '';
    return { status: 'ok', summary: `Today: ${completed} done, ${open} still open.${suggestion} (${tomorrow})` };
  }
  const open = plan.openTasks.length;
  const blocks = plan.todayBlocks.length;
  if (open === 0 && blocks === 0) {
    return { status: 'skipped_empty', summary: 'Nothing to report right now — your day is clear.' };
  }
  const custom = loop.instructions.trim();
  const base = `Today: ${blocks} open ${blocks === 1 ? 'block' : 'blocks'}, ${open} open ${open === 1 ? 'task' : 'tasks'}.`;
  return { status: 'ok', summary: custom ? `Custom loop: ${custom}\n${base}` : base };
}

export interface RunLoopResult {
  run: LoopRun;
  loop: Loop;
  thread: CoachThread | null;
  message: CoachMessage | null;
}

function deletedLoopResult(loop: Loop, run: LoopRun, now: Date): RunLoopResult {
  return {
    run: loopRunSchema.parse({ ...run, status: 'failed', endedAt: now.toISOString(), summary: 'Loop deleted' }),
    loop,
    thread: null,
    message: null,
  };
}

export async function runLoopInStore(
  store: LocalStore,
  loopId: LoopId,
  options: { now?: Date } = {},
): Promise<RunLoopResult> {
  const now = options.now ?? new Date();
  const loop = await store.loops.get(loopId);
  if (!loop) throw new Error('Loop not found');
  const startedAt = now.toISOString();
  const running = loopRunSchema.parse({
    id: newLoopRunId(),
    loopId,
    status: 'running',
    startedAt,
    endedAt: null,
    summary: '',
    threadId: null,
  });
  await store.loopRuns.save(running);
  try {
    const ctx = await loadCoachContext(store, now);
    const result = buildLoopSummary(loop, ctx);
    if (!(await store.loops.get(loopId))) {
      await store.loopRuns.delete(running.id);
      return deletedLoopResult(loop, running, now);
    }
    const thread = await createCoachThread(store, {
      title: `${loop.name} · ${toDateKey(now)}`,
      kind: 'loop',
      loopId: loop.id,
      now,
    });
    const message = await appendCoachMessage(store, {
      threadId: thread.id,
      role: 'coach',
      body: result.summary,
      suggestions: ['What should I do first?', "How's my week going?"],
      now,
    });
    const run = loopRunSchema.parse({
      ...running,
      status: result.status,
      endedAt: now.toISOString(),
      summary: result.summary,
      threadId: thread.id,
    });
    await store.loopRuns.save(run);
    const updatedLoop = await withLoopWriteLock(store, async () => {
      const latest = await store.loops.get(loopId);
      if (!latest) return null;
      return saveLoopUnlocked(store, { ...latest, lastRunAt: now.toISOString() }, now);
    });
    if (!updatedLoop) {
      await store.coachMessages.delete(message.id);
      await store.coachThreads.delete(thread.id);
      await store.loopRuns.delete(run.id);
      return deletedLoopResult(loop, run, now);
    }
    if (!(await store.loops.get(loopId))) {
      await store.coachMessages.delete(message.id);
      await store.coachThreads.delete(thread.id);
      await store.loopRuns.delete(run.id);
      return deletedLoopResult(loop, run, now);
    }
    return { run, loop: updatedLoop, thread, message };
  } catch (error) {
    const failed = loopRunSchema.parse({
      ...running,
      status: 'failed',
      endedAt: now.toISOString(),
      summary: error instanceof Error ? error.message : 'Loop failed',
    });
    await store.loopRuns.save(failed);
    const updatedLoop = await withLoopWriteLock(store, async () => {
      const latest = await store.loops.get(loopId);
      if (!latest) return null;
      return saveLoopUnlocked(store, { ...latest, lastRunAt: now.toISOString() }, now);
    });
    if (!updatedLoop) {
      await store.loopRuns.delete(failed.id);
      return { run: failed, loop, thread: null, message: null };
    }
    if (!(await store.loops.get(loopId))) {
      await store.loopRuns.delete(failed.id);
      return { run: failed, loop, thread: null, message: null };
    }
    return { run: failed, loop: updatedLoop, thread: null, message: null };
  }
}

export async function runDueLoops(store: LocalStore, now: Date = new Date()): Promise<RunLoopResult[]> {
  const loops = await listLoops(store);
  const results: RunLoopResult[] = [];
  for (const loop of loops) {
    if (!isLoopDue(loop, now)) continue;
    results.push(await runLoopInStore(store, loop.id, { now }));
  }
  return results;
}

export function loopScheduleLabel(loop: Pick<Loop, 'schedule' | 'time' | 'weekdays'>): string {
  const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const days = [...loop.weekdays].sort((a, b) => a - b).map((day) => dayNames[day] ?? '');
  if (loop.schedule === 'once') return `Once at ${loop.time}`;
  if (loop.schedule === 'weekly') {
    if (days.length > 1) return `Every ${days.join(', ')} at ${loop.time}`;
    const day = days[0] ?? 'Monday';
    return `Every ${day} at ${loop.time}`;
  }
  if (days.length === 5 && [1, 2, 3, 4, 5].every((day) => loop.weekdays.includes(day))) {
    return `Every weekday at ${loop.time}`;
  }
  if (days.length === 7) return `Every day at ${loop.time}`;
  return `Every ${days.join(', ')} at ${loop.time}`;
}
