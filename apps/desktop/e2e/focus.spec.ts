import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  blockDetail,
  blockLabel,
  createTodayBlock,
  desktopCommand,
  invokeTrayItem,
  launchApp,
  openSpotlight,
  patchSession,
  putEntity,
  setView,
  trayState,
  waitForStore,
  waitForWindow,
  waitForWindowHidden,
  waitForWindowVisible,
  type AppSession,
} from './helpers';

let session: AppSession | undefined;

const SAMPLE_BLOCK_TITLES = [
  'Deep work',
  'lunch',
  'Backtest PMT strategy v2',
  'Draft the season plan',
  'Dinner at Aziza (4 people)',
  'Reservation at Aziza',
  'check fantasy waivers',
  'Backtest PMT strategy v3',
  'Review research milestones',
  'Weekly review',
  'Winter break',
];

async function launchFocusApp(options?: Parameters<typeof launchApp>[0]): Promise<AppSession> {
  const appSession = await launchApp(options);
  await appSession.page.evaluate(async (titles) => {
    const blocks = await window.superfocus!.storage.list('blocks');
    for (const block of blocks) {
      const item = block as { id: string; title?: string };
      if (item.title && titles.includes(item.title)) {
        await window.superfocus!.storage.delete('blocks', item.id);
      }
    }
  }, SAMPLE_BLOCK_TITLES);
  await waitForStore(appSession, (value) =>
    Object.values(value.collections.blocks ?? {}).every(
      (block) => !SAMPLE_BLOCK_TITLES.includes((block as { title?: string }).title ?? ''),
    ),
  );
  return appSession;
}

test.afterEach(async () => {
  if (session) {
    await session.close();
    await session.cleanup();
    session = undefined;
  }
});

