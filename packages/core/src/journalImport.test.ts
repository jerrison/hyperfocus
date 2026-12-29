import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import {
  bytesToBase64,
  importJournalEntries,
  parseJournalImport,
  parseJournalImportFiles,
  previewJournalImport,
  type JournalImportFile,
} from './journalImport';
import { createJournalEntry, exportJournalJson } from './journal';
import { MemoryStorageAdapter } from './storage';
import { createLocalStore } from './store';

const NOW = new Date('2026-12-26T15:00:00.000Z');

function file(name: string, contents: string | Uint8Array): JournalImportFile {
  return { name, bytes: typeof contents === 'string' ? strToU8(contents) : contents };
}

function zip(files: Record<string, string | Uint8Array>): Uint8Array {
  const entries: Record<string, Uint8Array> = {};
  for (const [name, value] of Object.entries(files)) {
    entries[name] = typeof value === 'string' ? strToU8(value) : value;
  }
  return zipSync(entries);
}

const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const JPEG_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 4, 5, 6]);

describe('Day One import', () => {
  it('reads entries and photos from a Day One zip export', () => {
    const md5 = '0123456789abcdef0123456789abcdef';
    const archive = zip({
      'Day One.json': JSON.stringify({
        entries: [
          {
            uuid: 'day-one-1',
            creationDate: '2026-12-01T08:15:00Z',
            text: 'Morning pages with \\*escaped\\* marks',
            tags: ['morning', 'calm day'],
            photos: [
              { md5, type: 'jpeg' },
              { md5: 'ffffffffffffffffffffffffffffffff', type: 'png' },
            ],
          },
          {
            uuid: 'day-one-2',
            creationDate: '2026-12-02T08:15:00Z',
            isAllDay: true,
            timeZone: 'America/Los_Angeles',
            text: 'All day note',
          },
          { uuid: 'day-one-3', creationDate: '2026-12-03T08:15:00Z', text: '' },
        ],
      }),
      [`photos/${md5}.jpeg`]: JPEG_BYTES,
    });
    const result = parseJournalImportFiles([{ name: 'Day One.zip', bytes: archive }], 'day_one');
    expect(result.format).toBe('day_one');
    expect(result.entries).toHaveLength(2);
    expect(result.skipped).toBe(1);
    expect(result.photos).toBe(1);
    const [first, second] = result.entries;
    expect(first).toMatchObject({
      externalId: 'day-one-1',
      date: '2026-12-01',
      source: 'day_one',
      format: 'markdown',
      kind: 'imported',
      tags: ['morning', 'calm day'],
    });
    expect(first?.body).toBe('Morning pages with *escaped* marks\n\n#morning #calm-day');
    expect(first?.attachments).toHaveLength(1);
    expect(first?.attachments?.[0]).toMatchObject({
      kind: 'photo',
      name: `${md5}.jpeg`,
      mimeType: 'image/jpeg',
      dataUrl: `data:image/jpeg;base64,${bytesToBase64(JPEG_BYTES)}`,
    });
    expect(second?.date).toBe('2026-12-02');
    expect(second?.body).toBe('All day note');
  });

  it('dedupes re-imports by Day One uuid', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    const json = JSON.stringify({
      entries: [{ uuid: 'same', creationDate: '2026-12-01T08:15:00Z', text: 'Once' }],
    });
    const result = parseJournalImportFiles([file('Day One.json', json)], 'day_one');
    const first = await importJournalEntries(store, result, NOW);
    expect(first.imported).toBe(1);
    const second = await importJournalEntries(store, parseJournalImportFiles([file('Day One.json', json)], 'day_one'), NOW);
    expect(second.imported).toBe(0);
    expect(second.skipped).toBe(1);
  });
});

