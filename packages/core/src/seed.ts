import { addDays, addMonths, startOfMonth, startOfWeek, timestampFor } from './date';
import {
  blockSchema,
  focusSessionSchema,
  goalSchema,
  journalEntrySchema,
  seasonSchema,
  subtaskSchema,
  taskSchema,
  type Block,
  type DateKey,
  type FocusSession,
  type Goal,
  type JournalEntry,
  type Season,
  type Subtask,
  type Task,
} from './domain';
import { newBlockId, newFocusSessionId, newGoalId, newJournalEntryId, newSeasonId, newSubtaskId, newTaskId } from './ids';
import type { LocalStore } from './store';

export interface SampleData {
  season: Season;
  goals: Goal[];
  tasks: Task[];
  subtasks: Subtask[];
  blocks: Block[];
  focusSessions: FocusSession[];
  journalEntries: JournalEntry[];
}

function seasonName(startKey: DateKey): string {
  const year = startKey.slice(0, 4);
  const month = Number(startKey.slice(5, 7));
  if (month === 12 || month <= 2) return `Winter ${year}`;
  if (month <= 5) return `Spring ${year}`;
  if (month <= 8) return `Summer ${year}`;
  return `Fall ${year}`;
}

type BlockInput = Omit<Block, 'recurrenceExceptions' | 'excludedFromFocusScore'> &
  Partial<Pick<Block, 'recurrenceExceptions' | 'excludedFromFocusScore'>>;

function makeBlock(input: BlockInput): Block {
  return blockSchema.parse(input);
}

