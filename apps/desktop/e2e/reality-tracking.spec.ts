import { expect, test, type Page } from '@playwright/test';
import { existsSync } from 'node:fs';
import { readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  blockDetail,
  blockLabel,
  createTodayBlock,
  expectToast,
  launchApp,
  setView,
  todayKey,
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

const FAST_TRACKING_ENV = {
  SUPERFOCUS_TRACKING_FORCE_PERMISSIONS: 'granted',
  SUPERFOCUS_TRACKING_SCREENSHOT_INTERVAL_SEC: '0.05',
  SUPERFOCUS_TRACKING_CHUNK_MS: '600',
  SUPERFOCUS_TRACKING_TICK_MS: '80',
  SUPERFOCUS_TRACKING_MIN_IDLE_MS: '150',
  SUPERFOCUS_TRACKING_STALL_MS: '10000',
  SUPERFOCUS_TRACKING_RESPAWN_MS: '100',
};

interface HelperLogEntry {
  ts?: number;
  command?: string;
  args?: string[];
  dir?: string;
  privacyRules?: string;
  rules?: { blockedIdentifiers?: string[]; useDefaults?: boolean };
  phases?: number;
}

async function readHelperLog(session: AppSession): Promise<HelperLogEntry[]> {
  try {
    const raw = await readFile(session.helperLogPath, 'utf8');
    return raw
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as HelperLogEntry);
  } catch {
    return [];
  }
}

async function openSettings(page: Page) {
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Desktop app', exact: true }).click();
  await expect(dialog.getByRole('heading', { name: 'Desktop app' })).toBeVisible();
  return dialog;
}

async function trackingPrefs(page: Page) {
  return page.evaluate(() => window.superfocus!.tracking.getPrefs());
}

