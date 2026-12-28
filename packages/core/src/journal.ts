import { dateKeyOfTimestamp, toDateKey } from './date';
import {
  journalAttachmentSchema,
  journalEntrySchema,
  type DateKey,
  type JournalAttachment,
  type JournalEntry,
  type JournalEntryFormat,
  type JournalEntryKind,
  type JournalEntrySource,
} from './domain';
import { newJournalEntryId, type JournalEntryId } from './ids';
import type { LocalStore } from './store';

export interface CreateJournalEntryInput {
  body: string;
  date?: DateKey;
  kind?: JournalEntryKind;
  title?: string | null;
  format?: JournalEntryFormat;
  showOnCalendar?: boolean;
  tags?: string[];
  attachments?: JournalAttachment[];
  source?: JournalEntrySource;
  externalId?: string | null;
  createdAt?: string;
  now?: Date;
}

export function createJournalEntry(input: CreateJournalEntryInput): JournalEntry {
  const now = input.now ?? new Date();
  const createdAt = input.createdAt ?? now.toISOString();
  return journalEntrySchema.parse({
    id: newJournalEntryId(),
    body: input.body,
    date: input.date ?? toDateKey(now),
    kind: input.kind ?? 'note',
    createdAt,
    updatedAt: null,
    title: input.title ?? null,
    format: input.format ?? 'plain',
    showOnCalendar: input.showOnCalendar ?? false,
    tags: input.tags ?? [],
    attachments: input.attachments ?? [],
    source: input.source ?? 'local',
    externalId: input.externalId ?? null,
  });
}

export function updateJournalEntry(
  entry: JournalEntry,
  patch: Partial<
    Pick<JournalEntry, 'body' | 'date' | 'kind' | 'title' | 'format' | 'showOnCalendar' | 'tags' | 'attachments'>
  >,
  now: Date = new Date(),
): JournalEntry {
  return journalEntrySchema.parse({
    ...entry,
    ...patch,
    updatedAt: now.toISOString(),
  });
}

export function sortJournalEntries(entries: readonly JournalEntry[]): JournalEntry[] {
  return [...entries].sort(
    (a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id),
  );
}

export interface JournalFilter {
  kind?: JournalEntryKind | 'all';
  month?: string | null;
  search?: string;
}

export function filterJournalEntries(entries: readonly JournalEntry[], filter: JournalFilter = {}): JournalEntry[] {
  const kind = filter.kind ?? 'all';
  const month = filter.month ?? null;
  const search = (filter.search ?? '').trim().toLowerCase();
  return sortJournalEntries(
    entries.filter((entry) => {
      if (kind !== 'all' && entry.kind !== kind) return false;
      if (month && !entry.date.startsWith(`${month}-`)) return false;
      if (search) {
        const haystack = [entry.title ?? '', entry.body, ...entry.tags].join('\n').toLowerCase();
        if (!haystack.includes(search)) return false;
      }
      return true;
    }),
  );
}

export function journalMonths(entries: readonly JournalEntry[]): string[] {
  return [...new Set(entries.map((entry) => entry.date.slice(0, 7)))].sort((a, b) => b.localeCompare(a));
}

export function journalEntriesOnCalendar(entries: readonly JournalEntry[]): JournalEntry[] {
  return sortJournalEntries(entries.filter((entry) => entry.showOnCalendar));
}

export function journalEntriesForDate(entries: readonly JournalEntry[], dateKey: DateKey): JournalEntry[] {
  return sortJournalEntries(entries.filter((entry) => entry.showOnCalendar && entry.date === dateKey));
}

