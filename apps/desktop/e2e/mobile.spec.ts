import { chromium, expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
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

interface MobileHarness {
  page: Page;
  context: BrowserContext;
  browser: Browser;
  server: Server;
  errors: string[];
}

let harness: MobileHarness | undefined;

test.afterEach(async () => {
  if (!harness) return;
  await harness.context.close();
  await harness.browser.close();
  await new Promise<void>((resolve) => harness?.server.close(() => resolve()));
  harness = undefined;
});

async function openMobileApp(options: { onboarding?: boolean; now?: Date; platform?: 'android' | 'ios' } = {}): Promise<MobileHarness> {
  const started = await startWebServer();
  const browser = await chromium.launch();
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  await page.addInitScript((platform) => {
    const calls: { name: string; arg?: unknown }[] = [];
    (window as unknown as { __nativeCalls: typeof calls }).__nativeCalls = calls;
    const listeners = new Map<string, Set<(data: unknown) => void>>();
    let launchIntent: unknown = null;
    const status = {
      accessibility: true,
      overlay: true,
      notifications: true,
      exactAlarm: true,
      microphone: true,
      camera: true,
      batteryUnrestricted: false,
      screenTime: false,
      screenTimeAvailable: platform === 'ios',
    };
    const emit = (event: string, data: unknown) => {
      for (const listener of listeners.get(event) ?? []) listener(data);
    };
    const plugin = {
      getStatus: async () => status,
      openSettings: async (arg: unknown) => {
        calls.push({ name: 'openSettings', arg });
      },
      requestPermissions: async (arg: unknown) => {
        calls.push({ name: 'requestPermissions', arg });
        if ((arg as { screenTime?: boolean } | undefined)?.screenTime && status.screenTimeAvailable) {
          status.screenTime = true;
        }
        return status;
      },
      getInstalledApps: async () => [
        { packageName: 'com.instagram.android', label: 'Instagram' },
        { packageName: 'com.google.android.youtube', label: 'YouTube' },
        { packageName: 'com.reddit.frontpage', label: 'Reddit' },
      ],
      getBlockingSelection: async () => ({
        apps: 0,
        categories: 0,
        webDomains: 0,
        available: status.screenTimeAvailable,
        authorized: status.screenTime,
      }),
      presentAppPicker: async () => {
        calls.push({ name: 'presentAppPicker' });
        return { apps: 2, categories: 1, webDomains: 0, available: true, authorized: true };
      },
      clearBlockingSelection: async () => {
        calls.push({ name: 'clearBlockingSelection' });
      },
      setBlockingConfig: async (arg: unknown) => {
        calls.push({ name: 'setBlockingConfig', arg });
      },
      updateWidgets: async (arg: unknown) => {
        calls.push({ name: 'updateWidgets', arg });
      },
      updateLiveActivity: async (arg: unknown) => {
        calls.push({ name: 'updateLiveActivity', arg });
      },
      scheduleReminders: async (arg: unknown) => {
        calls.push({ name: 'scheduleReminders', arg });
      },
      scheduleReportNotifications: async (arg: unknown) => {
        calls.push({ name: 'scheduleReportNotifications', arg });
      },
      getLaunchIntent: async () => {
        const intent = launchIntent;
        launchIntent = null;
        return intent;
      },
      vibrate: async () => undefined,
      exitApp: async () => {
        calls.push({ name: 'exitApp' });
      },
      getAppInfo: async () => ({ versionName: '1.2.3', versionCode: 42 }),
      setSystemBars: async (arg: unknown) => {
        calls.push({ name: 'setSystemBars', arg });
      },
      saveExportFile: async (arg: { fileName: string; content: string }) => {
        calls.push({ name: 'saveExportFile', arg });
        return { path: `Downloads/Superfocus/${arg.fileName}` };
      },
      recognizeText: async (arg: { dataUrl: string }) => {
        calls.push({ name: 'recognizeText', arg });
        const scope = window as unknown as { __ocrText?: string; __ocrAvailable?: boolean; __ocrFail?: boolean };
        if (scope.__ocrFail) throw new Error('OCR failed');
        return { text: scope.__ocrText ?? '', available: scope.__ocrAvailable ?? true };
      },
      speechAvailable: async () => ({ available: true }),
      startSpeech: async () => {
        calls.push({ name: 'startSpeech' });
        window.setTimeout(() => {
          const text = (window as unknown as { __speechText?: string }).__speechText ?? 'Call the dentist tomorrow';
          emit('speechResult', { text, isFinal: true });
          emit('speechEnd', {});
        }, 80);
      },
      stopSpeech: async () => {
        calls.push({ name: 'stopSpeech' });
      },
      addListener: async (event: string, listener: (data: unknown) => void) => {
        const set = listeners.get(event) ?? new Set();
        set.add(listener);
        listeners.set(event, set);
        return {
          remove: async () => {
            set.delete(listener);
          },
        };
      },
    };
    (window as unknown as { Capacitor: unknown }).Capacitor = {
      getPlatform: () => platform,
      isNativePlatform: () => true,
      Plugins: { SuperfocusNative: plugin },
    };
    (window as unknown as { __pushNativeIntent: (intent: unknown) => void }).__pushNativeIntent = (intent) => {
      launchIntent = intent;
      emit('intent', {});
    };
    (window as unknown as { __emitNative: (event: string, data: unknown) => void }).__emitNative = (event, data) => {
      emit(event, data);
    };
    (window as unknown as { __nativeStatus: typeof status }).__nativeStatus = status;
    class FakeMediaRecorder {
      static isTypeSupported = () => true;
      mimeType: string;
      state = 'inactive';
      ondataavailable: ((event: { data: Blob }) => void) | null = null;
      onstop: (() => void) | null = null;
      constructor(_stream: unknown, options?: { mimeType?: string }) {
        this.mimeType = options?.mimeType ?? 'audio/webm';
      }
      start() {
        this.state = 'recording';
      }
      stop() {
        this.state = 'inactive';
        this.ondataavailable?.({ data: new Blob(['voice-bytes'], { type: this.mimeType }) });
        this.onstop?.();
      }
    }
    (window as unknown as { MediaRecorder: unknown }).MediaRecorder = FakeMediaRecorder;
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: async () => ({ getTracks: () => [{ stop: () => undefined }] }),
      },
    });
  }, options.platform ?? 'android');
  if (options.now) await page.clock.setFixedTime(options.now);
  await page.goto(started.url);
  await page.waitForSelector('[data-testid="mobile-app"]');
  if (options.onboarding !== false) {
    await page.getByRole('button', { name: /Continue with sample data/ }).click();
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    await expect(page.getByRole('navigation', { name: 'Primary' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Calendar' })).toBeVisible();
  }
  harness = { page, context, browser, server: started.server, errors };
  return harness;
}

async function openTab(page: Page, name: 'Calendar' | 'Tasks' | 'Coach' | 'Journal' | 'Stats'): Promise<void> {
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name, exact: true }).click();
}

