import { createMemoryHistory } from '@tanstack/react-router';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MemoryStorageAdapter,
  createBlock,
  createCoachTarget,
  createGoal,
  createLocalStore,
  createTask,
  dateKeySchema,
  effectiveSyncDayKey,
  ensureCoachSyncs,
  fromDateKey,
  ingestReport,
  saveCoachProviderSettings,
  saveCoachSync,
  saveJournalTranscriptionSettings,
  toDateKey,
  type Block,
  type CoachKickoff,
  type CoachMessage,
  type CoachReport,
  type CoachSync,
  type CoachTarget,
  type CoachThread,
  type JournalEntry,
  type Notice,
  type Task,
} from '@superfocus/core';
import { App } from './App';
import { createAppRouter } from './router';
import { useUiStore } from './state/uiStore';
import { seedCompletedOnboarding } from './test/helpers';

function renderApp(storage = new MemoryStorageAdapter(), path = '/coach', options: { seed?: boolean } = {}) {
  if (options.seed !== false) seedCompletedOnboarding(storage, 'fresh');
  const router = createAppRouter({ history: createMemoryHistory({ initialEntries: [path] }) });
  render(<App router={router} storage={storage} environment={{ platform: 'darwin' }} />);
  return { storage, router };
}

async function list<T>(
  storage: MemoryStorageAdapter,
  collection:
    | 'coachThreads'
    | 'coachMessages'
    | 'coachReports'
    | 'coachTargets'
    | 'compassAssessments'
    | 'coachKickoff'
    | 'notices'
    | 'blocks'
    | 'tasks'
    | 'journalEntries'
    | 'coachSyncs'
    | 'syncSessions',
): Promise<T[]> {
  return (await storage.list(collection)) as unknown as T[];
}

async function sendMessage(text: string) {
  const input = screen.getByLabelText('Talk to your coach');
  fireEvent.change(input, { target: { value: text } });
  fireEvent.keyDown(input, { key: 'Enter' });
}