test('captures chunks locally, hides blocked titles, shows the reality lane and breakdown, and flushes on finish', async () => {
  const phases = [
    { durationMs: 3000, front: 'com.microsoft.VSCode', frontName: 'Code', title: 'reality-e2e.ts — hyperfocus' },
    { durationMs: 1000, front: 'com.tinyspeck.slackmacgap', frontName: 'Slack', title: '#general — Slack' },
    { durationMs: 1000, front: 'com.1password.1password', frontName: '1Password', title: 'Secret Vault — 1Password' },
    { durationMs: 30000, front: 'com.microsoft.VSCode', frontName: 'Code', title: 'reality-e2e.ts — hyperfocus' },
  ];
  session = await launchApp({
    fakeHelper: 'tracking',
    scenario: { phases },
    env: { ...FAST_TRACKING_ENV, SUPERFOCUS_TRACKING_CHUNK_MS: '100000' },
  });
  const { page } = session;
  await setView(page, 'Day');
  const today = await todayKey(page);
  const placeholder = page.getByText('As you make progress, what you actually did will appear here');
  await expect(placeholder).toBeVisible();

  await page.evaluate(async () => {
    for (const block of await window.superfocus!.storage.list('blocks')) {
      await window.superfocus!.storage.delete('blocks', (block as { id: string }).id);
    }
  });
  await createTodayBlock(page, {
    title: 'Reality E2E block',
    startMinutesFromNow: -5,
    durationMinutes: 60,
    taskTitle: 'Reality E2E',
  });
  await blockLabel(page, 'Reality E2E block').click();
  await expect(blockDetail(page)).toBeVisible();
  await blockDetail(page).getByRole('button', { name: 'Start focus' }).click();
  await expect(page.getByRole('region', { name: 'Focus timer' })).toContainText('Reality E2E');

  await page.getByRole('button', { name: 'Reality Tracking', exact: true }).click();
  await expect(page.getByText('Not tracking yet.')).toBeVisible();
  await page.getByRole('switch', { name: 'Track what you work on during focus', exact: true }).click();
  await expectToast(page, 'Reality Tracking turned on');
  await expect(page.getByTestId('tracking-since')).toContainText('Tracking since');
  await page.keyboard.press('Escape');

  const prefs = await trackingPrefs(page);
  expect(prefs).toMatchObject({
    canTrack: true,
    autoTracking: true,
    screenGranted: true,
    axGranted: true,
  });
  expect(prefs.captureStartedMs).toEqual(expect.any(Number));
  expect(prefs.blocklist.blockedIdentifiers).toContain('com.1password.1password');

  const rules = JSON.parse(
    await readFile(join(session.userDataDir, 'tracking-privacy.json'), 'utf8'),
  ) as { blockedIdentifiers: string[]; useDefaults: boolean };
  expect(rules.blockedIdentifiers).toContain('com.1password.1password');
  expect(rules.useDefaults).toBe(true);

  await expect
    .poll(async () => (await readHelperLog(session!)).some((entry) => entry.command === 'screenshots'), {
      timeout: 15000,
    })
    .toBe(true);
  const spawn = (await readHelperLog(session)).find((entry) => entry.command === 'screenshots');
  expect(spawn?.ts).toEqual(expect.any(Number));
  const helperDir = spawn?.dir;
  expect(helperDir).toEqual(expect.any(String));
  await expect
    .poll(async () => (await readdir(helperDir!)).filter((name) => name.endsWith('.jpg')).length, { timeout: 15000 })
    .toBeGreaterThan(0);
  await expect.poll(async () => Date.now() - spawn!.ts!, { timeout: 15000 }).toBeGreaterThan(5300);

  const beforeFinish = await waitForStore(session, () => true);
  expect(Object.keys(beforeFinish.collections.trackingChunks ?? {})).toHaveLength(0);
  expect((await readHelperLog(session)).filter((entry) => entry.command === 'composite')).toHaveLength(0);
  await expect(placeholder).toBeVisible();

  await page.getByTestId('focus-bar').getByRole('button', { name: 'Finish focus' }).click();
  const summary = page.getByRole('dialog', { name: 'Focus session complete' });
  await expect(summary).toBeVisible();

  const store = await waitForStore(
    session,
    (value) => Object.keys(value.collections.trackingChunks ?? {}).length >= 1,
    15000,
  );
  const chunks = Object.values(store.collections.trackingChunks ?? {});
  const beats = chunks.flatMap((chunk) => (chunk.heartbeats as Array<Record<string, unknown>>) ?? []);
  expect(beats.some((beat) => beat.front === 'com.microsoft.VSCode' && String(beat.title).includes('reality-e2e'))).toBe(
    true,
  );
  expect(
    beats.some((beat) => beat.front === 'com.tinyspeck.slackmacgap' && String(beat.title).includes('#general')),
  ).toBe(true);
  const privateBeat = beats.find((beat) => beat.front === 'com.1password.1password');
  expect(privateBeat).toMatchObject({ title: 'hidden by your privacy settings', blocked: true });
  expect(await readFile(session.storePath, 'utf8')).not.toContain('Secret Vault');

  const videosDir = join(session.userDataDir, 'tracking', 'videos');
  await expect.poll(async () => existsSync(videosDir) && (await readdir(videosDir)).length >= 1).toBe(true);
  const videoNames = await readdir(videosDir);
  const videoStat = await stat(join(videosDir, videoNames[0]!));
  expect(videoStat.size).toBeGreaterThan(0);
  for (const chunk of chunks) {
    expect(String(chunk.videoFile)).toMatch(/^videos\/\d+\.mp4$/);
    expect(Number(chunk.videoBytes)).toBeGreaterThan(0);
    expect((chunk.frameTimestampsMs as unknown[]).length).toBeGreaterThan(0);
  }
  await expect
    .poll(async () => (await readHelperLog(session!)).filter((entry) => entry.command === 'composite').length)
    .toBeGreaterThanOrEqual(1);

  const sessionBreakdown = summary.getByTestId('session-focus-breakdown');
  await expect(sessionBreakdown).toBeVisible();
  await expect(sessionBreakdown).toContainText('Focus quality breakdown');
  await expect(sessionBreakdown).toContainText('Reality E2E');
  await expect(sessionBreakdown.locator('[data-breakdown-row="distraction"]')).toContainText(
    'Distraction · Slack: #general — Slack',
  );
  await expect(sessionBreakdown).toContainText('1Password: hidden by your privacy settings');
  await expect(sessionBreakdown).not.toContainText('Secret Vault');
  await summary.getByRole('button', { name: 'Close' }).click();
  await expect(summary).toBeHidden();

  const lane = page.getByTestId(`reality-lane-${today}`);
  await expect(lane).toBeVisible();
  await expect(lane.locator('[data-reality-kind="taskWork"]').first()).toContainText('reality-e2e.ts — hyperfocus');
  await expect(lane.locator('[data-reality-kind="distraction"]').first()).toContainText(
    'Distraction · Slack: #general — Slack',
  );
  await expect(lane.locator('[data-reality-kind="private"]').first()).toContainText(
    'Hidden by your privacy settings',
  );
  await expect(placeholder).toHaveCount(0);

  const breakdown = page.getByTestId('focus-quality-breakdown');
  await expect(breakdown).toBeVisible();
  await expect(breakdown).toContainText('Focus quality breakdown');
  await expect(breakdown).toContainText('Reality E2E');
  await expect(breakdown.locator('[data-breakdown-row="distraction"]')).toContainText(
    'Distraction · Slack: #general — Slack',
  );
  await expect(breakdown).toContainText('1Password: hidden by your privacy settings');
  await expect(breakdown).not.toContainText('Secret Vault');
  await expect(breakdown.getByTestId('focus-quality-score')).toContainText('%');
});

