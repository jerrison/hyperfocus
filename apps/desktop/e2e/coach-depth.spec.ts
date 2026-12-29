import { expect, test, type Page } from '@playwright/test';
import { createServer, type Server } from 'node:http';
import {
  expectToast,
  launchApp,
  viewButton,
  waitForStore,
  waitForWindow,
  waitForWindowHidden,
  waitForWindowVisible,
  type AppSession,
} from './helpers';

let session: AppSession | undefined;
let server: Server | undefined;

test.afterEach(async () => {
  if (session) {
    await session.close();
    await session.cleanup();
    session = undefined;
  }
  if (server) {
    const active = server as Server & { closeAllConnections?: () => void };
    active.closeAllConnections?.();
    await new Promise<void>((resolve) => active.close(() => resolve()));
    server = undefined;
  }
});

const PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

async function openCoach(page: Page) {
  await page.getByRole('button', { name: 'Chat with Coach /', exact: true }).click();
  const region = page.getByRole('region', { name: 'Coach', exact: true });
  await expect(region).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Coach', level: 1 })).toBeVisible();
  return region;
}

async function send(page: Page, text: string) {
  const input = page.getByLabel('Talk to your coach');
  await input.fill(text);
  await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeEnabled();
  await input.press('Enter');
}

async function primeReminders(appSession: AppSession) {
  const reminder = await waitForWindow(appSession.app, 'Block Reminder');
  const root = reminder.getByTestId('reminder-window');
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await waitForWindowVisible(appSession.app, 'Block Reminder');
    const text = (await root.textContent()) ?? '';
    if (text.includes('Reminders are on')) {
      await root.getByRole('button', { name: 'Open' }).click();
      await waitForWindowHidden(appSession.app, 'Block Reminder');
      await waitForStore(appSession, (value) =>
        Object.values(value.collections.notices ?? {}).some(
          (notice) => notice.title === 'Reminders are on' && notice.readAt !== null,
        ),
      );
      return;
    }
    const dismiss = root.getByRole('button', { name: 'Dismiss' });
    if ((await dismiss.count()) > 0) await dismiss.click();
    await waitForWindowHidden(appSession.app, 'Block Reminder');
  }
  throw new Error('Could not prime the reminder window');
}

function launchWithMedia(): Promise<AppSession> {
  return launchApp({
    extraArgs: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
    onLaunched: async (app) => {
      await app.evaluate(async ({ app: electronApp, session: electronSession }) => {
        await electronApp.whenReady();
        const target = electronSession.defaultSession;
        const allowed = (permission: string) =>
          permission === 'media' || permission === 'audioCapture' || permission === 'microphone';
        target.setPermissionRequestHandler((_webContents, permission, callback) => {
          callback(allowed(String(permission)));
        });
        target.setPermissionCheckHandler((_webContents, permission) => allowed(String(permission)));
      });
    },
  });
}

