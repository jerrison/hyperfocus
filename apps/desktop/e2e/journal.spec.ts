import { expect, test, type Locator, type Page } from '@playwright/test';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strToU8, zipSync } from 'fflate';
import { expectToast, launchApp, navRail, viewButton, waitForStore, type AppSession, type StoreShape } from './helpers';

let session: AppSession | undefined;
let scratchDir: string | undefined;
let server: Server | undefined;

test.afterEach(async () => {
  if (session) {
    await session.close();
    await session.cleanup();
    session = undefined;
  }
  if (server) {
    await new Promise<void>((resolve) => server?.close(() => resolve()));
    server = undefined;
  }
  if (scratchDir) {
    await rm(scratchDir, { recursive: true, force: true });
    scratchDir = undefined;
  }
});

const PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

interface StoredJournalEntry {
  body: string;
  title?: string | null;
  kind?: string;
  format?: string;
  showOnCalendar?: boolean;
  updatedAt?: string | null;
  source?: string;
  attachments: { kind: string; name?: string; dataUrl: string }[];
}

function journalEntriesOf(store: StoreShape): StoredJournalEntry[] {
  return Object.values(store.collections.journalEntries ?? {}) as unknown as StoredJournalEntry[];
}

function zipBuffer(files: Record<string, string | Uint8Array>): Buffer {
  const entries: Record<string, Uint8Array> = {};
  for (const [name, value] of Object.entries(files)) {
    entries[name] = typeof value === 'string' ? strToU8(value) : value;
  }
  return Buffer.from(zipSync(entries));
}

async function launchWithMedia(): Promise<AppSession> {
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

async function openJournal(page: Page) {
  await navRail(page).getByRole('button', { name: 'Journal', exact: true }).click();
  const region = page.getByRole('region', { name: 'Journal', exact: true });
  await expect(region).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Journal', level: 1 })).toBeVisible();
  return region;
}

async function selectEditorText(editor: Locator, text: string) {
  await editor.focus();
  await editor.evaluate((element, target) => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const index = node.textContent?.indexOf(target) ?? -1;
      if (index < 0) continue;
      const range = document.createRange();
      range.setStart(node, index);
      range.setEnd(node, index + target.length);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
      document.dispatchEvent(new Event('selectionchange'));
      return;
    }
    throw new Error(`Text not found in editor: ${target}`);
  }, text);
}

async function recordVoiceNote(page: Page, region: Locator) {
  await region.getByRole('button', { name: 'Start recording', exact: true }).click();
  await region.getByRole('button', { name: 'Stop recording', exact: true }).waitFor();
  await page.waitForTimeout(400);
  await region.getByRole('button', { name: 'Stop recording', exact: true }).click();
}

