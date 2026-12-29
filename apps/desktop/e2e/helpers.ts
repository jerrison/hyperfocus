import { _electron as electron, expect, type ElectronApplication, type Page } from '@playwright/test';
import { computeFocusScore, monthGridKeys, type Block, type DateKey, type Task } from '@superfocus/core';
import type { ChildProcess } from 'node:child_process';
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TRACKING_HELPER_SCRIPT } from './trackingHelper';

const desktopDir = process.cwd();
const require = createRequire(join(desktopDir, 'package.json'));
const electronPath = require('electron') as string;

export const VIEWPORT = { width: 1280, height: 1000 };

const CLOSE_TIMEOUT_MS = 5000;
const FORCE_EXIT_TIMEOUT_MS = 2000;

function hasExited(child: ChildProcess): boolean {
  return child.exitCode !== null || child.signalCode !== null;
}

function waitForExit(child: ChildProcess, timeoutMs: number): Promise<boolean> {
  if (hasExited(child)) return Promise.resolve(true);
  return new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => {
      child.off('exit', onExit);
      resolve(hasExited(child));
    }, timeoutMs);
    const onExit = () => {
      clearTimeout(timer);
      resolve(true);
    };
    child.once('exit', onExit);
  });
}

function settleWithin(promise: Promise<unknown>, timeoutMs: number): Promise<void> {
  return new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(finish, timeoutMs);
    promise.then(finish, finish);
  });
}

