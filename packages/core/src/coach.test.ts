import { describe, expect, it, vi } from 'vitest';
import {
  COACH_MEMORY_QUESTIONS,
  addCoachMemory,
  answerSync,
  appendCoachMessage,
  applyCoachProposal,
  askCoach,
  coachUnderstanding,
  computeCoachRead,
  computeDailyPlan,
  computeWeeklySummary,
  createCoachSync,
  createCoachThread,
  deleteCoachMemory,
  deleteCoachThread,
  ensureCoachSyncs,
  getCoachMessages,
  listCoachMemory,
  listCoachThreads,
  loadCoachContext,
  openAiCompatibleProvider,
  respondLocally,
  saveCoachSync,
  startSync,
  syncDue,
  syncPromptDue,
  updateCoachMemory,
} from './coach';
import { createGoal, createTask } from './tasks';
import { seedSampleData } from './seed';
import { saveCoachProviderSettings, saveProfileSettings, saveTimeSettings } from './settings';
import { MemoryStorageAdapter } from './storage';
import { createLocalStore } from './store';

const NOW = new Date(2026, 11, 26, 14, 0, 0);

async function seeded() {
  const store = createLocalStore(new MemoryStorageAdapter());
  await seedSampleData(store, '2026-12-26', NOW);
  return store;
}

describe('coach memory', () => {
  it('adds, updates, deletes and measures memory understanding', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    expect(coachUnderstanding(await listCoachMemory(store)).percent).toBe(0);
    const entry = await addCoachMemory(store, { text: 'I focus best in the morning', questionKey: 'focusTime', source: 'answer', now: NOW });
    expect(entry.kind).toBe('fact');
    const updated = await addCoachMemory(store, { text: 'I focus best before lunch', questionKey: 'focusTime', source: 'answer', now: NOW });
    expect(updated.id).toBe(entry.id);
    expect(updated.text).toBe('I focus best before lunch');
    expect(updated.updatedAt).toBe(NOW.toISOString());
    const memory = await listCoachMemory(store);
    expect(memory).toHaveLength(1);
    const understanding = coachUnderstanding(memory);
    expect(understanding.answered).toBe(1);
    expect(understanding.total).toBe(COACH_MEMORY_QUESTIONS.length);
    expect(understanding.percent).toBe(Math.round((1 / COACH_MEMORY_QUESTIONS.length) * 100));
    expect(understanding.remaining.some((question) => question.key === 'focusTime')).toBe(false);

    await updateCoachMemory(store, entry.id, 'Mornings are best', NOW);
    expect((await listCoachMemory(store))[0]?.text).toBe('Mornings are best');
    await deleteCoachMemory(store, entry.id);
    expect(await listCoachMemory(store)).toEqual([]);
  });
});

describe('coach threads and messages', () => {
  it('creates threads, appends messages, titles them and deletes them', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    const thread = await createCoachThread(store, { now: NOW });
    expect(thread.title).toBe('New conversation');
    await appendCoachMessage(store, { threadId: thread.id, role: 'user', body: 'How is my week going?', now: NOW });
    const updated = (await store.coachThreads.get(thread.id)) ?? null;
    expect(updated?.title).toBe('How is my week going?');
    await appendCoachMessage(store, { threadId: thread.id, role: 'coach', body: 'Looking good.', now: new Date(NOW.getTime() + 1000) });
    expect((await getCoachMessages(store, thread.id)).map((message) => message.role)).toEqual(['user', 'coach']);
    expect(await listCoachThreads(store)).toHaveLength(1);
    await deleteCoachThread(store, thread.id);
    expect(await listCoachThreads(store)).toEqual([]);
    expect(await store.coachMessages.list()).toEqual([]);
  });
});

