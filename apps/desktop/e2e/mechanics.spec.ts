import { expect, test, type Page } from '@playwright/test';
import { reminderWindowPosition } from '@superfocus/core';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import {
  blockDetail,
  blockLabel,
  createBlockAt,
  createTodayBlock,
  desktopCommand,
  dragBlock,
  launchApp,
  openSpotlight,
  scrollGrid,
  setView,
  todayKey,
  trayState,
  waitForShieldHidden,
  waitForShieldWindow,
  waitForWindow,
  waitForWindowHidden,
  waitForWindowVisible,
  type AppSession,
} from './helpers';

const execFileAsync = promisify(execFile);
const desktopDir = process.cwd();
const helperPath = join(desktopDir, 'resources', 'sffocuswatch');
const TINY_JPEG_BASE64 =
  '/9j/4AAQSkZJRgABAQAASABIAAD/4QBMRXhpZgAATU0AKgAAAAgAAYdpAAQAAAABAAAAGgAAAAAAA6ABAAMAAAABAAEAAKACAAQAAAABAAAAAqADAAQAAAABAAAAAgAAAAD/7QA4UGhvdG9zaG9wIDMuMAA4QklNBAQAAAAAAAA4QklNBCUAAAAAABDUHYzZjwCyBOmACZjs+EJ+/8AAEQgAAgACAwEiAAIRAQMRAf/EAB8AAAEFAQEBAQEBAAAAAAAAAAABAgMEBQYHCAkKC//EALUQAAIBAwMCBAMFBQQEAAABfQECAwAEEQUSITFBBhNRYQcicRQygZGhCCNCscEVUtHwJDNicoIJChYXGBkaJSYnKCkqNDU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6g4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2drh4uPk5ebn6Onq8fLz9PX29/j5+v/EAB8BAAMBAQEBAQEBAQEAAAAAAAABAgMEBQYHCAkKC//EALURAAIBAgQEAwQHBQQEAAECdwABAgMRBAUhMQYSQVEHYXETIjKBCBRCkaGxwQkjM1LwFWJy0QoWJDThJfEXGBkaJicoKSo1Njc4OTpDREVGR0hJSlNUVVZXWFlaY2RlZmdoaWpzdHV2d3h5eoKDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uLj5OXm5+jp6vLz9PX29/j5+v/bAEMAAgICAgICAwICAwUDAwMFBgUFBQUGCAYGBgYGCAoICAgICAgKCgoKCgoKCgwMDAwMDA4ODg4ODw8PDw8PDw8PD//bAEMBAgICBAQEBwQEBxALCQsQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEP/dAAQAAf/aAAwDAQACEQMRAD8A+L6KKK/lM/38P//Z';

function runHelper(args: string[]) {
  return execFileAsync(helperPath, args, { maxBuffer: 64 * 1024 * 1024 });
}

let session: AppSession | undefined;

test.afterEach(async () => {
  if (session) {
    await session.close();
    await session.cleanup();
    session = undefined;
  }
});

async function dismissPrimingNotice(app: AppSession['app']): Promise<void> {
  const reminder = await waitForWindow(app, 'Block Reminder');
  const root = reminder.getByTestId('reminder-window');
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await waitForWindowVisible(app, 'Block Reminder');
    const text = (await root.textContent()) ?? '';
    if (text.includes('Reminders are on')) {
      await root.getByRole('button', { name: 'Dismiss' }).click();
      await waitForWindowHidden(app, 'Block Reminder');
      return;
    }
    const dismiss = root.getByRole('button', { name: 'Dismiss' });
    if ((await dismiss.count()) > 0) await dismiss.click();
    await waitForWindowHidden(app, 'Block Reminder');
  }
}

async function windowBounds(app: AppSession['app'], urlPart: string) {
  return app.evaluate(({ BrowserWindow }, part) => {
    const win = BrowserWindow.getAllWindows().find((candidate) => candidate.webContents.getURL().includes(part));
    return win ? win.getBounds() : null;
  }, urlPart);
}

async function workArea(app: AppSession['app']) {
  return app.evaluate(({ screen }) => screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea);
}

async function primaryWorkArea(app: AppSession['app']) {
  return app.evaluate(({ screen }) => screen.getPrimaryDisplay().workArea);
}

async function openSettings(page: Page) {
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  await expect(dialog).toBeVisible();
  return dialog;
}