test('starts focus from a block, pauses, resumes, finishes and records the summary', async () => {
  session = await launchFocusApp();
  const { page, app } = session;
  await setView(page, 'Day');

  await createTodayBlock(page, {
    title: 'Focus block',
    startMinutesFromNow: -5,
    durationMinutes: 60,
    taskTitle: 'Focus task',
  });
  const label = blockLabel(page, 'Focus block');
  await expect(label).toBeVisible();
  await label.click();
  const detail = blockDetail(page);
  await expect(detail).toBeVisible();
  await detail.getByRole('button', { name: 'Start focus' }).click();

  const bar = page.getByRole('region', { name: 'Focus timer' });
  await expect(bar).toBeVisible();
  await expect(bar).toContainText('Focus task');
  await expect(page.getByTestId('focus-session-card')).toBeVisible();
  await expect(detail.getByRole('button', { name: 'Focus in progress' })).toBeDisabled();

  const clock = bar.getByLabel('Focus clock');
  const firstClock = await clock.innerText();
  await expect.poll(async () => clock.innerText(), { timeout: 5000 }).not.toBe(firstClock);

  await expect.poll(async () => (await trayState(page)).title.trim()).toMatch(/^\d{2}:\d{2} · Focus task$/);
  const activeTray = await trayState(page);
  expect(activeTray.tooltip).toContain('Focus task ·');
  expect(activeTray.widgetVisible).toBe(true);
  expect(activeTray.menu.some((item) => item.type === 'item' && item.id === 'pause')).toBe(true);
  expect(activeTray.menu.some((item) => item.type === 'item' && item.id === 'finish')).toBe(true);

  await waitForWindowVisible(app, 'Focus Timer');
  const mini = await waitForWindow(app, 'Focus Timer');
  await expect(mini.getByTestId('mini-window')).toBeVisible();

  await bar.getByRole('button', { name: 'Pause focus' }).click();
  await expect(bar.getByRole('button', { name: 'Resume' })).toBeVisible();
  await expect
    .poll(async () => (await trayState(page)).menu.some((item) => item.type === 'item' && item.id === 'resume'))
    .toBe(true);
  const pausedTitle = (await trayState(page)).title;
  await page.waitForTimeout(1200);
  expect((await trayState(page)).title).toBe(pausedTitle);

  await bar.getByRole('button', { name: 'Resume' }).click();
  await expect(bar.getByRole('button', { name: 'Pause focus' })).toBeVisible();

  await bar.getByRole('button', { name: 'Finish focus' }).click();
  const dialog = page.getByRole('dialog', { name: 'Focus session complete' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('Focus quality');
  await waitForWindowHidden(app, 'Focus Timer');
  await expect.poll(async () => (await trayState(page)).title).toBe('');

  await dialog.getByRole('button', { name: 'Yes' }).click();
  await waitForStore(session, (store) =>
    Object.values(store.collections.tasks ?? {}).some(
      (task) => task.title === 'Focus task' && task.completedAt !== null,
    ),
  );

  await dialog.getByRole('button', { name: 'Energizing' }).click();
  await dialog.getByLabel('Reflection').fill('Locked in');
  await dialog.getByRole('button', { name: 'Submit' }).click();
  await expect(dialog.getByText('Reflection saved.')).toBeVisible();

  await dialog.getByRole('button', { name: 'Well assessed' }).click();
  await expect(dialog.getByText('Thanks for the feedback.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Poorly assessed' }).click();
  await dialog.getByLabel('What did we get wrong?').fill('I paused too long');
  await dialog.getByRole('button', { name: 'Submit' }).last().click();
  await expect(dialog.getByText("Thanks, we'll use this to assess your next session better.")).toBeVisible();

  const store = await waitForStore(session, (value) =>
    Object.values(value.collections.focusSessions ?? {}).some(
      (item) => item.status === 'ended' && item.reflection === 'Locked in',
    ),
  );
  const ended = Object.values(store.collections.focusSessions ?? {}).find(
    (item) => item.status === 'ended' && item.reflection === 'Locked in',
  );
  expect(ended?.energyRating).toBe('energizing');
  expect(ended?.assessment).toEqual({ rating: 'down', feedback: 'I paused too long' });
  expect(ended?.taskFinished).toBe(true);
  expect(ended?.focusQuality).not.toBeNull();
  const block = Object.values(store.collections.blocks ?? {}).find((item) => item.title === 'Focus block');
  expect(block?.isCompleted).toBe(true);
  expect(block?.reflection).toBe('Locked in');

  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(dialog).toHaveCount(0);
});

test('floating timer expands from the bubble, controls focus, music and finishes into the widget summary', async () => {
  session = await launchFocusApp();
  const { page, app } = session;
  await setView(page, 'Day');
  await createTodayBlock(page, {
    title: 'Widget block',
    startMinutesFromNow: -5,
    durationMinutes: 60,
    taskTitle: 'Widget task',
  });
  await blockLabel(page, 'Widget block').click();
  await blockDetail(page).getByRole('button', { name: 'Start focus' }).click();
  await expect(page.getByRole('region', { name: 'Focus timer' })).toBeVisible();

  await waitForWindowVisible(app, 'Focus Timer');
  const mini = await waitForWindow(app, 'Focus Timer');
  const miniRoot = mini.getByTestId('mini-window');
  await expect(miniRoot).toHaveAttribute('data-mini', 'true');
  await mini.waitForTimeout(400);
  await miniRoot.getByRole('button', { name: 'Expand floating timer' }).click();
  await expect(miniRoot).toHaveAttribute('data-mini', 'false');
  await expect(miniRoot).toContainText('Widget task');

  await miniRoot.getByRole('button', { name: 'Pause' }).click();
  await expect(miniRoot.getByRole('button', { name: 'Resume' })).toBeVisible();
  await miniRoot.getByRole('button', { name: 'Resume' }).click();
  await expect(miniRoot.getByRole('button', { name: 'Pause' })).toBeVisible();

  await miniRoot.getByRole('button', { name: 'Expand', exact: true }).click();
  const subtaskInput = miniRoot.getByLabel('Add subtask');
  await subtaskInput.fill('Check the numbers');
  await subtaskInput.press('Enter');
  await waitForStore(session, (store) =>
    Object.values(store.collections.subtasks ?? {}).some((subtask) => subtask.title === 'Check the numbers'),
  );
  await miniRoot.getByLabel('Notes').fill('Widget notes');
  await waitForStore(session, (store) =>
    Object.values(store.collections.tasks ?? {}).some((task) => task.title === 'Widget task' && task.notes === 'Widget notes'),
  );
  await miniRoot.getByRole('button', { name: 'Collapse' }).click();
  await expect(miniRoot.getByLabel('Notes')).toHaveCount(0);

  await miniRoot.getByRole('button', { name: 'Play music' }).click({ button: 'right' });
  await miniRoot.locator('[data-station-menu]').getByRole('button', { name: 'Brown noise' }).click();
  await waitForStore(session, (store) => {
    const music = Object.values(store.collections.musicSettings ?? {})[0];
    return music?.station === 'deep-focus' && music?.playing === true;
  });
  await expect(miniRoot.getByRole('button', { name: 'Mute music' })).toBeVisible();

  await miniRoot.getByRole('button', { name: 'Keep expanded' }).click();
  await waitForStore(session, (store) => {
    const settings = Object.values(store.collections.focusSettings ?? {})[0];
    return settings?.widgetMini === false;
  });
  await expect(miniRoot).toHaveAttribute('data-mini', 'false');
  await miniRoot.getByRole('button', { name: 'Minimise to bubble' }).click();
  await waitForStore(session, (store) => {
    const settings = Object.values(store.collections.focusSettings ?? {})[0];
    return settings?.widgetMini === true;
  });
  await expect(miniRoot).toHaveAttribute('data-mini', 'true');
  await mini.waitForTimeout(400);
  await miniRoot.getByRole('button', { name: 'Expand floating timer' }).click();
  await expect(miniRoot).toHaveAttribute('data-mini', 'false');

  await miniRoot.getByRole('button', { name: 'Finish' }).click();
  await expect(miniRoot).toContainText('Focus session complete');
  await expect(page.getByRole('dialog', { name: 'Focus session complete' })).toHaveCount(0);
  await expect.poll(async () => (await trayState(page)).widgetVisible).toBe(true);

  await miniRoot.getByRole('button', { name: 'Close' }).click();
  await waitForWindowHidden(app, 'Focus Timer');
  await expect.poll(async () => (await trayState(page)).title).toBe('');
});

test('shows the block-ended prompt in the floating timer and keeps going', async () => {
  session = await launchFocusApp();
  const { page, app } = session;
  await setView(page, 'Day');
  const { blockId } = await createTodayBlock(page, {
    title: 'Ended block',
    startMinutesFromNow: -10,
    durationMinutes: 60,
    taskTitle: 'Ended task',
  });
  await blockLabel(page, 'Ended block').click();
  await blockDetail(page).getByRole('button', { name: 'Start focus' }).click();
  await expect(page.getByRole('region', { name: 'Focus timer' })).toBeVisible();

  const now = Date.now();
  const blocks = await page.evaluate(() => window.superfocus!.storage.list('blocks'));
  const block = blocks.find((item) => (item as { id: string }).id === blockId) as Record<string, unknown>;
  await putEntity(page, 'blocks', blockId, {
    ...block,
    startTime: new Date(now - 40 * 60_000).toISOString(),
    endTime: new Date(now - 10 * 60_000).toISOString(),
  });
  const sessions = await page.evaluate(() => window.superfocus!.storage.list('focusSessions'));
  const open = sessions.find((item) => (item as { status: string }).status === 'active') as { id: string };
  await patchSession(page, open.id, { startedAt: new Date(now - 20 * 60_000).toISOString() });

  await waitForWindowVisible(app, 'Focus Timer');
  const mini = await waitForWindow(app, 'Focus Timer');
  const miniRoot = mini.getByTestId('mini-window');
  await expect(miniRoot).toHaveAttribute('data-mini', 'false');
  await expect(miniRoot.getByText('Block ended')).toBeVisible();
  await miniRoot.getByRole('button', { name: 'Keep going' }).click();
  await expect(miniRoot.getByText('Block ended')).toHaveCount(0);
  await waitForStore(session, (store) =>
    Object.values(store.collections.focusSessions ?? {}).some(
      (item) => item.status === 'active' && item.blockEndDismissed === true,
    ),
  );
});

test('pomodoro auto-starts a break, chimes, runs into overtime and resumes work', async () => {
  session = await launchFocusApp();
  const { page, app } = session;
  await setView(page, 'Day');
  await createTodayBlock(page, {
    title: 'Pomodoro block',
    startMinutesFromNow: -5,
    durationMinutes: 60,
    taskTitle: 'Pomodoro task',
  });
  await blockLabel(page, 'Pomodoro block').click();
  await blockDetail(page).getByRole('button', { name: 'Start focus' }).click();
  await expect(page.getByRole('region', { name: 'Focus timer' })).toBeVisible();

  await page.evaluate(() => {
    const target = window as unknown as { __chimes: unknown[] };
    target.__chimes = [];
    window.superfocus!.onChime((chime) => target.__chimes.push(chime));
  });

  expect(await invokeTrayItem(page, 'pomodoro-25-5')).toBe(true);
  await waitForStore(session, (store) => {
    const settings = Object.values(store.collections.focusSettings ?? {})[0];
    const pomodoro = settings?.pomodoro as { enabled?: boolean; workMinutes?: number } | undefined;
    return pomodoro?.enabled === true && pomodoro.workMinutes === 25;
  });
  await expect.poll(async () => (await trayState(page)).title.trim()).toMatch(/^\d{2}:\d{2} · Pomodoro task$/);

  const sessions = await page.evaluate(() => window.superfocus!.storage.list('focusSessions'));
  const open = sessions.find((item) => (item as { status: string }).status === 'active') as { id: string };
  await patchSession(page, open.id, { startedAt: new Date(Date.now() - 26 * 60_000).toISOString() });

  const pausedStore = await waitForStore(session, (store) =>
    Object.values(store.collections.focusSessions ?? {}).some(
      (item) =>
        item.status === 'paused' &&
        Array.isArray(item.pauses) &&
        (item.pauses as { reason: string }[]).some((pause) => pause.reason === 'break'),
    ),
  );
  const paused = Object.values(pausedStore.collections.focusSessions ?? {}).find(
    (item) => item.status === 'paused' && (item.pauses as { reason: string }[]).some((pause) => pause.reason === 'break'),
  );
  expect(paused).toBeTruthy();

  await expect.poll(async () => (await trayState(page)).title.trim()).toMatch(/^0[34]:\d{2} · Pomodoro task$/);
  const breakTray = await trayState(page);
  expect(breakTray.menu.some((item) => item.type === 'item' && item.id === 'resume' && item.label === 'Skip break')).toBe(
    true,
  );
  await expect
    .poll(async () => page.evaluate(() => (window as unknown as { __chimes: unknown[] }).__chimes))
    .toContainEqual({ style: 'chime', phase: 'focus-end' });

  const breakPause = (paused?.pauses as { reason: string; pausedAt: string; breakEndsAt: string }[]).find(
    (pause) => pause.reason === 'break',
  );
  const updatedPauses = (paused?.pauses as { reason: string; pausedAt: string; breakEndsAt: string }[]).map((pause) =>
    pause.reason === 'break' ? { ...pause, breakEndsAt: new Date(Date.now() - 2000).toISOString() } : pause,
  );
  await patchSession(page, open.id, { pauses: updatedPauses });
  expect(breakPause).toBeTruthy();

  await expect
    .poll(async () => page.evaluate(() => (window as unknown as { __chimes: unknown[] }).__chimes))
    .toContainEqual({ style: 'chime', phase: 'break-end' });
  await expect.poll(async () => (await trayState(page)).title.trim()).toMatch(/^\+\d{2}:\d{2} · Pomodoro task$/);
  const overtimeTray = await trayState(page);
  expect(
    overtimeTray.menu.some((item) => item.type === 'item' && item.id === 'resume' && item.label === 'Back to focus'),
  ).toBe(true);

  expect(await invokeTrayItem(page, 'resume')).toBe(true);
  await expect.poll(async () => (await trayState(page)).title.trim()).toMatch(/^2[45]:\d{2} · Pomodoro task$/);
  const resumedStore = await waitForStore(session, (store) =>
    Object.values(store.collections.focusSessions ?? {}).some((item) => item.status === 'active'),
  );
  expect(resumedStore).toBeTruthy();
  await waitForWindowVisible(app, 'Focus Timer');
});

test('tray menu drives focus, settings, spotlight and widget visibility', async () => {
  session = await launchFocusApp();
  const { page, app } = session;

  const idleTray = await trayState(page);
  expect(idleTray.title).toBe('');
  expect(idleTray.tooltip).toBe('Superfocus');
  const focusOn = idleTray.menu.find((item) => item.type === 'submenu' && item.id === 'focus-on');
  expect(focusOn && focusOn.type === 'submenu' ? focusOn.items.length : 0).toBeGreaterThan(0);

  const store = await waitForStore(session, (value) =>
    Object.values(value.collections.tasks ?? {}).some(
      (task) => task.title === 'Configuring GitHub Copilot and Stripe tax settings',
    ),
  );
  const task = Object.values(store.collections.tasks ?? {}).find(
    (item) => item.title === 'Configuring GitHub Copilot and Stripe tax settings',
  ) as { id: string };
  expect(await invokeTrayItem(page, `task:${task.id}`)).toBe(true);
  await expect(page.getByRole('region', { name: 'Focus timer' })).toBeVisible();
  await expect.poll(async () => (await trayState(page)).title.trim()).toMatch(/^\d{2}:\d{2} · Configuring GitHub Co…$/);

  expect(await invokeTrayItem(page, 'pause')).toBe(true);
  await expect(page.getByRole('region', { name: 'Focus timer' }).getByRole('button', { name: 'Resume' })).toBeVisible();
  expect(await invokeTrayItem(page, 'resume')).toBe(true);
  await expect(
    page.getByRole('region', { name: 'Focus timer' }).getByRole('button', { name: 'Pause focus' }),
  ).toBeVisible();
  expect(await invokeTrayItem(page, 'finish')).toBe(true);
  const dialog = page.getByRole('dialog', { name: 'Focus session complete' });
  await expect(dialog).toBeVisible();
  await expect.poll(async () => (await trayState(page)).title).toBe('');
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(dialog).toHaveCount(0);

  expect(await invokeTrayItem(page, 'add-task')).toBe(true);
  const spotlight = await waitForWindow(app, 'Quick Schedule');
  await spotlight.waitForSelector('[data-testid="spotlight-window"]');
  await spotlight.getByLabel('Quick schedule').press('Escape');
  await waitForWindowHidden(app, 'Quick Schedule');

  expect(await invokeTrayItem(page, 'pomodoro-50-10')).toBe(true);
  await waitForStore(session, (value) => {
    const settings = Object.values(value.collections.focusSettings ?? {})[0];
    const pomodoro = settings?.pomodoro as { enabled?: boolean; workMinutes?: number } | undefined;
    return pomodoro?.enabled === true && pomodoro.workMinutes === 50;
  });
  expect(await invokeTrayItem(page, 'block-reminders')).toBe(true);
  await waitForStore(session, (value) => {
    const settings = Object.values(value.collections.reminderSettings ?? {})[0];
    return settings?.enabled === false;
  });
  expect(await invokeTrayItem(page, 'block-reminders')).toBe(true);
  await waitForStore(session, (value) => {
    const settings = Object.values(value.collections.reminderSettings ?? {})[0];
    return settings?.enabled === true;
  });

  expect(await invokeTrayItem(page, 'auto-show')).toBe(true);
  await waitForStore(session, (value) => {
    const settings = Object.values(value.collections.focusSettings ?? {})[0];
    return settings?.autoShowWidget === false;
  });
  expect(await invokeTrayItem(page, 'auto-show')).toBe(true);
  await waitForStore(session, (value) => {
    const settings = Object.values(value.collections.focusSettings ?? {})[0];
    return settings?.autoShowWidget === true;
  });

  expect(await invokeTrayItem(page, 'widget-mini')).toBe(true);
  await waitForStore(session, (value) => {
    const settings = Object.values(value.collections.focusSettings ?? {})[0];
    return settings?.widgetMini === false;
  });
  expect(await invokeTrayItem(page, 'widget-mini')).toBe(true);
  await waitForStore(session, (value) => {
    const settings = Object.values(value.collections.focusSettings ?? {})[0];
    return settings?.widgetMini === true;
  });

  expect(await invokeTrayItem(page, 'toggle-widget')).toBe(true);
  await expect.poll(async () => (await trayState(page)).widgetVisible).toBe(true);
  await waitForWindowVisible(app, 'Focus Timer');
  expect(await invokeTrayItem(page, 'toggle-widget')).toBe(true);
  await expect.poll(async () => (await trayState(page)).widgetVisible).toBe(false);
  await waitForWindowHidden(app, 'Focus Timer');

  expect(await invokeTrayItem(page, 'open-main')).toBe(true);
  expect(await invokeTrayItem(page, 'missing-item')).toBe(false);
});

test('spotlight creates tasks, journal notes, opens blocks and hands off to coach', async () => {
  session = await launchFocusApp();
  const { page, app } = session;
  await setView(page, 'Day');

  const taskSpotlight = await openSpotlight(app, page, 'task');
  const input = taskSpotlight.getByLabel('Quick schedule');
  await input.fill('Deep work tomorrow at 2pm for 90m #fin');
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find((window) => window.getTitle() === 'Superfocus');
    win?.show();
    win?.focus();
  });
  await page.waitForTimeout(300);
  expect(
    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find((window) => window.getTitle() === 'Quick Schedule');
      return win?.isVisible() ?? false;
    }),
  ).toBe(true);
  const listbox = taskSpotlight.getByRole('listbox', { name: 'Goals' });
  await expect(listbox).toContainText('Finance & Admin');
  await listbox.getByRole('option', { name: /Finance & Admin/ }).click();
  await expect(input).toHaveValue('Deep work tomorrow at 2pm for 90m #finance-&-admin');
  await input.press('Enter');
  await waitForWindowHidden(app, 'Quick Schedule');

  const store = await waitForStore(session, (value) =>
    Object.values(value.collections.tasks ?? {}).some((task) => task.title === 'Deep work'),
  );
  const task = Object.values(store.collections.tasks ?? {}).find((item) => item.title === 'Deep work') as {
    id: string;
    goalId: string;
    estimatedMinutes: number;
  };
  const finance = Object.values(store.collections.goals ?? {}).find((goal) => goal.name === 'Finance & Admin') as {
    id: string;
  };
  expect(task.goalId).toBe(finance.id);
  expect(task.estimatedMinutes).toBe(90);
  const block = Object.values(store.collections.blocks ?? {}).find((item) => item.taskId === task.id) as {
    startTime: string;
    endTime: string;
  };
  expect(block).toBeTruthy();
  expect(new Date(block.startTime).getHours()).toBe(14);
  expect(new Date(block.endTime).getHours()).toBe(15);
  expect(new Date(block.endTime).getMinutes()).toBe(30);

  const journalSpotlight = await openSpotlight(app, page, 'journal');
  await journalSpotlight.getByLabel('Journal note').fill('Journal note from spotlight');
  await journalSpotlight.getByRole('button', { name: 'Add note' }).click();
  await waitForWindowHidden(app, 'Quick Schedule');
  await waitForStore(session, (value) =>
    Object.values(value.collections.journalEntries ?? {}).some((entry) => entry.body === 'Journal note from spotlight'),
  );

  const coachSpotlight = await openSpotlight(app, page, 'coach');
  await coachSpotlight.getByLabel('Ask Coach').fill('Help me plan tomorrow');
  await coachSpotlight.getByRole('button', { name: 'Ask Coach' }).click();
  await waitForWindowHidden(app, 'Quick Schedule');
  await expect(page.getByRole('heading', { name: 'Coach', level: 1 })).toBeVisible();
  const handoff = page.getByRole('region', { name: 'Coach handoff' });
  await expect(handoff).toContainText('Help me plan tomorrow');
  await handoff.getByRole('button', { name: 'Dismiss coach handoff' }).click();
  await expect(handoff).toHaveCount(0);

  const openSpotlightPage = await openSpotlight(app, page, 'task');
  await openSpotlightPage.getByLabel('Quick schedule').fill('Open me tomorrow at 10am');
  await openSpotlightPage.getByRole('button', { name: 'Open in Superfocus' }).click();
  await waitForWindowHidden(app, 'Quick Schedule');
  const detail = blockDetail(page);
  await expect(detail).toBeVisible();
  await expect(detail.getByLabel('Block title')).toHaveValue('Open me');

  const escapeSpotlight = await openSpotlight(app, page, 'task');
  await escapeSpotlight.getByLabel('Quick schedule').press('Escape');
  await waitForWindowHidden(app, 'Quick Schedule');
});