describe('local rule-based coach', () => {
  it('answers the weekly question from the seeded data', async () => {
    const store = await seeded();
    const ctx = await loadCoachContext(store, NOW);
    const reply = respondLocally(ctx, "How's my week going?");
    expect(reply.intent).toBe('weeklySummary');
    expect(reply.body).toContain('blocks this week');
    const summary = computeWeeklySummary(ctx);
    expect(summary.totalBlocks).toBeGreaterThan(0);
    expect(summary.text).toBe(reply.body);
  });

  it('suggests what to do first and uses coach memory', async () => {
    const store = await seeded();
    await addCoachMemory(store, { text: 'Early morning', questionKey: 'focusTime', source: 'answer', now: NOW });
    const ctx = await loadCoachContext(store, NOW);
    const plan = computeDailyPlan(ctx);
    expect(plan.nextUp).not.toBeNull();
    const reply = respondLocally(ctx, 'What should I do first?');
    expect(reply.intent).toBe('nextUp');
    expect(reply.body).toContain(plan.nextUp?.title ?? '');
    expect(reply.body).toContain('early morning');
  });

  it('proposes a change and applies it to the store', async () => {
    const store = await seeded();
    const ctx = await loadCoachContext(store, NOW);
    const reply = respondLocally(ctx, 'Tell me what to change');
    expect(reply.intent).toBe('proposeChange');
    expect(reply.proposal).not.toBeNull();
    const proposal = reply.proposal;
    if (!proposal) throw new Error('expected proposal');
    const result = await applyCoachProposal(store, proposal, NOW);
    expect(result.applied).toBe(true);
    if (proposal.kind === 'moveBlock') {
      const block = await store.blocks.get(result.blockId as never);
      expect(block?.startTime).toContain('2026-12-27');
    }
    const second = await applyCoachProposal(store, { ...proposal, status: 'kept' }, NOW);
    expect(second.applied).toBe(false);
  });

  it('creates a task proposal and applies it', async () => {
    const store = await seeded();
    const ctx = await loadCoachContext(store, NOW);
    const reply = respondLocally(ctx, 'Add task Call the dentist');
    expect(reply.proposal?.kind).toBe('createTask');
    if (!reply.proposal) throw new Error('expected proposal');
    await applyCoachProposal(store, reply.proposal, NOW);
    const tasks = await store.tasks.list();
    expect(tasks.some((task) => task.title === 'Call the dentist')).toBe(true);
  });

  it('remembers facts from chat and lists memory', async () => {
    const store = await seeded();
    const result = await askCoach(store, { prompt: 'Remember that I focus best in the morning', now: NOW });
    expect(result.reply.intent).toBe('remember');
    expect(result.coachMessage?.body).toContain('I focus best in the morning');
    const memory = await listCoachMemory(store);
    expect(memory[0]?.text).toBe('I focus best in the morning');
    expect(memory[0]?.source).toBe('chat');
    const ctx = await loadCoachContext(store, NOW);
    const listReply = respondLocally(ctx, 'What do you know about me?');
    expect(listReply.body).toContain('I focus best in the morning');
  });

  it('routes daily and weekly sync intents to actions without appending a coach message', async () => {
    const store = await seeded();
    const daily = await askCoach(store, { prompt: 'Plan my day', now: NOW });
    expect(daily.reply.action).toBe('startDailySync');
    expect(daily.coachMessage).toBeNull();
    const weekly = await askCoach(store, { prompt: 'Review my week', now: NOW });
    expect(weekly.reply.action).toBe('startWeeklySync');
    expect(weekly.coachMessage).toBeNull();
    const loops = await askCoach(store, { prompt: 'Set up a loop', now: NOW });
    expect(loops.reply.action).toBe('openLoops');
    expect(loops.coachMessage?.body).toContain('Toolkit');
  });

  it('uses the configured LLM provider and falls back locally on failure', async () => {
    const store = await seeded();
    await saveCoachProviderSettings(store, {
      mode: 'openai-compatible',
      baseUrl: 'https://llm.example.test/v1',
      model: 'local-model',
      apiKey: 'local-demo-token',
    });
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({ choices: [{ message: { content: 'Provider answer' } }] }),
    })) as unknown as typeof fetch;
    const ok = await askCoach(store, { prompt: 'What should I do first?', now: NOW, fetchImpl: fetchMock });
    expect(ok.usedProvider).toBe(true);
    expect(ok.coachMessage?.source).toBe('llm');
    expect(ok.coachMessage?.body).toBe('Provider answer');
    const call = (fetchMock as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(call[0]).toBe('https://llm.example.test/v1/chat/completions');
    expect((call[1].headers as Record<string, string>).Authorization).toBe('Bearer local-demo-token');
    const body = JSON.parse(String(call[1].body)) as { model: string; messages: { role: string; content: string }[] };
    expect(body.model).toBe('local-model');
    expect(body.messages[0]?.role).toBe('system');
    expect(body.messages[0]?.content).toContain('Active season');

    const failing = vi.fn(async () => ({ ok: false, status: 500, json: async () => ({}) })) as unknown as typeof fetch;
    const fallback = await askCoach(store, { prompt: "How's my week going?", now: NOW, fetchImpl: failing });
    expect(fallback.usedProvider).toBe(false);
    expect(fallback.coachMessage?.source).toBe('local');
    expect(fallback.coachMessage?.body).toContain("couldn't be reached");
    expect(fallback.coachMessage?.body).toContain('blocks this week');
  });

  it('keeps the local coach working with no provider configured', async () => {
    const store = await seeded();
    const result = await askCoach(store, { prompt: 'Hello', now: NOW });
    expect(result.usedProvider).toBe(false);
    expect(result.reply.intent).toBe('greeting');
    expect(result.coachMessage?.body).toContain('Good afternoon');
  });
});

