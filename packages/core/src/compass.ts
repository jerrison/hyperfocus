import { addDays, dateKeyOfTimestamp, startOfWeekOn } from './date';
import {
  compassAssessmentSchema,
  compassRecommendationSchema,
  type Block,
  type CompassActionType,
  type CompassAssessment,
  type CompassGoalLine,
  type CompassRecommendation,
  type DateKey,
  type EnergyRating,
  type FocusSession,
  type Goal,
  type Task,
} from './domain';
import { computeCoachRead, loadCoachContext, type CoachContext } from './coach';
import { createBlock, findFreeSlot } from './blockEditing';
import { newCompassAssessmentId, newCompassRecommendationId, type CompassAssessmentId, type GoalId, type TaskId } from './ids';
import { createJournalEntry } from './journal';
import { expandBlocks } from './recurrence';
import type { LocalStore } from './store';
import { createMilestone, createTask, goalProgress, nextOrder, sortGoals, sortTasks } from './tasks';

export type EnergyPatternKind = 'contrast' | 'consistency' | 'timing' | 'duration';

export interface EnergyPattern {
  kind: EnergyPatternKind;
  polarity: EnergyRating;
  claim: string;
  receipt: string;
}

export interface EnergyGoalTime {
  goalId: GoalId | null;
  goalName: string;
  color: string;
  minutes: number;
}

export interface EnergyInsights {
  energizers: string[];
  drainers: string[];
  patterns: EnergyPattern[];
  timeDistribution: EnergyGoalTime[];
  counts: { energizing: number; draining: number; total: number };
  hasData: boolean;
}

export interface EnergyInsightInput {
  blocks: readonly Block[];
  focusSessions: readonly FocusSession[];
  goals: readonly Goal[];
  tasks?: readonly Task[];
  todayKey: DateKey;
  rangeDays?: number;
}

interface RatingEntry {
  title: string;
  polarity: EnergyRating;
  dateKey: DateKey;
  startMinutes: number;
  durationMinutes: number;
  goalId: GoalId | null;
  goalName: string | null;
}

function minutesOfTimestamp(timestamp: string): number {
  const date = new Date(timestamp);
  return date.getHours() * 60 + date.getMinutes();
}

