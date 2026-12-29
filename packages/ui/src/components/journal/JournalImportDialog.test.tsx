import { useState } from 'react';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { Toaster } from 'sonner';
import { describe, expect, it, vi } from 'vitest';
import { MemoryStorageAdapter, type JournalEntry } from '@superfocus/core';
import { createTestBridge } from '../../test/helpers';
import { renderWithProviders } from '../../test/render';
import { JournalImportDialog } from './JournalImportDialog';

const APPLE_ZIP_BASE64 =
  'UEsDBBQAAAAIAEm6nF2HCNEGiwAAANkAAAAPAAAAMjAyNi0xMi0wNC5odG1sZY87DsIwEESvYvkA8QUct4iCLhIlCvHKtvBP3hUit2exKUBppph5M9JoTykafS92N9qGp9jiijhLChRBmktpOWQn6uoAtWLgj/rUFniRNLqaaysEgnwDGPykVTXHEgvQqQXLrR/bsXMmSKLny17hVn2hwlRITmDbZtkNVBbwMdXsOBrrXx0vVL/0BlBLAwQUAAAACABJupxdMVtrxA0AAAALAAAADwAAAHBob3Rvcy9kZXNrLnBuZ+sM8HPn5ZLiYmRiBgBQSwECFAAUAAAACABJupxdhwjRBosAAADZAAAADwAAAAAAAAAAAAAAAAAAAAAAMjAyNi0xMi0wNC5odG1sUEsBAhQAFAAAAAgASbqcXTFba8QNAAAACwAAAA8AAAAAAAAAAAAAAAAAuAAAAHBob3Rvcy9kZXNrLnBuZ1BLBQYAAAAAAgACAHoAAADyAAAAAAA=';
const DAYONE_ZIP_BASE64 =
  'UEsDBBQAAAAIAEm6nF2DJrDDgwAAAKMAAAAMAAAARGF5IE9uZS5qc29uXY3BCsIwEER/RfbcwCbaWnP26s2T4iE2a4xgEuIWLMV/d4s3mdMwjzczUOIa6QX2PMM4Rg8WvJtUTqQ0NDBUchxz2jsmmQyaTmmjUB+xt7q1iCehmN4s6yHXFFNYFRfE2EC5Z84/9dO3AqA2603bbfuduw6ebv99UU1lOXoUCvC5SL5QSwMEFAAAAAgASbqcXRR0MX4JAAAABwAAACwAAABwaG90b3MvMDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWYuanBlZ/t/4/8DFlY2AFBLAQIUABQAAAAIAEm6nF2DJrDDgwAAAKMAAAAMAAAAAAAAAAAAAAAAAAAAAABEYXkgT25lLmpzb25QSwECFAAUAAAACABJupxdFHQxfgkAAAAHAAAALAAAAAAAAAAAAAAAAACtAAAAcGhvdG9zLzAxMjM0NTY3ODlhYmNkZWYwMTIzNDU2Nzg5YWJjZGVmLmpwZWdQSwUGAAAAAAIAAgCUAAAAAAEAAAAA';

function zipFile(name: string, base64: string): File {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return new File([bytes], name, { type: 'application/zip' });
}

function Harness({ onImported, bridge }: { onImported?: () => void; bridge?: ReturnType<typeof createTestBridge> }) {
  const [open, setOpen] = useState(true);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open import
      </button>
      <JournalImportDialog open={open} onClose={() => setOpen(false)} onImported={onImported ?? (() => undefined)} />
      <Toaster />
      <span data-testid="bridge-ready">{bridge ? 'yes' : 'no'}</span>
    </>
  );
}

function renderDialog(options: { bridge?: ReturnType<typeof createTestBridge> } = {}) {
  const storage = new MemoryStorageAdapter();
  const onImported = vi.fn();
  const view = renderWithProviders(<Harness onImported={onImported} bridge={options.bridge} />, {
    storage,
    environment: { platform: 'darwin', bridge: options.bridge ?? createTestBridge() },
  });
  return { ...view, onImported };
}

async function entriesIn(storage: MemoryStorageAdapter): Promise<JournalEntry[]> {
  return (await storage.list('journalEntries')) as unknown as JournalEntry[];
}

