import { expect, test } from '@playwright/test';
import {
  MOD,
  desktopCommand,
  launchApp,
  setView,
  waitForWindow,
  waitForWindowHidden,
  waitForWindowVisible,
  type AppSession,
} from './helpers';

let session: AppSession | undefined;

async function blur(page: AppSession['page']) {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
}

test.afterEach(async () => {
  if (session) {
    await session.close();
    await session.cleanup();
    session = undefined;
  }
});

test('in-app shortcuts open the shell surfaces', async () => {
  session = await launchApp();
  const { page } = session;

  await page.keyboard.press('?');
  const shortcuts = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  await expect(shortcuts).toBeVisible();
  await expect(shortcuts.getByRole('region', { name: 'Navigation shortcuts' })).toBeVisible();
  await expect(shortcuts.getByRole('region', { name: 'General shortcuts' })).toBeVisible();
  await expect(shortcuts.getByRole('region', { name: 'Global shortcuts' })).toBeVisible();
  await expect(shortcuts.getByText('New task', { exact: true })).toBeVisible();
  await expect(shortcuts.getByText('Toggle floating timer', { exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(shortcuts).toBeHidden();

  await page.keyboard.press(`${MOD}+,`);
  const settings = page.getByRole('dialog', { name: 'Settings' });
  await expect(settings).toBeVisible();
  await settings.getByRole('button', { name: 'Close settings' }).click();
  await expect(settings).toBeHidden();

  await page.keyboard.press('c');
  await expect(page.getByRole('region', { name: 'Season', exact: true })).toBeVisible();
  await page.keyboard.press('d');
  await expect(page.getByRole('region', { name: 'Calendar' })).toBeVisible();
  await expect(page.getByRole('group', { name: 'Calendar view' }).getByRole('button', { name: 'Day', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.keyboard.press('w');
  await expect(page.getByRole('group', { name: 'Calendar view' }).getByRole('button', { name: 'Week', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.keyboard.press('m');
  await expect(page.getByRole('group', { name: 'Calendar view' }).getByRole('button', { name: 'Month', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await setView(page, 'Day');

  await page.keyboard.press('/');
  await expect(page.getByRole('region', { name: 'Coach', exact: true })).toBeVisible();
  await expect(page.getByLabel('Talk to your coach')).toBeFocused();

  await blur(page);
  await page.keyboard.press('j');
  await expect(page.getByRole('region', { name: 'Journal', exact: true })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Journal entry' })).toBeFocused();

  await blur(page);
  await page.keyboard.press(`${MOD}+j`);
  await expect(page.getByRole('region', { name: 'Journal', exact: true })).toBeVisible();

  await page.keyboard.press(`${MOD}+Shift+d`);
  await expect(page.getByRole('region', { name: 'Brain dump' })).toBeVisible();

  await blur(page);
  await page.keyboard.press('t');
  await expect(page.getByRole('region', { name: 'Calendar' })).toBeVisible();
});

test('spotlight and floating timer shortcuts drive the desktop windows', async () => {
  session = await launchApp();
  const { page, app } = session;

  const info = await page.evaluate(() => window.superfocus!.getAppInfo());
  expect(Object.keys(info.shortcutsRegistered).sort()).toEqual([
    'askCoach',
    'newJournalEntry',
    'newTask',
    'showMain',
    'toggleWidget',
  ]);

  await page.keyboard.press(`${MOD}+Shift+A`);
  const taskSpotlight = await waitForWindow(app, 'Quick Schedule');
  await waitForWindowVisible(app, 'Quick Schedule');
  await expect(taskSpotlight.getByTestId('spotlight-window')).toHaveAttribute('data-mode', 'task');
  await taskSpotlight.keyboard.press('Escape');
  await waitForWindowHidden(app, 'Quick Schedule');

  await page.keyboard.press(`${MOD}+Shift+J`);
  const journalSpotlight = await waitForWindow(app, 'Quick Schedule');
  await waitForWindowVisible(app, 'Quick Schedule');
  await expect(journalSpotlight.getByTestId('spotlight-window')).toHaveAttribute('data-mode', 'journal');
  await journalSpotlight.keyboard.press('Escape');
  await waitForWindowHidden(app, 'Quick Schedule');

  await page.keyboard.press(`${MOD}+Shift+C`);
  const coachSpotlight = await waitForWindow(app, 'Quick Schedule');
  await waitForWindowVisible(app, 'Quick Schedule');
  await expect(coachSpotlight.getByTestId('spotlight-window')).toHaveAttribute('data-mode', 'coach');
  await coachSpotlight.keyboard.press('Escape');
  await waitForWindowHidden(app, 'Quick Schedule');

  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Focus', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Focus', level: 1 })).toBeVisible();
  await page.getByRole('button', { name: 'Start focus on Configuring GitHub Copilot and Stripe tax settings' }).click();
  await expect(page.getByRole('region', { name: 'Focus timer' })).toBeVisible();
  await waitForWindowVisible(app, 'Focus Timer');
  await page.keyboard.press(`${MOD}+Shift+F`);
  await waitForWindowHidden(app, 'Focus Timer');
  await page.keyboard.press(`${MOD}+Shift+F`);
  await waitForWindowVisible(app, 'Focus Timer');

  await desktopCommand(page, { type: 'finish' });
  const summary = page.getByRole('dialog', { name: 'Focus session complete' });
  await expect(summary).toBeVisible();
  await summary.getByRole('button', { name: 'Close' }).click();
});
