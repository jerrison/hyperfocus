import { describe, expect, it } from 'vitest';
import {
  activeSeason,
  applyGoalHandoff,
  applySeasonPlan,
  createGoal,
  createMilestone,
  createSampleData,
  createSeasonPlan,
  createTask,
  draftGoalsFromRamble,
  draftManifesto,
  followupQuestionsFor,
  latestSeasonNumber,
  seasonDayInfo,
  seasonNameFor,
  seasonRecap,
} from './index';
import type { Goal, Season } from './domain';
import { newGoalId, newSeasonId } from './ids';

const NOW = new Date('2026-12-26T12:00:00.000Z');
const NOW_ISO = NOW.toISOString();

function season(overrides: Partial<Season> = {}): Season {
  return {
    id: newSeasonId(),
    name: 'Winter 2026',
    number: 1,
    startDate: '2026-12-01',
    endDate: '2027-02-28',
    status: 'active',
    manifesto: 'Finish what matters.',
    manifestoSignerName: 'Jerrison Li',
    manifestoSignedAt: NOW_ISO,
    wrappedAt: null,
    keepCoachMemory: true,
    createdAt: NOW_ISO,
    ...overrides,
  };
}

function goal(overrides: Partial<Goal> = {}): Goal {
  return {
    ...createGoal({ name: 'Goal', kind: 'season', color: 'blue', icon: 'target', now: NOW }),
    ...overrides,
  };
}

describe('season basics', () => {
  it('names seasons by the month they start in', () => {
    expect(seasonNameFor('2026-12-01')).toBe('Winter 2026');
    expect(seasonNameFor('2027-01-15')).toBe('Winter 2027');
    expect(seasonNameFor('2027-03-01')).toBe('Spring 2027');
    expect(seasonNameFor('2027-06-10')).toBe('Summer 2027');
    expect(seasonNameFor('2027-09-01')).toBe('Fall 2027');
  });

  it('finds the active season and the latest season number', () => {
    const first = season({ status: 'completed', number: 1 });
    const second = season({ status: 'active', number: 2, startDate: '2027-03-01' });
    const third = season({ status: 'completed', number: 3, startDate: '2027-06-01' });
    expect(activeSeason([first, second, third])?.id).toBe(second.id);
    expect(activeSeason([first, third])).toBeNull();
    expect(latestSeasonNumber([first, second, third])).toBe(3);
    expect(latestSeasonNumber([])).toBe(0);
  });

  it('computes day number, days left, progress, and ended state', () => {
    const current = season({ startDate: '2026-12-01', endDate: '2026-12-31' });
    expect(seasonDayInfo(current, '2026-12-26')).toEqual({
      totalDays: 31,
      dayNumber: 26,
      daysLeft: 5,
      progress: 26 / 31,
      isEnded: false,
      isUpcoming: false,
    });
    expect(seasonDayInfo(current, '2026-11-20')).toMatchObject({ dayNumber: 0, daysLeft: 41, isUpcoming: true });
    expect(seasonDayInfo(current, '2027-01-05')).toMatchObject({
      dayNumber: 31,
      daysLeft: 0,
      progress: 1,
      isEnded: true,
    });
  });

  it('creates a default season plan', () => {
    const plan = createSeasonPlan({ now: NOW });
    expect(plan).toMatchObject({
      step: 'intro',
      durationWeeks: 12,
      startDate: '2026-12-26',
      selectedGoalIds: [],
      draftGoals: [],
      rambleText: '',
      followups: [],
      manifestoText: '',
      signerName: '',
      keepCoachMemory: true,
      createdAt: NOW_ISO,
      updatedAt: NOW_ISO,
    });
  });
});

