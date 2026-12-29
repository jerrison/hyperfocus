import { expect, test, type Page } from '@playwright/test';
import { seasonNameFor, toDateKey } from '@superfocus/core';
import { addDaysKey, launchApp, navRail, todayKey, waitForStore, type AppSession } from './helpers';

let session: AppSession | undefined;

test.afterEach(async () => {
  if (session) {
    await session.close();
    await session.cleanup();
    session = undefined;
  }
});

async function openSeason(page: Page) {
  await navRail(page).getByRole('button', { name: 'Season', exact: true }).click();
  const region = page.getByRole('region', { name: 'Season', exact: true });
  await expect(region).toBeVisible();
  return region;
}

async function wrapAndClose(page: Page, activeSession: AppSession) {
  await page.getByRole('button', { name: 'Wrap season', exact: true }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Season wrap' });
  await expect(dialog).toBeVisible();
  for (let card = 1; card <= 4; card += 1) {
    await expect(dialog).toContainText(`Card ${card} of 5`);
    await dialog.getByRole('button', { name: 'Next card', exact: true }).click();
  }
  await expect(dialog).toContainText('Card 5 of 5');
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await waitForStore(activeSession, (value) => {
    const seasons = Object.values(value.collections.seasons ?? {});
    const reports = Object.values(value.collections.coachReports ?? {});
    const notices = Object.values(value.collections.notices ?? {});
    return (
      seasons.some((season) => season.status === 'completed' && typeof season.wrappedAt === 'string') &&
      reports.some((report) => report.kind === 'season') &&
      notices.some((notice) => notice.type === 'season_report')
    );
  });
}

test('shows the active season and wraps it into a completed season', async () => {
  session = await launchApp();
  const { page } = session;
  const region = await openSeason(page);

  await expect(region.getByRole('heading', { name: 'Season', level: 1 })).toBeVisible();
  await expect(region.getByRole('heading', { name: 'Your manifesto, signed' })).toBeVisible();
  await expect(region).toContainText('Finish what matters. Protect the time that makes it real.');
  await expect(region).toContainText('Signed by Jerrison Li');
  await expect(region).toContainText(/Day \d+ of \d+/);
  await expect(
    region.getByRole('group', { name: "Get parents' OK for a limited PMT trial", exact: true }),
  ).toBeVisible();
  await expect(region.getByRole('group', { name: 'Health & Habits', exact: true })).toBeVisible();
  await expect(region.getByRole('button', { name: 'Complete milestone PMT trial approved', exact: true })).toBeVisible();

  await wrapAndClose(page, session);
  await expect(region.getByRole('heading', { name: "Let's kick off your Season" })).toBeVisible();
  await expect(region.getByRole('region', { name: 'Past seasons' })).toBeVisible();
  await expect(region.getByRole('button', { name: 'Kick off your Season', exact: true })).toBeVisible();
  await expect(region.getByRole('button', { name: 'Wrap season', exact: true })).toHaveCount(0);
  const store = await waitForStore(session, (value) => {
    const seasons = Object.values(value.collections.seasons ?? {});
    const reports = Object.values(value.collections.coachReports ?? {});
    return (
      seasons.length === 1 &&
      seasons[0]?.status === 'completed' &&
      typeof seasons[0]?.wrappedAt === 'string' &&
      reports.some((report) => report.kind === 'season')
    );
  });
  expect(Object.keys(store.collections.seasons ?? {}).length).toBe(1);
  const seasonReport = Object.values(store.collections.coachReports ?? {}).find((report) => report.kind === 'season');
  expect(seasonReport?.title).toContain('Season report');
  expect(seasonReport?.summary).toContain('ran 90 days');
  expect(Object.values(store.collections.notices ?? {}).some((notice) => notice.type === 'season_report')).toBe(true);
});

test('plans a season from the empty state and creates an active season', async () => {
  session = await launchApp();
  const { page } = session;
  const region = await openSeason(page);
  await wrapAndClose(page, session);

  await region.getByRole('button', { name: 'Kick off your Season', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Plan your season' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('Step 1 of 7');
  await dialog.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(dialog).toContainText('Step 2 of 7');
  await dialog.getByRole('button', { name: /Set your own/ }).click();
  await dialog.getByLabel('Season length in weeks').fill('6');
  await dialog.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(dialog).toContainText('Step 3 of 7');

  const parentsCheckbox = dialog.getByRole('checkbox', {
    name: "Select goal Get parents' OK for a limited PMT trial",
    exact: true,
  });
  await parentsCheckbox.click();
  await expect(parentsCheckbox).toBeChecked();
  const healthCheckbox = dialog.getByRole('checkbox', { name: 'Select goal Health & Habits', exact: true });
  await healthCheckbox.click();
  await expect(healthCheckbox).toBeChecked();
  await dialog.getByLabel('Add goal').fill('Run a half marathon');
  await dialog.getByRole('button', { name: 'Add goal', exact: true }).click();
  await expect(dialog).toContainText('Run a half marathon');
  await dialog.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(dialog).toContainText('Step 4 of 7');

  await dialog.getByLabel('Season ramble').fill('Run a half marathon and ship v2 of the product');
  await dialog.getByRole('button', { name: 'Shape my goals', exact: true }).click();
  await expect(dialog).toContainText('Step 5 of 7');
  await dialog.getByLabel(/^Answer: What does done look like/).fill('Finish the beta by March');
  await dialog.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(dialog).toContainText('Step 6 of 7');

  await dialog.getByLabel('Draft goal 1 name').fill('Run a half marathon in spring');
  await dialog.getByLabel('Draft goal 2 kind').selectOption('support');
  await dialog.getByLabel('Add goal').fill('Read 12 books');
  await dialog.getByRole('button', { name: 'Add goal', exact: true }).click();
  await dialog.getByRole('button', { name: 'Remove goal Health & Habits', exact: true }).click();
  await dialog.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(dialog).toContainText('Step 7 of 7');

  const manifesto = dialog.getByLabel('Manifesto');
  await expect(manifesto).toHaveValue(
    /I commit to Get parents' OK for a limited PMT trial, Run a half marathon in spring, Ship v2 of the product, and Read 12 books\./,
  );
  await expect(manifesto).toHaveValue(/What success looks like: Finish the beta by March/);
  await dialog.getByLabel('Signer name').fill('Jerrison');
  await dialog.getByRole('button', { name: 'Sign my commitment', exact: true }).click();

  const today = await todayKey(page);
  const expectedName = seasonNameFor(toDateKey(new Date()));
  const ready = page.getByRole('dialog', { name: 'Season ready' });
  await expect(ready).toBeVisible();
  await expect(ready).toContainText('Your season is live');
  await expect(ready).toContainText(expectedName);
  await expect(ready).toContainText('3 goals');
  await ready.getByRole('button', { name: 'Open my season', exact: true }).click();
  await expect(ready).toHaveCount(0);

  await expect(region).toContainText('Day 1 of 42');
  await expect(region.getByRole('group', { name: 'Run a half marathon in spring', exact: true })).toBeVisible();
  await expect(region.getByRole('group', { name: 'Read 12 books', exact: true })).toBeVisible();
  await expect(region.getByRole('group', { name: 'Ship v2 of the product', exact: true })).toBeVisible();
  await expect(region.getByRole('group', { name: 'Health & Habits', exact: true })).toBeVisible();
  await expect(region.getByRole('group', { name: 'Fully backtest 5 PMT strategies', exact: true })).toBeVisible();

  const store = await waitForStore(session, (value) => {
    const seasons = Object.values(value.collections.seasons ?? {});
    return seasons.length === 2 && seasons.some((season) => season.status === 'active' && season.number === 2);
  });
  const seasons = Object.values(store.collections.seasons ?? {});
  const active = seasons.find((season) => season.status === 'active');
  expect(active?.startDate).toBe(today);
  expect(active?.endDate).toBe(addDaysKey(today, 41));
  expect(active?.manifestoSignerName).toBe('Jerrison');
  expect(active?.keepCoachMemory).toBe(true);
  expect(Object.keys(store.collections.seasonPlans ?? {}).length).toBe(0);
  const goals = Object.values(store.collections.goals ?? {});
  const byName = (name: string) => goals.find((goal) => goal.name === name);
  expect(byName("Get parents' OK for a limited PMT trial")?.kind).toBe('season');
  expect(byName('Run a half marathon in spring')?.kind).toBe('season');
  expect(byName('Read 12 books')?.kind).toBe('season');
  expect(byName('Ship v2 of the product')?.kind).toBe('support');
  expect(byName('Health & Habits')?.kind).toBe('support');
  expect(byName('Fully backtest 5 PMT strategies')?.kind).toBe('support');
});

test('restarts the season with goal handoff and coach memory choice', async () => {
  session = await launchApp();
  const { page } = session;
  const region = await openSeason(page);

  await region.getByRole('button', { name: 'Restart season', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Restart season' });
  await expect(dialog).toBeVisible();
  const completedParents = dialog.getByRole('button', {
    name: "Completed this season: Get parents' OK for a limited PMT trial",
    exact: true,
  });
  await completedParents.click();
  await expect(completedParents).toHaveAttribute('aria-pressed', 'true');
  const relationshipActions = dialog.getByRole('group', {
    name: 'Action for Be in a relationship with someone I see regularly',
    exact: true,
  });
  await relationshipActions.getByRole('button', { name: 'Archive', exact: true }).click();
  const backtestActions = dialog.getByRole('group', {
    name: 'Action for Fully backtest 5 PMT strategies',
    exact: true,
  });
  await backtestActions.getByRole('button', { name: 'New target', exact: true }).click();
  await dialog.getByRole('checkbox', { name: 'Coach keeps what it knows about you', exact: true }).uncheck();
  await dialog.getByRole('button', { name: 'Continue to season planning', exact: true }).click();

  const planDialog = page.getByRole('dialog', { name: 'Plan your season' });
  await expect(planDialog).toBeVisible();
  await expect(planDialog).toContainText('Step 2 of 7');
  await planDialog.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(planDialog).toContainText('Step 3 of 7');
  await expect(
    planDialog.getByRole('checkbox', { name: "Select goal Get parents' OK for a limited PMT trial", exact: true }),
  ).toBeChecked();
  await expect(
    planDialog.getByRole('checkbox', { name: 'Select goal Fully backtest 5 PMT strategies', exact: true }),
  ).toBeChecked();
  await expect(
    planDialog.getByRole('checkbox', { name: 'Select goal Hit all planned research engineering milestones', exact: true }),
  ).toBeChecked();
  await expect(
    planDialog.getByRole('checkbox', {
      name: 'Select goal Be in a relationship with someone I see regularly',
      exact: true,
    }),
  ).toHaveCount(0);
  await planDialog.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(planDialog).toContainText('Step 4 of 7');
  await planDialog.getByLabel('Season ramble').fill('Finish the PMT trial and rest more');
  await planDialog.getByRole('button', { name: 'Shape my goals', exact: true }).click();
  await expect(planDialog).toContainText('Step 5 of 7');
  await planDialog.getByRole('button', { name: 'Skip the questions', exact: true }).click();
  await expect(planDialog).toContainText('Step 6 of 7');
  await planDialog.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(planDialog).toContainText('Step 7 of 7');
  await planDialog.getByRole('button', { name: 'Sign my commitment', exact: true }).click();

  const ready = page.getByRole('dialog', { name: 'Season ready' });
  await expect(ready).toBeVisible();
  await ready.getByRole('button', { name: 'Open my season', exact: true }).click();
  await expect(ready).toHaveCount(0);
  await expect(region).toContainText('Day 1 of 84');

  const store = await waitForStore(session, (value) => {
    const seasons = Object.values(value.collections.seasons ?? {});
    const reports = Object.values(value.collections.coachReports ?? {});
    return (
      seasons.length === 2 &&
      seasons.some((season) => season.status === 'active' && season.number === 2) &&
      reports.some((report) => report.kind === 'season')
    );
  });
  const seasons = Object.values(store.collections.seasons ?? {});
  const active = seasons.find((season) => season.status === 'active');
  expect(active?.keepCoachMemory).toBe(false);
  expect(seasons.filter((season) => season.status === 'completed').length).toBe(1);
  const seasonReport = Object.values(store.collections.coachReports ?? {}).find((report) => report.kind === 'season');
  expect(seasonReport?.summary).toContain('of 5 tasks');
  expect(Object.values(store.collections.notices ?? {}).some((notice) => notice.type === 'season_report')).toBe(true);
  const goals = Object.values(store.collections.goals ?? {});
  const byName = (name: string) => goals.find((goal) => goal.name === name);
  expect(byName("Get parents' OK for a limited PMT trial")?.completedAt).not.toBeNull();
  expect(byName("Get parents' OK for a limited PMT trial")?.archived).toBe(false);
  expect(byName('Fully backtest 5 PMT strategies')?.completedAt).toBeNull();
  expect(byName('Be in a relationship with someone I see regularly')?.archived).toBe(true);
});

test('starts planning the next season from the wrap flow with current goals preselected', async () => {
  session = await launchApp();
  const { page } = session;
  const region = await openSeason(page);

  await region.getByRole('button', { name: 'Wrap season', exact: true }).first().click();
  const wrap = page.getByRole('dialog', { name: 'Season wrap' });
  for (let card = 1; card <= 4; card += 1) {
    await wrap.getByRole('button', { name: 'Next card', exact: true }).click();
  }
  await expect(wrap).toContainText('Card 5 of 5');
  await wrap.getByRole('button', { name: 'Plan my next season', exact: true }).click();

  const dialog = page.getByRole('dialog', { name: 'Plan your season' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('Step 2 of 7');
  await dialog.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(dialog).toContainText('Step 3 of 7');
  await expect(
    dialog.getByRole('checkbox', { name: "Select goal Get parents' OK for a limited PMT trial", exact: true }),
  ).toBeChecked();
  await expect(
    dialog.getByRole('checkbox', { name: 'Select goal Fully backtest 5 PMT strategies', exact: true }),
  ).toBeChecked();
  await expect(
    dialog.getByRole('checkbox', { name: 'Select goal Hit all planned research engineering milestones', exact: true }),
  ).toBeChecked();
  await expect(
    dialog.getByRole('checkbox', {
      name: 'Select goal Be in a relationship with someone I see regularly',
      exact: true,
    }),
  ).toBeChecked();
  await expect(
    dialog.getByRole('checkbox', { name: 'Select goal Health & Habits', exact: true }),
  ).not.toBeChecked();
  await waitForStore(session, (value) => {
    const seasons = Object.values(value.collections.seasons ?? {});
    return seasons.some((season) => season.status === 'completed' && typeof season.wrappedAt === 'string');
  });
});

test('kicks off coaching from the top bar and season planning from the Season page when there is no active season', async () => {
  session = await launchApp();
  const { page } = session;
  const region = await openSeason(page);
  await wrapAndClose(page, session);
  await expect(region.getByRole('heading', { name: "Let's kick off your Season" })).toBeVisible();

  await page.getByRole('banner').getByRole('button', { name: 'Kick off your Season', exact: true }).click();
  const kickoff = page.getByRole('dialog', { name: 'Season kickoff' });
  await expect(kickoff).toBeVisible();
  await kickoff.getByRole('button', { name: 'Close kickoff', exact: true }).click();
  await expect(kickoff).toHaveCount(0);

  await region.getByRole('button', { name: 'Kick off your Season', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Plan your season' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('Step 1 of 7');
  await dialog.getByRole('button', { name: 'Exit season planning', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(region).toBeVisible();
});