test('adds quick notes, composes rich text with toolbar and slash blocks, shows on calendar, edits and deletes', async () => {
  session = await launchApp();
  const { page } = session;
  const region = await openJournal(page);
  await expect(region.getByText('Season kickoff: protect the mornings and ship the calendar.')).toBeVisible();

  await region.getByLabel('Quick note').fill('Call the bank about the invoice');
  await region.getByRole('button', { name: 'Quick note', exact: true }).click();
  await expect(region.getByText('Call the bank about the invoice')).toBeVisible();
  await waitForStore(session, (value) => Object.keys(value.collections.journalEntries ?? {}).length === 2);

  const editor = region.getByRole('textbox', { name: 'Journal entry', exact: true });
  await editor.fill('Today I shipped the journal.');
  await expect(editor).toContainText('Today I shipped the journal.');
  await selectEditorText(editor, 'Today');
  await region.getByRole('button', { name: 'Bold', exact: true }).click();
  await expect(editor.locator('strong')).toHaveText('Today');
  await expect(region.getByRole('button', { name: 'Bold', exact: true })).toHaveAttribute('aria-pressed', 'true');

  await region.getByRole('button', { name: 'Heading 2', exact: true }).click();
  await expect(editor.locator('h2')).toHaveText('Today I shipped the journal.');
  await region.getByRole('button', { name: 'Heading 2', exact: true }).click();
  await expect(editor.locator('h2')).toHaveCount(0);

  await region.getByRole('button', { name: 'Bulleted list', exact: true }).click();
  await expect(editor.locator('ul li')).toHaveCount(1);
  await region.getByRole('button', { name: 'Bulleted list', exact: true }).click();
  await expect(editor.locator('ul li')).toHaveCount(0);

  await region.getByRole('button', { name: 'Task list', exact: true }).click();
  await expect(editor.locator('ul[data-type="taskList"] input[type="checkbox"]')).toHaveCount(1);
  await region.getByRole('button', { name: 'Task list', exact: true }).click();
  await expect(editor.locator('ul[data-type="taskList"]')).toHaveCount(0);

  await editor.click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('/');
  const slashMenu = region.getByRole('menu', { name: 'Insert block' });
  await expect(slashMenu).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(slashMenu).toBeHidden();
  await page.keyboard.type('Plan for tomorrow');
  await expect(editor.locator('h2')).toHaveText('Plan for tomorrow');

  await region.getByLabel('Entry kind').selectOption('reflection');
  await region.getByLabel('Show on calendar').check();
  await region.getByRole('button', { name: 'Add note', exact: true }).click();

  const article = region.locator('article').filter({ hasText: 'I shipped the journal.' });
  await expect(article).toBeVisible();
  await expect(article.getByText('Reflection', { exact: true })).toBeVisible();
  await expect(article.getByText('On calendar', { exact: true })).toBeVisible();
  await expect(article.locator('strong')).toHaveText('Today');
  await expect(article.locator('h2')).toHaveText('Plan for tomorrow');
  const store = await waitForStore(session, (value) =>
    journalEntriesOf(value).some(
      (entry) =>
        entry.kind === 'reflection' &&
        entry.showOnCalendar === true &&
        entry.format === 'markdown' &&
        entry.body === '**Today** I shipped the journal.\n\n## Plan for tomorrow',
    ),
  );
  expect(Object.keys(store.collections.journalEntries ?? {})).toHaveLength(3);

  await viewButton(page, 'Day').click();
  await expect(page.getByRole('region', { name: 'Calendar', exact: true })).toBeVisible();
  const row = page.getByTestId('all-day-row');
  const chip = row.getByRole('button', { name: /I shipped the journal/ });
  await expect(chip).toBeVisible();
  await chip.click();
  await expect(region).toBeVisible();
  const highlighted = region.locator('article.ring-2');
  await expect(highlighted).toContainText('I shipped the journal.');
  await expect(highlighted.locator('h2')).toHaveText('Plan for tomorrow');

  await highlighted.getByRole('button', { name: 'Edit', exact: true }).click();
  const editRegion = region.getByRole('region', { name: 'Edit journal entry' });
  await expect(editRegion).toBeVisible();
  const editEditor = editRegion.getByRole('textbox', { name: 'Journal entry', exact: true });
  await editEditor.click();
  await page.keyboard.press('Meta+A');
  await page.keyboard.type('Edited reflection about the launch');
  await expect(editEditor).toContainText('Edited reflection about the launch');
  await editRegion.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(region.getByText('Edited reflection about the launch')).toBeVisible();
  await waitForStore(session, (value) =>
    journalEntriesOf(value).some(
      (entry) => entry.body === 'Edited reflection about the launch' && Boolean(entry.updatedAt),
    ),
  );

  const edited = region.locator('article').filter({ hasText: 'Edited reflection about the launch' });
  await edited.getByRole('button', { name: 'Delete', exact: true }).click();
  await edited.getByRole('button', { name: 'Confirm delete', exact: true }).click();
  await expect(region.getByText('Edited reflection about the launch')).toBeHidden();
  await waitForStore(session, (value) => Object.keys(value.collections.journalEntries ?? {}).length === 2);
});

