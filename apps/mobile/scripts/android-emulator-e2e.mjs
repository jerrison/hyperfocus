import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const mobileDir = join(scriptDir, '..');
const repoDir = join(mobileDir, '..', '..');
const desktopDir = join(repoDir, 'apps', 'desktop');
const require = createRequire(join(desktopDir, 'package.json'));
const { chromium } = require('@playwright/test');

const PKG = 'me.superfocus.clone';
const ACTIVITY = `${PKG}/.MainActivity`;
const APK = resolve(process.env.APK_PATH ?? join(mobileDir, 'android/app/build/outputs/apk/debug/app-debug.apk'));
const OUT_DIR = resolve(process.env.OUT_DIR ?? join(repoDir, 'android-e2e-artifacts'));
const ANDROID_HOME = process.env.ANDROID_HOME ?? process.env.ANDROID_SDK_ROOT ?? '';
const ADB = process.env.ADB_PATH ?? (ANDROID_HOME ? join(ANDROID_HOME, 'platform-tools', 'adb') : 'adb');
const CDP_PORT = Number(process.env.CDP_PORT ?? 9222);

mkdirSync(OUT_DIR, { recursive: true });

function adb(...args) {
  return execFileSync(ADB, args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 }).trim();
}

function adbBuffer(...args) {
  return execFileSync(ADB, args, { maxBuffer: 64 * 1024 * 1024 });
}

function adbShell(command) {
  return execFileSync(ADB, ['shell', command], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 }).trim();
}

