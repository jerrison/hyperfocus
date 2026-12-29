import { describe, expect, it } from 'vitest';
import {
  activeCompassRecommendations,
  answerCompassRecommendation,
  applyCompassRecommendation,
  computeEnergyInsights,
  dismissCompassRecommendation,
  generateCompassAssessment,
  latestCompassAssessment,
  listCompassAssessments,
  type EnergyInsightInput,
} from './compass';
import { createBlock, createRitualBlock } from './blockEditing';
import { dateKeySchema, focusSessionSchema, type Block, type EnergyRating, type FocusSession } from './domain';
import { newFocusSessionId, type GoalId, type TaskId } from './ids';
import { createGoal, createTask } from './tasks';
import { MemoryStorageAdapter } from './storage';
import { createLocalStore } from './store';

const NOW = new Date(2026, 11, 29, 14, 0, 0);
const TODAY = '2026-12-29' as const;

function block(input: {
  title: string;
  dateKey: string;
  startMinutes: number;
  endMinutes: number;
  goalId?: GoalId | null;
  energyRating?: EnergyRating | null;
  isCompleted?: boolean;
  isAllDay?: boolean;
  type?: Block['type'];
}): Block {
  const base = createBlock({
    title: input.title,
    dateKey: dateKeySchema.parse(input.dateKey),
    startMinutes: input.startMinutes,
    endMinutes: input.endMinutes,
    goalId: input.goalId ?? null,
    type: input.type ?? 'task',
    isCompleted: input.isCompleted ?? false,
    isAllDay: input.isAllDay ?? false,
  });
  return { ...base, energyRating: input.energyRating ?? null };
}

function session(input: {
  startedAt: string;
  durationMinutes: number;
  energyRating?: EnergyRating | null;
  blockId?: Block['id'] | null;
  taskId?: TaskId | null;
  label?: string | null;
  status?: FocusSession['status'];
}): FocusSession {
  const started = new Date(input.startedAt);
  const ended = new Date(started.getTime() + input.durationMinutes * 60_000);
  return focusSessionSchema.parse({
    id: newFocusSessionId(),
    blockId: input.blockId ?? null,
    taskId: input.taskId ?? null,
    status: input.status ?? 'ended',
    startedAt: started.toISOString(),
    plannedDurationMs: input.durationMinutes * 60_000,
    pauses: [],
    endedAt: input.status === 'active' ? null : ended.toISOString(),
    actualFocusDurationMs: input.durationMinutes * 60_000,
    energyRating: input.energyRating ?? null,
    label: input.label ?? null,
  });
}

function freshStore() {
  return createLocalStore(new MemoryStorageAdapter());
}