test('matches the calendar, shell and focus geometry', async () => {
  session = await launchApp();
  const { page, app } = session;
  await dismissPrimingNotice(app);
  await setView(page, 'Week');
  const allDay = await page.getByTestId('all-day-row').boundingBox();
  expect(allDay?.height).toBe(28);
  await setView(page, 'Day');
  const today = await todayKey(page);

  const topBar = await page.locator('header').first().boundingBox();
  expect(topBar?.height).toBe(44);
  const coachBar = await page.locator('[data-coach-dock]').boundingBox();
  expect(coachBar?.height).toBe(38);

  const grid = await page.evaluate(() => {
    const content = document.querySelector('.calendar-content');
    const row = content?.firstElementChild as HTMLElement | null;
    const timeColumn = row?.firstElementChild as HTMLElement | null;
    const hourCell = timeColumn?.firstElementChild as HTMLElement | null;
    return {
      timeColumnWidth: timeColumn?.getBoundingClientRect().width ?? 0,
      hourHeight: hourCell?.getBoundingClientRect().height ?? 0,
      gridHeight: row?.getBoundingClientRect().height ?? 0,
      sleepOverlay: getComputedStyle(document.documentElement).getPropertyValue('--calendar-sleep-overlay').trim(),
    };
  });
  expect(grid.timeColumnWidth).toBe(64);
  expect(grid.hourHeight).toBe(72);
  expect(grid.gridHeight).toBe(24 * 72);
  expect(grid.sleepOverlay).toContain('.03');

  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await page.getByRole('button', { name: 'Switch to dark theme', exact: true }).click();
  await expect(page.locator('html')).toHaveClass(/dark/);
  const darkOverlay = await page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue('--calendar-sleep-overlay').trim(),
  );
  expect(darkOverlay).toContain('.25');
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await page.getByRole('button', { name: 'Switch to light theme', exact: true }).click();

  const nowHour = new Date().getHours();
  const freePairs: [number, number][] = [
    [6, 8],
    [5, 7],
    [4, 6],
    [3, 5],
  ];
  const [baseHour, protectedHour] =
    freePairs.find(([hour, protectedAt]) => Math.abs(hour - nowHour) > 2 && Math.abs(protectedAt - nowHour) > 2) ??
    freePairs.find(([hour]) => Math.abs(hour - nowHour) > 2) ??
    [6, 8];
  const hourLabel = (hour: number) => String(hour).padStart(2, '0');
  await createBlockAt(page, today, baseHour);
  await expect(blockLabel(page, 'New block')).toHaveAttribute(
    'aria-label',
    `New block, ${hourLabel(baseHour)}:00 - ${hourLabel(baseHour + 1)}:00`,
  );
  await dragBlock(page, 'New block', { y: 4 }, { scrollTo: baseHour * 72 - 300 });
  await expect(blockLabel(page, 'New block')).toHaveAttribute(
    'aria-label',
    `New block, ${hourLabel(baseHour)}:00 - ${hourLabel(baseHour + 1)}:00`,
  );
  await dragBlock(page, 'New block', { y: 20 }, { scrollTo: baseHour * 72 - 300 });
  await expect(blockLabel(page, 'New block')).toHaveAttribute(
    'aria-label',
    `New block, ${hourLabel(baseHour)}:15 - ${hourLabel(baseHour + 1)}:15`,
  );

  await blockDetail(page).getByRole('button', { name: 'Start focus' }).click();
  const focusBar = page.getByTestId('focus-bar');
  await expect(focusBar).toBeVisible();
  const focusBarBox = await focusBar.boundingBox();
  expect(focusBarBox?.height).toBe(44);
  const ringStroke = await page
    .locator('[aria-label="Focus quality"] circle')
    .first()
    .getAttribute('stroke-width');
  expect(ringStroke).toBe('4');

  const widget = await waitForWindow(app, 'Focus Timer');
  await waitForWindowVisible(app, 'Focus Timer');
  const bubble = await widget.locator('[aria-label="Expand floating timer"]').boundingBox();
  expect(bubble?.width).toBe(68);
  expect(bubble?.height).toBe(68);
  const widgetMin = await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find((candidate) => candidate.webContents.getURL().includes('mini/index.html'));
    return win?.getMinimumSize() ?? null;
  });
  expect(widgetMin).toEqual([320, 96]);
  const primary = await primaryWorkArea(app);
  const initialBounds = await windowBounds(app, 'mini/index.html');
  expect(initialBounds?.width).toBe(320);
  expect(initialBounds?.x).toBe(primary.x + primary.width - 320 - 24);
  expect(initialBounds?.y).toBe(primary.y + 24);
  await page.evaluate(() => window.superfocus!.widget.setWidth(900));
  await expect.poll(async () => (await windowBounds(app, 'mini/index.html'))?.width).toBe(600);
  await page.evaluate(() => window.superfocus!.widget.setWidth(100));
  await expect.poll(async () => (await windowBounds(app, 'mini/index.html'))?.width).toBe(320);

  const tray = await trayState(page);
  expect(tray.title).toMatch(/^ \d{2}:\d{2} · New block$/);
  expect(tray.tooltip).toMatch(/^New block · \d{2}:\d{2}$/);

  await desktopCommand(page, { type: 'finish' });
  const summary = page.getByRole('dialog', { name: 'Focus session complete' });
  await expect(summary).toBeVisible();
  await summary.getByRole('button', { name: 'Close' }).click();

  await createBlockAt(page, today, protectedHour);
  await blockDetail(page).getByRole('group', { name: 'Block type' }).getByRole('button', { name: 'Protected', exact: true }).click();
  const protectedCard = page.locator('[data-block-type="protected"]').filter({ hasText: 'New block' }).first();
  await expect(protectedCard).toBeVisible();
  const hatching = await protectedCard.evaluate((element) => (element as HTMLElement).style.backgroundImage);
  expect(hatching).toContain('repeating-linear-gradient(135deg');
  expect(hatching).toContain('22%');
  await scrollGrid(page, 0);
});