describe('coach read', () => {
  it('classifies the season goals and focus score', async () => {
    const store = await seeded();
    const ctx = await loadCoachContext(store, NOW);
    const read = computeCoachRead(ctx);
    expect(read.goalLines).toHaveLength(4);
    expect(['on_track', 'needs_some_adjustments', 'needs_major_adjustments']).toContain(read.status);
    expect(read.label.length).toBeGreaterThan(0);
    expect(read.summary.length).toBeGreaterThan(0);
    expect(read.focusScore).toBeGreaterThanOrEqual(0);
  });
});

describe('coach syncs', () => {
  it('ensures built-in syncs and supports custom syncs', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    const syncs = await ensureCoachSyncs(store, NOW);
    expect(syncs.map((sync) => sync.id)).toEqual(['daily', 'weekly']);
    expect(syncs[0]?.builtIn).toBe(true);
    const custom = await createCoachSync(store, { kind: 'daily', name: 'Evening wrap', time: '18:00', instructions: 'Wrap up' }, NOW);
    expect(custom.builtIn).toBe(false);
    const all = await ensureCoachSyncs(store, NOW);
    expect(all).toHaveLength(3);
    await saveCoachSync(store, { ...custom, enabled: false }, NOW);
    expect((await ensureCoachSyncs(store, NOW)).find((sync) => sync.id === custom.id)?.enabled).toBe(false);
  });

  it('runs a daily sync through two questions and completes it', async () => {
    const store = await seeded();
    expect(await syncDue(store, 'daily', '2026-12-26')).toBe(true);
    const started = await startSync(store, 'daily', NOW);
    expect(started.session.status).toBe('in_progress');
    expect(started.messages[0]?.body).toContain('Ready for our sync?');
    expect(started.messages[0]?.body).toContain("What's one thing you want to finish today?");
    expect(await syncDue(store, 'daily', '2026-12-26')).toBe(false);

    const first = await answerSync(store, started.session.id, 'Finish the backtest', NOW);
    expect(first.completed).toBe(false);
    expect(first.messages[1]?.body).toContain('What might get in the way today?');
    const second = await answerSync(store, started.session.id, 'Slack pings', NOW);
    expect(second.completed).toBe(true);
    expect(second.session.status).toBe('completed');
    expect(second.session.summary).toContain('Finish the backtest');
    expect(second.session.summary).toContain('Slack pings');
    expect(await syncDue(store, 'daily', '2026-12-26')).toBe(false);
    const sessions = await store.syncSessions.list();
    expect(sessions.filter((session) => session.status === 'completed')).toHaveLength(1);
  });

  it('runs a weekly sync and pauses prompts when disabled', async () => {
    const store = await seeded();
    const started = await startSync(store, 'weekly', NOW);
    expect(started.messages[0]?.body).toContain('How did this week go');
    const first = await answerSync(store, started.session.id, 'Shipped the calendar', NOW);
    expect(first.completed).toBe(false);
    const second = await answerSync(store, started.session.id, 'Protect mornings', NOW);
    expect(second.completed).toBe(true);
    expect(second.session.summary).toContain('Next week: Protect mornings');

    const syncs = await ensureCoachSyncs(store, NOW);
    const daily = syncs.find((sync) => sync.id === 'daily');
    if (daily) await saveCoachSync(store, { ...daily, enabled: false }, NOW);
    expect(await syncDue(store, 'daily', '2026-12-27')).toBe(false);
  });

  it('greets with the profile name', async () => {
    const store = await seeded();
    await saveProfileSettings(store, { displayName: 'Sam' });
    const ctx = await loadCoachContext(store, NOW);
    expect(respondLocally(ctx, 'hello').body).toContain('Sam');
  });

  it('creates tasks and goals for the context', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    const goal = createGoal({ name: 'Inbox', kind: 'inbox', color: 'gray', icon: 'inbox', now: NOW });
    await store.goals.save(goal);
    await store.tasks.save(createTask({ title: 'One open task', goalId: goal.id, now: NOW }));
    const ctx = await loadCoachContext(store, NOW);
    expect(computeDailyPlan(ctx).openTasks).toHaveLength(1);
    expect(computeDailyPlan(ctx).nextUp?.title).toBe('One open task');
  });

  it('keeps memory and proposals when the provider answers', async () => {
    const store = await seeded();
    await saveCoachProviderSettings(store, {
      mode: 'openai-compatible',
      baseUrl: 'https://llm.example.test/v1',
      model: 'local-model',
      apiKey: 'local-demo-token',
    });
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({ choices: [{ message: { content: 'Provider answer' } }] }),
    })) as unknown as typeof fetch;
    const remembered = await askCoach(store, { prompt: 'Remember that I focus best in the morning', now: NOW, fetchImpl: fetchMock });
    expect(remembered.usedProvider).toBe(true);
    expect((await listCoachMemory(store))[0]?.text).toBe('I focus best in the morning');
    const proposed = await askCoach(store, { prompt: 'Add task Call the dentist', now: NOW, fetchImpl: fetchMock });
    expect(proposed.usedProvider).toBe(true);
    expect(proposed.coachMessage?.proposal?.kind).toBe('createTask');
    expect(proposed.reply.proposal?.kind).toBe('createTask');
  });

  it('does not leave a stray thread when a sync intent starts a sync', async () => {
    const store = await seeded();
    const daily = await askCoach(store, { prompt: 'Plan my day', now: NOW });
    expect(daily.thread).toBeNull();
    expect(daily.userMessage).toBeNull();
    expect(await store.coachThreads.list()).toEqual([]);
    const started = await startSync(store, 'daily', NOW);
    expect(await store.coachThreads.list()).toHaveLength(1);
    expect(started.thread.id).toBe((await store.coachThreads.list())[0]?.id);
  });

  it('deletes the sync session with its thread so a new sync can start', async () => {
    const store = await seeded();
    const started = await startSync(store, 'daily', NOW);
    await deleteCoachThread(store, started.thread.id);
    expect(await store.syncSessions.list()).toEqual([]);
    const again = await startSync(store, 'daily', NOW);
    expect(again.thread.id).not.toBe(started.thread.id);
    expect(await store.syncSessions.list()).toHaveLength(1);
  });

  it('applies a stored proposal only once even when clicked twice', async () => {
    const store = await seeded();
    const result = await askCoach(store, { prompt: 'Add task Call the dentist', now: NOW });
    const proposal = result.coachMessage?.proposal;
    if (!proposal) throw new Error('expected proposal');
    const first = await applyCoachProposal(store, proposal, NOW);
    const second = await applyCoachProposal(store, proposal, NOW);
    expect(first.applied).toBe(true);
    expect(second.applied).toBe(false);
    expect((await store.tasks.list()).filter((task) => task.title === 'Call the dentist')).toHaveLength(1);
  });

  it('prompts for syncs only on their scheduled days and times', async () => {
    const store = await seeded();
    const syncs = await ensureCoachSyncs(store, NOW);
    const sessions = await store.syncSessions.list();
    expect(syncPromptDue(syncs, sessions, new Date(2026, 11, 28, 7, 59))).toBeNull();
    expect(syncPromptDue(syncs, sessions, new Date(2026, 11, 28, 8, 0))?.id).toBe('daily');
    expect(syncPromptDue(syncs, sessions, new Date(2026, 11, 26, 9, 0))).toBeNull();
    const weeklyOnly = syncs.filter((sync) => sync.kind === 'weekly');
    expect(syncPromptDue(weeklyOnly, sessions, new Date(2027, 0, 1, 16, 30))?.id).toBe('weekly');
    const doneDaily = [
      {
        id: crypto.randomUUID(),
        kind: 'daily' as const,
        syncId: 'daily',
        date: '2026-12-28',
        threadId: null,
        status: 'completed' as const,
        answers: [],
        summary: 'Done',
        startedAt: new Date(2026, 11, 28, 8, 0).toISOString(),
        completedAt: new Date(2026, 11, 28, 8, 5).toISOString(),
      },
    ];
    expect(syncPromptDue(syncs, doneDaily as never, new Date(2026, 11, 28, 9, 0))).toBeNull();
    const custom = await createCoachSync(store, { kind: 'daily', name: 'Evening check-in', time: '08:00', weekdays: [1] }, NOW);
    expect(syncPromptDue([custom], doneDaily as never, new Date(2026, 11, 28, 9, 0))?.id).toBe(custom.id);
  });

  it('uses a custom sync name and instructions in the conversation', async () => {
    const store = await seeded();
    const custom = await createCoachSync(
      store,
      { kind: 'daily', name: 'Evening check-in', time: '18:00', instructions: 'Wrap up the day.' },
      NOW,
    );
    const started = await startSync(store, 'daily', NOW, custom.id);
    expect(started.thread.title).toContain('Evening check-in');
    expect(started.messages[0]?.body).toContain('Ready for Evening check-in?');
    expect(started.messages[0]?.body).toContain('Wrap up the day.');
    expect(started.session.syncId).toBe(custom.id);
  });

  it('rejects answers to a completed sync', async () => {
    const store = await seeded();
    const started = await startSync(store, 'daily', NOW);
    await answerSync(store, started.session.id, 'One', NOW);
    await answerSync(store, started.session.id, 'Two', NOW);
    await expect(answerSync(store, started.session.id, 'Three', NOW)).rejects.toThrow('already complete');
  });

  it('aborts a provider request that hangs', async () => {
    const hangingFetch = vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        }),
    ) as unknown as typeof fetch;
    await expect(
      openAiCompatibleProvider.complete({
        system: 's',
        messages: [{ role: 'user', content: 'hi' }],
        settings: { mode: 'openai-compatible', baseUrl: 'https://llm.example.test/v1', model: 'm', apiKey: '' },
        fetchImpl: hangingFetch,
        timeoutMs: 5,
      }),
    ).rejects.toThrow('aborted');
  });

  it('uses the week start preference for weekly summaries', async () => {
    const store = await seeded();
    await store.blocks.save({
      id: crypto.randomUUID() as never,
      title: 'Sunday planning',
      notes: '',
      type: 'task',
      startTime: new Date(2026, 11, 27, 10, 0, 0).toISOString(),
      endTime: new Date(2026, 11, 27, 11, 0, 0).toISOString(),
      goalId: null,
      taskId: null,
      isCompleted: true,
      isAllDay: false,
      ritual: null,
      recurrence: null,
      recurrenceExceptions: [],
      excludedFromFocusScore: false,
      energyRating: null,
      reflection: null,
      source: 'local',
      externalId: null,
    });
    const mondayCtx = await loadCoachContext(store, NOW);
    expect(mondayCtx.weekStartsOn).toBe('monday');
    const mondayTotal = computeWeeklySummary(mondayCtx).totalBlocks;
    await saveTimeSettings(store, { weekStartsOn: 'sunday' });
    const sundayCtx = await loadCoachContext(store, NOW);
    expect(sundayCtx.weekStartsOn).toBe('sunday');
    expect(computeWeeklySummary(sundayCtx).totalBlocks).toBe(mondayTotal - 1);
  });

  it('prefers an enabled custom sync when the built-in sync is paused', async () => {
    const store = await seeded();
    const syncs = await ensureCoachSyncs(store, NOW);
    const daily = syncs.find((sync) => sync.id === 'daily');
    if (!daily) throw new Error('expected daily sync');
    await saveCoachSync(store, { ...daily, enabled: false }, NOW);
    const custom = await createCoachSync(store, { kind: 'daily', name: 'Evening check-in', time: '18:00' }, NOW);
    const started = await startSync(store, 'daily', NOW);
    expect(started.thread.title).toContain('Evening check-in');
    expect(started.session.syncId).toBe(custom.id);
    await expect(startSync(store, 'daily', NOW, daily.id)).rejects.toThrow('paused');
  });

  it('serializes concurrent sync starts and proposal applies', async () => {
    const store = await seeded();
    const [first, second] = await Promise.all([startSync(store, 'daily', NOW), startSync(store, 'daily', NOW)]);
    expect(first.thread.id).toBe(second.thread.id);
    expect(await store.syncSessions.list()).toHaveLength(1);

    const result = await askCoach(store, { prompt: 'Add task Call the dentist', now: NOW });
    const proposal = result.coachMessage?.proposal;
    if (!proposal) throw new Error('expected proposal');
    const [a, b] = await Promise.all([applyCoachProposal(store, proposal, NOW), applyCoachProposal(store, proposal, NOW)]);
    expect([a.applied, b.applied].filter(Boolean)).toHaveLength(1);
    expect((await store.tasks.list()).filter((task) => task.title === 'Call the dentist')).toHaveLength(1);
  });

  it('does not let a legacy sync session suppress custom sync prompts', async () => {
    const store = await seeded();
    const custom = await createCoachSync(store, { kind: 'daily', name: 'Evening check-in', time: '08:00', weekdays: [1] }, NOW);
    const legacy = [
      {
        id: crypto.randomUUID(),
        kind: 'daily' as const,
        syncId: null,
        date: '2026-12-28',
        threadId: null,
        status: 'completed' as const,
        answers: [],
        summary: 'Done',
        startedAt: new Date(2026, 11, 28, 8, 0).toISOString(),
        completedAt: new Date(2026, 11, 28, 8, 5).toISOString(),
      },
    ];
    expect(syncPromptDue([custom], legacy as never, new Date(2026, 11, 28, 9, 0))?.id).toBe(custom.id);
  });
});