describe('season planning helpers', () => {
  it('asks follow-up questions that fit the ramble', () => {
    const habitQuestions = followupQuestionsFor('Build a daily running habit and ship my app');
    expect(habitQuestions).toContain('Which habit will you practice, and how often?');
    expect(habitQuestions).toContain('What does done look like for each project?');
    expect(habitQuestions).toHaveLength(3);

    const shortQuestions = followupQuestionsFor('Rest more');
    expect(shortQuestions).toContain('What else would you like to have achieved or experienced by then?');
    expect(shortQuestions).toContain('What would make this season feel like a success?');
    expect(shortQuestions).toContain('What might get in the way, and how will you handle it?');

    const learnQuestions = followupQuestionsFor('Learn Spanish and read 12 books this season');
    expect(learnQuestions).toContain('How will you know you have learned it?');
    expect(learnQuestions.length).toBeLessThanOrEqual(3);
  });

  it('drafts goals from a ramble, skipping duplicates and existing goals', () => {
    const drafts = draftGoalsFromRamble(
      '- Run a half marathon\n- Read 12 books, and ship v2 of the product.\nRun a half marathon\nLearn Spanish',
      ['Read 12 books'],
    );
    expect(drafts.map((draft) => draft.name)).toEqual([
      'Run a half marathon',
      'Ship v2 of the product',
      'Learn Spanish',
    ]);
    expect(drafts[0]).toMatchObject({ kind: 'season', icon: 'activity', color: 'blue' });
    expect(drafts[1]).toMatchObject({ icon: 'code', color: 'green' });
    expect(drafts[2]).toMatchObject({ icon: 'book', color: 'teal' });
    expect(new Set(drafts.map((draft) => draft.key)).size).toBe(drafts.length);
  });

  it('caps drafted goals at six', () => {
    const drafts = draftGoalsFromRamble(
      'One goal here; Two goal here; Three goal here; Four goal here; Five goal here; Six goal here; Seven goal here',
    );
    expect(drafts).toHaveLength(6);
  });

  it('drafts a manifesto from goals and the first follow-up answer', () => {
    expect(draftManifesto({ goalNames: ['Run a half marathon'], followups: [] })).toBe(
      'I commit to Run a half marathon.\nI will protect the time that makes it real, and finish what matters.',
    );
    expect(draftManifesto({ goalNames: ['A goal', 'B goal'], followups: [] })).toContain('I commit to A goal and B goal.');
    expect(draftManifesto({ goalNames: ['A goal', 'B goal', 'C goal'], followups: [] })).toContain(
      'I commit to A goal, B goal, and C goal.',
    );
    expect(
      draftManifesto({
        goalNames: ['A goal'],
        followups: [
          { question: 'Q1', answer: '' },
          { question: 'Q2', answer: 'Finish the draft by Friday' },
        ],
      }),
    ).toContain('What success looks like: Finish the draft by Friday');
  });
});

describe('applying a season plan', () => {
  it('creates an active season, completes the previous one, and applies goal kinds', () => {
    const previous = season({ number: 1, status: 'active' });
    const selectedSeasonGoal = goal({ name: 'Selected season goal', kind: 'season', order: 0 });
    const unselectedSeasonGoal = goal({ name: 'Unselected season goal', kind: 'season', order: 1 });
    const promotedSupport = goal({ name: 'Promoted support', kind: 'support', order: 2 });
    const untouchedSupport = goal({ name: 'Untouched support', kind: 'support', order: 3 });
    const archivedSeasonGoal = goal({ name: 'Archived season goal', kind: 'season', order: 4, archived: true });
    const inbox = goal({ name: 'Inbox', kind: 'inbox', order: 0 });
    const plan = {
      ...createSeasonPlan({ now: NOW, startDate: '2027-01-04', durationWeeks: 4 }),
      selectedGoalIds: [selectedSeasonGoal.id, promotedSupport.id],
      draftGoals: [
        { key: 'draft-0', name: 'Run a half marathon', kind: 'season' as const, color: 'pink', icon: 'activity' },
        { key: 'draft-1', name: 'Admin', kind: 'support' as const, color: 'gray', icon: 'dollar' },
      ],
      manifestoText: 'I commit to showing up.',
      signerName: 'Jerrison Li',
      keepCoachMemory: false,
    };

    const result = applySeasonPlan({
      plan,
      seasons: [previous],
      goals: [inbox, selectedSeasonGoal, unselectedSeasonGoal, promotedSupport, untouchedSupport, archivedSeasonGoal],
      now: NOW,
    });

    expect(result.season).toMatchObject({
      name: 'Winter 2027',
      number: 2,
      startDate: '2027-01-04',
      endDate: '2027-01-31',
      status: 'active',
      manifesto: 'I commit to showing up.',
      manifestoSignerName: 'Jerrison Li',
      manifestoSignedAt: NOW_ISO,
      wrappedAt: null,
      keepCoachMemory: false,
    });
    expect(result.seasons).toHaveLength(2);
    expect(result.seasons[0]).toMatchObject({ id: previous.id, status: 'completed', wrappedAt: NOW_ISO });
    expect(result.seasons[1]?.id).toBe(result.season.id);

    const byName = new Map(result.goals.map((item) => [item.name, item]));
    expect(byName.get('Selected season goal')).toMatchObject({ kind: 'season', archived: false });
    expect(byName.get('Unselected season goal')).toMatchObject({ kind: 'support' });
    expect(byName.get('Promoted support')).toMatchObject({ kind: 'season', archived: false });
    expect(byName.get('Untouched support')).toMatchObject({ kind: 'support' });
    expect(byName.get('Archived season goal')).toMatchObject({ kind: 'season', archived: true });
    expect(byName.get('Inbox')).toMatchObject({ kind: 'inbox' });
    expect(byName.get('Run a half marathon')).toMatchObject({ kind: 'season', color: 'pink', icon: 'activity' });
    expect(byName.get('Admin')).toMatchObject({ kind: 'support', color: 'gray', icon: 'dollar' });
    expect(result.createdGoalIds).toHaveLength(2);
    expect(byName.get('Run a half marathon')?.order).toBe(5);
    expect(byName.get('Admin')?.order).toBe(6);
  });

  it('applies goal handoff actions for restart', () => {
    const kept = goal({ name: 'Kept' });
    const retargeted = goal({ name: 'Retargeted', completedAt: NOW_ISO });
    const archived = goal({ name: 'Archived' });
    const untouched = goal({ name: 'Untouched' });
    const result = applyGoalHandoff(
      [kept, retargeted, archived, untouched],
      [
        { goalId: kept.id, completed: true, action: 'keep' },
        { goalId: retargeted.id, completed: false, action: 'retarget' },
        { goalId: archived.id, completed: false, action: 'archive' },
      ],
      NOW,
    );
    expect(result[0]).toMatchObject({ archived: false, completedAt: NOW_ISO });
    expect(result[1]).toMatchObject({ archived: false, completedAt: null });
    expect(result[2]).toMatchObject({ archived: true });
    expect(result[3]).toEqual(untouched);
  });
});