describe('computeEnergyInsights', () => {
  it('ranks energizers and drainers, finds patterns and distributes completed time by goal', () => {
    const writing = createGoal({ name: 'Writing', kind: 'season', color: 'blue', icon: 'pen', now: NOW });
    const admin = createGoal({ name: 'Admin', kind: 'support', color: 'gray', icon: 'inbox', now: NOW });
    const planning = createGoal({ name: 'Planning', kind: 'season', color: 'green', icon: 'compass', now: NOW });

    const deepWorkBlock = block({
      title: 'Deep work',
      dateKey: '2026-12-28',
      startMinutes: 9 * 60,
      endMinutes: 10 * 60 + 30,
      goalId: writing.id,
      energyRating: 'energizing',
    });
    const emailBlock = block({
      title: 'Email',
      dateKey: '2026-12-28',
      startMinutes: 14 * 60,
      endMinutes: 16 * 60,
      goalId: admin.id,
      energyRating: 'draining',
    });
    const deepWorkAgain = block({
      title: 'Deep work',
      dateKey: '2026-12-27',
      startMinutes: 10 * 60,
      endMinutes: 11 * 60,
      goalId: writing.id,
      energyRating: 'energizing',
    });
    const adminSync = block({
      title: 'Admin sync',
      dateKey: '2026-12-26',
      startMinutes: 15 * 60,
      endMinutes: 16 * 60,
      goalId: admin.id,
      energyRating: 'draining',
    });
    const morningPlanning = block({
      title: 'Morning planning',
      dateKey: '2026-12-29',
      startMinutes: 8 * 60,
      endMinutes: 8 * 60 + 45,
      goalId: planning.id,
      energyRating: 'energizing',
    });
    const oldBlock = block({
      title: 'Old energizer',
      dateKey: '2026-11-01',
      startMinutes: 9 * 60,
      endMinutes: 10 * 60,
      energyRating: 'energizing',
    });
    const futureBlock = block({
      title: 'Future drainer',
      dateKey: '2026-12-30',
      startMinutes: 9 * 60,
      endMinutes: 10 * 60,
      energyRating: 'draining',
    });
    const allDay = block({
      title: 'All day',
      dateKey: '2026-12-27',
      startMinutes: 0,
      endMinutes: 1440,
      isAllDay: true,
      energyRating: 'energizing',
    });
    const completedWriting = block({
      title: 'Completed writing',
      dateKey: '2026-12-29',
      startMinutes: 10 * 60,
      endMinutes: 11 * 60 + 30,
      goalId: writing.id,
      isCompleted: true,
    });
    const completedAdmin = block({
      title: 'Completed admin',
      dateKey: '2026-12-28',
      startMinutes: 14 * 60,
      endMinutes: 15 * 60,
      goalId: admin.id,
      isCompleted: true,
    });
    const completedNoGoal = block({
      title: 'Completed inbox',
      dateKey: '2026-12-29',
      startMinutes: 12 * 60,
      endMinutes: 12 * 60 + 30,
      isCompleted: true,
    });
    const completedProtected = block({
      title: 'Protected break',
      dateKey: '2026-12-29',
      startMinutes: 13 * 60,
      endMinutes: 13 * 60 + 30,
      type: 'protected',
      isCompleted: true,
    });

    const focusSessions: FocusSession[] = [
      session({
        startedAt: new Date(2026, 11, 28, 9, 0, 0).toISOString(),
        durationMinutes: 90,
        energyRating: 'energizing',
        blockId: deepWorkBlock.id,
      }),
    ];

    const input: EnergyInsightInput = {
      blocks: [
        deepWorkBlock,
        emailBlock,
        deepWorkAgain,
        adminSync,
        morningPlanning,
        oldBlock,
        futureBlock,
        allDay,
        completedWriting,
        completedAdmin,
        completedNoGoal,
        completedProtected,
      ],
      focusSessions,
      goals: [writing, admin, planning],
      todayKey: TODAY,
    };
    const insights = computeEnergyInsights(input);
    expect(insights.counts).toEqual({ energizing: 3, draining: 2, total: 5 });
    expect(insights.hasData).toBe(true);
    expect(insights.energizers).toEqual(['Deep work', 'Morning planning']);
    expect(insights.drainers).toEqual(['Admin sync', 'Email']);
    expect(insights.patterns).toEqual([
      {
        kind: 'contrast',
        polarity: 'energizing',
        claim: '“Writing” gives you energy while “Admin” drains you',
        receipt: 'You rated 2 energizing blocks in “Writing” and 2 draining blocks in “Admin”.',
      },
      {
        kind: 'consistency',
        polarity: 'energizing',
        claim: '“Deep work” reliably gives you energy',
        receipt: 'You rated it energizing 2 of 2 times.',
      },
      {
        kind: 'timing',
        polarity: 'energizing',
        claim: 'Mornings give you energy',
        receipt: '3 of your 3 energizing ratings were before noon.',
      },
      {
        kind: 'timing',
        polarity: 'draining',
        claim: 'Afternoons drain you',
        receipt: '2 of your 2 draining ratings were after noon.',
      },
    ]);
    expect(insights.timeDistribution).toEqual([
      { goalId: writing.id, goalName: 'Writing', color: 'blue', minutes: 90 },
      { goalId: admin.id, goalName: 'Admin', color: 'gray', minutes: 60 },
      { goalId: null, goalName: 'No goal', color: 'gray', minutes: 30 },
    ]);
  });

  it('reports no data when there are no ratings in the window', () => {
    const insights = computeEnergyInsights({ blocks: [], focusSessions: [], goals: [], todayKey: TODAY });
    expect(insights).toMatchObject({
      energizers: [],
      drainers: [],
      patterns: [],
      timeDistribution: [],
      counts: { energizing: 0, draining: 0, total: 0 },
      hasData: false,
    });
  });

  it('detects duration patterns in both directions and skips tied time-of-day ratings', () => {
    const make = (title: string, dateKey: string, startMinutes: number, endMinutes: number, rating: EnergyRating) =>
      block({ title, dateKey, startMinutes, endMinutes, energyRating: rating });
    const shortMorning = make('A', '2026-12-27', 9 * 60, 9 * 60 + 30, 'energizing');
    const shortAfternoon = make('B', '2026-12-27', 14 * 60, 14 * 60 + 30, 'energizing');
    const longMorning = make('C', '2026-12-28', 9 * 60, 10 * 60 + 30, 'draining');
    const longAfternoon = make('D', '2026-12-28', 14 * 60, 15 * 60 + 30, 'draining');
    const draining = computeEnergyInsights({
      blocks: [shortMorning, shortAfternoon, longMorning, longAfternoon],
      focusSessions: [],
      goals: [],
      todayKey: TODAY,
    });
    expect(draining.patterns).toEqual([
      {
        kind: 'duration',
        polarity: 'draining',
        claim: 'Longer blocks drain you',
        receipt: 'Draining blocks average 90 min vs 30 min for energizing ones.',
      },
    ]);
    const energizing = computeEnergyInsights({
      blocks: [
        make('A', '2026-12-27', 9 * 60, 10 * 60 + 30, 'energizing'),
        make('B', '2026-12-27', 14 * 60, 15 * 60 + 30, 'energizing'),
        make('C', '2026-12-28', 9 * 60, 9 * 60 + 30, 'draining'),
        make('D', '2026-12-28', 14 * 60, 14 * 60 + 30, 'draining'),
      ],
      focusSessions: [],
      goals: [],
      todayKey: TODAY,
    });
    expect(energizing.patterns).toEqual([
      {
        kind: 'duration',
        polarity: 'energizing',
        claim: 'Longer blocks give you energy',
        receipt: 'Energizing blocks average 90 min vs 30 min for draining ones.',
      },
    ]);
  });

  it('ignores active sessions and uses session titles when no block matches', () => {
    const insights = computeEnergyInsights({
      blocks: [],
      focusSessions: [
        session({
          startedAt: new Date(2026, 11, 28, 8, 0, 0).toISOString(),
          durationMinutes: 45,
          energyRating: 'energizing',
          label: 'Morning walk',
        }),
        session({
          startedAt: new Date(2026, 11, 28, 15, 0, 0).toISOString(),
          durationMinutes: 30,
          energyRating: 'draining',
          label: 'Inbox',
        }),
        session({
          startedAt: new Date(2026, 11, 29, 9, 0, 0).toISOString(),
          durationMinutes: 30,
          energyRating: 'energizing',
          status: 'active',
          label: 'Active',
        }),
        session({
          startedAt: new Date(2026, 11, 29, 10, 0, 0).toISOString(),
          durationMinutes: 30,
          label: 'Unrated',
        }),
      ],
      goals: [],
      todayKey: TODAY,
    });
    expect(insights.counts).toEqual({ energizing: 1, draining: 1, total: 2 });
    expect(insights.energizers).toEqual(['Morning walk']);
    expect(insights.drainers).toEqual(['Inbox']);
    expect(insights.patterns.map((pattern) => pattern.kind)).toEqual(['timing', 'timing']);
  });

  it('counts each rated occurrence of a recurring block even when one occurrence had a focus session', () => {
    const recurring = {
      ...block({
        title: 'Deep work',
        dateKey: '2026-12-28',
        startMinutes: 9 * 60,
        endMinutes: 10 * 60,
        energyRating: 'energizing',
      }),
      recurrence: 'FREQ=DAILY',
    };
    const insights = computeEnergyInsights({
      blocks: [recurring],
      focusSessions: [
        session({
          startedAt: new Date(2026, 11, 28, 9, 5, 0).toISOString(),
          durationMinutes: 50,
          energyRating: 'energizing',
          blockId: recurring.id,
        }),
      ],
      goals: [],
      todayKey: TODAY,
    });
    expect(insights.counts).toEqual({ energizing: 2, draining: 0, total: 2 });
    expect(insights.energizers).toEqual(['Deep work']);
  });
});