test('matches the overlay window geometry', async () => {
  session = await launchApp();
  const { page, app } = session;
  await dismissPrimingNotice(app);
  const area = await workArea(app);

  const mainMin = await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find((candidate) => candidate.getTitle() === 'Superfocus');
    return win?.getMinimumSize() ?? null;
  });
  expect(mainMin).toEqual([800, 600]);

  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Focus', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Focus', level: 1 })).toBeVisible();
  await page.getByRole('button', { name: 'Start focus on Configuring GitHub Copilot and Stripe tax settings' }).click();
  await expect(page.getByRole('region', { name: 'Focus timer' })).toBeVisible();
  await waitForWindowVisible(app, 'Focus Timer');
  const widgetBounds = await windowBounds(app, 'mini/index.html');
  expect(widgetBounds).not.toBeNull();

  const spotlight = await openSpotlight(app, page, 'task');
  await waitForWindowVisible(app, 'Quick Schedule');
  const spotlightBounds = await windowBounds(app, 'spotlight/index.html');
  expect(spotlightBounds?.width).toBe(480);
  expect(spotlightBounds?.x).toBe(Math.round(area.x + (area.width - 480) / 2));
  expect(Math.abs((spotlightBounds?.y ?? 0) - Math.round(area.y + area.height * 0.24))).toBeLessThanOrEqual(2);
  await spotlight.evaluate(() => window.superfocus!.spotlight.resize(40));
  await expect.poll(async () => (await windowBounds(app, 'spotlight/index.html'))?.height).toBe(88);
  await spotlight.keyboard.press('Escape');
  await waitForWindowHidden(app, 'Quick Schedule');

  await createTodayBlock(page, { title: 'Upcoming block', startMinutesFromNow: 1, durationMinutes: 30 });
  await waitForWindowVisible(app, 'Block Reminder');
  const reminderBounds = await windowBounds(app, 'reminder/index.html');
  expect(reminderBounds?.width).toBe(380);
  if (!reminderBounds || !widgetBounds) throw new Error('expected reminder and widget bounds');
  const expectedReminder = reminderWindowPosition(area, { width: reminderBounds.width, height: reminderBounds.height }, widgetBounds);
  expect(reminderBounds.x).toBe(expectedReminder.x);
  expect(reminderBounds.y).toBe(expectedReminder.y);
  const reminder = await waitForWindow(app, 'Block Reminder');
  await reminder.getByTestId('reminder-window').getByRole('button', { name: 'Dismiss' }).click();
  await waitForWindowHidden(app, 'Block Reminder');

  const dialog = await openSettings(page);
  await dialog.getByRole('button', { name: 'Distraction Blocking' }).click();
  await dialog.getByRole('switch', { name: 'Turn on Distraction Blocking' }).click();
  await dialog.getByRole('button', { name: 'Add preset' }).click();
  const editor = dialog.getByRole('region', { name: 'Preset editor' });
  await editor.getByLabel('Preset name').fill('Deep work');
  await editor.getByLabel('Installed app').selectOption('com.tinyspeck.slackmacgap');
  await editor.getByRole('button', { name: 'Add desktop app' }).click();
  await editor.getByLabel('Protected time').click();
  await dialog.getByRole('button', { name: 'Close settings' }).click();
  await expect(dialog).toBeHidden();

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
  const shield = await waitForShieldWindow(app);
  await expect.poll(async () => (await windowBounds(app, 'shield/index.html'))?.width).toBe(420);
  await expect
    .poll(async () => {
      const bounds = await windowBounds(app, 'shield/index.html');
      if (!bounds) return false;
      const expectedX = Math.round(area.x + (area.width - bounds.width) / 2);
      const expectedY = Math.round(area.y + (area.height - bounds.height) / 3);
      return Math.abs(bounds.x - expectedX) <= 2 && Math.abs(bounds.y - expectedY) <= 2;
    })
    .toBe(true);
  await shield.getByRole('button', { name: 'Keep locked' }).click();
  await waitForShieldHidden(app);

  await desktopCommand(page, { type: 'finish' });
  const summary = page.getByRole('dialog', { name: 'Focus session complete' });
  await expect(summary).toBeVisible();
  await summary.getByRole('button', { name: 'Close' }).click();
});

