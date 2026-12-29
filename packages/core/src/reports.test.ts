import { describe, expect, it } from 'vitest';
import {
  REPORT_PROVIDERS,
  ReportProviderUnavailableError,
  addReportActionItemAsTask,
  analyzeMeetingTranscript,
  analyzeReport,
  analyzeWritingDocument,
  archiveCoachTarget,
  coachingLoopSourceFor,
  createCoachTarget,
  createReportNotice,
  buildSeasonReportContent,
  createSeasonReport,
  createSeasonReportFromRecap,
  createWeeklyReport,
  getReport,
  gradeCoachingTarget,
  gradeReportWithTarget,
  ingestReport,
  listCoachTargets,
  listReports,
  markReportNoticeRead,
  reportKindLabel,
  reportNoticeBody,
  reportNoticeTitle,
  reportNoticeType,
  reportProviderInfo,
  reportProvidersFor,
  reportRoute,
  targetAverage,
  targetSourceLabel,
  targetSummary,
  type ReportIngestProvider,
} from './reports';
import { createGoal, createTask } from './tasks';
import { seasonRecap } from './seasons';
import { createBlock } from './blockEditing';
import { dateKeySchema, type Season } from './domain';
import { MemoryStorageAdapter } from './storage';
import { createLocalStore } from './store';

const NOW = new Date(2026, 11, 26, 14, 0, 0);

const MEETING_TRANSCRIPT = [
  'Alice: Great call everyone. We decided to launch on Friday.',
  "Bob: I'll draft the release notes by Wednesday.",
  'Alice: The API docs are blocked on the new endpoint.',
  'Carol: Can you send the updated timeline?',
].join('\n');

const WRITING_DOCUMENT = [
  'Can you review the launch plan by Friday? I think we maybe just need one more pass.',
  'It was reviewed by the team and it was approved quickly.',
].join(' ');

function freshStore() {
  return createLocalStore(new MemoryStorageAdapter());
}

describe('report providers', () => {
  it('lists paste and external providers per report kind', () => {
    expect(reportProvidersFor('meeting').map((provider) => provider.id)).toEqual([
      'paste',
      'fathom',
      'grain',
      'granola',
      'zoom',
    ]);
    expect(reportProvidersFor('writing').map((provider) => provider.id)).toEqual(['paste', 'gmail', 'slack']);
    expect(reportProvidersFor('weekly')).toEqual([]);
    expect(reportProviderInfo('fathom')).toMatchObject({ label: 'Fathom', requiresCredentials: true });
    expect(reportProviderInfo('paste', 'writing')).toMatchObject({ label: 'Paste a transcript' });
    expect(reportProviderInfo('gmail', 'meeting')).toBeNull();
    expect(REPORT_PROVIDERS.every((provider) => provider.requiresCredentials === (provider.id !== 'paste'))).toBe(true);
  });

  it('explains that external providers are not connected and points to paste', async () => {
    const store = freshStore();
    await expect(
      ingestReport(store, { kind: 'meeting', providerId: 'fathom', text: MEETING_TRANSCRIPT, now: NOW }),
    ).rejects.toMatchObject({
      name: 'ReportProviderUnavailableError',
      providerId: 'fathom',
      message:
        "Fathom isn't connected yet. Connect it in Integrations (GTD-329), or paste a transcript to get a report now.",
    });
    await expect(
      ingestReport(store, { kind: 'writing', providerId: 'slack', text: WRITING_DOCUMENT, now: NOW }),
    ).rejects.toMatchObject({
      message:
        "Slack isn't connected yet. Connect it in Integrations (GTD-329), or paste a document to get a report now.",
    });
    const error = new ReportProviderUnavailableError('zoom', 'Zoom', 'meeting');
    expect(error).toBeInstanceOf(ReportProviderUnavailableError);
  });

  it('uses a fake provider through the ingest seam', async () => {
    const store = freshStore();
    const calls: string[] = [];
    const fakeProvider: ReportIngestProvider = {
      id: 'fathom',
      label: 'Fathom',
      kinds: ['meeting'],
      requiresCredentials: true,
      ingest(input) {
        calls.push(input.kind);
        return {
          title: 'Pipeline review',
          text: MEETING_TRANSCRIPT,
          occurredAt: new Date(2026, 11, 20, 10, 0, 0),
          sourceLabel: 'Fathom call',
        };
      },
    };
    const { report } = await ingestReport(
      store,
      { kind: 'meeting', providerId: 'fathom', text: 'ignored', now: NOW },
      { providers: [fakeProvider] },
    );
    expect(calls).toEqual(['meeting']);
    expect(report.source).toBe('fathom');
    expect(report.sourceLabel).toBe('Fathom call');
    expect(report.title).toBe('Pipeline review');
    expect(report.occurredAt).toBe(new Date(2026, 11, 20, 10, 0, 0).toISOString());
  });

  it('rejects unknown sources and empty text', async () => {
    const store = freshStore();
    await expect(ingestReport(store, { kind: 'meeting', providerId: 'nope', text: 'x', now: NOW })).rejects.toThrow(
      'Unknown report source: nope',
    );
    await expect(ingestReport(store, { kind: 'meeting', text: '   ', now: NOW })).rejects.toThrow(
      'Paste a transcript to analyze.',
    );
    await expect(ingestReport(store, { kind: 'writing', text: '', now: NOW })).rejects.toThrow(
      'Paste a document to analyze.',
    );
  });
});