test('attaches photos and records voice notes in the composer', async () => {
  session = await launchWithMedia();
  const { page } = session;
  const region = await openJournal(page);

  const editor = region.getByRole('textbox', { name: 'Journal entry', exact: true });
  await editor.fill('Photo and voice entry');
  await region.getByLabel('Photo file').setInputFiles({ name: 'note.png', mimeType: 'image/png', buffer: PNG_BYTES });
  await expect(region.getByRole('img', { name: 'note.png' })).toBeVisible();

  await recordVoiceNote(page, region);
  await expectToast(page, 'Saved as a voice note');
  await expect(region.getByRole('button', { name: 'Remove voice note', exact: true })).toBeVisible();
  await expect(region.locator('audio')).toHaveAttribute('src', /^data:audio\//);

  await region.getByRole('button', { name: 'Add note', exact: true }).click();
  const article = region.locator('article').filter({ hasText: 'Photo and voice entry' });
  await expect(article).toBeVisible();
  await expect(article.locator('img[alt="note.png"]')).toBeVisible();
  await expect(article.locator('audio')).toHaveAttribute('src', /^data:audio\//);
  const store = await waitForStore(session, (value) =>
    Object.values(value.collections.journalEntries ?? {}).some((entry) => entry.body === 'Photo and voice entry'),
  );
  const saved = journalEntriesOf(store).find((entry) => entry.body === 'Photo and voice entry');
  expect(saved?.attachments.map((attachment) => attachment.kind)).toEqual(['photo', 'voice']);
  expect(saved?.attachments[0]?.dataUrl).toMatch(/^data:image\/png;base64,/);
  expect(saved?.attachments[1]?.dataUrl).toMatch(/^data:audio\//);

  await article.getByRole('button', { name: 'Edit', exact: true }).click();
  const editRegion = region.getByRole('region', { name: 'Edit journal entry' });
  await expect(editRegion.getByRole('img', { name: 'note.png' })).toBeVisible();
  await editRegion.getByRole('button', { name: 'Remove photo', exact: true }).click();
  await expect(editRegion.getByRole('img', { name: 'note.png' })).toBeHidden();
  await editRegion.getByRole('button', { name: 'Save changes', exact: true }).click();
  await waitForStore(session, (value) => {
    const entry = journalEntriesOf(value).find((candidate) => candidate.body === 'Photo and voice entry');
    return entry?.attachments.length === 1 && entry.attachments[0]?.kind === 'voice';
  });
});

test('configures dictation in Journal settings, transcribes through the provider and falls back to a voice note', async () => {
  let receivedAuth: string | undefined;
  let receivedModel = '';
  let receivedPath = '';
  let failTranscription = false;
  server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      receivedAuth = request.headers.authorization;
      receivedPath = request.url ?? '';
      const body = Buffer.concat(chunks).toString('utf8');
      receivedModel = /name="model"\r\n\r\n([^\r\n]+)/.exec(body)?.[1] ?? '';
      if (failTranscription) {
        response.writeHead(500, { 'content-type': 'text/plain' });
        response.end('provider down');
        return;
      }
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ text: 'Dictated from the provider' }));
    });
  });
  await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', () => resolve()));
  const port = (server.address() as AddressInfo).port;

  session = await launchWithMedia();
  const { page } = session;

  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const settings = page.getByRole('dialog', { name: 'Settings' });
  await expect(settings).toBeVisible();
  await settings.getByRole('button', { name: 'Journal', exact: true }).click();
  await expect(settings.getByRole('heading', { name: 'Journal', exact: true })).toBeVisible();
  await expect(settings.getByRole('button', { name: /Local voice notes/ })).toHaveAttribute('aria-pressed', 'true');
  await settings.getByRole('button', { name: /OpenAI-compatible/ }).click();
  await settings.getByLabel('Transcription base URL').fill(`http://127.0.0.1:${port}/v1`);
  await settings.getByLabel('Transcription model').fill('whisper-1');
  await settings.getByLabel('Transcription API key').fill('test-key');
  await settings.getByRole('button', { name: 'Save provider', exact: true }).click();
  await expectToast(page, 'Transcription provider saved');
  await waitForStore(session, (value) => {
    const app = value.collections.appSettings?.app as
      | { journal?: { transcription?: { mode?: string; baseUrl?: string; model?: string; apiKey?: string } } }
      | undefined;
    return (
      app?.journal?.transcription?.mode === 'openai-compatible' &&
      app.journal.transcription.baseUrl === `http://127.0.0.1:${port}/v1` &&
      app.journal.transcription.model === 'whisper-1' &&
      app.journal.transcription.apiKey === 'test-key'
    );
  });
  await settings.getByRole('button', { name: 'Close settings', exact: true }).click();
  await expect(settings).toBeHidden();

  const region = await openJournal(page);
  const editor = region.getByRole('textbox', { name: 'Journal entry', exact: true });
  await expect(region.getByText('Dictation is on: recordings are transcribed by your provider.')).toBeVisible();
  await editor.fill('Existing note.');
  await recordVoiceNote(page, region);
  await expectToast(page, 'Dictation added');
  await expect(editor).toContainText('Existing note. Dictated from the provider');
  expect(receivedPath).toBe('/v1/audio/transcriptions');
  expect(receivedAuth).toBe('Bearer test-key');
  expect(receivedModel).toBe('whisper-1');
  await expect(region.getByRole('button', { name: 'Remove voice note', exact: true })).toHaveCount(0);
  await region.getByRole('button', { name: 'Add note', exact: true }).click();
  await expect(region.getByText('Existing note. Dictated from the provider')).toBeVisible();
  await waitForStore(session, (value) =>
    journalEntriesOf(value).some(
      (entry) => entry.body === 'Existing note. Dictated from the provider' && entry.attachments.length === 0,
    ),
  );

  failTranscription = true;
  await editor.fill('Fallback note');
  await recordVoiceNote(page, region);
  await expectToast(page, /Saved as a voice note instead\./);
  await expect(region.getByRole('button', { name: 'Remove voice note', exact: true })).toBeVisible();
  await expect(region.locator('audio')).toHaveAttribute('src', /^data:audio\//);
  await region.getByRole('button', { name: 'Add note', exact: true }).click();
  await waitForStore(session, (value) => {
    const entry = journalEntriesOf(value).find((candidate) => candidate.body === 'Fallback note');
    return entry?.attachments.length === 1 && entry.attachments[0]?.kind === 'voice';
  });

  failTranscription = false;
  await region.getByRole('button', { name: 'Brain dump', exact: true }).click();
  const panel = page.getByRole('region', { name: 'Brain dump' });
  await expect(panel).toBeVisible();
  await expect(panel.getByText('Dictation is on: recordings are transcribed by your provider.')).toBeVisible();
  await recordVoiceNote(page, panel);
  await expectToast(page, 'Dictation added');
  await expect(panel.getByLabel('Brain dump text')).toHaveValue('Dictated from the provider');
  await panel.getByRole('button', { name: 'Turn into tasks', exact: true }).click();
  await expect(panel.getByRole('list', { name: 'Brain dump drafts' })).toBeVisible();
  await panel.getByRole('button', { name: 'Add 1 task', exact: true }).click();
  await expect(panel).toBeHidden();
  await waitForStore(session, (value) =>
    Object.values(value.collections.tasks ?? {}).some((task) => task.title === 'Dictated from the provider'),
  );
});