async function nativeCalls(page: Page, name: string): Promise<{ name: string; arg?: unknown }[]> {
  return page.evaluate((callName) => {
    const calls = (window as unknown as { __nativeCalls: { name: string; arg?: unknown }[] }).__nativeCalls;
    return calls.filter((call) => call.name === callName);
  }, name);
}

test('mobile companion: onboarding, calendar views, quick add, block focus and persistence', async () => {
  const { page, errors } = await openMobileApp({ onboarding: false });

  await expect(page.getByRole('heading', { name: 'Make the most of your time.' })).toBeVisible();
  await page.getByRole('button', { name: /Continue with sample data/ }).click();
  await page.getByLabel('Your name').fill('Mobile Tester');
  await page.getByRole('button', { name: 'Continue', exact: true }).click();

  const nav = page.getByRole('navigation', { name: 'Primary' });
  await expect(nav).toBeVisible();
  for (const label of ['Calendar', 'Tasks', 'Coach', 'Journal', 'Stats']) {
    await expect(nav.getByRole('button', { name: label, exact: true })).toBeVisible();
  }
  await expect(page.getByRole('region', { name: 'Calendar' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open settings' })).toHaveText('MT');

  const viewButton = page.getByRole('button', { name: 'Calendar view' });
  await viewButton.click();
  await page.getByRole('menuitemradio', { name: '3 Days', exact: true }).click();
  await expect(viewButton).toContainText('3 Days');
  await viewButton.click();
  await page.getByRole('menuitemradio', { name: 'Week', exact: true }).click();
  await expect(viewButton).toContainText('Week');
  await viewButton.click();
  await page.getByRole('menuitemradio', { name: 'Month', exact: true }).click();
  await expect(viewButton).toContainText('Month');
  await viewButton.click();
  await page.getByRole('menuitemradio', { name: 'Day', exact: true }).click();
  await expect(viewButton).toContainText('Day');

  await page.getByRole('button', { name: 'Quick add' }).click();
  const quickAdd = page.getByTestId('quick-add-sheet');
  await expect(quickAdd).toBeVisible();
  await quickAdd.getByLabel('Task title').fill('Mobile E2E task');
  await quickAdd.getByRole('button', { name: 'Add task' }).click();
  await expect(quickAdd).toBeHidden();
  await expect(page.getByRole('button', { name: 'Mobile E2E task', exact: true }).first()).toBeVisible();

  await page.getByRole('button', { name: 'Quick add' }).click();
  await quickAdd.getByRole('button', { name: 'Block', exact: true }).click();
  await quickAdd.getByLabel('Block title').fill('Deep work E2E');
  await quickAdd.getByLabel('Block start').fill('09:00');
  await quickAdd.getByRole('button', { name: 'Add block' }).click();
  await expect(quickAdd).toBeHidden();
  await expect(page.getByRole('button', { name: /^Deep work E2E,/ }).first()).toBeVisible();

  await page.getByRole('button', { name: 'Quick add' }).click();
  await quickAdd.getByRole('button', { name: 'Journal note', exact: true }).click();
  await quickAdd.getByLabel('Journal note').fill('Quick note from E2E');
  await quickAdd.getByRole('button', { name: 'Save journal note' }).click();
  await expect(quickAdd).toBeHidden();

  await page.getByRole('button', { name: /^lunch,/ }).first().click();
  const blockSheet = page.getByTestId('block-detail-sheet');
  await expect(blockSheet).toBeVisible();
  await blockSheet.getByRole('button', { name: 'Start focus' }).click();
  const focusOverlay = page.getByTestId('overlay-focus');
  await expect(focusOverlay).toBeVisible();
  await expect(focusOverlay.getByRole('region', { name: 'Focus session' })).toBeVisible();
  await expect(focusOverlay.getByLabel('Focus clock')).toBeVisible();
  await focusOverlay.getByRole('button', { name: 'Pause' }).click();
  await expect(focusOverlay.getByRole('button', { name: 'Resume' })).toBeVisible();
  await focusOverlay.getByRole('button', { name: 'Resume' }).click();
  await expect(focusOverlay.getByRole('button', { name: 'Pause' })).toBeVisible();
  await focusOverlay.getByRole('button', { name: 'Complete', exact: true }).click();
  const summary = page.getByRole('dialog', { name: 'Focus session complete' });
  await expect(summary).toBeVisible();
  await summary.getByRole('button', { name: 'Close' }).click();
  await expect(summary).toBeHidden();
  await focusOverlay.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(focusOverlay).toBeHidden();

  await page.reload();
  await page.waitForSelector('[data-testid="mobile-app"]');
  await expect(page.getByRole('heading', { name: 'Make the most of your time.' })).toBeHidden();
  await expect(page.getByRole('region', { name: 'Calendar' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Mobile E2E task', exact: true }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: /^Deep work E2E,/ }).first()).toBeVisible();
  await openTab(page, 'Journal');
  await expect(page.getByText('Quick note from E2E')).toBeVisible();

  expect(errors).toEqual([]);
});

test('mobile companion: tasks, coach, journal attachments, brain dump, share intent and stats', async () => {
  const { page, errors } = await openMobileApp();

  await openTab(page, 'Tasks');
  await expect(page.getByRole('region', { name: 'My tasks' })).toBeVisible();
  await page.getByRole('button', { name: 'New task' }).click();
  await page.getByLabel('New task title').fill('Task from E2E');
  await page.getByLabel('New task title').press('Enter');
  await expect(page.getByRole('button', { name: 'Task from E2E', exact: true }).first()).toBeVisible();

  await page.getByRole('button', { name: 'Task from E2E', exact: true }).first().click();
  const taskSheet = page.getByTestId('task-detail-sheet');
  await expect(taskSheet).toBeVisible();
  await taskSheet.getByLabel('Task title').fill('Task from E2E edited');
  await taskSheet.getByLabel('Task title').blur();
  await taskSheet.getByLabel('New subtask').fill('Subtask from E2E');
  await taskSheet.getByRole('button', { name: 'Add subtask' }).click();
  await expect(taskSheet.getByText('Subtask from E2E')).toBeVisible();
  await taskSheet.getByRole('button', { name: 'Start focus' }).click();
  const focusOverlay = page.getByTestId('overlay-focus');
  await expect(focusOverlay.getByRole('region', { name: 'Focus session' })).toBeVisible();
  await focusOverlay.getByRole('button', { name: 'Complete', exact: true }).click();
  const summary = page.getByRole('dialog', { name: 'Focus session complete' });
  await summary.getByRole('button', { name: 'Close' }).click();
  await focusOverlay.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(focusOverlay).toBeHidden();

  await page.getByRole('button', { name: 'Complete Task from E2E edited' }).first().click();
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Task from E2E edited', exact: true }).first()).toBeVisible();

  await openTab(page, 'Coach');
  await expect(page.getByRole('region', { name: 'Coach' })).toBeVisible();
  await page.getByRole('button', { name: "How's my week going?" }).click();
  const conversation = page.getByRole('list', { name: 'Conversation' });
  await expect(conversation).toContainText('this week');
  await page.evaluate(() => {
    (window as unknown as { __speechText?: string }).__speechText = 'What should I do first?';
  });
  await page.getByRole('button', { name: 'Voice input' }).click();
  await expect(page.getByLabel('Talk to your coach')).toHaveValue('What should I do first?');
  await page.getByRole('button', { name: 'Send message' }).click();
  await expect(conversation).toContainText(/Start with|Nothing is scheduled/);

  await openTab(page, 'Journal');
  await expect(page.getByRole('region', { name: 'Journal' })).toBeVisible();
  await page.getByRole('button', { name: 'New journal entry' }).click();
  const composer = page.getByRole('dialog', { name: 'New entry' });
  await expect(composer).toBeVisible();
  await composer.getByLabel('Journal entry body').fill('E2E journal entry');
  await composer.getByLabel('Add photo').setInputFiles({
    name: 'walk.png',
    mimeType: 'image/png',
    buffer: Buffer.from('fake-image-bytes'),
  });
  await expect(composer.getByAltText('walk.png')).toBeVisible();
  await composer.getByRole('button', { name: 'Voice note' }).click();
  await composer.getByRole('button', { name: /^Stop / }).click();
  await expect(composer.getByText(/Voice note ·/)).toBeVisible();
  await page.evaluate(() => {
    (window as unknown as { __speechText?: string }).__speechText = 'Dictated sentence';
  });
  await composer.getByRole('button', { name: 'Dictate' }).click();
  await expect(composer.getByLabel('Journal entry body')).toHaveValue(/Dictated sentence/);
  await composer.getByRole('button', { name: 'Save entry' }).click();
  await expect(composer).toBeHidden();
  await expect(page.getByText('E2E journal entry')).toBeVisible();
  await expect(page.getByAltText('walk.png')).toBeVisible();

  await openTab(page, 'Calendar');
  await page.getByRole('button', { name: 'Quick add' }).click();
  await page.getByTestId('quick-add-sheet').getByRole('button', { name: 'Brain dump instead' }).click();
  const braindump = page.getByTestId('overlay-braindump');
  await expect(braindump).toBeVisible();
  await braindump.getByLabel('Brain dump text').fill('two hours on the launch checklist tomorrow morning\ncall the bank on Friday');
  const drafts = braindump.getByRole('list', { name: 'Brain dump drafts' });
  await expect(drafts.getByRole('listitem')).toHaveCount(2);
  const highlights = braindump.getByTestId('brain-dump-highlights');
  await expect(highlights.locator('[data-highlight-kind="date"]').first()).toContainText('tomorrow');
  await expect(highlights.locator('[data-highlight-kind="title"]').first()).toContainText('launch checklist');
  await expect(braindump.getByRole('button', { name: /^Draft goal:/ }).first()).toBeVisible();
  await expect(braindump.getByRole('button', { name: 'Draft estimate: None' }).first()).toBeVisible();
  await braindump.getByRole('button', { name: 'Draft estimate: None' }).first().click();
  const estimateGroup = braindump.getByRole('group', { name: 'Edit draft estimate' });
  await estimateGroup.getByRole('button', { name: '30m', exact: true }).click();
  await expect(braindump.getByRole('button', { name: 'Draft estimate: 30m' }).first()).toBeVisible();
  await braindump.getByRole('button', { name: /^Add 2 tasks$/ }).click();
  await expect(braindump).toBeHidden();
  await openTab(page, 'Tasks');
  await expect(page.getByRole('button', { name: /launch checklist/i }).first()).toBeVisible();

  await page.evaluate(() => {
    (window as unknown as { __pushNativeIntent: (intent: unknown) => void }).__pushNativeIntent({
      action: 'share',
      text: 'Shared from another app\nSecond shared line',
    });
  });
  const sharedDump = page.getByTestId('overlay-braindump');
  await expect(sharedDump).toBeVisible();
  await expect(sharedDump.getByLabel('Brain dump text')).toHaveValue(/Shared from another app/);
  await sharedDump.getByRole('button', { name: 'Close brain dump' }).click();
  await expect(sharedDump).toBeHidden();

  await openTab(page, 'Calendar');
  await page.evaluate(() => {
    (window as unknown as { __ocrText?: string }).__ocrText = 'Call the plumber tomorrow for 30m';
  });
  await page.getByRole('button', { name: 'Quick add' }).click();
  await page.getByTestId('quick-add-sheet').getByRole('button', { name: 'Brain dump instead' }).click();
  const ocrDump = page.getByTestId('overlay-braindump');
  await expect(ocrDump).toBeVisible();
  await ocrDump.getByLabel('Brain dump screenshot').setInputFiles({
    name: 'screenshot.png',
    mimeType: 'image/png',
    buffer: Buffer.from('fake-image-bytes'),
  });
  await expect(ocrDump.getByText('Text added from the image. Edit it above before adding tasks.')).toBeVisible();
  await expect(ocrDump.getByLabel('Brain dump text')).toHaveValue('Call the plumber tomorrow for 30m');
  await expect(ocrDump.getByAltText('screenshot.png')).toBeVisible();
  const ocrDrafts = ocrDump.getByRole('list', { name: 'Brain dump drafts' });
  await expect(ocrDrafts.getByRole('listitem')).toHaveCount(1);
  const ocrHighlights = ocrDump.getByTestId('brain-dump-highlights');
  await expect(ocrHighlights.locator('[data-highlight-kind="title"]')).toContainText('Call the plumber');
  await expect(ocrHighlights.locator('[data-highlight-kind="date"]')).toContainText('tomorrow');
  await expect(ocrHighlights.locator('[data-highlight-kind="duration"]')).toContainText('for 30m');
  await ocrDump.getByRole('button', { name: 'Draft deadline: Tomorrow' }).click();
  await ocrDump.getByRole('group', { name: 'Edit draft deadline' }).getByRole('button', { name: 'Today' }).click();
  await expect(ocrDump.getByRole('button', { name: 'Draft deadline: Today' })).toBeVisible();
  await ocrDump.getByRole('button', { name: 'Draft goal: Inbox' }).click();
  await ocrDump.getByRole('group', { name: 'Choose draft goal' }).getByRole('button', { name: 'No goal' }).click();
  await expect(ocrDump.getByRole('button', { name: 'Draft goal: No goal' })).toBeVisible();
  await ocrDump.getByRole('button', { name: 'Close brain dump' }).click();
  await expect(ocrDump).toBeHidden();

  await page.evaluate(() => {
    (window as unknown as { __ocrText?: string }).__ocrText = '';
  });
  await page.getByRole('button', { name: 'Quick add' }).click();
  await page.getByTestId('quick-add-sheet').getByRole('button', { name: 'Brain dump instead' }).click();
  const emptyOcrDump = page.getByTestId('overlay-braindump');
  await emptyOcrDump.getByLabel('Brain dump photo').setInputFiles({
    name: 'blank.png',
    mimeType: 'image/png',
    buffer: Buffer.from('fake-image-bytes'),
  });
  await expect(emptyOcrDump.getByText('No text found in that image. It will be saved with your Journal entry.')).toBeVisible();
  await expect(emptyOcrDump.getByAltText('blank.png')).toBeVisible();
  await emptyOcrDump.getByRole('button', { name: 'Close brain dump' }).click();
  await expect(emptyOcrDump).toBeHidden();

  await openTab(page, 'Stats');
  await expect(page.getByRole('region', { name: 'Stats' })).toBeVisible();
  await expect(page.getByText('Focused time')).toBeVisible();
  await expect(page.getByText('Focus score')).toBeVisible();
  await expect(page.getByText('Where time went')).toBeVisible();
  await expect(page.getByText('Focus by day')).toBeVisible();
  await page.getByRole('button', { name: 'Today', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Today', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Month', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Month', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Season', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Season', exact: true })).toHaveAttribute('aria-pressed', 'true');

  expect(errors).toEqual([]);
});

test('mobile companion: settings, app blocking, native sync and habit intent', async () => {
  const { page, errors } = await openMobileApp();

  await page.getByRole('button', { name: 'Open settings' }).click();
  const settings = page.getByTestId('overlay-settings');
  await expect(settings).toBeVisible();
  await settings.getByLabel('Display name').fill('Mobile Tester');
  await settings.getByLabel('Display name').blur();
  await settings.getByRole('button', { name: 'Dark', exact: true }).click();
  await expect(page.locator('html')).toHaveClass(/dark/);
  await settings.getByLabel('Reminder lead time').selectOption('300');
  await settings.getByRole('switch', { name: 'Home-screen widgets' }).click();
  await expect
    .poll(async () =>
      page.evaluate(() => {
        const raw = window.localStorage.getItem('superfocus-clone:store:v1');
        if (!raw) return null;
        const parsed = JSON.parse(raw) as {
          collections: { mobileSettings?: { mobile?: { widgets?: { enabled?: boolean }; notifications?: { leadSeconds?: number } } } };
        };
        return parsed.collections.mobileSettings?.mobile ?? null;
      }),
    )
    .toMatchObject({ widgets: { enabled: false }, notifications: { leadSeconds: 300 } });
  await settings.getByRole('switch', { name: 'Home-screen widgets' }).click();
  await settings.getByRole('button', { name: /App blocking/ }).click();

  const blocking = page.getByTestId('overlay-blocking');
  await expect(blocking).toBeVisible();
  await expect(blocking.getByRole('region', { name: 'App blocking' })).toBeVisible();
  await expect(blocking.getByRole('checkbox', { name: 'Instagram' })).toBeVisible();
  await expect(blocking.getByRole('checkbox', { name: 'YouTube' })).toBeVisible();
  await blocking.getByRole('switch', { name: 'Block distracting apps during focus' }).click();
  await blocking.getByRole('checkbox', { name: 'Instagram' }).click();
  await blocking.getByRole('button', { name: 'Allow only selected apps' }).click();
  await blocking.getByRole('button', { name: 'Open Accessibility service settings' }).click();
  const accessibilityDisclosure = page.getByTestId('accessibility-disclosure');
  await expect(accessibilityDisclosure).toBeVisible();
  await expect(accessibilityDisclosure).toContainText(/does not read screen content/i);
  await accessibilityDisclosure.getByRole('button', { name: 'Open Accessibility settings' }).click();
  await expect(accessibilityDisclosure).toBeHidden();
  await blocking.getByRole('button', { name: 'Open Display over other apps settings' }).click();
  const overlayDisclosure = page.getByTestId('overlay-disclosure');
  await expect(overlayDisclosure).toBeVisible();
  await overlayDisclosure.getByRole('button', { name: 'Open display settings' }).click();
  await expect(overlayDisclosure).toBeHidden();
  await page.evaluate(() => {
    (window as unknown as { __nativeStatus: { notifications: boolean } }).__nativeStatus.notifications = false;
    window.dispatchEvent(new Event('focus'));
  });
  await expect(blocking.getByRole('button', { name: 'Allow notifications' })).toBeVisible();
  await blocking.getByRole('button', { name: 'Allow notifications' }).click();

  await expect
    .poll(async () => {
      const calls = await nativeCalls(page, 'setBlockingConfig');
      return calls.some((call) => {
        const arg = call.arg as { enabled?: boolean; mode?: string; packages?: string[] };
        return arg.enabled === true && arg.mode === 'allow' && arg.packages?.includes('com.instagram.android');
      });
    })
    .toBe(true);
  const openSettingsCalls = await nativeCalls(page, 'openSettings');
  expect(openSettingsCalls.some((call) => (call.arg as { target?: string }).target === 'accessibility')).toBe(true);
  const permissionCalls = await nativeCalls(page, 'requestPermissions');
  expect(permissionCalls.some((call) => (call.arg as { notifications?: boolean }).notifications === true)).toBe(true);
  expect(permissionCalls.every((call) => !(call.arg as { microphone?: boolean }).microphone)).toBe(true);
  expect(permissionCalls.every((call) => !(call.arg as { camera?: boolean }).camera)).toBe(true);

  await blocking.getByRole('button', { name: 'Back' }).click();
  await expect(blocking).toBeHidden();
  await settings.getByRole('button', { name: 'Close settings' }).click();
  await expect(settings).toBeHidden();
  await expect(page.getByRole('button', { name: 'Open settings' })).toHaveText('MT');

  await expect
    .poll(async () => {
      const calls = await nativeCalls(page, 'updateWidgets');
      return calls.some((call) => {
        const snapshot = (call.arg as { snapshot?: { schedule?: { items?: unknown[] } } }).snapshot;
        return (snapshot?.schedule?.items?.length ?? 0) > 0;
      });
    })
    .toBe(true);
  const reminderCalls = await nativeCalls(page, 'scheduleReminders');
  expect(reminderCalls.length).toBeGreaterThan(0);

  await page.getByRole('button', { name: /^lunch,/ }).first().click();
  await page.getByTestId('block-detail-sheet').getByRole('button', { name: 'Start focus' }).click();
  const focusOverlay = page.getByTestId('overlay-focus');
  await expect(focusOverlay.getByText(/Distractions blocked · 1 app/)).toBeVisible();
  await expect
    .poll(async () => {
      const calls = await nativeCalls(page, 'setBlockingConfig');
      return calls.some((call) => {
        const arg = call.arg as { focusActive?: boolean; packages?: string[] };
        return arg.focusActive === true && arg.packages?.includes('com.instagram.android');
      });
    })
    .toBe(true);
  await focusOverlay.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page.getByTestId('focus-mini-bar')).toBeVisible();
  await page.getByTestId('focus-mini-bar').click();
  await expect(focusOverlay).toBeVisible();
  await focusOverlay.getByRole('button', { name: 'Complete', exact: true }).click();
  const summary = page.getByRole('dialog', { name: 'Focus session complete' });
  await summary.getByRole('button', { name: 'Close' }).click();
  await focusOverlay.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(focusOverlay).toBeHidden();

  const habitId = await page.evaluate(() => {
    const raw = window.localStorage.getItem('superfocus-clone:store:v1');
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { collections: { tasks?: Record<string, { id: string; isHabit?: boolean }> } };
    const tasks = Object.values(parsed.collections.tasks ?? {});
    return tasks.find((task) => task.isHabit)?.id ?? null;
  });
  expect(habitId).not.toBeNull();
  await page.evaluate((id) => {
    (window as unknown as { __pushNativeIntent: (intent: unknown) => void }).__pushNativeIntent({
      action: 'toggleHabit',
      taskId: id,
    });
  }, habitId);
  await openTab(page, 'Tasks');
  await expect(page.getByRole('region', { name: 'My tasks' })).toBeVisible();
  await expect
    .poll(async () => {
      return page.evaluate((id) => {
        const raw = window.localStorage.getItem('superfocus-clone:store:v1');
        if (!raw) return false;
        const parsed = JSON.parse(raw) as {
          collections: { tasks?: Record<string, { id: string; completionDates?: string[] }> };
        };
        const task = Object.values(parsed.collections.tasks ?? {}).find((item) => item.id === id);
        const today = new Date();
        const key = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
        return task?.completionDates?.includes(key) ?? false;
      }, habitId);
    })
    .toBe(true);

  expect(errors).toEqual([]);
});

async function smallTouchTargets(page: Page): Promise<{ tag: string; label: string; w: number; h: number }[]> {
  return page.evaluate(() => {
    const roots = [
      document.querySelector('[data-testid="mobile-app"]'),
      ...Array.from(document.querySelectorAll('[data-mobile-sheet]')),
    ].filter(Boolean) as Element[];
    const selector =
      'button, [role="button"], [role="switch"], [role="checkbox"], input:not([type="checkbox"]):not([type="radio"]), select, textarea';
    const results: { tag: string; label: string; w: number; h: number }[] = [];
    for (const root of roots) {
      for (const element of Array.from(root.querySelectorAll(selector))) {
        const html = element as HTMLElement;
        if (html.hidden || html.getAttribute('aria-hidden') === 'true') continue;
        const style = getComputedStyle(html);
        if (style.display === 'none' || style.visibility === 'hidden') continue;
        const rect = html.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) continue;
        if (rect.width < 47.5 || rect.height < 47.5) {
          results.push({
            tag: html.tagName,
            label: html.getAttribute('aria-label') || html.textContent?.trim().slice(0, 40) || '',
            w: Math.round(rect.width),
            h: Math.round(rect.height),
          });
        }
      }
    }
    return results;
  });
}

test('mobile companion: touch targets, text scaling, system theme and plain-language quick add', async () => {
  const { page, errors } = await openMobileApp({ now: new Date('2026-12-21T09:00:00') });

  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect.poll(async () => (await nativeCalls(page, 'setSystemBars')).at(-1)?.arg).toEqual({ dark: false });
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('html')).toHaveClass(/dark/);
  await expect.poll(async () => (await nativeCalls(page, 'setSystemBars')).at(-1)?.arg).toEqual({ dark: true });
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(page.locator('html')).not.toHaveClass(/dark/);
  await expect.poll(async () => (await nativeCalls(page, 'setSystemBars')).at(-1)?.arg).toEqual({ dark: false });

  for (const [tab, region] of [
    ['Calendar', 'Calendar'],
    ['Tasks', 'My tasks'],
    ['Coach', 'Coach'],
    ['Journal', 'Journal'],
    ['Stats', 'Stats'],
  ] as const) {
    await openTab(page, tab);
    await expect(page.getByRole('region', { name: region })).toBeVisible();
    expect(await smallTouchTargets(page)).toEqual([]);
  }

  await openTab(page, 'Calendar');
  await page.getByRole('button', { name: 'Calendar view' }).click();
  await page.getByRole('menuitemradio', { name: 'Week', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Calendar' })).toBeVisible();
  expect(await smallTouchTargets(page)).toEqual([]);
  await page.getByRole('button', { name: 'Calendar view' }).click();
  await page.getByRole('menuitemradio', { name: 'Day', exact: true }).click();
  await page.getByRole('button', { name: 'Quick add' }).click();
  const sheet = page.getByTestId('quick-add-sheet');
  await expect(sheet).toBeVisible();
  expect(await smallTouchTargets(page)).toEqual([]);

  const goal = await page.evaluate(() => {
    const raw = window.localStorage.getItem('superfocus-clone:store:v1');
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {
      collections: { goals?: Record<string, { id: string; name: string; kind?: string; archived?: boolean }> };
    };
    const goals = Object.values(parsed.collections.goals ?? {});
    return goals.find((item) => item.kind !== 'inbox' && !item.archived) ?? goals[0] ?? null;
  });
  expect(goal).not.toBeNull();
  const token = `#${goal!.name.replace(/\s+/g, '-')}`;
  await sheet.getByLabel('Task title').fill(`Write report Friday 2pm for 1h ${token}`);
  const chips = sheet.getByTestId('parsed-task-chips');
  await expect(chips).toContainText('Task: Write report');
  await expect(chips).toContainText('1h');
  await expect(chips).toContainText(`Goal: ${goal!.name}`);
  await sheet.getByRole('button', { name: 'Add task' }).click();
  await expect(sheet).toBeHidden();

  const stored = await page.evaluate(() => {
    const raw = window.localStorage.getItem('superfocus-clone:store:v1');
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {
      collections: { tasks?: Record<string, { title: string; estimatedMinutes?: number; goalId?: string; plannedFor?: string }> };
    };
    return Object.values(parsed.collections.tasks ?? {}).find((task) => task.title === 'Write report') ?? null;
  });
  expect(stored?.estimatedMinutes).toBe(60);
  expect(stored?.goalId).toBe(goal!.id);
  expect(stored?.plannedFor).toMatch(/^\d{4}-\d{2}-\d{2}$/);

  await page.evaluate(() => {
    const root = document.documentElement;
    const computed = getComputedStyle(root);
    for (const token of [
      '--text-micro',
      '--text-caption',
      '--text-body',
      '--text-heading-sm',
      '--text-heading',
      '--text-heading-lg',
      '--text-display',
    ]) {
      const value = computed.getPropertyValue(token).trim();
      const size = Number.parseFloat(value);
      if (!Number.isNaN(size)) root.style.setProperty(token, `${size * 2}rem`);
    }
  });
  for (const [tab, region] of [
    ['Calendar', 'Calendar'],
    ['Tasks', 'My tasks'],
    ['Coach', 'Coach'],
    ['Journal', 'Journal'],
    ['Stats', 'Stats'],
  ] as const) {
    await openTab(page, tab);
    await expect(page.getByRole('region', { name: region })).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  }
  expect(errors).toEqual([]);
});

test('mobile companion: export, help, back button and settings', async () => {
  const { page, errors } = await openMobileApp();

  await page.getByRole('button', { name: 'Open settings' }).click();
  const settings = page.getByTestId('overlay-settings');
  await expect(settings).toBeVisible();
  await expect(settings.getByRole('button', { name: 'System', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await settings.getByRole('button', { name: /Help & walkthrough/ }).click();
  const help = page.getByTestId('help-sheet');
  await expect(help).toBeVisible();
  await help.getByRole('button', { name: 'Next' }).click();
  await expect(help).toContainText('Capture in seconds');
  await help.getByRole('button', { name: 'Skip' }).click();
  await expect(help).toBeHidden();

  await settings.getByRole('button', { name: 'Export JSON' }).click();
  await expect.poll(async () => (await nativeCalls(page, 'saveExportFile')).length).toBeGreaterThan(0);
  const exportCall = (await nativeCalls(page, 'saveExportFile'))[0];
  expect((exportCall?.arg as { fileName?: string }).fileName).toMatch(/^superfocus-data-\d{4}-\d{2}-\d{2}\.json$/);

  await page.evaluate(() => {
    (window as unknown as { __emitNative: (event: string, data: unknown) => void }).__emitNative('backButton', {});
  });
  await expect(settings).toBeHidden();

  await page.getByRole('button', { name: 'Quick add' }).click();
  const sheet = page.getByTestId('quick-add-sheet');
  await expect(sheet).toBeVisible();
  await page.evaluate(() => {
    (window as unknown as { __emitNative: (event: string, data: unknown) => void }).__emitNative('backButton', {});
  });
  await expect(sheet).toBeHidden();

  await openTab(page, 'Tasks');
  await expect(page.getByRole('region', { name: 'My tasks' })).toBeVisible();
  await page.evaluate(() => {
    (window as unknown as { __emitNative: (event: string, data: unknown) => void }).__emitNative('backButton', {});
  });
  await expect(page.getByRole('region', { name: 'Calendar' })).toBeVisible();
  await page.evaluate(() => {
    (window as unknown as { __emitNative: (event: string, data: unknown) => void }).__emitNative('backButton', {});
  });
  await expect.poll(async () => (await nativeCalls(page, 'exitApp')).length).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

test('mobile companion: text contrast in light and dark', async () => {
  const { page } = await openMobileApp();
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.waitForTimeout(50);
    for (const [tab, region] of [
      ['Calendar', 'Calendar'],
      ['Tasks', 'My tasks'],
      ['Coach', 'Coach'],
      ['Journal', 'Journal'],
      ['Stats', 'Stats'],
    ] as const) {
      await openTab(page, tab);
      await expect(page.getByRole('region', { name: region })).toBeVisible();
      const failures = await page.evaluate(() => {
        const canvas = document.createElement('canvas');
        canvas.width = 1;
        canvas.height = 1;
        const context = canvas.getContext('2d', { willReadFrequently: true });
        const parse = (value: string): [number, number, number, number] | null => {
          const match = /rgba?\(([^)]+)\)/.exec(value);
          if (match) {
            const parts = (match[1] ?? '').split(/[,\s/]+/).filter(Boolean).map(Number);
            if (parts.length < 3 || parts.some((part) => Number.isNaN(part))) return null;
            return [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0, parts[3] ?? 1];
          }
          if (!context || !value || value === 'transparent') return null;
          context.clearRect(0, 0, 1, 1);
          context.fillStyle = '#010203';
          context.fillStyle = value;
          if (context.fillStyle === '#010203') return null;
          context.fillRect(0, 0, 1, 1);
          const data = context.getImageData(0, 0, 1, 1).data;
          if (data[3] === 0) return null;
          return [data[0] ?? 0, data[1] ?? 0, data[2] ?? 0, (data[3] ?? 0) / 255];
        };
        const luminance = ([r, g, b]: [number, number, number, number]) => {
          const channel = (value: number) => {
            const normalized = value / 255;
            return normalized <= 0.03928 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
          };
          return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
        };
        const ratio = (a: [number, number, number, number], b: [number, number, number, number]) => {
          const l1 = luminance(a);
          const l2 = luminance(b);
          return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
        };
        const background = (element: Element): [number, number, number, number] => {
          let current: Element | null = element;
          while (current) {
            const style = getComputedStyle(current);
            const parsed = parse(style.backgroundColor);
            if (parsed && parsed[3] > 0.5) return parsed;
            current = current.parentElement;
          }
          return [255, 255, 255, 1];
        };
        const root = document.querySelector('[data-testid="mobile-app"]');
        if (!root) return [];
        const failures: { text: string; ratio: number; color: string; background: string }[] = [];
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) {
          const node = walker.currentNode;
          const text = node.textContent?.trim() ?? '';
          if (!text) continue;
          const element = node.parentElement;
          if (!element) continue;
          if (element.closest('button:disabled, input:disabled, select:disabled, [aria-hidden="true"]')) continue;
          const style = getComputedStyle(element);
          if (style.visibility === 'hidden' || style.display === 'none' || Number.parseFloat(style.opacity) === 0) continue;
          const rect = element.getBoundingClientRect();
          if (rect.width === 0 || rect.height === 0) continue;
          const foreground = parse(style.color);
          if (!foreground || foreground[3] < 0.5) continue;
          const bg = background(element);
          const value = ratio(foreground, bg);
          const size = Number.parseFloat(style.fontSize);
          const bold = Number.parseInt(style.fontWeight, 10) >= 700;
          const large = size >= 24 || (size >= 18.66 && bold);
          const minimum = large ? 3 : 4.5;
          if (value + 0.01 < minimum) {
            failures.push({
              text: text.slice(0, 40),
              ratio: Number(value.toFixed(2)),
              color: style.color,
              background: `rgb(${bg[0]}, ${bg[1]}, ${bg[2]})`,
            });
          }
        }
        return failures.slice(0, 12);
      });
      expect(failures, `${scheme} ${tab}`).toEqual([]);
    }
  }
});

test('mobile companion: iOS Screen Time blocking, quiet hours, Live Activity sync and shared image', async () => {
  const { page, errors } = await openMobileApp({ platform: 'ios' });

  const viewport = await page.locator('meta[name="viewport"]').getAttribute('content');
  expect(viewport).toContain('viewport-fit=cover');

  await page.getByRole('button', { name: 'Open settings' }).click();
  const settings = page.getByTestId('overlay-settings');
  await expect(settings).toBeVisible();
  await expect(settings.getByText(/iPhone or iPad home screen/i)).toBeVisible();
  await expect(settings.getByText(/local-first iPhone and iPad companion/i)).toBeVisible();

  await settings.getByRole('switch', { name: 'Quiet hours' }).click();
  await settings.getByLabel('Quiet hours start').fill('23:30');
  await settings.getByLabel('Quiet hours end').fill('06:15');
  const hideDetails = settings.getByRole('switch', { name: 'Hide block details in notifications' });
  await expect(hideDetails).toHaveAttribute('aria-checked', 'true');
  await hideDetails.click();
  await expect(hideDetails).toHaveAttribute('aria-checked', 'false');
  await hideDetails.click();
  await expect
    .poll(async () =>
      page.evaluate(() => {
        const raw = window.localStorage.getItem('superfocus-clone:store:v1');
        if (!raw) return null;
        const parsed = JSON.parse(raw) as {
          collections: {
            mobileSettings?: {
              mobile?: {
                notifications?: {
                  quietHours?: { enabled?: boolean; startMinutes?: number; endMinutes?: number };
                  hideDetails?: boolean;
                };
              };
            };
          };
        };
        return parsed.collections.mobileSettings?.mobile?.notifications ?? null;
      }),
    )
    .toMatchObject({
      quietHours: { enabled: true, startMinutes: 1410, endMinutes: 375 },
      hideDetails: true,
    });
  await expect
    .poll(async () => {
      const calls = await nativeCalls(page, 'scheduleReminders');
      const last = calls.at(-1)?.arg as { hideDetails?: boolean } | undefined;
      return last?.hideDetails ?? null;
    })
    .toBe(true);
  expect(await smallTouchTargets(page)).toEqual([]);

  await settings.getByRole('button', { name: /App blocking/ }).click();
  const blocking = page.getByTestId('overlay-blocking');
  await expect(blocking).toBeVisible();
  await expect(blocking.getByText('Screen Time access', { exact: true })).toBeVisible();
  await expect(blocking.getByRole('checkbox')).toHaveCount(0);
  await expect(blocking.getByTestId('screen-time-summary')).toHaveText('No apps chosen yet');
  await blocking.getByRole('button', { name: 'Allow Screen Time access' }).click();
  const disclosure = page.getByTestId('screen-time-disclosure');
  await expect(disclosure).toBeVisible();
  await expect(disclosure).toContainText(/Family Controls/i);
  await expect(disclosure).toContainText(/never sees your usage/i);
  await disclosure.getByRole('button', { name: 'Continue' }).click();
  await expect(disclosure).toBeHidden();
  await expect(blocking.getByTestId('screen-time-summary')).toHaveText('2 apps · 1 category');
  expect((await nativeCalls(page, 'requestPermissions')).some((call) => (call.arg as { screenTime?: boolean }).screenTime === true)).toBe(true);
  expect((await nativeCalls(page, 'presentAppPicker')).length).toBe(1);
  await blocking.getByRole('switch', { name: 'Block distracting apps during focus' }).click();
  await expect
    .poll(async () => {
      const calls = await nativeCalls(page, 'setBlockingConfig');
      return calls.some((call) => (call.arg as { enabled?: boolean }).enabled === true);
    })
    .toBe(true);
  expect(await smallTouchTargets(page)).toEqual([]);
  await blocking.getByRole('button', { name: 'Clear selection' }).click();
  await expect(blocking.getByTestId('screen-time-summary')).toHaveText('No apps chosen yet');
  expect((await nativeCalls(page, 'clearBlockingSelection')).length).toBe(1);
  await blocking.getByRole('button', { name: 'Back' }).click();
  await settings.getByRole('button', { name: 'Close settings' }).click();
  await expect(settings).toBeHidden();

  await page.getByRole('button', { name: /^lunch,/ }).first().click();
  await page.getByTestId('block-detail-sheet').getByRole('button', { name: 'Start focus' }).click();
  const focusOverlay = page.getByTestId('overlay-focus');
  await expect(focusOverlay.getByRole('region', { name: 'Focus session' })).toBeVisible();
  await expect
    .poll(async () => {
      const calls = await nativeCalls(page, 'updateLiveActivity');
      return (calls.at(-1)?.arg as { status?: string } | undefined)?.status ?? null;
    })
    .toBe('running');
  await focusOverlay.getByRole('button', { name: 'Pause' }).click();
  await expect
    .poll(async () => {
      const calls = await nativeCalls(page, 'updateLiveActivity');
      return (calls.at(-1)?.arg as { status?: string } | undefined)?.status ?? null;
    })
    .toBe('paused');
  await focusOverlay.getByRole('button', { name: 'Resume' }).click();
  await expect
    .poll(async () => {
      const calls = await nativeCalls(page, 'updateLiveActivity');
      return (calls.at(-1)?.arg as { status?: string } | undefined)?.status ?? null;
    })
    .toBe('running');
  await focusOverlay.getByRole('button', { name: 'Complete', exact: true }).click();
  const summary = page.getByRole('dialog', { name: 'Focus session complete' });
  await summary.getByRole('button', { name: 'Close' }).click();
  await expect
    .poll(async () => {
      const calls = await nativeCalls(page, 'updateLiveActivity');
      return (calls.at(-1)?.arg as { status?: string } | undefined)?.status ?? null;
    })
    .toBe('idle');
  await focusOverlay.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(focusOverlay).toBeHidden();

  await page.evaluate(() => {
    (window as unknown as { __pushNativeIntent: (intent: unknown) => void }).__pushNativeIntent({
      action: 'share',
      text: 'Call the plumber tomorrow',
      image: 'data:image/png;base64,iVBORw0KGgo=',
    });
  });
  const braindump = page.getByTestId('overlay-braindump');
  await expect(braindump).toBeVisible();
  await expect(braindump.getByLabel('Brain dump text')).toHaveValue('Call the plumber tomorrow');
  await expect(braindump.getByAltText('Shared image')).toBeVisible();
  await braindump.getByRole('button', { name: 'Close brain dump' }).click();
  await expect(braindump).toBeHidden();

  expect(errors).toEqual([]);
});

test('mobile companion: report notifications, report list and notification deep link', async () => {
  const { page, errors } = await openMobileApp();
  interface ScheduledReportNotification {
    id: string;
    reportId: string;
    title: string;
    body: string;
    url: string;
  }
  async function reportNotifications(): Promise<ScheduledReportNotification[]> {
    const calls = await nativeCalls(page, 'scheduleReportNotifications');
    const last = calls.at(-1)?.arg as { notifications?: ScheduledReportNotification[] } | undefined;
    return last?.notifications ?? [];
  }

  await expect
    .poll(async () => (await nativeCalls(page, 'scheduleReportNotifications')).length)
    .toBeGreaterThan(0);
  expect(await reportNotifications()).toEqual([]);

  await page.getByRole('button', { name: 'Open settings' }).click();
  const settings = page.getByTestId('overlay-settings');
  await expect(settings).toBeVisible();
  const reportSwitch = settings.getByRole('switch', { name: 'Report notifications' });
  await expect(reportSwitch).toHaveAttribute('aria-checked', 'false');
  await reportSwitch.click();
  await expect(reportSwitch).toHaveAttribute('aria-checked', 'true');
  await settings.getByRole('button', { name: 'Close settings' }).click();
  await expect(settings).toBeHidden();

  await openTab(page, 'Coach');
  await expect(page.getByRole('region', { name: 'Coach' })).toBeVisible();
  const weeklyCard = page.getByText('Weekly sync', { exact: true }).locator('..').locator('..');
  await weeklyCard.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(page.getByText(/Ready for our weekly sync\? How did this week go/)).toBeVisible();
  const coachInput = page.getByLabel('Talk to your coach');
  await coachInput.fill('Protected mornings');
  await page.getByRole('button', { name: 'Send message' }).click();
  await expect(page.getByText(/What will you change next week\?/)).toBeVisible();
  await coachInput.fill('Protect mornings');
  await page.getByRole('button', { name: 'Send message' }).click();
  await expect(page.getByText(/Next week: Protect mornings/)).toBeVisible();

  await expect.poll(async () => (await reportNotifications())[0]?.title ?? null).toBe('Superfocus');
  const hidden = (await reportNotifications())[0];
  expect(hidden).toMatchObject({ title: 'Superfocus', body: 'A new report is ready.' });
  expect(hidden?.url).toMatch(/^superfocus:\/\/report\//);

  await page.getByRole('button', { name: 'Open settings' }).click();
  await expect(settings).toBeVisible();
  const hideDetails = settings.getByRole('switch', { name: 'Hide block details in notifications' });
  await expect(hideDetails).toHaveAttribute('aria-checked', 'true');
  await hideDetails.click();
  await expect(hideDetails).toHaveAttribute('aria-checked', 'false');
  await settings.getByRole('button', { name: 'Close settings' }).click();
  await expect(settings).toBeHidden();

  await expect.poll(async () => (await reportNotifications())[0]?.title ?? null).toBe('Weekly report ready');
  const detailed = (await reportNotifications())[0];
  expect(detailed).toMatchObject({ reportId: hidden?.reportId, title: 'Weekly report ready', url: hidden?.url });
  expect(detailed?.id).not.toBe(hidden?.id);
  expect(detailed?.body).not.toBe('A new report is ready.');
  expect(detailed?.body).toMatch(/You finished \d+ of \d+ blocks/);

  await page.evaluate((url) => {
    (window as unknown as { __pushNativeIntent: (intent: unknown) => void }).__pushNativeIntent({
      action: 'openUrl',
      url,
    });
  }, hidden?.url ?? '');
  const reportSheet = page.getByRole('dialog', { name: 'Report' });
  await expect(reportSheet).toBeVisible();
  await expect(reportSheet.getByRole('heading', { name: /^Weekly report · / })).toBeVisible();
  await expect(reportSheet.getByTestId('report-went-well').getByText('What worked: Protected mornings')).toBeVisible();
  await expect(reportSheet.getByTestId('report-recommendations').getByText('Next week: Protect mornings.')).toBeVisible();
  await expect.poll(async () => (await reportNotifications()).length).toBe(0);
  await reportSheet.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(reportSheet).toBeHidden();

  await page.getByRole('button', { name: 'Coach reports' }).click();
  const reportsSheet = page.getByRole('dialog', { name: 'Reports' });
  await expect(reportsSheet).toBeVisible();
  await reportsSheet.getByRole('button', { name: /^Weekly report · / }).click();
  await expect(reportSheet).toBeVisible();
  await expect(reportSheet.getByRole('heading', { name: /^Weekly report · / })).toBeVisible();
  await reportSheet.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(reportSheet).toBeHidden();
  expect(errors).toEqual([]);
});
