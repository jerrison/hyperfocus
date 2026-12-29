import { expect, test } from '@playwright/test';
import {
  addDaysKey,
  addFocusDelta,
  blockCard,
  blockCardInColumn,
  blockDetail,
  blockLabel,
  blockLabelInColumn,
  calendarHeading,
  column,
  createBlockAt,
  dragBlock,
  expectToast,
  expectedFocusTotals,
  focusScore,
  focusScoreText,
  launchApp,
  mondayOf,
  navRail,
  resizeBlock,
  scrollGrid,
  setView,
  todayKey,
  viewButton,
  waitForBlock,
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

test('creates a block by double-clicking the day column and edits it in Block detail', async () => {
  session = await launchApp();
  const { page } = session;
  const today = await todayKey(page);

  await setView(page, 'Day');
  const initial = await expectedFocusTotals(session, today);
  await createBlockAt(page, today, 16);

  const card = blockLabel(page, 'New block');
  await expect(card).toHaveAttribute('aria-label', 'New block, 16:00 - 17:00');
  const detail = blockDetail(page);
  const titleInput = detail.getByLabel('Block title');
  await expect(titleInput).toHaveValue('New block');

  await titleInput.fill('Write spec');
  await titleInput.press('Enter');
  await expect(blockLabel(page, 'Write spec')).toHaveAttribute('aria-label', 'Write spec, 16:00 - 17:00');

  const typeGroup = detail.getByRole('group', { name: 'Block type' });
  await typeGroup.getByRole('button', { name: 'Event', exact: true }).click();
  await expect(blockCard(page, 'Write spec')).toHaveAttribute('data-block-type', 'event');
  await typeGroup.getByRole('button', { name: 'Protected', exact: true }).click();
  await expect(blockCard(page, 'Write spec')).toHaveAttribute('data-block-type', 'protected');
  await typeGroup.getByRole('button', { name: 'Task', exact: true }).click();
  await expect(blockCard(page, 'Write spec')).toHaveAttribute('data-block-type', 'task');

  await detail.getByLabel('Block goal').selectOption({ label: 'Fully backtest 5 PMT strategies' });
  await detail.getByLabel('Block notes').fill('Bring the spec and the numbers');
  await detail.getByLabel('Block notes').blur();

  let store = await waitForStore(session, (value) => {
    const blocks = Object.values(value.collections.blocks ?? {});
    return blocks.some((block) => block.title === 'Write spec' && block.notes === 'Bring the spec and the numbers');
  });
  const goals = Object.values(store.collections.goals ?? {});
  const backtestGoal = goals.find((goal) => goal.name === 'Fully backtest 5 PMT strategies');
  const edited = Object.values(store.collections.blocks ?? {}).find((block) => block.title === 'Write spec');
  expect(edited?.goalId).toBe(backtestGoal?.id);
  expect(edited?.type).toBe('task');

  const withBlock = (minutes: number) =>
    addFocusDelta(initial, {
      completedMinutes: minutes,
      totalMinutes: minutes,
      completedBlocks: 1,
      totalBlocks: 1,
    });

  await detail.getByRole('switch', { name: 'Completed', exact: true }).click();
  await expect.poll(() => focusScore(page)).toBe(focusScoreText(withBlock(60)));

  await detail.getByLabel('Start time').fill('15:00');
  await expect(blockLabel(page, 'Write spec')).toHaveAttribute('aria-label', 'Write spec, 15:00 - 17:00');
  await detail.getByLabel('End time').fill('16:30');
  await expect(blockLabel(page, 'Write spec')).toHaveAttribute('aria-label', 'Write spec, 15:00 - 16:30');
  await expect.poll(() => focusScore(page)).toBe(focusScoreText(withBlock(90)));

  await detail.getByRole('switch', { name: 'All-day', exact: true }).click();
  await expect(page.getByTestId('all-day-row')).toContainText('Write spec');
  await expect(detail.getByText(`All-day · ${today}`)).toBeVisible();
  await expect(detail.getByLabel('Start time')).toHaveCount(0);
  await expect.poll(() => focusScore(page)).toBe(focusScoreText(initial));

  await detail.getByRole('switch', { name: 'All-day', exact: true }).click();
  await expect(blockLabel(page, 'Write spec')).toHaveAttribute('aria-label', 'Write spec, 09:00 - 10:00');
  await expect.poll(() => focusScore(page)).toBe(focusScoreText(withBlock(60)));

  await detail.getByRole('button', { name: 'Delete block', exact: true }).click();
  await expectToast(page, 'Deleted block.');
  await expect(page.locator('[data-block-id]').filter({ hasText: 'Write spec' })).toHaveCount(0);
  await expect(detail).toHaveCount(0);
  await expect.poll(() => focusScore(page)).toBe(focusScoreText(initial));

  store = await waitForStore(session, (value) => Object.keys(value.collections.blocks ?? {}).length === 11);
  expect(Object.values(store.collections.blocks ?? {}).some((block) => block.title === 'Write spec')).toBe(false);
});

test('moves and resizes blocks with 0.25h snapping and a 15 minute minimum', async () => {
  session = await launchApp();
  const { page } = session;
  const today = await todayKey(page);

  await setView(page, 'Day');
  await createBlockAt(page, today, 16);
  await expect(blockLabel(page, 'New block')).toHaveAttribute('aria-label', 'New block, 16:00 - 17:00');

  await dragBlock(page, 'New block', { y: 72 });
  await expect(blockLabel(page, 'New block')).toHaveAttribute('aria-label', 'New block, 17:00 - 18:00');

  await dragBlock(page, 'New block', { y: 18 });
  await expect(blockLabel(page, 'New block')).toHaveAttribute('aria-label', 'New block, 17:15 - 18:15');

  await dragBlock(page, 'New block', { y: 10 });
  await expect(blockLabel(page, 'New block')).toHaveAttribute('aria-label', 'New block, 17:30 - 18:30');

  await dragBlock(page, 'New block', { y: 3 });
  await expect(blockLabel(page, 'New block')).toHaveAttribute('aria-label', 'New block, 17:30 - 18:30');

  await resizeBlock(page, 'New block', 'end', 36);
  await expect(blockLabel(page, 'New block')).toHaveAttribute('aria-label', 'New block, 17:30 - 19:00');

  await resizeBlock(page, 'New block', 'start', -36);
  await expect(blockLabel(page, 'New block')).toHaveAttribute('aria-label', 'New block, 17:00 - 19:00');

  await resizeBlock(page, 'New block', 'end', -1000);
  await expect(blockLabel(page, 'New block')).toHaveAttribute('aria-label', 'New block, 17:00 - 17:15');

  await resizeBlock(page, 'New block', 'end', 36);
  await expect(blockLabel(page, 'New block')).toHaveAttribute('aria-label', 'New block, 17:00 - 17:45');

  await resizeBlock(page, 'New block', 'end', -1000);
  await expect(blockLabel(page, 'New block')).toHaveAttribute('aria-label', 'New block, 17:00 - 17:15');

  const store = await waitForStore(session, (value) => {
    const blocks = Object.values(value.collections.blocks ?? {});
    const block = blocks.find((item) => item.title === 'New block');
    if (!block) return false;
    const start = new Date(String(block.startTime));
    const end = new Date(String(block.endTime));
    return start.getHours() === 17 && start.getMinutes() === 0 && end.getHours() === 17 && end.getMinutes() === 15;
  });
  expect(Object.keys(store.collections.blocks ?? {})).toHaveLength(12);
});

test('completes a scheduled task block together with its task and keeps it out of the reality lane', async () => {
  session = await launchApp();
  const { page } = session;
  const today = await todayKey(page);
  const monday = mondayOf(today);
  const offset = Math.round(
    (new Date(`${today}T12:00:00`).getTime() - new Date(`${monday}T12:00:00`).getTime()) / 86_400_000,
  );

  await setView(page, 'Day');
  for (let index = 0; index < offset; index += 1) {
    await page.keyboard.press('ArrowLeft');
  }
  await expect(calendarHeading(page)).toContainText('Mon');
  await expect(page.getByRole('button', { name: 'Complete Morning run', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Complete Backtest PMT strategy v2', exact: true })).toHaveCount(1);
  const initial = await expectedFocusTotals(session, monday);
  expect(await focusScore(page)).toBe(focusScoreText(initial));

  await page.getByRole('button', { name: 'Complete Backtest PMT strategy v2', exact: true }).click();
  const completed = addFocusDelta(initial, { completedMinutes: 90, completedBlocks: 1 });
  await expect.poll(() => focusScore(page)).toBe(focusScoreText(completed));

  await waitForStore(session, (value) => {
    const tasks = Object.values(value.collections.tasks ?? {});
    const task = tasks.find((item) => item.title === 'Backtest PMT strategy v2');
    const blocks = Object.values(value.collections.blocks ?? {});
    const block = blocks.find((item) => item.title === 'Backtest PMT strategy v2');
    return Boolean(task?.completedAt) && block?.isCompleted === true;
  });
});

test('completes blocks and planned tasks and updates the focus score', async () => {
  session = await launchApp();
  const { page } = session;
  const today = await todayKey(page);

  await setView(page, 'Day');
  const initial = await expectedFocusTotals(session, today);
  expect(await focusScore(page)).toBe(focusScoreText(initial));

  await createBlockAt(page, today, 16);
  await page.getByRole('button', { name: 'Complete New block', exact: true }).click();
  const withNewBlock = addFocusDelta(initial, {
    completedMinutes: 60,
    totalMinutes: 60,
    completedBlocks: 1,
    totalBlocks: 1,
  });
  await expect.poll(() => focusScore(page)).toBe(focusScoreText(withNewBlock));
  await expect(page.getByRole('button', { name: 'Reopen New block', exact: true })).toBeVisible();

  await page
    .getByRole('button', { name: 'Complete Configuring GitHub Copilot and Stripe tax settings', exact: true })
    .click();
  const withPlannedTask = addFocusDelta(withNewBlock, { completedMinutes: 60, completedBlocks: 1 });
  await expect.poll(() => focusScore(page)).toBe(focusScoreText(withPlannedTask));
  await expect(
    page.getByRole('button', { name: 'Complete Configuring GitHub Copilot and Stripe tax settings', exact: true }),
  ).toHaveCount(0);

  await page.getByRole('button', { name: 'Reopen New block', exact: true }).click();
  await expect.poll(() => focusScore(page)).toBe(focusScoreText(withNewBlock));

  const store = await waitForStore(session, (value) => {
    const tasks = Object.values(value.collections.tasks ?? {});
    const task = tasks.find((item) => item.title === 'Configuring GitHub Copilot and Stripe tax settings');
    return Boolean(task?.completedAt);
  });
  const blocks = Object.values(store.collections.blocks ?? {});
  expect(blocks.find((block) => block.title === 'New block')?.isCompleted).toBe(false);
});

test('completes a single occurrence of a recurring block', async () => {
  session = await launchApp();
  const { page } = session;
  const today = await todayKey(page);

  await setView(page, 'Week');
  await scrollGrid(page, 11 * 72 - 300);
  await blockCardInColumn(page, today, 'lunch').click();
  await page.keyboard.press('d');
  const detail = blockDetail(page);
  await expect(detail.getByText('Repeats (FREQ=DAILY)')).toBeVisible();
  await expect(detail.getByRole('button', { name: 'Delete this occurrence', exact: true })).toBeVisible();

  await detail.getByRole('switch', { name: 'Completed', exact: true }).click();
  await expect(detail.getByRole('button', { name: 'Delete block', exact: true })).toBeVisible();
  await expect(detail.getByText('Repeats (FREQ=DAILY)')).toHaveCount(0);

  const store = await waitForStore(session, (value) => Object.keys(value.collections.blocks ?? {}).length === 12);
  const blocks = Object.values(store.collections.blocks ?? {});
  const series = blocks.find((block) => block.title === 'lunch' && block.recurrence === 'FREQ=DAILY');
  const single = blocks.find((block) => block.title === 'lunch' && block.recurrence === null);
  expect(series?.recurrenceExceptions).toContain(today);
  expect(single?.isCompleted).toBe(true);
  const singleStart = new Date(String(single?.startTime));
  expect(singleStart.getHours()).toBe(11);
  expect(singleStart.getMinutes()).toBe(15);

  await setView(page, 'Week');
  await expect(page.locator('[data-block-id]').filter({ hasText: 'lunch' })).toHaveCount(7);
  await expect(page.locator('[data-block-id]').filter({ hasText: 'lunch' }).locator('.line-through')).toHaveCount(1);
});

test('deletes a single occurrence and then the series of a recurring block', async () => {
  session = await launchApp();
  const { page } = session;
  const today = await todayKey(page);
  const monday = mondayOf(today);
  const tuesday = addDaysKey(monday, 1);
  const wednesday = addDaysKey(monday, 2);

  await setView(page, 'Week');
  await scrollGrid(page, 11 * 72 - 300);
  await blockCardInColumn(page, tuesday, 'lunch').click();
  await page.keyboard.press('d');
  await blockDetail(page).getByRole('button', { name: 'Delete this occurrence', exact: true }).click();
  await expectToast(page, 'Removed this occurrence.');
  await expect(blockDetail(page)).toHaveCount(0);

  await waitForStore(session, (value) => {
    const series = Object.values(value.collections.blocks ?? {}).find(
      (block) => block.title === 'lunch' && block.recurrence === 'FREQ=DAILY',
    );
    return Array.isArray(series?.recurrenceExceptions) && series.recurrenceExceptions.includes(tuesday);
  });

  await setView(page, 'Week');
  await expect(page.locator('[data-block-id]').filter({ hasText: 'lunch' })).toHaveCount(6);

  await scrollGrid(page, 11 * 72 - 300);
  await blockCardInColumn(page, wednesday, 'lunch').click();
  await page.keyboard.press('d');
  await blockDetail(page).getByRole('button', { name: 'Delete series', exact: true }).click();
  await expectToast(page, 'Deleted block.');

  const store = await waitForStore(session, (value) => {
    const blocks = Object.values(value.collections.blocks ?? {});
    return blocks.filter((block) => block.title === 'lunch').length === 0;
  });
  expect(Object.keys(store.collections.blocks ?? {})).toHaveLength(10);
});

test('moves blocks across days and times in Week view', async () => {
  session = await launchApp();
  const { page } = session;
  const today = await todayKey(page);
  const monday = mondayOf(today);
  const tuesday = addDaysKey(monday, 1);

  await setView(page, 'Week');
  await scrollGrid(page, 13 * 72 - 300);
  const mondayBox = await column(page, monday).boundingBox();
  if (!mondayBox) throw new Error('No Monday column');

  await dragBlock(page, 'Backtest PMT strategy v2', { x: mondayBox.width, y: 0 }, { scrollTo: 13 * 72 - 300 });
  await expect(blockLabelInColumn(page, tuesday, 'Backtest PMT strategy v2')).toHaveAttribute(
    'aria-label',
    'Backtest PMT strategy v2, 13:00 - 14:30',
  );

  await dragBlock(page, 'Backtest PMT strategy v2', { y: 72 }, { scrollTo: 13 * 72 - 300 });
  await expect(blockLabelInColumn(page, tuesday, 'Backtest PMT strategy v2')).toHaveAttribute(
    'aria-label',
    'Backtest PMT strategy v2, 14:00 - 15:30',
  );

  const store = await waitForStore(session, (value) => {
    const block = Object.values(value.collections.blocks ?? {}).find((item) => item.title === 'Backtest PMT strategy v2');
    if (!block) return false;
    const start = new Date(String(block.startTime));
    return (
      start.getFullYear() === Number(tuesday.slice(0, 4)) &&
      start.getMonth() === Number(tuesday.slice(5, 7)) - 1 &&
      start.getDate() === Number(tuesday.slice(8, 10)) &&
      start.getHours() === 14 &&
      start.getMinutes() === 0
    );
  });
  expect(Object.keys(store.collections.blocks ?? {})).toHaveLength(11);
});

test('lays out overlapping blocks in lanes in Week view', async () => {
  session = await launchApp();
  const { page } = session;
  const today = await todayKey(page);
  const tuesday = addDaysKey(mondayOf(today), 1);

  await setView(page, 'Week');
  await scrollGrid(page, 18 * 72 - 300);
  const dinner = blockCardInColumn(page, tuesday, 'Dinner at Aziza');
  const reservation = blockCardInColumn(page, tuesday, 'Reservation at Aziza');
  const dinnerBox = await dinner.boundingBox();
  const reservationBox = await reservation.boundingBox();
  if (!dinnerBox || !reservationBox) throw new Error('Overlapping blocks not rendered');
  expect(reservationBox.x).toBeGreaterThan(dinnerBox.x + 10);
  expect(dinnerBox.width).toBeGreaterThan(reservationBox.width);
  expect(reservationBox.x + reservationBox.width).toBeGreaterThan(dinnerBox.x + dinnerBox.width - 2);
});

test('moves contained blocks with protected time and respects the setting', async () => {
  session = await launchApp();
  const { page } = session;
  const today = await todayKey(page);
  const monday = mondayOf(today);

  await setView(page, 'Week');
  await createBlockAt(page, monday, 16, { detail: false });
  await page.keyboard.press('d');
  const detail = blockDetail(page);
  await detail.getByLabel('Start time').fill('09:30');
  await waitForBlock(session, 'New block', (block) => {
    const start = new Date(String(block.startTime));
    return start.getHours() === 9 && start.getMinutes() === 30;
  });
  await expect(detail.getByLabel('Start time')).toHaveValue('09:30');
  await detail.getByLabel('End time').fill('10:30');
  await waitForBlock(session, 'New block', (block) => {
    const end = new Date(String(block.endTime));
    return end.getHours() === 10 && end.getMinutes() === 30;
  });
  await calendarHeading(page).click();
  await page.keyboard.press('w');

  await scrollGrid(page, 9 * 72 - 300);
  await dragBlock(page, 'Deep work', { y: 72 }, { scrollTo: 9 * 72 - 300, grabY: 10 });
  const scopeDialog = page.getByTestId('recurrence-scope-dialog');
  await expect(scopeDialog).toBeVisible();
  await scopeDialog.locator('[data-scope="occurrence"]').click();
  await expect(blockLabelInColumn(page, monday, 'New block')).toHaveAttribute('aria-label', 'New block, 10:30 - 11:30');

  let store = await waitForStore(session, (value) => {
    const blocks = Object.values(value.collections.blocks ?? {});
    const contained = blocks.find((block) => block.title === 'New block');
    const protectedSingle = blocks.find((block) => block.title === 'Deep work' && block.recurrence === null);
    if (!contained || !protectedSingle) return false;
    const start = new Date(String(contained.startTime));
    const protectedStart = new Date(String(protectedSingle.startTime));
    return (
      start.getHours() === 10 &&
      start.getMinutes() === 30 &&
      protectedStart.getHours() === 10 &&
      protectedStart.getMinutes() === 0
    );
  });
  const protectedSingle = Object.values(store.collections.blocks ?? {}).find(
    (block) => block.title === 'Deep work' && block.recurrence === null,
  );
  const protectedStart = new Date(String(protectedSingle?.startTime));
  expect(protectedStart.getHours()).toBe(10);
  expect(protectedStart.getMinutes()).toBe(0);

  await page.getByRole('button', { name: 'Protected time', exact: true }).click();
  await page.getByRole('switch', { name: 'Move blocks with protected time', exact: true }).click();
  await page.keyboard.press('Escape');

  await dragBlock(page, 'Deep work', { y: 72 }, { scrollTo: 10 * 72 - 300, grabY: 10 });
  await expect(blockLabelInColumn(page, monday, 'Deep work')).toHaveAttribute('aria-label', 'Deep work, 11:00 - 13:00');
  await expect(blockLabelInColumn(page, monday, 'New block')).toHaveAttribute('aria-label', 'New block, 10:30 - 11:30');

  store = await waitForStore(session, (value) => {
    const blocks = Object.values(value.collections.blocks ?? {});
    const protectedBlock = blocks.find((block) => block.title === 'Deep work' && block.recurrence === null);
    if (!protectedBlock) return false;
    const start = new Date(String(protectedBlock.startTime));
    return start.getHours() === 11 && start.getMinutes() === 0;
  });
  const contained = Object.values(store.collections.blocks ?? {}).find((block) => block.title === 'New block');
  const containedStart = new Date(String(contained?.startTime));
  expect(containedStart.getHours()).toBe(10);
  expect(containedStart.getMinutes()).toBe(30);
});

test('shows and hides protected time and the reality lane from the calendar popovers', async () => {
  session = await launchApp();
  const { page } = session;

  await setView(page, 'Week');
  const protectedCards = page.locator('[data-block-id][data-block-type="protected"]');
  await expect(protectedCards).toHaveCount(5);

  await page.getByRole('button', { name: 'Protected time', exact: true }).click();
  await expect(page.getByText('Protected time', { exact: true }).last()).toBeVisible();
  await page.getByRole('switch', { name: 'Show protected time', exact: true }).click();
  await expect(protectedCards).toHaveCount(0);
  await page.getByRole('switch', { name: 'Show protected time', exact: true }).click();
  await expect(protectedCards).toHaveCount(5);
  await page.keyboard.press('Escape');

  await setView(page, 'Day');
  const placeholder = page.getByText('As you make progress, what you actually did will appear here');
  await expect(placeholder).toBeVisible();
  await page.getByRole('button', { name: 'Reality Tracking', exact: true }).click();
  await page.getByRole('switch', { name: 'Show reality lane in Day view', exact: true }).click();
  await expect(placeholder).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Complete Configuring GitHub Copilot and Stripe tax settings', exact: true }),
  ).toHaveCount(0);
  await page.getByRole('switch', { name: 'Show reality lane in Day view', exact: true }).click();
  await expect(placeholder).toBeVisible();
  await page.keyboard.press('Escape');
});

test('changes display density and clock format', async () => {
  session = await launchApp();
  const { page } = session;
  const gridHeight = () =>
    page.evaluate(() => Math.round(document.querySelector('.calendar-content > div')?.getBoundingClientRect().height ?? 0));

  await setView(page, 'Day');
  expect(await gridHeight()).toBe(1728);
  await expect(page.locator('[data-block-id]').filter({ hasText: 'lunch' }).locator('[data-block-select]')).toHaveAttribute(
    'aria-label',
    'lunch, 11:15 - 12:30',
  );

  await page.getByRole('button', { name: 'Display settings', exact: true }).click();
  await page.getByRole('button', { name: 'Compact', exact: true }).click();
  await expect.poll(gridHeight).toBe(1152);
  await page.getByRole('button', { name: '12-hour', exact: true }).click();
  await expect(page.locator('[data-block-id]').filter({ hasText: 'lunch' }).locator('[data-block-select]')).toHaveAttribute(
    'aria-label',
    'lunch, 11:15 AM - 12:30 PM',
  );
  await expect(page.getByText('1 PM', { exact: true })).toBeVisible();
  await page.keyboard.press('Escape');

  const store = await waitForStore(session, (value) => {
    const settings = value.collections.settings?.calendar;
    return settings?.hourHeight === 48 && settings?.timeFormat === '12h';
  });
  expect(store.collections.settings?.calendar?.id).toBe('calendar');

  await page.getByRole('button', { name: 'Display settings', exact: true }).click();
  await page.getByRole('button', { name: 'Default', exact: true }).click();
  await page.getByRole('button', { name: '24-hour', exact: true }).click();
  await expect.poll(gridHeight).toBe(1728);
  await expect(page.locator('[data-block-id]').filter({ hasText: 'lunch' }).locator('[data-block-select]')).toHaveAttribute(
    'aria-label',
    'lunch, 11:15 - 12:30',
  );
  await page.keyboard.press('Escape');
});

test('handles all-day blocks and deadlines in Week view', async () => {
  session = await launchApp();
  const { page } = session;
  const today = await todayKey(page);
  const friday = addDaysKey(mondayOf(today), 4);

  await setView(page, 'Week');
  const allDayRow = page.getByTestId('all-day-row');
  await expect(allDayRow).toContainText('Winter break');
  await expect(allDayRow).toContainText('Submit PMT trial paperwork');

  await allDayRow.getByRole('button', { name: /Submit PMT trial paperwork/ }).click();
  await expect(allDayRow.getByRole('button', { name: /Submit PMT trial paperwork/ })).toHaveClass(/line-through/);
  await waitForStore(session, (value) => {
    const tasks = Object.values(value.collections.tasks ?? {});
    return Boolean(tasks.find((task) => task.title === 'Submit PMT trial paperwork')?.completedAt);
  });
  await page.getByRole('button', { name: 'Display settings', exact: true }).click();
  await page.getByRole('switch', { name: 'Show tasks finished today', exact: true }).click();
  await expect(allDayRow).not.toContainText('Submit PMT trial paperwork');
  await page.getByRole('switch', { name: 'Show tasks finished today', exact: true }).click();
  await expect(allDayRow).toContainText('Submit PMT trial paperwork');
  await page.keyboard.press('Escape');

  await allDayRow.getByRole('button', { name: 'Winter break', exact: true }).click();
  await page.keyboard.press('d');
  const detail = blockDetail(page);
  await expect(detail.getByLabel('Block title')).toHaveValue('Winter break');
  await expect(detail.getByText(`All-day · ${friday}`)).toBeVisible();
  await expect(detail.getByRole('switch', { name: 'All-day', exact: true })).toBeChecked();
  await page.keyboard.press('Escape');

  await page.keyboard.press('w');
  await page.getByRole('button', { name: 'Collapse all-day row', exact: true }).click();
  await expect(allDayRow.getByRole('button', { name: 'Winter break', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Expand all-day row', exact: true }).click();
  await expect(allDayRow.getByRole('button', { name: 'Winter break', exact: true })).toBeVisible();
});

test('opens a day from the Month view and shows block counts', async () => {
  session = await launchApp();
  const { page } = session;
  const today = await todayKey(page);
  const target = `${today.slice(0, 8)}15`;

  await setView(page, 'Month');
  const todayCell = page.getByRole('button', { name: new RegExp(`^${today}, \\d+ blocks?$`) });
  await expect(todayCell).toBeVisible();
  const label = await todayCell.getAttribute('aria-label');
  expect(label).toMatch(new RegExp(`^${today}, \\d+ blocks?$`));

  await page.locator(`button[data-date="${target}"]`).click();
  await expect(viewButton(page, 'Day')).toHaveAttribute('aria-pressed', 'true');
  await expect(calendarHeading(page)).toContainText('15');
  await expect(page.getByTestId('focus-score-card')).toBeVisible();
});

test('filters blocks by goal from the navigation rail', async () => {
  session = await launchApp();
  const { page } = session;

  await setView(page, 'Day');
  await navRail(page).getByRole('button', { name: 'Health & Habits', exact: true }).click();
  await expect(page.locator('[data-block-id]').filter({ hasText: 'lunch' })).toHaveCount(1);
  await expect(page.locator('[data-block-id]').filter({ hasText: 'Deep work' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Clear filter', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Clear filter', exact: true })).toHaveCount(0);
});