test('records idle spans, fills idle time, persists blocklist edits, stops capture and deletes stored data', async () => {
  const phases = [
    { durationMs: 60000, afk: true, front: 'com.microsoft.VSCode', frontName: 'Code', title: 'reality-e2e.ts — hyperfocus' },
  ];
  session = await launchApp({ fakeHelper: 'tracking', scenario: { phases }, env: FAST_TRACKING_ENV });
  const { page } = session;
  await setView(page, 'Day');
  const today = await todayKey(page);
  const placeholder = page.getByText('As you make progress, what you actually did will appear here');
  await expect(placeholder).toBeVisible();

  const settings = await openSettings(page);
  await expect(settings.getByRole('heading', { name: 'Reality Tracking' })).toBeVisible();
  await expect(settings.getByText(/Screen Recording: Granted · Accessibility: Granted/)).toBeVisible();
  await settings.getByRole('switch', { name: 'Track what you work on during focus', exact: true }).click();
  await expectToast(page, 'Reality Tracking turned on');
  await waitForStore(session, (value) => {
    const toolkit = Object.values(value.collections.toolkitSettings ?? {})[0] as
      | { extensions?: { realityTracking?: boolean } }
      | undefined;
    return toolkit?.extensions?.realityTracking === true;
  });
  await waitForStore(session, (value) => Object.keys(value.collections.trackingIdleSpans ?? {}).length >= 1, 15000);
  const capturedIdle = Object.values(
    (await waitForStore(session, (value) => Object.keys(value.collections.trackingIdleSpans ?? {}).length >= 1))
      .collections.trackingIdleSpans ?? {},
  )[0] as { startedAtMs: number; endedAtMs: number };
  expect(capturedIdle.endedAtMs - capturedIdle.startedAtMs).toBeGreaterThanOrEqual(150);
  await expect
    .poll(async () => (await readHelperLog(session!)).some((entry) => entry.command === 'screenshots'))
    .toBe(true);

  await settings.getByRole('button', { name: 'Close settings', exact: true }).click();
  await expect(settings).toBeHidden();

  const seedNow = await page.evaluate(() => Date.now());
  const seedId = `idle-seed-${seedNow}`;
  await page.evaluate(
    async ({ id, now }) => {
      await window.superfocus!.storage.put('trackingIdleSpans', id, {
        id,
        startedAtMs: now - 5 * 60_000,
        endedAtMs: now - 60_000,
        timezone: 'local',
        createdAt: new Date(now).toISOString(),
      });
    },
    { id: seedId, now: seedNow },
  );

  const lane = page.getByTestId(`reality-lane-${today}`);
  await expect(lane).toBeVisible();
  await expect(lane.locator('[data-reality-kind="idle"]').first()).toContainText('Idle');
  await expect(placeholder).toHaveCount(0);
  await lane.getByRole('button', { name: 'Fill in idle time' }).first().click();
  const fill = page.getByRole('dialog', { name: 'Fill in idle time' });
  await expect(fill).toBeVisible();
  await fill.getByPlaceholder('What were you doing?').fill('Deep work');
  await fill.getByRole('button', { name: 'Save', exact: true }).click();
  await expectToast(page, 'Filled in: Deep work');
  await waitForStore(session, (value) =>
    Object.values(value.collections.trackingCards ?? {}).some(
      (card) => card.label === 'Deep work' && card.kind === 'idle-fill',
    ),
  );
  await expect(lane).toContainText('Deep work');
  await expect(lane.locator('[data-reality-kind="filled"]').first()).toContainText('Filled in');
  const breakdown = page.getByTestId('focus-quality-breakdown');
  await expect(breakdown.locator('[data-breakdown-row="filled"]')).toContainText('Filled in: Deep work');

  const settingsAgain = await openSettings(page);
  await expect(settingsAgain.getByText('Privacy blocklist')).toBeVisible();
  await expect(settingsAgain.getByText('1Password', { exact: true }).first()).toBeVisible();
  await expect(
    settingsAgain.getByRole('button', { name: 'Remove 1Password from privacy blocklist' }),
  ).toHaveCount(0);
  const select = settingsAgain.getByLabel('Add blocked app');
  await expect(select.getByRole('option', { name: 'Safari' })).toBeAttached();
  await select.selectOption('com.apple.Safari');
  await settingsAgain.getByRole('button', { name: 'Add app', exact: true }).click();
  await expectToast(page, 'Privacy blocklist updated');
  await waitForStore(session, (value) => {
    const desktop = value.collections.desktopSettings?.desktop as
      | { tracking?: { privacyBlocklist?: { blockedIdentifiers?: string[] } } }
      | undefined;
    return desktop?.tracking?.privacyBlocklist?.blockedIdentifiers?.includes('com.apple.Safari') === true;
  });
  await expect(
    settingsAgain.getByRole('button', { name: 'Remove Safari from privacy blocklist' }),
  ).toBeVisible();
  await expect
    .poll(async () => {
      try {
        const rules = JSON.parse(
          await readFile(join(session!.userDataDir, 'tracking-privacy.json'), 'utf8'),
        ) as { blockedIdentifiers: string[] };
        return rules.blockedIdentifiers.includes('com.apple.Safari');
      } catch {
        return false;
      }
    })
    .toBe(true);
  await expect
    .poll(async () => (await readHelperLog(session!)).filter((entry) => entry.command === 'screenshots').length)
    .toBeGreaterThanOrEqual(2);
  await settingsAgain.getByRole('button', { name: 'Close settings', exact: true }).click();
  await expect(settingsAgain).toBeHidden();

  const userDataDir = session.userDataDir;
  await session.close();
  await writeFile(join(userDataDir, 'fake-helper.log'), '', 'utf8');
  session = await launchApp({
    userDataDir,
    fakeHelper: 'tracking',
    scenario: { phases },
    env: FAST_TRACKING_ENV,
  });
  const page2 = session.page;
  await setView(page2, 'Day');
  await expect
    .poll(async () => (await trackingPrefs(page2)).blocklist.blockedIdentifiers)
    .toContain('com.apple.Safari');
  const prefsAfterRestart = await trackingPrefs(page2);
  expect(prefsAfterRestart.autoTracking).toBe(true);
  const rulesAfterRestart = JSON.parse(
    await readFile(join(userDataDir, 'tracking-privacy.json'), 'utf8'),
  ) as { blockedIdentifiers: string[] };
  expect(rulesAfterRestart.blockedIdentifiers).toContain('com.apple.Safari');
  await expect
    .poll(async () => (await readHelperLog(session!)).some((entry) => entry.command === 'screenshots'))
    .toBe(true);
  const restartSpawn = (await readHelperLog(session)).find((entry) => entry.command === 'screenshots');
  expect(restartSpawn?.rules?.blockedIdentifiers).toContain('com.apple.Safari');

  const lane2 = page2.getByTestId(`reality-lane-${today}`);
  await expect(lane2).toBeVisible();
  await expect(lane2).toContainText('Deep work');
  await expect(page2.getByTestId('focus-quality-breakdown')).toContainText('Filled in: Deep work');

  await page2.getByRole('button', { name: 'Reality Tracking', exact: true }).click();
  const toggle = page2.getByRole('switch', { name: 'Track what you work on during focus', exact: true });
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await toggle.click();
  await expectToast(page2, 'Reality Tracking turned off');
  await expect
    .poll(async () => {
      const prefs = await trackingPrefs(page2);
      return prefs.autoTracking === false && prefs.captureStartedMs === null;
    })
    .toBe(true);
  await expect
    .poll(async () => (await readHelperLog(session!)).filter((entry) => entry.command === 'screenshots-stop').length)
    .toBeGreaterThanOrEqual(1);
  await page2.keyboard.press('Escape');
  await page2.waitForTimeout(900);
  const stoppedStore = await waitForStore(session, () => true);
  const stoppedCounts = {
    chunks: Object.keys(stoppedStore.collections.trackingChunks ?? {}).length,
    idle: Object.keys(stoppedStore.collections.trackingIdleSpans ?? {}).length,
    cards: Object.keys(stoppedStore.collections.trackingCards ?? {}).length,
  };
  const stoppedSpawns = (await readHelperLog(session)).filter((entry) => entry.command === 'screenshots').length;
  await page2.waitForTimeout(900);
  const laterStore = await waitForStore(session, () => true);
  expect({
    chunks: Object.keys(laterStore.collections.trackingChunks ?? {}).length,
    idle: Object.keys(laterStore.collections.trackingIdleSpans ?? {}).length,
    cards: Object.keys(laterStore.collections.trackingCards ?? {}).length,
  }).toEqual(stoppedCounts);
  expect((await readHelperLog(session)).filter((entry) => entry.command === 'screenshots').length).toBe(stoppedSpawns);

  const settingsFinal = await openSettings(page2);
  const storedData = settingsFinal.getByTestId('stored-tracking-data');
  await expect(storedData).toBeVisible();
  await settingsFinal.getByRole('button', { name: 'Delete stored tracking data', exact: true }).click();
  const confirm = page2.getByRole('dialog', { name: 'Delete stored tracking data' });
  await expect(confirm).toBeVisible();
  await confirm.getByRole('button', { name: 'Delete tracking data', exact: true }).click();
  await expectToast(page2, 'Stored tracking data deleted');
  await waitForStore(
    session,
    (value) =>
      Object.keys(value.collections.trackingChunks ?? {}).length === 0 &&
      Object.keys(value.collections.trackingIdleSpans ?? {}).length === 0 &&
      Object.keys(value.collections.trackingCards ?? {}).length === 0,
  );
  await waitForStore(session, (value) => {
    const desktop = value.collections.desktopSettings?.desktop as
      | { tracking?: { trackingSinceMs?: number | null } }
      | undefined;
    return desktop?.tracking?.trackingSinceMs === null;
  });
  expect(existsSync(join(userDataDir, 'tracking'))).toBe(false);
  await settingsFinal.getByRole('button', { name: 'Close settings', exact: true }).click();
  await expect(settingsFinal).toBeHidden();
  await expect(page2.getByText('As you make progress, what you actually did will appear here')).toBeVisible();
  await expect(page2.getByTestId('focus-quality-breakdown')).toContainText('No tracking yet.');
});