test('answers planning prompts and turns the weekly review CTA into a report notice that opens the report', async () => {
  session = await launchApp();
  const { page } = session;
  await primeReminders(session);
  await viewButton(page, 'Day').click();
  await expect(page.getByRole('region', { name: 'Calendar', exact: true })).toBeVisible();

  const region = await openCoach(page);
  await region.getByRole('button', { name: /Prepare for tomorrow/ }).click();
  const conversation = region.getByRole('list', { name: 'Conversation' });
  await expect(conversation.getByText('Prepare for tomorrow')).toBeVisible();
  await expect(conversation.getByText(/Tomorrow has/)).toBeVisible();
  await conversation.getByRole('button', { name: 'Plan next week', exact: true }).click();
  await expect(conversation.getByText('Plan next week')).toBeVisible();
  await expect(conversation.getByText(/Next week \(/)).toBeVisible();
  await expect(conversation.getByText(/Pick one thing that matters|I can hold a block/)).toBeVisible();
  await waitForStore(session, (value) => Object.keys(value.collections.coachMessages ?? {}).length >= 4);

  const schedule = await page.evaluate(async () => {
    const now = new Date();
    const pad = (value: number) => String(value).padStart(2, '0');
    const keyOf = (date: Date) =>
      `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
    const effective = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12);
    if (now.getHours() < 14) effective.setDate(effective.getDate() - 1);
    const syncs = await window.superfocus!.storage.list('coachSyncs');
    const weekly = syncs.find((sync) => (sync as { kind?: string }).kind === 'weekly') as
      | { id: string }
      | undefined;
    if (!weekly) throw new Error('weekly sync not found');
    await window.superfocus!.storage.put('coachSyncs', weekly.id, {
      ...(weekly as Record<string, unknown>),
      enabled: true,
      weekdays: [effective.getDay()],
      time: '00:00',
    });
    return { effectiveKey: keyOf(effective), todayKey: keyOf(now) };
  });

  await page.reload();
  await page.waitForFunction(() => !document.body.innerText.includes('Loading…'));
  const reloaded = page.getByRole('region', { name: 'Coach', exact: true });
  await expect(reloaded).toBeVisible();
  const cta = reloaded.getByTestId('weekly-review-cta');
  await expect(cta).toBeVisible();
  await expect(cta).toContainText(`Your weekly review for ${schedule.effectiveKey} is ready.`);
  await cta.getByRole('button', { name: 'Review week', exact: true }).click();
  await expect(reloaded.getByText(/Ready for our weekly sync\? How did this week go/)).toBeVisible();
  await send(page, 'Protected mornings');
  await expect(reloaded.getByText(/What will you change next week\?/)).toBeVisible();
  await send(page, 'Protect mornings');
  await expect(reloaded.getByText(/Next week: Protect mornings/)).toBeVisible();
  await expectToast(page, 'Sync complete');
  await expect(reloaded.getByTestId('weekly-review-cta')).toHaveCount(0);

  const store = await waitForStore(session, (value) => {
    const reports = Object.values(value.collections.coachReports ?? {});
    const notices = Object.values(value.collections.notices ?? {});
    return (
      reports.some((report) => report.kind === 'weekly' && report.title === `Weekly report · ${schedule.todayKey}`) &&
      notices.some((notice) => notice.type === 'weekly_report' && notice.readAt === null)
    );
  });
  const report = Object.values(store.collections.coachReports ?? {}).find(
    (item) => item.kind === 'weekly' && item.title === `Weekly report · ${schedule.todayKey}`,
  );
  expect(report).toBeTruthy();

  const reminder = await waitForWindow(session.app, 'Block Reminder');
  const reminderRoot = reminder.getByTestId('reminder-window');
  await waitForWindowVisible(session.app, 'Block Reminder');
  await expect(reminderRoot).toContainText('Weekly report ready');
  await reminderRoot.getByRole('button', { name: 'View report', exact: true }).click();
  await waitForWindowHidden(session.app, 'Block Reminder');
  const dialog = page.getByRole('dialog', { name: 'Report' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('heading', { name: `Weekly report · ${schedule.todayKey}` })).toBeVisible();
  await expect(dialog.getByTestId('report-went-well').getByText('What worked: Protected mornings')).toBeVisible();
  await expect(dialog.getByTestId('report-recommendations').getByText('Next week: Protect mornings.')).toBeVisible();
  await waitForStore(session, (value) =>
    Object.values(value.collections.notices ?? {}).some(
      (notice) => notice.reportId === report?.id && notice.readAt !== null,
    ),
  );
  await dialog.getByRole('button', { name: 'Close report', exact: true }).click();
  await expect(dialog).toBeHidden();
});

test('ingests writing and meeting reports, explains unavailable connectors and turns action items into tasks', async () => {
  session = await launchApp();
  const { page } = session;
  const region = await openCoach(page);

  await region.getByRole('button', { name: 'New report', exact: true }).click();
  const newDialog = page.getByRole('dialog', { name: 'New report' });
  await expect(newDialog).toBeVisible();
  await newDialog.getByLabel('Report source').selectOption('fathom');
  await expect(newDialog.getByTestId('report-provider-unavailable')).toContainText(
    "Fathom isn't connected yet. Connect it in Integrations (GTD-329), or paste a transcript to get a report now.",
  );
  await expect(newDialog.getByRole('button', { name: 'Create report', exact: true })).toBeDisabled();
  await newDialog.getByRole('button', { name: 'Open Integrations', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Toolkit', exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Integrations', exact: true })).toBeVisible();
  await page.goBack();
  const backCoach = page.getByRole('region', { name: 'Coach', exact: true });
  await expect(backCoach).toBeVisible();

  await backCoach.getByRole('button', { name: 'New report', exact: true }).click();
  const writingDialog = page.getByRole('dialog', { name: 'New report' });
  await writingDialog.getByRole('button', { name: 'Writing', exact: true }).click();
  await writingDialog.getByLabel('Report source').selectOption('slack');
  await expect(writingDialog.getByTestId('report-provider-unavailable')).toContainText(
    "Slack isn't connected yet. Connect it in Integrations (GTD-329), or paste a document to get a report now.",
  );
  await writingDialog.getByLabel('Report source').selectOption('paste');
  await writingDialog.getByLabel('Report title').fill('Launch note');
  await writingDialog
    .getByLabel('Document')
    .fill('Can you review the launch plan by Friday? I think we maybe just need one more pass. It was reviewed by the team.');
  await writingDialog.getByRole('button', { name: 'Create report', exact: true }).click();

  const writingReport = page.getByRole('dialog', { name: 'Report' });
  await expect(writingReport).toBeVisible();
  await expect(writingReport.getByRole('heading', { name: 'Launch note' })).toBeVisible();
  await expect(writingReport.getByText(/hedges/)).toBeVisible();
  await writingReport.getByRole('button', { name: 'Make this my coaching loop', exact: true }).click();
  const loopDialog = page.getByRole('dialog', { name: 'New coaching loop' });
  await expect(loopDialog).toBeVisible();
  await expect(loopDialog.getByLabel('Coaching loop source')).toHaveValue('writing_report');
  await loopDialog.getByLabel('What to work on').fill('Lead with the ask');
  await loopDialog.getByLabel('What counts as doing it').fill('Put the ask in the first two sentences');
  await loopDialog.getByRole('button', { name: 'Start coaching loop', exact: true }).click();
  await expectToast(page, 'Coaching loop started');
  const grades = writingReport.getByTestId('report-target-grades');
  await expect(grades.getByText('Lead with the ask')).toBeVisible();
  await expect(grades.getByText('5', { exact: true })).toBeVisible();
  await writingReport.getByRole('button', { name: 'Close report', exact: true }).click();
  await expect(writingReport).toBeHidden();

  await waitForStore(session, (value) => {
    const reports = Object.values(value.collections.coachReports ?? {});
    const notices = Object.values(value.collections.notices ?? {});
    return (
      reports.some((report) => report.kind === 'writing' && report.title === 'Launch note') &&
      notices.some((notice) => notice.type === 'writing_report')
    );
  });

  await backCoach.getByRole('button', { name: 'New report', exact: true }).click();
  const meetingDialog = page.getByRole('dialog', { name: 'New report' });
  await meetingDialog
    .getByLabel('Transcript')
    .fill("Alice: Great call. We decided to launch Friday.\nBob: I'll draft the release notes by Wednesday.\nAlice: The docs are blocked on the API.");
  await meetingDialog.getByRole('button', { name: 'Create report', exact: true }).click();

  const meetingReport = page.getByRole('dialog', { name: 'Report' });
  await expect(meetingReport).toBeVisible();
  await expect(meetingReport.getByText('2 speakers, 3 turns, 1 action item, 1 decision.')).toBeVisible();
  const actionItems = meetingReport.getByTestId('report-action-items');
  await actionItems.getByRole('button', { name: /Add .* as a task/ }).click();
  await expect(actionItems.getByText('Added to tasks', { exact: true })).toBeVisible();
  await expectToast(page, /Added “.*” to your tasks/);
  await waitForStore(session, (value) => {
    const reports = Object.values(value.collections.coachReports ?? {});
    const tasks = Object.values(value.collections.tasks ?? {});
    const notices = Object.values(value.collections.notices ?? {});
    return (
      tasks.some((task) => String(task.title).includes('draft the release notes')) &&
      reports.some(
        (report) =>
          report.kind === 'meeting' &&
          Array.isArray(report.actionItems) &&
          (report.actionItems as { taskId?: string | null }[]).some((item) => Boolean(item.taskId)),
      ) &&
      notices.some((notice) => notice.type === 'meeting_report')
    );
  });
  await meetingReport.getByRole('button', { name: 'Close report', exact: true }).click();
  await expect(meetingReport).toBeHidden();

  const loops = region.getByRole('region', { name: 'Coaching loops', exact: true });
  await expect(loops.getByText('Lead with the ask')).toBeVisible();
  await expect(loops.getByText('5.0 average over 1 writing report')).toBeVisible();
  await expect(loops.getByText('Put the ask in the first two sentences')).toBeVisible();
  await loops.getByRole('button', { name: 'Archive coaching loop Lead with the ask', exact: true }).click();
  await expectToast(page, 'Coaching loop archived');
  await expect(loops.getByText('No coaching loops yet')).toBeVisible();
});

test('attaches photos and voice notes to coach messages', async () => {
  session = await launchWithMedia();
  const { page } = session;
  const region = await openCoach(page);

  await page.getByLabel('Photo file').setInputFiles({
    name: 'whiteboard.png',
    mimeType: 'image/png',
    buffer: PNG_BYTES,
  });
  await expect(region.getByAltText('whiteboard.png')).toBeVisible();
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const conversation = region.getByRole('list', { name: 'Conversation' });
  await expect(conversation.getByAltText('whiteboard.png')).toBeVisible();
  await expect(conversation.getByText(/I can see the photo you shared/)).toBeVisible();
  await waitForStore(session, (value) =>
    Object.values(value.collections.coachMessages ?? {}).some(
      (message) =>
        message.role === 'user' &&
        Array.isArray(message.attachments) &&
        (message.attachments as { kind?: string; name?: string }[]).some(
          (attachment) => attachment.kind === 'photo' && attachment.name === 'whiteboard.png',
        ),
    ),
  );

  await region.getByRole('button', { name: 'Talk to Coach', exact: true }).click();
  await expect(region.getByText(/Recording voice note/)).toBeVisible();
  await page.waitForTimeout(400);
  await region.getByRole('button', { name: 'Stop voice input', exact: true }).click();
  await expectToast(page, 'Saved as a voice note');
  await expect(region.getByText('Voice note', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(conversation.locator('audio')).toHaveCount(1);
  await expect(conversation.getByText(/I got your voice note/)).toBeVisible();
  await waitForStore(session, (value) =>
    Object.values(value.collections.coachMessages ?? {}).some(
      (message) =>
        message.role === 'user' &&
        Array.isArray(message.attachments) &&
        (message.attachments as { kind?: string }[]).some((attachment) => attachment.kind === 'voice'),
    ),
  );
});

test('calls the configured live provider with photo parts and falls back locally when it fails', async () => {
  const requests: { url: string; headers: Record<string, string | string[] | undefined>; body: string }[] = [];
  server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      requests.push({
        url: request.url ?? '',
        headers: request.headers,
        body: Buffer.concat(chunks).toString('utf8'),
      });
      if (requests.length === 1) {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ choices: [{ message: { content: 'Live answer from provider' } }] }));
      } else {
        response.writeHead(500, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ error: 'provider down' }));
      }
    });
  });
  await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;

  session = await launchApp();
  const { page } = session;
  const region = await openCoach(page);

  await region.getByRole('button', { name: 'Coach settings', exact: true }).click();
  const settings = page.getByRole('dialog', { name: 'Settings' });
  await expect(settings).toBeVisible();
  await settings.getByRole('button', { name: /OpenAI-compatible/ }).click();
  await settings.getByLabel('Provider base URL').fill(`http://127.0.0.1:${port}/v1`);
  await settings.getByLabel('Provider model').fill('coach-model');
  await settings.getByLabel('Provider API key').fill('local-demo-token');
  await settings.getByRole('button', { name: 'Save provider', exact: true }).click();
  await expectToast(page, 'Provider settings saved');
  await waitForStore(session, (value) => {
    const app = value.collections.appSettings?.app as
      | { coach?: { provider?: { mode?: string; baseUrl?: string; model?: string } } }
      | undefined;
    return (
      app?.coach?.provider?.mode === 'openai-compatible' &&
      app.coach.provider.baseUrl === `http://127.0.0.1:${port}/v1` &&
      app.coach.provider.model === 'coach-model'
    );
  });
  await settings.getByRole('button', { name: 'Close settings', exact: true }).click();
  await expect(settings).toBeHidden();

  await page.getByLabel('Photo file').setInputFiles({
    name: 'whiteboard.png',
    mimeType: 'image/png',
    buffer: PNG_BYTES,
  });
  await expect(region.getByAltText('whiteboard.png')).toBeVisible();
  await page.getByLabel('Talk to your coach').fill('What do you see?');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const conversation = region.getByRole('list', { name: 'Conversation' });
  await expect(conversation.getByText('Live answer from provider')).toBeVisible();
  await expect(conversation.getByText('Your provider')).toBeVisible();
  await expect.poll(() => requests.length).toBe(1);

  const request = requests[0];
  expect(request).toBeTruthy();
  expect(request?.url).toBe('/v1/chat/completions');
  expect(request?.headers.authorization).toBe('Bearer local-demo-token');
  const payload = JSON.parse(request?.body ?? '{}') as {
    model?: string;
    messages?: { role?: string; content?: unknown }[];
  };
  expect(payload.model).toBe('coach-model');
  const imageMessage = payload.messages?.find(
    (message) =>
      Array.isArray(message.content) &&
      (message.content as { type?: string }[]).some((part) => part.type === 'image_url'),
  );
  expect(imageMessage).toBeTruthy();
  const parts = imageMessage?.content as { type?: string; text?: string; image_url?: { url?: string } }[];
  expect(parts.find((part) => part.type === 'text')?.text).toBe('What do you see?');
  expect(parts.find((part) => part.type === 'image_url')?.image_url?.url).toMatch(/^data:image\/png;base64,/);
  await waitForStore(session, (value) =>
    Object.values(value.collections.coachMessages ?? {}).some(
      (message) => message.role === 'coach' && message.source === 'llm' && message.body === 'Live answer from provider',
    ),
  );

  await send(page, 'What should I do first?');
  await expect(conversation.getByText(/Your provider couldn't be reached, so I answered locally\./)).toBeVisible();
  await expect(conversation.getByText('Local coach')).toBeVisible();
  await expect.poll(() => requests.length).toBe(2);
  await waitForStore(session, (value) =>
    Object.values(value.collections.coachMessages ?? {}).some(
      (message) =>
        message.role === 'coach' &&
        message.source === 'local' &&
        String(message.body).includes("Your provider couldn't be reached, so I answered locally."),
    ),
  );
});

test('allows HTTPS provider calls and data audio through the renderer CSP', async () => {
  session = await launchApp();
  const { page } = session;
  const csp = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
  expect(csp).toMatch(/connect-src[^;]*https:/);
  expect(csp).toMatch(/media-src[^;]*data:/);

  let requestBody: unknown = null;
  let authorization: string | undefined;
  await page.route('https://api.example.test/v1/chat/completions', async (route) => {
    authorization = route.request().headers().authorization;
    requestBody = route.request().postDataJSON();
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ choices: [{ message: { content: 'HTTPS answer from provider' } }] }),
    });
  });

  const region = await openCoach(page);
  await region.getByRole('button', { name: 'Coach settings', exact: true }).click();
  const settings = page.getByRole('dialog', { name: 'Settings' });
  await expect(settings).toBeVisible();
  await settings.getByRole('button', { name: /OpenAI-compatible/ }).click();
  await settings.getByLabel('Provider base URL').fill('https://api.example.test/v1');
  await settings.getByLabel('Provider model').fill('coach-model');
  await settings.getByLabel('Provider API key').fill('local-demo-token');
  await settings.getByRole('button', { name: 'Save provider', exact: true }).click();
  await expectToast(page, 'Provider settings saved');
  await settings.getByRole('button', { name: 'Close settings', exact: true }).click();
  await expect(settings).toBeHidden();

  await send(page, 'What should I do first?');
  const conversation = region.getByRole('list', { name: 'Conversation' });
  await expect(conversation.getByText('HTTPS answer from provider')).toBeVisible();
  await expect(conversation.getByText('Your provider')).toBeVisible();
  expect(authorization).toBe('Bearer local-demo-token');
  expect(requestBody).toBeTruthy();
  await page.unroute('https://api.example.test/v1/chat/completions');
});

test('shows Compass energy insights and settles assessment recommendations', async () => {
  session = await launchApp();
  const { page } = session;
  const seeded = await page.evaluate(async () => {
    const now = new Date();
    const goals = await window.superfocus!.storage.list('goals');
    const goal = goals[0] as { id: string; name: string } | undefined;
    if (!goal) throw new Error('No goal to seed');
    const blocks = await window.superfocus!.storage.list('blocks');
    const tasks = await window.superfocus!.storage.list('tasks');
    const templateBlock = blocks[0] as Record<string, unknown>;
    const templateTask = tasks[0] as Record<string, unknown>;
    if (!templateBlock || !templateTask) throw new Error('Missing sample data templates');
    for (const block of blocks) await window.superfocus!.storage.delete('blocks', (block as { id: string }).id);
    for (const task of tasks) await window.superfocus!.storage.delete('tasks', (task as { id: string }).id);
    for (const entry of await window.superfocus!.storage.list('journalEntries')) {
      await window.superfocus!.storage.delete('journalEntries', (entry as { id: string }).id);
    }
    for (const focus of await window.superfocus!.storage.list('focusSessions')) {
      await window.superfocus!.storage.delete('focusSessions', (focus as { id: string }).id);
    }
    const at = (hours: number, minutes: number) =>
      new Date(now.getFullYear(), now.getMonth(), now.getDate(), hours, minutes, 0, 0).toISOString();
    const drainingId = crypto.randomUUID();
    const energizingId = crypto.randomUUID();
    await window.superfocus!.storage.put('blocks', drainingId, {
      ...templateBlock,
      id: drainingId,
      title: 'Team review',
      type: 'event',
      goalId: goal.id,
      taskId: null,
      startTime: at(10, 0),
      endTime: at(11, 0),
      isCompleted: false,
      isAllDay: false,
      energyRating: 'draining',
      recurrence: null,
      ritual: null,
      recurrenceExceptions: [],
      excludedFromFocusScore: false,
      notes: '',
    });
    await window.superfocus!.storage.put('blocks', energizingId, {
      ...templateBlock,
      id: energizingId,
      title: 'Deep work',
      type: 'task',
      goalId: goal.id,
      taskId: null,
      startTime: at(9, 0),
      endTime: at(9, 45),
      isCompleted: true,
      isAllDay: false,
      energyRating: 'energizing',
      recurrence: null,
      ritual: null,
      recurrenceExceptions: [],
      excludedFromFocusScore: false,
      notes: '',
    });
    const taskId = crypto.randomUUID();
    await window.superfocus!.storage.put('tasks', taskId, {
      ...templateTask,
      id: taskId,
      title: 'Book dentist',
      notes: '',
      goalId: goal.id,
      milestoneId: null,
      estimatedMinutes: 45,
      deadline: null,
      plannedFor: null,
      plannedOrder: null,
      isHabit: false,
      recurrence: null,
      completedAt: null,
      order: 0,
      createdAt: now.toISOString(),
    });
    return { goalName: goal.name };
  });

  await page.reload();
  await page.waitForFunction(() => !document.body.innerText.includes('Loading…'));
  await expect(page.getByRole('region', { name: 'Calendar', exact: true })).toBeVisible();
  const region = await openCoach(page);

  const compass = region.getByRole('region', { name: 'Compass', exact: true });
  await expect(compass).toContainText('Gives you energy: Deep work');
  await expect(compass).toContainText('Drains your energy: Team review');
  await compass.getByRole('button', { name: 'Open Compass', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Compass' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('heading', { name: 'Energy insights' })).toBeVisible();
  await expect(dialog.getByRole('list', { name: 'Drains your energy' })).toContainText('Team review');
  await expect(dialog.getByRole('list', { name: 'Gives you energy' })).toContainText('Deep work');
  await expect(dialog.getByRole('list', { name: 'Time distribution across goals' })).toContainText(seeded.goalName);

  await dialog.getByRole('button', { name: 'Run assessment', exact: true }).click();
  await expectToast(page, 'Compass assessment ready');
  const recommendations = dialog.getByRole('list', { name: 'Compass recommendations' });
  await expect(recommendations.getByRole('listitem').first()).toBeVisible();
  expect(await recommendations.getByRole('listitem').count()).toBeGreaterThanOrEqual(3);
  const scheduleItem = recommendations
    .getByRole('listitem')
    .filter({ hasText: 'Schedule “Book dentist”' });
  await scheduleItem.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(scheduleItem.getByText(/Scheduled “Book dentist”/)).toBeVisible();
  const resetItem = recommendations
    .getByRole('listitem')
    .filter({ hasText: 'Add a reset after “Team review”' });
  await resetItem.getByRole('button', { name: 'Dismiss', exact: true }).click();
  await expect(resetItem.getByText('Dismissed', { exact: true })).toBeVisible();
  const reflectionItem = recommendations
    .getByRole('listitem')
    .filter({ hasText: 'Capture a reflection' });
  await reflectionItem.getByLabel(/Reflection answer for/).fill('Mornings felt great.');
  await reflectionItem.getByRole('button', { name: 'Save reflection', exact: true }).click();
  await expect(reflectionItem.getByText(/Applied · Mornings felt great\./)).toBeVisible();
  await expectToast(page, 'Reflection saved to your Journal.');

  await waitForStore(session, (value) => {
    const blocks = Object.values(value.collections.blocks ?? {});
    const entries = Object.values(value.collections.journalEntries ?? {});
    const assessments = Object.values(value.collections.compassAssessments ?? {});
    return (
      blocks.some((block) => block.title === 'Book dentist' && Boolean(block.taskId)) &&
      entries.some((entry) => entry.body === 'Mornings felt great.') &&
      assessments.some((assessment) =>
        Array.isArray(assessment.recommendations) &&
        (assessment.recommendations as { status?: string }[]).some((rec) => rec.status === 'applied') &&
        (assessment.recommendations as { status?: string }[]).some((rec) => rec.status === 'dismissed'),
      )
    );
  });
  await dialog.getByRole('button', { name: 'Close Compass', exact: true }).click();
  await expect(dialog).toBeHidden();
});

test('runs the coaching kickoff from the top bar after scheduling it for later', async () => {
  session = await launchApp();
  const { page } = session;
  await expect(page.getByRole('button', { name: 'Kick off your Season', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Kick off your Season', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Season kickoff' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Later', exact: true }).click();
  await expectToast(page, 'Kickoff scheduled for tomorrow');
  await expect(dialog).toBeHidden();
  await waitForStore(session, (value) => {
    const kickoff = value.collections.coachKickoff?.kickoff;
    const blocks = Object.values(value.collections.blocks ?? {});
    return kickoff?.status === 'later' && blocks.some((block) => block.title === 'Season kickoff');
  });

  await page.getByRole('button', { name: 'Continue kickoff', exact: true }).click();
  const resumed = page.getByRole('dialog', { name: 'Season kickoff' });
  await expect(resumed.getByText(/scheduled the kickoff for later/)).toBeVisible();
  await resumed.getByRole('button', { name: 'Start kickoff', exact: true }).click();
  await expect(resumed.getByText('What matters most to you this season?')).toBeVisible();
  await resumed.getByLabel('Season focus').fill('Ship the calendar');
  await resumed.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(resumed.getByText('When do you focus best?')).toBeVisible();
  await resumed.getByLabel('Focus time').fill('Early mornings');
  await resumed.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(resumed.getByText(/Let’s plan the rest of today/)).toBeVisible();
  await resumed.getByRole('button', { name: /^(Skip blocking|Continue)$/ }).click();
  await expect(resumed.getByText(/Daily Coach sync on weekdays at 17:30/)).toBeVisible();
  await expect(resumed.getByLabel('Daily Coach sync')).toBeChecked();
  await expect(resumed.getByLabel('Weekly Coach sync')).toBeChecked();
  await resumed.getByRole('button', { name: 'Finish kickoff', exact: true }).click();
  await expectToast(page, 'Kickoff complete');
  await expect(resumed).toBeHidden();

  await waitForStore(session, (value) => {
    const kickoff = value.collections.coachKickoff?.kickoff;
    const blocks = Object.values(value.collections.blocks ?? {});
    const threads = Object.values(value.collections.coachThreads ?? {});
    const messages = Object.values(value.collections.coachMessages ?? {});
    const assessments = Object.values(value.collections.compassAssessments ?? {});
    return (
      kickoff?.status === 'completed' &&
      blocks.some((block) => block.title === 'Daily Coach sync') &&
      blocks.some((block) => block.title === 'Weekly Coach sync') &&
      threads.some((thread) => thread.kind === 'kickoff' && thread.title === 'Season kickoff') &&
      messages.some((message) => String(message.body).includes('You’re set up.')) &&
      assessments.length >= 1
    );
  });
  await expect(page.getByRole('button', { name: 'Kick off your Season', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Continue kickoff', exact: true })).toHaveCount(0);
});
