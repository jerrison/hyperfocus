import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import {
  APP_IDS,
  launchApp,
  waitForWindow,
  waitForWindowHidden,
  waitForWindowVisible,
  type AppSession,
} from './helpers';

const outDir = process.env['SUPERFOCUS_SCREENSHOT_DIR'] ?? join(process.cwd(), 'test-results', 'screenshots');

async function pinViewport(app: ElectronApplication, page: Page, width: number, height: number, scale: number): Promise<void> {
  await page.waitForTimeout(1200);
  await app.evaluate(({ BrowserWindow }, size) => {
    const win =
      BrowserWindow.getAllWindows().find((window) => window.getTitle() === 'Superfocus') ??
      BrowserWindow.getAllWindows()[0];
    win?.setBounds({ x: 20, y: 20, width: size.width, height: size.height });
  }, { width, height });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width,
    height,
    deviceScaleFactor: scale,
    mobile: false,
  });
  await page.waitForFunction(
    (size) => window.innerWidth === size.width && window.innerHeight === size.height,
    { width, height },
  );
}

async function waitVisible(app: ElectronApplication, urlPart: string, timeout = 10_000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const visible = await app.evaluate(({ BrowserWindow }, part) => {
      const win = BrowserWindow.getAllWindows().find((candidate) => candidate.webContents.getURL().includes(part));
      return Boolean(win && win.isVisible());
    }, urlPart);
    if (visible) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`${urlPart} not visible`);
}

async function waitHidden(app: ElectronApplication, urlPart: string, timeout = 10_000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const visible = await app.evaluate(({ BrowserWindow }, part) => {
      const win = BrowserWindow.getAllWindows().find((candidate) => candidate.webContents.getURL().includes(part));
      return Boolean(win && win.isVisible());
    }, urlPart);
    if (!visible) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`${urlPart} stayed visible`);
}

async function dismissPriming(app: ElectronApplication): Promise<void> {
  const reminder = await waitForWindow(app, 'Block Reminder');
  const root = reminder.getByTestId('reminder-window');
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await waitVisible(app, 'reminder/index.html');
    const text = (await root.textContent()) ?? '';
    if (text.includes('Reminders are on')) {
      await root.getByRole('button', { name: 'Dismiss' }).click();
      await waitHidden(app, 'reminder/index.html');
      return;
    }
    const dismiss = root.getByRole('button', { name: 'Dismiss' });
    if ((await dismiss.count()) > 0) await dismiss.click();
    await waitHidden(app, 'reminder/index.html');
  }
}