describe('Apple Journal import', () => {
  it('reads HTML entries with photos and skips index and undated pages', () => {
    const archive = zip({
      'index.html': '<html><body>Index</body></html>',
      '2026-12-04.html': `<html><body>
        <div class="title">Morning pages</div>
        <div class="bodyText"><p>Wrote three pages.</p><p>Felt clear.</p></div>
        <div class="assetGrid">
          <div class="gridItem assetType_photo"><img src="photos/desk.png"></div>
          <div class="gridItem assetType_video"><img src="photos/clip.png"></div>
          <div class="gridItem assetType_livePhoto"><img src="photos/walk.png"></div>
        </div>
      </body></html>`,
      'photos/desk.png': PNG_BYTES,
      'photos/walk.png': PNG_BYTES,
      'photos/clip.png': PNG_BYTES,
      'undated.html': '<html><body><div class="bodyText">No date</div></body></html>',
    });
    const result = parseJournalImportFiles([{ name: 'Apple Journal.zip', bytes: archive }], 'apple_journal');
    expect(result.format).toBe('apple_journal');
    expect(result.entries).toHaveLength(1);
    expect(result.undated).toBe(1);
    expect(result.photos).toBe(2);
    expect(result.entries[0]).toMatchObject({
      externalId: '2026-12-04.html',
      date: '2026-12-04',
      title: 'Morning pages',
      source: 'apple_journal',
      format: 'plain',
    });
    expect(result.entries[0]?.body).toBe('Wrote three pages.\n\nFelt clear.');
    expect(result.entries[0]?.attachments?.map((item) => item.name)).toEqual(['desk.png', 'walk.png']);
  });

  it('falls back to p2 and p3 paragraphs and marks day-only previews', () => {
    const archive = zip({
      '2026-12-05.html': '<html><body><div class="p2">First line</div><div class="p3">Second line</div></body></html>',
    });
    const result = parseJournalImportFiles([{ name: 'Apple Journal.zip', bytes: archive }], 'apple_journal');
    expect(result.entries[0]?.body).toBe('First line\nSecond line');
    const preview = previewJournalImport([], result);
    expect(preview.dayOnly).toBe(true);
    expect(preview.first).toBe('2026-12-05');
    expect(preview.last).toBe('2026-12-05');
  });
});

