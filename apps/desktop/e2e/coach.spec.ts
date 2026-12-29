import { expect, test, type Page } from '@playwright/test';
import { expectToast, launchApp, viewButton, waitForStore, type AppSession } from './helpers';

let session: AppSession | undefined;

test.afterEach(async () => {
  if (session) {
    await session.close();
    await session.cleanup();
    session = undefined;
  }
});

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

test('chats with the local coach, settles proposals and remembers facts', async () => {
  session = await launchApp();
  const { page } = session;
  const region = await openCoach(page);

  await expect(region.getByText('Daily sync', { exact: true })).toBeVisible();
  await expect(region.getByText('Weekly sync', { exact: true })).toBeVisible();
  await expect(region.getByRole('region', { name: 'Coach read' })).toBeVisible();
  await expect(region.getByRole('region', { name: 'Coach memory' })).toBeVisible();

  await region.getByRole('button', { name: /How's my week going\?/ }).first().click();
  const conversation = region.getByRole('list', { name: 'Conversation' });
  await expect(conversation).toBeVisible();
  await expect(conversation.getByText("How's my week going?")).toBeVisible();
  await expect(conversation.getByText('Local coach')).toBeVisible();
  await waitForStore(session, (value) => Object.keys(value.collections.coachMessages ?? {}).length === 2);

  await send(page, 'add task: Call the dentist');
  const proposal = region.getByTestId('coach-proposal').last();
  await expect(proposal).toContainText('Add “Call the dentist” to Inbox');
  await proposal.getByRole('button', { name: 'Keep this change', exact: true }).click();
  await expect(proposal.getByText('Kept', { exact: true })).toBeVisible();
  await waitForStore(session, (value) =>
    Object.values(value.collections.tasks ?? {}).some((task) => task.title === 'Call the dentist'),
  );

  await send(page, 'add task: Buy milk');
  const second = region.getByTestId('coach-proposal').last();
  await expect(second).toContainText('Add “Buy milk” to Inbox');
  await second.getByRole('button', { name: 'Skip this change', exact: true }).click();
  await expect(second.getByText('Skipped', { exact: true })).toBeVisible();
  await expect(conversation.getByText('Skipped — nothing changed.')).toBeVisible();
  const store = await waitForStore(session, (value) =>
    Object.values(value.collections.coachMessages ?? {}).some((message) => message.body === 'Skipped — nothing changed.'),
  );
  expect(Object.values(store.collections.tasks ?? {}).some((task) => task.title === 'Buy milk')).toBe(false);

  await send(page, 'Remember that I focus best in the morning');
  await expect(conversation.getByText(/I'll remember that/)).toBeVisible();
  await waitForStore(session, (value) =>
    Object.values(value.collections.coachMemory ?? {}).some((entry) => entry.text === 'I focus best in the morning'),
  );
});

test('runs a daily sync and hides the coach bar prompt once done', async () => {
  session = await launchApp();
  const { page } = session;
  const region = await openCoach(page);

  await region.getByRole('button', { name: 'Start Daily sync', exact: true }).click();
  await expect(region.getByText(/Ready for our sync\? What's one thing you want to finish today\?/)).toBeVisible();
  await expect(region.getByText('Daily sync · answer to continue')).toBeVisible();

  await send(page, 'Ship the journal');
  await expect(region.getByText(/What might get in the way today\?/)).toBeVisible();
  await send(page, 'Meetings');
  await expect(region.getByText(/Today's plan: Ship the journal/)).toBeVisible();
  await expectToast(page, 'Sync complete');
  await expect(region.getByText('Done today', { exact: true })).toBeVisible();
  await waitForStore(session, (value) =>
    Object.values(value.collections.syncSessions ?? {}).some(
      (sync) => sync.kind === 'daily' && sync.status === 'completed' && String(sync.summary).includes('Ship the journal'),
    ),
  );

  await viewButton(page, 'Day').click();
  await expect(page.getByRole('region', { name: 'Calendar', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Ready for our sync?', exact: true })).toBeHidden();
});

test('manages coach settings, memory, provider and conversations', async () => {
  session = await launchApp();
  const { page } = session;
  const region = await openCoach(page);

  await send(page, 'hello');
  await expect(region.getByRole('list', { name: 'Conversation' })).toBeVisible();
  const store = await waitForStore(session, (value) => Object.keys(value.collections.coachThreads ?? {}).length === 1);
  const thread = Object.values(store.collections.coachThreads ?? {})[0] as { id: string; title: string };

  await region.getByRole('button', { name: 'New conversation', exact: true }).click();
  await expect(region.getByText("What's on your mind?")).toBeVisible();
  await region.getByRole('button', { name: thread.title, exact: true }).click();
  await expect(region.getByRole('list', { name: 'Conversation' })).toBeVisible();

  await region.getByRole('button', { name: 'Coach settings', exact: true }).click();
  const settings = page.getByRole('dialog', { name: 'Settings' });
  await expect(settings).toBeVisible();
  await expect(settings.getByRole('button', { name: 'Coach', exact: true })).toHaveAttribute('aria-current', 'page');

  await settings.getByLabel('Coach language').selectOption('es');
  await expectToast(page, 'Coach language saved');
  await waitForStore(session, (value) => {
    const app = value.collections.appSettings?.app as { coach?: { language?: string } } | undefined;
    return app?.coach?.language === 'es';
  });

  await settings.getByRole('button', { name: 'Manage memory', exact: true }).click();
  await settings.getByLabel('New memory').fill('I like deep work blocks');
  await settings.getByRole('button', { name: 'Add memory', exact: true }).click();
  await expectToast(page, 'Added to coach memory');
  await waitForStore(session, (value) =>
    Object.values(value.collections.coachMemory ?? {}).some((entry) => entry.text === 'I like deep work blocks'),
  );

  await settings.getByRole('button', { name: /OpenAI-compatible/ }).click();
  await settings.getByLabel('Provider base URL').fill('https://provider.example/v1');
  await settings.getByLabel('Provider model').fill('demo-model');
  await settings.getByLabel('Provider API key').fill('local-demo-token');
  await settings.getByRole('button', { name: 'Save provider', exact: true }).click();
  await expectToast(page, 'Provider settings saved');
  await waitForStore(session, (value) => {
    const app = value.collections.appSettings?.app as
      | { coach?: { provider?: { mode?: string; baseUrl?: string; model?: string } } }
      | undefined;
    return app?.coach?.provider?.mode === 'openai-compatible' && app.coach.provider.model === 'demo-model';
  });
  await settings.getByRole('button', { name: /^Local rules/ }).click();
  await expectToast(page, 'Using local rules — works offline');
  await settings.getByRole('button', { name: 'Close settings', exact: true }).click();
  await expect(settings).toBeHidden();

  await region.getByRole('button', { name: `Delete conversation ${thread.title}`, exact: true }).click();
  await region.getByRole('button', { name: 'Delete', exact: true }).click();
  await waitForStore(session, (value) => Object.keys(value.collections.coachThreads ?? {}).length === 0);
  await expect(region.getByText('Your chats and loop runs will show up here.')).toBeVisible();
});

test('runs a weekly sync through two questions', async () => {
  session = await launchApp();
  const { page } = session;
  const region = await openCoach(page);

  await region.getByRole('button', { name: 'Start Weekly sync', exact: true }).click();
  await expect(region.getByText(/Ready for our weekly sync\? How did this week go/)).toBeVisible();
  await send(page, 'Shipped the journal');
  await expect(region.getByText(/What will you change next week\?/)).toBeVisible();
  await send(page, 'Protect mornings');
  await expect(region.getByText(/Next week: Protect mornings/)).toBeVisible();
  await expectToast(page, 'Sync complete');
  await waitForStore(session, (value) =>
    Object.values(value.collections.syncSessions ?? {}).some(
      (sync) => sync.kind === 'weekly' && sync.status === 'completed' && String(sync.summary).includes('Protect mornings'),
    ),
  );
});