test('captures the desktop screens for side-by-side comparison', async () => {
  test.setTimeout(240_000);
  await mkdir(outDir, { recursive: true });
  let session: AppSession | undefined;
  let fresh: AppSession | undefined;
  try {
    session = await launchApp();
    const { app, page } = session;
    await pinViewport(app, page, 1280, 1049, 2);
    await dismissPriming(app);

    const shot = async (name: string, target: Page = page): Promise<void> => {
      await target.waitForTimeout(400);
      await target.screenshot({ path: join(outDir, `${name}.png`) });
    };

    const nav = page.getByRole('navigation', { name: 'Main' });
    const viewGroup = page.getByRole('group', { name: 'Calendar view' });

    await viewGroup.getByRole('button', { name: 'Day', exact: true }).click();
    await page.waitForTimeout(500);
    await shot('01-calendar-day');
    await viewGroup.getByRole('button', { name: 'Week', exact: true }).click();
    await shot('02-calendar-week');
    await viewGroup.getByRole('button', { name: 'Month', exact: true }).click();
    await shot('03-calendar-month');

    await nav.getByRole('button', { name: 'Tasks', exact: true }).click();
    await page.getByRole('region', { name: 'Tasks', exact: true }).waitFor();
    await shot('04-tasks');
    await nav.getByRole('button', { name: 'Journal', exact: true }).click();
    await page.getByRole('region', { name: 'Journal', exact: true }).waitFor();
    await shot('05-journal');
    await nav.getByRole('button', { name: 'Toolkit', exact: true }).click();
    await page.getByRole('region', { name: 'Toolkit', exact: true }).waitFor();
    await shot('06-toolkit');
    await nav.getByRole('button', { name: 'Season', exact: true }).click();
    await page.getByRole('region', { name: 'Season', exact: true }).waitFor();
    await shot('07-season');

    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    const settings = page.getByRole('dialog', { name: 'Settings' });
    await settings.waitFor();
    await shot('08-settings');
    await settings.getByRole('button', { name: 'Desktop app', exact: true }).click();
    await settings.getByRole('heading', { name: 'Desktop app' }).waitFor();
    await shot('09-settings-desktop-app');
    await settings.getByRole('button', { name: 'Coach', exact: true }).click();
    await settings.getByRole('heading', { name: 'Coach', exact: true }).waitFor();
    await shot('10-settings-coach');
    await settings.getByRole('button', { name: 'Import tasks', exact: true }).click();
    await settings.getByRole('heading', { name: 'Import tasks' }).waitFor();
    await shot('11-settings-import-tasks');
    await settings.getByRole('button', { name: 'Distraction Blocking' }).click();
    await settings.getByRole('heading', { name: 'Distraction Blocking' }).waitFor();
    await shot('23-settings-blocking');
    await settings.getByRole('button', { name: 'Close settings', exact: true }).click();
    await settings.waitFor({ state: 'hidden' });

    await viewGroup.getByRole('button', { name: 'Day', exact: true }).click();
    await page.getByRole('region', { name: 'Calendar', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Chat with Coach /', exact: true }).click();
    await page.getByRole('region', { name: 'Coach', exact: true }).waitFor();
    await shot('12-coach');

    await viewGroup.getByRole('button', { name: 'Day', exact: true }).click();
    await page.getByRole('region', { name: 'Calendar', exact: true }).waitFor();
    await page.keyboard.press('?');
    const shortcuts = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
    await shortcuts.waitFor();
    await shot('24-shortcuts-dialog');
    await page.keyboard.press('Escape');
    await shortcuts.waitFor({ state: 'hidden' });

    await nav.getByRole('button', { name: 'Focus', exact: true }).click();
    await page.getByRole('heading', { name: 'Focus', level: 1 }).waitFor();
    await shot('14-focus-page');

    await page.evaluate(() => window.superfocus!.openSpotlight('task'));
    const spotlight = await waitForWindow(app, 'Quick Schedule');
    await spotlight.waitForSelector('[data-testid="spotlight-window"]');
    await spotlight.getByLabel('Quick schedule').fill('Deep work tomorrow at 2pm for 90m #fin');
    await spotlight.waitForTimeout(500);
    await spotlight.screenshot({ path: join(outDir, '15-spotlight-task.png') });
    await spotlight.getByLabel('Quick schedule').press('Escape');
    await waitHidden(app, 'spotlight/index.html');

    await page.evaluate(() => window.superfocus!.openSpotlight('journal'));
    await spotlight.waitForSelector('[data-testid="spotlight-window"][data-mode="journal"]');
    await spotlight.getByLabel('Journal note').fill('Felt sharp this morning. The outline made the rest of the day easy.');
    await spotlight.waitForTimeout(400);
    await spotlight.screenshot({ path: join(outDir, '16-spotlight-journal.png') });
    await spotlight.getByLabel('Journal note').press('Escape');
    await waitHidden(app, 'spotlight/index.html');

    await page.evaluate(() => window.superfocus!.openSpotlight('coach'));
    await spotlight.waitForSelector('[data-testid="spotlight-window"][data-mode="coach"]');
    await spotlight.getByLabel('Ask Coach').fill('How should I plan tomorrow around the launch review?');
    await spotlight.waitForTimeout(400);
    await spotlight.screenshot({ path: join(outDir, '17-spotlight-coach.png') });
    await spotlight.getByLabel('Ask Coach').press('Escape');
    await waitHidden(app, 'spotlight/index.html');

    await page.getByRole('button', { name: /^Start focus on / }).first().click();
    await page.getByRole('region', { name: 'Focus timer' }).waitFor();
    await waitVisible(app, 'mini/index.html');
    const mini = await waitForWindow(app, 'Focus Timer');
    await mini.waitForSelector('[data-testid="mini-window"]');
    await mini.waitForTimeout(500);
    await mini.screenshot({ path: join(outDir, '18-floating-bubble.png') });
    await mini.getByRole('button', { name: 'Expand floating timer' }).click();
    await mini.waitForTimeout(600);
    await mini.screenshot({ path: join(outDir, '19-floating-card.png') });
    await mini.getByRole('button', { name: 'Collapse' }).click().catch(() => undefined);

    await page.getByRole('region', { name: 'Focus timer' }).getByRole('button', { name: 'Finish focus' }).click();
    const summary = page.getByRole('dialog', { name: 'Focus session complete' });
    await summary.waitFor();
    await summary.getByRole('button', { name: 'Energizing' }).click();
    await summary.getByLabel('Reflection').fill('Good momentum once the outline was clear.');
    await shot('20-summary-dialog');
    await summary.getByRole('button', { name: 'Close' }).click();
    await waitHidden(app, 'mini/index.html');

    await page.evaluate(async () => {
      const now = new Date();
      const start = new Date(now.getTime() + 90_000);
      start.setSeconds(0, 0);
      const end = new Date(start.getTime() + 30 * 60_000);
      const blockId = crypto.randomUUID();
      await window.superfocus!.storage.put('blocks', blockId, {
        id: blockId,
        title: 'Launch review',
        notes: '',
        type: 'task',
        startTime: start.toISOString(),
        endTime: end.toISOString(),
        goalId: null,
        taskId: null,
        isCompleted: false,
        isAllDay: false,
        ritual: null,
        recurrence: null,
        recurrenceExceptions: [],
        excludedFromFocusScore: false,
        energyRating: null,
        reflection: null,
        source: 'local',
        externalId: null,
      });
    });
    await waitVisible(app, 'reminder/index.html');
    const reminder = await waitForWindow(app, 'Block Reminder');
    await reminder.waitForSelector('[data-testid="reminder-window"][data-kind="block"]');
    await reminder.waitForTimeout(400);
    await reminder.screenshot({ path: join(outDir, '21-reminder-block.png') });
    await reminder.getByRole('button', { name: 'Dismiss' }).click();
    await waitHidden(app, 'reminder/index.html');

    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Settings' });
    await dialog.waitFor();
    await dialog.getByRole('button', { name: 'Distraction Blocking' }).click();
    await dialog.getByRole('switch', { name: 'Turn on Distraction Blocking' }).click();
    await dialog.getByRole('button', { name: 'Add preset' }).click();
    const editor = dialog.getByRole('region', { name: 'Preset editor' });
    await editor.getByLabel('Preset name').fill('Deep work');
    await editor.getByLabel('Installed app').selectOption(APP_IDS.slack);
    await editor.getByRole('button', { name: 'Add desktop app' }).click();
    await editor.getByLabel('Protected time').click();
    await dialog.getByRole('button', { name: 'Close settings', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    await page.evaluate(async () => {
      const blockId = crypto.randomUUID();
      const now = Date.now();
      await window.superfocus!.storage.put('blocks', blockId, {
        id: blockId,
        title: 'Deep work block',
        notes: '',
        type: 'protected',
        startTime: new Date(now - 5 * 60_000).toISOString(),
        endTime: new Date(now + 30 * 60_000).toISOString(),
        goalId: null,
        taskId: null,
        isCompleted: false,
        isAllDay: false,
        ritual: null,
        recurrence: null,
        recurrenceExceptions: [],
        excludedFromFocusScore: false,
        energyRating: null,
        reflection: null,
        source: 'local',
        externalId: null,
      });
    });
    const shield = await waitForWindow(app, 'Distractions blocked');
    await waitForWindowVisible(app, 'Distractions blocked');
    await shield.waitForSelector('[data-testid="shield-window"]');
    await shield.waitForTimeout(500);
    await shield.screenshot({ path: join(outDir, '22-shield-lock.png') });
    await shield.getByRole('button', { name: 'Keep locked' }).click();
    await waitForWindowHidden(app, 'Distractions blocked');

    const userDataDir = session.userDataDir;
    await session.close();
    session = undefined;
    const second = await launchApp({ userDataDir });
    await pinViewport(second.app, second.page, 1280, 1049, 2);
    await second.page.getByRole('group', { name: 'Calendar view' }).getByRole('button', { name: 'Day', exact: true }).click();
    await second.page.waitForTimeout(600);
    await shot('14-restored-day', second.page);
    await second.close();
    await second.cleanup();

    fresh = await launchApp({ skipOnboarding: false });
    await pinViewport(fresh.app, fresh.page, 1280, 1049, 2);
    const welcome = fresh.page.getByRole('dialog', { name: 'Welcome to Superfocus' });
    await expect(welcome).toBeVisible();
    await shot('25-onboarding-welcome', fresh.page);
    await fresh.close();
    await fresh.cleanup();
    fresh = undefined;
  } finally {
    if (session) {
      await session.close();
      await session.cleanup();
    }
    if (fresh) {
      await fresh.close();
      await fresh.cleanup();
    }
  }
});
