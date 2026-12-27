import { expect, test, type Page } from '@playwright/test';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expectToast, launchApp, navRail, viewButton, waitForStore, type AppSession } from './helpers';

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

async function openJournal(page: Page) {
  await navRail(page).getByRole('button', { name: 'Journal', exact: true }).click();
  const region = page.getByRole('region', { name: 'Journal', exact: true });
  await expect(region).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Journal', level: 1 })).toBeVisible();
  return region;
}

test('adds quick notes, composes markdown, shows on calendar, edits and deletes', async () => {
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
  await editor.evaluate((element) => {
    const textarea = element as HTMLTextAreaElement;
    textarea.focus();
    textarea.setSelectionRange(0, 5);
  });
  await region.getByRole('button', { name: 'Bold', exact: true }).click();
  await expect(editor).toHaveValue('**Today** I shipped the journal.');
  await region.getByLabel('Entry kind').selectOption('reflection');
  await region.getByLabel('Show on calendar').check();
  await region.getByRole('button', { name: 'Add note', exact: true }).click();

  const article = region.locator('article').filter({ hasText: 'I shipped the journal.' });
  await expect(article).toBeVisible();
  await expect(article.getByText('Reflection', { exact: true })).toBeVisible();
  await expect(article.getByText('On calendar', { exact: true })).toBeVisible();
  await expect(article.locator('strong')).toHaveText('Today');
  const store = await waitForStore(session, (value) =>
    Object.values(value.collections.journalEntries ?? {}).some(
      (entry) => entry.kind === 'reflection' && entry.showOnCalendar === true && entry.format === 'markdown',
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

  await highlighted.getByRole('button', { name: 'Edit', exact: true }).click();
  const editRegion = region.getByRole('region', { name: 'Edit journal entry' });
  await expect(editRegion).toBeVisible();
  await editRegion.getByRole('textbox', { name: 'Journal entry', exact: true }).fill('Edited reflection about the launch');
  await editRegion.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(region.getByText('Edited reflection about the launch')).toBeVisible();
  await waitForStore(session, (value) =>
    Object.values(value.collections.journalEntries ?? {}).some(
      (entry) => entry.body === 'Edited reflection about the launch' && Boolean(entry.updatedAt),
    ),
  );

  const edited = region.locator('article').filter({ hasText: 'Edited reflection about the launch' });
  await edited.getByRole('button', { name: 'Delete', exact: true }).click();
  await edited.getByRole('button', { name: 'Confirm delete', exact: true }).click();
  await expect(region.getByText('Edited reflection about the launch')).toBeHidden();
  await waitForStore(session, (value) => Object.keys(value.collections.journalEntries ?? {}).length === 2);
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

test('imports a journal export and exports entries to the exports folder', async () => {
  session = await launchApp();
  const { page } = session;
  scratchDir = await mkdtemp(join(tmpdir(), 'superfocus-journal-'));
  const region = await openJournal(page);

  const importFile = join(scratchDir, 'superfocus-journal.json');
  await writeFile(
    importFile,
    JSON.stringify({
      format: 'superfocus-journal',
      version: 1,
      exportedAt: '2026-12-26T12:00:00.000Z',
      entries: [
        {
          id: crypto.randomUUID(),
          body: 'Imported from my old journal',
          date: '2026-12-20',
          kind: 'note',
          createdAt: '2026-12-20T10:00:00.000Z',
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
    'utf8',
  );

  await region.getByRole('button', { name: 'Import', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Import journal entries' });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('Journal import file').setInputFiles(importFile);
  await expect(dialog.getByText('1 entry ready')).toBeVisible();
  await expect(dialog.getByText(/Detected: Superfocus journal export/)).toBeVisible();
  await dialog.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(region.getByText('Imported from my old journal')).toBeVisible();
  await expect(region.getByText('Imported from JSON', { exact: true })).toBeVisible();
  await waitForStore(session, (value) => Object.keys(value.collections.journalEntries ?? {}).length === 2);

  await region.getByRole('button', { name: 'Export', exact: true }).click();
  await expectToast(page, /Exported 2 entries to/);
  const stamp = new Date().toISOString().slice(0, 10);
  const exported = JSON.parse(
    await readFile(join(session.userDataDir, 'exports', `superfocus-journal-${stamp}.json`), 'utf8'),
  ) as { format: string; entries: { body: string }[] };
  expect(exported.format).toBe('superfocus-journal');
  expect(exported.entries).toHaveLength(2);
  expect(exported.entries.some((entry) => entry.body === 'Imported from my old journal')).toBe(true);
});

test('imports Evernote ENEX and generic CSV files', async () => {
  session = await launchApp();
  const { page } = session;
  scratchDir = await mkdtemp(join(tmpdir(), 'superfocus-journal-'));
  const region = await openJournal(page);

  const enexFile = join(scratchDir, 'evernote.enex');
  await writeFile(
    enexFile,
    '<?xml version="1.0" encoding="UTF-8"?>\n<en-export><note><title>Morning pages</title><content><![CDATA[<en-note><div>Wrote three pages.</div></en-note>]]></content><created>20261201T080000Z</created></note></en-export>',
    'utf8',
  );
  await region.getByRole('button', { name: 'Import', exact: true }).click();
  let dialog = page.getByRole('dialog', { name: 'Import journal entries' });
  await dialog.getByLabel('Journal import file').setInputFiles(enexFile);
  await expect(dialog.getByText('1 entry ready')).toBeVisible();
  await expect(dialog.getByText(/Detected: Evernote/)).toBeVisible();
  await dialog.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(region.getByText('Wrote three pages.')).toBeVisible();
  await expect(region.getByText('Imported from Evernote', { exact: true })).toBeVisible();

  const csvFile = join(scratchDir, 'journal.csv');
  await writeFile(csvFile, 'date,title,notes\n26/12/2026,Winter note,First line\n', 'utf8');
  await region.getByRole('button', { name: 'Import', exact: true }).click();
  dialog = page.getByRole('dialog', { name: 'Import journal entries' });
  await dialog.getByLabel('Journal import file').setInputFiles(csvFile);
  await expect(dialog.getByText('1 entry ready')).toBeVisible();
  await expect(dialog.getByText(/Detected: CSV/)).toBeVisible();
  await dialog.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(region.getByText('First line')).toBeVisible();
  await expect(region.getByText('Imported from CSV', { exact: true })).toBeVisible();
  await waitForStore(session, (value) => Object.keys(value.collections.journalEntries ?? {}).length === 3);
});
