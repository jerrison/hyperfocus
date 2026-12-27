import { expect, test, type Page } from '@playwright/test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expectToast, launchApp, navRail, waitForStore, type AppSession } from './helpers';

const ICS = [
  'BEGIN:VCALENDAR',
  'VERSION:2.0',
  'BEGIN:VEVENT',
  'UID:event-1@example.test',
  'DTSTART:20261228T170000Z',
  'DTEND:20261228T180000Z',
  'SUMMARY:Team sync',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:event-2@example.test',
  'DTSTART;VALUE=DATE:20261229',
  'DTEND;VALUE=DATE:20261230',
  'SUMMARY:Offsite',
  'END:VEVENT',
  'END:VCALENDAR',
].join('\r\n');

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

async function openToolkit(page: Page) {
  await navRail(page).getByRole('button', { name: 'Toolkit', exact: true }).click();
  const region = page.getByRole('region', { name: 'Toolkit', exact: true });
  await expect(region).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Toolkit', level: 1 })).toBeVisible();
  return region;
}

test('toggles extensions and reads a system calendar .ics file', async () => {
  session = await launchApp();
  const { page } = session;
  scratchDir = await mkdtemp(join(tmpdir(), 'superfocus-ics-'));
  const region = await openToolkit(page);

  const integrations = region.getByRole('region', { name: 'Integrations' });
  for (const name of ['Calendar', 'Slack', 'Meetings', 'MCP', 'API']) {
    await expect(integrations.getByText(name, { exact: true })).toBeVisible();
  }
  await expect(integrations.getByText(/Connectors for your coach/)).toBeVisible();
  const extensions = region.getByRole('region', { name: 'Extensions' });
  await expect(extensions.getByRole('switch')).toHaveCount(8);
  await expect(extensions.getByRole('switch', { name: 'Enable Stack' })).toHaveAttribute('aria-checked', 'true');

  await extensions.getByRole('switch', { name: 'Enable Pomodoro' }).click();
  await expectToast(page, 'Pomodoro turned on');
  await waitForStore(session, (value) => {
    const focus = Object.values(value.collections.focusSettings ?? {})[0] as
      | { pomodoro?: { enabled?: boolean } }
      | undefined;
    return focus?.pomodoro?.enabled === true;
  });

  await extensions.getByRole('switch', { name: 'Enable Reality Tracking' }).click();
  await expectToast(page, 'Reality Tracking turned on');
  await waitForStore(session, (value) => {
    const toolkit = Object.values(value.collections.toolkitSettings ?? {})[0] as
      | { extensions?: { realityTracking?: boolean } }
      | undefined;
    return toolkit?.extensions?.realityTracking === true;
  });

  await extensions.getByRole('switch', { name: 'Enable Stack' }).click();
  await waitForStore(session, (value) => {
    const toolkit = Object.values(value.collections.toolkitSettings ?? {})[0] as
      | { extensions?: { stack?: boolean } }
      | undefined;
    return toolkit?.extensions?.stack === false;
  });
  await extensions.getByRole('button', { name: 'See more', exact: true }).click();
  await expect(extensions.getByText(/Presets block or allow chosen apps and websites/)).toBeVisible();
  await extensions.getByRole('button', { name: 'Open Distraction Blocking settings' }).click();
  const settingsDialog = page.getByRole('dialog', { name: 'Settings' });
  await expect(settingsDialog.getByRole('heading', { name: 'Distraction Blocking' })).toBeVisible();
  await settingsDialog.getByRole('button', { name: 'Close settings' }).click();
  await expect(settingsDialog).toBeHidden();

  await integrations.getByRole('button', { name: /Your local calendar and a read-only system calendar import/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Calendar integration' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText('Local calendar', { exact: true })).toBeVisible();
  await expect(dialog.getByText('System calendar (read-only)', { exact: true })).toBeVisible();
  const icsFile = join(scratchDir, 'calendar.ics');
  await writeFile(icsFile, ICS, 'utf8');
  await dialog.getByLabel('System calendar .ics file').setInputFiles(icsFile);
  await expectToast(page, 'Read 2 events from your system calendar');
  await expect(dialog.getByText(/Last read .* from calendar\.ics · 2 events in your calendar/)).toBeVisible();
  const store = await waitForStore(session, (value) =>
    Object.values(value.collections.blocks ?? {}).filter((block) => block.source === 'systemCalendar').length === 2,
  );
  expect(Object.values(store.collections.blocks ?? {}).some((block) => block.title === 'Team sync')).toBe(true);

  await dialog.getByRole('button', { name: 'Clear imported events', exact: true }).click();
  await expectToast(page, 'Removed 2 imported events');
  await waitForStore(session, (value) =>
    Object.values(value.collections.blocks ?? {}).every((block) => block.source !== 'systemCalendar'),
  );
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(dialog).toBeHidden();

  await integrations.getByRole('button', { name: /Show teammates when you're in deep work/ }).click();
  const slack = page.getByRole('dialog', { name: 'Slack integration' });
  await expect(slack.getByText(/no Slack account or server connection/)).toBeVisible();
  await slack.getByRole('button', { name: 'Close', exact: true }).click();
});

test('adds, runs, edits and deletes loops and creates a custom loop', async () => {
  session = await launchApp();
  const { page } = session;
  const region = await openToolkit(page);
  const loops = region.getByRole('region', { name: 'Loops' });

  await expect(loops.getByText('Morning brief', { exact: true })).toBeVisible();
  await expect(loops.getByText('Never miss a task', { exact: true })).toBeVisible();
  await expect(loops.getByText('Focus trend', { exact: true })).toBeVisible();
  await expect(loops.getByText('Weekly review', { exact: true })).toBeHidden();
  await expect(loops.getByText('No loops yet. Add a template or create your own.')).toBeVisible();
  await loops.getByRole('button', { name: 'See more', exact: true }).click();
  await expect(loops.getByText('Weekly review', { exact: true })).toBeVisible();
  await expect(loops.getByText('Wrap your day', { exact: true })).toBeVisible();

  const morningCard = loops.getByText('Morning brief', { exact: true }).locator('..');
  await morningCard.getByRole('button', { name: 'Add loop', exact: true }).click();
  await expectToast(page, 'Added loop “Morning brief”');
  await expect(morningCard.getByRole('button', { name: 'Added', exact: true })).toBeDisabled();
  await waitForStore(session, (value) => Object.keys(value.collections.loops ?? {}).length === 1);

  const yours = loops.getByRole('list', { name: 'Your loops' });
  await yours.getByRole('button', { name: 'Run now', exact: true }).click();
  await expectToast(page, /Morning brief:/);
  await expect(yours.getByText(/Last run/)).toBeVisible();
  await waitForStore(session, (value) => Object.keys(value.collections.loopRuns ?? {}).length === 1);

  await yours.getByRole('button', { name: 'Open in Coach', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Coach', exact: true })).toBeVisible();
  await openToolkit(page);

  await loops.getByRole('button', { name: 'Edit', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Edit loop' });
  await editor.getByLabel('Loop name').fill('Morning brief v2');
  await editor.getByLabel('Loop time').fill('08:15');
  await editor.getByLabel('Loop instructions').fill('Keep it short.');
  await editor.getByRole('button', { name: 'Save loop', exact: true }).click();
  await expectToast(page, 'Updated loop “Morning brief v2”');
  await waitForStore(session, (value) => {
    const loop = Object.values(value.collections.loops ?? {})[0] as
      | { name?: string; time?: string; instructions?: string }
      | undefined;
    return loop?.name === 'Morning brief v2' && loop.time === '08:15' && loop.instructions === 'Keep it short.';
  });

  await loops.getByRole('switch', { name: 'Enable Morning brief v2' }).click();
  await waitForStore(session, (value) => {
    const loop = Object.values(value.collections.loops ?? {})[0] as { enabled?: boolean } | undefined;
    return loop?.enabled === false;
  });

  await loops.getByRole('button', { name: 'Delete loop Morning brief v2', exact: true }).click();
  await loops.getByRole('button', { name: 'Delete', exact: true }).click();
  await expectToast(page, 'Deleted loop “Morning brief v2”');
  await waitForStore(session, (value) => Object.keys(value.collections.loops ?? {}).length === 0);

  await loops.getByRole('button', { name: 'New loop', exact: true }).click();
  const newLoop = page.getByRole('dialog', { name: 'New loop' });
  await newLoop.getByLabel('Loop name').fill('Evening wrap');
  await newLoop.getByLabel('Loop description').fill('Close the day');
  await newLoop.getByLabel('Loop schedule').selectOption('weekly');
  await newLoop.getByLabel('Loop time').fill('18:00');
  await newLoop.getByRole('button', { name: 'Sat', exact: true }).click();
  await newLoop.getByLabel('Loop instructions').fill('Summarize the day.');
  await newLoop.getByRole('button', { name: 'Create loop', exact: true }).click();
  await expectToast(page, 'Created loop “Evening wrap”');
  const store = await waitForStore(session, (value) => Object.keys(value.collections.loops ?? {}).length === 1);
  const created = Object.values(store.collections.loops ?? {})[0] as {
    name: string;
    schedule: string;
    time: string;
    weekdays: number[];
    instructions: string;
  };
  expect(created).toMatchObject({
    name: 'Evening wrap',
    schedule: 'weekly',
    time: '18:00',
    weekdays: [1, 2, 3, 4, 5, 6],
    instructions: 'Summarize the day.',
  });
});