test('shows priming, block reminders, notices and budget heads-ups in the reminder window', async () => {
  session = await launchFocusApp();
  const { page, app } = session;

  const reminder = await waitForWindow(app, 'Block Reminder');
  const reminderRoot = reminder.getByTestId('reminder-window');
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await waitForWindowVisible(app, 'Block Reminder');
    const text = (await reminderRoot.textContent()) ?? '';
    if (text.includes('Reminders are on')) break;
    const dismiss = reminderRoot.getByRole('button', { name: 'Dismiss' });
    if ((await dismiss.count()) > 0) await dismiss.click();
    await waitForWindowHidden(app, 'Block Reminder');
  }
  await expect(reminderRoot).toContainText('Reminders are on');
  await reminderRoot.getByRole('button', { name: 'Open' }).click();
  await waitForWindowHidden(app, 'Block Reminder');
  await expect(page.getByRole('heading', { name: 'Focus', level: 1 })).toBeVisible();
  await waitForStore(session, (value) =>
    Object.values(value.collections.notices ?? {}).some((notice) => notice.title === 'Reminders are on' && notice.readAt !== null),
  );
  await waitForStore(session, (value) => {
    const settings = Object.values(value.collections.desktopSettings ?? {})[0];
    return settings?.notificationPermissionPrimed === true;
  });

  const { blockId } = await createTodayBlock(page, {
    title: 'Upcoming block',
    startMinutesFromNow: 1,
    durationMinutes: 30,
  });
  await waitForWindowVisible(app, 'Block Reminder');
  await expect(reminderRoot).toContainText('Upcoming block');
  await expect(reminderRoot).toContainText(/Starts in \d:\d\d/);
  await reminderRoot.getByRole('button', { name: 'Start focus' }).click();
  await waitForWindowHidden(app, 'Block Reminder');
  await expect(page.getByRole('region', { name: 'Focus timer' })).toContainText('Upcoming block');
  await waitForStore(session, (value) => {
    const settings = Object.values(value.collections.reminderSettings ?? {})[0];
    const dismissed = settings?.dismissed as { keys?: string[] } | undefined;
    return Boolean(dismissed?.keys?.some((key) => key.startsWith(`${blockId}:`)));
  });
  await desktopCommand(page, { type: 'finish' });
  const dialog = page.getByRole('dialog', { name: 'Focus session complete' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Close' }).click();

  const second = await createTodayBlock(page, {
    title: 'Dismiss me',
    startMinutesFromNow: 1,
    durationMinutes: 30,
  });
  await waitForWindowVisible(app, 'Block Reminder');
  await expect(reminderRoot).toContainText('Dismiss me');
  await reminderRoot.getByRole('button', { name: 'Dismiss' }).click();
  await waitForWindowHidden(app, 'Block Reminder');
  await waitForStore(session, (value) => {
    const settings = Object.values(value.collections.reminderSettings ?? {})[0];
    const dismissed = settings?.dismissed as { keys?: string[] } | undefined;
    return Boolean(dismissed?.keys?.some((key) => key.startsWith(`${second.blockId}:`)));
  });

  const budget = await page.evaluate(() =>
    window.superfocus!.notifyBudgetUsage({ title: 'Meetings', limitMinutes: 60, usedMinutes: 56 }),
  );
  expect(budget).toEqual({ sent: true, message: '4 minutes left on Meetings today' });
  await waitForWindowVisible(app, 'Block Reminder');
  await expect(reminderRoot).toContainText('Heads up');
  await expect(reminderRoot).toContainText('4 minutes left on Meetings today');
  await reminderRoot.getByRole('button', { name: 'Open' }).click();
  await waitForWindowHidden(app, 'Block Reminder');
  const duplicate = await page.evaluate(() =>
    window.superfocus!.notifyBudgetUsage({ title: 'Meetings', limitMinutes: 60, usedMinutes: 57 }),
  );
  expect(duplicate).toEqual({ sent: false, message: null });

  const noticeId = '22222222-2222-4222-8222-222222222222';
  await putEntity(page, 'notices', noticeId, {
    id: noticeId,
    type: 'meeting_report',
    title: 'Meeting report ready',
    body: 'Your weekly meeting report is ready to review.',
    route: '/focus',
    createdAt: new Date().toISOString(),
    readAt: null,
  });
  await waitForWindowVisible(app, 'Block Reminder');
  await expect(reminderRoot).toContainText('Meeting report ready');
  await reminderRoot.getByRole('button', { name: 'View report' }).click();
  await waitForWindowHidden(app, 'Block Reminder');
  await waitForStore(session, (value) => value.collections.notices?.[noticeId]?.readAt !== null);
});

test('focus page controls music and settings, and focus state persists across restart', async () => {
  const first = await launchFocusApp();
  session = first;
  const { page } = first;

  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Focus', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Focus', level: 1 })).toBeVisible();

  const music = page.getByTestId('music-controls');
  await music.getByRole('button', { name: /Lo-fi beats/ }).click();
  await waitForStore(first, (value) => {
    const settings = Object.values(value.collections.musicSettings ?? {})[0];
    return settings?.station === 'lofi' && settings?.playing === true;
  });
  await expect(music).toHaveAttribute('data-station', 'lofi');
  await music.getByRole('button', { name: 'Mute music' }).click();
  await waitForStore(first, (value) => {
    const settings = Object.values(value.collections.musicSettings ?? {})[0];
    return settings?.playing === false;
  });
  await music.getByLabel('Track').selectOption({ label: 'Jazzhop' });
  await music.getByLabel('Music volume').evaluate((element) => {
    const input = element as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    setter?.call(input, '65');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await music.getByLabel('Chime style').selectOption({ label: 'Bowl' });
  await waitForStore(first, (value) => {
    const settings = Object.values(value.collections.musicSettings ?? {})[0];
    return settings?.track === 'jazzhop' && settings?.volume === 65;
  });
  await waitForStore(first, (value) => {
    const settings = Object.values(value.collections.focusSettings ?? {})[0];
    return settings?.chimeStyle === 'bowl';
  });

  const pomodoro = page.getByTestId('pomodoro-controls');
  await pomodoro.getByRole('button', { name: '50 / 10' }).click();
  await waitForStore(first, (value) => {
    const settings = Object.values(value.collections.focusSettings ?? {})[0];
    const pomodoro = settings?.pomodoro as { enabled?: boolean; workMinutes?: number } | undefined;
    return pomodoro?.enabled === true && pomodoro.workMinutes === 50;
  });
  const settings = page.getByRole('region', { name: 'Focus settings' });
  await settings.getByRole('switch', { name: 'Update block times after focus' }).click();
  await settings.getByLabel('Reminder lead time').selectOption({ label: '5 minutes before' });
  await waitForStore(first, (value) => {
    const focusSettings = Object.values(value.collections.focusSettings ?? {})[0];
    const reminderSettings = Object.values(value.collections.reminderSettings ?? {})[0];
    return focusSettings?.updateBlockTimes === false && reminderSettings?.leadSeconds === 300;
  });

  await page.getByRole('button', { name: 'Start focus on Configuring GitHub Copilot and Stripe tax settings' }).click();
  const bar = page.getByRole('region', { name: 'Focus timer' });
  await expect(bar).toBeVisible();
  await bar.getByRole('button', { name: 'Pause focus' }).click();
  await expect(bar.getByRole('button', { name: 'Resume' })).toBeVisible();
  await bar.getByRole('button', { name: 'Finish focus' }).click();
  const dialog = page.getByRole('dialog', { name: 'Focus session complete' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(dialog).toHaveCount(0);

  await page.evaluate(() => window.superfocus!.widget.move(120, 140));
  await page.waitForTimeout(800);
  const stateFile = JSON.parse(await readFile(join(first.userDataDir, 'floating-window-state.json'), 'utf8')) as {
    x: number;
    y: number;
    width: number;
  };
  expect(stateFile.x).toBe(120);
  expect(stateFile.y).toBe(140);
  expect(stateFile.width).toBe(320);

  const userDataDir = first.userDataDir;
  await first.close();
  session = undefined;

  const second = await launchFocusApp({ userDataDir });
  session = second;
  const page2 = second.page;
  await expect(page2.getByRole('dialog', { name: 'Focus session complete' })).toHaveCount(0);
  await expect.poll(async () => (await trayState(page2)).title).toBe('');
  const reminder2 = await waitForWindow(second.app, 'Block Reminder');
  const reminderRoot2 = reminder2.getByTestId('reminder-window');
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await waitForWindowVisible(second.app, 'Block Reminder');
    await expect
      .poll(async () => ((await reminderRoot2.textContent()) ?? '').trim().length)
      .toBeGreaterThan(0);
    const text = (await reminderRoot2.textContent()) ?? '';
    if (text.includes('Reminders are on')) {
      await reminderRoot2.getByRole('button', { name: 'Open' }).click();
      break;
    }
    const dismiss = reminderRoot2.getByRole('button', { name: 'Dismiss' });
    if ((await dismiss.count()) > 0) {
      await dismiss.click();
      await waitForWindowHidden(second.app, 'Block Reminder');
      continue;
    }
    const open = reminderRoot2.getByRole('button', { name: 'Open' });
    if ((await open.count()) > 0) await open.click();
    break;
  }
  await waitForWindowHidden(second.app, 'Block Reminder');

  await page2.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Focus', exact: true }).click();
  await expect(page2.getByRole('heading', { name: 'Focus', level: 1 })).toBeVisible();
  const history = page2.getByRole('region', { name: 'Focus history' });
  await expect(history).toContainText('Configuring GitHub Copilot and Stripe tax settings');
  const music2 = page2.getByTestId('music-controls');
  await expect(music2).toHaveAttribute('data-station', 'lofi');
  await expect(music2.getByLabel('Track')).toHaveValue('jazzhop');
  await expect(music2.getByLabel('Music volume')).toHaveValue('65');
  await expect(music2.getByLabel('Chime style')).toHaveValue('bowl');
  await expect(page2.getByTestId('pomodoro-controls').getByRole('button', { name: '50 / 10' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(
    page2.getByRole('region', { name: 'Focus settings' }).getByRole('switch', { name: 'Update block times after focus' }),
  ).toHaveAttribute('aria-checked', 'false');
  await expect(page2.getByRole('region', { name: 'Focus settings' }).getByLabel('Reminder lead time')).toHaveValue('300');

  await page2.getByRole('button', { name: 'Start focus on Configuring GitHub Copilot and Stripe tax settings' }).click();
  await expect(page2.getByRole('region', { name: 'Focus timer' })).toBeVisible();
  await waitForWindowVisible(second.app, 'Focus Timer');
  const bounds = await second.app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find((item) => item.getTitle() === 'Focus Timer');
    return win ? win.getBounds() : null;
  });
  expect(bounds?.x).toBe(120);
  expect(bounds?.y).toBe(140);
});

test('floating timer can be dragged and resized from its header and handle', async () => {
  session = await launchFocusApp();
  const { page, app } = session;
  await setView(page, 'Day');
  const { blockId } = await createTodayBlock(page, {
    title: 'Drag me',
    startMinutesFromNow: 0,
    durationMinutes: 30,
  });
  await page.locator(`[data-block-id="${blockId}"] [data-block-select]`).click();
  await page.getByRole('region', { name: 'Block detail' }).getByRole('button', { name: 'Start focus' }).click();
  await waitForWindowVisible(app, 'Focus Timer');
  const mini = await waitForWindow(app, 'Focus Timer');
  await mini.waitForSelector('[data-testid="mini-window"]');
  await mini.waitForTimeout(300);
  await mini.getByRole('button', { name: 'Expand floating timer' }).hover();
  await mini.waitForSelector('[data-testid="mini-window"][data-mini="false"]');

  const before = await page.evaluate(() => window.superfocus!.widget.getBounds());
  expect(before).toBeTruthy();
  await mini.evaluate(() => {
    const handle = document.querySelector('[data-testid="widget-drag-handle"]') as HTMLElement;
    handle.dispatchEvent(
      new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1, screenX: 500, screenY: 500 }),
    );
  });
  await mini.waitForTimeout(200);
  await mini.waitForSelector('[data-testid="widget-drag-handle"]');
  await mini.evaluate(() => {
    const handle = document.querySelector('[data-testid="widget-drag-handle"]') as HTMLElement;
    handle.dispatchEvent(
      new PointerEvent('pointermove', { bubbles: true, pointerId: 1, screenX: 440, screenY: 540 }),
    );
    handle.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1, screenX: 440, screenY: 540 }));
  });
  await expect
    .poll(async () => (await page.evaluate(() => window.superfocus!.widget.getBounds()))?.x)
    .toBe((before?.x ?? 0) - 60);
  await expect
    .poll(async () => (await page.evaluate(() => window.superfocus!.widget.getBounds()))?.y)
    .toBe((before?.y ?? 0) + 40);

  await mini.waitForTimeout(150);
  if ((await mini.locator('[data-testid="widget-resize-handle"]').count()) === 0) {
    await mini.mouse.move(300, 100);
    await mini.getByRole('button', { name: 'Expand floating timer' }).hover();
    await mini.waitForSelector('[data-testid="mini-window"][data-mini="false"]');
  }
  await mini.evaluate(() => {
    const handle = document.querySelector('[data-testid="widget-resize-handle"]') as HTMLElement;
    handle.dispatchEvent(
      new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 2, screenX: 500, screenY: 500 }),
    );
  });
  await mini.waitForTimeout(200);
  await mini.waitForSelector('[data-testid="widget-resize-handle"]');
  await mini.evaluate(() => {
    const handle = document.querySelector('[data-testid="widget-resize-handle"]') as HTMLElement;
    handle.dispatchEvent(
      new PointerEvent('pointermove', { bubbles: true, pointerId: 2, screenX: 580, screenY: 500 }),
    );
    handle.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 2, screenX: 580, screenY: 500 }));
  });
  await expect
    .poll(async () => (await page.evaluate(() => window.superfocus!.widget.getBounds()))?.width)
    .toBe(400);

  await page.waitForTimeout(800);
  const stateFile = JSON.parse(await readFile(join(session.userDataDir, 'floating-window-state.json'), 'utf8')) as {
    x: number;
    y: number;
    width: number;
  };
  expect(stateFile.x).toBe((before?.x ?? 0) - 60);
  expect(stateFile.y).toBe((before?.y ?? 0) + 40);
  expect(stateFile.width).toBe(400);
});