export function journalSummary(entries: readonly JournalEntry[], todayKey: DateKey): {
  total: number;
  thisMonth: number;
  onCalendar: number;
  imported: number;
  today: number;
} {
  const month = todayKey.slice(0, 7);
  return {
    total: entries.length,
    thisMonth: entries.filter((entry) => entry.date.startsWith(`${month}-`)).length,
    onCalendar: entries.filter((entry) => entry.showOnCalendar).length,
    imported: entries.filter((entry) => entry.kind === 'imported').length,
    today: entries.filter((entry) => entry.date === todayKey).length,
  };
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderInline(text: string): string {
  let html = escapeHtml(text);
  html = html.replace(/`([^`]+)`/g, '<code>$1</code>');
  html = html.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  html = html.replace(/__([^_]+)__/g, '<u>$1</u>');
  html = html.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
  return html;
}

export function renderJournalAttachmentsHtml(attachments: readonly JournalAttachment[]): string {
  return attachments
    .map((attachment) => {
      if (attachment.kind === 'photo') {
        return `<figure class="journal-photo"><img src="${escapeHtml(attachment.dataUrl)}" alt="${escapeHtml(attachment.name || 'Journal photo')}" /></figure>`;
      }
      const transcript = attachment.transcript
        ? `<figcaption>${escapeHtml(attachment.transcript)}</figcaption>`
        : '';
      return `<figure class="journal-voice"><audio controls src="${escapeHtml(attachment.dataUrl)}"></audio>${transcript}</figure>`;
    })
    .join('');
}

export function renderJournalHtml(
  body: string,
  format: JournalEntryFormat = 'plain',
  attachments: readonly JournalAttachment[] = [],
): string {
  const attachmentHtml = renderJournalAttachmentsHtml(attachments);
  if (format === 'plain') {
    const paragraphs = body
      .split(/\n{2,}/)
      .map((paragraph) => `<p>${escapeHtml(paragraph).replace(/\n/g, '<br />')}</p>`)
      .join('');
    return `${paragraphs}${attachmentHtml}`;
  }
  const lines = body.replace(/\r\n/g, '\n').split('\n');
  const out: string[] = [];
  let listType: 'ul' | 'ol' | null = null;
  const closeList = () => {
    if (listType) {
      out.push(`</${listType}>`);
      listType = null;
    }
  };
  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    const heading = /^(#{1,3})\s+(.+)$/.exec(line);
    if (heading) {
      closeList();
      const level = heading[1]?.length ?? 1;
      out.push(`<h${level}>${renderInline(heading[2] ?? '')}</h${level}>`);
      continue;
    }
    const bullet = /^\s*[-*]\s+(.+)$/.exec(line);
    if (bullet) {
      if (listType !== 'ul') {
        closeList();
        out.push('<ul>');
        listType = 'ul';
      }
      out.push(`<li>${renderInline(bullet[1] ?? '')}</li>`);
      continue;
    }
    const numbered = /^\s*\d+[.)]\s+(.+)$/.exec(line);
    if (numbered) {
      if (listType !== 'ol') {
        closeList();
        out.push('<ol>');
        listType = 'ol';
      }
      out.push(`<li>${renderInline(numbered[1] ?? '')}</li>`);
      continue;
    }
    const quote = /^>\s?(.*)$/.exec(line);
    if (quote) {
      closeList();
      out.push(`<blockquote>${renderInline(quote[1] ?? '')}</blockquote>`);
      continue;
    }
    if (line.trim().length === 0) {
      closeList();
      continue;
    }
    closeList();
    out.push(`<p>${renderInline(line)}</p>`);
  }
  closeList();
  return `${out.join('')}${attachmentHtml}`;
}

export const JOURNAL_EXPORT_FORMAT = 'superfocus-journal';
export const JOURNAL_EXPORT_VERSION = 1;

export interface JournalExport {
  format: typeof JOURNAL_EXPORT_FORMAT;
  version: typeof JOURNAL_EXPORT_VERSION;
  exportedAt: string;
  entries: JournalEntry[];
}

export function exportJournalJson(entries: readonly JournalEntry[], now: Date = new Date()): string {
  const payload: JournalExport = {
    format: JOURNAL_EXPORT_FORMAT,
    version: JOURNAL_EXPORT_VERSION,
    exportedAt: now.toISOString(),
    entries: sortJournalEntries(entries),
  };
  return JSON.stringify(payload, null, 2);
}

export interface ImportedJournalEntry {
  externalId: string | null;
  date: DateKey;
  body: string;
  title: string | null;
  kind: JournalEntryKind;
  format: JournalEntryFormat;
  source: JournalEntrySource;
  createdAt: string;
  tags: string[];
  showOnCalendar: boolean;
  attachments?: JournalAttachment[];
}

export interface JournalImportResult {
  format: string;
  entries: ImportedJournalEntry[];
  skipped: number;
  undated: number;
}

const MONTHS: Record<string, number> = {
  january: 1,
  jan: 1,
  february: 2,
  feb: 2,
  march: 3,
  mar: 3,
  april: 4,
  apr: 4,
  may: 5,
  june: 6,
  jun: 6,
  july: 7,
  jul: 7,
  august: 8,
  aug: 8,
  september: 9,
  sep: 9,
  sept: 9,
  october: 10,
  oct: 10,
  november: 11,
  nov: 11,
  december: 12,
  dec: 12,
};

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

function validDateKey(year: number, month: number, day: number): DateKey | null {
  if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) return null;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
  return `${year}-${pad(month)}-${pad(day)}` as DateKey;
}

export function parseDateText(text: string): DateKey | null {
  const trimmed = text.trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(trimmed);
  if (iso) return validDateKey(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  const ymdSlash = /^(\d{4})\/(\d{1,2})\/(\d{1,2})/.exec(trimmed);
  if (ymdSlash) return validDateKey(Number(ymdSlash[1]), Number(ymdSlash[2]), Number(ymdSlash[3]));
  const slash = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(trimmed);
  if (slash) {
    const first = Number(slash[1]);
    const second = Number(slash[2]);
    const year = Number(slash[3]);
    if (first > 12 && second <= 12) return validDateKey(year, second, first);
    return validDateKey(year, first, second);
  }
  const monthDayYear = /^([A-Za-z]+)\.?\s+(\d{1,2}),?\s+(\d{4})/.exec(trimmed);
  if (monthDayYear) {
    const month = MONTHS[(monthDayYear[1] ?? '').toLowerCase()];
    if (month) return validDateKey(Number(monthDayYear[3]), month, Number(monthDayYear[2]));
  }
  const dayMonthYear = /^(\d{1,2})\s+([A-Za-z]+)\.?,?\s+(\d{4})/.exec(trimmed);
  if (dayMonthYear) {
    const month = MONTHS[(dayMonthYear[2] ?? '').toLowerCase()];
    if (month) return validDateKey(Number(dayMonthYear[3]), month, Number(dayMonthYear[1]));
  }
  return null;
}

function parseDateFromFileName(fileName: string): DateKey | null {
  const iso = /(\d{4})-(\d{2})-(\d{2})/.exec(fileName);
  if (iso) return validDateKey(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  return parseDateText(fileName);
}

function dateKeyFromTimestamp(value: unknown): DateKey | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    const ms = value > 1e14 ? Math.floor(value / 1000) : value > 1e11 ? value : value * 1000;
    const date = new Date(ms);
    return Number.isNaN(date.getTime()) ? null : toDateKey(date);
  }
  if (typeof value === 'string' && value.trim().length > 0) {
    const direct = parseDateText(value);
    if (direct) return direct;
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) return toDateKey(parsed);
  }
  return null;
}

function isoForDate(date: DateKey, createdAt?: unknown): string {
  if (typeof createdAt === 'string') {
    const parsed = new Date(createdAt);
    if (!Number.isNaN(parsed.getTime())) return parsed.toISOString();
  }
  return `${date}T12:00:00.000Z`;
}

function stripHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|tr)>/gi, '\n')
    .replace(/<li[^>]*>/gi, '- ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function sourceFromFileName(fileName: string, fallback: JournalEntrySource): JournalEntrySource {
  const lower = fileName.toLowerCase();
  if (lower.includes('day one') || lower.includes('dayone')) return 'day_one';
  if (lower.includes('apple journal')) return 'apple_journal';
  if (lower.includes('notion')) return 'notion';
  if (lower.includes('obsidian')) return 'obsidian';
  if (lower.includes('evernote') || lower.endsWith('.enex')) return 'evernote';
  if (lower.includes('keep')) return 'google_keep';
  if (lower.includes('daylio')) return 'daylio';
  if (lower.includes('bear')) return 'bear';
  if (lower.includes('apple notes')) return 'apple_notes';
  return fallback;
}

function parseJsonImport(parsed: unknown, fileName: string): JournalImportResult | null {
  const entries: ImportedJournalEntry[] = [];
  let undated = 0;
  let skipped = 0;
  const push = (raw: Record<string, unknown>, source: JournalEntrySource) => {
    const bodyValue = raw.body ?? raw.text ?? raw.textContent ?? raw.content ?? raw.note ?? raw.richText;
    const body = typeof bodyValue === 'string' ? bodyValue.trim() : '';
    if (!body) {
      skipped += 1;
      return;
    }
    const date =
      dateKeyFromTimestamp(raw.date) ??
      dateKeyFromTimestamp(raw.creationDate) ??
      dateKeyFromTimestamp(raw.createdAt) ??
      dateKeyFromTimestamp(raw.createdTimestampUsec) ??
      dateKeyFromTimestamp(raw.timestamp) ??
      dateKeyFromTimestamp(raw.day);
    if (!date) {
      undated += 1;
      return;
    }
    const title = typeof raw.title === 'string' && raw.title.trim().length > 0 ? raw.title.trim() : null;
    const kind = raw.kind === 'reflection' || raw.kind === 'unlockReason' || raw.kind === 'note' ? raw.kind : 'imported';
    const format = raw.format === 'markdown' ? 'markdown' : 'plain';
    const externalId =
      typeof raw.externalId === 'string' && raw.externalId.length > 0
        ? raw.externalId
        : typeof raw.id === 'string' && raw.id.length > 0
          ? raw.id
          : typeof raw.uuid === 'string' && raw.uuid.length > 0
            ? raw.uuid
            : null;
    const detectedSource: JournalEntrySource =
      source === 'json'
        ? 'textContent' in raw || 'createdTimestampUsec' in raw
          ? 'google_keep'
          : 'creationDate' in raw
            ? 'day_one'
            : 'json'
        : source;
    const JOURNAL_SOURCES = new Set<JournalEntrySource>([
      'local',
      'day_one',
      'apple_journal',
      'notion',
      'obsidian',
      'evernote',
      'google_keep',
      'daylio',
      'bear',
      'apple_notes',
      'markdown',
      'json',
      'html',
      'csv',
    ]);
    const rawSource =
      typeof raw.source === 'string' && JOURNAL_SOURCES.has(raw.source as JournalEntrySource)
        ? (raw.source as JournalEntrySource)
        : undefined;
    const entrySource: JournalEntrySource = rawSource && rawSource !== 'local' ? rawSource : detectedSource;
    const tags = Array.isArray(raw.tags)
      ? raw.tags.filter((tag): tag is string => typeof tag === 'string' && tag.trim().length > 0).map((tag) => tag.trim())
      : [];
    const parsedAttachments = journalAttachmentSchema.array().safeParse(raw.attachments);
    entries.push({
      externalId,
      date,
      body,
      title,
      kind,
      format,
      source: entrySource,
      createdAt: isoForDate(date, raw.createdAt ?? raw.creationDate),
      tags,
      showOnCalendar: raw.showOnCalendar === true,
      attachments: parsedAttachments.success ? parsedAttachments.data : [],
    });
  };

  if (Array.isArray(parsed)) {
    for (const item of parsed) {
      if (item && typeof item === 'object') push(item as Record<string, unknown>, sourceFromFileName(fileName, 'json'));
      else skipped += 1;
    }
    return { format: 'json', entries, skipped, undated };
  }
  if (!parsed || typeof parsed !== 'object') return null;
  const record = parsed as Record<string, unknown>;
  if (record.format === JOURNAL_EXPORT_FORMAT && Array.isArray(record.entries)) {
    for (const item of record.entries) {
      if (item && typeof item === 'object') push(item as Record<string, unknown>, 'json');
      else skipped += 1;
    }
    return { format: 'superfocus-journal', entries, skipped, undated };
  }
  if (Array.isArray(record.entries)) {
    const source = sourceFromFileName(fileName, 'json');
    for (const item of record.entries) {
      if (item && typeof item === 'object') push(item as Record<string, unknown>, source);
      else skipped += 1;
    }
    return { format: source, entries, skipped, undated };
  }
  if (record.collections && typeof record.collections === 'object' && !Array.isArray(record.collections)) {
    const journalEntries = (record.collections as Record<string, unknown>).journalEntries;
    if (Array.isArray(journalEntries)) {
      for (const item of journalEntries) {
        if (item && typeof item === 'object') push(item as Record<string, unknown>, 'json');
        else skipped += 1;
      }
      return { format: 'superfocus-journal', entries, skipped, undated };
    }
  }
  return null;
}

function parseCsvLine(line: string): string[] {
  const cells: string[] = [];
  let current = '';
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (quoted) {
      if (char === '"' && line[index + 1] === '"') {
        current += '"';
        index += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        current += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ',') {
      cells.push(current);
      current = '';
    } else {
      current += char;
    }
  }
  cells.push(current);
  return cells;
}

function parseCsvImport(contents: string, fileName: string): JournalImportResult {
  const lines = contents.replace(/\r\n/g, '\n').split('\n').filter((line) => line.trim().length > 0);
  const entries: ImportedJournalEntry[] = [];
  let undated = 0;
  let skipped = 0;
  if (lines.length === 0) return { format: 'csv', entries, skipped, undated };
  const header = parseCsvLine(lines[0] ?? '').map((cell) => cell.trim().toLowerCase());
  const isDaylio =
    fileName.toLowerCase().includes('daylio') ||
    header.includes('full_date') ||
    (header.includes('mood') && header.includes('activities'));
  const source: JournalEntrySource = isDaylio ? 'daylio' : 'csv';
  const format = isDaylio ? 'daylio' : 'csv';
  const dateIndex = header.findIndex((name) => name === 'full_date' || name === 'date');
  const noteIndex = header.findIndex((name) => name === 'note' || name === 'notes' || name === 'body' || name === 'text');
  const titleIndex = header.findIndex((name) => name === 'note_title' || name === 'title');
  for (const line of lines.slice(1)) {
    const cells = parseCsvLine(line);
    const body = (noteIndex >= 0 ? cells[noteIndex] : '')?.trim() ?? '';
    if (!body) {
      skipped += 1;
      continue;
    }
    const date = dateIndex >= 0 ? parseDateText(cells[dateIndex] ?? '') : null;
    if (!date) {
      undated += 1;
      continue;
    }
    const title = titleIndex >= 0 ? (cells[titleIndex]?.trim() ?? '') : '';
    entries.push({
      externalId: null,
      date,
      body,
      title: title.length > 0 ? title : null,
      kind: 'imported',
      format: 'plain',
      source,
      createdAt: isoForDate(date),
      tags: [],
      showOnCalendar: false,
    });
  }
  return { format, entries, skipped, undated };
}

function parseMarkdownImport(contents: string, fileName: string): JournalImportResult {
  const entries: ImportedJournalEntry[] = [];
  let undated = 0;
  const source = sourceFromFileName(fileName, 'markdown');
  const lines = contents.replace(/\r\n/g, '\n').split('\n');
  let currentDate: DateKey | null = null;
  let currentTitle: string | null = null;
  let buffer: string[] = [];
  let sawDateHeading = false;
  const flush = () => {
    const body = buffer.join('\n').trim();
    if (body.length === 0) return;
    if (currentDate) {
      entries.push({
        externalId: null,
        date: currentDate,
        body,
        title: currentTitle,
        kind: 'imported',
        format: 'markdown',
        source,
        createdAt: isoForDate(currentDate),
        tags: [],
        showOnCalendar: false,
      });
    } else {
      undated += 1;
    }
    buffer = [];
  };
  for (const line of lines) {
    const heading = /^#{1,3}\s+(.+)$/.exec(line.trim());
    const headingDate = heading ? parseDateText(heading[1] ?? '') : null;
    if (heading && headingDate) {
      sawDateHeading = true;
      flush();
      currentDate = headingDate;
      currentTitle = null;
      continue;
    }
    if (heading && !currentDate) {
      continue;
    }
    if (heading && currentDate && buffer.length === 0 && currentTitle === null) {
      currentTitle = (heading[1] ?? '').trim();
      continue;
    }
    buffer.push(line);
  }
  if (!sawDateHeading) {
    const body = contents.trim();
    const fileDate = parseDateFromFileName(fileName);
    if (body.length === 0) return { format: source, entries, skipped: 0, undated: 0 };
    if (!fileDate) return { format: source, entries, skipped: 0, undated: 1 };
    entries.push({
      externalId: null,
      date: fileDate,
      body,
      title: null,
      kind: 'imported',
      format: 'markdown',
      source,
      createdAt: isoForDate(fileDate),
      tags: [],
      showOnCalendar: false,
    });
    return { format: source, entries, skipped: 0, undated: 0 };
  }
  flush();
  return { format: source, entries, skipped: 0, undated };
}

function parseHtmlImport(contents: string, fileName: string): JournalImportResult {
  const source = sourceFromFileName(fileName, 'html');
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(contents);
  const text = stripHtml(contents);
  if (text.length === 0) return { format: source, entries: [], skipped: 1, undated: 0 };
  const date = parseDateFromFileName(fileName) ?? parseDateText(text.slice(0, 80));
  if (!date) return { format: source, entries: [], skipped: 0, undated: 1 };
  return {
    format: source,
    entries: [
      {
        externalId: null,
        date,
        body: text,
        title: titleMatch?.[1] ? stripHtml(titleMatch[1]) : null,
        kind: 'imported',
        format: 'plain',
        source,
        createdAt: isoForDate(date),
        tags: [],
        showOnCalendar: false,
      },
    ],
    skipped: 0,
    undated: 0,
  };
}

function parseEnexDate(value: string): DateKey | null {
  const match = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z?$/.exec(value.trim());
  if (!match) return null;
  return validDateKey(Number(match[1]), Number(match[2]), Number(match[3]));
}

function decodeXmlEntities(value: string): string {
  return value
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function parseEnexImport(contents: string, fileName: string): JournalImportResult {
  const entries: ImportedJournalEntry[] = [];
  let undated = 0;
  let skipped = 0;
  const notes = contents.match(/<note>[\s\S]*?<\/note>/gi) ?? [];
  const fileDate = parseDateFromFileName(fileName);
  for (const note of notes) {
    const titleMatch = /<title>([\s\S]*?)<\/title>/i.exec(note);
    const title = titleMatch?.[1] ? decodeXmlEntities(stripHtml(titleMatch[1])).trim() : '';
    const contentMatch = /<content>([\s\S]*?)<\/content>/i.exec(note);
    let rawContent = contentMatch?.[1] ?? '';
    const cdata = /^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/.exec(rawContent);
    if (cdata) rawContent = cdata[1] ?? '';
    else rawContent = decodeXmlEntities(rawContent);
    const body = stripHtml(rawContent).trim();
    if (!body) {
      skipped += 1;
      continue;
    }
    const createdMatch = /<created>([\s\S]*?)<\/created>/i.exec(note);
    const date = (createdMatch?.[1] ? parseEnexDate(createdMatch[1]) : null) ?? fileDate;
    if (!date) {
      undated += 1;
      continue;
    }
    entries.push({
      externalId: null,
      date,
      body,
      title: title.length > 0 ? title : null,
      kind: 'imported',
      format: 'plain',
      source: 'evernote',
      createdAt: isoForDate(date),
      tags: [],
      showOnCalendar: false,
    });
  }
  return { format: 'evernote', entries, skipped, undated };
}

export function parseJournalImport(fileName: string, contents: string): JournalImportResult {
  const lower = fileName.toLowerCase();
  const trimmed = contents.trim();
  if (lower.endsWith('.enex')) return parseEnexImport(contents, fileName);
  if (lower.endsWith('.json') || trimmed.startsWith('{') || trimmed.startsWith('[')) {
    let parsed: unknown;
    let parsedOk = false;
    try {
      parsed = JSON.parse(contents);
      parsedOk = true;
    } catch {
      if (lower.endsWith('.json')) throw new Error('That file is not valid JSON.');
    }
    if (parsedOk) {
      const result = parseJsonImport(parsed, fileName);
      if (result) return result;
      throw new Error('That JSON file has no journal entries.');
    }
  }
  if (lower.endsWith('.csv')) return parseCsvImport(contents, fileName);
  if (lower.endsWith('.html') || lower.endsWith('.htm')) return parseHtmlImport(contents, fileName);
  if (lower.endsWith('.md') || lower.endsWith('.markdown') || lower.endsWith('.txt')) {
    return parseMarkdownImport(contents, fileName);
  }
  return parseMarkdownImport(contents, fileName);
}

export interface ImportJournalResult {
  imported: number;
  skipped: number;
  undated: number;
  entries: JournalEntry[];
}

export async function importJournalEntries(
  store: LocalStore,
  result: JournalImportResult,
  now: Date = new Date(),
): Promise<ImportJournalResult> {
  const existing = await store.journalEntries.list();
  const existingExternalIds = new Set(existing.map((entry) => entry.externalId).filter((id): id is string => Boolean(id)));
  const existingKeys = new Set(existing.map((entry) => `${entry.date}:${entry.body.trim()}`));
  const saved: JournalEntry[] = [];
  let skipped = result.skipped;
  for (const item of result.entries) {
    const key = `${item.date}:${item.body.trim()}`;
    if ((item.externalId && existingExternalIds.has(item.externalId)) || existingKeys.has(key)) {
      skipped += 1;
      continue;
    }
    const entry = journalEntrySchema.parse({
      id: newJournalEntryId(),
      body: item.body,
      date: item.date,
      kind: item.kind === 'imported' ? 'imported' : item.kind,
      createdAt: item.createdAt,
      updatedAt: null,
      title: item.title,
      format: item.format,
      showOnCalendar: item.showOnCalendar,
      tags: item.tags,
      attachments: item.attachments ?? [],
      source: item.source,
      externalId: item.externalId,
    });
    await store.journalEntries.save(entry);
    existingKeys.add(key);
    if (item.externalId) existingExternalIds.add(item.externalId);
    saved.push(entry);
  }
  void now;
  return { imported: saved.length, skipped, undated: result.undated, entries: saved };
}

export async function deleteJournalEntry(store: LocalStore, id: JournalEntryId): Promise<void> {
  await store.journalEntries.delete(id);
}

export function journalDateLabel(entry: Pick<JournalEntry, 'date'>): string {
  return entry.date;
}

export function journalEntryDateKey(entry: Pick<JournalEntry, 'createdAt' | 'date'>): DateKey {
  return entry.date ?? dateKeyOfTimestamp(entry.createdAt);
}
