import { expect, test } from '@playwright/test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  addFocusDelta,
  blockDetail,
  blockLabel,
  createBlockAt,
  expectedFocusTotals,
  focusScore,
  focusScoreText,
  launchApp,
  navRail,
  readStore,
  setView,
  todayKey,
  waitForStore,
  type AppSession,
} from './helpers';

let session: AppSession | undefined;
let userDataDir: string | undefined;

test.afterEach(async () => {
  if (session) {
    await session.close();
    session = undefined;
  }
  if (userDataDir) {
    await rm(userDataDir, { recursive: true, force: true });
    userDataDir = undefined;
  }
});

test('persists blocks, goals, theme, and display settings across a restart without reseeding', async () => {
  userDataDir = await mkdtemp(join(tmpdir(), 'superfocus-e2e-persist-'));
  session = await launchApp({ userDataDir });
  const first = session;
  const today = await todayKey(first.page);

  await setView(first.page, 'Day');
  const initial = await expectedFocusTotals(first, today);
  await createBlockAt(first.page, today, 16);
  const detail = blockDetail(first.page);
  await detail.getByLabel('Block title').fill('Persist me');
  await detail.getByLabel('Block title').press('Enter');
  const expectedScore = focusScoreText(
    addFocusDelta(initial, { completedMinutes: 60, totalMinutes: 60, completedBlocks: 1, totalBlocks: 1 }),
  );
  await detail.getByRole('switch', { name: 'Completed', exact: true }).click();
  await expect.poll(() => focusScore(first.page)).toBe(expectedScore);

  await first.page.getByRole('button', { name: 'New goal', exact: true }).click();
  const goalInput = first.page.getByRole('textbox', { name: 'New goal', exact: true });
  await goalInput.fill('Persist goal');
  await goalInput.press('Enter');
  await expect(navRail(first.page).getByRole('button', { name: 'Persist goal', exact: true })).toBeVisible();

  await first.page.getByRole('button', { name: 'Menu', exact: true }).click();
  await first.page.getByRole('button', { name: 'Switch to dark theme', exact: true }).click();
  await expect(first.page.locator('html')).toHaveClass(/dark/);

  await first.page.getByRole('button', { name: 'Display settings', exact: true }).click();
  await first.page.getByRole('button', { name: 'Compact', exact: true }).click();
  await first.page.getByRole('button', { name: '12-hour', exact: true }).click();
  await first.page.keyboard.press('Escape');

  const beforeRestart = await waitForStore(session, (value) => {
    const settings = value.collections.settings?.calendar;
    const blocks = Object.values(value.collections.blocks ?? {});
    return (
      settings?.hourHeight === 48 &&
      settings?.timeFormat === '12h' &&
      blocks.some((block) => block.title === 'Persist me' && block.isCompleted === true)
    );
  });
  expect(Object.keys(beforeRestart.collections.goals ?? {})).toHaveLength(8);
  expect(Object.keys(beforeRestart.collections.blocks ?? {})).toHaveLength(12);

  await first.close();
  session = undefined;

  session = await launchApp({ userDataDir });
  const second = session;

  await expect(second.page.locator('html')).toHaveClass(/dark/);
  await expect(second.page.getByRole('group', { name: 'Calendar view' }).getByRole('button', { name: 'Day', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(blockLabel(second.page, 'Persist me')).toHaveAttribute('aria-label', 'Persist me, 4:00 PM - 5:00 PM');
  await expect(navRail(second.page).getByRole('button', { name: 'Persist goal', exact: true })).toBeVisible();
  expect(await focusScore(second.page)).toBe(expectedScore);
  await expect(
    second.page.locator('[data-block-id]').filter({ hasText: 'lunch' }).locator('[data-block-select]'),
  ).toHaveAttribute('aria-label', 'lunch, 11:15 AM - 12:30 PM');
  const gridHeight = await second.page.evaluate(() =>
    Math.round(document.querySelector('.calendar-content > div')?.getBoundingClientRect().height ?? 0),
  );
  expect(gridHeight).toBe(1152);

  const afterRestart = await readStore(second);
  expect(Object.keys(afterRestart.collections.seasons ?? {})).toHaveLength(1);
  expect(Object.keys(afterRestart.collections.goals ?? {})).toHaveLength(8);
  expect(Object.keys(afterRestart.collections.tasks ?? {})).toHaveLength(9);
  expect(Object.keys(afterRestart.collections.blocks ?? {})).toHaveLength(12);
  expect(Object.keys(afterRestart.collections.focusSessions ?? {})).toHaveLength(1);
  expect(Object.keys(afterRestart.collections.journalEntries ?? {})).toHaveLength(1);
});

test('writes the store inside the configured user data directory', async () => {
  userDataDir = await mkdtemp(join(tmpdir(), 'superfocus-e2e-path-'));
  session = await launchApp({ userDataDir });
  const store = await waitForStore(session, (value) => Object.keys(value.collections.blocks ?? {}).length === 11);
  expect(session.storePath.startsWith(userDataDir)).toBe(true);
  expect(Object.keys(store.collections.goals ?? {})).toHaveLength(7);
});