function openImport() {
  fireEvent.click(screen.getByRole('button', { name: 'Open import' }));
}

describe('JournalImportDialog', () => {
  it('lists every import source, opens help links through the bridge and goes back', async () => {
    const openExternal = vi.fn(async () => undefined);
    renderDialog({ bridge: createTestBridge({ openExternal }) });
    const dialog = await screen.findByRole('dialog', { name: 'Import entries' });
    for (const label of [
      'Day One',
      'Apple Journal',
      'Notion',
      'Obsidian',
      'Daylio',
      'Evernote',
      'Google Keep',
      'Bear',
      'Apple Notes',
      'Markdown',
      'Superfocus export',
      'CSV',
    ]) {
      expect(within(dialog).getByRole('button', { name: label })).toBeInTheDocument();
    }

    fireEvent.click(within(dialog).getByRole('button', { name: 'Day One' }));
    expect(within(dialog).getByText('From Day One')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: /How to export from Day One/ }));
    expect(openExternal).toHaveBeenCalledWith('https://dayoneapp.com/guides/tips-and-tutorials/exporting-entries/');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Back' }));
    expect(await within(dialog).findByRole('button', { name: 'Obsidian' })).toBeInTheDocument();
  });

  it('previews and imports an Apple Journal zip with photos and a day-only note', async () => {
    const { storage, onImported } = renderDialog();
    const dialog = await screen.findByRole('dialog', { name: 'Import entries' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Apple Journal' }));
    fireEvent.change(within(dialog).getByLabelText('Journal import file'), {
      target: { files: [zipFile('Apple Journal.zip', APPLE_ZIP_BASE64)] },
    });

    expect(await within(dialog).findByText('1 new entry')).toBeInTheDocument();
    expect(within(dialog).getByText('1 photo')).toBeInTheDocument();
    expect(within(dialog).getByText('Dec 2026')).toBeInTheDocument();
    expect(
      within(dialog).getByText('Apple Journal saves the day, not the time, so these entries sit at the start of their day.'),
    ).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Import 1 entry' }));
    await waitFor(() => expect(onImported).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Import entries' })).not.toBeInTheDocument());
    expect(await screen.findByText('Imported 1 entry')).toBeInTheDocument();

    const entries = await entriesIn(storage);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      body: 'Wrote three pages.',
      title: 'Morning pages',
      date: '2026-12-04',
      source: 'apple_journal',
      kind: 'imported',
    });
    expect(entries[0]?.attachments).toHaveLength(1);
    expect(entries[0]?.attachments[0]).toMatchObject({ kind: 'photo', name: 'desk.png' });
  });

  it('accepts a dropped Day One zip and imports its entry and photo', async () => {
    const { storage, onImported } = renderDialog();
    const dialog = await screen.findByRole('dialog', { name: 'Import entries' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Day One' }));
    const dropZone = within(dialog).getByText('Drop your export here').closest('div') as HTMLElement;
    fireEvent.drop(dropZone, { dataTransfer: { files: [zipFile('Day One.zip', DAYONE_ZIP_BASE64)] } });

    expect(await within(dialog).findByText('1 new entry')).toBeInTheDocument();
    expect(within(dialog).getByText('1 photo')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Import 1 entry' }));
    await waitFor(() => expect(onImported).toHaveBeenCalledTimes(1));
    const entries = await entriesIn(storage);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ body: 'Morning pages', source: 'day_one', date: '2026-12-01' });
    expect(entries[0]?.attachments).toHaveLength(1);
    expect(entries[0]?.attachments[0]).toMatchObject({ kind: 'photo', mimeType: 'image/jpeg' });
  });

  it('warns about undated entries and entries too long to import', async () => {
    const { storage, onImported } = renderDialog();
    let dialog = await screen.findByRole('dialog', { name: 'Import entries' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Daylio' }));
    const csv = `full_date,time,weekday,mood,activities,note_title,note
,08:30,Thursday,good,,,\n2026-12-03,08:30,Thursday,good,,Calm morning,"Had a calm day"
`;
    fireEvent.change(within(dialog).getByLabelText('Journal import file'), {
      target: { files: [new File([csv], 'daylio.csv', { type: 'text/csv' })] },
    });
    expect(await within(dialog).findByText('1 new entry')).toBeInTheDocument();
    expect(within(dialog).getByText('1 entry without a date, left out')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Back' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Back' }));
    dialog = screen.getByRole('dialog', { name: 'Import entries' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Markdown' }));
    const longBody = 'x'.repeat(20_001);
    fireEvent.change(within(dialog).getByLabelText('Journal import file'), {
      target: { files: [new File([longBody], '2026-12-16.md', { type: 'text/markdown' })] },
    });
    expect(await within(dialog).findByText('1 entry too long to import, left out')).toBeInTheDocument();
    expect(
      within(dialog).getByText('No entries found. Check that this is the export from Markdown.'),
    ).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Done' })).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: /^Import / })).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Import entries' })).not.toBeInTheDocument());
    expect(onImported).not.toHaveBeenCalled();
    expect(await entriesIn(storage)).toHaveLength(0);
  });

  it('says when everything in an export is already in the journal', async () => {
    const { storage } = renderDialog();
    const csv = `full_date,time,weekday,mood,activities,note_title,note
2026-12-03,08:30,Thursday,good,,Calm morning,"Had a calm day"
`;
    let dialog = await screen.findByRole('dialog', { name: 'Import entries' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Daylio' }));
    fireEvent.change(within(dialog).getByLabelText('Journal import file'), {
      target: { files: [new File([csv], 'daylio.csv', { type: 'text/csv' })] },
    });
    expect(await within(dialog).findByText('1 new entry')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Import 1 entry' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Import entries' })).not.toBeInTheDocument());
    expect(await entriesIn(storage)).toHaveLength(1);

    openImport();
    dialog = await screen.findByRole('dialog', { name: 'Import entries' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Daylio' }));
    fireEvent.change(within(dialog).getByLabelText('Journal import file'), {
      target: { files: [new File([csv], 'daylio.csv', { type: 'text/csv' })] },
    });
    expect(
      await within(dialog).findByText('Everything in this export is already in your journal.'),
    ).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Done' })).toBeInTheDocument();
    expect(await entriesIn(storage)).toHaveLength(1);
  });

  it('reports a broken export and lets the user pick another source', async () => {
    renderDialog();
    const dialog = await screen.findByRole('dialog', { name: 'Import entries' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Apple Journal' }));
    fireEvent.change(within(dialog).getByLabelText('Journal import file'), {
      target: { files: [new File([new Uint8Array([1, 2, 3, 4])], 'broken.zip', { type: 'application/zip' })] },
    });
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      "Couldn't read that export. Check that it's the one from Apple Journal. That archive could not be opened.",
    );
    fireEvent.click(within(dialog).getByRole('button', { name: 'Back' }));
    expect(await within(dialog).findByRole('button', { name: 'CSV' })).toBeInTheDocument();
  });

  it('imports a Superfocus export under its own source label', async () => {
    const { storage, onImported } = renderDialog();
    const dialog = await screen.findByRole('dialog', { name: 'Import entries' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Superfocus export' }));
    const exported = JSON.stringify({
      format: 'superfocus-journal',
      version: 1,
      exportedAt: '2026-12-26T15:00:00.000Z',
      entries: [
        {
          id: 'entry-1',
          body: 'From my own export',
          date: '2026-12-14',
          kind: 'note',
          createdAt: '2026-12-14T10:00:00.000Z',
          updatedAt: null,
          title: null,
          format: 'markdown',
          showOnCalendar: false,
          tags: [],
          attachments: [],
          source: 'local',
          externalId: null,
        },
      ],
    });
    fireEvent.change(within(dialog).getByLabelText('Journal import file'), {
      target: { files: [new File([exported], 'superfocus-journal.json', { type: 'application/json' })] },
    });
    expect(await within(dialog).findByText('1 new entry')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Import 1 entry' }));
    await waitFor(() => expect(onImported).toHaveBeenCalledTimes(1));
    const entries = await entriesIn(storage);
    expect(entries[0]).toMatchObject({ body: 'From my own export', date: '2026-12-14' });
  });
});
