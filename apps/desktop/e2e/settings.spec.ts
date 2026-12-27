import { expect, test, type Page } from '@playwright/test';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MOD, expectToast, launchApp, navRail, waitForStore, type AppSession } from './helpers';

const IS_MAC = process.platform === 'darwin';
const NEW_TASK_KEYS = IS_MAC ? '⇧⌘A' : 'Ctrl+Shift+A';
const RECORDED_KEYS = IS_MAC ? '⇧⌘K' : 'Ctrl+Shift+K';
const RECORDED_ACCELERATOR = IS_MAC ? 'Command+Shift+K' : 'CommandOrControl+Shift+K';

let session: AppSession | undefined;
let scratchDir: string | undefined;

test.afterEach(async () => {
  if (session) {
    await session.close();
    await session.cleanup();
    session = undefined;
  }
  if (scratchDir) {
    await rm(scratchDir, { recursive: true, force: true });
    scratchDir = undefined;
  }
});

async function openSettings(page: Page) {
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  await expect(dialog).toBeVisible();
  return dialog;
}

test('updates general settings, profile, sidebar, goals, manifesto and data', async () => {
  session = await launchApp();
  const { page } = session;
  const dialog = await openSettings(page);
  await expect(dialog.getByRole('heading', { name: 'General settings' })).toBeVisible();

  await dialog.getByLabel('Display name').fill('Jerrison E2E');
  await dialog.getByLabel('Email').fill('e2e@example.test');
  await dialog.getByRole('button', { name: 'Save profile', exact: true }).click();
  await expectToast(page, 'Profile saved');
  await expect(navRail(page).getByText('Jerrison E2E')).toBeVisible();
  await waitForStore(session, (value) => {
    const app = value.collections.appSettings?.app as { profile?: { displayName?: string } } | undefined;
    return app?.profile?.displayName === 'Jerrison E2E';
  });

  await dialog.getByLabel('Go to sleep at').fill('22:30');
  await dialog.getByLabel('Wake up at').fill('06:30');
  await waitForStore(session, (value) => {
    const settings = value.collections.settings?.calendar as
      | { sleepWindDownMinutes?: number; sleepWakeUpMinutes?: number }
      | undefined;
    return settings?.sleepWindDownMinutes === 1350 && settings?.sleepWakeUpMinutes === 390;
  });

  await dialog.getByLabel('Timezone').selectOption('America/New_York');
  await dialog.getByLabel('Week starts').selectOption('sunday');
  await waitForStore(session, (value) => {
    const app = value.collections.appSettings?.app as
      | { time?: { timezone?: string; weekStartsOn?: string } }
      | undefined;
    return app?.time?.timezone === 'America/New_York' && app.time.weekStartsOn === 'sunday';
  });

  await dialog.getByLabel('Clock').selectOption('12h');
  await waitForStore(session, (value) => {
    const settings = value.collections.settings?.calendar as { timeFormat?: string } | undefined;
    return settings?.timeFormat === '12h';
  });

  await dialog.getByRole('switch', { name: 'Calendar imports', exact: true }).click();
  await dialog.getByRole('switch', { name: 'Assign goals automatically', exact: true }).click();
  await waitForStore(session, (value) => {
    const app = value.collections.appSettings?.app as
      | { time?: { treatAllImportsAsEvents?: boolean; autoAssignGoals?: boolean } }
      | undefined;
    return app?.time?.treatAllImportsAsEvents === true && app.time.autoAssignGoals === false;
  });

  await dialog.getByRole('switch', { name: 'Update block times after focus', exact: true }).click();
  await waitForStore(session, (value) => {
    const focus = Object.values(value.collections.focusSettings ?? {})[0] as
      | { updateBlockTimes?: boolean }
      | undefined;
    return focus?.updateBlockTimes === false;
  });

  await dialog.getByRole('switch', { name: 'Tasks shortcut', exact: true }).click();
  await waitForStore(session, (value) => {
    const app = value.collections.appSettings?.app as { sidebarTasksShortcut?: boolean } | undefined;
    return app?.sidebarTasksShortcut === false;
  });
  await expect(navRail(page).getByRole('button', { name: 'Tasks', exact: true })).toBeHidden();

  await dialog.getByRole('switch', { name: 'Show completed goals', exact: true }).click();
  await dialog.getByRole('switch', { name: 'Show archived goals', exact: true }).click();
  await expect(dialog.getByRole('switch', { name: 'Show completed goals', exact: true })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await expect(dialog.getByRole('switch', { name: 'Show archived goals', exact: true })).toHaveAttribute(
    'aria-checked',
    'true',
  );

  await dialog.getByRole('button', { name: 'Edit', exact: true }).click();
  const manifesto = page.getByRole('dialog', { name: 'Edit manifesto' });
  await manifesto.getByRole('textbox', { name: 'Manifesto', exact: true }).fill('Protect the mornings.');
  await manifesto.getByLabel('Manifesto signer').fill('Jerrison');
  await manifesto.getByRole('button', { name: 'Save manifesto', exact: true }).click();
  await expectToast(page, 'Manifesto updated');
  await waitForStore(session, (value) =>
    Object.values(value.collections.seasons ?? {}).some(
      (season) => season.manifesto === 'Protect the mornings.' && season.manifestoSignerName === 'Jerrison',
    ),
  );

  await dialog.getByRole('button', { name: 'Restart season', exact: true }).click();
  const restart = page.getByRole('dialog', { name: 'Restart season' });
  await expect(restart).toBeVisible();
  await restart.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(restart).toBeHidden();

  const reopened = await openSettings(page);
  await reopened.getByRole('button', { name: 'Delete local profile', exact: true }).click();
  await reopened.getByRole('button', { name: 'Clear profile', exact: true }).click();
  await expectToast(page, 'Local profile cleared');
  await waitForStore(session, (value) => {
    const app = value.collections.appSettings?.app as { profile?: { displayName?: string } } | undefined;
    return app?.profile?.displayName === 'Friend';
  });

  await reopened.getByRole('button', { name: 'Export JSON', exact: true }).click();
  await expectToast(page, /Exported your data to/);
  const stamp = new Date().toISOString().slice(0, 10);
  const exportPath = join(session.userDataDir, 'exports', `superfocus-data-${stamp}.json`);
  const exported = JSON.parse(await readFile(exportPath, 'utf8')) as {
    format: string;
    collections: Record<string, unknown[]>;
  };
  expect(exported.format).toBe('superfocus-clone-export');
  expect(exported.collections.tasks?.length).toBeGreaterThanOrEqual(9);
  expect(exported.collections.seasons).toHaveLength(1);

  await reopened.getByLabel('Import data file').setInputFiles(exportPath);
  const replaceDialog = page.getByRole('dialog', { name: 'Replace all data' });
  await expect(replaceDialog).toBeVisible();
  await replaceDialog.getByRole('button', { name: 'Replace data', exact: true }).click();
  await expectToast(page, /Imported \d+ items from superfocus-data-/);
  await waitForStore(session, (value) => Object.keys(value.collections.seasons ?? {}).length === 1);

  await reopened.getByRole('button', { name: 'Close settings', exact: true }).click();
  await expect(reopened).toBeHidden();
});

test('imports tasks and manages coach settings', async () => {
  session = await launchApp();
  const { page } = session;
  scratchDir = await mkdtemp(join(tmpdir(), 'superfocus-tasks-'));
  const dialog = await openSettings(page);

  await dialog.getByRole('button', { name: 'Import tasks', exact: true }).click();
  await expect(dialog.getByRole('heading', { name: 'Import tasks' })).toBeVisible();
  await dialog.getByRole('button', { name: /Todoist/ }).click();
  await expect(dialog.getByText('Todoist needs an account connection')).toBeVisible();
  await expect(dialog.getByText(/no server, login or OAuth/)).toBeVisible();
  await dialog.getByRole('button', { name: 'Paste a list', exact: true }).click();
  await dialog
    .getByLabel('Paste tasks')
    .fill('Call the bank tomorrow\nBacktest PMT strategy v4 for 90 min by friday');
  await dialog.getByRole('button', { name: 'Import tasks', exact: true }).last().click();
  await expectToast(page, 'Imported 2 tasks');
  await expect(dialog.getByRole('status')).toContainText('Imported 2 tasks.');
  await waitForStore(session, (value) => {
    const tasks = Object.values(value.collections.tasks ?? {});
    const app = value.collections.appSettings?.app as
      | { lastTaskImport?: { source?: string; count?: number } | null }
      | undefined;
    return (
      tasks.some((task) => task.title === 'Call the bank') &&
      tasks.some((task) => task.title === 'Backtest PMT strategy v4' && task.estimatedMinutes === 90) &&
      app?.lastTaskImport?.source === 'Pasted list' &&
      app.lastTaskImport.count === 2
    );
  });

  await dialog.getByRole('button', { name: /CSV file/ }).click();
  await expect(dialog.getByText('Match your columns')).toBeVisible();
  const csvFile = join(scratchDir, 'tasks.csv');
  await writeFile(csvFile, 'title,notes,estimate,deadline,goal\nWrite report,Quarterly notes,90,2026-12-30,Inbox\n', 'utf8');
  await dialog.getByLabel('Task CSV file').setInputFiles(csvFile);
  await expectToast(page, 'Imported 1 task');
  await waitForStore(session, (value) =>
    Object.values(value.collections.tasks ?? {}).some(
      (task) =>
        task.title === 'Write report' &&
        task.notes === 'Quarterly notes' &&
        task.estimatedMinutes === 90 &&
        task.deadline === '2026-12-30',
    ),
  );

  await dialog.getByRole('button', { name: 'Coach', exact: true }).click();
  await expect(dialog.getByRole('heading', { name: 'Coach', exact: true })).toBeVisible();
  await dialog.getByLabel('Coach language').selectOption('fr');
  await expectToast(page, 'Coach language saved');
  await waitForStore(session, (value) => {
    const app = value.collections.appSettings?.app as { coach?: { language?: string } } | undefined;
    return app?.coach?.language === 'fr';
  });

  await expect(dialog.getByText('Daily sync', { exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: 'Edit Daily sync', exact: true }).click();
  await dialog.getByLabel('Sync time').fill('08:30');
  await dialog.getByLabel('Sync instructions').fill('Keep it short.');
  await dialog.getByRole('button', { name: 'Save sync', exact: true }).click();
  await expectToast(page, 'Daily sync saved');
  await waitForStore(session, (value) =>
    Object.values(value.collections.coachSyncs ?? {}).some(
      (sync) => sync.kind === 'daily' && sync.time === '08:30' && sync.instructions === 'Keep it short.',
    ),
  );

  await dialog.getByRole('button', { name: 'New sync', exact: true }).click();
  await dialog.getByLabel('Sync name').fill('Evening check-in');
  await dialog.getByLabel('Sync time').fill('18:00');
  await dialog.getByLabel('Sync instructions').fill('Wrap up the day.');
  await dialog.getByRole('button', { name: 'Save sync', exact: true }).click();
  await expectToast(page, 'Added Evening check-in');
  await waitForStore(session, (value) =>
    Object.values(value.collections.coachSyncs ?? {}).some(
      (sync) => sync.name === 'Evening check-in' && sync.time === '18:00',
    ),
  );
  await dialog.getByRole('switch', { name: 'Enable Evening check-in', exact: true }).click();
  await waitForStore(session, (value) =>
    Object.values(value.collections.coachSyncs ?? {}).some(
      (sync) => sync.name === 'Evening check-in' && sync.enabled === false,
    ),
  );
  await dialog.getByRole('button', { name: 'Edit Evening check-in', exact: true }).click();
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
  await expectToast(page, 'Sync deleted');
  await waitForStore(session, (value) =>
    Object.values(value.collections.coachSyncs ?? {}).every((sync) => sync.name !== 'Evening check-in'),
  );

  await dialog.getByRole('button', { name: 'Manage memory', exact: true }).click();
  await dialog.getByLabel('New memory').fill('I like deep work blocks');
  await dialog.getByRole('button', { name: 'Add memory', exact: true }).click();
  await expectToast(page, 'Added to coach memory');
  await waitForStore(session, (value) =>
    Object.values(value.collections.coachMemory ?? {}).some((entry) => entry.text === 'I like deep work blocks'),
  );
  await dialog.getByRole('button', { name: 'Delete memory I like deep work blocks', exact: true }).click();
  await expectToast(page, 'Removed from coach memory');
  await waitForStore(session, (value) => Object.keys(value.collections.coachMemory ?? {}).length === 0);

  await dialog.getByRole('button', { name: 'Answer more questions', exact: true }).click();
  await dialog.getByLabel('When do you focus best?').fill('Early morning');
  await dialog.getByRole('button', { name: 'Save answer', exact: true }).first().click();
  await expectToast(page, 'Answer saved');
  await waitForStore(session, (value) =>
    Object.values(value.collections.coachMemory ?? {}).some(
      (entry) => entry.questionKey === 'focusTime' && entry.text === 'Early morning',
    ),
  );
});

test('updates desktop app settings, records shortcuts and shows the other tabs', async () => {
  session = await launchApp();
  const { page } = session;
  const dialog = await openSettings(page);
  await dialog.getByRole('button', { name: 'Desktop app', exact: true }).click();
  await expect(dialog.getByRole('heading', { name: 'Desktop app' })).toBeVisible();
  if (IS_MAC) {
    await expect(dialog.getByText(/Screen Recording: .* · Accessibility: /)).toBeVisible();
  } else {
    await expect(dialog.getByText('No extra permissions needed on Windows.')).toBeVisible();
  }

  await dialog.getByRole('switch', { name: 'Remind me before blocks start', exact: true }).click();
  await waitForStore(session, (value) => {
    const reminders = Object.values(value.collections.reminderSettings ?? {})[0] as
      | { enabled?: boolean }
      | undefined;
    return reminders?.enabled === false;
  });
  await dialog.getByRole('button', { name: 'When it starts', exact: true }).click();
  await waitForStore(session, (value) => {
    const reminders = Object.values(value.collections.reminderSettings ?? {})[0] as
      | { leadSeconds?: number }
      | undefined;
    return reminders?.leadSeconds === 0;
  });
  await dialog.getByRole('button', { name: '2 min before', exact: true }).click();
  await waitForStore(session, (value) => {
    const reminders = Object.values(value.collections.reminderSettings ?? {})[0] as
      | { leadSeconds?: number }
      | undefined;
    return reminders?.leadSeconds === 120;
  });

  await dialog.getByRole('switch', { name: 'Show when focus starts', exact: true }).click();
  await dialog.getByRole('switch', { name: 'Minimise to bubble', exact: true }).click();
  await waitForStore(session, (value) => {
    const focus = Object.values(value.collections.focusSettings ?? {})[0] as
      | { autoShowWidget?: boolean; widgetMini?: boolean }
      | undefined;
    return focus?.autoShowWidget === false && focus.widgetMini === false;
  });

  await dialog.getByRole('switch', { name: 'Track what you work on during focus', exact: true }).click();
  await expectToast(page, 'Reality Tracking turned on');
  await waitForStore(session, (value) => {
    const toolkit = Object.values(value.collections.toolkitSettings ?? {})[0] as
      | { extensions?: { realityTracking?: boolean } }
      | undefined;
    return toolkit?.extensions?.realityTracking === true;
  });

  await expect(dialog.getByText(NEW_TASK_KEYS, { exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: 'Change shortcut', exact: true }).first().click();
  await expect(dialog.getByText('Press keys… (Esc to cancel)')).toBeVisible();
  await page.keyboard.press(`${MOD}+Shift+K`);
  await expectToast(page, `Shortcut updated to ${RECORDED_KEYS}`);
  await expect(dialog.getByText(RECORDED_KEYS, { exact: true })).toBeVisible();
  await waitForStore(session, (value) => {
    const app = value.collections.appSettings?.app as
      | { desktop?: { shortcuts?: Record<string, string> } }
      | undefined;
    return app?.desktop?.shortcuts?.newTask === RECORDED_ACCELERATOR;
  });

  await dialog.getByRole('button', { name: 'Change shortcut', exact: true }).nth(1).click();
  await page.keyboard.press(`${MOD}+Shift+K`);
  await expectToast(page, 'Already used by New task');
  await page.keyboard.press('Escape');
  await expect(dialog.getByText('Press keys… (Esc to cancel)')).toBeHidden();

  await dialog.getByRole('button', { name: 'Reset shortcuts', exact: true }).click();
  await expectToast(page, 'Shortcuts reset to defaults');
  await waitForStore(session, (value) => {
    const app = value.collections.appSettings?.app as
      | { desktop?: { shortcuts?: Record<string, string> } }
      | undefined;
    return Boolean(app?.desktop?.shortcuts) && Object.keys(app?.desktop?.shortcuts ?? {}).length === 0;
  });
  await expect(dialog.getByText(NEW_TASK_KEYS, { exact: true })).toBeVisible();

  await dialog.getByRole('switch', { name: 'Open at login', exact: true }).click();
  await expectToast(page, 'Superfocus will open at login');
  await waitForStore(session, (value) => {
    const app = value.collections.appSettings?.app as { desktop?: { openAtLogin?: boolean } } | undefined;
    return app?.desktop?.openAtLogin === true;
  });

  await dialog.getByRole('button', { name: 'Download apps', exact: true }).click();
  await expect(dialog.getByRole('heading', { name: 'Download apps' })).toBeVisible();
  for (const name of ['Superfocus for Mac', 'Superfocus for Windows', 'Superfocus for iPhone', 'Superfocus for Android']) {
    await expect(dialog.getByText(name, { exact: true })).toBeVisible();
  }
  await dialog.getByRole('button', { name: 'Build info', exact: true }).first().click();
  await expectToast(page, 'macOS builds are tracked in GTD-275.');
  await expect(dialog.getByText(`Running desktop version ${process.platform}`)).toBeVisible();

  await dialog.getByRole('button', { name: 'Refer a friend', exact: true }).click();
  await expect(dialog.getByText('No referral program in the local-first clone.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Copy invite note', exact: true }).click();
  await expectToast(page, /Invite note/);

  await dialog.getByRole('button', { name: 'Legal', exact: true }).click();
  await expect(dialog.getByRole('heading', { name: 'Legal & privacy' })).toBeVisible();
  await dialog.getByRole('switch', { name: 'Product analytics', exact: true }).click();
  await dialog.getByRole('switch', { name: 'Usage data and ads', exact: true }).click();
  await waitForStore(session, (value) => {
    const app = value.collections.appSettings?.app as
      | { privacy?: { productAnalytics?: boolean; usageDataAndAds?: boolean } }
      | undefined;
    return app?.privacy?.productAnalytics === true && app.privacy.usageDataAndAds === true;
  });
  await dialog.getByRole('button', { name: 'Privacy policy', exact: true }).click();
  const privacy = page.getByRole('dialog', { name: 'Privacy policy' });
  await expect(privacy.getByText(/Everything you write stays in the local store/)).toBeVisible();
  await privacy.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(privacy).toBeHidden();
  await dialog.getByRole('button', { name: 'Terms of service', exact: true }).click();
  const terms = page.getByRole('dialog', { name: 'Terms of service' });
  await expect(terms.getByText(/private, local-first copy of Superfocus/)).toBeVisible();
  await terms.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(terms).toBeHidden();

  await dialog.getByRole('button', { name: "What's new", exact: true }).click();
  const whatsNew = page.getByRole('dialog', { name: "What's new" });
  await expect(whatsNew.getByText(/Journal, Coach, Toolkit, Settings and onboarding are here/)).toBeVisible();
  await whatsNew.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(whatsNew).toBeHidden();

  await dialog.getByRole('button', { name: 'Watch tutorial', exact: true }).click();
  const card = page.getByTestId('walkthrough-card');
  await expect(card).toBeVisible();
  await expect(dialog).toBeHidden();
  await card.getByRole('button', { name: 'Skip', exact: true }).click();
  await expect(card).toBeHidden();
});

test('starts fresh from settings and returns to onboarding', async () => {
  session = await launchApp();
  const { page } = session;
  const dialog = await openSettings(page);

  await dialog.getByRole('button', { name: 'Start fresh', exact: true }).first().click();
  await dialog.getByRole('button', { name: 'Start fresh', exact: true }).last().click();
  const welcome = page.getByRole('dialog', { name: 'Welcome to Superfocus' });
  await expect(welcome).toBeVisible();
  await expect(dialog).toBeHidden();
  const store = await waitForStore(session, (value) => {
    const app = value.collections.appSettings?.app as
      | { onboarding?: { completedAt?: string | null; sampleDataChoice?: string } }
      | undefined;
    return app?.onboarding?.completedAt === null && app.onboarding.sampleDataChoice === 'fresh';
  });
  expect(Object.keys(store.collections.tasks ?? {})).toHaveLength(0);

  await welcome.getByRole('button', { name: 'Continue with sample data', exact: true }).click();
  await welcome.getByRole('button', { name: 'Continue', exact: true }).click();
  await welcome.getByRole('button', { name: /I'll plan later/ }).click();
  await welcome.getByRole('button', { name: 'Skip tour', exact: true }).click();
  await expect(welcome).toBeHidden();
  await waitForStore(session, (value) => {
    const app = value.collections.appSettings?.app as
      | { onboarding?: { completedAt?: string | null; sampleDataChoice?: string } }
      | undefined;
    return Boolean(app?.onboarding?.completedAt) && app?.onboarding?.sampleDataChoice === 'sample';
  });
  await expect(page.getByRole('region', { name: 'Calendar', exact: true })).toBeVisible();
  await waitForStore(session, (value) => {
    const ids = Object.values(value.collections.coachSyncs ?? {}).map((sync) => sync.id);
    return ids.includes('daily') && ids.includes('weekly');
  });
});