test('native helper dry-run matches the mechanics', async () => {
  const version = await runHelper(['--version']);
  expect(version.stdout.trim()).toBe('sffocuswatch 1.0.0');

  const installed = JSON.parse((await runHelper(['installed-apps'])).stdout) as Array<{
    name?: string;
    bundleId?: string;
  }>;
  expect(Array.isArray(installed)).toBe(true);
  expect(installed.length).toBeGreaterThan(0);
  expect(installed.every((app) => typeof app.name === 'string' && typeof app.bundleId === 'string')).toBe(true);

  const running = JSON.parse((await runHelper(['list-apps'])).stdout) as Array<{
    name?: string;
    bundleId?: string;
  }>;
  expect(Array.isArray(running)).toBe(true);

  const shieldDry = JSON.parse(
    (await runHelper(['shield', '--apps', 'com.tinyspeck.slackmacgap', '--dry-run'])).stdout,
  ) as { dryRun?: boolean; apps?: string[]; targets?: Array<{ bundleId: string }> };
  expect(shieldDry.dryRun).toBe(true);
  expect(shieldDry.apps).toEqual(['com.tinyspeck.slackmacgap']);

  const emptyAllow = JSON.parse(
    (await runHelper(['shield', '--apps', 'com.tinyspeck.slackmacgap', '--allow', '', '--dry-run'])).stdout,
  ) as { targets?: Array<{ bundleId: string }> };
  expect(emptyAllow.targets).toEqual([]);


  const watchDry = JSON.parse(
    (await runHelper(['watch', '--apps', 'com.tinyspeck.slackmacgap', '--dry-run'])).stdout,
  ) as { dryRun?: boolean; front?: string | null };
  expect(watchDry.dryRun).toBe(true);
  expect('front' in watchDry).toBe(true);

  const exempt = new Set([
    'me.superfocus.clone',
    'me.superfocus.desktop',
    'me.superfocus.desktop.staging',
    'com.github.electron',
    'com.apple.finder',
    'com.apple.systempreferences',
    'com.apple.screenshot.launcher',
    'com.apple.voiceoverutility',
  ]);
  const blockAll = JSON.parse(
    (await runHelper(['shield', '--apps', 'com.tinyspeck.slackmacgap', '--block-all', '--dry-run'])).stdout,
  ) as { blockAll?: boolean; targets?: Array<{ bundleId: string }> };
  expect(blockAll.blockAll).toBe(true);
  const expectedBlockAll = running
    .filter((app) => app.bundleId && !exempt.has(app.bundleId.toLowerCase()))
    .map((app) => app.bundleId!.toLowerCase())
    .sort();
  expect((blockAll.targets ?? []).map((target) => target.bundleId.toLowerCase()).sort()).toEqual(expectedBlockAll);

  const candidate = running.find((app) => app.bundleId && !exempt.has(app.bundleId.toLowerCase()));
  if (candidate?.bundleId) {
    const id = candidate.bundleId;
    const blocked = JSON.parse(
      (await runHelper(['shield', '--apps', id, '--dry-run'])).stdout,
    ) as { targets?: Array<{ bundleId: string }> };
    expect(blocked.targets?.some((target) => target.bundleId.toLowerCase() === id.toLowerCase())).toBe(true);
    const allowEmpty = JSON.parse(
      (await runHelper(['shield', '--apps', id, '--allow', '', '--dry-run'])).stdout,
    ) as { targets?: Array<{ bundleId: string }> };
    expect(allowEmpty.targets?.some((target) => target.bundleId.toLowerCase() === id.toLowerCase())).toBe(false);
    const allowSelf = JSON.parse(
      (await runHelper(['shield', '--apps', id, '--allow', id, '--dry-run'])).stdout,
    ) as { targets?: Array<{ bundleId: string }> };
    expect(allowSelf.targets?.some((target) => target.bundleId.toLowerCase() === id.toLowerCase())).toBe(false);
  }
});