function formatMinutesLabel(minutes: number): string {
  const total = ((Math.round(minutes) % 1440) + 1440) % 1440;
  const hours = Math.floor(total / 60);
  const mins = total % 60;
  return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}`;
}

function ratingEntries(input: EnergyInsightInput): RatingEntry[] {
  const rangeDays = input.rangeDays ?? 30;
  const startKey = addDays(input.todayKey, -(rangeDays - 1));
  const blockById = new Map(input.blocks.map((block) => [block.id, block]));
  const taskById = new Map((input.tasks ?? []).map((task) => [task.id, task]));
  const goalById = new Map(input.goals.map((goal) => [goal.id, goal]));
  const entries: RatingEntry[] = [];
  const coveredOccurrences = new Set<string>();
  for (const session of input.focusSessions) {
    if (session.status !== 'ended' || !session.energyRating) continue;
    const block = session.blockId ? blockById.get(session.blockId) : undefined;
    const task = session.taskId ? taskById.get(session.taskId) : undefined;
    const at = session.startedAt;
    const dateKey = dateKeyOfTimestamp(at);
    if (dateKey < startKey || dateKey > input.todayKey) continue;
    const goalId = block?.goalId ?? task?.goalId ?? null;
    const goal = goalId ? goalById.get(goalId) : undefined;
    const title = block?.title?.trim() || task?.title?.trim() || session.label?.trim() || 'Focus session';
    if (block) coveredOccurrences.add(`${block.id}:${dateKey}`);
    entries.push({
      title,
      polarity: session.energyRating,
      dateKey,
      startMinutes: minutesOfTimestamp(at),
      durationMinutes: Math.round((session.actualFocusDurationMs ?? 0) / 60_000),
      goalId,
      goalName: goal?.name ?? null,
    });
  }
  const occurrences = expandBlocks([...input.blocks], startKey, input.todayKey);
  for (const occurrence of occurrences) {
    const block = occurrence.block;
    if (!block.energyRating || block.isAllDay || coveredOccurrences.has(`${block.id}:${occurrence.dateKey}`)) continue;
    if (occurrence.dateKey < startKey || occurrence.dateKey > input.todayKey) continue;
    const goal = block.goalId ? goalById.get(block.goalId) : undefined;
    entries.push({
      title: block.title.trim() || 'Block',
      polarity: block.energyRating,
      dateKey: occurrence.dateKey,
      startMinutes: occurrence.startMinutes,
      durationMinutes: Math.max(0, occurrence.endMinutes - occurrence.startMinutes),
      goalId: block.goalId,
      goalName: goal?.name ?? null,
    });
  }
  return entries;
}

export function computeEnergyInsights(input: EnergyInsightInput): EnergyInsights {
  const entries = ratingEntries(input);
  const energizing = entries.filter((entry) => entry.polarity === 'energizing');
  const draining = entries.filter((entry) => entry.polarity === 'draining');

  const rankTitles = (list: readonly RatingEntry[]): string[] => {
    const counts = new Map<string, number>();
    for (const entry of list) counts.set(entry.title, (counts.get(entry.title) ?? 0) + 1);
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 4)
      .map(([title]) => title);
  };
  const energizers = rankTitles(energizing);
  const drainers = rankTitles(draining);

  const patterns: EnergyPattern[] = [];
  const byTitle = new Map<string, RatingEntry[]>();
  for (const entry of entries) {
    const list = byTitle.get(entry.title) ?? [];
    list.push(entry);
    byTitle.set(entry.title, list);
  }
  for (const [title, list] of [...byTitle.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))) {
    if (list.length < 2) continue;
    const polarity = list[0]?.polarity;
    if (!polarity || !list.every((entry) => entry.polarity === polarity)) continue;
    patterns.push({
      kind: 'consistency',
      polarity,
      claim: `“${title}” ${polarity === 'energizing' ? 'reliably gives you energy' : 'reliably drains you'}`,
      receipt: `You rated it ${polarity} ${list.length} of ${list.length} times.`,
    });
    break;
  }

  const morningEnergizing = energizing.filter((entry) => entry.startMinutes < 12 * 60).length;
  const afternoonEnergizing = energizing.length - morningEnergizing;
  const morningDraining = draining.filter((entry) => entry.startMinutes < 12 * 60).length;
  const afternoonDraining = draining.length - morningDraining;
  if (energizing.length > 0) {
    if (morningEnergizing > afternoonEnergizing) {
      patterns.push({
        kind: 'timing',
        polarity: 'energizing',
        claim: 'Mornings give you energy',
        receipt: `${morningEnergizing} of your ${energizing.length} energizing ${
          energizing.length === 1 ? 'rating was' : 'ratings were'
        } before noon.`,
      });
    } else if (afternoonEnergizing > morningEnergizing) {
      patterns.push({
        kind: 'timing',
        polarity: 'energizing',
        claim: 'Afternoons give you energy',
        receipt: `${afternoonEnergizing} of your ${energizing.length} energizing ${
          energizing.length === 1 ? 'rating was' : 'ratings were'
        } after noon.`,
      });
    }
  }
  if (draining.length > 0) {
    if (afternoonDraining > morningDraining) {
      patterns.push({
        kind: 'timing',
        polarity: 'draining',
        claim: 'Afternoons drain you',
        receipt: `${afternoonDraining} of your ${draining.length} draining ${
          draining.length === 1 ? 'rating was' : 'ratings were'
        } after noon.`,
      });
    } else if (morningDraining > afternoonDraining) {
      patterns.push({
        kind: 'timing',
        polarity: 'draining',
        claim: 'Mornings drain you',
        receipt: `${morningDraining} of your ${draining.length} draining ${
          draining.length === 1 ? 'rating was' : 'ratings were'
        } before noon.`,
      });
    }
  }

  if (energizing.length >= 2 && draining.length >= 2) {
    const average = (list: readonly RatingEntry[]) =>
      Math.round(list.reduce((sum, entry) => sum + entry.durationMinutes, 0) / list.length);
    const energizingAvg = average(energizing);
    const drainingAvg = average(draining);
    if (drainingAvg - energizingAvg >= 15) {
      patterns.push({
        kind: 'duration',
        polarity: 'draining',
        claim: 'Longer blocks drain you',
        receipt: `Draining blocks average ${drainingAvg} min vs ${energizingAvg} min for energizing ones.`,
      });
    } else if (energizingAvg - drainingAvg >= 15) {
      patterns.push({
        kind: 'duration',
        polarity: 'energizing',
        claim: 'Longer blocks give you energy',
        receipt: `Energizing blocks average ${energizingAvg} min vs ${drainingAvg} min for draining ones.`,
      });
    }
  }

  const goalPolarity = new Map<string, { name: string; energizing: number; draining: number }>();
  for (const entry of entries) {
    if (!entry.goalId || !entry.goalName) continue;
    const current = goalPolarity.get(entry.goalId) ?? { name: entry.goalName, energizing: 0, draining: 0 };
    if (entry.polarity === 'energizing') current.energizing += 1;
    else current.draining += 1;
    goalPolarity.set(entry.goalId, current);
  }
  const energizingGoal = [...goalPolarity.values()]
    .filter((goal) => goal.energizing > goal.draining)
    .sort((a, b) => b.energizing - a.energizing)[0];
  const drainingGoal = [...goalPolarity.values()]
    .filter((goal) => goal.draining > goal.energizing)
    .sort((a, b) => b.draining - a.draining)[0];
  if (energizingGoal && drainingGoal && energizingGoal.name !== drainingGoal.name) {
    patterns.unshift({
      kind: 'contrast',
      polarity: 'energizing',
      claim: `“${energizingGoal.name}” gives you energy while “${drainingGoal.name}” drains you`,
      receipt: `You rated ${energizingGoal.energizing} energizing ${
        energizingGoal.energizing === 1 ? 'block' : 'blocks'
      } in “${energizingGoal.name}” and ${drainingGoal.draining} draining ${
        drainingGoal.draining === 1 ? 'block' : 'blocks'
      } in “${drainingGoal.name}”.`,
    });
  }

  const startKey = addDays(input.todayKey, -((input.rangeDays ?? 30) - 1));
  const goalMinutes = new Map<string, EnergyGoalTime>();
  for (const occurrence of expandBlocks([...input.blocks], startKey, input.todayKey)) {
    const block = occurrence.block;
    if (!block.isCompleted || block.isAllDay || block.type === 'protected' || block.type === 'ritual' || block.excludedFromFocusScore) continue;
    if (occurrence.dateKey < startKey || occurrence.dateKey > input.todayKey) continue;
    const minutes = Math.max(0, occurrence.endMinutes - occurrence.startMinutes);
    if (minutes === 0) continue;
    const goal = block.goalId ? input.goals.find((item) => item.id === block.goalId) : undefined;
    const key = goal?.id ?? 'none';
    const current = goalMinutes.get(key) ?? {
      goalId: goal?.id ?? null,
      goalName: goal?.name ?? 'No goal',
      color: goal?.color ?? 'gray',
      minutes: 0,
    };
    current.minutes += minutes;
    goalMinutes.set(key, current);
  }
  const timeDistribution = [...goalMinutes.values()].sort((a, b) => b.minutes - a.minutes);

  return {
    energizers,
    drainers,
    patterns: patterns.slice(0, 4),
    timeDistribution,
    counts: { energizing: energizing.length, draining: draining.length, total: entries.length },
    hasData: entries.length > 0,
  };
}

function compassGoalLines(ctx: CoachContext): CompassGoalLine[] {
  return computeCoachRead(ctx).goalLines.map((line) => ({
    goalId: line.goalId,
    goalName: line.goalName,
    color: line.color,
    status: line.status,
    progress: line.progress,
    text: line.text,
  }));
}

interface RecommendationDraft {
  actionType: CompassActionType;
  title: string;
  detail: string;
  payload: Record<string, unknown>;
}

function buildRecommendationDrafts(
  ctx: CoachContext,
  read: ReturnType<typeof computeCoachRead>,
  energy: EnergyInsights,
  recentJournalCount: number,
): RecommendationDraft[] {
  const drafts: RecommendationDraft[] = [];
  const archivedGoalIds = new Set(ctx.goals.filter((goal) => goal.archived).map((goal) => goal.id));
  const tomorrow = addDays(ctx.todayKey, 1);
  const scheduledTaskIds = new Set(
    expandBlocks(ctx.blocks, ctx.todayKey, addDays(ctx.todayKey, 60))
      .filter((occurrence) => occurrence.block.taskId !== null)
      .map((occurrence) => occurrence.block.taskId),
  );
  const unscheduled = sortTasks(
    ctx.tasks.filter(
      (task) =>
        task.completedAt === null &&
        !task.isHabit &&
        !scheduledTaskIds.has(task.id) &&
        (!task.goalId || !archivedGoalIds.has(task.goalId)),
    ),
  )[0];
  if (unscheduled) {
    const duration = Math.min(240, Math.max(30, unscheduled.estimatedMinutes ?? 60));
    const start = findFreeSlot(ctx.blocks, tomorrow, duration, 9 * 60);
    drafts.push({
      actionType: 'schedule_task',
      title: `Schedule “${unscheduled.title}”`,
      detail: `It has no block yet. I’ll hold ${tomorrow} ${formatMinutesLabel(start)}–${formatMinutesLabel(start + duration)} for it.`,
      payload: { taskId: unscheduled.id, dateKey: tomorrow, startMinutes: start, durationMinutes: duration },
    });
  }

  const drainingOccurrence = expandBlocks(ctx.blocks, ctx.todayKey, addDays(ctx.todayKey, 7))
    .filter(
      (occurrence) =>
        !occurrence.block.isAllDay &&
        !occurrence.block.isCompleted &&
        occurrence.block.type !== 'protected' &&
        occurrence.block.energyRating === 'draining' &&
        occurrence.endMinutes < 1440 - 15,
    )
    .sort((a, b) => a.dateKey.localeCompare(b.dateKey) || a.startMinutes - b.startMinutes)[0];
  if (drainingOccurrence) {
    drafts.push({
      actionType: 'edit_block',
      title: `Add a reset after “${drainingOccurrence.block.title}”`,
      detail: `You rated it draining. I’ll hold a 15-minute protected break right after it on ${drainingOccurrence.dateKey}.`,
      payload: {
        blockId: drainingOccurrence.block.id,
        dateKey: drainingOccurrence.dateKey,
        startMinutes: drainingOccurrence.endMinutes,
        durationMinutes: 15,
        title: 'Reset',
      },
    });
  }

  const seasonGoals = sortGoals(ctx.goals.filter((goal) => goal.kind === 'season' && !goal.archived));
  const emptyGoal = seasonGoals.find((goal) => {
    const progress = goalProgress(goal.id, ctx.tasks, ctx.milestones, ctx.todayKey);
    return progress.totalTasks + progress.totalMilestones === 0;
  });
  if (emptyGoal) {
    drafts.push({
      actionType: 'add_task',
      title: `Add a first task to “${emptyGoal.name}”`,
      detail: `This goal has no tasks or milestones yet. Start with one small step.`,
      payload: { title: `First step for ${emptyGoal.name}`, goalId: emptyGoal.id },
    });
  }

  const struggling = read.goalLines.find((line) => line.status !== 'on_track' && line.goalId !== emptyGoal?.id);
  if (struggling) {
    drafts.push({
      actionType: 'refine_goal',
      title: `Add a milestone to “${struggling.goalName}”`,
      detail: `It’s ${struggling.progress}% done. Break the next step into a milestone you can check off.`,
      payload: { goalId: struggling.goalId, title: `Next milestone for ${struggling.goalName}` },
    });
  }

  if (!energy.hasData) {
    drafts.push({
      actionType: 'other',
      title: 'Rate your focus sessions',
      detail: 'After a few ratings I can show what gives and drains your energy.',
      payload: {},
    });
  }

  if (recentJournalCount === 0) {
    drafts.push({
      actionType: 'capture_reflection',
      title: 'Capture a reflection',
      detail: 'Write two sentences on what gave and drained your energy this week.',
      payload: {},
    });
  }

  if (drafts.length === 0) {
    drafts.push({
      actionType: 'capture_reflection',
      title: 'Capture a reflection',
      detail: 'Write two sentences on what gave and drained your energy this week.',
      payload: {},
    });
  }
  return drafts.slice(0, 5);
}

export async function generateCompassAssessment(
  store: LocalStore,
  now: Date = new Date(),
): Promise<CompassAssessment> {
  const ctx = await loadCoachContext(store, now);
  const read = computeCoachRead(ctx);
  const energy = computeEnergyInsights({
    blocks: ctx.blocks,
    focusSessions: ctx.focusSessions,
    goals: ctx.goals,
    tasks: ctx.tasks,
    todayKey: ctx.todayKey,
  });
  const journalEntries = await store.journalEntries.list();
  const recentCutoff = addDays(ctx.todayKey, -6);
  const recentJournalCount = journalEntries.filter((entry) => entry.date >= recentCutoff && entry.date <= ctx.todayKey).length;
  const goalLines = compassGoalLines(ctx);
  const summaryParts = [read.label];
  if (energy.hasData) {
    summaryParts.push(`${energy.counts.energizing} energizing vs ${energy.counts.draining} draining ratings.`);
  } else {
    summaryParts.push('Rate how focus sessions feel to unlock energy insights.');
  }
  const topGoal = goalLines.reduce<CompassGoalLine | undefined>(
    (best, line) => (!best || line.progress > best.progress ? line : best),
    undefined,
  );
  if (topGoal) summaryParts.push(`Most progress: “${topGoal.goalName}” (${topGoal.progress}%).`);
  const energyAnswer = energy.hasData
    ? `${energy.energizers.length > 0 ? `Gives you energy: ${energy.energizers.join(', ')}. ` : ''}${
        energy.drainers.length > 0 ? `Drains your energy: ${energy.drainers.join(', ')}.` : ''
      }`.trim()
    : 'No energy ratings yet. Rate a focus session to see what gives and drains you.';
  const drafts = buildRecommendationDrafts(ctx, read, energy, recentJournalCount);
  const assessment = compassAssessmentSchema.parse({
    id: newCompassAssessmentId(),
    date: ctx.todayKey,
    week: startOfWeekOn(ctx.todayKey, ctx.weekStartsOn),
    seasonId: ctx.season?.id ?? null,
    summary: summaryParts.join(' '),
    answers: [
      { question: "How's my week going?", answer: `${read.label} — ${read.summary}` },
      { question: 'Where is your energy going?', answer: energyAnswer },
      {
        question: 'What should you protect?',
        answer: topGoal
          ? `Protect “${topGoal.goalName}” (${topGoal.progress}% done) with one block tomorrow.`
          : 'Add a season goal so I can tell what to protect.',
      },
    ],
    goalLines,
    recommendations: drafts.map((draft) =>
      compassRecommendationSchema.parse({
        id: newCompassRecommendationId(),
        actionType: draft.actionType,
        title: draft.title,
        detail: draft.detail,
        status: 'pending',
        payload: draft.payload,
        response: null,
        settledAt: null,
      }),
    ),
    createdAt: now.toISOString(),
  });
  await store.compassAssessments.save(assessment);
  return assessment;
}

export async function listCompassAssessments(store: LocalStore): Promise<CompassAssessment[]> {
  const assessments = await store.compassAssessments.list();
  return assessments.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id));
}

export async function latestCompassAssessment(store: LocalStore): Promise<CompassAssessment | null> {
  const assessments = await listCompassAssessments(store);
  return assessments[0] ?? null;
}

export async function activeCompassRecommendations(store: LocalStore): Promise<CompassRecommendation[]> {
  const latest = await latestCompassAssessment(store);
  if (!latest) return [];
  return latest.recommendations.filter((recommendation) => recommendation.status === 'pending');
}

function settle(
  assessment: CompassAssessment,
  recommendationId: string,
  patch: Partial<Pick<CompassRecommendation, 'status' | 'response' | 'settledAt'>>,
): CompassAssessment {
  return compassAssessmentSchema.parse({
    ...assessment,
    recommendations: assessment.recommendations.map((recommendation) =>
      recommendation.id === recommendationId ? { ...recommendation, ...patch } : recommendation,
    ),
  });
}

export interface SettleCompassResult {
  applied: boolean;
  message: string;
  assessment: CompassAssessment | null;
}

export async function applyCompassRecommendation(
  store: LocalStore,
  assessmentId: CompassAssessmentId | string,
  recommendationId: string,
  now: Date = new Date(),
): Promise<SettleCompassResult> {
  const assessment = await store.compassAssessments.get(assessmentId as CompassAssessmentId);
  if (!assessment) return { applied: false, message: 'That assessment is no longer available.', assessment: null };
  const recommendation = assessment.recommendations.find((entry) => entry.id === recommendationId);
  if (!recommendation) return { applied: false, message: 'That recommendation is no longer available.', assessment };
  if (recommendation.status !== 'pending') {
    return { applied: false, message: 'This step was already settled.', assessment };
  }
  let message = '';
  switch (recommendation.actionType) {
    case 'schedule_task': {
      const taskId = recommendation.payload.taskId as string | undefined;
      const dateKey = recommendation.payload.dateKey as DateKey | undefined;
      const startMinutes = recommendation.payload.startMinutes as number | undefined;
      const durationMinutes = (recommendation.payload.durationMinutes as number | undefined) ?? 60;
      if (!taskId || !dateKey || startMinutes === undefined) {
        return { applied: false, message: 'That task is no longer available.', assessment };
      }
      const task = await store.tasks.get(taskId as TaskId);
      if (!task) return { applied: false, message: 'That task is no longer available.', assessment };
      const block = createBlock({
        title: task.title,
        dateKey,
        startMinutes,
        endMinutes: startMinutes + durationMinutes,
        type: task.isHabit ? 'habit' : 'task',
        goalId: task.goalId,
        taskId: task.id,
      });
      await store.blocks.save(block);
      message = `Scheduled “${task.title}” on ${dateKey}.`;
      break;
    }
    case 'add_task': {
      const title = (recommendation.payload.title as string | undefined)?.trim();
      if (!title) return { applied: false, message: 'That task has no title.', assessment };
      const goalId = (recommendation.payload.goalId as GoalId | null | undefined) ?? null;
      const existing = await store.tasks.list();
      const task = createTask({
        title,
        goalId,
        order: nextOrder(existing.filter((item) => item.goalId === goalId)),
        now,
      });
      await store.tasks.save(task);
      message = `Added “${title}” to your tasks.`;
      break;
    }
    case 'edit_block': {
      const dateKey = recommendation.payload.dateKey as DateKey | undefined;
      const startMinutes = recommendation.payload.startMinutes as number | undefined;
      const durationMinutes = (recommendation.payload.durationMinutes as number | undefined) ?? 15;
      if (!dateKey || startMinutes === undefined) {
        return { applied: false, message: 'That block is no longer available.', assessment };
      }
      const title = (recommendation.payload.title as string | undefined)?.trim() || 'Reset';
      const block = createBlock({
        title,
        dateKey,
        startMinutes,
        endMinutes: startMinutes + durationMinutes,
        type: 'protected',
        excludedFromFocusScore: true,
      });
      await store.blocks.save(block);
      message = `Added “${title}” on ${dateKey} at ${formatMinutesLabel(startMinutes)}.`;
      break;
    }
    case 'refine_goal': {
      const goalId = recommendation.payload.goalId as GoalId | undefined;
      const title = (recommendation.payload.title as string | undefined)?.trim();
      if (!goalId || !title) return { applied: false, message: 'That goal is no longer available.', assessment };
      const goal = await store.goals.get(goalId);
      if (!goal) return { applied: false, message: 'That goal is no longer available.', assessment };
      const existing = (await store.milestones.list()).filter((milestone) => milestone.goalId === goalId);
      const milestone = createMilestone({ goalId, title, order: nextOrder(existing), now });
      await store.milestones.save(milestone);
      message = `Added milestone “${title}” to “${goal.name}”.`;
      break;
    }
    case 'capture_reflection': {
      return {
        applied: false,
        message: 'Write a short reflection first.',
        assessment,
      };
    }
    case 'other': {
      message = 'Marked as done.';
      break;
    }
  }
  const updated = settle(assessment, recommendationId, {
    status: 'applied',
    response: message,
    settledAt: now.toISOString(),
  });
  await store.compassAssessments.save(updated);
  return { applied: true, message, assessment: updated };
}

export async function dismissCompassRecommendation(
  store: LocalStore,
  assessmentId: CompassAssessmentId | string,
  recommendationId: string,
  reason?: string,
  now: Date = new Date(),
): Promise<CompassAssessment | null> {
  const assessment = await store.compassAssessments.get(assessmentId as CompassAssessmentId);
  if (!assessment) return null;
  const updated = settle(assessment, recommendationId, {
    status: 'dismissed',
    response: reason?.trim() || null,
    settledAt: now.toISOString(),
  });
  await store.compassAssessments.save(updated);
  return updated;
}

export async function answerCompassRecommendation(
  store: LocalStore,
  assessmentId: CompassAssessmentId | string,
  recommendationId: string,
  answer: string,
  now: Date = new Date(),
): Promise<SettleCompassResult> {
  const assessment = await store.compassAssessments.get(assessmentId as CompassAssessmentId);
  if (!assessment) return { applied: false, message: 'That assessment is no longer available.', assessment: null };
  const recommendation = assessment.recommendations.find((entry) => entry.id === recommendationId);
  if (!recommendation) return { applied: false, message: 'That recommendation is no longer available.', assessment };
  const trimmed = answer.trim();
  if (!trimmed) return { applied: false, message: 'Write a short reflection first.', assessment };
  if (recommendation.actionType === 'capture_reflection') {
    const entry = createJournalEntry({ body: trimmed, kind: 'reflection', now });
    await store.journalEntries.save(entry);
    const updated = settle(assessment, recommendationId, {
      status: 'applied',
      response: trimmed,
      settledAt: now.toISOString(),
    });
    await store.compassAssessments.save(updated);
    return { applied: true, message: 'Reflection saved to your Journal.', assessment: updated };
  }
  const updated = settle(assessment, recommendationId, { response: trimmed });
  await store.compassAssessments.save(updated);
  return { applied: true, message: 'Answer saved.', assessment: updated };
}
