import { addDays, fromDateKey, toDateKey } from './date';
import {
  coachKickoffSchema,
  defaultCoachKickoff,
  type Block,
  type CoachKickoff,
  type CoachMessage,
  type CoachThread,
  type CompassAssessment,
  type DateKey,
} from './domain';
import { createBlock, findFreeSlot, ritualRecurrence } from './blockEditing';
import {
  addCoachMemory,
  appendCoachMessage,
  computeCoachRead,
  computeDailyPlan,
  createCoachThread,
  ensureCoachSyncs,
  getCoachMessages,
  loadCoachContext,
  saveCoachSync,
} from './coach';
import { generateCompassAssessment } from './compass';
import type { TaskId } from './ids';
import type { LocalStore } from './store';

export const KICKOFF_STEPS = [
  { id: 'welcome', title: 'Season kickoff' },
  {
    id: 'seasonFocus',
    title: 'What matters this season',
    question: 'What matters most to you this season?',
    memoryKey: 'seasonFocus',
    placeholder: 'e.g. Shipping the calendar',
  },
  {
    id: 'focusTime',
    title: 'When you focus best',
    question: 'When do you focus best?',
    memoryKey: 'focusTime',
    placeholder: 'e.g. Early morning, after a walk',
  },
  { id: 'plan', title: 'Plan the rest of today' },
  { id: 'syncs', title: 'Set up your Coach syncs' },
  { id: 'done', title: 'You’re set up' },
] as const;

export type KickoffStepId = (typeof KICKOFF_STEPS)[number]['id'];

export const KICKOFF_WELCOME = "Last thing: let's kick off your coaching. A 5–10 minute conversation to set your season up and put your Coach syncs on the calendar.";

export const KICKOFF_DAILY_SYNC = {
  title: 'Daily Coach sync',
  weekdays: [1, 2, 3, 4, 5],
  time: '17:30',
  startMinutes: 17 * 60 + 30,
  durationMinutes: 15,
} as const;

export const KICKOFF_WEEKLY_SYNC = {
  title: 'Weekly Coach sync',
  weekdays: [0],
  time: '20:00',
  startMinutes: 20 * 60,
  durationMinutes: 30,
} as const;

export const KICKOFF_BLOCK_TITLE = 'Season kickoff';