test('closing the main window hides it to the tray and reopens it', async () => {
  session = await launchFocusApp();
  const { page, app } = session;
  await setView(page, 'Day');

  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find((window) => window.getTitle() === 'Superfocus');
    win?.close();
  });
  await expect
    .poll(async () =>
      app.evaluate(({ BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows().find((window) => window.getTitle() === 'Superfocus');
        return win ? win.isVisible() : null;
      }),
    )
    .toBe(false);

  expect(await invokeTrayItem(page, 'open-main')).toBe(true);
  await expect
    .poll(async () =>
      app.evaluate(({ BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows().find((window) => window.getTitle() === 'Superfocus');
        return win ? win.isVisible() : false;
      }),
    )
    .toBe(true);
  await expect(page.getByRole('region', { name: 'Calendar' })).toBeVisible();
});

test('finishing focus on a recurring block only completes that occurrence', async () => {
  session = await launchFocusApp();
  const { page } = session;
  await setView(page, 'Day');
  const now = new Date();
  const dateKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const blockId = '33333333-3333-4333-8333-333333333333';
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 10, 0, 0, 0);
  const end = new Date(start.getTime() + 60 * 60_000);
  await putEntity(page, 'blocks', blockId, {
    id: blockId,
    title: 'Daily standup',
    notes: '',
    type: 'task',
    startTime: start.toISOString(),
    endTime: end.toISOString(),
    goalId: null,
    taskId: null,
    isCompleted: false,
    isAllDay: false,
    ritual: null,
    recurrence: 'FREQ=DAILY',
    recurrenceExceptions: [],
    excludedFromFocusScore: false,
    energyRating: null,
    reflection: null,
  });
  await page.locator(`[data-block-id="${blockId}"] [data-block-select]`).click();
  await page.getByRole('region', { name: 'Block detail' }).getByRole('button', { name: 'Start focus' }).click();
  await expect(page.getByRole('region', { name: 'Focus timer' })).toContainText('Daily standup');
  await desktopCommand(page, { type: 'finish' });
  const dialog = page.getByRole('dialog', { name: 'Focus session complete' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Close' }).click();

  const store = await waitForStore(session, (value) => {
    const blocks = Object.values(value.collections.blocks ?? {}) as { id: string; isCompleted?: boolean; recurrence?: string | null }[];
    return blocks.some((block) => block.id !== blockId && block.isCompleted === true && block.recurrence === null);
  });
  const series = store.collections.blocks?.[blockId] as { isCompleted?: boolean; recurrenceExceptions?: string[] } | undefined;
  expect(series?.isCompleted).toBe(false);
  expect(series?.recurrenceExceptions).toContain(dateKey);
});