describe('Markdown family imports', () => {
  it('imports an Obsidian vault zip with frontmatter, markdown and images', () => {
    const archive = zip({
      'Vault/Daily/2026-12-05.md': `---
date: 2026-12-05
tags: [daily]
---
# Morning pages

**Bold** reflection with [a link](https://example.com) ![](attachments/desk.png) and ![[walk.png]]

2 photos
`,
      'Vault/attachments/desk.png': PNG_BYTES,
      'Vault/other/walk.png': PNG_BYTES,
      'Vault/notes/2026-12-06.md': '# Evening reflection\n\nQuiet dinner at home.',
    });
    const result = parseJournalImportFiles([{ name: 'Vault.zip', bytes: archive }], 'obsidian');
    expect(result.format).toBe('obsidian');
    expect(result.entries).toHaveLength(2);
    expect(result.photos).toBe(2);
    const morning = result.entries.find((entry) => entry.date === '2026-12-05');
    expect(morning).toMatchObject({ source: 'obsidian', format: 'markdown', title: 'Morning pages' });
    expect(morning?.body).toBe('**Bold** reflection with [a link](https://example.com) and');
    expect(morning?.attachments?.map((item) => item.name).sort()).toEqual(['desk.png', 'walk.png']);
    const evening = result.entries.find((entry) => entry.date === '2026-12-06');
    expect(evening?.title).toBe('Evening reflection');
    expect(evening?.body).toBe('Quiet dinner at home.');
  });

  it('imports Notion markdown exports with 32-character page ids in file names', () => {
    const archive = zip({
      'Export/Journal 2026-12-07 11111111111111111111111111111111.md':
        '# Morning pages\n\nWalked by the river and wrote a page.',
      'Export/Journal 2026-12-07 11111111111111111111111111111111/photo.png': PNG_BYTES,
    });
    const withPhoto = zip({
      'Export/Journal 2026-12-07 11111111111111111111111111111111.md':
        '# Morning pages\n\nWalked by the river. ![river](Journal 2026-12-07 11111111111111111111111111111111/photo.png)',
      'Export/Journal 2026-12-07 11111111111111111111111111111111/photo.png': PNG_BYTES,
    });
    void archive;
    const result = parseJournalImportFiles([{ name: 'Notion.zip', bytes: withPhoto }], 'notion');
    expect(result.entries).toHaveLength(1);
    expect(result.entries[0]).toMatchObject({
      source: 'notion',
      date: '2026-12-07',
      title: 'Morning pages',
      format: 'markdown',
    });
    expect(result.entries[0]?.body).toBe('Walked by the river.');
    expect(result.entries[0]?.attachments).toHaveLength(1);
  });

  it('imports multi-entry markdown files with dated headings and times', () => {
    const markdown = `# 2026-12-08

Morning pages.

## Afternoon check-in (14:30)

Coffee with Sam.

# December 9, 2026 — Launch day

Shipped the update.
`;
    const result = parseJournalImportFiles([file('journal.md', markdown)], 'markdown');
    expect(result.entries).toHaveLength(3);
    expect(result.entries.map((entry) => entry.date)).toEqual(['2026-12-08', '2026-12-08', '2026-12-09']);
    expect(result.entries[1]?.title).toBe('Afternoon check-in');
    expect(result.entries[1]?.createdAt.startsWith('2026-12-08')).toBe(true);
    expect(result.entries[2]?.title).toBe('Launch day');
    expect(result.entries[2]?.body).toBe('Shipped the update.');
  });

  it('imports Apple Notes markdown with dates in the title and skips undated notes', () => {
    const files = [
      file('Morning pages.md', '# December 10, 2026\n\nNotes exported from Apple Notes.'),
      file('Ideas.md', '# Ideas\n\nNo date anywhere.'),
    ];
    const result = parseJournalImportFiles(files, 'apple_notes');
    expect(result.format).toBe('apple_notes');
    expect(result.entries).toHaveLength(1);
    expect(result.entries[0]).toMatchObject({ date: '2026-12-10', title: null, source: 'apple_notes' });
    expect(result.entries[0]?.body).toBe('Notes exported from Apple Notes.');
    expect(result.undated).toBe(1);
  });

  it('imports Bear backups with info.json metadata and inline images', () => {
    const archive = zip({
      'notes/note-1/info.json': JSON.stringify({
        'net.shinyfrog.bear': {
          uniqueIdentifier: 'bear-1',
          creationDate: '2026-12-11T09:00:00Z',
          trashed: false,
        },
      }),
      'notes/note-1/text.md': '# Ski trip\n\nSnowed all day. ![](photo.png)',
      'notes/note-1/photo.png': PNG_BYTES,
      'notes/note-2/info.json': JSON.stringify({
        'net.shinyfrog.bear': { uniqueIdentifier: 'bear-2', creationDate: '2026-12-12T09:00:00Z', trashed: true },
      }),
      'notes/note-2/text.md': 'Deleted note',
    });
    const result = parseJournalImportFiles([{ name: 'backup.bear2bk', bytes: archive }], 'bear');
    expect(result.format).toBe('bear');
    expect(result.entries).toHaveLength(1);
    expect(result.entries[0]).toMatchObject({
      externalId: 'bear-1',
      date: '2026-12-11',
      source: 'bear',
      format: 'markdown',
    });
    expect(result.entries[0]?.body).toBe('# Ski trip\n\nSnowed all day.');
    expect(result.entries[0]?.attachments).toHaveLength(1);
  });

  it('detects day-first dates from ambiguous values', () => {
    const files = [file('2026-12-13.md', '# 13/12/2026 — Day-first\n\nParsed with day-first order.')];
    const result = parseJournalImportFiles(files, 'markdown');
    expect(result.entries).toHaveLength(1);
    expect(result.entries[0]?.date).toBe('2026-12-13');
    expect(result.entries[0]?.title).toBe('Day-first');
  });
});

