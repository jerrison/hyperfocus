import { describe, expect, it } from 'vitest';
import { timestampFor } from './date';
import { coachKickoffSchema, dateKeySchema } from './domain';
import {
  KICKOFF_BLOCK_TITLE,
  KICKOFF_DAILY_SYNC,
  KICKOFF_STEPS,
  KICKOFF_WELCOME,
  KICKOFF_WEEKLY_SYNC,
  answerKickoffQuestion,
  completeKickoff,
  getCoachKickoff,
  kickoffCtaLabel,
  planTodayKickoff,
  saveCoachKickoff,
  scheduleKickoffLater,
  startKickoff,
} from './kickoff';
import { listCoachMemory } from './coach';
import { createBlock } from './blockEditing';
import { createTask } from './tasks';
import { MemoryStorageAdapter } from './storage';
import { createLocalStore } from './store';

const NOW = new Date(2026, 11, 29, 14, 0, 0);
const TODAY = '2026-12-29' as const;
const TOMORROW = '2026-12-30' as const;

function freshStore() {
  return createLocalStore(new MemoryStorageAdapter());
}

describe('kickoff state', () => {
  it('defaults to not started and labels the CTA by state', async () => {
    const store = freshStore();
    const state = await getCoachKickoff(store);
    expect(state).toEqual({ ...coachKickoffSchema.parse({ id: 'kickoff' }), status: 'not_started' });
    expect(kickoffCtaLabel(state)).toBe('Kick off your Season');
    expect(kickoffCtaLabel({ status: 'in_progress' })).toBe('Continue kickoff');
    expect(kickoffCtaLabel({ status: 'later' })).toBe('Continue kickoff');
    expect(kickoffCtaLabel({ status: 'completed' })).toBeNull();
    expect(KICKOFF_STEPS.map((step) => step.id)).toEqual([
      'welcome',
      'seasonFocus',
      'focusTime',
      'plan',
      'syncs',
      'done',
    ]);
    expect(KICKOFF_DAILY_SYNC).toMatchObject({ title: 'Daily Coach sync', weekdays: [1, 2, 3, 4, 5], time: '17:30' });
    expect(KICKOFF_WEEKLY_SYNC).toMatchObject({ title: 'Weekly Coach sync', weekdays: [0], time: '20:00' });
    expect(KICKOFF_BLOCK_TITLE).toBe('Season kickoff');
  });

  it('saves merged patches against the singleton kickoff record', async () => {
    const store = freshStore();
    const started = await saveCoachKickoff(store, { status: 'in_progress', step: 1, startedAt: NOW.toISOString() });
    expect(started).toMatchObject({ id: 'kickoff', status: 'in_progress', step: 1, startedAt: NOW.toISOString() });
    const next = await saveCoachKickoff(store, { step: 2 });
    expect(next).toMatchObject({ id: 'kickoff', status: 'in_progress', step: 2, startedAt: NOW.toISOString() });
    expect(await store.coachKickoff.list()).toHaveLength(1);
    expect(await getCoachKickoff(store)).toEqual(next);
  });
});

