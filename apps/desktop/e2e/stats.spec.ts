import { expect, test, type Page } from '@playwright/test';
import {
  activeSeason,
  computeStats,
  toDateKey,
  type Block,
  type FocusSession,
  type Goal,
  type Milestone,
  type Season,
  type StatsPeriod,
  type StatsSummary,
  type Task,
} from '@superfocus/core';
import { launchApp, navRail, waitForStore, type AppSession } from './helpers';

let session: AppSession | undefined;

test.afterEach(async () => {
  if (session) {
    await session.close();
    await session.cleanup();
    session = undefined;
  }
});

async function openStats(page: Page) {
  await navRail(page).getByRole('button', { name: 'Stats', exact: true }).click();
  const region = page.getByRole('region', { name: 'Stats', exact: true });
  await expect(region).toBeVisible();
  await expect(region.getByRole('heading', { level: 1, name: 'Stats' })).toBeVisible();
  return region;
}

function formatMinutes(minutes: number): string {
  const rounded = Math.max(0, Math.round(minutes));
  const hours = Math.floor(rounded / 60);
  const mins = rounded % 60;
  if (hours === 0) return `${mins}m`;
  if (mins === 0) return `${hours}h`;
  return `${hours}h ${mins}m`;
}

function expectedTrend(stats: StatsSummary, period: StatsPeriod): string {
  if (stats.plannedMinutes === 0) return 'No planned time in this period';
  const label =
    period === 'today' ? 'vs yesterday' : period === 'week' ? 'vs last week' : period === 'month' ? 'vs last month' : 'vs previous period';
  if (stats.focusScoreTrend === null) return 'No planned time in the previous period';
  if (stats.focusScoreTrend === 0) return `No change ${label}`;
  return `${stats.focusScoreTrend > 0 ? '+' : ''}${stats.focusScoreTrend} pts ${label}`;
}

async function expectedStats(session: AppSession, period: StatsPeriod, habitSummaryDays = 7) {
  const store = await waitForStore(session, (value) => Object.keys(value.collections.blocks ?? {}).length >= 11);
  const now = new Date();
  const todayKey = toDateKey(now);
  const seasons = Object.values(store.collections.seasons ?? {}) as unknown as Season[];
  const goals = Object.values(store.collections.goals ?? {}) as unknown as Goal[];
  const milestones = Object.values(store.collections.milestones ?? {}) as unknown as Milestone[];
  const tasks = Object.values(store.collections.tasks ?? {}) as unknown as Task[];
  const blocks = Object.values(store.collections.blocks ?? {}) as unknown as Block[];
  const focusSessions = Object.values(store.collections.focusSessions ?? {}) as unknown as FocusSession[];
  return computeStats({
    period,
    todayKey,
    now,
    weekStartsOn: 'monday',
    season: activeSeason(seasons),
    goals,
    milestones,
    tasks,
    blocks,
    focusSessions,
    habitSummaryDays,
  });
}