function killProcessGroup(child: ChildProcess): void {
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

export interface AppSession {
  app: ElectronApplication;
  page: Page;
  userDataDir: string;
  storePath: string;
  hostsFilePath: string;
  helperPath: string;
  helperLogPath: string;
  scenarioPath: string;
  close: () => Promise<void>;
  cleanup: () => Promise<void>;
}

const FAKE_HELPER_SCRIPT = `#!/bin/sh
# Fake sffocuswatch for E2E: reports canned apps and never touches real apps.
case "$1" in
  installed-apps)
    echo '[{"name":"Slack","bundleId":"com.tinyspeck.slackmacgap","icon":null},{"name":"Notes","bundleId":"com.apple.Notes","icon":null}]'
    exit 0
    ;;
  list-apps)
    echo '[{"name":"Slack","bundleId":"com.tinyspeck.slackmacgap"}]'
    exit 0
    ;;
  shield)
    apps=""
    prev=""
    for arg in "$@"; do
      if [ "$prev" = "--apps" ]; then apps="$arg"; fi
      prev="$arg"
    done
    first=$(printf '%s' "$apps" | cut -d, -f1)
    name="$first"
    if [ "$first" = "com.tinyspeck.slackmacgap" ]; then name="Slack"; fi
    if [ -n "$first" ]; then
      printf '{"blocked":"%s","name":"%s"}\n' "$first" "$name"
    fi
    exec sleep 3600
    ;;
  watch)
    apps=""
    prev=""
    for arg in "$@"; do
      if [ "$prev" = "--apps" ]; then apps="$arg"; fi
      prev="$arg"
    done
    first=$(printf '%s' "$apps" | cut -d, -f1)
    if [ -n "$first" ]; then
      printf '{"front":"%s"}\n' "$first"
    fi
    exec sleep 3600
    ;;
  *)
    exit 0
    ;;
esac
`;

export async function launchApp(
  options: {
    userDataDir?: string;
    skipOnboarding?: boolean;
    env?: Record<string, string>;
    extraArgs?: string[];
    /** `tracking` swaps the shell helper for the Node helper that emits synthetic frames and heartbeats. */
    fakeHelper?: 'default' | 'tracking';
    /** Scenario JSON for the tracking helper (apps, phases, beatMs, frameMs). */
    scenario?: unknown;
    /** Runs after Electron launches and before the harness reads the first window, so tests can instrument the main process. */
    onLaunched?: (app: ElectronApplication) => Promise<void>;
  } = {},
): Promise<AppSession> {
  const userDataDir = options.userDataDir ?? (await mkdtemp(join(tmpdir(), 'superfocus-e2e-')));
  const trackingHelper = options.fakeHelper === 'tracking';
  const helperPath = join(userDataDir, trackingHelper ? 'fake-sffocuswatch.cjs' : 'fake-sffocuswatch.sh');
  await writeFile(helperPath, trackingHelper ? TRACKING_HELPER_SCRIPT : FAKE_HELPER_SCRIPT, 'utf8');
  await chmod(helperPath, 0o755);
  const helperLogPath = join(userDataDir, 'fake-helper.log');
  const scenarioPath = join(userDataDir, 'fake-helper-scenario.json');
  if (options.scenario !== undefined) {
    await writeFile(scenarioPath, JSON.stringify(options.scenario), 'utf8');
  }
  const hostsFilePath = join(userDataDir, 'hosts');
  await writeFile(hostsFilePath, '127.0.0.1 localhost\n', 'utf8');
  const app = await electron.launch({
    args: [...(options.extraArgs ?? []), '.'],
    cwd: desktopDir,
    executablePath: electronPath,
    env: {
      ...process.env,
      SUPERFOCUS_USER_DATA_DIR: userDataDir,
      SUPERFOCUS_HELPER_PATH: helperPath,
      SUPERFOCUS_HOSTS_FILE: hostsFilePath,
      SUPERFOCUS_BUDGET_TICK_MS: '200',
      SUPERFOCUS_BUDGET_IDLE_SECONDS: '999999',
      SUPERFOCUS_BLOCKING_TICK_MS: '200',
      SUPERFOCUS_TRACKING_FORCE_PERMISSIONS: 'denied',
      FAKE_HELPER_LOG: helperLogPath,
      ...(options.scenario !== undefined ? { FAKE_HELPER_SCENARIO: scenarioPath } : {}),
      ...options.env,
    },
  });
  await options.onLaunched?.(app);
  const page = await app.firstWindow();
  await page.waitForSelector('[aria-label="Calendar"]');
  await page.waitForFunction(() => !document.body.innerText.includes('Loading…'));
  if (options.skipOnboarding !== false) {
    const welcome = page.getByRole('dialog', { name: 'Welcome to Superfocus' });
    if (await welcome.isVisible().catch(() => false)) {
      await welcome.getByRole('button', { name: 'Continue with sample data', exact: true }).click();
      await welcome.getByRole('button', { name: 'Continue', exact: true }).click();
      await welcome.getByRole('button', { name: /I'll plan later/ }).click();
      await welcome.getByRole('button', { name: 'Skip tour', exact: true }).click();
      await expect(welcome).toBeHidden();
    }
  }
  // Pin the renderer viewport with CDP instead of resizing the native window:
  // tiling window managers (AeroSpace) own the native frame and re-tile any JS
  // setBounds, and Electron 45.8.2 on macOS 27 crashes in AppKit
  // -[NSWindow _oldPlaceWindow:fromServer:] on that native resize.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: VIEWPORT.width,
    height: VIEWPORT.height,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await page.waitForFunction(
    (size) => window.innerWidth === size.width && window.innerHeight === size.height,
    VIEWPORT,
  );
  const storePath = join(userDataDir, 'store.json');
  const child = app.process();
  const close = async (): Promise<void> => {
    if (!hasExited(child)) {
      await settleWithin(
        app.evaluate(({ BrowserWindow }) => {
          for (const window of BrowserWindow.getAllWindows()) {
            if (/\/(mini|reminder|shield|spotlight)\/index\.html$/.test(window.webContents.getURL())) {
              window.destroy();
            }
          }
        }),
        FORCE_EXIT_TIMEOUT_MS,
      );
      await settleWithin(
        app.evaluate(({ app: electronApp }) => electronApp.quit()),
        FORCE_EXIT_TIMEOUT_MS,
      );
      if (!(await waitForExit(child, CLOSE_TIMEOUT_MS))) {
        await settleWithin(
          app.evaluate(({ app: electronApp }) => electronApp.exit(0)),
          FORCE_EXIT_TIMEOUT_MS,
        );
        await waitForExit(child, FORCE_EXIT_TIMEOUT_MS);
        killProcessGroup(child);
        await waitForExit(child, FORCE_EXIT_TIMEOUT_MS);
      }
    }
    await settleWithin(app.close(), FORCE_EXIT_TIMEOUT_MS);
  };
  return {
    app,
    page,
    userDataDir,
    storePath,
    hostsFilePath,
    helperPath,
    helperLogPath,
    scenarioPath,
    close,
    cleanup: async () => {
      await rm(userDataDir, { recursive: true, force: true });
    },
  };
}

export async function waitForShieldWindow(app: ElectronApplication, timeout = 10_000): Promise<Page> {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const page = app.windows().find((candidate) => candidate.url().includes('shield/index.html'));
    if (page) {
      await page.waitForLoadState('domcontentloaded');
      return page;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('Shield window did not open');
}

export async function shieldWindowVisible(app: ElectronApplication): Promise<boolean> {
  return app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find((candidate) =>
      candidate.webContents.getURL().includes('shield/index.html'),
    );
    return Boolean(win && win.isVisible());
  });
}

export async function waitForShieldHidden(app: ElectronApplication, timeout = 8000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (!(await shieldWindowVisible(app))) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('Shield window stayed visible');
}

export async function holdToUnlock(shieldPage: Page, seconds = 10): Promise<void> {
  const hold = shieldPage.getByTestId('shield-hold-button');
  await expect(hold).toBeVisible();
  const box = await hold.boundingBox();
  if (!box) throw new Error('Hold button has no bounding box');
  await shieldPage.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await shieldPage.mouse.down();
  await shieldPage.waitForTimeout(seconds * 1000 + 400);
  await shieldPage.mouse.up();
}

export interface StoreShape {
  version?: number;
  collections: Record<string, Record<string, Record<string, unknown>>>;
}

export async function readStore(session: AppSession): Promise<StoreShape> {
  const raw = await readFile(session.storePath, 'utf8');
  return JSON.parse(raw) as StoreShape;
}

export async function waitForStore(
  session: AppSession,
  predicate: (store: StoreShape) => boolean,
  timeout = 8000,
): Promise<StoreShape> {
  const start = Date.now();
  let last: StoreShape | null = null;
  while (Date.now() - start < timeout) {
    try {
      last = await readStore(session);
      if (predicate(last)) return last;
    } catch {
      // The file may not exist yet or be mid-rename; retry.
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  const counts = last
    ? Object.fromEntries(Object.entries(last.collections).map(([key, value]) => [key, Object.keys(value).length]))
    : null;
  throw new Error(`Store condition not met within ${timeout}ms. Last counts: ${JSON.stringify(counts)}`);
}

export interface FocusTotals {
  completedMinutes: number;
  totalMinutes: number;
  completedBlocks: number;
  totalBlocks: number;
}

export async function expectedFocusTotals(session: AppSession, dateKey: string): Promise<FocusTotals> {
  const store = await waitForStore(
    session,
    (value) =>
      Object.keys(value.collections.tasks ?? {}).length >= 9 && Object.keys(value.collections.blocks ?? {}).length >= 11,
  );
  const blocks = Object.values(store.collections.blocks ?? {}) as unknown as Block[];
  const tasks = Object.values(store.collections.tasks ?? {}) as unknown as Task[];
  const score = computeFocusScore({ dateKey: dateKey as DateKey, blocks, tasks });
  return {
    completedMinutes: score.detail.completedMinutes,
    totalMinutes: score.detail.totalMinutes,
    completedBlocks: score.detail.completedBlocks,
    totalBlocks: score.detail.totalBlocks,
  };
}

export function addFocusDelta(totals: FocusTotals, delta: Partial<FocusTotals>): FocusTotals {
  return {
    completedMinutes: totals.completedMinutes + (delta.completedMinutes ?? 0),
    totalMinutes: totals.totalMinutes + (delta.totalMinutes ?? 0),
    completedBlocks: totals.completedBlocks + (delta.completedBlocks ?? 0),
    totalBlocks: totals.totalBlocks + (delta.totalBlocks ?? 0),
  };
}

export function focusScoreText(totals: FocusTotals): string {
  const fraction = totals.totalMinutes === 0 ? 0 : Math.min(1, totals.completedMinutes / totals.totalMinutes);
  const score = Math.max(0, Math.min(100, Math.round(fraction * 100)));
  if (totals.totalBlocks === 0) return `${score}% | No tasks planned | Add tasks to your day`;
  if (fraction >= 1) return `${score}% | Day complete`;
  return `${score}% | ${totals.completedBlocks} tasks completed | ${totals.totalBlocks - totals.completedBlocks} remaining`;
}

export function monthCellCount(dateKey: string): number {
  return monthGridKeys(dateKey as DateKey).length;
}

export async function waitForBlock(
  session: AppSession,
  title: string,
  predicate: (block: Record<string, unknown>) => boolean,
): Promise<Record<string, unknown>> {
  const store = await waitForStore(session, (value) =>
    Object.values(value.collections.blocks ?? {}).some((block) => block.title === title && predicate(block)),
  );
  const block = Object.values(store.collections.blocks ?? {}).find((item) => item.title === title && predicate(item));
  if (!block) throw new Error(`Block ${title} not found`);
  return block;
}

export function dateKeyOf(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export function addDaysKey(key: string, days: number): string {
  const [year, month, day] = key.split('-').map(Number);
  const date = new Date(year ?? 1970, (month ?? 1) - 1, day ?? 1, 12);
  date.setDate(date.getDate() + days);
  return dateKeyOf(date);
}

function daysSinceMonday(key: string): number {
  const [year, month, day] = key.split('-').map(Number);
  return (new Date(year ?? 1970, (month ?? 1) - 1, day ?? 1, 12).getDay() + 6) % 7;
}

export function mondayOf(key: string): string {
  return addDaysKey(key, -daysSinceMonday(key));
}

export async function todayKey(page: Page): Promise<string> {
  return page.evaluate(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  });
}

export const norm = (text: string) =>
  text
    .split(/[|\n]/)
    .map((part) => part.trim())
    .filter(Boolean)
    .join(' | ');

export async function focusScore(page: Page): Promise<string> {
  return norm(await page.getByTestId('focus-score-card').innerText());
}

export function viewButton(page: Page, view: 'Day' | 'Week' | 'Month') {
  return page.getByRole('group', { name: 'Calendar view' }).getByRole('button', { name: view, exact: true });
}

export async function setView(page: Page, view: 'Day' | 'Week' | 'Month'): Promise<void> {
  await viewButton(page, view).click();
  await expect(viewButton(page, view)).toHaveAttribute('aria-pressed', 'true');
}

export async function scrollGrid(page: Page, top: number): Promise<void> {
  await page.evaluate((value) => {
    const element = document.querySelector('.calendar-content');
    if (element) element.scrollTop = value;
  }, top);
}

export function column(page: Page, dateKey: string) {
  return page.locator(`[data-date="${dateKey}"]`).first();
}

export async function createBlockAt(
  page: Page,
  dateKey: string,
  hour: number,
  options: { detail?: boolean } = {},
): Promise<void> {
  await scrollGrid(page, Math.max(0, hour * 72 - 300));
  const box = await column(page, dateKey).boundingBox();
  if (!box) throw new Error(`No column found for ${dateKey}`);
  await page.mouse.dblclick(box.x + 40, box.y + hour * 72 + 2);
  if (options.detail === false) {
    await expect(page.locator('[data-block-id]').filter({ hasText: 'New block' }).first()).toBeVisible();
  } else {
    await expect(page.getByRole('region', { name: 'Block detail' })).toBeVisible();
  }
}

export function blockCard(page: Page, title: string) {
  return page.locator('[data-block-id]').filter({ hasText: title }).first();
}

export function blockCardInColumn(page: Page, dateKey: string, title: string) {
  return page.locator(`[data-date="${dateKey}"] [data-block-id]`).filter({ hasText: title }).first();
}

export function blockLabel(page: Page, title: string) {
  return blockCard(page, title).locator('[data-block-select]');
}

export function blockLabelInColumn(page: Page, dateKey: string, title: string) {
  return blockCardInColumn(page, dateKey, title).locator('[data-block-select]');
}

export async function dragBlock(
  page: Page,
  title: string,
  delta: { x?: number; y: number },
  options: { scrollTo?: number; grabY?: number } = {},
): Promise<void> {
  if (options.scrollTo !== undefined) await scrollGrid(page, options.scrollTo);
  const card = blockCard(page, title);
  const box = await card.boundingBox();
  if (!box) throw new Error(`No block card found for ${title}`);
  const x = box.x + Math.min(30, box.width / 2);
  const y = box.y + (options.grabY ?? Math.min(20, box.height / 2));
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + (delta.x ?? 0), y + delta.y, { steps: 10 });
  await page.mouse.up();
}

export async function resizeBlock(
  page: Page,
  title: string,
  edge: 'start' | 'end',
  deltaY: number,
  options: { scrollTo?: number } = {},
): Promise<void> {
  if (options.scrollTo !== undefined) await scrollGrid(page, options.scrollTo);
  const card = blockCard(page, title);
  const box = await card.boundingBox();
  if (!box) throw new Error(`No block card found for ${title}`);
  const x = box.x + Math.min(30, box.width / 2);
  const y = edge === 'start' ? box.y + 2 : box.y + box.height - 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + deltaY, { steps: 10 });
  await page.mouse.up();
}

export async function expectToast(page: Page, text: string | RegExp): Promise<void> {
  await expect(page.locator('[data-sonner-toaster]')).toContainText(text);
}

export function blockDetail(page: Page) {
  return page.getByRole('region', { name: 'Block detail' });
}

export function navRail(page: Page) {
  return page.getByRole('navigation', { name: 'Main' });
}

export function calendarHeading(page: Page) {
  return page.getByRole('heading', { level: 2 });
}

export async function goToMondayInDayView(page: Page, today: string): Promise<string> {
  await setView(page, 'Day');
  await expect(page.getByRole('region', { name: 'Calendar', exact: true })).toBeVisible();
  for (let index = 0; index < daysSinceMonday(today); index += 1) {
    await page.keyboard.press('ArrowLeft');
  }
  await expect(calendarHeading(page)).toContainText('Mon');
  return mondayOf(today);
}

export async function selectBlockInDayView(page: Page, title: string): Promise<void> {
  await blockCard(page, title).click();
  await expect(blockDetail(page)).toBeVisible();
}

export function localTime(dateKey: string, hours: number, minutes = 0): Date {
  const [year, month, day] = dateKey.split('-').map(Number);
  return new Date(year ?? 1970, (month ?? 1) - 1, day ?? 1, hours, minutes, 0, 0);
}

export function minutesOf(date: Date): number {
  return date.getHours() * 60 + date.getMinutes();
}

export async function waitForWindow(app: ElectronApplication, title: string, timeout = 10000): Promise<Page> {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    for (const page of app.windows()) {
      try {
        if ((await page.title()) === title) return page;
      } catch {
        // The window may still be loading or closing.
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Window "${title}" not found within ${timeout}ms`);
}

export async function windowByTitle(app: ElectronApplication, title: string): Promise<Page | null> {
  for (const page of app.windows()) {
    try {
      if ((await page.title()) === title) return page;
    } catch {
      // Ignore windows that are closing.
    }
  }
  return null;
}

export async function waitForWindowVisible(app: ElectronApplication, title: string, timeout = 8000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const visible = await app.evaluate(({ BrowserWindow }, windowTitle) => {
      const win = BrowserWindow.getAllWindows().find((item) => item.getTitle() === windowTitle);
      return win ? win.isVisible() : false;
    }, title);
    if (visible) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Window "${title}" did not become visible within ${timeout}ms`);
}

export async function waitForWindowHidden(app: ElectronApplication, title: string, timeout = 8000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const visible = await app.evaluate(({ BrowserWindow }, windowTitle) => {
      const win = BrowserWindow.getAllWindows().find((item) => item.getTitle() === windowTitle);
      return win ? win.isVisible() : false;
    }, title);
    if (!visible) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Window "${title}" stayed visible after ${timeout}ms`);
}

export async function trayState(page: Page) {
  return page.evaluate(() => window.superfocus!.getTrayState());
}

export async function invokeTrayItem(page: Page, id: string): Promise<boolean> {
  return page.evaluate((itemId) => window.superfocus!.invokeTrayItem(itemId), id);
}

export async function desktopCommand(page: Page, command: Parameters<NonNullable<Window['superfocus']>['command']>[0]): Promise<void> {
  await page.evaluate((cmd) => window.superfocus!.command(cmd), command);
}

export async function openSpotlight(app: ElectronApplication, page: Page, mode: 'task' | 'journal' | 'coach'): Promise<Page> {
  await page.evaluate((nextMode) => window.superfocus!.openSpotlight(nextMode), mode);
  const spotlight = await waitForWindow(app, 'Quick Schedule');
  await spotlight.waitForSelector('[data-testid="spotlight-window"]');
  return spotlight;
}

export interface TodayBlockOptions {
  title: string;
  startMinutesFromNow: number;
  durationMinutes: number;
  taskTitle?: string;
  goalId?: string | null;
}

export async function createTodayBlock(
  page: Page,
  options: TodayBlockOptions,
): Promise<{ blockId: string; taskId: string | null }> {
  return page.evaluate(async (opts) => {
    const now = new Date();
    const start = new Date(now.getTime() + opts.startMinutesFromNow * 60_000);
    start.setSeconds(0, 0);
    const end = new Date(start.getTime() + opts.durationMinutes * 60_000);
    const blockId = crypto.randomUUID();
    let taskId: string | null = null;
    if (opts.taskTitle) {
      taskId = crypto.randomUUID();
      await window.superfocus!.storage.put('tasks', taskId, {
        id: taskId,
        title: opts.taskTitle,
        notes: '',
        goalId: opts.goalId ?? null,
        milestoneId: null,
        estimatedMinutes: opts.durationMinutes,
        deadline: null,
        plannedFor: null,
        plannedOrder: null,
        isHabit: false,
        recurrence: null,
        completedAt: null,
        order: 0,
        createdAt: now.toISOString(),
      });
    }
    await window.superfocus!.storage.put('blocks', blockId, {
      id: blockId,
      title: opts.title,
      notes: '',
      type: 'task',
      startTime: start.toISOString(),
      endTime: end.toISOString(),
      goalId: opts.goalId ?? null,
      taskId,
      isCompleted: false,
      isAllDay: false,
      ritual: null,
      recurrence: null,
      recurrenceExceptions: [],
      excludedFromFocusScore: false,
      energyRating: null,
      reflection: null,
    });
    return { blockId, taskId };
  }, options);
}

export async function putEntity(page: Page, collection: string, id: string, value: unknown): Promise<void> {
  await page.evaluate(
    ({ collectionName, entityId, entityValue }) =>
      window.superfocus!.storage.put(collectionName as never, entityId, entityValue),
    { collectionName: collection, entityId: id, entityValue: value },
  );
}

export async function patchSession(page: Page, sessionId: string, patch: Record<string, unknown>): Promise<void> {
  const session = await page.evaluate((id) => window.superfocus!.storage.get('focusSessions', id), sessionId);
  if (!session) throw new Error(`Session ${sessionId} not found`);
  await putEntity(page, 'focusSessions', sessionId, { ...(session as Record<string, unknown>), ...patch });
}

export function formatMinutes(minutes: number): string {
  const rounded = Math.max(0, Math.round(minutes));
  const hours = Math.floor(rounded / 60);
  const mins = rounded % 60;
  if (hours === 0) return `${mins}m`;
  if (mins === 0) return `${hours}h`;
  return `${hours}h ${mins}m`;
}