beforeEach(() => {
  useUiStore.setState({
    theme: 'light',
    view: 'day',
    currentDate: toDateKey(new Date()),
    settingsOpen: false,
    settingsTab: 'general',
    walkthroughActive: false,
    shortcutsHelpOpen: false,
    coachHandoff: null,
    selectedCoachThreadId: null,
    coachFocusNonce: 0,
    coachReportId: null,
    coachKickoffOpen: false,
    coachVoiceNonce: 0,
    toolkitSection: null,
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function seedWeeklySync(storage: MemoryStorageAdapter) {
  const store = createLocalStore(storage);
  const now = new Date();
  const syncs = await ensureCoachSyncs(store, now);
  const weekly = syncs.find((sync) => sync.id === 'weekly');
  if (!weekly) throw new Error('missing weekly sync');
  const effectiveKey = effectiveSyncDayKey(now);
  const weekday = fromDateKey(effectiveKey).getDay();
  await saveCoachSync(store, { ...weekly, enabled: true, weekdays: [weekday], time: '00:00' }, now);
  return { effectiveKey, weeklyId: weekly.id };
}

describe('coach planning prompts', () => {
  it('answers Prepare for tomorrow and Plan next week from suggestions', async () => {
    const { storage } = renderApp();
    await screen.findByRole('region', { name: 'Coach' });

    fireEvent.click(screen.getByRole('button', { name: /Prepare for tomorrow/ }));
    const conversation = await screen.findByRole('list', { name: 'Conversation' });
    expect(await within(conversation).findByText(/Tomorrow has no blocks yet/)).toBeInTheDocument();
    expect(within(conversation).getByText(/Tell me what’s on your plate/)).toBeInTheDocument();

    fireEvent.click(within(conversation).getByRole('button', { name: 'Plan next week' }));
    await waitFor(() => expect(within(conversation).getByText(/Next week \(/)).toBeInTheDocument());
    expect(within(conversation).getByText(/Pick one thing that matters/)).toBeInTheDocument();
    await waitFor(async () => {
      expect(await list<CoachThread>(storage, 'coachThreads')).toHaveLength(1);
    });
  });
});

describe('weekly review CTA and weekly reports', () => {
  it('shows Review week with the cutoff-aware date and completes a weekly sync into a report', async () => {
    const storage = new MemoryStorageAdapter();
    const { effectiveKey } = await seedWeeklySync(storage);
    renderApp(storage);
    await screen.findByRole('region', { name: 'Coach' });

    const cta = await screen.findByTestId('weekly-review-cta');
    expect(within(cta).getByText(`Your weekly review for ${effectiveKey} is ready.`)).toBeInTheDocument();
    fireEvent.click(within(cta).getByRole('button', { name: 'Review week' }));

    expect(await screen.findByText(/Ready for our weekly sync\? How did this week go/)).toBeInTheDocument();
    await sendMessage('Protected mornings');
    expect(await screen.findByText(/What will you change next week\?/)).toBeInTheDocument();
    await sendMessage('Protect mornings');
    expect(await screen.findByText('Sync complete')).toBeInTheDocument();

    await waitFor(async () => {
      const reports = await list<CoachReport>(storage, 'coachReports');
      expect(reports).toHaveLength(1);
      expect(reports[0]).toMatchObject({ kind: 'weekly', sourceLabel: 'Weekly sync' });
      const notices = await list<Notice>(storage, 'notices');
      expect(notices.some((notice) => notice.type === 'weekly_report' && notice.reportId === reports[0]?.id)).toBe(true);
    });
    await waitFor(() => expect(screen.queryByTestId('weekly-review-cta')).not.toBeInTheDocument());
    const reportsRegion = await screen.findByRole('region', { name: 'Reports' });
    fireEvent.click(await within(reportsRegion).findByRole('button', { name: /Weekly report ·/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Report' });
    expect(within(dialog).getByText(/No blocks are marked done this week yet/)).toBeInTheDocument();
    expect(within(dialog).getByText('What worked: Protected mornings')).toBeInTheDocument();
  });

  it('shows the Review week pill in the coach bar outside the coach page', async () => {
    const storage = new MemoryStorageAdapter();
    await seedWeeklySync(storage);
    const { router } = renderApp(storage, '/');
    await screen.findByRole('region', { name: 'Calendar' });

    const pill = await screen.findByTestId('weekly-review-cta-bar');
    fireEvent.click(pill);
    expect(await screen.findByRole('region', { name: 'Coach' })).toBeInTheDocument();
    expect(await screen.findByText(/Ready for our weekly sync\? How did this week go/)).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/coach');
  });
});

describe('reports UI', () => {
  it('explains unavailable connectors and creates a writing report', async () => {
    const storage = new MemoryStorageAdapter();
    const store = createLocalStore(storage);
    await createCoachTarget(store, { label: 'Lead with the ask', source: 'writing_report' });
    renderApp(storage);
    await screen.findByRole('region', { name: 'Coach' });

    fireEvent.click(screen.getByRole('button', { name: 'New report' }));
    const dialog = await screen.findByRole('dialog', { name: 'New report' });
    fireEvent.change(within(dialog).getByLabelText('Report source'), { target: { value: 'fathom' } });
    const unavailable = await within(dialog).findByTestId('report-provider-unavailable');
    expect(unavailable).toHaveTextContent("Fathom isn't connected yet. Connect it in Integrations (GTD-329), or paste a transcript to get a report now.");
    expect(within(dialog).getByRole('button', { name: 'Create report' })).toBeDisabled();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Writing' }));
    fireEvent.change(within(dialog).getByLabelText('Report source'), { target: { value: 'slack' } });
    expect(await within(dialog).findByTestId('report-provider-unavailable')).toHaveTextContent(
      "Slack isn't connected yet. Connect it in Integrations (GTD-329), or paste a document to get a report now.",
    );
    fireEvent.change(within(dialog).getByLabelText('Report source'), { target: { value: 'paste' } });
    fireEvent.change(within(dialog).getByLabelText('Report title'), { target: { value: 'Launch note' } });
    fireEvent.change(within(dialog).getByLabelText('Document'), {
      target: { value: 'Can you review the launch plan by Friday? I think we maybe just need one more pass. It was reviewed by the team.' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create report' }));

    const reportDialog = await screen.findByRole('dialog', { name: 'Report' });
    expect(within(reportDialog).getByRole('heading', { name: 'Launch note' })).toBeInTheDocument();
    expect(within(reportDialog).getByText(/hedges/)).toBeInTheDocument();
    const grades = within(reportDialog).getByTestId('report-target-grades');
    expect(within(grades).getByText('Lead with the ask')).toBeInTheDocument();
    expect(within(grades).getByText('5')).toBeInTheDocument();
    fireEvent.click(within(reportDialog).getByRole('button', { name: 'Close report' }));

    await waitFor(async () => {
      const reports = await list<CoachReport>(storage, 'coachReports');
      expect(reports).toHaveLength(1);
      expect(reports[0]).toMatchObject({ kind: 'writing', title: 'Launch note' });
      const notices = await list<Notice>(storage, 'notices');
      expect(notices.some((notice) => notice.type === 'writing_report' && notice.reportId === reports[0]?.id)).toBe(true);
    });
  });

  it('ingests a meeting transcript and turns an action item into a task', async () => {
    const storage = new MemoryStorageAdapter();
    renderApp(storage);
    await screen.findByRole('region', { name: 'Coach' });

    fireEvent.click(screen.getByRole('button', { name: 'New report' }));
    const dialog = await screen.findByRole('dialog', { name: 'New report' });
    fireEvent.change(within(dialog).getByLabelText('Transcript'), {
      target: {
        value: "Alice: Great call. We decided to launch Friday.\nBob: I'll draft the release notes by Wednesday.\nAlice: The docs are blocked on the API.",
      },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create report' }));

    const reportDialog = await screen.findByRole('dialog', { name: 'Report' });
    expect(within(reportDialog).getByText('2 speakers, 3 turns, 1 action item, 1 decision.')).toBeInTheDocument();
    const actionItems = within(reportDialog).getByTestId('report-action-items');
    fireEvent.click(within(actionItems).getByRole('button', { name: /Add “I'll draft the release notes by Wednesday\.” as a task/ }));
    expect(await within(actionItems).findByText('Added to tasks')).toBeInTheDocument();
    await waitFor(async () => {
      const tasks = await list<Task>(storage, 'tasks');
      expect(tasks.map((task) => task.title)).toContain("I'll draft the release notes by Wednesday.");
      const reports = await list<CoachReport>(storage, 'coachReports');
      expect(reports[0]?.actionItems.find((item) => item.text.includes('draft the release notes'))?.taskId).toBeTruthy();
    });
    expect(await screen.findByText(/Added “I'll draft the release notes by Wednesday\.” to your tasks/)).toBeInTheDocument();
  });

  it('creates a coaching loop from a report and archives it from the sidebar', async () => {
    const { storage } = renderApp();
    await screen.findByRole('region', { name: 'Coach' });

    fireEvent.click(screen.getByRole('button', { name: 'New report' }));
    const dialog = await screen.findByRole('dialog', { name: 'New report' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Writing' }));
    fireEvent.change(within(dialog).getByLabelText('Report title'), { target: { value: 'Launch note' } });
    fireEvent.change(within(dialog).getByLabelText('Document'), {
      target: { value: 'Can you review the launch plan by Friday? I think we maybe just need one more pass.' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create report' }));

    const reportDialog = await screen.findByRole('dialog', { name: 'Report' });
    fireEvent.click(within(reportDialog).getByRole('button', { name: 'Make this my coaching loop' }));
    const loopDialog = await screen.findByRole('dialog', { name: 'New coaching loop' });
    expect(within(loopDialog).getByLabelText('Coaching loop source')).toHaveValue('writing_report');
    fireEvent.change(within(loopDialog).getByLabelText('What to work on'), { target: { value: 'Lead with the ask' } });
    fireEvent.change(within(loopDialog).getByLabelText('What counts as doing it'), {
      target: { value: 'Put the ask in the first two sentences' },
    });
    fireEvent.click(within(loopDialog).getByRole('button', { name: 'Start coaching loop' }));

    expect(await screen.findByText('Coaching loop started')).toBeInTheDocument();
    await waitFor(() => {
      const grades = within(reportDialog).getByTestId('report-target-grades');
      expect(within(grades).getByText('Lead with the ask')).toBeInTheDocument();
      expect(within(grades).getByText('5')).toBeInTheDocument();
    });
    fireEvent.click(within(reportDialog).getByRole('button', { name: 'Close report' }));

    const loops = screen.getByRole('region', { name: 'Coaching loops' });
    expect(await within(loops).findByText('Lead with the ask')).toBeInTheDocument();
    expect(within(loops).getByText('5.0 average over 1 writing report')).toBeInTheDocument();
    expect(within(loops).getByText('Put the ask in the first two sentences')).toBeInTheDocument();
    fireEvent.click(within(loops).getByRole('button', { name: 'Archive coaching loop Lead with the ask' }));
    expect(await screen.findByText('Coaching loop archived')).toBeInTheDocument();
    await waitFor(() => expect(within(loops).queryByText('Lead with the ask')).not.toBeInTheDocument());
    expect(within(loops).getByText(/No coaching loops yet/)).toBeInTheDocument();
    await waitFor(async () => {
      const targets = await list<CoachTarget>(storage, 'coachTargets');
      expect(targets[0]).toMatchObject({
        label: 'Lead with the ask',
        detail: 'Put the ask in the first two sentences',
        status: 'ended',
      });
    });
  });

  it('creates a coaching loop from the sidebar and validates the label', async () => {
    const { storage } = renderApp();
    await screen.findByRole('region', { name: 'Coach' });
    const loops = screen.getByRole('region', { name: 'Coaching loops' });
    fireEvent.click(within(loops).getByRole('button', { name: 'New coaching loop' }));
    const dialog = await screen.findByRole('dialog', { name: 'New coaching loop' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Start coaching loop' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Give your coaching loop something to work on.');
    fireEvent.change(within(dialog).getByLabelText('Coaching loop source'), { target: { value: 'meeting_report' } });
    fireEvent.change(within(dialog).getByLabelText('What to work on'), { target: { value: 'Ask more questions' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Start coaching loop' }));
    expect(await screen.findByText('Coaching loop started')).toBeInTheDocument();
    await waitFor(() => expect(within(loops).getByText('Ask more questions')).toBeInTheDocument());
    expect(within(loops).getByText('Not graded yet')).toBeInTheDocument();
    await waitFor(async () => {
      const targets = await list<CoachTarget>(storage, 'coachTargets');
      expect(targets[0]).toMatchObject({ label: 'Ask more questions', source: 'meeting_report', status: 'active' });
    });
  });

  it('shows report dates in the local timezone', async () => {
    const storage = new MemoryStorageAdapter();
    seedCompletedOnboarding(storage, 'fresh');
    const store = createLocalStore(storage);
    const now = new Date(2026, 11, 29, 23, 30);
    const { report } = await ingestReport(store, {
      kind: 'writing',
      title: 'Late note',
      text: 'Can you review the launch plan by Friday?',
      now,
    });
    expect(report.occurredAt.slice(0, 10)).not.toBe(toDateKey(now));
    renderApp(storage, '/coach', { seed: false });
    await screen.findByRole('region', { name: 'Coach' });
    fireEvent.click(await screen.findByRole('button', { name: /Late note/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Report' });
    expect(within(dialog).getByText(toDateKey(now))).toBeInTheDocument();
    expect(within(dialog).queryByText(report.occurredAt.slice(0, 10))).not.toBeInTheDocument();
  });
});

describe('compass UI', () => {
  it('shows energy insights, runs an assessment and settles recommendations', async () => {
    const storage = new MemoryStorageAdapter();
    const store = createLocalStore(storage);
    const now = new Date();
    const todayKey = toDateKey(now);
    const writing = createGoal({ name: 'Writing', kind: 'season', color: 'blue', icon: 'pen', order: 0, now });
    const health = createGoal({ name: 'Health', kind: 'support', color: 'green', icon: 'leaf', order: 1, now });
    await store.goals.save(writing);
    await store.goals.save(health);
    await store.tasks.save(createTask({ title: 'Book dentist', goalId: health.id, estimatedMinutes: 45, now }));
    await store.blocks.save({
      ...createBlock({
        title: 'Team review',
        dateKey: dateKeySchema.parse(todayKey),
        startMinutes: 10 * 60,
        endMinutes: 11 * 60,
        goalId: writing.id,
        type: 'event',
      }),
      energyRating: 'draining',
    });
    await store.blocks.save({
      ...createBlock({
        title: 'Deep work',
        dateKey: dateKeySchema.parse(todayKey),
        startMinutes: 9 * 60,
        endMinutes: 9 * 60 + 45,
        goalId: writing.id,
        isCompleted: true,
      }),
    });
    renderApp(storage);
    await screen.findByRole('region', { name: 'Coach' });

    const compassSection = await screen.findByRole('region', { name: 'Compass' });
    expect(await within(compassSection).findByText(/Drains your energy:/)).toBeInTheDocument();
    fireEvent.click(within(compassSection).getByRole('button', { name: 'Open Compass' }));

    const dialog = await screen.findByRole('dialog', { name: 'Compass' });
    expect(within(dialog).getByRole('heading', { name: 'Energy insights' })).toBeInTheDocument();
    expect(within(dialog).getByRole('list', { name: 'Drains your energy' })).toHaveTextContent('Team review');
    expect(within(dialog).getByRole('list', { name: 'Time distribution across goals' })).toHaveTextContent('Writing');
    expect(within(dialog).queryByText('No Compass check-in yet.')).not.toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Run assessment' }));
    expect(await screen.findByText('Compass assessment ready')).toBeInTheDocument();
    const recommendations = await within(dialog).findByRole('list', { name: 'Compass recommendations' });
    const items = within(recommendations).getAllByRole('listitem');
    expect(items.length).toBeGreaterThanOrEqual(3);

    const scheduleItem = items.find((item) => item.textContent?.includes('Schedule “Book dentist”')) as HTMLElement;
    fireEvent.click(within(scheduleItem).getByRole('button', { name: 'Apply' }));
    expect(await within(scheduleItem).findByText(/Scheduled “Book dentist”/)).toBeInTheDocument();

    const resetItem = items.find((item) => item.textContent?.includes('Add a reset after “Team review”')) as HTMLElement;
    fireEvent.click(within(resetItem).getByRole('button', { name: 'Dismiss' }));
    expect(await within(resetItem).findByText('Dismissed')).toBeInTheDocument();

    const reflectionItem = items.find((item) => item.textContent?.includes('Capture a reflection')) as HTMLElement;
    fireEvent.change(within(reflectionItem).getByLabelText(/Reflection answer for/), {
      target: { value: 'Mornings felt great.' },
    });
    fireEvent.click(within(reflectionItem).getByRole('button', { name: 'Save reflection' }));
    expect(await within(reflectionItem).findByText(/Applied · Mornings felt great\./)).toBeInTheDocument();
    expect(await screen.findByText('Reflection saved to your Journal.')).toBeInTheDocument();

    await waitFor(async () => {
      const blocks = await list<Block>(storage, 'blocks');
      expect(blocks.some((block) => block.title === 'Book dentist' && block.taskId)).toBe(true);
      const entries = await list<JournalEntry>(storage, 'journalEntries');
      expect(entries.some((entry) => entry.body === 'Mornings felt great.')).toBe(true);
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close Compass' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Compass' })).not.toBeInTheDocument());
  });
});

describe('coaching kickoff UI', () => {
  it('runs the kickoff conversation from the top bar and creates sync blocks', async () => {
    const storage = new MemoryStorageAdapter();
    renderApp(storage, '/');
    await screen.findByRole('region', { name: 'Calendar' });

    fireEvent.click(screen.getByRole('button', { name: 'Kick off your Season' }));
    const dialog = await screen.findByRole('dialog', { name: 'Season kickoff' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Start kickoff' }));

    expect(await within(dialog).findByText('What matters most to you this season?')).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText('Season focus'), { target: { value: 'Ship the calendar' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Continue' }));

    expect(await within(dialog).findByText('When do you focus best?')).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText('Focus time'), { target: { value: 'Early mornings' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Continue' }));

    expect(await within(dialog).findByText(/Let’s plan the rest of today/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Continue' }));

    expect(await within(dialog).findByText(/Daily Coach sync on weekdays at 17:30/)).toBeInTheDocument();
    expect(within(dialog).getByLabelText('Daily Coach sync')).toBeChecked();
    expect(within(dialog).getByLabelText('Weekly Coach sync')).toBeChecked();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Finish kickoff' }));

    expect(await screen.findByText('Kickoff complete')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Season kickoff' })).not.toBeInTheDocument());
    await waitFor(async () => {
      const kickoff = (await storage.get('coachKickoff', 'kickoff')) as CoachKickoff;
      expect(kickoff).toMatchObject({ status: 'completed', answers: { seasonFocus: 'Ship the calendar', focusTime: 'Early mornings' } });
      const blocks = await list<Block>(storage, 'blocks');
      expect(blocks.map((block) => block.title)).toEqual(expect.arrayContaining(['Daily Coach sync', 'Weekly Coach sync']));
      const threads = await list<CoachThread>(storage, 'coachThreads');
      expect(threads[0]).toMatchObject({ title: 'Season kickoff', kind: 'kickoff' });
      const messages = await list<CoachMessage>(storage, 'coachMessages');
      expect(messages.some((message) => message.body.includes('You’re set up.'))).toBe(true);
      expect(await list(storage, 'compassAssessments')).toHaveLength(1);
    });
    expect(screen.queryByRole('button', { name: 'Kick off your Season' })).not.toBeInTheDocument();
  });

  it('schedules the kickoff for later and resumes it from the top bar', async () => {
    const storage = new MemoryStorageAdapter();
    renderApp(storage, '/');
    await screen.findByRole('region', { name: 'Calendar' });

    fireEvent.click(screen.getByRole('button', { name: 'Kick off your Season' }));
    const dialog = await screen.findByRole('dialog', { name: 'Season kickoff' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Later' }));
    expect(await screen.findByText('Kickoff scheduled for tomorrow')).toBeInTheDocument();

    expect(await screen.findByRole('button', { name: 'Continue kickoff' })).toBeInTheDocument();
    await waitFor(async () => {
      const blocks = await list<Block>(storage, 'blocks');
      expect(blocks.some((block) => block.title === 'Season kickoff' && block.type === 'event')).toBe(true);
    });

    fireEvent.click(screen.getByRole('button', { name: 'Continue kickoff' }));
    const resumed = await screen.findByRole('dialog', { name: 'Season kickoff' });
    expect(within(resumed).getByText(/scheduled the kickoff for later/)).toBeInTheDocument();
    fireEvent.click(within(resumed).getByRole('button', { name: 'Start kickoff' }));
    expect(await within(resumed).findByText('What matters most to you this season?')).toBeInTheDocument();
  });

  it('finishes the kickoff later and continues from where it left off', async () => {
    const storage = new MemoryStorageAdapter();
    renderApp(storage, '/');
    await screen.findByRole('region', { name: 'Calendar' });

    fireEvent.click(screen.getByRole('button', { name: 'Kick off your Season' }));
    const dialog = await screen.findByRole('dialog', { name: 'Season kickoff' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Start kickoff' }));
    expect(await within(dialog).findByText('What matters most to you this season?')).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText('Season focus'), { target: { value: 'Ship the calendar' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Continue' }));
    expect(await within(dialog).findByText('When do you focus best?')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Finish later' }));
    expect(await screen.findByText('Kickoff scheduled for tomorrow')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Season kickoff' })).not.toBeInTheDocument());

    fireEvent.click(await screen.findByRole('button', { name: 'Continue kickoff' }));
    const resumed = await screen.findByRole('dialog', { name: 'Season kickoff' });
    expect(within(resumed).getByText(/pick up where you left off/)).toBeInTheDocument();
    fireEvent.click(within(resumed).getByRole('button', { name: 'Continue kickoff' }));
    expect(await within(resumed).findByText('When do you focus best?')).toBeInTheDocument();
    fireEvent.change(within(resumed).getByLabelText('Focus time'), { target: { value: 'Early mornings' } });
    fireEvent.click(within(resumed).getByRole('button', { name: 'Continue' }));
    expect(await within(resumed).findByText(/Let’s plan the rest of today/)).toBeInTheDocument();
    fireEvent.click(within(resumed).getByRole('button', { name: /^(Skip blocking|Continue)$/ }));
    expect(await within(resumed).findByText(/Daily Coach sync on weekdays at 17:30/)).toBeInTheDocument();
    fireEvent.click(within(resumed).getByRole('button', { name: 'Finish kickoff' }));

    expect(await screen.findByText('Kickoff complete')).toBeInTheDocument();
    await waitFor(async () => {
      const kickoff = (await storage.get('coachKickoff', 'kickoff')) as CoachKickoff;
      expect(kickoff).toMatchObject({
        status: 'completed',
        answers: { seasonFocus: 'Ship the calendar', focusTime: 'Early mornings' },
      });
      const syncs = await list<CoachSync>(storage, 'coachSyncs');
      expect(syncs.find((sync) => sync.id === 'daily')).toMatchObject({
        enabled: true,
        time: '17:30',
        weekdays: [1, 2, 3, 4, 5],
      });
      expect(syncs.find((sync) => sync.id === 'weekly')).toMatchObject({
        enabled: true,
        time: '20:00',
        weekdays: [0],
      });
    });
  });
});

describe('coach voice, images and live provider', () => {
  it('attaches a photo and sends it with the message', async () => {
    const { storage } = renderApp();
    await screen.findByRole('region', { name: 'Coach' });

    const file = new File([new Uint8Array([137, 80, 78, 71])], 'whiteboard.png', { type: 'image/png' });
    fireEvent.change(screen.getByLabelText('Photo file'), { target: { files: [file] } });
    expect(await screen.findByAltText('whiteboard.png')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    const conversation = await screen.findByRole('list', { name: 'Conversation' });
    expect(await within(conversation).findByAltText('whiteboard.png')).toBeInTheDocument();
    expect(await within(conversation).findByText(/I can see the photo you shared/)).toBeInTheDocument();
    await waitFor(async () => {
      const messages = await list<CoachMessage>(storage, 'coachMessages');
      expect(messages.find((message) => message.role === 'user')?.attachments[0]).toMatchObject({
        kind: 'photo',
        name: 'whiteboard.png',
      });
    });
  });

  it('records a voice note and attaches it when dictation is not configured', async () => {
    class FakeMediaRecorder {
      static isTypeSupported = () => true;
      mimeType = 'audio/webm';
      state = 'inactive';
      ondataavailable: ((event: { data: Blob }) => void) | null = null;
      onstop: (() => void) | null = null;
      constructor(_stream: unknown) {}
      start() {
        this.state = 'recording';
      }
      stop() {
        this.state = 'inactive';
        this.ondataavailable?.({ data: new Blob(['voice'], { type: 'audio/webm' }) });
        this.onstop?.();
      }
    }
    vi.stubGlobal('MediaRecorder', FakeMediaRecorder);
    const stopTrack = vi.fn();
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: vi.fn(async () => ({ getTracks: () => [{ stop: stopTrack }] })) },
    });
    const { storage } = renderApp();
    await screen.findByRole('region', { name: 'Coach' });

    fireEvent.click(screen.getByRole('button', { name: 'Talk to Coach' }));
    expect(await screen.findByText(/Recording voice note/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Stop voice input' }));
    expect(await screen.findByText('Saved as a voice note')).toBeInTheDocument();
    expect(await screen.findByText('Voice note')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));

    const conversation = await screen.findByRole('list', { name: 'Conversation' });
    await waitFor(() => expect(conversation.querySelector('audio')).not.toBeNull());
    expect(await within(conversation).findByText(/I got your voice note/)).toBeInTheDocument();
    await waitFor(async () => {
      const messages = await list<CoachMessage>(storage, 'coachMessages');
      expect(messages.find((message) => message.role === 'user')?.attachments[0]?.kind).toBe('voice');
    });
    delete (navigator as unknown as { mediaDevices?: unknown }).mediaDevices;
  });

  it('dictates into the input when transcription is configured', async () => {
    class FakeMediaRecorder {
      static isTypeSupported = () => true;
      mimeType = 'audio/webm';
      state = 'inactive';
      ondataavailable: ((event: { data: Blob }) => void) | null = null;
      onstop: (() => void) | null = null;
      constructor(_stream: unknown) {}
      start() {
        this.state = 'recording';
      }
      stop() {
        this.state = 'inactive';
        this.ondataavailable?.({ data: new Blob(['voice'], { type: 'audio/webm' }) });
        this.onstop?.();
      }
    }
    vi.stubGlobal('MediaRecorder', FakeMediaRecorder);
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: vi.fn(async () => ({ getTracks: () => [{ stop: vi.fn() }] })) },
    });
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ text: 'Call the dentist' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }));
    vi.stubGlobal('fetch', fetchMock);
    const storage = new MemoryStorageAdapter();
    seedCompletedOnboarding(storage, 'fresh');
    await saveJournalTranscriptionSettings(createLocalStore(storage), {
      mode: 'openai-compatible',
      baseUrl: 'https://transcribe.test/v1',
      model: 'whisper-test',
    });
    renderApp(storage, '/coach', { seed: false });
    await screen.findByRole('region', { name: 'Coach' });

    fireEvent.click(screen.getByRole('button', { name: 'Talk to Coach' }));
    await screen.findByText(/Recording voice note/);
    fireEvent.click(screen.getByRole('button', { name: 'Stop voice input' }));
    expect(await screen.findByText('Dictation added')).toBeInTheDocument();
    expect(screen.getByLabelText('Talk to your coach')).toHaveValue('Call the dentist');
    expect(fetchMock).toHaveBeenCalledWith('https://transcribe.test/v1/audio/transcriptions', expect.objectContaining({ method: 'POST' }));
    delete (navigator as unknown as { mediaDevices?: unknown }).mediaDevices;
  });

  it('calls the configured provider and falls back to local answers', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: 'From the model' } }] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }));
    vi.stubGlobal('fetch', fetchMock);
    const storage = new MemoryStorageAdapter();
    seedCompletedOnboarding(storage, 'fresh');
    await saveCoachProviderSettings(createLocalStore(storage), {
      mode: 'openai-compatible',
      baseUrl: 'https://provider.test/v1',
      model: 'coach-model',
      apiKey: 'test-key',
    });
    renderApp(storage, '/coach', { seed: false });
    await screen.findByRole('region', { name: 'Coach' });

    await sendMessage("How's my week going?");
    const conversation = await screen.findByRole('list', { name: 'Conversation' });
    expect(await within(conversation).findByText('From the model')).toBeInTheDocument();
    expect(within(conversation).getByText('Your provider')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      'https://provider.test/v1/chat/completions',
      expect.objectContaining({ method: 'POST' }),
    );

    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new Error('offline'))));
    await sendMessage('What should I do first?');
    await waitFor(() =>
      expect(within(conversation).getByText(/Your provider couldn't be reached, so I answered locally\./)).toBeInTheDocument(),
    );
    expect(within(conversation).getAllByText('Local coach').length).toBeGreaterThan(0);
  });

  it('starts recording once from the coach bar voice shortcut and does not restart after navigating back', async () => {
    class FakeMediaRecorder {
      static isTypeSupported = () => true;
      mimeType = 'audio/webm';
      state = 'inactive';
      ondataavailable: ((event: { data: Blob }) => void) | null = null;
      onstop: (() => void) | null = null;
      constructor(_stream: unknown) {}
      start() {
        this.state = 'recording';
      }
      stop() {
        this.state = 'inactive';
        this.ondataavailable?.({ data: new Blob(['voice'], { type: 'audio/webm' }) });
        this.onstop?.();
      }
    }
    vi.stubGlobal('MediaRecorder', FakeMediaRecorder);
    const getUserMedia = vi.fn(async () => ({ getTracks: () => [{ stop: vi.fn() }] }));
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia },
    });
    renderApp(new MemoryStorageAdapter(), '/');
    await screen.findByRole('region', { name: 'Calendar' });

    fireEvent.click(screen.getByRole('button', { name: 'Talk to Coach' }));
    await screen.findByRole('region', { name: 'Coach' });
    expect(await screen.findByText(/Recording voice note/)).toBeInTheDocument();
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    expect(useUiStore.getState().coachVoiceNonce).toBe(0);
    fireEvent.click(screen.getByRole('button', { name: 'Stop voice input' }));
    expect(await screen.findByText('Saved as a voice note')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Tasks' }));
    await screen.findByRole('region', { name: 'Tasks' });
    fireEvent.keyDown(window, { key: '/' });
    await screen.findByRole('region', { name: 'Coach' });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(screen.queryByText(/Recording voice note/)).not.toBeInTheDocument();
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    delete (navigator as unknown as { mediaDevices?: unknown }).mediaDevices;
  });

  it('keeps photos attached and disables attachment controls while a sync is active', async () => {
    const { storage } = renderApp();
    await screen.findByRole('region', { name: 'Coach' });
    const file = new File([new Uint8Array([137, 80, 78, 71])], 'whiteboard.png', { type: 'image/png' });
    fireEvent.change(screen.getByLabelText('Photo file'), { target: { files: [file] } });
    expect(await screen.findByAltText('whiteboard.png')).toBeInTheDocument();

    fireEvent.click(await screen.findByRole('button', { name: 'Start Daily sync' }));
    await screen.findByText(/Daily sync · answer to continue/);
    expect(screen.getByRole('button', { name: 'Attach photo' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Talk to Coach' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Talk to your coach'), { target: { value: 'One thing today' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByText('Photos and voice notes can be sent after this sync.')).toBeInTheDocument();
    expect(screen.getByAltText('whiteboard.png')).toBeInTheDocument();
    expect(screen.getByLabelText('Talk to your coach')).toHaveValue('One thing today');
    const sessions = await list<{ answers: unknown[] }>(storage, 'syncSessions');
    expect(sessions[0]?.answers ?? []).toEqual([]);
  });
});