describe('kickoff conversation', () => {
  it('starts a kickoff thread once and reuses it while in progress', async () => {
    const store = freshStore();
    const started = await startKickoff(store, NOW);
    expect(started.kickoff).toMatchObject({
      status: 'in_progress',
      step: 1,
      threadId: started.thread.id,
      startedAt: NOW.toISOString(),
      completedAt: null,
    });
    expect(started.thread).toMatchObject({ title: 'Season kickoff', kind: 'kickoff' });
    expect(started.messages.map((message) => message.role)).toEqual(['coach', 'coach']);
    expect(started.messages[0]?.body).toBe(KICKOFF_WELCOME);
    expect(started.messages[1]?.body).toContain('What matters most to you this season?');
    expect(started.messages[1]?.body).toContain('You can skip this and answer later in Coach settings.');

    const again = await startKickoff(store, new Date(NOW.getTime() + 60_000));
    expect(again.thread.id).toBe(started.thread.id);
    expect(again.messages).toHaveLength(2);
    expect(await store.coachThreads.list()).toHaveLength(1);
    expect(await store.coachMessages.list()).toHaveLength(2);
  });

  it('records answers as memory and advances through the questions', async () => {
    const store = freshStore();
    const started = await startKickoff(store, NOW);
    const first = await answerKickoffQuestion(store, { step: 1, answer: 'Ship the calendar', now: NOW });
    expect(first.kickoff).toMatchObject({ step: 2, answers: { seasonFocus: 'Ship the calendar' } });
    expect(first.messages.map((message) => message.role)).toEqual(['user', 'coach']);
    expect(first.messages[0]?.body).toBe('Ship the calendar');
    expect(first.messages[1]?.body).toContain('When do you focus best?');
    expect((await listCoachMemory(store)).map((entry) => ({ text: entry.text, questionKey: entry.questionKey }))).toEqual([
      { text: 'Ship the calendar', questionKey: 'seasonFocus' },
    ]);

    const second = await answerKickoffQuestion(store, { step: 2, answer: 'Early mornings', now: NOW });
    expect(second.kickoff).toMatchObject({ step: 3, answers: { seasonFocus: 'Ship the calendar', focusTime: 'Early mornings' } });
    expect(second.messages.map((message) => message.role)).toEqual(['user', 'coach']);
    expect(second.messages[0]?.body).toBe('Early mornings');
    expect(second.messages[1]?.body).toContain('Thanks. Let’s plan the rest of today.');
    expect(second.messages[1]?.body).toContain('Nothing is scheduled yet today — that’s okay.');
    expect(second.messages[1]?.body).toContain('Add a task whenever you are ready and I’ll help you block it.');
    expect((await listCoachMemory(store)).map((entry) => entry.text).sort()).toEqual(['Early mornings', 'Ship the calendar']);
    expect(await store.coachThreads.get(started.thread.id)).not.toBeNull();
  });

  it('lets the user skip questions without saving memory', async () => {
    const store = freshStore();
    await startKickoff(store, NOW);
    const skipped = await answerKickoffQuestion(store, { step: 1, skip: true, now: NOW });
    expect(skipped.kickoff).toMatchObject({ step: 2, answers: {} });
    expect(skipped.messages[0]?.body).toBe('Skip');
    expect(await listCoachMemory(store)).toEqual([]);
    const answered = await answerKickoffQuestion(store, { step: 2, answer: '  ', now: NOW });
    expect(answered.kickoff).toMatchObject({ step: 3, answers: {} });
    expect(answered.messages[0]?.body).toBe('Skip');
    expect(await listCoachMemory(store)).toEqual([]);
  });

  it('mentions the actual free slot when tomorrow morning is busy', async () => {
    const store = freshStore();
    const task = createTask({ title: 'Write spec', estimatedMinutes: 60, now: NOW });
    await store.tasks.save(task);
    await store.blocks.save(
      createBlock({
        title: 'Busy morning',
        dateKey: dateKeySchema.parse(TOMORROW),
        startMinutes: 9 * 60,
        endMinutes: 10 * 60,
        type: 'event',
      }),
    );
    await startKickoff(store, NOW);
    await answerKickoffQuestion(store, { step: 1, skip: true, now: NOW });
    const reply = await answerKickoffQuestion(store, { step: 2, answer: 'Mornings', now: NOW });
    expect(reply.messages[1]?.body).toContain('I can hold 2026-12-30 at 10:00 for “Write spec”.');
    const planned = await planTodayKickoff(store, { scheduleTaskId: task.id, now: NOW });
    expect(planned.block).toMatchObject({
      startTime: timestampFor(TOMORROW, 10 * 60),
      endTime: timestampFor(TOMORROW, 11 * 60),
    });
    expect(planned.messages[0]?.body).toBe('Held 2026-12-30 at 10:00 for “Write spec”.');
  });

  it('mentions today’s next block and an open task when planning', async () => {
    const store = freshStore();
    const task = createTask({ title: 'Write spec', estimatedMinutes: 60, now: NOW });
    await store.tasks.save(task);
    await store.blocks.save(
      createBlock({
        title: 'Standup',
        dateKey: dateKeySchema.parse(TODAY),
        startMinutes: 15 * 60,
        endMinutes: 15 * 60 + 30,
        type: 'event',
      }),
    );
    await startKickoff(store, NOW);
    await answerKickoffQuestion(store, { step: 1, skip: true, now: NOW });
    const reply = await answerKickoffQuestion(store, { step: 2, answer: 'Mornings', now: NOW });
    expect(reply.messages[1]?.body).toContain('Next up: “Standup” at 15:00.');
    expect(reply.messages[1]?.body).toContain('I can hold 2026-12-30 at 09:00 for “Write spec”.');
  });

  it('rejects questions before the kickoff starts or on non-question steps', async () => {
    const store = freshStore();
    await expect(answerKickoffQuestion(store, { step: 1, answer: 'x', now: NOW })).rejects.toThrow(
      'Start the kickoff first.',
    );
    await startKickoff(store, NOW);
    await expect(answerKickoffQuestion(store, { step: 3, answer: 'x', now: NOW })).rejects.toThrow(
      'That kickoff step has no question.',
    );
    await expect(answerKickoffQuestion(store, { step: 99, answer: 'x', now: NOW })).rejects.toThrow(
      'That kickoff step has no question.',
    );
    await expect(planTodayKickoff(freshStore(), { now: NOW })).rejects.toThrow('Start the kickoff first.');
  });

  it('resumes the same conversation after scheduling the kickoff for later', async () => {
    const store = freshStore();
    const started = await startKickoff(store, NOW);
    await answerKickoffQuestion(store, { step: 1, answer: 'Ship the calendar', now: NOW });
    const later = await scheduleKickoffLater(store, NOW);
    expect(later.kickoff).toMatchObject({ status: 'later', step: 2, threadId: started.thread.id, kickoffBlockId: later.block.id });
    const resumed = await startKickoff(store, new Date(NOW.getTime() + 60_000));
    expect(resumed.kickoff).toMatchObject({
      status: 'in_progress',
      step: 2,
      threadId: started.thread.id,
      kickoffBlockId: later.block.id,
      answers: { seasonFocus: 'Ship the calendar' },
    });
    expect(resumed.thread.id).toBe(started.thread.id);
    expect(resumed.messages).toHaveLength(4);
    expect(await store.coachThreads.list()).toHaveLength(1);
    const laterAgain = await scheduleKickoffLater(store, NOW);
    expect(laterAgain.kickoff).toMatchObject({ status: 'later', kickoffBlockId: later.block.id });
    expect(laterAgain.block.id).toBe(later.block.id);
    await expect(answerKickoffQuestion(store, { step: 2, answer: 'Mornings', now: NOW })).rejects.toThrow(
      'Start the kickoff first.',
    );
  });

  it('plans the rest of today with an optional block for a task', async () => {
    const store = freshStore();
    const task = createTask({ title: 'Write spec', estimatedMinutes: 60, now: NOW });
    await store.tasks.save(task);
    await startKickoff(store, NOW);
    const withoutTask = await planTodayKickoff(store, { now: NOW });
    expect(withoutTask.block).toBeNull();
    expect(withoutTask.kickoff.step).toBe(4);
    expect(withoutTask.messages).toHaveLength(1);
    expect(withoutTask.messages[0]?.body).toContain('Daily Coach sync on weekdays at 17:30 for 15 minutes');
    expect(withoutTask.messages[0]?.body).toContain('Weekly Coach sync on Sunday at 20:00 for 30 minutes');

    const withTask = await planTodayKickoff(store, { scheduleTaskId: task.id, now: NOW });
    expect(withTask.block).toMatchObject({
      title: 'Write spec',
      taskId: task.id,
      type: 'task',
      startTime: timestampFor(TOMORROW, 9 * 60),
      endTime: timestampFor(TOMORROW, 10 * 60),
    });
    expect(withTask.messages[0]?.body).toBe('Held 2026-12-30 at 09:00 for “Write spec”.');
    expect(withTask.messages[1]?.body).toContain('let’s put your Coach syncs on the calendar');
    expect(await store.blocks.list()).toHaveLength(1);
  });
});

