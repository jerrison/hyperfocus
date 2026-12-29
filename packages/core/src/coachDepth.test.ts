import { describe, expect, it } from 'vitest';
import {
  COACH_SUGGESTIONS,
  WEEKLY_REVIEW_CUTOFF_HOUR,
  answerSync,
  askCoach,
  effectiveSyncDayKey,
  ensureCoachSyncs,
  listReports,
  loadCoachContext,
  openAiCompatibleProvider,
  respondLocally,
  saveCoachSync,
  startSync,
  weeklyReviewCta,
} from './index';
import { createBlock } from './blockEditing';
import { dateKeySchema, journalAttachmentSchema, type SyncSession } from './domain';
import { createGoal, createTask } from './tasks';
import { saveCoachProviderSettings } from './settings';
import { MemoryStorageAdapter } from './storage';
import { createLocalStore } from './store';

const NOW = new Date(2026, 11, 29, 14, 0, 0);
const TOMORROW = '2026-12-30' as const;

function freshStore() {
  return createLocalStore(new MemoryStorageAdapter());
}

function photo(index: number) {
  return journalAttachmentSchema.parse({
    id: `photo-${index}`,
    kind: 'photo',
    dataUrl: `data:image/png;base64,AAAA${index}`,
    name: `photo-${index}.png`,
    mimeType: 'image/png',
    createdAt: NOW.toISOString(),
  });
}

describe('coach planning prompts', () => {
  it('adds Prepare for tomorrow and Plan next week to the suggestions', () => {
    expect(COACH_SUGGESTIONS.find((item) => item.id === 'tomorrow')).toEqual({
      id: 'tomorrow',
      title: 'Prepare for tomorrow',
      subtitle: 'Preview tomorrow and line up your first block',
      prompt: 'Prepare for tomorrow',
    });
    expect(COACH_SUGGESTIONS.find((item) => item.id === 'nextweek')).toEqual({
      id: 'nextweek',
      title: 'Plan next week',
      subtitle: 'Pick what matters next week',
      prompt: 'Plan next week',
    });
  });

  it('previews tomorrow and proposes a block for the first unscheduled task', async () => {
    const store = freshStore();
    await store.tasks.save(createTask({ title: 'Write spec', estimatedMinutes: 60, order: 0, now: NOW }));
    await store.tasks.save(
      createTask({ title: 'Draft outline', plannedFor: TOMORROW, plannedOrder: 0, order: 1, now: NOW }),
    );
    await store.blocks.save(
      createBlock({
        title: 'Standup',
        dateKey: dateKeySchema.parse(TOMORROW),
        startMinutes: 9 * 60,
        endMinutes: 10 * 60,
        type: 'event',
      }),
    );
    const ctx = await loadCoachContext(store, NOW);
    const reply = respondLocally(ctx, 'Prepare for tomorrow');
    expect(reply.intent).toBe('prepareTomorrow');
    expect(reply.body).toBe(
      'Tomorrow has 1 open block: 09:00 Standup. Planned tasks: “Draft outline”. Want me to hold a block for “Write spec”? Keep it or skip it.',
    );
    expect(reply.suggestions).toEqual(['Plan next week', 'What should I do first?', "How's my week going?"]);
    expect(reply.proposal).toMatchObject({
      kind: 'createBlock',
      title: 'Schedule “Write spec” on 2026-12-30',
      detail: "It has no block yet. I'll hold 10:00–11:00 on 2026-12-30 for it.",
      status: 'pending',
      payload: { dateKey: '2026-12-30', startMinutes: 600, durationMinutes: 60 },
    });
  });

  it('handles an empty tomorrow', async () => {
    const store = freshStore();
    const ctx = await loadCoachContext(store, NOW);
    const reply = respondLocally(ctx, 'Prepare for tomorrow');
    expect(reply.intent).toBe('prepareTomorrow');
    expect(reply.body).toBe('Tomorrow has no blocks yet. Tell me what’s on your plate and I’ll turn it into tasks.');
    expect(reply.proposal).toBeNull();
  });

  it('summarizes next week and proposes a block on the first day', async () => {
    const store = freshStore();
    const fitness = createGoal({ name: 'Fitness', kind: 'season', color: 'green', icon: 'heart', now: NOW });
    await store.goals.save(fitness);
    await store.tasks.save(createTask({ title: 'Plan workouts', goalId: fitness.id, estimatedMinutes: 30, now: NOW }));
    await store.blocks.save(
      createBlock({
        title: 'Gym',
        dateKey: dateKeySchema.parse('2027-01-05'),
        startMinutes: 10 * 60,
        endMinutes: 11 * 60,
        goalId: fitness.id,
      }),
    );
    const ctx = await loadCoachContext(store, NOW);
    const reply = respondLocally(ctx, 'Plan next week');
    expect(reply.intent).toBe('planNextWeek');
    expect(reply.body).toBe(
      'Next week (2027-01-04 to 2027-01-10) has 1 block planned. Most planned time goes to “Fitness”. “Fitness” needs attention (0% done). I can hold a block for “Plan workouts” — keep it or skip it.',
    );
    expect(reply.suggestions).toEqual(['Review my week', 'Prepare for tomorrow', 'What should I do first?']);
    expect(reply.proposal).toMatchObject({
      kind: 'createBlock',
      title: 'Schedule “Plan workouts” on 2027-01-04',
      payload: { dateKey: '2027-01-04', startMinutes: 540, durationMinutes: 30 },
    });

    const emptyCtx = await loadCoachContext(freshStore(), NOW);
    const empty = respondLocally(emptyCtx, 'Plan next week');
    expect(empty.body).toBe(
      'Next week (2027-01-04 to 2027-01-10) is open. Pick one thing that matters and give it a real block.',
    );
    expect(empty.proposal).toBeNull();
  });

  it('persists planning replies through askCoach locally', async () => {
    const store = freshStore();
    await store.tasks.save(createTask({ title: 'Write spec', estimatedMinutes: 60, now: NOW }));
    const result = await askCoach(store, { prompt: 'Prepare for tomorrow', now: NOW });
    expect(result.usedProvider).toBe(false);
    expect(result.reply.intent).toBe('prepareTomorrow');
    expect(result.coachMessage?.source).toBe('local');
    expect(result.coachMessage?.proposal?.kind).toBe('createBlock');
    expect(result.thread?.title).toBe('Prepare for tomorrow');
  });
});