describe('Daylio, Evernote, Google Keep, Superfocus and CSV imports', () => {
  it('reads Daylio CSV mood, activities and notes with times', () => {
    const csv = `full_date,time,weekday,mood,activities,note_title,note
2026-12-03,08:30,Thursday,good,Work|Exercise,Calm morning,"Had a calm day, with a comma"
`;
    const result = parseJournalImportFiles([file('daylio.csv', csv)], 'daylio');
    expect(result.format).toBe('daylio');
    expect(result.entries).toHaveLength(1);
    expect(result.entries[0]?.date).toBe('2026-12-03');
    expect(result.entries[0]?.body).toBe('Calm morning\n\nHad a calm day, with a comma\nMood: good\nActivities: Work, Exercise');
  });

  it('reads Evernote ENEX notes with tags and image resources', () => {
    const enex = `<?xml version="1.0" encoding="UTF-8"?>
<en-export>
<note>
  <title>Morning pages</title>
  <content><![CDATA[<en-note><div>Wrote three pages.</div></en-note>]]></content>
  <created>20261201T080000Z</created>
  <tag>journal</tag>
  <resource>
    <mime>image/png</mime>
    <file-name>desk.png</file-name>
    <data>${bytesToBase64(PNG_BYTES)}</data>
  </resource>
</note>
</en-export>`;
    const result = parseJournalImportFiles([file('evernote.enex', enex)], 'evernote');
    expect(result.entries).toHaveLength(1);
    expect(result.entries[0]).toMatchObject({ title: 'Morning pages', date: '2026-12-01', source: 'evernote' });
    expect(result.entries[0]?.body).toBe('Wrote three pages.\n\n#journal');
    expect(result.entries[0]?.attachments?.[0]).toMatchObject({ name: 'desk.png', mimeType: 'image/png' });
  });

  it('keeps Evernote notes that contain only image resources', () => {
    const enex = `<?xml version="1.0" encoding="UTF-8"?>
<en-export>
<note>
  <title>Whiteboard</title>
  <content><![CDATA[<en-note></en-note>]]></content>
  <created>20261202T080000Z</created>
  <resource>
    <mime>image/png</mime>
    <file-name>board.png</file-name>
    <data>${bytesToBase64(PNG_BYTES)}</data>
  </resource>
</note>
</en-export>`;
    const result = parseJournalImportFiles([file('evernote.enex', enex)], 'evernote');
    expect(result.entries).toHaveLength(1);
    expect(result.entries[0]).toMatchObject({ title: 'Whiteboard', date: '2026-12-02', body: '' });
    expect(result.entries[0]?.attachments?.[0]).toMatchObject({ name: 'board.png' });
  });

  it('reads a Google Keep Takeout zip with checklists, labels and attachments', () => {
    const archive = zip({
      'Takeout/Keep/note1.json': JSON.stringify({
        title: 'Groceries',
        textContent: 'For the week',
        createdTimestampUsec: 1798761600000000,
        listContent: [
          { text: 'Milk', isChecked: true },
          { text: 'Bread', isChecked: false },
        ],
        labels: [{ name: 'home' }],
        attachments: [{ filePath: 'note1.png' }],
        isTrashed: false,
      }),
      'Takeout/Keep/note1.png': PNG_BYTES,
      'Takeout/Keep/trashed.json': JSON.stringify({
        title: 'Old',
        textContent: 'Trashed',
        createdTimestampUsec: 1798761600000000,
        isTrashed: true,
      }),
    });
    const result = parseJournalImportFiles([{ name: 'keep.zip', bytes: archive }], 'google_keep');
    expect(result.format).toBe('google_keep');
    expect(result.entries).toHaveLength(1);
    expect(result.entries[0]).toMatchObject({ title: 'Groceries', source: 'google_keep', tags: ['home'], format: 'markdown' });
    expect(result.entries[0]?.body).toBe('For the week\n\n- [x] Milk\n- Bread');
    expect(result.entries[0]?.attachments).toHaveLength(1);
  });

  it('imports a Superfocus journal export with attachments', () => {
    const attachment = {
      id: 'photo-1',
      kind: 'photo',
      dataUrl: 'data:image/png;base64,AAAA',
      name: 'desk.png',
      mimeType: 'image/png',
      durationMs: null,
      transcript: null,
      createdAt: NOW.toISOString(),
    };
    const json = JSON.stringify({
      format: 'superfocus-journal',
      version: 1,
      exportedAt: NOW.toISOString(),
      entries: [
        {
          id: crypto.randomUUID(),
          body: 'From my own export',
          date: '2026-12-14',
          kind: 'note',
          createdAt: NOW.toISOString(),
          updatedAt: null,
          title: null,
          format: 'plain',
          showOnCalendar: false,
          tags: [],
          attachments: [attachment],
          source: 'local',
          externalId: null,
        },
      ],
    });
    const result = parseJournalImportFiles([file('superfocus-journal.json', json)], 'superfocus');
    expect(result.format).toBe('superfocus-journal');
    expect(result.entries[0]?.body).toBe('From my own export');
    expect(result.entries[0]?.attachments).toEqual([attachment]);
  });

  it('imports generic CSV files', () => {
    const csv = 'date,title,notes\n2026-12-15,Winter note,"First line\nSecond line"\n';
    const result = parseJournalImportFiles([file('journal.csv', csv)], 'csv');
    expect(result.format).toBe('csv');
    expect(result.entries[0]).toMatchObject({ date: '2026-12-15', title: 'Winter note', source: 'csv' });
    expect(result.entries[0]?.body).toBe('First line\nSecond line');
  });
});