describe('local meeting analysis', () => {
  it('finds speakers, decisions, action items, risks and recommendations', () => {
    const analysis = analyzeMeetingTranscript(MEETING_TRANSCRIPT);
    expect(analysis.summary).toBe('3 speakers, 4 turns, 2 action items, 1 decision.');
    expect(analysis.metrics).toMatchObject({
      lines: 4,
      turns: 4,
      speakers: 3,
      questions: 1,
      decisions: 1,
      actionItems: 2,
    });
    expect(analysis.wentWell).toContain('We decided to launch on Friday.');
    expect(analysis.notWell).toContain('The API docs are blocked on the new endpoint.');
    expect(analysis.recommendations).toContain('Turn the 2 action items into blocks before your next meeting.');
    expect(analysis.recommendations).toContain('Share a short recap with the 1 decision so everyone stays aligned.');
    expect(analysis.why.join(' ')).toContain('This analysis runs locally on the pasted transcript.');
  });

  it('works on transcripts without speaker labels and fills in fallback strengths', () => {
    const analysis = analyzeMeetingTranscript(
      'We agreed on the roadmap. Great progress this week. Please send the notes tomorrow.',
    );
    expect(analysis.metrics.turns).toBe(0);
    expect(analysis.metrics.speakers).toBe(0);
    expect(analysis.summary).toContain('1 line');
    expect(analysis.wentWell.length).toBeGreaterThan(0);
    expect(analysis.actionItems.map((item) => item.text)).toEqual(['Please send the notes tomorrow.']);
    expect(analysis.notWell).toEqual(['No blockers or concerns were raised in the transcript.']);
  });

  it('flags one speaker dominating the conversation and no questions', () => {
    const transcript = [
      'Alice: I will share the plan with the whole team and the customers today.',
      'Alice: We will review the budget and the timeline with finance tomorrow.',
      'Bob: Sounds good.',
    ].join('\n');
    const analysis = analyzeMeetingTranscript(transcript);
    expect(analysis.recommendations.some((line) => line.includes('Alice had') && line.includes('% of the words'))).toBe(
      true,
    );
    expect(analysis.recommendations).toContain('Ask one question early to surface risks.');
  });
});