describe('live coach provider', () => {
  async function configuredStore() {
    const store = freshStore();
    await store.goals.save(createGoal({ name: 'Writing', kind: 'season', color: 'blue', icon: 'pen', now: NOW }));
    await saveCoachProviderSettings(store, {
      mode: 'openai-compatible',
      baseUrl: 'https://provider.test/v1/',
      model: 'coach-model',
      apiKey: 'test-key',
    });
    return store;
  }

  it('calls an OpenAI-compatible endpoint and stores the LLM answer', async () => {
    const store = await configuredStore();
    const calls: { url: string; init: RequestInit }[] = [];
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init: init ?? {} });
      return new Response(JSON.stringify({ choices: [{ message: { content: 'From the model' } }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    const result = await askCoach(store, {
      prompt: "How's my week going?",
      now: NOW,
      fetchImpl,
    });
    expect(result.usedProvider).toBe(true);
    expect(result.reply.body).toBe('From the model');
    expect(result.coachMessage).toMatchObject({ body: 'From the model', source: 'llm', role: 'coach' });
    expect(result.userMessage).toMatchObject({ body: "How's my week going?", role: 'user' });
    expect(calls).toHaveLength(1);
    const call = calls[0];
    if (!call) throw new Error('expected fetch call');
    expect(call.url).toBe('https://provider.test/v1/chat/completions');
    expect(call.init.method).toBe('POST');
    const headers = call.init.headers as Record<string, string>;
    expect(headers['Content-Type']).toBe('application/json');
    expect(headers.Authorization).toBe('Bearer test-key');
    const body = JSON.parse(String(call.init.body)) as {
      model: string;
      temperature: number;
      messages: { role: string; content: unknown }[];
    };
    expect(body.model).toBe('coach-model');
    expect(body.temperature).toBe(0.4);
    expect(body.messages[0]?.role).toBe('system');
    expect(String(body.messages[0]?.content)).toContain('You are the Superfocus coach for Friend.');
    expect(body.messages[1]).toEqual({ role: 'user', content: "How's my week going?" });
  });

  it('sends up to four recent photos as image parts', async () => {
    const store = await configuredStore();
    const bodies: { messages: { role: string; content: unknown }[] }[] = [];
    const fetchImpl = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)) as { messages: { role: string; content: unknown }[] });
      return new Response(JSON.stringify({ choices: [{ message: { content: 'I see a whiteboard.' } }] }), {
        status: 200,
      });
    }) as typeof fetch;
    const attachments = [1, 2, 3, 4, 5].map(photo);
    const result = await askCoach(store, {
      prompt: 'What do you see in this photo?',
      attachments,
      now: NOW,
      fetchImpl,
    });
    expect(result.usedProvider).toBe(true);
    expect(result.coachMessage?.body).toBe('I see a whiteboard.');
    const user = bodies[0]?.messages.find((message) => message.role === 'user');
    expect(Array.isArray(user?.content)).toBe(true);
    const parts = user?.content as { type: string; text?: string; image_url?: { url: string } }[];
    expect(parts).toHaveLength(5);
    expect(parts[0]).toEqual({ type: 'text', text: 'What do you see in this photo?' });
    expect(parts.slice(1).map((part) => part.image_url?.url)).toEqual([
      'data:image/png;base64,AAAA1',
      'data:image/png;base64,AAAA2',
      'data:image/png;base64,AAAA3',
      'data:image/png;base64,AAAA4',
    ]);
    expect(parts.every((part) => part.type === 'image_url')).toBe(false);
    expect(parts.slice(1).every((part) => part.type === 'image_url')).toBe(true);
  });

  it('falls back to the local answer when the provider fails or returns an error', async () => {
    const store = await configuredStore();
    const offline = (async () => {
      throw new Error('network down');
    }) as unknown as typeof fetch;
    const failed = await askCoach(store, { prompt: "How's my week going?", now: NOW, fetchImpl: offline });
    expect(failed.usedProvider).toBe(false);
    expect(failed.coachMessage?.source).toBe('local');
    expect(failed.coachMessage?.body).toContain('Your provider couldn\'t be reached, so I answered locally.');
    expect(failed.reply.body).toBe(failed.coachMessage?.body);
    expect(failed.reply.body).toContain('No blocks are marked done this week yet.');

    const serverError = (async () => new Response('nope', { status: 500 })) as typeof fetch;
    const errored = await askCoach(store, { prompt: 'What should I do first?', now: NOW, fetchImpl: serverError });
    expect(errored.usedProvider).toBe(false);
    expect(errored.coachMessage?.body).toContain('Your provider couldn\'t be reached, so I answered locally.');

    await saveCoachProviderSettings(store, { baseUrl: 'ftp://provider.test', model: 'coach-model' });
    const invalid = await askCoach(store, { prompt: 'What should I do first?', now: NOW });
    expect(invalid.usedProvider).toBe(false);
    expect(invalid.coachMessage?.body).toContain('Your provider couldn\'t be reached, so I answered locally.');
  });

  it('keeps local mode local without calling fetch', async () => {
    const store = freshStore();
    let called = false;
    const fetchImpl = (async () => {
      called = true;
      return new Response('{}', { status: 200 });
    }) as typeof fetch;
    const result = await askCoach(store, { prompt: 'What should I do first?', now: NOW, fetchImpl });
    expect(result.usedProvider).toBe(false);
    expect(called).toBe(false);
    expect(result.coachMessage?.source).toBe('local');
  });

  it('validates provider settings directly', async () => {
    const settings = {
      mode: 'openai-compatible' as const,
      baseUrl: '',
      model: '',
      apiKey: '',
    };
    await expect(
      openAiCompatibleProvider.complete({ system: 's', messages: [], settings }),
    ).rejects.toThrow('Add an http(s) endpoint URL for your provider.');
    await expect(
      openAiCompatibleProvider.complete({
        system: 's',
        messages: [],
        settings: { ...settings, baseUrl: 'https://provider.test' },
      }),
    ).rejects.toThrow('Add a model name for your provider.');
    const empty = (async () =>
      new Response(JSON.stringify({ choices: [{ message: { content: '   ' } }] }), { status: 200 })) as typeof fetch;
    await expect(
      openAiCompatibleProvider.complete({
        system: 's',
        messages: [],
        settings: { ...settings, baseUrl: 'https://provider.test', model: 'm' },
        fetchImpl: empty,
      }),
    ).rejects.toThrow('Provider returned an empty answer.');
  });
});