test('applies an imported desktop settings blocklist to stored chunks and restarts capture', async () => {
  session = await launchApp({
    fakeHelper: 'tracking',
    scenario: {
      phases: [
        { durationMs: 30000, front: 'com.tinyspeck.slackmacgap', frontName: 'Slack', title: '#general — Slack' },
      ],
    },
    env: FAST_TRACKING_ENV,
  });
  const { page } = session;
  await setView(page, 'Day');
  const settings = await openSettings(page);
  await settings.getByRole('switch', { name: 'Track what you work on during focus', exact: true }).click();
  await expectToast(page, 'Reality Tracking turned on');
  await settings.getByRole('button', { name: 'Close settings', exact: true }).click();
  await expect(settings).toBeHidden();

  await waitForStore(
    session,
    (value) => {
      const chunks = Object.values(value.collections.trackingChunks ?? {});
      return chunks.some((chunk) =>
        ((chunk.heartbeats as Array<Record<string, unknown>>) ?? []).some(
          (beat) => beat.front === 'com.tinyspeck.slackmacgap' && beat.title === '#general — Slack',
        ),
      );
    },
    15000,
  );

  await page.evaluate(async () => {
    const list = await window.superfocus!.storage.list('desktopSettings');
    const current = (list[0] ?? { id: 'desktop' }) as Record<string, unknown>;
    const tracking = (current.tracking ?? {}) as Record<string, unknown>;
    await window.superfocus!.storage.put('desktopSettings', 'desktop', {
      ...current,
      id: 'desktop',
      tracking: {
        ...tracking,
        privacyBlocklist: {
          blockedIdentifiers: ['com.tinyspeck.slackmacgap'],
          urlPatterns: [],
          useDefaults: false,
        },
      },
    });
  });

  await expect
    .poll(async () => {
      const rules = JSON.parse(
        await readFile(join(session!.userDataDir, 'tracking-privacy.json'), 'utf8'),
      ) as { blockedIdentifiers: string[]; useDefaults: boolean };
      return rules.blockedIdentifiers.includes('com.tinyspeck.slackmacgap') && rules.useDefaults === false;
    })
    .toBe(true);
  await expect
    .poll(async () => (await readHelperLog(session!)).filter((entry) => entry.command === 'screenshots').length)
    .toBeGreaterThanOrEqual(2);
  const store = await waitForStore(session, (value) => {
    const chunks = Object.values(value.collections.trackingChunks ?? {});
    if (chunks.length === 0) return false;
    const beats = chunks.flatMap((chunk) => (chunk.heartbeats as Array<Record<string, unknown>>) ?? []);
    const slackBeats = beats.filter((beat) => beat.front === 'com.tinyspeck.slackmacgap');
    return (
      slackBeats.length > 0 &&
      slackBeats.every((beat) => beat.blocked === true && beat.title === 'hidden by your privacy settings') &&
      !JSON.stringify(chunks).includes('#general — Slack')
    );
  }, 15000);
  expect(JSON.stringify(store.collections.trackingChunks)).not.toContain('#general — Slack');
});