export function createSampleData(todayKey: DateKey, now: Date = new Date()): SampleData {
  const createdAt = now.toISOString();
  const weekStart = startOfWeek(todayKey);
  const monday = weekStart;
  const tuesday = addDays(weekStart, 1);
  const wednesday = addDays(weekStart, 2);
  const thursday = addDays(weekStart, 3);
  const friday = addDays(weekStart, 4);
  const sunday = addDays(weekStart, 6);

  const seasonStart = startOfMonth(todayKey);
  const season: Season = seasonSchema.parse({
    id: newSeasonId(),
    name: seasonName(seasonStart),
    startDate: seasonStart,
    endDate: addDays(addMonths(seasonStart, 3), -1),
    status: 'active',
    manifesto: 'Finish what matters. Protect the time that makes it real.',
    createdAt,
  });

  const goal = (name: string, kind: Goal['kind'], color: string, icon: string): Goal =>
    goalSchema.parse({ id: newGoalId(), name, kind, color, icon, archived: false, createdAt });

  const parentsOk = goal("Get parents' OK for a limited PMT trial", 'season', 'green', 'users');
  const backtest = goal('Fully backtest 5 PMT strategies', 'season', 'teal', 'chart');
  const milestones = goal('Hit all planned research engineering milestones', 'season', 'blue', 'code');
  const relationship = goal('Be in a relationship with someone I see regularly', 'season', 'pink', 'heart');
  const inbox = goal('Inbox', 'inbox', 'gray', 'inbox');
  const finance = goal('Finance & Admin', 'support', 'gray', 'dollar');
  const health = goal('Health & Habits', 'support', 'orange', 'activity');
  const goals = [parentsOk, backtest, milestones, relationship, inbox, finance, health];

  const task = (input: Partial<Task> & Pick<Task, 'title' | 'goalId'>): Task =>
    taskSchema.parse({
      id: newTaskId(),
      notes: '',
      estimatedMinutes: null,
      deadline: null,
      plannedFor: null,
      plannedOrder: null,
      isHabit: false,
      recurrence: null,
      completedAt: null,
      createdAt,
      ...input,
    });

  const configureBilling = task({
    title: 'Configuring GitHub Copilot and Stripe tax settings',
    goalId: finance.id,
    estimatedMinutes: 60,
    plannedFor: todayKey,
    plannedOrder: 0,
  });
  const backtestV2 = task({
    title: 'Backtest PMT strategy v2',
    goalId: backtest.id,
    estimatedMinutes: 90,
    plannedFor: monday,
    plannedOrder: 0,
  });
  const draftPlan = task({
    title: 'Draft the season plan',
    goalId: milestones.id,
    estimatedMinutes: 60,
    plannedFor: tuesday,
    plannedOrder: 0,
    completedAt: timestampFor(tuesday, 15 * 60),
  });
  const backtestV3 = task({
    title: 'Backtest PMT strategy v3',
    goalId: backtest.id,
    estimatedMinutes: 60,
    plannedFor: wednesday,
    plannedOrder: 0,
  });
  const reviewMilestones = task({
    title: 'Review research milestones',
    goalId: milestones.id,
    estimatedMinutes: 60,
    plannedFor: thursday,
    plannedOrder: 0,
  });
  const weeklyReview = task({
    title: 'Weekly review',
    goalId: inbox.id,
    estimatedMinutes: 45,
    plannedFor: friday,
    plannedOrder: 0,
  });
  const morningRun = task({
    title: 'Morning run',
    goalId: health.id,
    estimatedMinutes: 30,
    plannedFor: monday,
    plannedOrder: 1,
    isHabit: true,
  });
  const dateNight = task({
    title: 'Plan date night',
    goalId: relationship.id,
    estimatedMinutes: 30,
    plannedFor: sunday,
    plannedOrder: 0,
  });
  const paperwork = task({
    title: 'Submit PMT trial paperwork',
    goalId: parentsOk.id,
    estimatedMinutes: 30,
    deadline: friday,
  });
  const tasks = [
    configureBilling,
    backtestV2,
    draftPlan,
    backtestV3,
    reviewMilestones,
    weeklyReview,
    morningRun,
    dateNight,
    paperwork,
  ];

  const subtask = (taskId: Task['id'], title: string, order: number): Subtask =>
    subtaskSchema.parse({ id: newSubtaskId(), taskId, title, completedAt: null, blockId: null, order });
  const subtasks = [
    subtask(configureBilling.id, 'Enable Copilot billing', 0),
    subtask(configureBilling.id, 'Add Stripe tax rates', 1),
    subtask(backtestV2.id, 'Collect historical price data', 0),
    subtask(backtestV2.id, 'Run the backtest grid', 1),
  ];

  const blocks: Block[] = [
    makeBlock({
      id: newBlockId(),
      title: 'Deep work',
      notes: 'Protected mornings for the work that moves the season forward.',
      type: 'protected',
      startTime: timestampFor(monday, 9 * 60),
      endTime: timestampFor(monday, 11 * 60),
      goalId: milestones.id,
      taskId: null,
      isCompleted: false,
      isAllDay: false,
      ritual: null,
      recurrence: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR',
    }),
    makeBlock({
      id: newBlockId(),
      title: 'lunch',
      notes: '',
      type: 'event',
      startTime: timestampFor(monday, 11 * 60 + 15),
      endTime: timestampFor(monday, 12 * 60 + 30),
      goalId: health.id,
      taskId: null,
      isCompleted: false,
      isAllDay: false,
      ritual: null,
      recurrence: 'FREQ=DAILY',
      excludedFromFocusScore: true,
    }),
    makeBlock({
      id: newBlockId(),
      title: 'Backtest PMT strategy v2',
      notes: '',
      type: 'task',
      startTime: timestampFor(monday, 13 * 60),
      endTime: timestampFor(monday, 14 * 60 + 30),
      goalId: backtest.id,
      taskId: backtestV2.id,
      isCompleted: false,
      isAllDay: false,
      ritual: null,
      recurrence: null,
    }),
    makeBlock({
      id: newBlockId(),
      title: 'Draft the season plan',
      notes: '',
      type: 'task',
      startTime: timestampFor(tuesday, 14 * 60),
      endTime: timestampFor(tuesday, 15 * 60),
      goalId: milestones.id,
      taskId: draftPlan.id,
      isCompleted: true,
      isAllDay: false,
      ritual: null,
      recurrence: null,
    }),
    makeBlock({
      id: newBlockId(),
      title: 'Dinner at Aziza (4 people)',
      notes: '',
      type: 'event',
      startTime: timestampFor(tuesday, 18 * 60 + 15),
      endTime: timestampFor(tuesday, 20 * 60 + 15),
      goalId: null,
      taskId: null,
      isCompleted: false,
      isAllDay: false,
      ritual: null,
      recurrence: null,
      excludedFromFocusScore: true,
    }),
    makeBlock({
      id: newBlockId(),
      title: 'Reservation at Aziza',
      notes: '',
      type: 'event',
      startTime: timestampFor(tuesday, 18 * 60 + 15),
      endTime: timestampFor(tuesday, 19 * 60 + 15),
      goalId: null,
      taskId: null,
      isCompleted: false,
      isAllDay: false,
      ritual: null,
      recurrence: null,
      excludedFromFocusScore: true,
    }),
    makeBlock({
      id: newBlockId(),
      title: 'check fantasy waivers',
      notes: '',
      type: 'task',
      startTime: timestampFor(tuesday, 20 * 60 + 15),
      endTime: timestampFor(tuesday, 21 * 60 + 15),
      goalId: health.id,
      taskId: null,
      isCompleted: false,
      isAllDay: false,
      ritual: null,
      recurrence: null,
    }),
    makeBlock({
      id: newBlockId(),
      title: 'Backtest PMT strategy v3',
      notes: '',
      type: 'task',
      startTime: timestampFor(wednesday, 13 * 60),
      endTime: timestampFor(wednesday, 14 * 60),
      goalId: backtest.id,
      taskId: backtestV3.id,
      isCompleted: false,
      isAllDay: false,
      ritual: null,
      recurrence: null,
    }),
    makeBlock({
      id: newBlockId(),
      title: 'Review research milestones',
      notes: '',
      type: 'task',
      startTime: timestampFor(thursday, 13 * 60),
      endTime: timestampFor(thursday, 14 * 60),
      goalId: milestones.id,
      taskId: reviewMilestones.id,
      isCompleted: false,
      isAllDay: false,
      ritual: null,
      recurrence: null,
    }),
    makeBlock({
      id: newBlockId(),
      title: 'Weekly review',
      notes: '',
      type: 'task',
      startTime: timestampFor(friday, 15 * 60),
      endTime: timestampFor(friday, 15 * 60 + 45),
      goalId: inbox.id,
      taskId: weeklyReview.id,
      isCompleted: false,
      isAllDay: false,
      ritual: null,
      recurrence: null,
    }),
    makeBlock({
      id: newBlockId(),
      title: 'Winter break',
      notes: '',
      type: 'event',
      startTime: timestampFor(friday, 0),
      endTime: timestampFor(addDays(friday, 1), 0),
      goalId: null,
      taskId: null,
      isCompleted: false,
      isAllDay: true,
      ritual: null,
      recurrence: null,
      excludedFromFocusScore: true,
    }),
  ];

  const draftBlock = blocks.find((block) => block.taskId === draftPlan.id);
  const focusSessions: FocusSession[] = [
    focusSessionSchema.parse({
      id: newFocusSessionId(),
      blockId: draftBlock?.id ?? null,
      taskId: draftPlan.id,
      status: 'ended',
      startedAt: timestampFor(tuesday, 14 * 60),
      plannedDurationMs: 60 * 60_000,
      pauses: [],
      endedAt: timestampFor(tuesday, 14 * 60 + 50),
      actualFocusDurationMs: 50 * 60_000,
    }),
  ];

  const journalEntries: JournalEntry[] = [
    journalEntrySchema.parse({
      id: newJournalEntryId(),
      body: 'Season kickoff: protect the mornings and ship the calendar.',
      date: todayKey,
      kind: 'note',
      createdAt,
    }),
  ];

  return { season, goals, tasks, subtasks, blocks, focusSessions, journalEntries };
}

