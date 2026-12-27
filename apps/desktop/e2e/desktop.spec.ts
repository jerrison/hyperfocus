import { expect, test } from '@playwright/test';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { launchApp, type AppSession } from './helpers';

const desktopDir = process.cwd();
const require = createRequire(join(desktopDir, 'package.json'));
const electronPath = require('electron') as string;

let session: AppSession | undefined;

test.afterEach(async () => {
  if (session) {
    await session.close();
    await session.cleanup();
    session = undefined;
  }
});

function mainWindowVisible(app: AppSession['app']): Promise<boolean> {
  return app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find((window) => window.getTitle() === 'Superfocus');
    return win?.isVisible() ?? false;
  });
}

test('opens the route from a deep link argument', async () => {
  session = await launchApp({
    args: ['.', 'superfocus-desktop://open?to=/journal'],
    readySelector: '[aria-label="Journal"]',
  });
  await expect(session.page.getByRole('region', { name: 'Journal', exact: true })).toBeVisible();
});

test('a second instance focuses the main window and follows its deep link', async () => {
  session = await launchApp();
  const { app, page, userDataDir } = session;
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find((window) => window.getTitle() === 'Superfocus');
    win?.hide();
  });
  await expect.poll(() => mainWindowVisible(app)).toBe(false);

  const second = spawn(electronPath, ['.', 'superfocus-desktop://open?to=/coach'], {
    cwd: desktopDir,
    env: { ...process.env, SUPERFOCUS_USER_DATA_DIR: userDataDir },
    stdio: 'ignore',
  });
  const exitCode = await new Promise<number | null>((resolve) => {
    const timer = setTimeout(() => {
      second.kill();
      resolve(null);
    }, 20_000);
    second.on('exit', (code) => {
      clearTimeout(timer);
      resolve(code);
    });
  });
  expect(exitCode).toBe(0);
  await expect.poll(() => mainWindowVisible(app), { timeout: 10_000 }).toBe(true);
  await expect(page.getByRole('region', { name: 'Coach', exact: true })).toBeVisible();
});

test('a second instance with an incomplete deep link still shows the main window', async () => {
  session = await launchApp();
  const { app, userDataDir } = session;
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find((window) => window.getTitle() === 'Superfocus');
    win?.hide();
  });
  await expect.poll(() => mainWindowVisible(app)).toBe(false);

  const second = spawn(electronPath, ['.', 'superfocus-desktop://open'], {
    cwd: desktopDir,
    env: { ...process.env, SUPERFOCUS_USER_DATA_DIR: userDataDir },
    stdio: 'ignore',
  });
  const exitCode = await new Promise<number | null>((resolve) => {
    const timer = setTimeout(() => {
      second.kill();
      resolve(null);
    }, 20_000);
    second.on('exit', (code) => {
      clearTimeout(timer);
      resolve(code);
    });
  });
  expect(exitCode).toBe(0);
  await expect.poll(() => mainWindowVisible(app), { timeout: 10_000 }).toBe(true);
});

test('has no application menu on Windows', async () => {
  session = await launchApp();
  const menu = await session.app.evaluate(({ Menu }) =>
    Menu.getApplicationMenu() === null ? null : 'present',
  );
  if (process.platform === 'win32') expect(menu).toBeNull();
});