test('requests permissions when denied and does not capture without them', async () => {
  session = await launchApp({
    fakeHelper: 'tracking',
    scenario: {
      phases: [
        { durationMs: 30000, front: 'com.microsoft.VSCode', frontName: 'Code', title: 'reality-e2e.ts — hyperfocus' },
      ],
    },
    env: { ...FAST_TRACKING_ENV, SUPERFOCUS_TRACKING_FORCE_PERMISSIONS: 'denied' },
  });
  const { page } = session;
  await setView(page, 'Day');
  const settings = await openSettings(page);
  await expect(settings.getByText(/Screen Recording: Denied · Accessibility: Not granted/)).toBeVisible();
  await expect(settings.getByRole('switch', { name: 'Use default privacy list' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await expect(settings.getByText('1Password', { exact: true }).first()).toBeVisible();
  await expect(
    settings.getByRole('button', { name: 'Remove 1Password from privacy blocklist' }),
  ).toHaveCount(0);

  await settings.getByRole('button', { name: 'Request Screen Recording', exact: true }).click();
  await expectToast(page, 'Screen Recording still needed');
  await expect
    .poll(async () => (await readHelperLog(session!)).some((entry) => entry.command === 'request-screen'))
    .toBe(true);
  await settings.getByRole('button', { name: 'Request Accessibility', exact: true }).click();
  await expectToast(page, 'Accessibility still needed');

  await settings.getByRole('switch', { name: 'Track what you work on during focus', exact: true }).click();
  await expectToast(page, 'Reality Tracking turned on');
  await waitForStore(session, (value) => {
    const toolkit = Object.values(value.collections.toolkitSettings ?? {})[0] as
      | { extensions?: { realityTracking?: boolean } }
      | undefined;
    return toolkit?.extensions?.realityTracking === true;
  });
  const prefs = await trackingPrefs(page);
  expect(prefs.autoTracking).toBe(true);
  expect(prefs.captureStartedMs).toBeNull();
  expect(prefs.screenGranted).toBe(false);
  expect(prefs.axGranted).toBe(false);
  await page.waitForTimeout(700);
  expect((await readHelperLog(session)).some((entry) => entry.command === 'screenshots')).toBe(false);
  const store = await waitForStore(session, () => true);
  expect(Object.keys(store.collections.trackingChunks ?? {})).toHaveLength(0);
  expect(Object.keys(store.collections.trackingIdleSpans ?? {})).toHaveLength(0);
  await settings.getByRole('button', { name: 'Close settings', exact: true }).click();
  await expect(settings).toBeHidden();
  await expect(page.getByText('As you make progress, what you actually did will appear here')).toBeVisible();
});