describe('kickoff syncs and completion', () => {
  it('schedules the kickoff for later as a 15-minute event block', async () => {
    const store = freshStore();
    const later = await scheduleKickoffLater(store, NOW);
    expect(later.kickoff).toMatchObject({ status: 'later', kickoffBlockId: later.block.id, step: 0 });
    expect(later.block).toMatchObject({
      title: 'Season kickoff',
      type: 'event',
      startTime: timestampFor(TOMORROW, 9 * 60),
      endTime: timestampFor(TOMORROW, 9 * 60 + 15),
    });
    expect(later.block.notes).toContain('Coaching kickoff');
    const again = await scheduleKickoffLater(store, new Date(NOW.getTime() + 60_000));
    expect(again.block.id).toBe(later.block.id);
    expect(await store.blocks.list()).toHaveLength(1);
    expect(kickoffCtaLabel(again.kickoff)).toBe('Continue kickoff');
  });

  it('completes the kickoff with Coach sync blocks, a summary message and a first assessment', async () => {
    const store = freshStore();
    await startKickoff(store, NOW);
    const completed = await completeKickoff(store, { now: NOW });
    expect(completed.kickoff).toMatchObject({
      status: 'completed',
      step: KICKOFF_STEPS.length - 1,
      completedAt: NOW.toISOString(),
    });
    expect(completed.blocks).toHaveLength(2);
    const daily = completed.blocks.find((block) => block.ritual === 'dailySync');
    const weekly = completed.blocks.find((block) => block.ritual === 'weeklySync');
    expect(daily).toMatchObject({
      title: 'Daily Coach sync',
      type: 'ritual',
      recurrence: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR',
      excludedFromFocusScore: true,
      startTime: timestampFor(TODAY, 17 * 60 + 30),
      endTime: timestampFor(TODAY, 17 * 60 + 45),
    });
    expect(weekly).toMatchObject({
      title: 'Weekly Coach sync',
      type: 'ritual',
      recurrence: 'FREQ=WEEKLY',
      excludedFromFocusScore: true,
      startTime: timestampFor('2027-01-03', 20 * 60),
      endTime: timestampFor('2027-01-03', 20 * 60 + 30),
    });
    expect(completed.messages).toHaveLength(1);
    expect(completed.messages[0]?.body).toContain('You’re set up.');
    expect(completed.messages[0]?.body).toContain(
      'Your Coach syncs are on the calendar: Daily Coach sync on weekdays at 17:30, 15 minutes and Weekly Coach sync on Sunday at 20:00, 30 minutes.',
    );
    expect(completed.messages[0]?.body).toContain('First Coach Read:');
    expect(completed.messages[0]?.suggestions).toEqual(["How's my week going?", 'What should I do first?', 'Prepare for tomorrow']);
    expect(completed.assessment).not.toBeNull();
    expect(await store.compassAssessments.list()).toHaveLength(1);
    expect(await store.blocks.list()).toHaveLength(2);
    expect(kickoffCtaLabel(completed.kickoff)).toBeNull();
    const syncs = await store.coachSyncs.list();
    expect(syncs.find((sync) => sync.id === 'daily')).toMatchObject({
      name: 'Daily Coach sync',
      enabled: true,
      time: '17:30',
      weekdays: [1, 2, 3, 4, 5],
    });
    expect(syncs.find((sync) => sync.id === 'weekly')).toMatchObject({
      name: 'Weekly Coach sync',
      enabled: true,
      time: '20:00',
      weekdays: [0],
    });

    const again = await completeKickoff(store, { now: new Date(NOW.getTime() + 60_000) });
    expect(again.kickoff).toEqual(completed.kickoff);
    expect(again.messages).toEqual([]);
    expect(again.blocks).toEqual([]);
    expect(again.assessment).toBeNull();
    expect(await store.blocks.list()).toHaveLength(2);
  });

  it('supports choosing syncs, completes a scheduled kickoff block and reuses the completed thread', async () => {
    const store = freshStore();
    const later = await scheduleKickoffLater(store, NOW);
    const started = await startKickoff(store, NOW);
    expect(started.kickoff.kickoffBlockId).toBe(later.block.id);
    const completed = await completeKickoff(store, { includeDailySync: false, now: NOW });
    expect(completed.blocks.map((block) => block.ritual)).toEqual(['weeklySync']);
    expect(completed.messages[0]?.body).toContain('Weekly Coach sync on Sunday at 20:00, 30 minutes');
    expect(completed.messages[0]?.body).not.toContain('Daily Coach sync');
    const scheduledBlock = await store.blocks.get(later.block.id);
    expect(scheduledBlock?.isCompleted).toBe(true);
    const syncs = await store.coachSyncs.list();
    expect(syncs.find((sync) => sync.id === 'daily')?.enabled).toBe(false);
    expect(syncs.find((sync) => sync.id === 'weekly')).toMatchObject({ enabled: true, time: '20:00', weekdays: [0] });

    const reopened = await startKickoff(store, NOW);
    expect(reopened.thread.id).toBe(started.thread.id);
    expect(reopened.kickoff.status).toBe('completed');
    expect(reopened.messages.map((message) => message.body)).toContain(completed.messages[0]?.body);
  });

  it('handles skipping both syncs and completing without a kickoff thread', async () => {
    const store = freshStore();
    await startKickoff(store, NOW);
    const none = await completeKickoff(store, { includeDailySync: false, includeWeeklySync: false, now: NOW });
    expect(none.blocks).toEqual([]);
    expect(none.messages[0]?.body).toContain('You can add Coach syncs any time in Coach settings.');
    expect(none.messages[0]?.body).toContain('First Coach Read:');
    expect((await store.coachSyncs.list()).every((sync) => !sync.enabled)).toBe(true);

    const bare = freshStore();
    const completedBare = await completeKickoff(bare, { now: NOW });
    expect(completedBare.kickoff.status).toBe('completed');
    expect(completedBare.messages).toEqual([]);
    expect(completedBare.assessment).not.toBeNull();
  });
});
