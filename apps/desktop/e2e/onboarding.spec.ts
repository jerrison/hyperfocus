import { expect, test } from '@playwright/test';
import { launchApp, navRail, waitForStore, type AppSession } from './helpers';

let session: AppSession | undefined;

test.afterEach(async () => {
  if (session) {
    await session.close();
    await session.cleanup();
    session = undefined;
  }
});

test('walks through welcome, profile, plan and tour with sample data', async () => {
  session = await launchApp({ skipOnboarding: false });
  const { page } = session;
  const welcome = page.getByRole('dialog', { name: 'Welcome to Superfocus' });
  await expect(welcome).toBeVisible();
  await expect(welcome.getByRole('heading', { name: 'Welcome to Superfocus' })).toBeVisible();
  await expect(welcome.getByText(/No account, no sign-in, and nothing leaves your computer/)).toBeVisible();

  await welcome.getByRole('button', { name: 'Continue with sample data', exact: true }).click();
  await expect(welcome.getByRole('heading', { name: 'What should we call you?' })).toBeVisible();
  await welcome.getByLabel('Your name').fill('E2E Tester');
  await welcome.getByLabel('Your email').fill('e2e@example.test');
  await welcome.getByRole('button', { name: 'Continue', exact: true }).click();

  await expect(welcome.getByRole('heading', { name: 'Plan your Season' })).toBeVisible();
  await welcome.getByRole('button', { name: /I'll plan later/ }).click();
  await expect(welcome.getByText('Step 1 of 5')).toBeVisible();
  await expect(welcome.getByRole('heading', { name: 'Your calendar' })).toBeVisible();
  await welcome.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(welcome.getByRole('heading', { name: 'Tasks by goal' })).toBeVisible();
  await welcome.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(welcome.getByRole('heading', { name: 'Journal & Brain dump' })).toBeVisible();
  await welcome.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(welcome.getByRole('heading', { name: 'Your coach' })).toBeVisible();
  await welcome.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(welcome.getByRole('heading', { name: 'Toolkit & Settings' })).toBeVisible();
  await welcome.getByRole('button', { name: 'Finish tour', exact: true }).click();
  await expect(welcome).toBeHidden();

  await expect(navRail(page).getByText('E2E Tester')).toBeVisible();
  const store = await waitForStore(session, (value) => {
    const settings = value.collections.appSettings?.app;
    return Boolean(settings?.onboarding && (settings.onboarding as { completedAt?: string | null }).completedAt);
  });
  const settings = store.collections.appSettings?.app as {
    onboarding: { sampleDataChoice: string; completedAt: string | null };
    profile: { displayName: string; email: string };
  };
  expect(settings.onboarding.sampleDataChoice).toBe('sample');
  expect(settings.profile).toEqual({ displayName: 'E2E Tester', email: 'e2e@example.test' });
  expect(Object.keys(store.collections.seasons ?? {})).toHaveLength(1);
  expect(Object.keys(store.collections.tasks ?? {}).length).toBeGreaterThanOrEqual(9);
});

test('starts fresh and opens the season planner', async () => {
  session = await launchApp({ skipOnboarding: false });
  const { page } = session;
  const welcome = page.getByRole('dialog', { name: 'Welcome to Superfocus' });
  await welcome.getByRole('button', { name: 'Start fresh', exact: true }).click();
  await expect(welcome.getByRole('heading', { name: 'What should we call you?' })).toBeVisible();
  await welcome.getByRole('button', { name: 'Continue', exact: true }).click();
  await welcome.getByRole('button', { name: 'Plan my Season now', exact: true }).click();
  await expect(welcome).toBeHidden();

  const planner = page.getByRole('dialog', { name: 'Plan your season' });
  await expect(planner).toBeVisible();
  await expect(planner.getByRole('heading', { name: "Let's kick off your Season" })).toBeVisible();
  const store = await waitForStore(session, (value) => {
    const settings = value.collections.appSettings?.app;
    return Boolean(settings?.onboarding && (settings.onboarding as { completedAt?: string | null }).completedAt);
  });
  const settings = store.collections.appSettings?.app as { onboarding: { sampleDataChoice: string } };
  expect(settings.onboarding.sampleDataChoice).toBe('fresh');
  expect(Object.keys(store.collections.seasons ?? {})).toHaveLength(0);
  expect(Object.keys(store.collections.tasks ?? {})).toHaveLength(0);

  await planner.getByRole('button', { name: 'Exit season planning', exact: true }).click();
  await expect(planner).toBeHidden();
  await expect(page.getByRole('region', { name: 'Season', exact: true })).toBeVisible();
});

test('replays the walkthrough from the help popover and shortcuts dialog', async () => {
  session = await launchApp();
  const { page } = session;

  await page.getByRole('banner').getByRole('button', { name: 'Help us improve', exact: true }).click();
  await page.getByRole('button', { name: 'Replay walkthrough', exact: true }).click();
  const card = page.getByTestId('walkthrough-card');
  await expect(card).toBeVisible();
  await expect(card.getByText('Step 1 of 6')).toBeVisible();
  await expect(card.getByRole('heading', { name: 'Your calendar' })).toBeVisible();
  await card.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(card.getByText('Step 2 of 6')).toBeVisible();
  await expect(card.getByRole('heading', { name: 'Tasks by goal' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Tasks', exact: true })).toBeVisible();
  await card.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(card.getByText('Step 1 of 6')).toBeVisible();
  for (const [step, title] of [
    ['Step 2 of 6', 'Tasks by goal'],
    ['Step 3 of 6', 'Journal & Brain dump'],
    ['Step 4 of 6', 'Your coach'],
    ['Step 5 of 6', 'Toolkit'],
    ['Step 6 of 6', 'Settings'],
  ] as const) {
    await card.getByRole('button', { name: 'Next', exact: true }).click();
    await expect(card.getByText(step)).toBeVisible();
    await expect(card.getByRole('heading', { name: title })).toBeVisible();
  }
  await card.getByRole('button', { name: 'Finish', exact: true }).click();
  await expect(card).toBeHidden();

  const store = await waitForStore(session, (value) => {
    const settings = value.collections.appSettings?.app;
    return Boolean(
      settings?.onboarding && (settings.onboarding as { walkthroughCompletedAt?: string | null }).walkthroughCompletedAt,
    );
  });
  expect(
    (store.collections.appSettings?.app as { onboarding: { walkthroughCompletedAt: string | null } }).onboarding
      .walkthroughCompletedAt,
  ).not.toBeNull();

  await page.keyboard.press('?');
  const help = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  await expect(help).toBeVisible();
  await expect(help.getByText('Show keyboard shortcuts')).toBeVisible();
  await help.getByRole('button', { name: 'Replay walkthrough', exact: true }).click();
  await expect(card).toBeVisible();
  await card.getByRole('button', { name: 'Skip', exact: true }).click();
  await expect(card).toBeHidden();
});
