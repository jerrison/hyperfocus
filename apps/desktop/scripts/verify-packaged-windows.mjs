/* global window, document */
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const desktopDir = dirname(scriptDir);
const require = createRequire(join(desktopDir, 'package.json'));
const { _electron: electron } = require('@playwright/test');

const outDir = process.env['SUPERFOCUS_VERIFY_DIR'] ?? join(desktopDir, 'test-results', 'packaged');
const exePath = process.env['SUPERFOCUS_PACKAGED_EXE'] ?? join(desktopDir, 'release', 'win-unpacked', 'Superfocus Clone.exe');
const resourcesDir = join(dirname(exePath), 'resources');
const helperPath = join(resourcesDir, 'sffocuswatch.exe');
const trayIconPath = join(resourcesDir, 'tray-win.ico');
const windowIconPath = join(resourcesDir, 'icon.ico');

if (process.platform !== 'win32') {
  console.log('[verify-packaged] skipping: only runs on Windows');
  process.exit(0);
}
if (!existsSync(exePath)) {
  console.error(`[verify-packaged] packaged app not found at ${exePath}`);
  process.exit(1);
}

await mkdir(outDir, { recursive: true });
const userDataDir = await mkdtemp(join(tmpdir(), 'superfocus-packaged-'));
const defaultDataDir = join(process.env['APPDATA'] ?? '', 'superfocus-clone');
const defaultExistedBefore = existsSync(defaultDataDir);

const helperVersion = execFileSync(helperPath, ['--version'], { encoding: 'utf8' }).trim();
const helperDryRun = JSON.parse(
  execFileSync(helperPath, ['shield', '--apps', 'slack.exe', '--dry-run'], { encoding: 'utf8' }),
);

const app = await electron.launch({
  executablePath: exePath,
  args: [],
  env: {
    ...process.env,
    SUPERFOCUS_USER_DATA_DIR: userDataDir,
    SUPERFOCUS_BUDGET_TICK_MS: '200',
    SUPERFOCUS_BUDGET_IDLE_SECONDS: '999999',
    SUPERFOCUS_BLOCKING_TICK_MS: '200',
  },
});

let report;
try {
  const page = await app.firstWindow();
  await page.waitForSelector('[aria-label="Calendar"]');
  await page.waitForFunction(() => !document.body.innerText.includes('Loading…'));
  const welcome = page.getByRole('dialog', { name: 'Welcome to Superfocus' });
  await welcome.waitFor({ state: 'visible', timeout: 3000 }).catch(() => undefined);
  if (await welcome.isVisible().catch(() => false)) {
    await welcome.getByRole('button', { name: 'Continue with sample data', exact: true }).click();
    await welcome.getByRole('button', { name: 'Continue', exact: true }).click();
    await welcome.getByRole('button', { name: /I'll plan later/ }).click();
    await welcome.getByRole('button', { name: 'Skip tour', exact: true }).click();
    await welcome.waitFor({ state: 'hidden' });
  }
  await page.waitForTimeout(1500);
  await app.evaluate(({ BrowserWindow }) => {
    const win =
      BrowserWindow.getAllWindows().find((window) => window.getTitle() === 'Superfocus') ??
      BrowserWindow.getAllWindows()[0];
    win?.setBounds({ x: 20, y: 20, width: 1280, height: 1000 });
  });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: 1280,
    height: 1000,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await page.waitForFunction(() => window.innerWidth === 1280 && window.innerHeight === 1000);
  await page.waitForTimeout(800);
  await page.screenshot({ path: join(outDir, 'packaged-day.png') });

  const appFacts = await app.evaluate(({ app: electronApp, Menu }) => ({
    isPackaged: electronApp.isPackaged,
    name: electronApp.getName(),
    version: electronApp.getVersion(),
    appPath: electronApp.getAppPath(),
    resourcesPath: process.resourcesPath,
    applicationMenu: Menu.getApplicationMenu() === null ? null : 'present',
    platform: process.platform,
  }));
  const appInfo = await page.evaluate(() => window.superfocus.getAppInfo());
  const blockingStatus = await page.evaluate(() => window.superfocus.blocking.getStatus());
  const tray = await page.evaluate(() => window.superfocus.getTrayState());
  const store = JSON.parse(await readFile(join(userDataDir, 'store.json'), 'utf8'));
  const counts = Object.fromEntries(
    Object.entries(store.collections ?? {}).map(([key, value]) => [key, Object.keys(value).length]),
  );
  report = {
    exePath,
    helperPath,
    helperInResources: existsSync(helperPath),
    trayIconPath,
    trayIconInResources: existsSync(trayIconPath),
    windowIconPath,
    windowIconInResources: existsSync(windowIconPath),
    helperVersion,
    helperDryRun,
    appFacts,
    appInfo,
    blockingStatus,
    tray: {
      title: tray.title,
      tooltip: tray.tooltip,
      widgetVisible: tray.widgetVisible,
      shortcutsRegistered: tray.shortcutsRegistered,
    },
    storeCounts: counts,
    defaultDataDir,
    defaultExistedBefore,
    defaultExistedAfter: existsSync(defaultDataDir),
  };
} finally {
  await app.close();
  await rm(userDataDir, { recursive: true, force: true });
}

await writeFile(join(outDir, 'packaged-verification.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));

const failures = [];
if (!report.appFacts.isPackaged) failures.push('app.isPackaged is false');
if (report.appFacts.platform !== 'win32') failures.push(`platform is ${report.appFacts.platform}`);
if (report.appFacts.applicationMenu !== null) failures.push('application menu is present on Windows');
if (!report.helperInResources) failures.push('sffocuswatch.exe is missing from resources');
if (!report.trayIconInResources) failures.push('tray-win.ico is missing from resources');
if (!report.windowIconInResources) failures.push('icon.ico is missing from resources');
if (!report.helperVersion.startsWith('sffocuswatch ')) failures.push(`unexpected helper version ${report.helperVersion}`);
if (!report.blockingStatus.helperAvailable) failures.push('blocking helper is not available');
if (!String(report.blockingStatus.helperPath ?? '').toLowerCase().endsWith('sffocuswatch.exe')) {
  failures.push(`helper path is ${report.blockingStatus.helperPath}`);
}
if (report.appInfo.platform !== 'win32') failures.push(`appInfo.platform is ${report.appInfo.platform}`);
if (report.appInfo.screenPermission !== 'granted' || report.appInfo.accessibilityPermission !== true) {
  failures.push('Windows permissions should report granted');
}
for (const action of ['askCoach', 'newJournalEntry', 'newTask', 'showMain', 'toggleWidget']) {
  if (!(action in report.appInfo.shortcutsRegistered)) failures.push(`shortcut ${action} missing`);
}
if (report.defaultExistedBefore || report.defaultExistedAfter) failures.push('default userData directory was touched');
if ((report.storeCounts.tasks ?? 0) < 1 || (report.storeCounts.blocks ?? 0) < 1) failures.push('store was not seeded');
if (failures.length > 0) {
  console.error('[verify-packaged] FAILED:\n- ' + failures.join('\n- '));
  process.exit(1);
}
console.log('[verify-packaged] packaged Windows app verified');