describe('import previews and safety', () => {
  it('rejects broken archives and skips entries that are too long', () => {
    expect(() => parseJournalImportFiles([{ name: 'broken.zip', bytes: new Uint8Array([1, 2, 3, 4]) }], 'markdown')).toThrow(
      'That archive could not be opened.',
    );
    const longBody = 'x'.repeat(20_001);
    const result = parseJournalImportFiles([file('2026-12-16.md', longBody)], 'markdown');
    expect(result.entries).toHaveLength(0);
    expect(result.tooLong).toBe(1);
  });

  it('skips photos over the size limit', () => {
    const huge = new Uint8Array(5 * 1024 * 1024 + 1);
    const archive = zip({
      'notes/note-1/info.json': JSON.stringify({
        'net.shinyfrog.bear': { uniqueIdentifier: 'bear-1', creationDate: '2026-12-11T09:00:00Z' },
      }),
      'notes/note-1/text.md': 'Note with huge image ![](huge.png)',
      'notes/note-1/huge.png': huge,
    });
    const result = parseJournalImportFiles([{ name: 'backup.bear2bk', bytes: archive }], 'bear');
    expect(result.entries).toHaveLength(1);
    expect(result.photos).toBe(0);
  });

  it('summarises new, known, photo and range counts for the preview', () => {
    const files = [
      file('2026-12-17.md', 'New one'),
      file('2026-12-18.md', 'Already there'),
    ];
    const result = parseJournalImportFiles(files, 'markdown');
    const preview = previewJournalImport(
      [{ externalId: '2026-12-18.md', date: '2026-12-18', body: 'Already there' }],
      result,
    );
    expect(preview.newEntries).toHaveLength(1);
    expect(preview.known).toBe(1);
    expect(preview.first).toBe('2026-12-17');
    expect(preview.last).toBe('2026-12-17');
    expect(preview.photos).toBe(0);
    expect(preview.dayOnly).toBe(false);
  });

  it('keeps the preamble before the first dated heading', () => {
    const markdown = '# My Journal\n\nIntro before dates.\n\n# 2026-12-05\n\nMorning pages.';
    const result = parseJournalImportFiles([file('journal.md', markdown)], 'markdown');
    expect(result.entries).toHaveLength(1);
    expect(result.entries[0]?.date).toBe('2026-12-05');
    expect(result.entries[0]?.body).toContain('Intro before dates.');
    expect(result.entries[0]?.body).toContain('Morning pages.');
  });

  it('ignores updated and metadata frontmatter keys when choosing a date', () => {
    const markdown = `---
updated: 2026-12-06
metadata: 2026-12-07
---
Trip notes.`;
    const result = parseJournalImportFiles([file('2026-12-05-trip.md', markdown)], 'markdown');
    expect(result.entries).toHaveLength(1);
    expect(result.entries[0]?.date).toBe('2026-12-05');
    expect(result.entries[0]?.body).toBe('Trip notes.');
  });

  it('caps photos per entry across importers', () => {
    const images: Record<string, string | Uint8Array> = {};
    const refs: string[] = [];
    for (let index = 0; index < 12; index += 1) {
      images[`p${index}.png`] = PNG_BYTES;
      refs.push(`![](p${index}.png)`);
    }
    const result = parseJournalImportFiles(
      [{ name: 'trip.zip', bytes: zip({ '2026-12-09.md': `Photos ${refs.join(' ')}`, ...images }) }],
      'markdown',
    );
    expect(result.entries).toHaveLength(1);
    expect(result.entries[0]?.attachments).toHaveLength(10);
    expect(result.photos).toBe(10);
  });

  it('imports attachment-only Superfocus entries and keeps distinct entries with the same date and body', async () => {
    const photo = {
      id: 'photo-1',
      kind: 'photo' as const,
      dataUrl: 'data:image/png;base64,AAAA',
      name: 'desk.png',
      mimeType: 'image/png',
      durationMs: null,
      transcript: null,
      createdAt: '2026-12-01T08:15:00.000Z',
    };
    const json = JSON.stringify({
      format: 'superfocus-journal',
      version: 1,
      entries: [
        { id: 'only-photo', date: '2026-12-01', body: '', attachments: [photo] },
        { id: 'same-a', date: '2026-12-02', body: 'Same words' },
        { id: 'same-b', date: '2026-12-02', body: 'Same words' },
      ],
    });
    const parsed = parseJournalImportFiles([file('journal.json', json)], 'superfocus');
    expect(parsed.entries).toHaveLength(3);
    expect(parsed.entries[0]?.attachments).toHaveLength(1);
    const store = createLocalStore(new MemoryStorageAdapter());
    const preview = previewJournalImport([], parsed);
    expect(preview.newEntries).toHaveLength(3);
    const result = await importJournalEntries(store, parsed, NOW);
    expect(result.imported).toBe(3);
    expect(result.skipped).toBe(0);
    const saved = await store.journalEntries.list();
    expect(saved).toHaveLength(3);
    expect(saved.filter((entry) => entry.body === 'Same words')).toHaveLength(2);
    expect(saved.some((entry) => entry.body === '' && entry.attachments.length === 1)).toBe(true);
  });

  it('does not duplicate local entries when re-importing a Superfocus export into the same store', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    const entry = createJournalEntry({ body: 'Local note', date: '2026-12-04', now: NOW });
    await store.journalEntries.save(entry);
    const json = exportJournalJson([entry], NOW);
    const parsed = parseJournalImportFiles([file('superfocus-journal.json', json)], 'superfocus');
    expect(parsed.entries).toHaveLength(1);
    const preview = previewJournalImport(await store.journalEntries.list(), parsed);
    expect(preview.newEntries).toHaveLength(0);
    const result = await importJournalEntries(store, parsed, NOW);
    expect(result.imported).toBe(0);
    expect(result.skipped).toBe(1);
    expect(await store.journalEntries.list()).toHaveLength(1);
  });

  it('dedupes duplicate entries within one import preview and import', async () => {
    const result = {
      format: 'csv',
      source: 'csv' as const,
      entries: [
        {
          externalId: null,
          date: '2026-12-03' as const,
          body: 'Duplicate note',
          title: null,
          kind: 'imported' as const,
          format: 'plain' as const,
          source: 'csv' as const,
          createdAt: '2026-12-03T12:00:00.000Z',
          tags: [],
          showOnCalendar: false,
        },
        {
          externalId: null,
          date: '2026-12-03' as const,
          body: 'Duplicate note',
          title: null,
          kind: 'imported' as const,
          format: 'plain' as const,
          source: 'csv' as const,
          createdAt: '2026-12-03T12:00:00.000Z',
          tags: [],
          showOnCalendar: false,
        },
      ],
      skipped: 0,
      undated: 0,
      tooLong: 0,
      photos: 0,
    };
    const preview = previewJournalImport([], result);
    expect(preview.newEntries).toHaveLength(1);
    expect(preview.known).toBe(1);
    const store = createLocalStore(new MemoryStorageAdapter());
    const imported = await importJournalEntries(store, result, NOW);
    expect(imported.imported).toBe(1);
    expect(imported.skipped).toBe(1);
  });

  it('keeps entries from two archives that share inner file names', () => {
    const archive = (uuid: string, text: string) =>
      zip({
        'Day One.json': JSON.stringify({ entries: [{ uuid, creationDate: '2026-12-01T08:15:00Z', text }] }),
      });
    const result = parseJournalImportFiles(
      [
        { name: 'Day One.zip', bytes: archive('one', 'First archive') },
        { name: 'Day One (1).zip', bytes: archive('two', 'Second archive') },
      ],
      'day_one',
    );
    expect(result.entries.map((entry) => entry.body).sort()).toEqual(['First archive', 'Second archive']);
  });

  it('handles parent-directory entries in colliding archives without looping', () => {
    const archive = (uuid: string, text: string) =>
      zip({
        '../Day One.json': JSON.stringify({ entries: [{ uuid, creationDate: '2026-12-01T08:15:00Z', text }] }),
      });
    const result = parseJournalImportFiles(
      [
        { name: 'a.zip', bytes: archive('one', 'Parent one') },
        { name: 'b.zip', bytes: archive('two', 'Parent two') },
      ],
      'day_one',
    );
    expect(result.entries.map((entry) => entry.body).sort()).toEqual(['Parent one', 'Parent two']);
  });

  it('rejects archives nested too deeply', () => {
    let nested = zip({ 'note.md': 'deep' });
    for (let depth = 0; depth < 4; depth += 1) nested = zip({ 'nested.zip': nested });
    expect(() => parseJournalImportFiles([{ name: 'outer.zip', bytes: nested }], 'markdown')).toThrow(
      'That archive is nested too deeply.',
    );
  });

  it('falls through to markdown when a legacy file starts with a bracket', () => {
    const result = parseJournalImport('note.md', '[2026-12-05] Morning pages');
    expect(result.format).toBe('markdown');
    expect(result.entries).toHaveLength(0);
  });

  it('keeps legacy auto-detection for single files', () => {
    const markdown = parseJournalImport('obsidian-export.md', '# 2026-12-05\n\nMorning pages.');
    expect(markdown.entries[0]?.source).toBe('obsidian');
    expect(markdown.entries[0]?.body).toBe('Morning pages.');
    const json = parseJournalImport('journal.json', JSON.stringify([{ body: 'Note', date: '2026-12-03' }]));
    expect(json.entries[0]?.source).toBe('json');
  });
});
