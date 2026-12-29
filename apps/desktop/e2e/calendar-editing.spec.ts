import { expect, test, type Page } from '@playwright/test';
import {
  addDaysKey,
  blockCard,
  blockCardInColumn,
  blockDetail,
  blockLabel,
  blockLabelInColumn,
  calendarHeading,
  column,
  createBlockAt,
  desktopCommand,
  dragBlock,
  expectToast,
  launchApp,
  mondayOf,
  navRail,
  scrollGrid,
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

async function dragTo(
  page: Page,
  source: { boundingBox: () => Promise<{ x: number; y: number; width: number; height: number } | null> },
  target: { boundingBox: () => Promise<{ x: number; y: number; width: number; height: number } | null> },
  options: { modifier?: 'Alt' | 'Meta'; grabY?: number } = {},
): Promise<void> {
  const sourceBox = await source.boundingBox();
  const targetBox = await target.boundingBox();
  if (!sourceBox || !targetBox) throw new Error('Missing drag source or target');
  const startX = sourceBox.x + Math.min(24, sourceBox.width / 2);
  const startY = sourceBox.y + (options.grabY ?? Math.min(12, sourceBox.height / 2));
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  if (options.modifier) await page.keyboard.down(options.modifier);
  await page.mouse.move(targetBox.x + targetBox.width / 2, targetBox.y + targetBox.height / 2, { steps: 12 });
  await page.mouse.up();
  if (options.modifier) await page.keyboard.up(options.modifier);
}

async function addStackTask(page: Page, title: string): Promise<void> {
  await navRail(page).getByRole('button', { name: 'Tasks', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Tasks' })).toBeVisible();
  const inbox = page.getByRole('group', { name: 'Inbox' });
  await inbox.getByRole('button', { name: 'Add task', exact: true }).click();
  await inbox.getByPlaceholder('Task name...').fill(title);
  await inbox.getByPlaceholder('Task name...').press('Enter');
  await inbox.getByRole('button', { name: title, exact: true }).click();
  const detail = page.getByRole('complementary', { name: 'Task detail' });
  await expect(detail).toBeVisible();
  await detail.getByRole('button', { name: 'Add to Stack', exact: true }).click();
  await setView(page, 'Day');
  await expect(page.getByRole('region', { name: 'Calendar' })).toBeVisible();
}

async function openSlotMenu(page: Page, dateKey: string, hour: number) {
  await scrollGrid(page, hour * 72 - 300);
  await page.waitForTimeout(120);
  const box = await column(page, dateKey).boundingBox();
  if (!box) throw new Error(`No column for ${dateKey}`);
  await page.mouse.click(box.x + 40, box.y + hour * 72, { button: 'right' });
  const menu = page.getByTestId('context-menu');
  await expect(menu).toBeVisible();
  return menu;
}

test('copies, pastes, duplicates to the next day, and undoes and redoes with keyboard shortcuts', async () => {
  session = await launchApp();
  const { page } = session;
  const today = await todayKey(page);
  const tomorrow = addDaysKey(today, 1);

  await setView(page, 'Day');
  await scrollGrid(page, 11 * 72 - 300);
  await blockCard(page, 'lunch').click();
  await expect(blockDetail(page)).toBeVisible();

  await page.keyboard.press('Meta+c');
  await expectToast(page, 'Copied “lunch”');

  await scrollGrid(page, 16 * 72 - 300);
  const box = await column(page, today).boundingBox();
  if (!box) throw new Error('No today column');
  await page.mouse.move(box.x + 40, box.y + 16 * 72);
  await page.keyboard.press('Meta+v');
  await waitForStore(session, (value) => {
    const blocks = Object.values(value.collections.blocks ?? {});
    return blocks.some((block) => {
      if (block.title !== 'lunch' || block.recurrence !== null) return false;
      const start = new Date(String(block.startTime));
      const end = new Date(String(block.endTime));
      return start.getHours() === 16 && start.getMinutes() === 0 && end.getHours() === 17 && end.getMinutes() === 15;
    });
  });

  await scrollGrid(page, 11 * 72 - 300);
  await blockCard(page, 'lunch').click();
  await page.keyboard.press('Meta+d');
  await waitForStore(session, (value) => {
    const blocks = Object.values(value.collections.blocks ?? {});
    return blocks.some((block) => {
      if (block.title !== 'lunch' || block.recurrence !== null) return false;
      const start = new Date(String(block.startTime));
      return (
        `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}-${String(start.getDate()).padStart(2, '0')}` ===
          tomorrow &&
        start.getHours() === 11 &&
        start.getMinutes() === 15
      );
    });
  });

  await page.keyboard.press('Meta+z');
  await expectToast(page, 'Undid: Duplicated block to next day');
  await waitForStore(session, (value) => {
    const blocks = Object.values(value.collections.blocks ?? {});
    return !blocks.some((block) => {
      if (block.title !== 'lunch' || block.recurrence !== null) return false;
      const start = new Date(String(block.startTime));
      return (
        `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}-${String(start.getDate()).padStart(2, '0')}` ===
        tomorrow
      );
    });
  });

  await page.keyboard.press('Meta+Shift+z');
  await expectToast(page, 'Redid: Duplicated block to next day');
  await waitForStore(session, (value) => {
    const blocks = Object.values(value.collections.blocks ?? {});
    return blocks.some((block) => {
      if (block.title !== 'lunch' || block.recurrence !== null) return false;
      const start = new Date(String(block.startTime));
      return (
        `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}-${String(start.getDate()).padStart(2, '0')}` ===
        tomorrow
      );
    });
  });
});

test('creates blocks, tasks with deadlines, and ritual syncs from the context menu', async () => {
  session = await launchApp();
  const { page } = session;
  const today = await todayKey(page);

  await setView(page, 'Day');
  await page.waitForTimeout(120);
  const menu = await openSlotMenu(page, today, 15);
  await menu.getByRole('menuitem', { name: 'New block', exact: true }).click();
  await expect(blockDetail(page)).toBeVisible();
  await waitForStore(session, (value) => {
    const blocks = Object.values(value.collections.blocks ?? {});
    return blocks.some((block) => {
      if (block.title !== 'New block') return false;
      const start = new Date(String(block.startTime));
      return start.getHours() === 15 && start.getMinutes() === 0;
    });
  });

  await openSlotMenu(page, today, 16);
  await page.getByTestId('context-menu').getByRole('menuitem', { name: 'New task with deadline' }).click();
  await expect(page.getByRole('region', { name: 'Tasks' })).toBeVisible();
  await waitForStore(session, (value) => {
    const tasks = Object.values(value.collections.tasks ?? {});
    return tasks.some((task) => task.title === 'New task' && task.deadline === today);
  });

  const monday = mondayOf(today);
  const mondayOffset = Math.round(
    (new Date(`${today}T12:00:00`).getTime() - new Date(`${monday}T12:00:00`).getTime()) / 86_400_000,
  );

  await setView(page, 'Day');
  await page.waitForTimeout(120);
  for (let index = 0; index < mondayOffset; index += 1) {
    await page.keyboard.press('ArrowLeft');
  }
  await expect(calendarHeading(page)).toContainText('Mon');
  await openSlotMenu(page, monday, 17);
  await page.getByTestId('context-menu').getByRole('menuitem', { name: 'New daily sync' }).click();
  await waitForStore(session, (value) => {
    const blocks = Object.values(value.collections.blocks ?? {});
    return blocks.some(
      (block) =>
        block.ritual === 'dailySync' &&
        block.type === 'ritual' &&
        block.recurrence === 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR' &&
        block.excludedFromFocusScore === true,
    );
  });

  await openSlotMenu(page, monday, 18);
  await page.getByTestId('context-menu').getByRole('menuitem', { name: 'New weekly sync' }).click();
  await waitForStore(session, (value) => {
    const blocks = Object.values(value.collections.blocks ?? {});
    return blocks.some((block) => block.ritual === 'weeklySync' && block.recurrence === 'FREQ=WEEKLY');
  });

  await scrollGrid(page, 17 * 72 - 300);
  await blockCard(page, 'Daily sync').click();
  const detail = blockDetail(page);
  await detail.getByRole('button', { name: 'Start daily sync', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Coach', exact: true })).toBeVisible();
  await waitForStore(session, (value) => {
    const sessions = Object.values(value.collections.syncSessions ?? {});
    return sessions.some((item) => item.status === 'in_progress');
  });
});

test('edits and deletes recurring blocks with this-and-following and all-instances scopes', async () => {
  session = await launchApp();
  const { page } = session;
  const today = await todayKey(page);
  const monday = mondayOf(today);
  const wednesday = addDaysKey(monday, 2);

  await setView(page, 'Week');
  await scrollGrid(page, 11 * 72 - 300);
  await blockCardInColumn(page, wednesday, 'lunch').click();
  await page.keyboard.press('d');
  const detail = blockDetail(page);
  await expect(detail.getByText('Repeats (FREQ=DAILY)')).toBeVisible();

  const titleInput = detail.getByLabel('Block title');
  await titleInput.fill('Lunch break');
  await titleInput.press('Enter');
  const scopeDialog = page.getByTestId('recurrence-scope-dialog');
  await expect(scopeDialog).toBeVisible();
  await scopeDialog.locator('[data-scope="following"]').click();

  await waitForStore(session, (value) => {
    const blocks = Object.values(value.collections.blocks ?? {});
    const before = blocks.find((block) => block.title === 'lunch');
    const after = blocks.find((block) => block.title === 'Lunch break');
    if (!before || !after) return false;
    const start = new Date(String(after.startTime));
    const dateKey = `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}-${String(start.getDate()).padStart(2, '0')}`;
    return before.recurrence === 'FREQ=DAILY;COUNT=2' && after.recurrence === 'FREQ=DAILY' && dateKey === wednesday;
  });

  await expect(detail.getByLabel('Block title')).toHaveValue('Lunch break');
  await detail.getByLabel('Block title').fill('Lunch forever');
  await detail.getByLabel('Block title').press('Enter');
  await expect(scopeDialog).toBeVisible();
  await scopeDialog.locator('[data-scope="series"]').click();
  await waitForStore(session, (value) => {
    const blocks = Object.values(value.collections.blocks ?? {});
    return (
      !blocks.some((block) => block.title === 'Lunch break') &&
      blocks.some((block) => block.title === 'Lunch forever' && block.recurrence === 'FREQ=DAILY')
    );
  });

  await detail.getByRole('button', { name: 'Delete this & following', exact: true }).click();
  await expectToast(page, 'Removed this & following.');
  await waitForStore(session, (value) => {
    const blocks = Object.values(value.collections.blocks ?? {});
    return !blocks.some((block) => block.title === 'Lunch forever');
  });
});

test('edits a single occurrence of a recurring block from Block detail', async () => {
  session = await launchApp();
  const { page } = session;
  const today = await todayKey(page);
  const monday = mondayOf(today);

  await setView(page, 'Week');
  await scrollGrid(page, 9 * 72 - 300);
  await blockCardInColumn(page, monday, 'Deep work').click();
  await page.keyboard.press('d');
  const detail = blockDetail(page);
  const titleInput = detail.getByLabel('Block title');
  await titleInput.fill('Deep work single');
  await titleInput.press('Enter');
  const scopeDialog = page.getByTestId('recurrence-scope-dialog');
  await expect(scopeDialog).toBeVisible();
  await scopeDialog.locator('[data-scope="occurrence"]').click();

  await waitForStore(session, (value) => {
    const blocks = Object.values(value.collections.blocks ?? {});
    const series = blocks.find((block) => block.title === 'Deep work');
    const single = blocks.find((block) => block.title === 'Deep work single');
    return (
      Array.isArray(series?.recurrenceExceptions) &&
      series.recurrenceExceptions.includes(monday) &&
      single?.recurrence === null
    );
  });
});

test('drags blocks with modifiers to duplicate and add as a subtask', async () => {
  session = await launchApp();
  const { page } = session;
  const today = await todayKey(page);

  await setView(page, 'Day');
  await scrollGrid(page, 11 * 72 - 300);
  const lunch = blockCard(page, 'lunch');
  const lunchBox = await lunch.boundingBox();
  if (!lunchBox) throw new Error('No lunch card');
  await page.keyboard.down('Alt');
  await page.mouse.move(lunchBox.x + 20, lunchBox.y + 10);
  await page.mouse.down();
  await page.mouse.move(lunchBox.x + 20, lunchBox.y + 10 + 72, { steps: 10 });
  await page.mouse.up();
  await page.keyboard.up('Alt');
  await expectToast(page, 'Duplicated block');
  await waitForStore(session, (value) => {
    const blocks = Object.values(value.collections.blocks ?? {});
    const copy = blocks.find((block) => {
      if (block.title !== 'lunch' || block.recurrence !== null) return false;
      const start = new Date(String(block.startTime));
      return start.getHours() === 12 && start.getMinutes() === 15;
    });
    const series = blocks.find((block) => block.title === 'lunch' && block.recurrence === 'FREQ=DAILY');
    return Boolean(copy) && Array.isArray(series?.recurrenceExceptions) && series.recurrenceExceptions.length === 0;
  });

  await scrollGrid(page, 16 * 72 - 300);
  await createBlockAt(page, today, 16);
  const newBlock = blockCard(page, 'New block');
  const stackChip = page.locator('[data-stack-task-id]').filter({ hasText: 'Configuring GitHub Copilot and Stripe tax settings' });
  await expect(stackChip).toBeVisible();
  await dragTo(page, newBlock, stackChip, { modifier: 'Meta' });
  await expectToast(page, 'Added “New block” as a subtask');
  await waitForStore(session, (value) => {
    const tasks = Object.values(value.collections.tasks ?? {});
    const target = tasks.find((task) => task.title === 'Configuring GitHub Copilot and Stripe tax settings');
    const subtasks = Object.values(value.collections.subtasks ?? {});
    const blocks = Object.values(value.collections.blocks ?? {});
    return (
      Boolean(target) &&
      subtasks.some((subtask) => subtask.taskId === target?.id && subtask.title === 'New block') &&
      !blocks.some((block) => block.title === 'New block')
    );
  });
});

test('converts a timed block to all-day by dragging and back to the grid', async () => {
  session = await launchApp();
  const { page } = session;
  const today = await todayKey(page);

  await setView(page, 'Day');
  await scrollGrid(page, 11 * 72 - 300);
  const lunch = blockCard(page, 'lunch');
  const allDayCell = page.locator(`[data-allday-date="${today}"]`);
  await dragTo(page, lunch, allDayCell);
  const scopeDialog = page.getByTestId('recurrence-scope-dialog');
  await expect(scopeDialog).toBeVisible();
  await scopeDialog.locator('[data-scope="occurrence"]').click();
  await expectToast(page, 'Moved block to all-day');
  await waitForStore(session, (value) => {
    const blocks = Object.values(value.collections.blocks ?? {});
    return blocks.some((block) => {
      if (block.title !== 'lunch' || block.isAllDay !== true || block.recurrence !== null) return false;
      const start = new Date(String(block.startTime));
      const end = new Date(String(block.endTime));
      return start.getHours() === 0 && start.getMinutes() === 0 && end.getHours() === 0 && end.getMinutes() === 0;
    });
  });
  const allDayRow = page.getByTestId('all-day-row');
  await expect(allDayRow).toContainText('lunch');

  await scrollGrid(page, 16 * 72 - 300);
  const allDayChip = allDayRow.locator('[data-allday-block-id]').filter({ hasText: 'lunch' });
  const box = await column(page, today).boundingBox();
  if (!box) throw new Error('No today column');
  const chipBox = await allDayChip.boundingBox();
  if (!chipBox) throw new Error('No all-day chip');
  await page.mouse.move(chipBox.x + chipBox.width / 2, chipBox.y + chipBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 40, box.y + 16 * 72, { steps: 12 });
  await page.mouse.up();
  await expectToast(page, 'Moved block to calendar');
  await waitForStore(session, (value) => {
    const blocks = Object.values(value.collections.blocks ?? {});
    return blocks.some((block) => {
      if (block.title !== 'lunch' || block.isAllDay !== false || block.recurrence !== null) return false;
      const start = new Date(String(block.startTime));
      const end = new Date(String(block.endTime));
      return start.getHours() === 16 && start.getMinutes() === 0 && end.getHours() === 17 && end.getMinutes() === 0;
    });
  });
});

test('drives Stack row shortcuts and block keyboard shortcuts', async () => {
  session = await launchApp();
  const { page } = session;
  const today = await todayKey(page);

  await setView(page, 'Day');
  const configChip = page.locator('[data-stack-task-id]').filter({ hasText: 'Configuring GitHub Copilot and Stripe tax settings' });
  await expect(configChip).toBeVisible();
  await configChip.hover();
  await page.keyboard.press('p');
  await expectToast(page, 'Pinned “Configuring GitHub Copilot and Stripe tax settings” to the calendar');
  await waitForStore(session, (value) => {
    const tasks = Object.values(value.collections.tasks ?? {});
    const target = tasks.find((task) => task.title === 'Configuring GitHub Copilot and Stripe tax settings');
    const blocks = Object.values(value.collections.blocks ?? {});
    return blocks.some((block) => block.taskId === target?.id);
  });

  await addStackTask(page, 'Stack done task');
  await calendarHeading(page).click();
  const doneChip = page.locator('[data-stack-task-id]').filter({ hasText: 'Stack done task' });
  await doneChip.hover();
  await page.waitForTimeout(100);
  await page.keyboard.press('Enter');
  await waitForStore(session, (value) => {
    const tasks = Object.values(value.collections.tasks ?? {});
    return Boolean(tasks.find((task) => task.title === 'Stack done task')?.completedAt);
  });
  await expect(doneChip).toHaveClass(/line-through/);
  await doneChip.hover();
  await page.waitForTimeout(100);
  await page.keyboard.press('p');
  await page.keyboard.press('f');
  await expect(page.getByRole('region', { name: 'Focus timer' })).toHaveCount(0);
  await waitForStore(session, (value) => {
    const tasks = Object.values(value.collections.tasks ?? {});
    const target = tasks.find((task) => task.title === 'Stack done task');
    const blocks = Object.values(value.collections.blocks ?? {});
    return !blocks.some((block) => block.taskId === target?.id);
  });
  await calendarHeading(page).hover();

  await addStackTask(page, 'Stack remove task');
  await calendarHeading(page).click();
  const removeChip = page.locator('[data-stack-task-id]').filter({ hasText: 'Stack remove task' });
  await removeChip.hover();
  await page.waitForTimeout(100);
  await page.keyboard.press('Backspace');
  await waitForStore(session, (value) => {
    const tasks = Object.values(value.collections.tasks ?? {});
    return tasks.find((task) => task.title === 'Stack remove task')?.plannedFor === null;
  });

  await addStackTask(page, 'Stack focus task');
  const focusChip = page.locator('[data-stack-task-id]').filter({ hasText: 'Stack focus task' });
  await focusChip.hover();
  await page.waitForTimeout(100);
  await page.keyboard.press('f');
  await expect(page.getByRole('region', { name: 'Focus timer' })).toBeVisible();
  await waitForStore(session, (value) => {
    const tasks = Object.values(value.collections.tasks ?? {});
    const target = tasks.find((task) => task.title === 'Stack focus task');
    const sessions = Object.values(value.collections.focusSessions ?? {});
    return sessions.some((item) => item.taskId === target?.id && item.status === 'active');
  });
  await desktopCommand(page, { type: 'finish' });
  const summary = page.getByRole('dialog', { name: 'Focus session complete' });
  await expect(summary).toBeVisible();
  await summary.getByRole('button', { name: 'Close' }).click();
  await expect(summary).toBeHidden();
  await calendarHeading(page).hover();

  await scrollGrid(page, 16 * 72 - 300);
  await createBlockAt(page, today, 16);
  await page.keyboard.press('Enter');
  await waitForStore(session, (value) => {
    const blocks = Object.values(value.collections.blocks ?? {});
    return blocks.some((block) => block.title === 'New block' && block.isCompleted === true);
  });
  await expect(page.getByRole('button', { name: 'Reopen New block', exact: true })).toBeVisible();
  await page.keyboard.press('Enter');
  await waitForStore(session, (value) => {
    const blocks = Object.values(value.collections.blocks ?? {});
    return blocks.some((block) => block.title === 'New block' && block.isCompleted === false);
  });
  await expect(page.getByRole('button', { name: 'Complete New block', exact: true })).toBeVisible();
  await page.keyboard.press('Backspace');
  await waitForStore(session, (value) => {
    const blocks = Object.values(value.collections.blocks ?? {});
    const tasks = Object.values(value.collections.tasks ?? {});
    return (
      !blocks.some((block) => block.title === 'New block') &&
      tasks.some((task) => task.title === 'New block' && task.plannedFor === today)
    );
  });
});

test('toggles display settings and protected time scope', async () => {
  session = await launchApp();
  const { page } = session;
  const today = await todayKey(page);

  await setView(page, 'Week');
  const protectedCards = page.locator('[data-block-id][data-block-type="protected"]');
  await expect(protectedCards).toHaveCount(5);

  const dow = new Date(`${today}T12:00:00`).getDay();
  const todayExpected = dow >= 1 && dow <= 5 ? 1 : 0;
  const daysUntilSunday = (7 - dow) % 7;
  let remainingExpected = 0;
  for (let offset = 0; offset <= daysUntilSunday; offset += 1) {
    const date = addDaysKey(today, offset);
    const day = new Date(`${date}T12:00:00`).getDay();
    if (day >= 1 && day <= 5) remainingExpected += 1;
  }

  await page.getByRole('button', { name: 'Protected time', exact: true }).click();
  const scopeGroup = page.getByRole('group', { name: 'Protected time scope' });
  await scopeGroup.getByRole('button', { name: 'Today', exact: true }).click();
  await expect(protectedCards).toHaveCount(todayExpected);
  await scopeGroup.getByRole('button', { name: 'Remaining week', exact: true }).click();
  await expect(protectedCards).toHaveCount(remainingExpected);
  await scopeGroup.getByRole('button', { name: 'Full week', exact: true }).click();
  await expect(protectedCards).toHaveCount(5);
  await page.keyboard.press('Escape');

  const blockCards = page.locator('[data-block-id]');
  await expect(blockCards.filter({ hasText: 'Backtest PMT strategy v2' })).toHaveCount(1);
  await page.getByRole('button', { name: 'Display settings', exact: true }).click();
  await page.getByRole('switch', { name: 'Show scheduled tasks', exact: true }).click();
  await expect(blockCards.filter({ hasText: 'Backtest PMT strategy v2' })).toHaveCount(0);
  await expect(blockCards.filter({ hasText: 'lunch' })).toHaveCount(7);
  await page.getByRole('switch', { name: 'Show scheduled tasks', exact: true }).click();
  await expect(blockCards.filter({ hasText: 'Backtest PMT strategy v2' })).toHaveCount(1);

  await page.keyboard.press('Escape');
  await scrollGrid(page, 16 * 72 - 300);
  await page.waitForTimeout(120);
  const box = await column(page, today).boundingBox();
  if (!box) throw new Error('No today column');
  await page.mouse.dblclick(box.x + 40, box.y + 16 * 72 + 2);
  await expect(blockCards.filter({ hasText: 'New block' })).toHaveCount(1);
  await page.getByRole('button', { name: 'Complete New block', exact: true }).click();
  await expect(blockCards.filter({ hasText: 'New block' })).toHaveCount(1);

  await page.getByRole('button', { name: 'Display settings', exact: true }).click();
  await page.getByRole('switch', { name: 'Show tasks finished today', exact: true }).click();
  await expect(blockCards.filter({ hasText: 'New block' })).toHaveCount(0);
  await page.getByRole('switch', { name: 'Show tasks finished today', exact: true }).click();
  await expect(blockCards.filter({ hasText: 'New block' })).toHaveCount(1);
  await page.getByRole('switch', { name: 'Show all finished tasks', exact: true }).click();
  await expect(blockCards.filter({ hasText: 'Draft the season plan' })).toHaveCount(1);
});

test('does not toggle a selected block when Enter is pressed on a focused button', async () => {
  session = await launchApp();
  const { page } = session;

  await setView(page, 'Day');
  await scrollGrid(page, 11 * 72 - 300);
  await blockCard(page, 'lunch').click();
  const detail = blockDetail(page);
  await detail.getByRole('button', { name: 'Start focus', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('region', { name: 'Focus timer' })).toBeVisible();
  await waitForStore(session, (value) => {
    const blocks = Object.values(value.collections.blocks ?? {});
    return blocks.some((block) => block.title === 'lunch' && block.isCompleted === false);
  });
});

test('ignores calendar shortcuts while the context menu is open', async () => {
  session = await launchApp();
  const { page } = session;
  const today = await todayKey(page);

  await setView(page, 'Day');
  await openSlotMenu(page, today, 15);
  await page.keyboard.press('w');
  await expect(viewButton(page, 'Day')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('context-menu')).toHaveCount(0);
  await page.keyboard.press('w');
  await expect(viewButton(page, 'Week')).toHaveAttribute('aria-pressed', 'true');
});

test('resets Block detail time inputs after toggling all-day off', async () => {
  session = await launchApp();
  const { page } = session;
  const today = await todayKey(page);

  await setView(page, 'Day');
  await createBlockAt(page, today, 16);
  const detail = blockDetail(page);
  await detail.getByLabel('Start time').fill('15:00');
  await detail.getByLabel('End time').fill('16:30');
  await waitForStore(session, (value) => {
    const blocks = Object.values(value.collections.blocks ?? {});
    return blocks.some((block) => {
      if (block.title !== 'New block') return false;
      const start = new Date(String(block.startTime));
      const end = new Date(String(block.endTime));
      return start.getHours() === 15 && start.getMinutes() === 0 && end.getHours() === 16 && end.getMinutes() === 30;
    });
  });

  await detail.getByRole('switch', { name: 'All-day', exact: true }).click();
  await waitForStore(session, (value) => {
    const blocks = Object.values(value.collections.blocks ?? {});
    return blocks.some((block) => block.title === 'New block' && block.isAllDay === true);
  });
  await detail.getByRole('switch', { name: 'All-day', exact: true }).click();
  await waitForStore(session, (value) => {
    const blocks = Object.values(value.collections.blocks ?? {});
    return blocks.some((block) => {
      if (block.title !== 'New block' || block.isAllDay !== false) return false;
      const start = new Date(String(block.startTime));
      return start.getHours() === 9 && start.getMinutes() === 0;
    });
  });
  await expect(detail.getByLabel('Start time')).toHaveValue('09:00');
  await expect(detail.getByLabel('End time')).toHaveValue('10:00');
});

test('moves contained blocks on every occurrence when a protected series moves for all instances', async () => {
  session = await launchApp();
  const { page } = session;
  const today = await todayKey(page);
  const monday = mondayOf(today);
  const tuesday = addDaysKey(monday, 1);

  await setView(page, 'Week');
  for (const dateKey of [monday, tuesday]) {
    await createBlockAt(page, dateKey, 16, { detail: false });
    await page.keyboard.press('d');
    const detail = blockDetail(page);
    await detail.getByLabel('Start time').fill('09:30');
    await detail.getByLabel('End time').fill('10:30');
    await waitForStore(session, (value) => {
      const blocks = Object.values(value.collections.blocks ?? {});
      return blocks.some((block) => {
        if (block.title !== 'New block') return false;
        const start = new Date(String(block.startTime));
        const end = new Date(String(block.endTime));
        return (
          start.getHours() === 9 &&
          start.getMinutes() === 30 &&
          end.getHours() === 10 &&
          end.getMinutes() === 30 &&
          start.getDate() === new Date(`${dateKey}T12:00:00`).getDate()
        );
      });
    });
    await calendarHeading(page).click();
    await page.keyboard.press('w');
    await expect(viewButton(page, 'Week')).toHaveAttribute('aria-pressed', 'true');
  }

  await scrollGrid(page, 9 * 72 - 300);
  await dragBlock(page, 'Deep work', { y: 72 }, { scrollTo: 9 * 72 - 300, grabY: 10 });
  const scopeDialog = page.getByTestId('recurrence-scope-dialog');
  await expect(scopeDialog).toBeVisible();
  await scopeDialog.locator('[data-scope="series"]').click();

  await expect(blockLabelInColumn(page, monday, 'Deep work')).toHaveAttribute('aria-label', 'Deep work, 10:00 - 12:00');
  await expect(blockLabelInColumn(page, tuesday, 'Deep work')).toHaveAttribute('aria-label', 'Deep work, 10:00 - 12:00');
  await expect(blockLabelInColumn(page, monday, 'New block')).toHaveAttribute('aria-label', 'New block, 10:30 - 11:30');
  await expect(blockLabelInColumn(page, tuesday, 'New block')).toHaveAttribute('aria-label', 'New block, 10:30 - 11:30');
});

test('keeps the new start time when End changes before the first save resolves', async () => {
  session = await launchApp();
  const { page } = session;
  const today = await todayKey(page);

  await setView(page, 'Day');
  await createBlockAt(page, today, 16);
  const detail = blockDetail(page);
  await detail.getByLabel('Start time').fill('15:00');
  await detail.getByLabel('End time').fill('16:30');
  await expect(blockLabel(page, 'New block')).toHaveAttribute('aria-label', 'New block, 15:00 - 16:30');
  await waitForStore(session, (value) => {
    const blocks = Object.values(value.collections.blocks ?? {});
    return blocks.some((block) => {
      if (block.title !== 'New block') return false;
      const start = new Date(String(block.startTime));
      const end = new Date(String(block.endTime));
      return start.getHours() === 15 && start.getMinutes() === 0 && end.getHours() === 16 && end.getMinutes() === 30;
    });
  });
});
