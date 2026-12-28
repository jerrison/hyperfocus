import { chromium, expect, test, type Browser, type Page } from '@playwright/test';
import { createServer, type Server } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';

const webDir = join(process.cwd(), '../../packages/ui/dist/web');

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json',
};

function startWebServer(): Promise<{ server: Server; url: string }> {
  return new Promise((resolve) => {
    const server = createServer(async (request, response) => {
      try {
        const pathname = decodeURIComponent((request.url ?? '/').split('?')[0] ?? '/');
        let filePath = normalize(join(webDir, pathname === '/' ? 'index.html' : pathname));
        if (!filePath.startsWith(webDir)) {
          response.writeHead(403);
          response.end();
          return;
        }
        try {
          const info = await stat(filePath);
          if (info.isDirectory()) filePath = join(filePath, 'index.html');
        } catch {
          filePath = join(webDir, 'index.html');
        }
        const data = await readFile(filePath);
        response.writeHead(200, { 'content-type': MIME[extname(filePath)] ?? 'application/octet-stream' });
        response.end(data);
      } catch {
        response.writeHead(404);
        response.end('not found');
      }
    });
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      resolve({ server, url: `http://127.0.0.1:${port}` });
    });
  });
}

async function skipOnboarding(page: Page): Promise<void> {
  const welcome = page.getByRole('dialog', { name: 'Welcome to Superfocus' });
  await expect(welcome).toBeVisible();
  await welcome.getByRole('button', { name: 'Continue with sample data', exact: true }).click();
  await welcome.getByRole('button', { name: 'Continue', exact: true }).click();
  await welcome.getByRole('button', { name: /I'll plan later/ }).click();
  await welcome.getByRole('button', { name: 'Skip tour', exact: true }).click();
  await expect(welcome).toBeHidden();
}

let server: Server | undefined;
let browser: Browser | undefined;

test.afterEach(async () => {
  await browser?.close();
  browser = undefined;
  await new Promise<void>((resolve) => {
    if (!server) {
      resolve();
      return;
    }
    server.close(() => resolve());
  });
  server = undefined;
});

test('the web build (mobile companion bundle) runs the companion flows', async () => {
  const started = await startWebServer();
  server = started.server;
  browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });

  await page.goto(started.url);
  await page.waitForFunction(() => !document.body.innerText.includes('Loading…'));
  await skipOnboarding(page);

  await expect(page.getByRole('region', { name: 'Calendar' })).toBeVisible();
  const viewGroup = page.getByRole('group', { name: 'Calendar view' });
  await viewGroup.getByRole('button', { name: 'Day', exact: true }).click();
  await expect(viewGroup.getByRole('button', { name: 'Day', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await viewGroup.getByRole('button', { name: 'Week', exact: true }).click();
  await expect(viewGroup.getByRole('button', { name: 'Week', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await viewGroup.getByRole('button', { name: 'Month', exact: true }).click();
  await expect(viewGroup.getByRole('button', { name: 'Month', exact: true })).toHaveAttribute('aria-pressed', 'true');

  const nav = page.getByRole('navigation', { name: 'Main' });
  await nav.getByRole('button', { name: 'Tasks', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Tasks', exact: true })).toBeVisible();
  const inbox = page.getByRole('group', { name: 'Inbox', exact: true });
  await inbox.getByRole('button', { name: 'Add task', exact: true }).click();
  const newTask = inbox.getByRole('textbox', { name: 'New task for Inbox' });
  await newTask.fill('Web build task');
  await newTask.press('Enter');
  await expect(inbox.getByRole('button', { name: 'Web build task', exact: true })).toBeVisible();

  await nav.getByRole('button', { name: 'Journal', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Journal', exact: true })).toBeVisible();
  await page.getByLabel('Quick note').fill('Web build note');
  await page.getByLabel('Quick note').press('Enter');
  await expect(page.getByText('Web build note')).toBeVisible();
  await page.getByRole('button', { name: 'Brain dump', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Brain dump' })).toBeVisible();
  await page.getByLabel('Brain dump text').fill('Email Sam about the invoice tomorrow');
  await page.getByRole('button', { name: 'Turn into tasks' }).click();
  await expect(page.getByLabel('Draft task title').first()).toHaveValue('Email Sam about the invoice');
  await page.getByRole('button', { name: /^Add 1 task$/ }).click();
  await expect(page.getByRole('region', { name: 'Brain dump' })).toBeHidden();

  await viewGroup.getByRole('button', { name: 'Day', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Calendar' })).toBeVisible();
  await page.getByRole('button', { name: 'Chat with Coach /', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Coach', exact: true })).toBeVisible();
  await page.getByRole('button', { name: /How's my week going\?/ }).first().click();
  await expect(page.getByRole('list', { name: 'Conversation' })).toContainText('blocks this week');

  await nav.getByRole('button', { name: 'Focus', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Focus', level: 1 })).toBeVisible();
  await page.getByRole('button', { name: /^Start focus on / }).first().click();
  await expect(page.getByRole('region', { name: 'Focus timer' })).toBeVisible();
  const bar = page.getByTestId('focus-bar');
  await bar.getByRole('button', { name: 'Pause focus' }).click();
  await expect(bar.getByRole('button', { name: 'Resume' })).toBeVisible();
  await bar.getByRole('button', { name: 'Resume' }).click();
  await bar.getByRole('button', { name: 'Finish focus' }).click();
  const summary = page.getByRole('dialog', { name: 'Focus session complete' });
  await expect(summary).toBeVisible();
  await summary.getByRole('button', { name: 'Close' }).click();

  await nav.getByRole('button', { name: 'Stats', exact: true }).click();
  const statsRegion = page.getByRole('region', { name: 'Stats', exact: true });
  await expect(statsRegion).toBeVisible();
  await expect(statsRegion.getByRole('region', { name: 'Coach read' })).toBeVisible();
  await expect(statsRegion.getByRole('region', { name: 'Focus score' })).toBeVisible();
  await expect(statsRegion.getByRole('region', { name: 'Focus quality' })).toBeVisible();
  await expect(statsRegion.getByRole('region', { name: 'Tasks' })).toBeVisible();
  await expect(statsRegion.getByRole('region', { name: 'Where time went' })).toBeVisible();
  await expect(statsRegion.getByRole('region', { name: 'Energy' })).toBeVisible();
  const habits = statsRegion.getByRole('region', { name: 'Habits' });
  await expect(habits).toBeVisible();
  const habitSelect = habits.getByRole('combobox', { name: 'Habit summary days' });
  await habitSelect.selectOption('14');
  await expect(habits.getByRole('img', { name: /Morning run day \d+ of last 14:/ })).toHaveCount(14);
  await expect(habits).toContainText('of 14 days');
  await habitSelect.selectOption('7');
  await expect(habits.getByRole('img', { name: /Morning run day \d+ of last 7:/ })).toHaveCount(7);
  await statsRegion.getByRole('button', { name: 'Customize', exact: true }).click();
  const whereCheckbox = page.getByRole('checkbox', { name: 'Where time went', exact: true });
  await expect(whereCheckbox).toBeChecked();
  await whereCheckbox.click();
  await expect(statsRegion.getByRole('region', { name: 'Where time went' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Show all sections', exact: true }).click();
  await expect(statsRegion.getByRole('region', { name: 'Where time went' })).toBeVisible();
  await page.keyboard.press('Escape');
  await statsRegion.getByRole('group', { name: 'Stats period' }).getByRole('button', { name: 'Today', exact: true }).click();
  await expect(page.getByTestId('stats-range')).toContainText('Today ·');

  await page.reload();
  await page.waitForFunction(() => !document.body.innerText.includes('Loading…'));
  await expect(page.getByRole('dialog', { name: 'Welcome to Superfocus' })).toBeHidden();
  await nav.getByRole('button', { name: 'Tasks', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Web build task', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Email Sam about the invoice', exact: true })).toBeVisible();
  await nav.getByRole('button', { name: 'Journal', exact: true }).click();
  await expect(page.getByText('Web build note')).toBeVisible();

  expect(errors).toEqual([]);
});

test('the web build renders the Stats empty state and period controls on a fresh store', async () => {
  const started = await startWebServer();
  server = started.server;
  browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });

  await page.goto(started.url);
  await page.waitForFunction(() => !document.body.innerText.includes('Loading…'));
  const welcome = page.getByRole('dialog', { name: 'Welcome to Superfocus' });
  await expect(welcome).toBeVisible();
  await welcome.getByRole('button', { name: 'Start fresh', exact: true }).click();
  await welcome.getByRole('button', { name: 'Continue', exact: true }).click();
  await welcome.getByRole('button', { name: /I'll plan later/ }).click();
  await welcome.getByRole('button', { name: 'Skip tour', exact: true }).click();
  await expect(welcome).toBeHidden();

  const nav = page.getByRole('navigation', { name: 'Main' });
  await nav.getByRole('button', { name: 'Stats', exact: true }).click();
  const statsRegion = page.getByRole('region', { name: 'Stats', exact: true });
  await expect(statsRegion).toBeVisible();
  await expect(statsRegion.getByRole('heading', { name: 'No stats for this period yet' })).toBeVisible();
  await expect(statsRegion).toContainText(
    'Plan a season, add blocks or tasks, or start a focus session, and your stats will show up here.',
  );
  const periodGroup = statsRegion.getByRole('group', { name: 'Stats period' });
  await periodGroup.getByRole('button', { name: 'Today', exact: true }).click();
  await expect(page.getByTestId('stats-range')).toContainText('Today ·');
  await expect(statsRegion.getByRole('heading', { name: 'No stats for this period yet' })).toBeVisible();
  await periodGroup.getByRole('button', { name: 'Month', exact: true }).click();
  await expect(page.getByTestId('stats-range')).toContainText('This month ·');
  await periodGroup.getByRole('button', { name: 'Season', exact: true }).click();
  await expect(page.getByTestId('stats-range')).toHaveText('No active season');
  await expect(statsRegion.getByRole('heading', { name: 'No stats for this period yet' })).toBeVisible();

  await statsRegion.getByRole('button', { name: 'Plan your season', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Season', exact: true })).toBeVisible();
  await nav.getByRole('button', { name: 'Stats', exact: true }).click();
  await expect(statsRegion).toBeVisible();
  await statsRegion.getByRole('button', { name: 'Start a focus session', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Focus', exact: true })).toBeVisible();

  expect(errors).toEqual([]);
});