function shellQuote(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

function sleep(ms) {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
}

async function waitFor(label, fn, timeoutMs = 30_000, intervalMs = 500) {
  const started = Date.now();
  let lastError;
  while (Date.now() - started < timeoutMs) {
    try {
      const value = await fn();
      if (value) return value;
    } catch (error) {
      lastError = error;
    }
    await sleep(intervalMs);
  }
  throw new Error(`Timed out waiting for ${label}${lastError ? `: ${lastError.message}` : ''}`);
}

function screenshot(name) {
  const data = adbBuffer('exec-out', 'screencap', '-p');
  writeFileSync(join(OUT_DIR, name), data);
  console.log(`screenshot ${name}`);
}

function readPrefs() {
  try {
    return adb('shell', 'run-as', PKG, 'cat', 'shared_prefs/superfocus_native.xml');
  } catch {
    return '';
  }
}

function prefValue(xml, key) {
  const match = new RegExp(`<string name="${key}">([^<]*)</string>`).exec(xml);
  if (!match) return null;
  return match[1]
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function prefBoolean(xml, key) {
  return new RegExp(`<boolean name="${key}" value="true"`).test(xml);
}

function prefStringSet(xml, key) {
  const match = new RegExp(`<set name="${key}">([\\s\\S]*?)</set>`).exec(xml);
  if (!match) return [];
  return [...match[1].matchAll(/<string>([^<]*)<\/string>/g)].map((item) => item[1]);
}

function overlayShowing() {
  try {
    const dump = adb('shell', 'dumpsys', 'window', 'windows');
    return dump
      .split('Window #')
      .some(
        (block) =>
          block.includes(`${PKG}}`) &&
          block.includes('ty=APPLICATION_OVERLAY') &&
          block.includes('mViewVisibility=0x0')
      );
  } catch {
    return false;
  }
}

function appWindowAttrs() {
  try {
    const dump = adb('shell', 'dumpsys', 'window', 'windows');
    const block = dump
      .split('Window #')
      .find((part) => part.includes(`${PKG}/${PKG}.MainActivity`));
    return block ?? '';
  } catch {
    return '';
  }
}

function screenSize() {
  const size = adbShell('wm size');
  const match = /(\d+)x(\d+)/.exec(size);
  if (!match) return { width: 1080, height: 2400 };
  return { width: Number(match[1]), height: Number(match[2]) };
}

async function main() {
  console.log(`adb: ${ADB}`);
  console.log(`apk: ${APK}`);
  adb('wait-for-device');
  adb('install', '-r', APK);
  adb('shell', 'pm', 'clear', PKG);
  for (const permission of ['POST_NOTIFICATIONS', 'RECORD_AUDIO']) {
    try {
      adb('shell', 'pm', 'grant', PKG, `android.permission.${permission}`);
    } catch {
      // Older images may not know a runtime permission; the app handles the missing grant.
    }
  }
  try {
    adb('shell', 'appops', 'set', PKG, 'SCHEDULE_EXACT_ALARM', 'allow');
  } catch {
    // Exact alarms are optional; the scheduler falls back to an inexact alarm.
  }
  adb('shell', 'am', 'force-stop', PKG);
  adb('shell', 'am', 'start', '-W', '-n', ACTIVITY);
  const pid = await waitFor('app process', () => adb('shell', 'pidof', PKG), 20_000);
  await waitFor('webview devtools socket', () => adb('shell', 'cat', '/proc/net/unix').includes(`webview_devtools_remote_${pid}`), 20_000);
  adb('forward', `tcp:${CDP_PORT}`, `localabstract:webview_devtools_remote_${pid}`);

  const pageErrors = [];
  let browser;
  let page;
  const attach = async () => {
    adb('forward', `tcp:${CDP_PORT}`, `localabstract:webview_devtools_remote_${pid}`);
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${CDP_PORT}`, { noDefaults: true });
    const pages = browser.contexts().flatMap((context) => context.pages());
    if (pages.length === 0) throw new Error('No WebView page found over CDP');
    page = pages[0];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await page.waitForSelector('[data-testid="mobile-app"]', { timeout: 30_000 });
  };
  await attach();
  await page.waitForTimeout(800);
  screenshot('android-00-onboarding.png');

  await page.getByRole('button', { name: /Continue with sample data/ }).click();
  await page.getByLabel('Your name').fill('Android Tester');
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.getByRole('navigation', { name: 'Primary' }).waitFor({ timeout: 30_000 });
  await page.getByRole('region', { name: 'Calendar' }).waitFor();
  await page.waitForTimeout(600);
  screenshot('android-01-calendar.png');

  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Tasks', exact: true }).click();
  await page.getByRole('region', { name: 'My tasks' }).waitFor();
  await page.waitForTimeout(400);
  screenshot('android-02-tasks.png');
  await page.getByRole('button', { name: 'Configuring GitHub Copilot and Stripe tax settings', exact: true }).first().click();
  const taskDetail = page.getByTestId('task-detail-sheet');
  await taskDetail.waitFor();
  await taskDetail.getByRole('button', { name: 'Close', exact: true }).click();
  await taskDetail.waitFor({ state: 'hidden' });

  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Coach', exact: true }).click();
  await page.getByRole('region', { name: 'Coach' }).waitFor();
  await page.waitForTimeout(400);
  screenshot('android-03-coach.png');
  await page.getByRole('button', { name: "How's my week going?" }).click();
  await page.getByRole('list', { name: 'Conversation' }).waitFor();
  await page.waitForTimeout(600);
  screenshot('android-03b-coach-chat.png');

  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Journal', exact: true }).click();
  await page.getByRole('region', { name: 'Journal' }).waitFor();
  await page.waitForTimeout(400);
  screenshot('android-04-journal.png');
  await page.getByRole('button', { name: 'New journal entry' }).click();
  const composer = page.getByRole('dialog', { name: 'New entry' });
  await composer.waitFor();
  await composer.getByLabel('Journal entry body').fill('Android E2E journal note');
  await composer.getByRole('button', { name: 'Save entry' }).click();
  await composer.waitFor({ state: 'hidden' });
  await page.getByText('Android E2E journal note').waitFor();

  await page.getByRole('button', { name: 'Brain dump' }).click();
  const ocrDump = page.getByTestId('overlay-braindump');
  await ocrDump.waitFor();
  const ocrPng = await page.evaluate(() => {
    const canvas = globalThis.document.createElement('canvas');
    canvas.width = 900;
    canvas.height = 260;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#000000';
    ctx.font = 'bold 64px Helvetica, Arial, sans-serif';
    ctx.fillText('Call the plumber tomorrow', 30, 100);
    ctx.fillText('for 30m', 30, 200);
    return canvas.toDataURL('image/png');
  });
  await ocrDump.getByLabel('Brain dump screenshot').setInputFiles({
    name: 'ocr-note.png',
    mimeType: 'image/png',
    buffer: Buffer.from(ocrPng.split(',')[1] ?? '', 'base64'),
  });
  await waitFor(
    'OCR text added to brain dump',
    async () => {
      const value = await ocrDump.getByLabel('Brain dump text').inputValue();
      return /call the plumber/i.test(value) && /tomorrow/i.test(value);
    },
    45_000,
    1000
  );
  const ocrDrafts = ocrDump.getByRole('list', { name: 'Brain dump drafts' });
  await waitFor('OCR draft parsed', async () => (await ocrDrafts.getByRole('listitem').count()) === 1, 15_000);
  await waitFor('OCR highlights shown', async () => (await ocrDump.locator('[data-highlight-kind="date"]').count()) > 0, 10_000);
  const estimateChip = ocrDump.getByRole('button', { name: /^Draft estimate:/ }).first();
  await estimateChip.click();
  await ocrDump.getByRole('group', { name: 'Edit draft estimate' }).getByRole('button', { name: '1h', exact: true }).click();
  await ocrDump.getByRole('button', { name: 'Draft estimate: 1h' }).waitFor();
  await page.waitForTimeout(300);
  screenshot('android-04b-braindump-ocr.png');
  await ocrDump.getByRole('button', { name: 'Close brain dump' }).click();
  await ocrDump.waitFor({ state: 'hidden' });

  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Stats', exact: true }).click();
  await page.getByRole('region', { name: 'Stats' }).waitFor();
  await page.waitForTimeout(400);
  screenshot('android-05-stats.png');
  for (const period of ['Week', 'Month', 'Season', 'Today']) {
    await page.getByRole('group', { name: 'Stats period' }).getByRole('button', { name: period, exact: true }).click();
    await page.waitForTimeout(150);
  }

  await page.getByRole('button', { name: 'Open settings' }).click();
  let settings = page.getByTestId('overlay-settings');
  await settings.waitFor();
  await settings.getByRole('button', { name: 'Dark', exact: true }).click();
  await page.waitForTimeout(300);
  await waitFor('dark system bar icons', () => {
    const attrs = appWindowAttrs();
    return attrs && !attrs.includes('LIGHT_STATUS_BARS') && !attrs.includes('LIGHT_NAVIGATION_BARS');
  });
  screenshot('android-06-settings.png');
  await settings.getByRole('button', { name: 'Light', exact: true }).click();
  await waitFor('light system bar icons', () => {
    const attrs = appWindowAttrs();
    return attrs.includes('LIGHT_STATUS_BARS') && attrs.includes('LIGHT_NAVIGATION_BARS');
  });
  await settings.getByRole('button', { name: 'System', exact: true }).click();
  adbShell('cmd uimode night yes');
  await waitFor('system dark appearance follows OS', () => page.evaluate(() => globalThis.document.documentElement.classList.contains('dark')));
  await waitFor('dark system bar icons after OS change', () => {
    const attrs = appWindowAttrs();
    return attrs && !attrs.includes('LIGHT_STATUS_BARS') && !attrs.includes('LIGHT_NAVIGATION_BARS');
  });
  adbShell('cmd uimode night no');
  await waitFor('system light appearance follows OS', () => page.evaluate(() => !globalThis.document.documentElement.classList.contains('dark')));
  await waitFor('light system bar icons after OS change', () => {
    const attrs = appWindowAttrs();
    return attrs.includes('LIGHT_STATUS_BARS') && attrs.includes('LIGHT_NAVIGATION_BARS');
  });
  await settings.getByRole('button', { name: /Help & walkthrough/ }).click();
  const helpSheet = page.getByTestId('help-sheet');
  await helpSheet.waitFor();
  await helpSheet.getByRole('button', { name: 'Next' }).click();
  await helpSheet.getByRole('button', { name: 'Skip' }).click();
  await helpSheet.waitFor({ state: 'hidden' });
  await settings.getByRole('button', { name: 'Export JSON' }).click();
  await waitFor('export file written to Downloads', () => {
    try {
      return adbShell('ls /sdcard/Download/Superfocus').includes('superfocus-data-');
    } catch {
      return false;
    }
  }, 15_000);
  await settings.getByLabel('Reminder lead time').selectOption('0');
  await settings.getByRole('switch', { name: 'Hide block details in notifications' }).click();
  await settings.getByRole('switch', { name: 'Home-screen widgets' }).click();
  await waitFor('widgets disabled snapshot synced', () => prefValue(readPrefs(), 'widget_snapshot')?.includes('"enabled":false'));
  await settings.getByRole('switch', { name: 'Home-screen widgets' }).click();
  await waitFor('widgets enabled snapshot synced', () => prefValue(readPrefs(), 'widget_snapshot')?.includes('"enabled":true'));
  await settings.getByRole('button', { name: /App blocking/ }).click();

  let blocking = page.getByTestId('overlay-blocking');
  await blocking.waitFor();
  const firstApp = blocking.getByRole('checkbox').first();
  await firstApp.waitFor({ timeout: 20_000 });
  const appCount = await blocking.getByRole('checkbox').count();
  if (appCount < 1) throw new Error('Expected installed apps from the native package manager');
  const appLabel = await firstApp.getAttribute('aria-label');
  await blocking.getByRole('button', { name: 'Open Accessibility service settings' }).click();
  const accessibilityDisclosure = page.getByTestId('accessibility-disclosure');
  await accessibilityDisclosure.waitFor();
  await accessibilityDisclosure.getByRole('button', { name: 'Not now' }).click();
  await accessibilityDisclosure.waitFor({ state: 'hidden' });
  await blocking.getByRole('button', { name: 'Open Display over other apps settings' }).click();
  const overlayDisclosure = page.getByTestId('overlay-disclosure');
  await overlayDisclosure.waitFor();
  await overlayDisclosure.getByRole('button', { name: 'Not now' }).click();
  await overlayDisclosure.waitFor({ state: 'hidden' });
  await blocking.getByRole('switch', { name: 'Block distracting apps during focus' }).click();
  await blocking.getByRole('group', { name: 'Blocking mode' }).getByRole('button', { name: 'Allow only selected apps' }).click();
  await waitFor('blocking mode saved as allow', () => prefValue(readPrefs(), 'blocking_mode') === 'allow');
  await blocking.getByRole('group', { name: 'Blocking mode' }).getByRole('button', { name: 'Block selected apps' }).click();
  await waitFor('blocking mode saved as block', () => prefValue(readPrefs(), 'blocking_mode') === 'block');
  await firstApp.click();
  await waitFor('blocking config saved to native prefs', () => {
    const xml = readPrefs();
    return prefBoolean(xml, 'blocking_enabled') && prefStringSet(xml, 'blocking_packages').length === 1;
  });
  const blockedPackage = prefStringSet(readPrefs(), 'blocking_packages')[0];
  console.log(`blocking app: ${appLabel} (${blockedPackage})`);
  await page.waitForTimeout(300);
  screenshot('android-07-blocking.png');
  await blocking.getByRole('button', { name: 'Back' }).click();
  await settings.getByRole('button', { name: 'Close settings' }).click();
  await settings.waitFor({ state: 'hidden' });

  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Calendar', exact: true }).click();
  for (const view of ['Week', 'Month', 'Day']) {
    await page.getByRole('button', { name: 'Calendar view' }).click();
    await page.getByRole('menuitemradio', { name: view, exact: true }).click();
    await page.getByRole('region', { name: 'Calendar' }).waitFor();
  }
  await page.getByRole('button', { name: 'Quick add' }).click();
  const quickAdd = page.getByTestId('quick-add-sheet');
  await quickAdd.waitFor();
  adbShell('input keyevent 4');
  await quickAdd.waitFor({ state: 'hidden' });
  const resumed = adbShell('dumpsys activity activities | grep -E "mResumedActivity|topResumedActivity"');
  if (!resumed.includes(PKG)) {
    throw new Error('Back from quick add must not exit the app');
  }
  await page.getByRole('button', { name: 'Quick add' }).click();
  await quickAdd.waitFor();
  await quickAdd.getByLabel('Task title').fill('Android E2E task today 2pm for 1h #Inbox');
  const parsedChips = quickAdd.getByTestId('parsed-task-chips');
  await parsedChips.waitFor();
  const chipText = await parsedChips.innerText();
  if (!chipText.includes('Task: Android E2E task') || !chipText.includes('1h') || !chipText.includes('Goal: Inbox')) {
    throw new Error(`Quick add parsed chips missing expected values: ${chipText}`);
  }
  await quickAdd.getByRole('button', { name: 'Add task' }).click();
  await quickAdd.waitFor({ state: 'hidden' });
  await page.getByRole('button', { name: 'Android E2E task', exact: true }).first().waitFor();

  await page.getByRole('button', { name: /^lunch,/ }).first().click();
  await page.getByTestId('block-detail-sheet').getByRole('button', { name: 'Start focus' }).click();
  let focusOverlay = page.getByTestId('overlay-focus');
  await focusOverlay.getByRole('region', { name: 'Focus session' }).waitFor();
  await waitFor('focus config synced to native prefs', () => {
    const xml = readPrefs();
    return prefBoolean(xml, 'focus_active') && prefBoolean(xml, 'blocking_enabled');
  });
  await waitFor('ongoing focus timer notification posted', () => {
    const dump = adb('shell', 'dumpsys', 'notification', '--noredact');
    return dump.includes('focus_timer') && dump.includes('Focus in progress');
  }, 15_000);
  await waitFor('widget snapshot synced', () => {
    const xml = readPrefs();
    const snapshot = prefValue(xml, 'widget_snapshot');
    return snapshot && snapshot.includes('schedule') && snapshot.includes('progress') && snapshot.includes('habitGrid');
  });
  await waitFor('reminders synced', () => prefValue(readPrefs(), 'reminders_json') !== null);
  await page.locator('[data-sonner-toast]').first().waitFor({ state: 'hidden', timeout: 10_000 }).catch(() => {});
  await page.waitForTimeout(400);
  screenshot('android-08-focus.png');

  adbShell(`am start -n ${ACTIVITY} -a android.intent.action.VIEW -d superfocus://focus/pause`);
  adbShell(`am start -n ${ACTIVITY} -a android.intent.action.VIEW -d superfocus://focus//pause`);
  adbShell(`am start -n ${ACTIVITY} -a android.intent.action.VIEW -d superfocus://focus//end`);
  adbShell(`am start -n ${ACTIVITY} --es sf_action pauseFocus`);
  await sleep(600);
  if (!prefBoolean(readPrefs(), 'focus_active') || prefBoolean(readPrefs(), 'paused')) {
    throw new Error('External pause deep link or sf_action extra must not pause focus');
  }

  adbShell(
    `am start -n ${ACTIVITY} -a android.intent.action.SEND -t text/plain --es android.intent.extra.TEXT ${shellQuote('Shared from Android\nCall Mom on Sunday\nBrand guidelines tomorrow 2h')}`
  );
  const braindump = page.getByTestId('overlay-braindump');
  await braindump.waitFor({ timeout: 15_000 });
  await waitFor('shared text in brain dump', async () => (await braindump.getByLabel('Brain dump text').inputValue()).includes('Shared from Android'));
  await braindump.getByRole('list', { name: 'Brain dump drafts' }).waitFor();
  await waitFor('shared text parsed into three drafts', async () => (await braindump.getByRole('list', { name: 'Brain dump drafts' }).getByRole('listitem').count()) === 3);
  await page.locator('[data-sonner-toast]').first().waitFor({ state: 'hidden', timeout: 10_000 }).catch(() => {});
  await page.waitForTimeout(300);
  screenshot('android-09-braindump.png');
  await braindump.getByRole('button', { name: 'Close brain dump' }).click();
  await braindump.waitFor({ state: 'hidden' });

  adbShell(`am start -n ${ACTIVITY} -a android.intent.action.VIEW -d superfocus://stats`);
  await page.getByRole('region', { name: 'Stats' }).waitFor({ timeout: 15_000 });
  await page.waitForTimeout(300);

  adbShell(`am start -n ${ACTIVITY} -a android.intent.action.VIEW -d superfocus://quick-add`);
  await quickAdd.waitFor({ timeout: 15_000 });
  adbShell('input keyevent 4');
  await quickAdd.waitFor({ state: 'hidden' });

  const deviceSeconds = Number(adbShell('date +%s'));
  let reminderEpoch = (Math.floor(deviceSeconds / 60) + 1) * 60;
  if (reminderEpoch - deviceSeconds < 15) reminderEpoch += 60;
  const reminderTime = adbShell(`date -d @${reminderEpoch} +%H:%M`);
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Calendar', exact: true }).click();
  await page.getByRole('button', { name: 'Quick add' }).click();
  await quickAdd.getByRole('button', { name: 'Block', exact: true }).click();
  await quickAdd.getByLabel('Block title').fill('Reminder E2E');
  await quickAdd.getByLabel('Block start').fill(reminderTime);
  await quickAdd.getByRole('button', { name: 'Add block' }).click();
  await quickAdd.waitFor({ state: 'hidden' });
  await waitFor('reminder scheduled in native prefs', () => prefValue(readPrefs(), 'reminders_json')?.includes('Reminder E2E'), 15_000);
  await waitFor('reminder notification posted', () => adb('shell', 'dumpsys', 'notification', '--noredact').includes('Reminder E2E'), 120_000, 1000);
  const reminderDump = adb('shell', 'dumpsys', 'notification', '--noredact');
  for (const action of ['Start focus', 'Snooze 5 min', 'Dismiss']) {
    if (!reminderDump.includes(action)) throw new Error(`Reminder notification missing action: ${action}`);
  }
  adb('shell', 'cmd', 'statusbar', 'expand-notifications');
  await sleep(1200);
  screenshot('android-10-notification.png');
  adb('shell', 'cmd', 'statusbar', 'collapse');
  await sleep(500);

  const widgets = adb('shell', 'dumpsys', 'appwidget');
  for (const provider of ['ScheduleWidgetProvider', 'ProgressWidgetProvider', 'HabitWidgetProvider', 'HabitGridWidgetProvider']) {
    if (!widgets.includes(provider)) throw new Error(`Widget provider not registered: ${provider}`);
  }
  console.log('widget providers registered: 4');

  adb('shell', 'settings', 'put', 'secure', 'enabled_accessibility_services', `${PKG}/${PKG}.SuperfocusAccessibilityService`);
  adb('shell', 'settings', 'put', 'secure', 'accessibility_enabled', '1');
  adb('shell', 'appops', 'set', PKG, 'SYSTEM_ALERT_WINDOW', 'allow');
  await sleep(1500);
  const rebind = () => {
    settings = page.getByTestId('overlay-settings');
    blocking = page.getByTestId('overlay-blocking');
    focusOverlay = page.getByTestId('overlay-focus');
  };
  if (page.isClosed()) {
    await attach();
    rebind();
  }
  try {
    await page.getByRole('button', { name: 'Open settings' }).click({ timeout: 5000 });
  } catch {
    await attach();
    rebind();
    await page.getByRole('button', { name: 'Open settings' }).click();
  }
  await settings.waitFor();
  await settings.getByRole('button', { name: /App blocking/ }).click();
  await blocking.waitFor();
  await waitFor('accessibility and overlay permissions detected', async () => {
    const text = await blocking.innerText();
    return text.includes('Accessibility service') && text.includes('On');
  });
  await blocking.getByRole('button', { name: 'Back' }).click();
  await settings.getByRole('button', { name: 'Close settings' }).click();
  await settings.waitFor({ state: 'hidden' });

  const resolvedActivity = adbShell(`cmd package resolve-activity --brief -c android.intent.category.LAUNCHER ${blockedPackage}`)
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.includes('/'))
    .pop();
  if (!resolvedActivity) throw new Error(`Could not resolve a launcher activity for ${blockedPackage}`);
  adbShell(`am start -n ${resolvedActivity}`);
  await waitFor('blocking overlay shown over blocked app', () => overlayShowing(), 15_000);
  await sleep(500);
  adbShell('input keyevent 4');
  await sleep(500);
  if (!overlayShowing()) throw new Error('Back must not dismiss the blocking overlay while focus is active');
  screenshot('android-11-block-overlay.png');

  const { width, height } = screenSize();
  let paused = false;
  for (let attempt = 0; attempt < 3 && !paused; attempt += 1) {
    if (!overlayShowing()) {
      await sleep(500);
      continue;
    }
    adbShell(`input tap ${Math.round(width / 2)} ${Math.round(height * 0.52)}`);
    try {
      await waitFor('focus paused in native prefs', () => prefBoolean(readPrefs(), 'paused'), 5000);
      paused = true;
    } catch {
      // Retry if the overlay was mid-transition when the tap landed.
    }
  }
  if (!paused) throw new Error('Pause tap did not pause focus');
  await waitFor('overlay hidden after pause', () => !overlayShowing(), 15_000);
  await focusOverlay.getByRole('button', { name: 'Resume' }).waitFor({ timeout: 15_000 });
  await page.waitForTimeout(400);
  screenshot('android-12-paused.png');

  await focusOverlay.getByRole('button', { name: 'Resume' }).click();
  await waitFor('focus resumed in native prefs', () => !prefBoolean(readPrefs(), 'paused'), 15_000);
  await focusOverlay.getByRole('button', { name: 'Complete', exact: true }).click();
  const summary = page.getByRole('dialog', { name: 'Focus session complete' });
  await summary.waitFor({ timeout: 15_000 });
  await summary.getByRole('button', { name: 'Close' }).click();
  await summary.waitFor({ state: 'hidden' });
  await waitFor('focus ended in native prefs', () => !prefBoolean(readPrefs(), 'focus_active'), 15_000);
  await waitFor('ongoing focus timer notification cleared', () => !adb('shell', 'dumpsys', 'notification', '--noredact').includes('Focus in progress'), 15_000);
  await focusOverlay.getByRole('button', { name: 'Back', exact: true }).click();
  await focusOverlay.waitFor({ state: 'hidden' });

  if (pageErrors.length > 0) throw new Error(`WebView page errors: ${pageErrors.join(' | ')}`);
  await browser.close();
  console.log('Android emulator E2E passed.');
}

main().catch((error) => {
  console.error(error);
  try {
    screenshot('android-failure.png');
  } catch {
    // Ignore screenshot failures while reporting the original error.
  }
  process.exit(1);
});
