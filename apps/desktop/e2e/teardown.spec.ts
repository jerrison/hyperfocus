import { expect, test, type Page } from '@playwright/test';
import {
  desktopCommand,
  launchApp,
  openSpotlight,
  shieldWindowVisible,
  waitForShieldWindow,
  waitForWindowVisible,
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

const CLOSE_BOUND_MS = 20_000;

function killProcessGroup(child: ReturnType<AppSession['app']['process']>): void {
  if (child.pid === undefined) return;
  try {
    process.kill(-child.pid, 'SIGKILL');
  } catch {
    try {
      child.kill('SIGKILL');
    } catch {
      // The process is already gone.
    }
  }
}

async function closeWithinBound(target: AppSession, label: string): Promise<void> {
  const child = target.app.process();
  const started = Date.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<'timeout'>((resolve) => {
    timer = setTimeout(() => resolve('timeout'), CLOSE_BOUND_MS);
  });
  const outcome = await Promise.race([target.close().then(() => 'closed' as const), timeout]);
  if (timer) clearTimeout(timer);
  if (outcome === 'timeout') {
    killProcessGroup(child);
    await new Promise<void>((resolve) => {
      if (child.exitCode !== null || child.signalCode !== null) {
        resolve();
        return;
      }
      const exitTimer = setTimeout(resolve, 2000);
      child.once('exit', () => {
        clearTimeout(exitTimer);
        resolve();
      });
    });
    session = undefined;
    await target.cleanup();
    throw new Error(`${label}: session.close() did not finish within ${CLOSE_BOUND_MS}ms`);
  }
  expect(Date.now() - started).toBeLessThan(CLOSE_BOUND_MS);
  expect(child.exitCode !== null || child.signalCode !== null).toBe(true);
}

async function openSettings(page: Page) {
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  await expect(dialog).toBeVisible();
  return dialog;
}

async function createProtectedTimePreset(page: Page): Promise<void> {
  const dialog = await openSettings(page);
  await dialog.getByRole('button', { name: 'Distraction Blocking' }).click();
  await expect(dialog.getByRole('heading', { name: 'Distraction Blocking' })).toBeVisible();
  await dialog.getByRole('switch', { name: 'Turn on Distraction Blocking' }).click();
  await dialog.getByRole('button', { name: 'Add preset' }).click();
  const editor = dialog.getByRole('region', { name: 'Preset editor' });
  await editor.getByLabel('Preset name').fill('Deep work');
  await editor.getByLabel('Installed app').selectOption('com.tinyspeck.slackmacgap');
  await editor.getByRole('button', { name: 'Add desktop app' }).click();
  await expect(editor.getByText(/Slack/)).toBeVisible();
  await editor.getByLabel('Protected time').click();
  await expect(editor.getByLabel('Protected time')).toBeChecked();
  await dialog.getByRole('button', { name: 'Close settings' }).click();
  await expect(dialog).toBeHidden();
}

async function seedProtectedBlock(page: Page): Promise<void> {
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
}

test('closes the app with the floating timer, reminder, shield and spotlight windows open', async () => {
  session = await launchApp();
  const { page, app } = session;

  await desktopCommand(page, { type: 'toggleWidget' });
  await waitForWindowVisible(app, 'Focus Timer');
  await waitForWindowVisible(app, 'Block Reminder');
  await openSpotlight(app, page, 'task');
  await createProtectedTimePreset(page);
  await seedProtectedBlock(page);
  await waitForShieldWindow(app);
  await expect.poll(() => shieldWindowVisible(app)).toBe(true);

  await closeWithinBound(session, 'overlay windows open');
  await session.cleanup();
  session = undefined;
});

test('closes the app within the bound when a non-closable window is left open', async () => {
  session = await launchApp();
  const { app } = session;

  await app.evaluate(({ BrowserWindow }) => {
    const window = new BrowserWindow({ width: 200, height: 120, show: false, closable: false });
    void window.loadURL('about:blank');
  });

  await closeWithinBound(session, 'non-closable window open');
  await session.cleanup();
  session = undefined;
});