async function compassStore() {
  const store = freshStore();
  const launch = createGoal({ name: 'Launch app', kind: 'season', color: 'blue', icon: 'rocket', order: 0, now: NOW });
  const fitness = createGoal({ name: 'Fitness', kind: 'season', color: 'green', icon: 'heart', order: 1, now: NOW });
  const health = createGoal({ name: 'Health', kind: 'support', color: 'red', icon: 'leaf', order: 2, now: NOW });
  const archived = createGoal({ name: 'Old goal', kind: 'season', color: 'gray', icon: 'archive', order: 3, now: NOW });
  await store.goals.save(launch);
  await store.goals.save(fitness);
  await store.goals.save(health);
  await store.goals.save({ ...archived, archived: true });

  const doneFitness = createTask({
    title: 'Morning run',
    goalId: fitness.id,
    completedAt: new Date(2026, 11, 27, 8, 0, 0).toISOString(),
    order: 0,
    now: NOW,
  });
  const openFitness = createTask({ title: 'Stretch daily', goalId: fitness.id, order: 1, now: NOW });
  const unscheduled = createTask({
    title: 'Book dentist',
    goalId: health.id,
    estimatedMinutes: 45,
    order: 0,
    now: NOW,
  });
  const archivedTask = createTask({ title: 'Old task', goalId: archived.id, order: 0, now: NOW });
  await store.tasks.save(doneFitness);
  await store.tasks.save(openFitness);
  await store.tasks.save(unscheduled);
  await store.tasks.save(archivedTask);
  await store.blocks.save(
    createBlock({
      title: 'Stretch daily',
      dateKey: dateKeySchema.parse('2026-12-29'),
      startMinutes: 8 * 60,
      endMinutes: 8 * 60 + 30,
      goalId: fitness.id,
      taskId: openFitness.id,
    }),
  );

  const draining = {
    ...createBlock({
      title: 'Team review',
      dateKey: dateKeySchema.parse('2026-12-29'),
      startMinutes: 10 * 60,
      endMinutes: 11 * 60,
      goalId: fitness.id,
      type: 'event',
    }),
    energyRating: 'draining' as const,
  };
  await store.blocks.save(draining);
  return { store, launch, fitness, health, draining, unscheduled };
}