function formatClockMinutes(minutes: number): string {
  const total = ((Math.round(minutes) % 1440) + 1440) % 1440;
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

function taskBlockSlot(blocks: readonly Block[], dateKey: DateKey, estimatedMinutes: number | null | undefined): {
  start: number;
  duration: number;
} {
  const duration = Math.min(240, Math.max(30, estimatedMinutes ?? 60));
  return { start: findFreeSlot([...blocks], dateKey, duration, 9 * 60), duration };
}

export function kickoffCtaLabel(state: Pick<CoachKickoff, 'status'>): string | null {
  if (state.status === 'completed') return null;
  if (state.status === 'in_progress' || state.status === 'later') return 'Continue kickoff';
  return 'Kick off your Season';
}

export async function getCoachKickoff(store: LocalStore): Promise<CoachKickoff> {
  return (await store.coachKickoff.get('kickoff')) ?? defaultCoachKickoff;
}

export async function saveCoachKickoff(store: LocalStore, patch: Partial<Omit<CoachKickoff, 'id'>>): Promise<CoachKickoff> {
  const current = await getCoachKickoff(store);
  const next = coachKickoffSchema.parse({ ...current, ...patch, id: 'kickoff' });
  await store.coachKickoff.save(next);
  return next;
}

export interface StartKickoffResult {
  kickoff: CoachKickoff;
  thread: CoachThread;
  messages: CoachMessage[];
}

export async function startKickoff(store: LocalStore, now: Date = new Date()): Promise<StartKickoffResult> {
  const current = await getCoachKickoff(store);
  if (current.status === 'completed') {
    const thread = current.threadId ? await store.coachThreads.get(current.threadId) : null;
    if (thread) {
      return { kickoff: current, thread, messages: await getCoachMessages(store, thread.id) };
    }
  }
  if ((current.status === 'in_progress' || current.status === 'later') && current.threadId) {
    const existing = await store.coachThreads.get(current.threadId);
    if (existing) {
      const resumed = current.status === 'later' ? await saveCoachKickoff(store, { status: 'in_progress' }) : current;
      return { kickoff: resumed, thread: existing, messages: await getCoachMessages(store, existing.id) };
    }
  }
  const thread = await createCoachThread(store, { title: 'Season kickoff', kind: 'kickoff', now });
  const messages: CoachMessage[] = [];
  messages.push(await appendCoachMessage(store, { threadId: thread.id, role: 'coach', body: KICKOFF_WELCOME, now }));
  messages.push(
    await appendCoachMessage(store, {
      threadId: thread.id,
      role: 'coach',
      body: `${KICKOFF_STEPS[1].question}\n\nYou can skip this and answer later in Coach settings.`,
      now,
    }),
  );
  const kickoff = await saveCoachKickoff(store, {
    status: 'in_progress',
    step: 1,
    threadId: thread.id,
    startedAt: current.startedAt ?? now.toISOString(),
    completedAt: null,
  });
  return { kickoff, thread, messages };
}

export interface AnswerKickoffInput {
  step: number;
  answer?: string;
  skip?: boolean;
  now?: Date;
}

export interface AnswerKickoffResult {
  kickoff: CoachKickoff;
  messages: CoachMessage[];
}

export async function answerKickoffQuestion(store: LocalStore, input: AnswerKickoffInput): Promise<AnswerKickoffResult> {
  const now = input.now ?? new Date();
  const current = await getCoachKickoff(store);
  if (current.status !== 'in_progress' || !current.threadId) {
    throw new Error('Start the kickoff first.');
  }
  const step = input.step;
  const meta = KICKOFF_STEPS[step];
  if (!meta || (meta.id !== 'seasonFocus' && meta.id !== 'focusTime')) {
    throw new Error('That kickoff step has no question.');
  }
  const answer = (input.answer ?? '').trim();
  const messages: CoachMessage[] = [];
  const answers = { ...current.answers };
  if (meta.id === 'seasonFocus') {
    if (answer && !input.skip) {
      await addCoachMemory(store, { text: answer, questionKey: meta.memoryKey, source: 'answer', kind: 'preference', now });
      answers[meta.memoryKey] = answer;
    }
    messages.push(
      await appendCoachMessage(store, {
        threadId: current.threadId,
        role: 'user',
        body: answer && !input.skip ? answer : 'Skip',
        now,
      }),
    );
    messages.push(
      await appendCoachMessage(store, {
        threadId: current.threadId,
        role: 'coach',
        body: `${KICKOFF_STEPS[2].question}\n\nFor example: “Early morning, after a walk”.`,
        now,
      }),
    );
    const kickoff = await saveCoachKickoff(store, { step: 2, answers });
    return { kickoff, messages };
  }
  if (answer && !input.skip) {
    await addCoachMemory(store, { text: answer, questionKey: meta.memoryKey, source: 'answer', kind: 'preference', now });
    answers[meta.memoryKey] = answer;
  }
  messages.push(
    await appendCoachMessage(store, {
      threadId: current.threadId,
      role: 'user',
      body: answer && !input.skip ? answer : 'Skip',
      now,
    }),
  );
  const ctx = await loadCoachContext(store, now);
  const plan = computeDailyPlan(ctx);
  const nextUp = plan.nextUp
    ? `Next up: “${plan.nextUp.title}”${plan.nextUp.timeLabel ? ` at ${plan.nextUp.timeLabel}` : ''}.`
    : 'Nothing is scheduled yet today — that’s okay.';
  const openTask = plan.openTasks[0] ?? plan.plannedTasks[0] ?? null;
  const tomorrow = addDays(ctx.todayKey, 1);
  const openSlot = openTask ? taskBlockSlot(ctx.blocks, tomorrow, openTask.estimatedMinutes) : null;
  const planLine = openTask && openSlot
    ? `I can hold ${tomorrow} at ${formatClockMinutes(openSlot.start)} for “${openTask.title}”.`
    : 'Add a task whenever you are ready and I’ll help you block it.';
  messages.push(
    await appendCoachMessage(store, {
      threadId: current.threadId,
      role: 'coach',
      body: `Thanks. Let’s plan the rest of today. ${nextUp} ${planLine}`,
      now,
    }),
  );
  const kickoff = await saveCoachKickoff(store, { step: 3, answers });
  return { kickoff, messages };
}

export interface PlanTodayKickoffInput {
  scheduleTaskId?: TaskId | string | null;
  now?: Date;
}

export interface PlanTodayKickoffResult {
  kickoff: CoachKickoff;
  messages: CoachMessage[];
  block: Block | null;
}

export async function planTodayKickoff(store: LocalStore, input: PlanTodayKickoffInput = {}): Promise<PlanTodayKickoffResult> {
  const now = input.now ?? new Date();
  const current = await getCoachKickoff(store);
  if (current.status !== 'in_progress' || !current.threadId) {
    throw new Error('Start the kickoff first.');
  }
  const messages: CoachMessage[] = [];
  let block: Block | null = null;
  if (input.scheduleTaskId) {
    const task = await store.tasks.get(input.scheduleTaskId as TaskId);
    if (task) {
      const ctx = await loadCoachContext(store, now);
      const tomorrow = addDays(ctx.todayKey, 1);
      const { start, duration } = taskBlockSlot(ctx.blocks, tomorrow, task.estimatedMinutes);
      block = createBlock({
        title: task.title,
        dateKey: tomorrow,
        startMinutes: start,
        endMinutes: start + duration,
        type: task.isHabit ? 'habit' : 'task',
        goalId: task.goalId,
        taskId: task.id,
      });
      await store.blocks.save(block);
      messages.push(
        await appendCoachMessage(store, {
          threadId: current.threadId,
          role: 'coach',
          body: `Held ${tomorrow} at ${formatClockMinutes(start)} for “${task.title}”.`,
          now,
        }),
      );
    }
  }
  messages.push(
    await appendCoachMessage(store, {
      threadId: current.threadId,
      role: 'coach',
      body: 'Last thing: let’s put your Coach syncs on the calendar. I suggest a Daily Coach sync on weekdays at 17:30 for 15 minutes and a Weekly Coach sync on Sunday at 20:00 for 30 minutes.',
      now,
    }),
  );
  const kickoff = await saveCoachKickoff(store, { step: 4 });
  return { kickoff, messages, block };
}

export interface ScheduleKickoffLaterResult {
  kickoff: CoachKickoff;
  block: Block;
}

export async function scheduleKickoffLater(store: LocalStore, now: Date = new Date()): Promise<ScheduleKickoffLaterResult> {
  const current = await getCoachKickoff(store);
  if (current.kickoffBlockId) {
    const existing = await store.blocks.get(current.kickoffBlockId);
    if (existing) {
      const kickoff = current.status === 'completed' ? current : await saveCoachKickoff(store, { status: 'later' });
      return { kickoff, block: existing };
    }
  }
  const blocks = await store.blocks.list();
  const todayKey = toDateKey(now);
  const tomorrow = addDays(todayKey, 1);
  const start = findFreeSlot(blocks, tomorrow, 15, 9 * 60);
  const block = createBlock({
    title: KICKOFF_BLOCK_TITLE,
    dateKey: tomorrow,
    startMinutes: start,
    endMinutes: start + 15,
    type: 'event',
    notes: 'Coaching kickoff — a 5–10 minute conversation to set up your season and Coach syncs.',
  });
  await store.blocks.save(block);
  const kickoff = await saveCoachKickoff(store, {
    status: 'later',
    kickoffBlockId: block.id,
  });
  return { kickoff, block };
}

export interface CompleteKickoffInput {
  includeDailySync?: boolean;
  includeWeeklySync?: boolean;
  now?: Date;
}

export interface CompleteKickoffResult {
  kickoff: CoachKickoff;
  messages: CoachMessage[];
  blocks: Block[];
  assessment: CompassAssessment | null;
}

function nextWeekdayDateKey(fromKey: DateKey, weekday: number): DateKey {
  const date = fromDateKey(fromKey);
  const offset = (weekday - date.getDay() + 7) % 7;
  return addDays(fromKey, offset);
}

export async function completeKickoff(store: LocalStore, input: CompleteKickoffInput = {}): Promise<CompleteKickoffResult> {
  const now = input.now ?? new Date();
  const current = await getCoachKickoff(store);
  if (current.status === 'completed') {
    return { kickoff: current, messages: [], blocks: [], assessment: null };
  }
  const todayKey = toDateKey(now);
  const blocks: Block[] = [];
  const includeDaily = input.includeDailySync !== false;
  const includeWeekly = input.includeWeeklySync !== false;
  if (includeDaily) {
    const daily = createBlock({
      title: KICKOFF_DAILY_SYNC.title,
      dateKey: todayKey,
      startMinutes: KICKOFF_DAILY_SYNC.startMinutes,
      endMinutes: KICKOFF_DAILY_SYNC.startMinutes + KICKOFF_DAILY_SYNC.durationMinutes,
      type: 'ritual',
      ritual: 'dailySync',
      recurrence: ritualRecurrence('dailySync'),
      excludedFromFocusScore: true,
    });
    await store.blocks.save(daily);
    blocks.push(daily);
  }
  if (includeWeekly) {
    const weeklyDate = nextWeekdayDateKey(todayKey, KICKOFF_WEEKLY_SYNC.weekdays[0]);
    const weekly = createBlock({
      title: KICKOFF_WEEKLY_SYNC.title,
      dateKey: weeklyDate,
      startMinutes: KICKOFF_WEEKLY_SYNC.startMinutes,
      endMinutes: KICKOFF_WEEKLY_SYNC.startMinutes + KICKOFF_WEEKLY_SYNC.durationMinutes,
      type: 'ritual',
      ritual: 'weeklySync',
      recurrence: ritualRecurrence('weeklySync'),
      excludedFromFocusScore: true,
    });
    await store.blocks.save(weekly);
    blocks.push(weekly);
  }
  if (current.kickoffBlockId) {
    const scheduled = await store.blocks.get(current.kickoffBlockId);
    if (scheduled) {
      await store.blocks.save({ ...scheduled, isCompleted: true });
    }
  }
  const syncs = await ensureCoachSyncs(store, now);
  const dailySync = syncs.find((sync) => sync.id === 'daily');
  if (dailySync) {
    await saveCoachSync(
      store,
      {
        ...dailySync,
        name: KICKOFF_DAILY_SYNC.title,
        enabled: includeDaily,
        time: KICKOFF_DAILY_SYNC.time,
        weekdays: [...KICKOFF_DAILY_SYNC.weekdays],
      },
      now,
    );
  }
  const weeklySync = syncs.find((sync) => sync.id === 'weekly');
  if (weeklySync) {
    await saveCoachSync(
      store,
      {
        ...weeklySync,
        name: KICKOFF_WEEKLY_SYNC.title,
        enabled: includeWeekly,
        time: KICKOFF_WEEKLY_SYNC.time,
        weekdays: [...KICKOFF_WEEKLY_SYNC.weekdays],
      },
      now,
    );
  }
  const ctx = await loadCoachContext(store, now);
  const read = computeCoachRead(ctx);
  const messages: CoachMessage[] = [];
  if (current.threadId) {
    const syncParts: string[] = [];
    if (includeDaily) syncParts.push('Daily Coach sync on weekdays at 17:30, 15 minutes');
    if (includeWeekly) syncParts.push('Weekly Coach sync on Sunday at 20:00, 30 minutes');
    const syncLine =
      syncParts.length > 0
        ? `Your Coach syncs are on the calendar: ${syncParts.join(' and ')}.`
        : 'You can add Coach syncs any time in Coach settings.';
    const firstRead = read.goalLines[0]
      ? `First Coach Read: ${read.label}. “${read.goalLines[0].goalName}” ${read.goalLines[0].text}`
      : `First Coach Read: ${read.label}.`;
    messages.push(
      await appendCoachMessage(store, {
        threadId: current.threadId,
        role: 'coach',
        body: `You’re set up. ${syncLine} ${firstRead}`,
        suggestions: ["How's my week going?", 'What should I do first?', 'Prepare for tomorrow'],
        now,
      }),
    );
  }
  let assessment: CompassAssessment | null = null;
  try {
    assessment = await generateCompassAssessment(store, now);
  } catch {
    assessment = null;
  }
  const kickoff = await saveCoachKickoff(store, {
    status: 'completed',
    step: KICKOFF_STEPS.length - 1,
    completedAt: now.toISOString(),
  });
  return { kickoff, messages, blocks, assessment };
}