test('stats page: periods, coach read, metrics, where time went, habits and customize', async () => {
  session = await launchApp();
  const { page } = session;
  const region = await openStats(page);

  const periodGroup = region.getByRole('group', { name: 'Stats period' });
  for (const label of ['Today', 'Week', 'Month', 'Season']) {
    await expect(periodGroup.getByRole('button', { name: label, exact: true })).toBeVisible();
  }
  await expect(periodGroup.getByRole('button', { name: 'Week', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('stats-range')).toContainText('This week ·');

  const week = await expectedStats(session, 'week');
  const coachRead = region.getByRole('region', { name: 'Coach read' });
  await expect(coachRead).toBeVisible();
  await expect(coachRead).toContainText(week.coachRead.label);
  await expect(coachRead).toContainText(week.coachRead.summary);
  for (const line of week.coachRead.goalLines) {
    await expect(coachRead).toContainText(line.goalName);
  }

  const focusedTime = region.getByRole('region', { name: 'Focused time' });
  await expect(focusedTime).toContainText(formatMinutes(week.focusedMinutes));
  await expect(focusedTime).toContainText(
    `${week.focusSessions} ${week.focusSessions === 1 ? 'session' : 'sessions'}`,
  );

  const focusScore = region.getByRole('region', { name: 'Focus score' });
  await expect(focusScore).toContainText(`${week.focusScore}%`);
  await expect(focusScore).toContainText('finished vs planned');
  await expect(focusScore).toContainText(expectedTrend(week, 'week'));
  await expect(focusScore).toContainText(
    `${formatMinutes(week.completedMinutes)} of ${formatMinutes(week.plannedMinutes)} planned minutes done`,
  );
  await expect(focusScore.getByRole('group', { name: 'Daily focus score' })).toBeVisible();

  const focusQuality = region.getByRole('region', { name: 'Focus quality' });
  await expect(focusQuality).toContainText(`${week.focusQuality}%`);
  await expect(focusQuality).toContainText(
    `average of ${week.focusQualitySessions} scored ${week.focusQualitySessions === 1 ? 'session' : 'sessions'}`,
  );

  const tasksCard = region.getByRole('region', { name: 'Tasks' });
  await expect(tasksCard).toContainText(`${week.openTasks} open`);

  const energy = region.getByRole('region', { name: 'Energy' });
  await expect(energy).toContainText('No ratings yet');

  const whereTimeWent = region.getByRole('region', { name: 'Where time went' });
  for (const entry of week.whereTimeWent) {
    await expect(whereTimeWent).toContainText(entry.goalName);
    await expect(whereTimeWent).toContainText(`${formatMinutes(entry.minutes)} · ${Math.round(entry.share * 100)}%`);
  }

  const focusByDay = region.getByRole('region', { name: 'Focus by day' });
  const focusedDay = week.daily.find((day) => day.focusedMinutes > 0);
  expect(focusedDay).toBeDefined();
  await expect(
    focusByDay.getByRole('img', { name: `${focusedDay?.dateKey}: ${focusedDay?.focusedMinutes} focused minutes` }),
  ).toBeVisible();

  const habits = region.getByRole('region', { name: 'Habits' });
  await expect(habits).toContainText('Morning run');
  await expect(habits.getByRole('img', { name: /Morning run day \d+ of last 7:/ })).toHaveCount(7);

  await periodGroup.getByRole('button', { name: 'Today', exact: true }).click();
  await expect(periodGroup.getByRole('button', { name: 'Today', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('stats-range')).toContainText('Today ·');
  const today = await expectedStats(session, 'today');
  await expect(region.getByRole('region', { name: 'Focused time' })).toContainText(
    `${today.focusSessions} ${today.focusSessions === 1 ? 'session' : 'sessions'}`,
  );
  await expect(region.getByRole('region', { name: 'Focus score' })).toContainText(`${today.focusScore}%`);
  await expect(region.getByRole('region', { name: 'Focus score' })).toContainText(expectedTrend(today, 'today'));
  if (today.focusSessions === 0) {
    await expect(region.getByRole('region', { name: 'Focus by day' })).toContainText(
      'No focus sessions in this period yet. Start one from a block or task.',
    );
  } else {
    await expect(region.getByRole('region', { name: 'Focus by day' })).toContainText('focused');
  }
  if (today.whereTimeWent.length === 0) {
    await expect(region.getByRole('region', { name: 'Where time went' })).toContainText(
      'No focused time or completed blocks in this period yet. Start a focus session from a block or task.',
    );
  } else {
    for (const entry of today.whereTimeWent) {
      await expect(region.getByRole('region', { name: 'Where time went' })).toContainText(entry.goalName);
    }
  }

  await periodGroup.getByRole('button', { name: 'Month', exact: true }).click();
  await expect(periodGroup.getByRole('button', { name: 'Month', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('stats-range')).toContainText('This month ·');
  const month = await expectedStats(session, 'month');
  await expect(region.getByRole('region', { name: 'Focus score' })).toContainText(`${month.focusScore}%`);
  await expect(
    region.getByRole('region', { name: 'Focus score' }).getByRole('img', { name: /focus score$/ }),
  ).toHaveCount(month.daily.length);

  await periodGroup.getByRole('button', { name: 'Season', exact: true }).click();
  await expect(periodGroup.getByRole('button', { name: 'Season', exact: true })).toHaveAttribute('aria-pressed', 'true');
  const season = await expectedStats(session, 'season');
  await expect(page.getByTestId('stats-range')).toContainText(`${season.range.label} ·`);
  await expect(region.getByRole('region', { name: 'Focus score' })).toContainText(`${season.focusScore}%`);
  const seasonBuckets = Math.ceil(season.daily.length / 7);
  await expect(
    region.getByRole('region', { name: 'Focus score' }).getByRole('group', { name: 'Weekly focus score' }).getByRole('img'),
  ).toHaveCount(seasonBuckets);
  await expect(
    region.getByRole('region', { name: 'Focus by day' }).getByRole('group', { name: 'Weekly focused minutes' }).getByRole('img'),
  ).toHaveCount(seasonBuckets);

  await periodGroup.getByRole('button', { name: 'Week', exact: true }).click();
  await expect(page.getByTestId('stats-range')).toContainText('This week ·');

  const habitSelect = habits.getByRole('combobox', { name: 'Habit summary days' });
  await habitSelect.selectOption('14');
  await expect(habits.getByRole('img', { name: /Morning run day \d+ of last 14:/ })).toHaveCount(14);
  await expect(habits).toContainText('of 14 days');
  await habitSelect.selectOption('30');
  await expect(habits.getByRole('img', { name: /Morning run day \d+ of last 30:/ })).toHaveCount(30);
  await expect(habits).toContainText('of 30 days');
  await habitSelect.selectOption('7');
  await expect(habits.getByRole('img', { name: /Morning run day \d+ of last 7:/ })).toHaveCount(7);
  await expect(habits).toContainText('of 7 days');

  await region.getByRole('button', { name: 'Customize', exact: true }).click();
  const whereCheckbox = page.getByRole('checkbox', { name: 'Where time went', exact: true });
  await expect(whereCheckbox).toBeChecked();
  await whereCheckbox.click();
  await expect(region.getByRole('region', { name: 'Where time went' })).toHaveCount(0);

  await page.reload();
  await page.waitForFunction(() => !document.body.innerText.includes('Loading…'));
  const reloaded = page.getByRole('region', { name: 'Stats', exact: true });
  await expect(reloaded).toBeVisible();
  await expect(reloaded.getByRole('region', { name: 'Coach read' })).toBeVisible();
  await expect(reloaded.getByRole('region', { name: 'Where time went' })).toHaveCount(0);
  await reloaded.getByRole('button', { name: 'Customize', exact: true }).click();
  await page.getByRole('checkbox', { name: 'Where time went', exact: true }).click();
  await expect(reloaded.getByRole('region', { name: 'Where time went' })).toBeVisible();
});

test('stats page: empty state on a fresh store, period switching and first data', async () => {
  session = await launchApp({ skipOnboarding: false });
  const { page } = session;
  const welcome = page.getByRole('dialog', { name: 'Welcome to Superfocus' });
  await expect(welcome).toBeVisible();
  await welcome.getByRole('button', { name: 'Start fresh', exact: true }).click();
  await welcome.getByRole('button', { name: 'Continue', exact: true }).click();
  await welcome.getByRole('button', { name: /I'll plan later/ }).click();
  await welcome.getByRole('button', { name: 'Skip tour', exact: true }).click();
  await expect(welcome).toBeHidden();

  const region = await openStats(page);
  await expect(region.getByRole('heading', { name: 'No stats for this period yet' })).toBeVisible();
  await expect(region).toContainText(
    'Plan a season, add blocks or tasks, or start a focus session, and your stats will show up here.',
  );
  await expect(region.getByRole('region', { name: 'Coach read' })).toHaveCount(0);

  const periodGroup = region.getByRole('group', { name: 'Stats period' });
  await periodGroup.getByRole('button', { name: 'Today', exact: true }).click();
  await expect(page.getByTestId('stats-range')).toContainText('Today ·');
  await expect(region.getByRole('heading', { name: 'No stats for this period yet' })).toBeVisible();
  await periodGroup.getByRole('button', { name: 'Month', exact: true }).click();
  await expect(page.getByTestId('stats-range')).toContainText('This month ·');
  await expect(region.getByRole('heading', { name: 'No stats for this period yet' })).toBeVisible();
  await periodGroup.getByRole('button', { name: 'Season', exact: true }).click();
  await expect(page.getByTestId('stats-range')).toHaveText('No active season');
  await expect(region.getByRole('heading', { name: 'No stats for this period yet' })).toBeVisible();

  await region.getByRole('button', { name: 'Plan your season', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Season', exact: true })).toBeVisible();
  await openStats(page);
  await region.getByRole('button', { name: 'Start a focus session', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Focus', exact: true })).toBeVisible();

  await navRail(page).getByRole('button', { name: 'New goal', exact: true }).click();
  const goalInput = navRail(page).getByRole('textbox', { name: 'New goal', exact: true });
  await goalInput.fill('Studio');
  await goalInput.press('Enter');
  await expect(navRail(page).getByRole('button', { name: 'Studio', exact: true })).toBeVisible();

  await navRail(page).getByRole('button', { name: 'Tasks', exact: true }).click();
  const tasksRegion = page.getByRole('region', { name: 'Tasks', exact: true });
  await expect(tasksRegion).toBeVisible();
  const studio = tasksRegion.getByRole('group', { name: 'Studio', exact: true });
  await studio.getByRole('button', { name: 'Add task', exact: true }).click();
  const newTask = studio.getByRole('textbox', { name: 'New task for Studio', exact: true });
  await newTask.fill('Write spec');
  await newTask.press('Enter');
  await studio.getByRole('button', { name: 'Complete Write spec', exact: true }).click();
  await waitForStore(session, (value) =>
    Object.values(value.collections.tasks ?? {}).some((task) => task.title === 'Write spec' && task.completedAt !== null),
  );

  const statsRegion = await openStats(page);
  await expect(statsRegion.getByRole('heading', { name: 'No stats for this period yet' })).toHaveCount(0);
  await expect(statsRegion.getByRole('region', { name: 'Coach read' })).toBeVisible();
  const tasksCard = statsRegion.getByRole('region', { name: 'Tasks' });
  await expect(tasksCard).toContainText('1');
  await expect(tasksCard).toContainText('0 open');
  await statsRegion.getByRole('group', { name: 'Stats period' }).getByRole('button', { name: 'Today', exact: true }).click();
  await expect(page.getByTestId('stats-range')).toContainText('Today ·');
  await expect(statsRegion.getByRole('region', { name: 'Tasks' })).toContainText('1');
});
