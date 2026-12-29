import { expect, test } from '@playwright/test';
import {
  calendarHeading,
  expectToast,
  expectedFocusTotals,
  focusScore,
  focusScoreText,
  launchApp,
  monthCellCount,
  navRail,
  setView,
  todayKey,
  viewButton,
  waitForStore,
  type AppSession,
} from './helpers';

let session: AppSession | undefined;

test.afterEach(async () => {
  if (session) {
    await session.close();
    await session.cleanup();
    session = undefined;
  }
});

test('launches, seeds sample data, and renders the shell', async () => {
  session = await launchApp();
  const { page } = session;

  await expect(page).toHaveTitle('Superfocus');
  await expect(page.getByRole('region', { name: 'Calendar' })).toBeVisible();
  await expect(navRail(page)).toBeVisible();
  await expect(page.getByRole('group', { name: 'Calendar view' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Kick off your Season', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Chat with Coach /', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Talk to Coach', exact: true })).toBeVisible();

  const store = await waitForStore(session, (value) => Object.keys(value.collections.blocks ?? {}).length === 11);
  expect(Object.keys(store.collections.seasons ?? {})).toHaveLength(1);
  expect(Object.keys(store.collections.goals ?? {})).toHaveLength(7);
  expect(Object.keys(store.collections.tasks ?? {})).toHaveLength(9);
  expect(Object.keys(store.collections.subtasks ?? {})).toHaveLength(4);
  expect(Object.keys(store.collections.blocks ?? {})).toHaveLength(11);
  expect(Object.keys(store.collections.focusSessions ?? {})).toHaveLength(1);
  expect(Object.keys(store.collections.journalEntries ?? {})).toHaveLength(1);

  for (const name of [
    "Get parents' OK for a limited PMT trial",
    'Fully backtest 5 PMT strategies',
    'Hit all planned research engineering milestones',
    'Be in a relationship with someone I see regularly',
    'Inbox',
    'Finance & Admin',
    'Health & Habits',
  ]) {
    await expect(navRail(page).getByRole('button', { name, exact: true })).toBeVisible();
  }

  await expect(viewButton(page, 'Week')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('week-header')).toContainText('Mon');
  await expect(page.getByTestId('week-header')).toContainText('Sun');
});

test('switches between Day, Week, and Month views', async () => {
  session = await launchApp();
  const { page } = session;
  const today = await todayKey(page);

  await setView(page, 'Day');
  await expect(page.getByTestId('focus-score-card')).toBeVisible();
  await expect(page.getByRole('complementary', { name: 'Right panel' })).toBeVisible();
  const totals = await expectedFocusTotals(session, today);
  expect(await focusScore(page)).toBe(focusScoreText(totals));
  await expect(page.getByText('As you make progress, what you actually did will appear here')).toBeVisible();

  await setView(page, 'Week');
  await expect(page.getByTestId('focus-score-card')).toHaveCount(0);
  await expect(page.getByRole('complementary', { name: 'Right panel' })).toHaveCount(0);
  for (const day of ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']) {
    await expect(page.getByTestId('week-header')).toContainText(day);
  }
  await expect(page.locator('[data-date]')).toHaveCount(7);

  await setView(page, 'Month');
  await expect(page.getByTestId('focus-score-card')).toHaveCount(0);
  await expect(page.locator('button[data-date]')).toHaveCount(monthCellCount(today));
  await expect(page.getByRole('button', { name: new RegExp(`^${today}, \\d+ blocks?$`) })).toBeVisible();
  await expect(page.getByText('Mon', { exact: true })).toBeVisible();
});

test('navigates days, weeks, and months with prev/next and Today', async () => {
  session = await launchApp();
  const { page } = session;
  const heading = calendarHeading(page);

  await setView(page, 'Day');
  const dayTitle = await heading.innerText();
  await page.getByRole('button', { name: 'Next day', exact: true }).click();
  await expect(heading).not.toHaveText(dayTitle);
  await expect(page.getByRole('button', { name: 'Today', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Today', exact: true }).click();
  await expect(heading).toHaveText(dayTitle);
  await page.getByRole('button', { name: 'Previous day', exact: true }).click();
  await expect(heading).not.toHaveText(dayTitle);
  await page.getByRole('button', { name: 'Today', exact: true }).click();
  await expect(heading).toHaveText(dayTitle);

  await setView(page, 'Week');
  const weekTitle = await heading.innerText();
  await page.getByRole('button', { name: 'Next week', exact: true }).click();
  await expect(heading).not.toHaveText(weekTitle);
  await page.getByRole('button', { name: 'Previous week', exact: true }).click();
  await expect(heading).toHaveText(weekTitle);

  await setView(page, 'Month');
  const monthTitle = await heading.innerText();
  await page.getByRole('button', { name: 'Next month', exact: true }).click();
  await expect(heading).not.toHaveText(monthTitle);
  await page.getByRole('button', { name: 'Previous month', exact: true }).click();
  await expect(heading).toHaveText(monthTitle);
});

test('keeps the current date when switching views from the top bar', async () => {
  session = await launchApp();
  const { page } = session;
  const heading = calendarHeading(page);

  await setView(page, 'Day');
  const todayTitle = await heading.innerText();
  await page.getByRole('button', { name: 'Next day', exact: true }).click();
  const nextTitle = await heading.innerText();
  expect(nextTitle).not.toBe(todayTitle);

  await setView(page, 'Week');
  await setView(page, 'Day');
  await expect(heading).toHaveText(nextTitle);
});

test('keyboard shortcuts switch views, navigate, clear selection, and toggle the right panel', async () => {
  session = await launchApp();
  const { page } = session;
  const heading = calendarHeading(page);
  const modifier = process.platform === 'darwin' ? 'Meta+b' : 'Control+b';

  await setView(page, 'Day');
  await page.keyboard.press('w');
  await expect(viewButton(page, 'Week')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('m');
  await expect(viewButton(page, 'Month')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('d');
  await expect(viewButton(page, 'Day')).toHaveAttribute('aria-pressed', 'true');

  const dayTitle = await heading.innerText();
  await page.keyboard.press('ArrowRight');
  await expect(heading).not.toHaveText(dayTitle);
  await page.keyboard.press('ArrowLeft');
  await expect(heading).toHaveText(dayTitle);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('t');
  await expect(heading).toHaveText(dayTitle);

  const panel = page.getByRole('complementary', { name: 'Right panel' });
  await expect(panel).toBeVisible();
  await page.keyboard.press(modifier);
  await expect(panel).toHaveCount(0);
  await page.keyboard.press(modifier);
  await expect(panel).toBeVisible();

  await page.locator('[data-block-id]').filter({ hasText: 'lunch' }).first().click();
  await expect(page.getByRole('region', { name: 'Block detail' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('region', { name: 'Block detail' })).toHaveCount(0);
});

test('collapses, expands, and resizes the navigation rail', async () => {
  session = await launchApp();
  const { page } = session;
  const nav = navRail(page);
  const width = async () => Math.round((await nav.boundingBox())?.width ?? 0);

  expect(await width()).toBe(224);
  await page.getByRole('button', { name: 'Collapse navigation', exact: true }).click();
  await expect.poll(width).toBe(56);
  await page.getByRole('button', { name: 'Expand navigation', exact: true }).click();
  await expect.poll(width).toBe(224);

  const separator = page.getByRole('separator', { name: 'Resize navigation rail' });
  const box = await separator.boundingBox();
  if (!box) throw new Error('No rail resize handle');
  await page.mouse.move(box.x + box.width / 2, box.y + 100);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 60, box.y + 100, { steps: 6 });
  await page.mouse.up();
  await expect.poll(width).toBe(284);

  await separator.dblclick();
  await expect.poll(width).toBe(224);
});

test('filters the calendar by goal and clears the filter', async () => {
  session = await launchApp();
  const { page } = session;
  await setView(page, 'Day');

  await navRail(page).getByRole('button', { name: 'Health & Habits', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Clear filter', exact: true })).toBeVisible();
  await expect(page.getByText(/Showing/)).toBeVisible();
  await expect(navRail(page).getByRole('button', { name: 'Health & Habits', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.locator('[data-block-id]').filter({ hasText: 'lunch' })).toHaveCount(1);
  await expect(
    page.getByRole('button', { name: 'Complete Configuring GitHub Copilot and Stripe tax settings', exact: true }),
  ).toHaveCount(0);

  await page.getByRole('button', { name: 'Clear filter', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Clear filter', exact: true })).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Complete Configuring GitHub Copilot and Stripe tax settings', exact: true }),
  ).toBeVisible();
});

test('adds a season goal and a support area from the navigation rail', async () => {
  session = await launchApp();
  const { page } = session;

  await page.getByRole('button', { name: 'New goal', exact: true }).click();
  const goalInput = page.getByRole('textbox', { name: 'New goal', exact: true });
  await goalInput.fill('Ship the clone');
  await goalInput.press('Enter');
  await expect(navRail(page).getByRole('button', { name: 'Ship the clone', exact: true })).toBeVisible();
  await expectToast(page, 'Added season goal “Ship the clone”');

  await page.getByRole('button', { name: 'New support area', exact: true }).click();
  const areaInput = page.getByRole('textbox', { name: 'New support area', exact: true });
  await areaInput.fill('Errands');
  await areaInput.press('Enter');
  await expect(navRail(page).getByRole('button', { name: 'Errands', exact: true })).toBeVisible();
  await expectToast(page, 'Added support area “Errands”');

  const store = await waitForStore(session, (value) => Object.keys(value.collections.goals ?? {}).length === 9);
  const names = Object.values(store.collections.goals ?? {}).map((goal) => goal.name);
  expect(names).toContain('Ship the clone');
  expect(names).toContain('Errands');
});

test('toggles the theme from the user menu and shows toasts from shell controls', async () => {
  session = await launchApp();
  const { page } = session;

  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await page.getByRole('button', { name: 'Switch to dark theme', exact: true }).click();
  await expect(page.locator('html')).toHaveClass(/dark/);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await page.getByRole('button', { name: 'Switch to light theme', exact: true }).click();
  await expect(page.locator('html')).not.toHaveClass(/dark/);

  await page.getByRole('button', { name: 'Kick off your Season', exact: true }).click();
  const kickoff = page.getByRole('dialog', { name: 'Season kickoff' });
  await expect(kickoff).toBeVisible();
  await kickoff.getByRole('button', { name: 'Close kickoff', exact: true }).click();
  await expect(kickoff).toBeHidden();
  await navRail(page).getByRole('button', { name: 'Season', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Season', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Season', level: 1 })).toBeVisible();
  await setView(page, 'Day');
  await expect(page.getByRole('region', { name: 'Calendar' })).toBeVisible();

  await page.getByRole('banner').getByRole('button', { name: 'Help us improve', exact: true }).click();
  await page.getByRole('button', { name: 'Request a feature', exact: true }).click();
  await expectToast(page, 'Thanks — feedback stays local in the clone.');

  await page.getByRole('button', { name: 'Download mobile app', exact: true }).click();
  await page.getByRole('button', { name: 'iPhone', exact: true }).click();
  await expectToast(page, 'The iOS companion lands in GTD-276.');

  const totals = await expectedFocusTotals(session, await todayKey(page));
  await page.getByRole('button', { name: 'Focus score', exact: true }).click();
  await expect(page.getByText(`${totals.completedMinutes} of ${totals.totalMinutes} planned minutes done`)).toBeVisible();
  await expect(
    page.getByText(`${totals.completedBlocks} tasks completed · ${totals.totalBlocks - totals.completedBlocks} remaining`),
  ).toBeVisible();
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: 'Chat with Coach /', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Coach', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Coach', level: 1 })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Talk to Coach', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Attach photo', exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const settings = page.getByRole('dialog', { name: 'Settings', exact: true });
  await expect(settings).toBeVisible();
  await expect(settings.getByRole('heading', { name: 'General settings' })).toBeVisible();
  await settings.getByRole('button', { name: 'Close settings', exact: true }).click();
  await expect(settings).toBeHidden();
});

test('navigates to Season, Toolkit, Tasks and Journal and back to the calendar', async () => {
  session = await launchApp();
  const { page } = session;

  for (const name of ['Season', 'Toolkit', 'Tasks', 'Journal']) {
    await navRail(page).getByRole('button', { name, exact: true }).click();
    await expect(page.getByRole('heading', { name, level: 1 })).toHaveText(name);
    await expect(navRail(page).getByRole('button', { name, exact: true })).toHaveAttribute('aria-current', 'page');
  }

  await navRail(page).getByRole('button', { name: 'Season', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Your manifesto, signed' })).toBeVisible();
  await expect(page.getByText('Day ', { exact: false }).first()).toBeVisible();
  await navRail(page).getByRole('button', { name: 'Tasks', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Season goals' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Support areas' })).toBeVisible();

  await navRail(page).getByRole('button', { name: 'Inbox', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Calendar' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Clear filter', exact: true })).toBeVisible();
});
