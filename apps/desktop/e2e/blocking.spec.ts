import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  APP_IDS,
  expectToast,
  holdToUnlock,
  launchApp,
  navRail,
  shieldWindowVisible,
  todayKey,
  waitForShieldHidden,
  waitForShieldWindow,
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

async function openSettings(page: Page) {
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  await expect(dialog).toBeVisible();
  return dialog;
}

async function closeSettings(page: Page) {
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  await dialog.getByRole('button', { name: 'Close settings' }).click();
  await expect(dialog).toBeHidden();
}

async function createDeepWorkPreset(
  page: Page,
  options: { focus?: boolean; protectedTime?: boolean; topThing?: boolean } = {},
) {
  const dialog = await openSettings(page);
  await dialog.getByRole('button', { name: 'Distraction Blocking' }).click();
  await expect(dialog.getByRole('heading', { name: 'Distraction Blocking' })).toBeVisible();
  await dialog.getByRole('switch', { name: 'Turn on Distraction Blocking' }).click();
  await dialog.getByRole('button', { name: 'Add preset' }).click();
  const editor = dialog.getByRole('region', { name: 'Preset editor' });
  await editor.getByLabel('Preset name').fill('Deep work');
  await editor.getByLabel('Add website').fill('x.com');
  await editor.getByRole('button', { name: 'Add website' }).click();
  await expect(editor.getByRole('button', { name: 'Remove x.com' })).toBeVisible();
  await editor.getByLabel('Installed app').selectOption(APP_IDS.slack);
  await editor.getByRole('button', { name: 'Add desktop app' }).click();
  await expect(editor.getByText(/Slack/)).toBeVisible();
  if (options.focus) {
    await editor.getByLabel('Focus sessions').click();
    await expect(editor.getByLabel('Focus sessions')).toBeChecked();
  }
  if (options.protectedTime) {
    await editor.getByLabel('Protected time').click();
    await expect(editor.getByLabel('Protected time')).toBeChecked();
  }
  if (options.topThing) {
    await editor.getByLabel('Top Thing').click();
    await expect(editor.getByLabel('Top Thing')).toBeChecked();
  }
  await closeSettings(page);
}