describe('compass assessments', () => {
  it('generates an assessment with answers, goal lines and local recommendations', async () => {
    const { store, launch, fitness, draining, unscheduled } = await compassStore();
    const assessment = await generateCompassAssessment(store, NOW);
    expect(assessment).toMatchObject({
      date: TODAY,
      week: '2026-12-28',
      seasonId: null,
      createdAt: NOW.toISOString(),
    });
    expect(assessment.summary).toContain('0 energizing vs 1 draining ratings.');
    expect(assessment.summary).toContain('Most progress: “Fitness” (50%).');
    expect(assessment.answers.map((answer) => answer.question)).toEqual([
      "How's my week going?",
      'Where is your energy going?',
      'What should you protect?',
    ]);
    expect(assessment.answers[1]?.answer).toBe('Drains your energy: Team review.');
    expect(assessment.answers[2]?.answer).toBe('Protect “Fitness” (50% done) with one block tomorrow.');
    expect(assessment.goalLines.map((line) => line.goalName)).toEqual(['Launch app', 'Fitness']);
    expect(assessment.goalLines[1]).toMatchObject({ progress: 50, status: 'needs_attention' });
    expect(assessment.goalLines[0]).toMatchObject({ progress: 0, status: 'needs_attention' });
    expect(assessment.recommendations.map((recommendation) => recommendation.actionType)).toEqual([
      'schedule_task',
      'edit_block',
      'add_task',
      'refine_goal',
      'capture_reflection',
    ]);
    expect(assessment.recommendations[0]).toMatchObject({
      title: 'Schedule “Book dentist”',
      detail: 'It has no block yet. I’ll hold 2026-12-30 09:00–09:45 for it.',
      status: 'pending',
      payload: { taskId: unscheduled.id, dateKey: '2026-12-30', startMinutes: 540, durationMinutes: 45 },
    });
    expect(assessment.recommendations[1]).toMatchObject({
      title: 'Add a reset after “Team review”',
      detail: 'You rated it draining. I’ll hold a 15-minute protected break right after it on 2026-12-29.',
      payload: { blockId: draining.id, dateKey: '2026-12-29', startMinutes: 660, durationMinutes: 15, title: 'Reset' },
    });
    expect(assessment.recommendations[2]).toMatchObject({
      title: 'Add a first task to “Launch app”',
      payload: { title: 'First step for Launch app', goalId: launch.id },
    });
    expect(assessment.recommendations[3]).toMatchObject({
      title: 'Add a milestone to “Fitness”',
      payload: { goalId: fitness.id, title: 'Next milestone for Fitness' },
    });
    expect(assessment.recommendations[4]?.title).toBe('Capture a reflection');

    expect(await latestCompassAssessment(store)).toEqual(assessment);
    expect(await listCompassAssessments(store)).toEqual([assessment]);
    expect((await activeCompassRecommendations(store)).map((item) => item.id)).toEqual(
      assessment.recommendations.map((item) => item.id),
    );
  });

  it('adds energy, reflection and fallback recommendations on an empty store', async () => {
    const store = freshStore();
    const goal = createGoal({ name: 'Focus', kind: 'season', color: 'blue', icon: 'target', now: NOW });
    await store.goals.save(goal);
    const assessment = await generateCompassAssessment(store, NOW);
    expect(assessment.summary).toContain('Rate how focus sessions feel to unlock energy insights.');
    expect(assessment.answers[1]?.answer).toBe(
      'No energy ratings yet. Rate a focus session to see what gives and drains you.',
    );
    expect(assessment.recommendations.map((recommendation) => recommendation.actionType)).toEqual([
      'add_task',
      'other',
      'capture_reflection',
    ]);
    expect(assessment.recommendations[1]).toMatchObject({
      title: 'Rate your focus sessions',
      detail: 'After a few ratings I can show what gives and drains your energy.',
    });

    const empty = freshStore();
    const bare = await generateCompassAssessment(empty, NOW);
    expect(bare.recommendations.map((recommendation) => recommendation.actionType)).toEqual([
      'other',
      'capture_reflection',
    ]);
    expect(bare.answers[2]?.answer).toBe('Add a season goal so I can tell what to protect.');
  });

  it('applies schedule, reset, task and milestone recommendations', async () => {
    const { store, launch, fitness, unscheduled } = await compassStore();
    const assessment = await generateCompassAssessment(store, NOW);
    const [scheduleRec, resetRec, addTaskRec, refineRec, reflectRec] = assessment.recommendations;
    if (!scheduleRec || !resetRec || !addTaskRec || !refineRec || !reflectRec) throw new Error('missing recs');

    const scheduled = await applyCompassRecommendation(store, assessment.id, scheduleRec.id, NOW);
    expect(scheduled.applied).toBe(true);
    expect(scheduled.message).toBe('Scheduled “Book dentist” on 2026-12-30.');
    expect(scheduled.assessment?.recommendations.find((rec) => rec.id === scheduleRec.id)).toMatchObject({
      status: 'applied',
      response: 'Scheduled “Book dentist” on 2026-12-30.',
      settledAt: NOW.toISOString(),
    });
    const scheduledBlock = (await store.blocks.list()).find((item) => item.taskId === unscheduled.id);
    expect(scheduledBlock).toMatchObject({
      title: 'Book dentist',
      type: 'task',
      goalId: (await store.goals.list()).find((goal) => goal.name === 'Health')?.id,
      startTime: new Date(2026, 11, 30, 9, 0, 0).toISOString(),
      endTime: new Date(2026, 11, 30, 9, 45, 0).toISOString(),
    });

    const reset = await applyCompassRecommendation(store, assessment.id, resetRec.id, NOW);
    expect(reset.applied).toBe(true);
    expect(reset.message).toBe('Added “Reset” on 2026-12-29 at 11:00.');
    const resetBlock = (await store.blocks.list()).find((item) => item.title === 'Reset');
    expect(resetBlock).toMatchObject({
      type: 'protected',
      excludedFromFocusScore: true,
      startTime: new Date(2026, 11, 29, 11, 0, 0).toISOString(),
      endTime: new Date(2026, 11, 29, 11, 15, 0).toISOString(),
    });

    const addedTask = await applyCompassRecommendation(store, assessment.id, addTaskRec.id, NOW);
    expect(addedTask.applied).toBe(true);
    expect(addedTask.message).toBe('Added “First step for Launch app” to your tasks.');
    const task = (await store.tasks.list()).find((item) => item.title === 'First step for Launch app');
    expect(task).toMatchObject({ goalId: launch.id, completedAt: null });

    const refined = await applyCompassRecommendation(store, assessment.id, refineRec.id, NOW);
    expect(refined.applied).toBe(true);
    expect(refined.message).toBe('Added milestone “Next milestone for Fitness” to “Fitness”.');
    expect(await store.milestones.list()).toEqual([
      expect.objectContaining({ goalId: fitness.id, title: 'Next milestone for Fitness', order: 0 }),
    ]);

    const reflect = await applyCompassRecommendation(store, assessment.id, reflectRec.id, NOW);
    expect(reflect).toMatchObject({ applied: false, message: 'Write a short reflection first.' });
    const emptyAnswer = await answerCompassRecommendation(store, assessment.id, reflectRec.id, '   ', NOW);
    expect(emptyAnswer).toMatchObject({ applied: false, message: 'Write a short reflection first.' });
    const saved = await answerCompassRecommendation(
      store,
      assessment.id,
      reflectRec.id,
      'I felt great after morning walks.',
      NOW,
    );
    expect(saved).toMatchObject({ applied: true, message: 'Reflection saved to your Journal.' });
    expect(saved.assessment?.recommendations.find((rec) => rec.id === reflectRec.id)).toMatchObject({
      status: 'applied',
      response: 'I felt great after morning walks.',
      settledAt: NOW.toISOString(),
    });
    expect(await store.journalEntries.list()).toEqual([
      expect.objectContaining({ body: 'I felt great after morning walks.', kind: 'reflection', date: TODAY }),
    ]);

    const again = await applyCompassRecommendation(store, assessment.id, scheduleRec.id, NOW);
    expect(again).toMatchObject({ applied: false, message: 'This step was already settled.' });
  });

  it('answers and dismisses recommendations, and reports missing records', async () => {
    const store = freshStore();
    const goal = createGoal({ name: 'Focus', kind: 'season', color: 'blue', icon: 'target', now: NOW });
    await store.goals.save(goal);
    const assessment = await generateCompassAssessment(store, NOW);
    const other = assessment.recommendations.find((rec) => rec.actionType === 'other');
    const reflect = assessment.recommendations.find((rec) => rec.actionType === 'capture_reflection');
    const addTask = assessment.recommendations.find((rec) => rec.actionType === 'add_task');
    if (!other || !reflect || !addTask) throw new Error('missing recs');

    const answered = await answerCompassRecommendation(store, assessment.id, other.id, 'Rated two sessions.', NOW);
    expect(answered).toMatchObject({ applied: true, message: 'Answer saved.' });
    expect(answered.assessment?.recommendations.find((rec) => rec.id === other.id)).toMatchObject({
      status: 'pending',
      response: 'Rated two sessions.',
    });
    const appliedOther = await applyCompassRecommendation(store, assessment.id, other.id, NOW);
    expect(appliedOther).toMatchObject({ applied: true, message: 'Marked as done.' });

    const dismissed = await dismissCompassRecommendation(store, assessment.id, reflect.id, 'Not today', NOW);
    expect(dismissed?.recommendations.find((rec) => rec.id === reflect.id)).toMatchObject({
      status: 'dismissed',
      response: 'Not today',
      settledAt: NOW.toISOString(),
    });
    const dismissedBare = await dismissCompassRecommendation(store, assessment.id, addTask.id, undefined, NOW);
    expect(dismissedBare?.recommendations.find((rec) => rec.id === addTask.id)).toMatchObject({
      status: 'dismissed',
      response: null,
    });
    expect((await activeCompassRecommendations(store)).map((rec) => rec.id)).toEqual([]);

    await expect(applyCompassRecommendation(store, 'missing', other.id, NOW)).resolves.toMatchObject({
      applied: false,
      message: 'That assessment is no longer available.',
      assessment: null,
    });
    await expect(applyCompassRecommendation(store, assessment.id, 'missing', NOW)).resolves.toMatchObject({
      applied: false,
      message: 'That recommendation is no longer available.',
    });
    await expect(dismissCompassRecommendation(store, 'missing', other.id)).resolves.toBeNull();
    await expect(answerCompassRecommendation(store, 'missing', other.id, 'x', NOW)).resolves.toMatchObject({
      applied: false,
      assessment: null,
    });
    await expect(answerCompassRecommendation(store, assessment.id, 'missing', 'x', NOW)).resolves.toMatchObject({
      applied: false,
      message: 'That recommendation is no longer available.',
    });
  });

  it('handles recommendations whose backing data disappeared', async () => {
    const { store, unscheduled } = await compassStore();
    const assessment = await generateCompassAssessment(store, NOW);
    const [scheduleRec, resetRec, addTaskRec, refineRec] = assessment.recommendations;
    if (!scheduleRec || !resetRec || !addTaskRec || !refineRec) throw new Error('missing recs');
    await store.tasks.delete(unscheduled.id);
    const missingTask = await applyCompassRecommendation(store, assessment.id, scheduleRec.id, NOW);
    expect(missingTask).toMatchObject({ applied: false, message: 'That task is no longer available.' });

    await store.goals.delete(refineRec.payload.goalId as GoalId);
    const missingGoal = await applyCompassRecommendation(store, assessment.id, refineRec.id, NOW);
    expect(missingGoal).toMatchObject({ applied: false, message: 'That goal is no longer available.' });

    const broken = await store.compassAssessments.get(assessment.id);
    if (!broken) throw new Error('missing assessment');
    const brokenRecs = broken.recommendations.map((rec) => {
      if (rec.id === addTaskRec.id) return { ...rec, payload: { title: '   ' } };
      if (rec.id === resetRec.id) return { ...rec, payload: {} };
      return rec;
    });
    await store.compassAssessments.save({ ...broken, recommendations: brokenRecs });
    const noTitle = await applyCompassRecommendation(store, assessment.id, addTaskRec.id, NOW);
    expect(noTitle).toMatchObject({ applied: false, message: 'That task has no title.' });
    const noBlock = await applyCompassRecommendation(store, assessment.id, resetRec.id, NOW);
    expect(noBlock).toMatchObject({ applied: false, message: 'That block is no longer available.' });
  });

  it('lists assessments newest first', async () => {
    const store = freshStore();
    const first = await generateCompassAssessment(store, NOW);
    const second = await generateCompassAssessment(store, new Date(NOW.getTime() + 1000));
    expect((await listCompassAssessments(store)).map((item) => item.id)).toEqual([second.id, first.id]);
    expect((await latestCompassAssessment(store))?.id).toBe(second.id);
    expect(await latestCompassAssessment(freshStore())).toBeNull();
    expect(await activeCompassRecommendations(freshStore())).toEqual([]);
  });

  it('counts ritual blocks without ratings as no data and does not let them dominate time distribution', () => {
    const daily = createRitualBlock('dailySync', dateKeySchema.parse('2026-12-29'), 17 * 60 + 30);
    const insights = computeEnergyInsights({
      blocks: [{ ...daily, isCompleted: true }],
      focusSessions: [],
      goals: [],
      todayKey: TODAY,
    });
    expect(insights.hasData).toBe(false);
    expect(insights.timeDistribution).toEqual([]);
  });
});