describe('season recap', () => {
  it('summarizes the sample season from focus sessions and completed work', () => {
    const data = createSampleData('2026-12-26', NOW);
    const recap = seasonRecap({
      season: data.season,
      goals: data.goals,
      tasks: data.tasks,
      milestones: data.milestones,
      blocks: data.blocks,
      focusSessions: data.focusSessions,
    });
    expect(recap.tasksCompleted).toBe(1);
    expect(recap.focusSessions).toBe(1);
    expect(recap.focusMinutes).toBe(50);
    expect(recap.blocksCompleted).toBe(1);
    expect(recap.topGoal?.goal.name).toBe('Hit all planned research engineering milestones');
    expect(recap.topGoal?.minutes).toBe(50);
    expect(recap.topGoal?.share).toBe(1);
    expect(recap.bestDay).toEqual({ dateKey: '2026-12-22', minutes: 50 });
    expect(recap.timeOfDay).toBe('afternoon');
    expect(recap.goals).toHaveLength(4);
    expect(recap.manifesto).toBe('Finish what matters. Protect the time that makes it real.');
    expect(recap.signerName).toBe('Jerrison Li');
    expect(recap.weeks).toBe(13);
  });

  it('falls back to completed blocks when there are no focus sessions', () => {
    const data = createSampleData('2026-12-26', NOW);
    const recap = seasonRecap({
      season: data.season,
      goals: data.goals,
      tasks: data.tasks,
      milestones: data.milestones,
      blocks: data.blocks,
      focusSessions: [],
    });
    expect(recap.focusSessions).toBe(0);
    expect(recap.focusMinutes).toBe(0);
    expect(recap.topGoal?.goal.name).toBe('Hit all planned research engineering milestones');
    expect(recap.topGoal?.minutes).toBe(60);
    expect(recap.bestDay).toEqual({ dateKey: '2026-12-22', minutes: 60 });
    expect(recap.timeOfDay).toBe('afternoon');
  });

  it('handles an empty season', () => {
    const empty = season({ startDate: '2026-12-01', endDate: '2026-12-07', manifesto: null });
    const recap = seasonRecap({
      season: empty,
      goals: [],
      tasks: [],
      milestones: [],
      blocks: [],
      focusSessions: [],
    });
    expect(recap).toMatchObject({
      totalDays: 7,
      weeks: 1,
      tasksCompleted: 0,
      tasksTotal: 0,
      blocksCompleted: 0,
      focusSessions: 0,
      focusMinutes: 0,
      goals: [],
      topGoal: null,
      bestDay: null,
      timeOfDay: null,
      manifesto: null,
    });
  });

  it('counts tasks and milestones per season goal', () => {
    const goalId = newGoalId();
    const seasonGoal = goal({ id: goalId, name: 'Ship', kind: 'season' });
    const tasks = [
      createTask({ title: 'Done', goalId, completedAt: '2026-12-10T10:00:00.000Z', now: NOW }),
      createTask({ title: 'Open', goalId, now: NOW }),
      createTask({ title: 'Outside', goalId, completedAt: '2026-11-01T10:00:00.000Z', now: NOW }),
    ];
    const milestones = [
      createMilestone({ goalId, title: 'M1', completedAt: NOW_ISO, order: 0, now: NOW }),
      createMilestone({ goalId, title: 'M2', order: 1, now: NOW }),
    ];
    const recap = seasonRecap({
      season: season({ startDate: '2026-12-01', endDate: '2026-12-31' }),
      goals: [seasonGoal],
      tasks,
      milestones,
      blocks: [],
      focusSessions: [],
    });
    expect(recap.tasksCompleted).toBe(1);
    expect(recap.tasksTotal).toBe(3);
    expect(recap.goals[0]).toMatchObject({
      completedTasks: 2,
      totalTasks: 3,
      completedMilestones: 1,
      totalMilestones: 2,
    });
  });
});