test('brain dump saves screenshots and local voice notes with the journal entry', async () => {
  session = await launchWithMedia();
  const { page } = session;
  const region = await openJournal(page);

  await region.getByRole('button', { name: 'Brain dump', exact: true }).click();
  const panel = page.getByRole('region', { name: 'Brain dump' });
  await expect(panel).toBeVisible();
  await panel.getByLabel('Brain dump text').fill('Call the plumber tomorrow');
  await panel.getByLabel('Brain dump image').setInputFiles({ name: 'whiteboard.png', mimeType: 'image/png', buffer: PNG_BYTES });
  await expect(panel.getByRole('img', { name: 'whiteboard.png' })).toBeVisible();
  await panel.getByRole('button', { name: 'Turn into tasks', exact: true }).click();
  await expect(panel.getByRole('list', { name: 'Brain dump drafts' })).toBeVisible();
  await panel.getByRole('button', { name: 'Add 1 task', exact: true }).click();
  await expect(panel).toBeHidden();
  const article = region.locator('article').filter({ hasText: 'Call the plumber tomorrow' });
  await expect(article).toBeVisible();
  await expect(article.locator('img[alt="whiteboard.png"]')).toBeVisible();
  const store = await waitForStore(session, (value) =>
    journalEntriesOf(value).some((entry) => entry.title === 'Brain dump' && entry.attachments[0]?.kind === 'photo'),
  );
  expect(Object.values(store.collections.tasks ?? {}).some((task) => task.title === 'Call the plumber')).toBe(true);

  await region.getByRole('button', { name: 'Brain dump', exact: true }).click();
  const secondPanel = page.getByRole('region', { name: 'Brain dump' });
  await expect(secondPanel).toBeVisible();
  await recordVoiceNote(page, secondPanel);
  await expectToast(page, 'Saved as a voice note');
  await expect(secondPanel.locator('audio')).toHaveAttribute('src', /^data:audio\//);
  await secondPanel.getByRole('button', { name: 'Save to Journal', exact: true }).click();
  await expect(secondPanel).toBeHidden();
  await waitForStore(session, (value) => {
    const voiceEntry = journalEntriesOf(value).find((entry) => entry.attachments[0]?.kind === 'voice');
    return Boolean(voiceEntry && voiceEntry.title === 'Brain dump' && voiceEntry.body === 'Brain dump');
  });
});

test('turns a brain dump into tasks', async () => {
  session = await launchApp();
  const { page } = session;
  const region = await openJournal(page);

  await region.getByRole('button', { name: 'Brain dump', exact: true }).click();
  const panel = page.getByRole('region', { name: 'Brain dump' });
  await expect(panel).toBeVisible();
  await panel
    .getByLabel('Brain dump text')
    .fill('Backtest PMT strategy v4 for 90 min by friday\nEmail Sam about the invoice tomorrow');
  await panel.getByRole('button', { name: 'Turn into tasks', exact: true }).click();
  const drafts = panel.getByRole('list', { name: 'Brain dump drafts' });
  await expect(drafts).toBeVisible();
  await expect(drafts.getByLabel('Draft task title')).toHaveCount(2);
  await expect(drafts.getByLabel('Draft task title').first()).toHaveValue('Backtest PMT strategy v4');
  await panel.getByRole('button', { name: 'Add 2 tasks', exact: true }).click();
  await expect(panel).toBeHidden();

  const store = await waitForStore(session, (value) => {
    const tasks = Object.values(value.collections.tasks ?? {});
    return (
      tasks.some((task) => task.title === 'Backtest PMT strategy v4' && task.estimatedMinutes === 90) &&
      tasks.some((task) => task.title === 'Email Sam about the invoice')
    );
  });
  expect(Object.keys(store.collections.tasks ?? {}).length).toBeGreaterThanOrEqual(11);
});

test('imports every supported source through the import dialog and exports entries', async () => {
  session = await launchApp();
  const { page } = session;
  scratchDir = await mkdtemp(join(tmpdir(), 'superfocus-journal-'));
  const region = await openJournal(page);

  const md5 = '0123456789abcdef0123456789abcdef';
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 4, 5, 6]);
  const fixtures: { file: string; name: string; source: string; data: Buffer | string; text: string; badge: string; dayOnly?: boolean }[] = [
    {
      file: 'day-one.zip',
      name: 'Day One.zip',
      source: 'Day One',
      data: zipBuffer({
        'Day One.json': JSON.stringify({
          entries: [
            {
              uuid: 'day-one-1',
              creationDate: '2026-12-01T08:15:00Z',
              text: 'Day One memory',
              photos: [{ md5, type: 'jpeg' }],
            },
          ],
        }),
        [`photos/${md5}.jpeg`]: jpeg,
      }),
      text: 'Day One memory',
      badge: 'Imported from Day One',
    },
    {
      file: 'apple-journal.zip',
      name: 'Apple Journal.zip',
      source: 'Apple Journal',
      data: zipBuffer({
        '2026-12-04.html':
          '<html><body><div class="title">Morning pages</div><div class="bodyText"><p>Apple Journal memory</p></div><div class="assetGrid"><div class="gridItem assetType_photo"><img src="photos/desk.png"></div></div></body></html>',
        'photos/desk.png': PNG_BYTES,
      }),
      text: 'Apple Journal memory',
      badge: 'Imported from Apple Journal',
      dayOnly: true,
    },
    {
      file: 'notion.zip',
      name: 'Notion.zip',
      source: 'Notion',
      data: zipBuffer({
        'Export/Journal 2026-12-07 11111111111111111111111111111111.md': '# Notion page\n\nNotion memory',
      }),
      text: 'Notion memory',
      badge: 'Imported from Notion',
    },
    {
      file: 'obsidian.zip',
      name: 'Vault.zip',
      source: 'Obsidian',
      data: zipBuffer({
        'Vault/Daily/2026-12-05.md': '---\ndate: 2026-12-05\n---\n# Obsidian heading\n\nObsidian memory',
      }),
      text: 'Obsidian memory',
      badge: 'Imported from Obsidian',
    },
    {
      file: 'daylio.csv',
      name: 'daylio.csv',
      source: 'Daylio',
      data: 'full_date,time,weekday,mood,activities,note_title,note\n2026-12-03,08:30,Thursday,good,,Daylio title,Daylio memory\n',
      text: 'Daylio memory',
      badge: 'Imported from Daylio',
    },
    {
      file: 'evernote.enex',
      name: 'evernote.enex',
      source: 'Evernote',
      data: '<?xml version="1.0" encoding="UTF-8"?>\n<en-export><note><title>Evernote title</title><content><![CDATA[<en-note><div>Evernote memory</div></en-note>]]></content><created>20261201T080000Z</created></note></en-export>',
      text: 'Evernote memory',
      badge: 'Imported from Evernote',
    },
    {
      file: 'keep.zip',
      name: 'keep.zip',
      source: 'Google Keep',
      data: zipBuffer({
        'Takeout/Keep/note1.json': JSON.stringify({
          title: 'Keep title',
          textContent: 'Keep memory',
          createdTimestampUsec: 1798761600000000,
        }),
      }),
      text: 'Keep memory',
      badge: 'Imported from Google Keep',
    },
    {
      file: 'bear.bear2bk',
      name: 'backup.bear2bk',
      source: 'Bear',
      data: zipBuffer({
        'notes/note-1/info.json': JSON.stringify({
          'net.shinyfrog.bear': { uniqueIdentifier: 'bear-1', creationDate: '2026-12-11T09:00:00Z' },
        }),
        'notes/note-1/text.md': '# Bear title\n\nBear memory',
      }),
      text: 'Bear memory',
      badge: 'Imported from Bear',
    },
    {
      file: 'apple-notes.md',
      name: 'Morning pages.md',
      source: 'Apple Notes',
      data: '# December 10, 2026\n\nApple Notes memory',
      text: 'Apple Notes memory',
      badge: 'Imported from Apple Notes',
    },
    {
      file: 'markdown.md',
      name: '2026-11-15-trip.md',
      source: 'Markdown',
      data: 'Markdown memory',
      text: 'Markdown memory',
      badge: 'Imported from Markdown',
    },
    {
      file: 'superfocus-journal.json',
      name: 'superfocus-journal.json',
      source: 'Superfocus export',
      data: JSON.stringify({
        format: 'superfocus-journal',
        version: 1,
        exportedAt: '2026-12-26T12:00:00.000Z',
        entries: [
          {
            id: crypto.randomUUID(),
            body: 'Superfocus export memory',
            date: '2026-12-14',
            kind: 'note',
            createdAt: '2026-12-14T10:00:00.000Z',
            updatedAt: null,
            title: null,
            format: 'plain',
            showOnCalendar: false,
            tags: [],
            source: 'local',
            externalId: null,
          },
        ],
      }),
      text: 'Superfocus export memory',
      badge: 'Imported from JSON',
    },
    {
      file: 'journal.csv',
      name: 'journal.csv',
      source: 'CSV',
      data: 'date,title,notes\n2026-12-15,Winter note,CSV memory\n',
      text: 'CSV memory',
      badge: 'Imported from CSV',
    },
  ];

  const initialCount = journalEntriesOf(await waitForStore(session, () => true)).length;
  for (const [index, fixture] of fixtures.entries()) {
    const filePath = join(scratchDir, fixture.file);
    await writeFile(filePath, fixture.data);
    await region.getByRole('button', { name: 'Import', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Import entries' });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: fixture.source, exact: true }).click();
    await expect(dialog.getByText(`From ${fixture.source}`, { exact: true })).toBeVisible();
    await dialog.getByLabel('Journal import file').setInputFiles({ name: fixture.name, mimeType: 'application/octet-stream', buffer: Buffer.isBuffer(fixture.data) ? fixture.data : Buffer.from(fixture.data) });
    await expect(dialog.getByText('1 new entry', { exact: true })).toBeVisible();
    if (fixture.dayOnly) {
      await expect(
        dialog.getByText('Apple Journal saves the day, not the time, so these entries sit at the start of their day.'),
      ).toBeVisible();
      await expect(dialog.getByText('1 photo', { exact: true })).toBeVisible();
    }
    await dialog.getByRole('button', { name: 'Import 1 entry', exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(region.getByText(fixture.text, { exact: false })).toBeVisible();
    await expect(region.getByText(fixture.badge, { exact: true })).toBeVisible();
    await waitForStore(session, (value) => journalEntriesOf(value).length === initialCount + index + 1);
  }

  const store = await waitForStore(session, () => true);
  const sources = journalEntriesOf(store).map((entry) => entry.source);
  for (const source of ['day_one', 'apple_journal', 'notion', 'obsidian', 'daylio', 'evernote', 'google_keep', 'bear', 'apple_notes', 'markdown', 'json', 'csv']) {
    expect(sources).toContain(source);
  }

  await region.getByRole('button', { name: 'Import', exact: true }).click();
  let dialog = page.getByRole('dialog', { name: 'Import entries' });
  await dialog.getByRole('button', { name: 'Daylio', exact: true }).click();
  await dialog.getByLabel('Journal import file').setInputFiles(join(scratchDir, 'daylio.csv'));
  await expect(dialog.getByText('Everything in this export is already in your journal.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(dialog).toBeHidden();

  await region.getByRole('button', { name: 'Import', exact: true }).click();
  dialog = page.getByRole('dialog', { name: 'Import entries' });
  await dialog.getByRole('button', { name: 'Apple Journal', exact: true }).click();
  await dialog.getByLabel('Journal import file').setInputFiles({ name: 'broken.zip', mimeType: 'application/zip', buffer: Buffer.from([1, 2, 3, 4]) });
  await expect(dialog.getByRole('alert')).toContainText("Couldn't read that export. Check that it's the one from Apple Journal.");
  await dialog.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(dialog.getByRole('button', { name: 'Obsidian', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();

  await region.getByRole('button', { name: 'Export', exact: true }).click();
  await expectToast(page, /Exported 13 entries to/);
  const stamp = new Date().toISOString().slice(0, 10);
  const exported = JSON.parse(
    await readFile(join(session.userDataDir, 'exports', `superfocus-journal-${stamp}.json`), 'utf8'),
  ) as { format: string; entries: { body: string }[] };
  expect(exported.format).toBe('superfocus-journal');
  expect(exported.entries).toHaveLength(13);
  expect(exported.entries.some((entry) => entry.body === 'Superfocus export memory')).toBe(true);
});