export async function seedSampleData(store: LocalStore, todayKey: DateKey, now: Date = new Date()): Promise<SampleData> {
  const data = createSampleData(todayKey, now);
  const results = await Promise.allSettled([
    store.seasons.save(data.season),
    ...data.goals.map((goal) => store.goals.save(goal)),
    ...data.tasks.map((task) => store.tasks.save(task)),
    ...data.subtasks.map((subtask) => store.subtasks.save(subtask)),
    ...data.blocks.map((block) => store.blocks.save(block)),
    ...data.focusSessions.map((session) => store.focusSessions.save(session)),
    ...data.journalEntries.map((entry) => store.journalEntries.save(entry)),
  ]);
  const failure = results.find((result): result is PromiseRejectedResult => result.status === 'rejected');
  if (failure) {
    await Promise.allSettled([
      store.seasons.clear(),
      store.goals.clear(),
      store.tasks.clear(),
      store.subtasks.clear(),
      store.blocks.clear(),
      store.focusSessions.clear(),
      store.journalEntries.clear(),
    ]);
    throw failure.reason;
  }
  return data;
}

const seedPromises = new WeakMap<LocalStore, Promise<boolean>>();

export function ensureSampleData(store: LocalStore, todayKey: DateKey, now: Date = new Date()): Promise<boolean> {
  const existing = seedPromises.get(store);
  if (existing) return existing;
  const promise = (async () => {
    const existing = await Promise.all([
      store.seasons.list(),
      store.goals.list(),
      store.tasks.list(),
      store.subtasks.list(),
      store.blocks.list(),
      store.focusSessions.list(),
      store.journalEntries.list(),
    ]);
    if (existing.some((items) => items.length > 0)) return false;
    await seedSampleData(store, todayKey, now);
    return true;
  })();
  seedPromises.set(store, promise);
  void promise.then(
    () => seedPromises.delete(store),
    () => seedPromises.delete(store),
  );
  return promise;
}