test('native helper screenshots dry-run, composite and request-screen match reality tracking', async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'superfocus-helper-tracking-'));
  try {
    const rulesPath = join(scratch, 'privacy-rules.json');
    await writeFile(
      rulesPath,
      JSON.stringify({ blockedIdentifiers: ['com.example.secret'], urlPatterns: [], useDefaults: true }),
      'utf8',
    );
    const screenshotsDir = join(scratch, 'frames');
    const shotsDry = JSON.parse(
      (await runHelper(['--screenshots', screenshotsDir, '--privacy-rules', rulesPath, '--dry-run'])).stdout,
    ) as {
      dryRun?: boolean;
      mode?: string;
      dir?: string;
      privacyRules?: string;
      blockedIdentifiers?: string[];
      useDefaults?: boolean;
      screenshotIntervalSec?: number;
      heartbeatIntervalSec?: number;
      afkThresholdSec?: number;
      wouldCapture?: boolean;
      heartbeat?: { title?: unknown; afk?: boolean };
    };
    expect(shotsDry).toMatchObject({
      dryRun: true,
      mode: 'screenshots',
      dir: screenshotsDir,
      privacyRules: rulesPath,
      useDefaults: true,
      screenshotIntervalSec: 10,
      heartbeatIntervalSec: 5,
      afkThresholdSec: 180,
      wouldCapture: false,
    });
    expect(shotsDry.blockedIdentifiers).toEqual(
      expect.arrayContaining(['1password', 'com.example.secret', 'yubico']),
    );
    expect(shotsDry.heartbeat).toBeTruthy();
    expect(typeof shotsDry.heartbeat?.afk).toBe('boolean');
    expect([null, 'hidden by your privacy settings']).toContain(shotsDry.heartbeat?.title);
    expect(existsSync(screenshotsDir)).toBe(false);

    const requestDry = JSON.parse((await runHelper(['request-screen', '--dry-run'])).stdout) as {
      dryRun?: boolean;
      mode?: string;
      wouldPrompt?: boolean;
    };
    expect(requestDry).toEqual({ dryRun: true, mode: 'request-screen', wouldPrompt: true });

    const framesDir = join(scratch, 'composite-frames');
    await mkdir(framesDir, { recursive: true });
    const tiny = join(scratch, 'tiny.jpg');
    await writeFile(tiny, Buffer.from(TINY_JPEG_BASE64, 'base64'));
    for (const stamp of ['1000', '2000', '3000']) {
      await execFileAsync('/usr/bin/sips', [
        '-z',
        '64',
        '64',
        '-s',
        'format',
        'jpeg',
        tiny,
        '--out',
        join(framesDir, `${stamp}.jpg`),
      ]);
    }
    const outPath = join(scratch, 'out', 'chunk.mp4');
    const compositeDry = JSON.parse(
      (await runHelper(['composite', '--dir', framesDir, '--out', outPath, '--dry-run'])).stdout,
    ) as {
      dryRun?: boolean;
      mode?: string;
      frames?: number;
      frameTimestampsMs?: number[];
      durationSec?: number;
      wouldWrite?: boolean;
    };
    expect(compositeDry).toMatchObject({
      dryRun: true,
      mode: 'composite',
      frames: 3,
      frameTimestampsMs: [1000, 2000, 3000],
      durationSec: 3,
      wouldWrite: false,
    });
    expect(existsSync(outPath)).toBe(false);

    const composite = JSON.parse(
      (await runHelper(['composite', '--dir', framesDir, '--out', outPath])).stdout,
    ) as {
      frames?: number;
      frameTimestampsMs?: number[];
      durationSec?: number;
      out?: string;
    };
    expect(composite).toMatchObject({
      frames: 3,
      frameTimestampsMs: [1000, 2000, 3000],
      durationSec: 3,
      out: outPath,
    });
    const video = await readFile(outPath);
    expect(video.length).toBeGreaterThan(100);
    expect(video.subarray(4, 8).toString('utf8')).toBe('ftyp');
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
});