describe('local writing analysis', () => {
  it('measures length, hedges, passive voice and asks', () => {
    const analysis = analyzeWritingDocument(WRITING_DOCUMENT);
    expect(analysis.summary).toBe('28 words, 3 sentences, average 9 words per sentence, 3 hedges.');
    expect(analysis.metrics).toMatchObject({
      words: 28,
      sentences: 3,
      avgSentenceWords: 9,
      longestSentenceWords: 11,
      hedges: 3,
      passive: 2,
      numbers: 0,
      paragraphs: 1,
    });
    expect(analysis.wentWell).toContain('The ask is clear in the first two sentences.');
    expect(analysis.wentWell).toContain('Sentences are short and easy to scan (average 9 words).');
    expect(analysis.notWell.some((line) => line.includes('3 hedging words'))).toBe(true);
    expect(analysis.notWell.some((line) => line.includes('2 passive constructions'))).toBe(true);
    expect(analysis.recommendations).toContain('Cut hedging words like “just”, “maybe” and “I think”.');
    expect(analysis.recommendations).toContain('Switch passive constructions to active voice.');
    expect(analysis.actionItems).toEqual([]);
  });

  it('flags a late or missing ask, long sentences, missing numbers and long paragraphs', () => {
    const late = analyzeWritingDocument(
      [
        'This update covers the work that the team completed during the quarter across design, engineering, research, customer success, operations and the launch planning group.',
        'The team completed the roadmap planning work and the customer interviews and the operations review and the hiring plan and the budget review and the launch checklist and the schedule for next quarter.',
        'Can you please share your feedback?',
      ].join(' '),
    );
    expect(late.notWell).toContain('The ask appears late — put it in the first two sentences.');
    expect(late.notWell.some((line) => line.includes('Sentences average'))).toBe(true);
    expect(late.notWell).toContain('No concrete numbers or dates back up the message.');
    expect(late.recommendations).toContain('Move the ask to the first two sentences.');

    const missing = analyzeWritingDocument(
      'The team worked on the project and the results were shared with everyone after the meeting was finished. It was a long week for everyone involved in the work.',
    );
    expect(missing.notWell).toContain('There’s no clear ask or next step.');
    expect(missing.recommendations).toContain('Lead with the ask in the first two sentences.');
  });

  it('recognizes concrete numbers, lists and a short confident ask', () => {
    const strong = analyzeWritingDocument(
      'Can you approve the 3 launch dates by Friday?\n\n- 12 customers confirmed\n- 42 tasks closed\n\nWe shipped 2 releases this week.',
    );
    expect(strong.metrics).toMatchObject({ numbers: 4, bullets: 2, hedges: 0 });
    expect(strong.wentWell).toEqual([
      'The ask is clear in the first two sentences.',
      'Sentences are short and easy to scan (average 12 words).',
      'Confident wording with no filler hedges.',
      'Active voice carries most of the message.',
    ]);
    expect(strong.notWell).toEqual([]);
    expect(strong.recommendations).toEqual(['Read it once out loud and cut anything you would not say.']);
  });

  it('dispatches analysis by report kind', () => {
    expect(analyzeReport('meeting', MEETING_TRANSCRIPT).metrics.turns).toBe(4);
    expect(analyzeReport('writing', WRITING_DOCUMENT).metrics.hedges).toBe(3);
  });
});