async function seedProtectedBlock(page: Page, title = 'Deep work block'): Promise<string> {
  const id = await page.evaluate(async (blockTitle) => {
    const blockId = crypto.randomUUID();
    const now = Date.now();
    const bridge = (
      window as unknown as {
        superfocus: { storage: { put(collection: string, id: string, value: unknown): Promise<void> } };
      }
    ).superfocus;
    await bridge.storage.put('blocks', blockId, {
      id: blockId,
      title: blockTitle,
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
    return blockId;
  }, title);
  return id;
}

async function startFocus(page: Page) {
  await navRail(page).getByRole('button', { name: 'Focus', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Focus', level: 1 })).toBeVisible();
  await page.getByRole('button', { name: 'Start focus on Backtest PMT strategy v2' }).first().click();
  await expect(page.getByRole('region', { name: 'Focus timer' })).toBeVisible();
}

test('locks during focus and pauses the session from the shield', async () => {
  session = await launchApp();
  const { page, app } = session;
  await createDeepWorkPreset(page, { focus: true });
  await startFocus(page);

  const shield = await waitForShieldWindow(app);
  await expect.poll(() => shieldWindowVisible(app)).toBe(true);
  await expect(shield.getByTestId('shield-window')).toHaveAttribute('data-kind', 'lock');
  await expect(shield.getByTestId('shield-window')).toHaveAttribute('data-window-kind', 'focus');
  await expect(shield.getByText('Deep work', { exact: true })).toBeVisible();
  await expect(shield.getByText('Pause or end the session to unlock distractions.')).toBeVisible();
  await expect(shield.getByTestId('shield-hold-button')).toHaveCount(0);

  await shield.getByRole('button', { name: 'Pause session' }).click();
  await waitForStore(session, (value) =>
    Object.values(value.collections.focusSessions ?? {}).some((item) => (item as { status?: string }).status === 'paused'),
  );
  await waitForShieldHidden(app);
});

test('pauses blocking when the focus session pauses from the Focus page and re-locks on resume', async () => {
  session = await launchApp();
  const { page, app } = session;
  await createDeepWorkPreset(page, { focus: true });
  await startFocus(page);
  const shield = await waitForShieldWindow(app);
  await expect.poll(() => shieldWindowVisible(app)).toBe(true);
  await shield.getByRole('button', { name: 'Keep locked' }).click();
  await waitForShieldHidden(app);

  const enforcing = () =>
    page.evaluate(async () => {
      const bridge = (
        window as unknown as {
          superfocus: { blocking: { getStatus(): Promise<{ enforcing: boolean }> } };
        }
      ).superfocus;
      return (await bridge.blocking.getStatus()).enforcing;
    });
  await expect.poll(enforcing).toBe(true);

  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect.poll(enforcing).toBe(false);

  await page.getByRole('button', { name: 'Resume', exact: true }).last().click();
  await expect.poll(enforcing).toBe(true);
  const secondShield = await waitForShieldWindow(app);
  await expect.poll(() => shieldWindowVisible(app)).toBe(true);
  await expect(secondShield.getByTestId('shield-window')).toHaveAttribute('data-window-kind', 'focus');
  await secondShield.getByRole('button', { name: 'Pause session' }).click();
  await waitForShieldHidden(app);
});

test('unlocks a protected-time lock with a reason and force unlocks from settings', async () => {
  session = await launchApp();
  const { page, app } = session;
  await createDeepWorkPreset(page, { protectedTime: true });
  await seedProtectedBlock(page);

  const shield = await waitForShieldWindow(app);
  await expect.poll(() => shieldWindowVisible(app)).toBe(true);
  await expect(shield.getByTestId('shield-window')).toHaveAttribute('data-window-kind', 'block');
  await expect(shield.getByText('Deep work block')).toBeVisible();
  await expect(shield.getByText('Slack')).toBeVisible();

  const reason = shield.getByLabel('What came up?');
  await expect(reason).toBeVisible();
  await reason.fill('Waiting on a deploy');
  await shield.getByRole('button', { name: 'Unlock', exact: true }).click();

  const store = await waitForStore(
    session,
    (value) =>
      Object.values(value.collections.blockingUnlocks ?? {}).some(
        (item) => (item as { kind?: string; reason?: string }).kind === 'reason',
      ) &&
      Object.values(value.collections.journalEntries ?? {}).some(
        (item) => (item as { kind?: string; body?: string }).body === 'Waiting on a deploy',
      ),
  );
  const unlock = Object.values(store.collections.blockingUnlocks ?? {}).find(
    (item) => (item as { kind?: string }).kind === 'reason',
  ) as { reason?: string; until?: string | null } | undefined;
  expect(unlock?.reason).toBe('Waiting on a deploy');
  expect(unlock?.until).not.toBeNull();
  await waitForShieldHidden(app);

  await seedProtectedBlock(page, 'Second block');
  const secondShield = await waitForShieldWindow(app);
  await expect.poll(() => shieldWindowVisible(app)).toBe(true);
  await expect(secondShield.getByText('Second block')).toBeVisible();
  await secondShield.getByRole('button', { name: 'Keep locked' }).click();
  await waitForShieldHidden(app);

  const dialog = await openSettings(page);
  await dialog.getByRole('button', { name: 'Distraction Blocking' }).click();
  await expect(dialog.getByText('Stuck behind a block? Unblock every app now. Your next locked times block as usual.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Unlock everything now' }).click();
  await expectToast(page, 'Unblocked every app now');
  await waitForStore(session, (value) =>
    Object.values(value.collections.blockingUnlocks ?? {}).some(
      (item) => (item as { kind?: string }).kind === 'local',
    ),
  );
  await waitForShieldHidden(app);
});

test('offers a five minute timed unlock from the shield', async () => {
  session = await launchApp();
  const { page, app } = session;
  await createDeepWorkPreset(page, { protectedTime: true });
  await seedProtectedBlock(page);

  const shield = await waitForShieldWindow(app);
  await expect.poll(() => shieldWindowVisible(app)).toBe(true);
  await expect(shield.getByLabel('What came up?')).toBeVisible();
  await shield.getByRole('button', { name: 'Unlock for 5 minutes' }).click();

  const store = await waitForStore(session, (value) =>
    Object.values(value.collections.blockingUnlocks ?? {}).some(
      (item) => (item as { kind?: string }).kind === 'timed',
    ),
  );
  const unlock = Object.values(store.collections.blockingUnlocks ?? {}).find(
    (item) => (item as { kind?: string }).kind === 'timed',
  ) as { until?: string | null } | undefined;
  const untilMs = new Date(unlock?.until ?? 0).getTime();
  expect(untilMs).toBeGreaterThan(Date.now() + 4 * 60_000);
  expect(untilMs).toBeLessThan(Date.now() + 6 * 60_000);
  await waitForShieldHidden(app);
});

test('requires a hold when Hold to unlock is turned on', async () => {
  session = await launchApp();
  const { page, app } = session;
  await createDeepWorkPreset(page, { protectedTime: true });
  const dialog = await openSettings(page);
  await dialog.getByRole('button', { name: 'Distraction Blocking' }).click();
  const holdSwitch = dialog.getByRole('switch', { name: 'Hold to unlock' });
  await expect(holdSwitch).not.toBeChecked();
  await expect(dialog.getByRole('group', { name: 'Hold duration' })).toHaveCount(0);
  await holdSwitch.click();
  await expect(holdSwitch).toBeChecked();
  await expect(dialog.getByRole('group', { name: 'Hold duration' })).toBeVisible();
  await closeSettings(page);
  await seedProtectedBlock(page);

  const shield = await waitForShieldWindow(app);
  await expect.poll(() => shieldWindowVisible(app)).toBe(true);
  await expect(shield.getByTestId('shield-hold-button')).toBeVisible();
  await expect(shield.getByLabel('What came up?')).toHaveCount(0);
  await holdToUnlock(shield, 10);
  await shield.getByLabel('What came up?').fill('Held and unlocked');
  await shield.getByRole('button', { name: 'Unlock', exact: true }).click();
  await waitForStore(session, (value) =>
    Object.values(value.collections.blockingUnlocks ?? {}).some(
      (item) => (item as { reason?: string }).reason === 'Held and unlocked',
    ),
  );
  await waitForShieldHidden(app);
});

test('closes a budgeted app when the limit is reached, extends it and unlocks for today', async () => {
  session = await launchApp();
  const { page, app } = session;
  const dialog = await openSettings(page);
  await dialog.getByRole('button', { name: 'Attention Budget' }).click();
  await expect(dialog.getByRole('heading', { name: 'Attention Budget' })).toBeVisible();
  await dialog.getByRole('switch', { name: 'Turn on Attention Budget' }).click();
  await dialog.getByRole('button', { name: 'Add limit' }).click();
  const editor = dialog.getByRole('region', { name: 'Limit editor' });
  await editor.getByLabel('Limit name').fill('Social');
  await editor.getByLabel('Minutes per day').fill('1');
  await editor.getByLabel('Installed app').selectOption(APP_IDS.slack);
  await editor.getByRole('button', { name: 'Add desktop app' }).click();
  await expect(editor.getByText(/Slack/)).toBeVisible();
  await closeSettings(page);

  const store = await waitForStore(session, (value) => {
    const settings = Object.values(value.collections.attentionBudgetSettings ?? {})[0] as
      | { limits?: Array<{ id?: string }> }
      | undefined;
    return Boolean(settings?.limits?.[0]?.id);
  });
  const limitId = (Object.values(store.collections.attentionBudgetSettings ?? {})[0] as {
    limits: Array<{ id: string }>;
  }).limits[0]!.id;
  const dateKey = await todayKey(page);

  const putDay = (usedMs: number, extendedSeconds: number) =>
    page.evaluate(
      async ({ key, id, used, extended }) => {
        const bridge = (
          window as unknown as {
            superfocus: { storage: { put(collection: string, id: string, value: unknown): Promise<void> } };
          }
        ).superfocus;
        await bridge.storage.put('attentionBudgetDays', key, {
          id: key,
          localDate: key,
          usedMs: { [id]: used },
          warned: [id],
          reached: [],
          extendedSeconds: extended > 0 ? { [id]: extended } : {},
          unlockedToday: {},
        });
      },
      { key: dateKey, id: limitId, used: usedMs, extended: extendedSeconds },
    );

  await putDay(59_000, 0);
  const shield = await waitForShieldWindow(app, 15_000);
  await expect.poll(() => shieldWindowVisible(app)).toBe(true);
  await expect(shield.getByTestId('shield-window')).toHaveAttribute('data-kind', 'budget');
  await expect(shield.getByText('You’ve used your 1 minute on Slack today')).toBeVisible();
  await expect(shield.getByText('It opens again tomorrow.')).toBeVisible();

  await shield.getByRole('button', { name: '5 more minutes' }).click();
  await waitForStore(session, (value) => {
    const day = value.collections.attentionBudgetDays?.[dateKey] as
      | { extendedSeconds?: Record<string, number> }
      | undefined;
    return day?.extendedSeconds?.[limitId] === 300;
  });
  await waitForShieldHidden(app);

  await putDay(360_000, 300);
  await navRail(page).getByRole('button', { name: 'Focus', exact: true }).click();
  const card = page.getByRole('region', { name: 'Blocking and budget' });
  await expect(card.getByText('Social', { exact: true })).toBeVisible();
  await expect(card.getByText(/Closed for today/)).toBeVisible();
  await card.getByRole('button', { name: 'Unlock distractions early' }).click();

  const secondShield = await waitForShieldWindow(app);
  await expect.poll(() => shieldWindowVisible(app)).toBe(true);
  await expect(secondShield.getByTestId('shield-window')).toHaveAttribute('data-kind', 'budget');
  await secondShield.getByRole('button', { name: 'Open for the rest of today' }).click();
  await secondShield.getByLabel('What came up?').fill('Client call');
  await secondShield.getByRole('button', { name: 'Open for the rest of today' }).click();

  await waitForStore(
    session,
    (value) =>
      (value.collections.attentionBudgetDays?.[dateKey] as
        | { unlockedToday?: Record<string, { reason?: string | null }> }
        | undefined)?.unlockedToday?.[limitId]?.reason === 'Client call' &&
      Object.values(value.collections.journalEntries ?? {}).some(
        (item) => (item as { body?: string }).body === 'Client call',
      ),
  );
  await waitForShieldHidden(app);
});

test('force unlocks today’s budget from Settings', async () => {
  session = await launchApp();
  const { page, app } = session;
  const dialog = await openSettings(page);
  await dialog.getByRole('button', { name: 'Attention Budget' }).click();
  await dialog.getByRole('switch', { name: 'Turn on Attention Budget' }).click();
  await dialog.getByRole('button', { name: 'Add limit' }).click();
  const editor = dialog.getByRole('region', { name: 'Limit editor' });
  await editor.getByLabel('Limit name').fill('Social');
  await editor.getByLabel('Minutes per day').fill('1');
  await editor.getByLabel('Installed app').selectOption(APP_IDS.slack);
  await editor.getByRole('button', { name: 'Add desktop app' }).click();
  await expect(editor.getByText(/Slack/)).toBeVisible();
  await closeSettings(page);

  const store = await waitForStore(session, (value) => {
    const settings = Object.values(value.collections.attentionBudgetSettings ?? {})[0] as
      | { limits?: Array<{ id?: string }> }
      | undefined;
    return Boolean(settings?.limits?.[0]?.id);
  });
  const limitId = (Object.values(store.collections.attentionBudgetSettings ?? {})[0] as {
    limits: Array<{ id: string }>;
  }).limits[0]!.id;
  const dateKey = await todayKey(page);
  await page.evaluate(
    async ({ key, id }) => {
      const bridge = (
        window as unknown as {
          superfocus: { storage: { put(collection: string, id: string, value: unknown): Promise<void> } };
        }
      ).superfocus;
      await bridge.storage.put('attentionBudgetDays', key, {
        id: key,
        localDate: key,
        usedMs: { [id]: 60_000 },
        warned: [id],
        reached: [],
        extendedSeconds: {},
        unlockedToday: {},
      });
    },
    { key: dateKey, id: limitId },
  );
  const shield = await waitForShieldWindow(app, 15_000);
  await expect.poll(() => shieldWindowVisible(app)).toBe(true);
  await shield.getByRole('button', { name: 'Got it' }).click();
  await waitForShieldHidden(app);

  const settingsDialog = await openSettings(page);
  await settingsDialog.getByRole('button', { name: 'Attention Budget' }).click();
  const forceButton = settingsDialog.getByRole('button', { name: 'Reopen apps and sites today' });
  await expect(forceButton).toBeEnabled();
  await forceButton.click();
  await expectToast(page, 'Your closed apps and sites open again for the rest of today.');
  await waitForStore(
    session,
    (value) =>
      (value.collections.attentionBudgetDays?.[dateKey] as
        | { unlockedToday?: Record<string, { reason?: string | null }> }
        | undefined)?.unlockedToday?.[limitId]?.reason === 'Force unlock from Troubleshooting',
  );
  await closeSettings(page);
  await navRail(page).getByRole('button', { name: 'Focus', exact: true }).click();
  const card = page.getByRole('region', { name: 'Blocking and budget' });
  await expect(card.getByText(/Open for the rest of today/)).toBeVisible();
});

test('sets a Top Thing, locks distractions until it is done and marks it done with a note', async () => {
  session = await launchApp();
  const { page, app } = session;
  await createDeepWorkPreset(page, { topThing: true });

  const dialog = await openSettings(page);
  await dialog.getByRole('button', { name: 'Top Thing' }).click();
  await expect(dialog.getByRole('heading', { name: 'Top Thing', exact: true })).toBeVisible();
  await dialog.getByRole('switch', { name: 'Turn on Top Thing' }).click();
  await closeSettings(page);

  await navRail(page).getByRole('button', { name: 'Focus', exact: true }).click();
  const card = page.getByRole('region', { name: 'Top Thing' });
  await expect(card.getByText('No top thing yet')).toBeVisible();
  await card.getByLabel('Top Thing task').selectOption({ label: 'Backtest PMT strategy v2' });
  await card.getByRole('button', { name: 'Set as top thing' }).click();
  await expectToast(page, 'Top Thing set');
  await waitForStore(session, (value) =>
    Object.values(value.collections.topThingDays ?? {}).some(
      (item) => (item as { state?: string }).state === 'planned',
    ),
  );
  await expect(card.getByText('Backtest PMT strategy v2', { exact: true })).toBeVisible();
  await expect(card.getByText('Locking distractions until it’s done')).toBeVisible();

  const shield = await waitForShieldWindow(app);
  await expect.poll(() => shieldWindowVisible(app)).toBe(true);
  await expect(shield.getByTestId('shield-window')).toHaveAttribute('data-window-kind', 'top-thing');
  await expect(shield.getByText('Backtest PMT strategy v2 first')).toBeVisible();
  await expect(shield.getByText('As agreed with your coach. Slack opens once it’s done.')).toBeVisible();
  await shield.getByRole('button', { name: 'Keep locked' }).click();
  await waitForShieldHidden(app);

  await card.getByRole('button', { name: 'Mark done' }).click();
  const doneDialog = page.getByRole('dialog', { name: 'What did you get done?' });
  await expect(doneDialog).toBeVisible();
  await expect(doneDialog.getByText("Your coach will see it. It's saved in your Journal too.")).toBeVisible();
  await expect(doneDialog.getByRole('button', { name: 'Mark done' })).toBeDisabled();
  await doneDialog.getByLabel('What did you get done?').fill('Finished the draft');
  await doneDialog.getByRole('button', { name: 'Mark done' }).click();
  await expectToast(page, 'Saved to your Journal too');

  const store = await waitForStore(
    session,
    (value) =>
      Object.values(value.collections.topThingDays ?? {}).some(
        (item) => (item as { state?: string }).state === 'done',
      ) &&
      Object.values(value.collections.journalEntries ?? {}).some(
        (item) => (item as { body?: string }).body === 'Finished the draft',
      ),
  );
  const day = Object.values(store.collections.topThingDays ?? {})[0] as {
    state?: string;
    doneNote?: string | null;
  };
  expect(day.state).toBe('done');
  expect(day.doneNote).toBe('Finished the draft');
  const task = Object.values(store.collections.tasks ?? {}).find(
    (item) => (item as { title?: string }).title === 'Backtest PMT strategy v2',
  ) as { completedAt?: string | null } | undefined;
  expect(task?.completedAt).not.toBeNull();
  await expect(card.getByText('Done for today')).toBeVisible();
  await expect(card.getByText('Finished the draft')).toBeVisible();
  await waitForShieldHidden(app);
});

test('saves the browser extension and applies and removes the hosts block where supported', async () => {
  session = await launchApp();
  const { page, app } = session;
  await createDeepWorkPreset(page, { focus: true });

  const settingsDialog = await openSettings(page);
  await settingsDialog.getByRole('button', { name: 'Distraction Blocking' }).click();
  await expect(settingsDialog.getByText("Websites aren't closed yet.")).toBeVisible();
  await settingsDialog.getByRole('button', { name: 'Save browser extension' }).click();
  await expectToast(page, 'Browser extension saved');

  const manifest = JSON.parse(
    await readFile(join(session.userDataDir, 'website-blocker-extension', 'manifest.json'), 'utf8'),
  ) as { manifest_version: number };
  expect(manifest.manifest_version).toBe(3);
  const background = await readFile(join(session.userDataDir, 'website-blocker-extension', 'background.js'), 'utf8');
  expect(background).toContain('x.com');

  await closeSettings(page);
  await startFocus(page);
  const shield = await waitForShieldWindow(app);
  await expect.poll(() => shieldWindowVisible(app)).toBe(true);
  await shield.getByRole('button', { name: 'Keep locked' }).click();
  await waitForShieldHidden(app);

  const status = await page.evaluate(async () => {
    const bridge = (
      window as unknown as {
        superfocus: { blocking: { getWebsiteStatus(): Promise<{ baseUrl: string | null; hostsApplied: boolean }> } };
      }
    ).superfocus;
    return bridge.blocking.getWebsiteStatus();
  });
  expect(status.baseUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
  const blocked = (await (await fetch(`${status.baseUrl}/blocked-sites.json`)).json()) as { websites: string[] };
  expect(blocked.websites).toContain('x.com');
  const shieldHtml = await (await fetch(`${status.baseUrl}/shield?site=x.com`)).text();
  expect(shieldHtml).toContain('x.com is blocked');

  const blockingDialog = await openSettings(page);
  await blockingDialog.getByRole('button', { name: 'Distraction Blocking' }).click();
  if (process.platform === 'win32') {
    await expect(
      blockingDialog.getByText('Hosts file blocking is available on macOS. On this computer, use the browser extension.'),
    ).toBeVisible();
    await expect(blockingDialog.getByRole('button', { name: 'Block websites in hosts file' })).toBeDisabled();
    await expect(blockingDialog.getByRole('button', { name: 'Remove from hosts file' })).toBeDisabled();
    expect(await readFile(session.hostsFilePath, 'utf8')).toBe('127.0.0.1 localhost\n');
    return;
  }
  await blockingDialog.getByRole('button', { name: 'Block websites in hosts file' }).click();
  await expectToast(page, 'Blocked 1 site in the hosts file');
  const hosts = await readFile(session.hostsFilePath, 'utf8');
  expect(hosts).toContain('127.0.0.1 localhost');
  expect(hosts).toContain('0.0.0.0 x.com');
  expect(hosts).toContain('0.0.0.0 www.x.com');
  await waitForStore(session, (value) => {
    const settings = Object.values(value.collections.blockingSettings ?? {})[0] as
      | { websiteBlocking?: { hostsApplied?: boolean } }
      | undefined;
    return settings?.websiteBlocking?.hostsApplied === true;
  });
  await expect(
    blockingDialog.getByText(`Websites are blocked in ${session.hostsFilePath} until you remove them.`),
  ).toBeVisible();

  await blockingDialog.getByRole('button', { name: 'Remove from hosts file' }).click();
  await expectToast(page, 'Removed website blocking from the hosts file');
  expect(await readFile(session.hostsFilePath, 'utf8')).toBe('127.0.0.1 localhost\n');
  await waitForStore(session, (value) => {
    const settings = Object.values(value.collections.blockingSettings ?? {})[0] as
      | { websiteBlocking?: { hostsApplied?: boolean } }
      | undefined;
    return settings?.websiteBlocking?.hostsApplied === false;
  });
});
