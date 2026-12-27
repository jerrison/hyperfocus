import { describe, expect, it } from 'vitest';
import {
  createJournalEntry,
  deleteJournalEntry,
  exportJournalJson,
  filterJournalEntries,
  importJournalEntries,
  journalEntriesForDate,
  journalMonths,
  journalSummary,
  parseDateText,
  parseJournalImport,
  renderJournalHtml,
  sortJournalEntries,
  updateJournalEntry,
} from './journal';
import { MemoryStorageAdapter } from './storage';
import { createLocalStore } from './store';

const NOW = new Date('2026-12-26T15:00:00.000Z');

function store() {
  return createLocalStore(new MemoryStorageAdapter());
}

describe('journal entries', () => {
  it('creates entries with defaults and updates them', () => {
    const entry = createJournalEntry({ body: 'Felt sharp this morning', now: NOW });
    expect(entry.kind).toBe('note');
    expect(entry.date).toBe('2026-12-26');
    expect(entry.format).toBe('plain');
    expect(entry.showOnCalendar).toBe(false);
    expect(entry.source).toBe('local');
    expect(entry.updatedAt).toBeNull();

    const updated = updateJournalEntry(entry, { body: '**Felt sharp** this morning', format: 'markdown', showOnCalendar: true }, NOW);
    expect(updated.body).toBe('**Felt sharp** this morning');
    expect(updated.format).toBe('markdown');
    expect(updated.showOnCalendar).toBe(true);
    expect(updated.updatedAt).toBe(NOW.toISOString());
  });

  it('filters by kind, month and search and sorts newest first', () => {
    const entries = [
      createJournalEntry({ body: 'Older note', date: '2026-11-30', kind: 'note', now: NOW }),
      createJournalEntry({ body: 'Reflection on focus', date: '2026-12-20', kind: 'reflection', now: NOW }),
      createJournalEntry({ body: 'Imported from Day One', date: '2026-12-26', kind: 'imported', createdAt: '2026-12-26T10:00:00.000Z', now: NOW }),
      createJournalEntry({ body: 'Quick note about focus', date: '2026-12-26', kind: 'note', createdAt: '2026-12-26T12:00:00.000Z', now: NOW }),
    ];
    expect(sortJournalEntries(entries).map((entry) => entry.body)).toEqual([
      'Quick note about focus',
      'Imported from Day One',
      'Reflection on focus',
      'Older note',
    ]);
    expect(filterJournalEntries(entries, { kind: 'reflection' }).map((entry) => entry.body)).toEqual(['Reflection on focus']);
    expect(filterJournalEntries(entries, { month: '2026-12' })).toHaveLength(3);
    expect(filterJournalEntries(entries, { search: 'FOCUS' }).map((entry) => entry.body)).toEqual([
      'Quick note about focus',
      'Reflection on focus',
    ]);
    expect(filterJournalEntries(entries, { kind: 'note', month: '2026-12', search: 'focus' })).toHaveLength(1);
    expect(journalMonths(entries)).toEqual(['2026-12', '2026-11']);
  });

  it('summarises entries and lists calendar entries for a day', () => {
    const entries = [
      createJournalEntry({ body: 'One', date: '2026-12-26', showOnCalendar: true, now: NOW }),
      createJournalEntry({ body: 'Two', date: '2026-12-26', kind: 'imported', now: NOW }),
      createJournalEntry({ body: 'Three', date: '2026-11-01', kind: 'imported', now: NOW }),
    ];
    expect(journalSummary(entries, '2026-12-26')).toEqual({ total: 3, thisMonth: 2, onCalendar: 1, imported: 2, today: 2 });
    expect(journalEntriesForDate(entries, '2026-12-26').map((entry) => entry.body)).toEqual(['One']);
  });

  it('renders markdown safely and escapes HTML', () => {
    const html = renderJournalHtml('# Heading\n\n**bold** and *italic* and __under__ and `code`\n\n- one\n- two\n\n1. first\n2. second\n\n> quote\n\n<script>alert(1)</script>', 'markdown');
    expect(html).toContain('<h1>Heading</h1>');
    expect(html).toContain('<strong>bold</strong>');
    expect(html).toContain('<em>italic</em>');
    expect(html).toContain('<u>under</u>');
    expect(html).toContain('<code>code</code>');
    expect(html).toContain('<ul><li>one</li><li>two</li></ul>');
    expect(html).toContain('<ol><li>first</li><li>second</li></ol>');
    expect(html).toContain('<blockquote>quote</blockquote>');
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
    expect(renderJournalHtml('Line one\nLine two')).toBe('<p>Line one<br />Line two</p>');
  });

  it('exports and re-imports its own JSON without duplicates', async () => {
    const local = store();
    const first = createJournalEntry({ body: 'First entry', date: '2026-12-20', now: NOW });
    await local.journalEntries.save(first);
    const json = exportJournalJson(await local.journalEntries.list(), NOW);
    const parsed = JSON.parse(json) as { format: string; entries: unknown[] };
    expect(parsed.format).toBe('superfocus-journal');
    expect(parsed.entries).toHaveLength(1);

    const target = store();
    const result = parseJournalImport('journal-export.json', json);
    expect(result.format).toBe('superfocus-journal');
    expect(result.entries).toHaveLength(1);
    const imported = await importJournalEntries(target, result, NOW);
    expect(imported.imported).toBe(1);
    expect((await target.journalEntries.list())[0]?.body).toBe('First entry');

    const again = await importJournalEntries(target, parseJournalImport('journal-export.json', json), NOW);
    expect(again.imported).toBe(0);
    expect(again.skipped).toBe(1);
  });

  it('imports Day One JSON, Google Keep JSON, Daylio CSV, Markdown and HTML best effort', async () => {
    const dayOne = JSON.stringify({
      entries: [
        { uuid: 'd1', creationDate: '2026-12-01T08:00:00Z', text: 'Day One entry', richText: '{"contents":[]}' },
        { uuid: 'd2', creationDate: '2026-12-02T08:00:00Z', text: '' },
      ],
    });
    const dayOneResult = parseJournalImport('Day One.json', dayOne);
    expect(dayOneResult.format).toBe('day_one');
    expect(dayOneResult.entries).toHaveLength(1);
    expect(dayOneResult.entries[0]?.date).toBe('2026-12-01');
    expect(dayOneResult.skipped).toBe(1);

    const keep = JSON.stringify([
      { title: 'Keep note', textContent: 'From Google Keep', createdTimestampUsec: 1798761600000000 },
    ]);
    const keepResult = parseJournalImport('takeout.json', keep);
    expect(keepResult.entries[0]?.source).toBe('google_keep');
    expect(keepResult.entries[0]?.title).toBe('Keep note');
    expect(keepResult.entries[0]?.body).toBe('From Google Keep');

    const daylio = 'full_date,date,weekday,mood,activities,note_title,note\n2026-12-03,03/12/2026,Thursday,good,"","",Had a calm day\n2026-12-04,04/12/2026,Friday,ok,"","",\n';
    const daylioResult = parseJournalImport('daylio-export.csv', daylio);
    expect(daylioResult.format).toBe('daylio');
    expect(daylioResult.entries).toHaveLength(1);
    expect(daylioResult.entries[0]?.body).toBe('Had a calm day');
    expect(daylioResult.skipped).toBe(1);

    const markdown = '# 2026-12-05\n\nMorning pages.\n\n# 2026-12-06\n\nEvening reflection.';
    const markdownResult = parseJournalImport('obsidian-export.md', markdown);
    expect(markdownResult.entries).toHaveLength(2);
    expect(markdownResult.entries[0]?.date).toBe('2026-12-05');
    expect(markdownResult.entries[0]?.body).toBe('Morning pages.');
    expect(markdownResult.entries[0]?.source).toBe('obsidian');
    expect(markdownResult.entries[1]?.date).toBe('2026-12-06');

    const undatedMarkdown = parseJournalImport('notes.md', 'Just some thoughts without a date.');
    expect(undatedMarkdown.entries).toHaveLength(0);
    expect(undatedMarkdown.undated).toBe(1);

    const datedFile = parseJournalImport('2026-12-07.md', 'A dated file with no heading.');
    expect(datedFile.entries[0]?.date).toBe('2026-12-07');

    const html = parseJournalImport('notion-2026-12-08.html', '<html><head><title>Notion page</title></head><body><h1>Hello</h1><p>World &amp; friends</p></body></html>');
    expect(html.entries[0]?.date).toBe('2026-12-08');
    expect(html.entries[0]?.body).toContain('Hello');
    expect(html.entries[0]?.body).toContain('World & friends');
    expect(html.entries[0]?.source).toBe('notion');
  });

  it('parses date text in several formats', () => {
    expect(parseDateText('2026-12-26')).toBe('2026-12-26');
    expect(parseDateText('12/26/2026')).toBe('2026-12-26');
    expect(parseDateText('December 26, 2026')).toBe('2026-12-26');
    expect(parseDateText('26 Dec 2026')).toBe('2026-12-26');
    expect(parseDateText('not a date')).toBeNull();
    expect(parseDateText('2026-02-31')).toBeNull();
  });

  it('deletes entries from the store', async () => {
    const local = store();
    const entry = createJournalEntry({ body: 'Delete me', now: NOW });
    await local.journalEntries.save(entry);
    await deleteJournalEntry(local, entry.id);
    expect(await local.journalEntries.list()).toEqual([]);
  });
});