describe('weekly review CTA', () => {
  it('shifts the effective day before 14:00', () => {
    expect(WEEKLY_REVIEW_CUTOFF_HOUR).toBe(14);
    expect(effectiveSyncDayKey(new Date(2026, 11, 28, 13, 59))).toBe('2026-12-27');
    expect(effectiveSyncDayKey(new Date(2026, 11, 28, 14, 0))).toBe('2026-12-28');
    expect(effectiveSyncDayKey(new Date(2026, 11, 28, 9, 0), 10)).toBe('2026-12-27');
    expect(effectiveSyncDayKey(new Date(2026, 11, 28, 10, 0), 10)).toBe('2026-12-28');
  });

  it('points to the most recent scheduled weekly sync day, respecting the cutoff and time', async () => {
    const store = freshStore();
    const syncs = await ensureCoachSyncs(store, NOW);
    const weekly = syncs.find((sync) => sync.id === 'weekly');
    if (!weekly) throw new Error('missing weekly sync');
    const sunday = await saveCoachSync(store, { ...weekly, enabled: true, weekdays: [0], time: '20:00' }, NOW);
    const mondayBeforeCutoff = new Date(2026, 11, 28, 10, 0);
    expect(weeklyReviewCta([sunday], [], mondayBeforeCutoff)).toEqual({
      date: '2026-12-27',
      syncId: weekly.id,
      label: 'Review week',
      detail: 'Your weekly review for 2026-12-27 is ready.',
    });

    const mondaySync = await saveCoachSync(store, { ...weekly, enabled: true, weekdays: [1], time: '20:00' }, NOW);
    expect(weeklyReviewCta([mondaySync], [], new Date(2026, 11, 28, 15, 0))).toBeNull();
    expect(weeklyReviewCta([mondaySync], [], new Date(2026, 11, 28, 20, 0))).toEqual({
      date: '2026-12-28',
      syncId: weekly.id,
      label: 'Review week',
      detail: 'Your weekly review for 2026-12-28 is ready.',
    });
    expect(weeklyReviewCta([mondaySync], [], new Date(2026, 11, 29, 10, 0))).toEqual({
      date: '2026-12-28',
      syncId: weekly.id,
      label: 'Review week',
      detail: 'Your weekly review for 2026-12-28 is ready.',
    });

    const sundaySync = await saveCoachSync(store, { ...weekly, enabled: true, weekdays: [0], time: '20:00' }, NOW);
    expect(weeklyReviewCta([sundaySync], [], new Date(2026, 11, 27, 13, 0))).toEqual({
      date: '2026-12-20',
      syncId: weekly.id,
      label: 'Review week',
      detail: 'Your weekly review for 2026-12-20 is ready.',
    });
  });

  it('hides the CTA when the weekly sync is disabled or already completed', async () => {
    const store = freshStore();
    const syncs = await ensureCoachSyncs(store, NOW);
    const weekly = syncs.find((sync) => sync.id === 'weekly');
    if (!weekly) throw new Error('missing weekly sync');
    const disabled = { ...weekly, enabled: false };
    expect(weeklyReviewCta([disabled], [], NOW)).toBeNull();
    expect(weeklyReviewCta([], [], NOW)).toBeNull();

    const sunday = await saveCoachSync(store, { ...weekly, enabled: true, weekdays: [0], time: '20:00' }, NOW);
    const monday = new Date(2026, 11, 28, 10, 0);
    const completed: SyncSession = {
      id: 'session-1' as SyncSession['id'],
      syncId: weekly.id,
      kind: 'weekly',
      date: '2026-12-27',
      status: 'completed',
      threadId: null,
      answers: [],
      summary: null,
      startedAt: NOW.toISOString(),
      completedAt: NOW.toISOString(),
    };
    expect(weeklyReviewCta([sunday], [completed], monday)).toBeNull();
    const todaySession: SyncSession = { ...completed, date: '2026-12-28' };
    expect(weeklyReviewCta([sunday], [todaySession], monday)).toBeNull();
    const inProgress: SyncSession = { ...completed, status: 'in_progress', completedAt: null };
    expect(weeklyReviewCta([sunday], [inProgress], monday)).not.toBeNull();
    const dailySession: SyncSession = { ...completed, kind: 'daily' };
    expect(weeklyReviewCta([sunday], [dailySession], monday)).not.toBeNull();
    const completedNextDay: SyncSession = { ...completed, date: '2026-12-28' };
    expect(weeklyReviewCta([sunday], [completedNextDay], new Date(2026, 11, 29, 10, 0))).toBeNull();
    expect(weeklyReviewCta([sunday], [completedNextDay], new Date(2026, 11, 29, 15, 0))).toBeNull();
  });

  it('creates a weekly report and notice when a weekly sync completes', async () => {
    const store = freshStore();
    const writing = createGoal({ name: 'Writing', kind: 'season', color: 'blue', icon: 'pen', now: NOW });
    await store.goals.save(writing);
    await store.blocks.save({
      ...createBlock({
        title: 'Deep work',
        dateKey: dateKeySchema.parse('2026-12-26'),
        startMinutes: 9 * 60,
        endMinutes: 10 * 60,
        goalId: writing.id,
      }),
      isCompleted: true,
    });
    await store.tasks.save(createTask({ title: 'Open task', now: NOW }));

    const saturday = new Date(2026, 11, 26, 14, 0);
    const started = await startSync(store, 'weekly', saturday);
    const first = await answerSync(store, started.session.id, 'Protected mornings', saturday);
    expect(first.completed).toBe(false);
    expect(await listReports(store)).toEqual([]);
    const second = await answerSync(store, started.session.id, 'Protect mornings', saturday);
    expect(second.completed).toBe(true);

    const reports = await listReports(store);
    expect(reports).toHaveLength(1);
    const report = reports[0];
    if (!report) throw new Error('expected weekly report');
    expect(report).toMatchObject({
      kind: 'weekly',
      title: 'Weekly report · 2026-12-26',
      source: 'coach',
      sourceLabel: 'Weekly sync',
      rawText:
        'How did this week go — what worked and what slipped? Protected mornings\nWhat will you change next week? Protect mornings',
    });
    expect(report.summary).toContain('You finished 1 of 1 blocks this week (100% follow-through).');
    expect(report.summary).toContain('Next week: Protect mornings.');
    expect(report.wentWell).toEqual([
      'You finished 1 of 1 blocks this week (100% follow-through).',
      'What worked: Protected mornings',
    ]);
    expect(report.notWell).toEqual(['1 open task is still waiting.']);
    expect(report.recommendations).toEqual([
      'Next week: Protect mornings.',
      'Protect time for “Writing”.',
    ]);
    const notices = await store.notices.list();
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({
      type: 'weekly_report',
      title: 'Weekly report ready',
      reportId: report.id,
      route: `/coach?report=${report.id}`,
    });
  });
});