describe('coaching loops', () => {
  it('grades active loops against writing reports and averages the scores', async () => {
    const store = freshStore();
    const ask = await createCoachTarget(
      store,
      { label: 'Lead with the ask', source: 'writing_report', now: NOW },
      );
    const hedges = await createCoachTarget(store, { label: 'Cut hedges', source: 'writing_report', now: NOW });
    const short = await createCoachTarget(store, { label: 'Keep sentences short', source: 'writing_report', now: NOW });
    const numbers = await createCoachTarget(store, { label: 'Use concrete numbers', source: 'writing_report', now: NOW });
    const active = await createCoachTarget(store, { label: 'Active voice', source: 'writing_report', now: NOW });
    const meetingTarget = await createCoachTarget(store, {
      label: 'Leave with clear action items',
      source: 'meeting_report',
      now: NOW,
    });

    const first = await ingestReport(store, { kind: 'writing', text: WRITING_DOCUMENT, now: NOW });
    const grades = Object.fromEntries(first.report.targetGrades.map((grade) => [grade.label, grade]));
    expect(grades['Lead with the ask']).toMatchObject({ score: 5, note: 'The ask is clear in the first two sentences.' });
    expect(grades['Cut hedges']).toMatchObject({ score: 3, note: '3 hedging words found.' });
    expect(grades['Keep sentences short']).toMatchObject({ score: 5, note: 'Sentences average 9 words.' });
    expect(grades['Use concrete numbers']).toMatchObject({ score: 1, note: 'No concrete numbers or dates.' });
    expect(grades['Active voice']).toMatchObject({ score: 3, note: '2 passive constructions found.' });
    expect(grades['Leave with clear action items']).toBeUndefined();

    const second = await ingestReport(store, {
      kind: 'writing',
      text: 'Can you review the 4 numbers by Friday? We shipped 2 releases and closed 42 tasks.',
      now: new Date(NOW.getTime() + 60_000),
    });
    expect(second.report.targetGrades.find((grade) => grade.label === 'Use concrete numbers')?.score).toBe(5);
    const updatedAsk = (await store.coachTargets.get(ask.id)) ?? ask;
    expect(updatedAsk.grades).toHaveLength(2);
    expect(targetAverage(updatedAsk)).toBe(5);
    expect(targetSummary(updatedAsk)).toBe('5.0 average over 2 writing reports');
    const updatedHedges = (await store.coachTargets.get(hedges.id)) ?? hedges;
    expect(updatedHedges.grades.map((grade) => grade.score)).toEqual([3, 5]);
    expect(targetSummary(updatedHedges)).toBe('4.0 average over 2 writing reports');
    expect(targetSummary((await store.coachTargets.get(short.id)) ?? short)).toContain('average over 2 writing reports');
    expect(await store.coachTargets.get(numbers.id)).not.toBeNull();
    expect(await store.coachTargets.get(active.id)).not.toBeNull();
    expect((await store.coachTargets.get(meetingTarget.id))?.grades).toHaveLength(0);

    const meeting = await ingestReport(store, { kind: 'meeting', text: MEETING_TRANSCRIPT, now: NOW });
    expect(meeting.report.targetGrades.find((grade) => grade.label === 'Leave with clear action items')).toMatchObject({
      score: 5,
      note: '2 action items came out of it.',
    });
    expect(targetSummary((await store.coachTargets.get(meetingTarget.id)) ?? meetingTarget)).toBe(
      '5.0 average over 1 meeting',
    );
  });

  it('grades an existing report when a coaching loop is created from it', async () => {
    const store = freshStore();
    const { report } = await ingestReport(store, { kind: 'writing', text: WRITING_DOCUMENT, now: NOW });
    expect(report.targetGrades).toEqual([]);
    const target = await createCoachTarget(store, { label: 'Lead with the ask', source: 'writing_report', now: NOW });
    const graded = await gradeReportWithTarget(store, report.id, target.id, NOW);
    expect(graded?.report.targetGrades).toEqual([
      { targetId: target.id, label: 'Lead with the ask', score: 5, note: 'The ask is clear in the first two sentences.' },
    ]);
    expect(graded?.target.grades).toHaveLength(1);
    expect(targetSummary(graded?.target ?? target)).toBe('5.0 average over 1 writing report');
    const again = await gradeReportWithTarget(store, report.id, target.id, NOW);
    expect(again?.target.grades).toHaveLength(1);
    expect(again?.report.targetGrades).toHaveLength(1);
    const meetingTarget = await createCoachTarget(store, { label: 'Ask questions', source: 'meeting_report', now: NOW });
    expect(await gradeReportWithTarget(store, report.id, meetingTarget.id, NOW)).toBeNull();
    expect(await gradeReportWithTarget(store, 'missing', target.id, NOW)).toBeNull();
  });

  it('grades meeting and default loop labels with local heuristics', () => {
    const meeting = analyzeMeetingTranscript(MEETING_TRANSCRIPT);
    const writing = analyzeWritingDocument(WRITING_DOCUMENT);
    expect(gradeCoachingTarget({ label: 'Ask more questions', detail: '' }, MEETING_TRANSCRIPT, meeting)).toEqual({
      score: 3,
      note: 'Asked one question.',
    });
    expect(gradeCoachingTarget({ label: 'Make clear decisions', detail: '' }, MEETING_TRANSCRIPT, meeting)).toEqual({
      score: 4,
      note: 'One decision was made.',
    });
    expect(gradeCoachingTarget({ label: 'Be direct', detail: '' }, WRITING_DOCUMENT, writing)).toEqual({
      score: 3,
      note: '3 hedging words found.',
    });
    expect(gradeCoachingTarget({ label: 'Be curious', detail: '' }, MEETING_TRANSCRIPT, meeting).score).toBe(3);
    expect(gradeCoachingTarget({ label: 'Be present', detail: '' }, MEETING_TRANSCRIPT, meeting)).toEqual({
      score: 4,
      note: 'More strengths than issues in this report.',
    });
    expect(
      gradeCoachingTarget({ label: 'Be present', detail: '' }, 'All good.', {
        ...meeting,
        wentWell: ['Great progress.'],
        notWell: ['No blockers or concerns were raised in the transcript.'],
      }),
    ).toEqual({ score: 5, note: 'Nothing was flagged in this report.' });
    expect(
      gradeCoachingTarget({ label: 'Be present', detail: '' }, 'Mixed.', {
        ...meeting,
        wentWell: ['Great progress.', 'Clear next step.'],
        notWell: ['A concern.'],
      }),
    ).toEqual({ score: 4, note: 'More strengths than issues in this report.' });
    expect(
      gradeCoachingTarget({ label: 'Be present', detail: '' }, 'Mixed.', {
        ...meeting,
        wentWell: ['One strength.'],
        notWell: ['One concern.'],
      }),
    ).toEqual({ score: 3, note: 'An even mix of strengths and issues.' });
  });

  it('archives loops, stops grading them and lists newest first', async () => {
    const store = freshStore();
    const older = await createCoachTarget(store, {
      label: 'Lead with the ask',
      source: 'writing_report',
      now: new Date(2026, 11, 20, 10, 0, 0),
    });
    const newer = await createCoachTarget(store, {
      label: 'Cut hedges',
      source: 'writing_report',
      now: new Date(2026, 11, 25, 10, 0, 0),
    });
    expect((await listCoachTargets(store)).map((target) => target.id)).toEqual([newer.id, older.id]);
    expect(targetSummary(newer)).toBe('Not graded yet');
    expect(targetAverage(newer)).toBeNull();
    const archived = await archiveCoachTarget(store, newer.id, NOW);
    expect(archived?.status).toBe('ended');
    expect(archived?.endedAt).toBe(NOW.toISOString());
    expect(await archiveCoachTarget(store, 'missing-id' as typeof newer.id, NOW)).toBeNull();
    const { report } = await ingestReport(store, { kind: 'writing', text: WRITING_DOCUMENT, now: NOW });
    expect(report.targetGrades.map((grade) => grade.label)).toEqual(['Lead with the ask']);
    expect((await store.coachTargets.get(newer.id))?.grades).toHaveLength(0);
    await expect(createCoachTarget(store, { label: '   ', source: 'meeting_report' })).rejects.toThrow(
      'A coaching loop needs a label',
    );
  });
});

describe('report ingestion, notices and actions', () => {
  it('ingests a pasted meeting transcript into a report and notice', async () => {
    const store = freshStore();
    const { report, notice } = await ingestReport(store, {
      kind: 'meeting',
      title: 'Weekly product sync',
      text: MEETING_TRANSCRIPT,
      now: NOW,
    });
    expect(report.kind).toBe('meeting');
    expect(report.title).toBe('Weekly product sync');
    expect(report.source).toBe('paste');
    expect(report.sourceLabel).toBe('Pasted transcript');
    expect(report.occurredAt).toBe(NOW.toISOString());
    expect(report.createdAt).toBe(NOW.toISOString());
    expect(report.updatedAt).toBe(NOW.toISOString());
    expect(report.rawText).toBe(MEETING_TRANSCRIPT);
    expect(report.actionItems).toHaveLength(2);
    expect(report.actionItems.every((item) => item.taskId === null)).toBe(true);
    expect(report.targetGrades).toEqual([]);
    expect(notice).toMatchObject({
      type: 'meeting_report',
      title: 'Meeting report ready',
      body: report.summary,
      route: `/coach?report=${report.id}`,
      reportId: report.id,
      readAt: null,
      createdAt: NOW.toISOString(),
    });
    expect(await listReports(store)).toEqual([report]);
    expect(await getReport(store, report.id)).toEqual(report);
    expect(await getReport(store, 'missing')).toBeNull();
    expect((await store.notices.list()).map((item) => item.id)).toEqual([notice.id]);
  });

  it('defaults the report title by date and uses the writing notice type', async () => {
    const store = freshStore();
    const { report, notice } = await ingestReport(store, { kind: 'writing', text: WRITING_DOCUMENT, now: NOW });
    expect(report.title).toBe('Writing review · 2026-12-26');
    expect(report.sourceLabel).toBe('Pasted document');
    expect(notice.type).toBe('writing_report');
    expect(notice.title).toBe('Writing report ready');
  });

  it('marks the unread notice for a report as read once', async () => {
    const store = freshStore();
    const { report, notice } = await ingestReport(store, { kind: 'writing', text: WRITING_DOCUMENT, now: NOW });
    expect(notice.readAt).toBeNull();
    const marked = await markReportNoticeRead(store, report.id, new Date(NOW.getTime() + 5000));
    expect(marked?.readAt).toBe(new Date(NOW.getTime() + 5000).toISOString());
    expect((await store.notices.list())[0]?.readAt).toBe(marked?.readAt);
    expect(await markReportNoticeRead(store, report.id)).toBeNull();
    expect(await markReportNoticeRead(store, 'missing')).toBeNull();
  });

  it('turns an action item into an inbox task once and links it back', async () => {
    const store = freshStore();
    const inbox = createGoal({ name: 'Inbox', kind: 'inbox', color: 'gray', icon: 'inbox', now: NOW });
    await store.goals.save(inbox);
    const { report } = await ingestReport(store, { kind: 'meeting', text: MEETING_TRANSCRIPT, now: NOW });
    const item = report.actionItems[0];
    if (!item) throw new Error('expected action item');
    const result = await addReportActionItemAsTask(store, report.id, item.id, NOW);
    expect(result.task).toMatchObject({ title: item.text, goalId: inbox.id, completedAt: null });
    expect(result.task.createdAt).toBe(NOW.toISOString());
    expect(result.report.actionItems.find((entry) => entry.id === item.id)?.taskId).toBe(result.task.id);
    expect(result.report.updatedAt).toBe(NOW.toISOString());
    expect(await store.tasks.list()).toHaveLength(1);
    const again = await addReportActionItemAsTask(store, report.id, item.id, new Date(NOW.getTime() + 1000));
    expect(again.task.id).toBe(result.task.id);
    expect(await store.tasks.list()).toHaveLength(1);
    await expect(addReportActionItemAsTask(store, 'missing', item.id)).rejects.toThrow('Report not found');
    await expect(addReportActionItemAsTask(store, report.id, 'missing')).rejects.toThrow('Action item not found');
  });

  it('creates weekly and season reports with notices', async () => {
    const store = freshStore();
    const weekly = await createWeeklyReport(store, {
      dateKey: '2026-12-26',
      summary: 'Good week.',
      wentWell: ['Finished blocks.'],
      notWell: ['One block slipped.'],
      recommendations: ['Protect mornings.'],
      rawText: 'Q1 A1',
      now: NOW,
    });
    expect(weekly.report).toMatchObject({
      kind: 'weekly',
      title: 'Weekly report · 2026-12-26',
      source: 'coach',
      sourceLabel: 'Weekly sync',
      summary: 'Good week.',
      wentWell: ['Finished blocks.'],
      notWell: ['One block slipped.'],
      recommendations: ['Protect mornings.'],
      actionItems: [],
      targetGrades: [],
    });
    expect(weekly.notice).toMatchObject({
      type: 'weekly_report',
      title: 'Weekly report ready',
      body: 'Good week.',
      reportId: weekly.report.id,
      route: `/coach?report=${weekly.report.id}`,
    });

    const season = await createSeasonReport(store, {
      seasonName: 'Season 1',
      summary: 'Strong season.',
      wentWell: ['Shipped.'],
      notWell: ['Slow start.'],
      recommendations: ['Start faster.'],
      now: new Date(NOW.getTime() + 60_000),
    });
    expect(season.report).toMatchObject({
      kind: 'season',
      title: 'Season report · Season 1',
      source: 'coach',
      sourceLabel: 'Season wrap',
      summary: 'Strong season.',
    });
    expect(season.notice).toMatchObject({ type: 'season_report', title: 'Season report ready' });
    expect((await listReports(store)).map((report) => report.kind)).toEqual(['season', 'weekly']);
  });

  it('turns a season recap into a season report with a notice', async () => {
    const store = freshStore();
    const season: Season = {
      id: 'season-1' as Season['id'],
      name: 'Season 1',
      number: 1,
      startDate: dateKeySchema.parse('2026-12-01'),
      endDate: dateKeySchema.parse('2026-12-31'),
      status: 'active',
      manifesto: 'Focus is saying no.',
      manifestoSignerName: 'Friend',
      manifestoSignedAt: new Date(2026, 11, 1, 9, 0, 0).toISOString(),
      wrappedAt: null,
      keepCoachMemory: true,
      createdAt: NOW.toISOString(),
    };
    const writing = createGoal({ name: 'Writing', kind: 'season', color: 'blue', icon: 'pen', now: NOW });
    const task = createTask({ title: 'Ship essay', goalId: writing.id, order: 0, now: NOW });
    const doneTask = { ...task, completedAt: new Date(2026, 11, 20, 12, 0, 0).toISOString() };
    const openTask = createTask({ title: 'Plan book', goalId: writing.id, order: 1, now: NOW });
    const block = {
      ...createBlock({
        title: 'Deep work',
        dateKey: dateKeySchema.parse('2026-12-20'),
        startMinutes: 9 * 60,
        endMinutes: 10 * 60 + 30,
        goalId: writing.id,
      }),
      isCompleted: true,
    };
    const recap = seasonRecap({
      season,
      goals: [writing],
      tasks: [doneTask, openTask],
      milestones: [],
      blocks: [block],
      focusSessions: [],
    });
    const content = buildSeasonReportContent(recap);
    expect(content.seasonName).toBe('Season 1');
    expect(content.summary).toContain('Season 1 ran 31 days (5 weeks).');
    expect(content.summary).toContain('You closed 1 of 2 tasks, completed 1 blocks and logged 90 minutes across 0 focus sessions.');
    expect(content.summary).toContain('Most of your time went to “Writing”.');
    expect(content.wentWell).toContain('“Writing” got 90 focused minutes (100% of your time).');
    expect(content.wentWell).toContain('You signed a manifesto for the season.');
    expect(content.wentWell).toContain('You closed 1 task this season.');
    expect(content.notWell).toEqual([
      '1 task stayed open at the end of the season.',
      'No focus sessions were recorded this season.',
    ]);
    expect(content.recommendations).toEqual([
      'Give “Writing” a head start next season.',
      'You focus best in the morning — protect that time next season.',
      'Carry forward only the open tasks you still care about.',
    ]);

    const { report, notice } = await createSeasonReportFromRecap(store, recap, NOW);
    expect(report).toMatchObject({ kind: 'season', title: 'Season report · Season 1', summary: content.summary });
    expect(notice).toMatchObject({ type: 'season_report', title: 'Season report ready', reportId: report.id });

    const emptyRecap = seasonRecap({
      season: { ...season, name: 'Empty season', manifesto: null, manifestoSignerName: null, manifestoSignedAt: null },
      goals: [],
      tasks: [],
      milestones: [],
      blocks: [],
      focusSessions: [],
    });
    const empty = buildSeasonReportContent(emptyRecap);
    expect(empty.wentWell).toEqual(['You made it to the end of the season and wrapped it up.']);
    expect(empty.notWell).toEqual(['No focus sessions were recorded this season.', 'No season goals were set.']);
    expect(empty.recommendations).toEqual([
      'Pick one goal for next season and block it first.',
      'Close the season by archiving what no longer matters.',
    ]);
  });

  it('builds notice metadata and labels', async () => {
    const store = freshStore();
    expect(reportNoticeType('meeting')).toBe('meeting_report');
    expect(reportNoticeType('writing')).toBe('writing_report');
    expect(reportNoticeType('weekly')).toBe('weekly_report');
    expect(reportNoticeType('season')).toBe('season_report');
    expect(reportNoticeTitle('meeting')).toBe('Meeting report ready');
    expect(reportNoticeTitle('writing')).toBe('Writing report ready');
    expect(reportNoticeTitle('weekly')).toBe('Weekly report ready');
    expect(reportNoticeTitle('season')).toBe('Season report ready');
    expect(reportKindLabel('meeting')).toBe('Meeting report');
    expect(reportKindLabel('writing')).toBe('Writing report');
    expect(reportKindLabel('weekly')).toBe('Weekly report');
    expect(reportKindLabel('season')).toBe('Season report');
    expect(targetSourceLabel('meeting_report')).toBe('meeting');
    expect(targetSourceLabel('meeting_report', 2)).toBe('meetings');
    expect(targetSourceLabel('writing_report')).toBe('writing report');
    expect(targetSourceLabel('writing_report', 3)).toBe('writing reports');
    expect(coachingLoopSourceFor('meeting')).toBe('meeting_report');
    expect(coachingLoopSourceFor('writing')).toBe('writing_report');
    expect(coachingLoopSourceFor('weekly')).toBeNull();
    expect(coachingLoopSourceFor('season')).toBeNull();
    expect(reportRoute('a b')).toBe('/coach?report=a%20b');
    expect(reportNoticeBody({ summary: '', title: 'Weekly report · 2026-12-26' })).toBe(
      'Weekly report · 2026-12-26 is ready to review.',
    );
    expect(reportNoticeBody({ summary: 'x'.repeat(200), title: 'T' }).length).toBe(160);
    const { report } = await ingestReport(store, { kind: 'writing', text: WRITING_DOCUMENT, now: NOW });
    const notice = await createReportNotice(store, report, new Date(NOW.getTime() + 1000));
    expect(notice.reportId).toBe(report.id);
    expect(notice.createdAt).toBe(new Date(NOW.getTime() + 1000).toISOString());
  });
});
