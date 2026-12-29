import { dateKeyOfTimestamp, toDateKey } from './date';
import {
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

function decodeBasicEntities(value: string): string {
  return value.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}

function restoreTokens(html: string, tokens: readonly string[]): string {
  let output = html;
  for (let pass = 0; pass < 8 && output.includes('\u0000'); pass += 1) {
    output = output.replace(/\u0000(\d+)\u0000/g, (_match, index: string) => tokens[Number(index)] ?? '');
  }
  return output;
}

function renderInlineWith(text: string, tokens: string[]): string {
  const hold = (html: string) => {
    const marker = `\u0000${tokens.length}\u0000`;
    tokens.push(html);
    return marker;
  };
  let working = text.replace(
    /\\([\\`*_{}\[\]()#+\-.!~|>])|`([^`]+)`/g,
    (_match, escaped: string | undefined, code: string | undefined) =>
      escaped !== undefined ? hold(escapeHtml(escaped)) : hold(`<code>${escapeHtml(code ?? '')}</code>`),
  );
  working = working.replace(
    /\[([^\]]+)\]\((https?:\/\/[^\s)]+|mailto:[^\s)]+)\)/g,
    (_match, label: string, href: string) => {
      const renderedLabel = restoreTokens(renderInlineWith(label, tokens), tokens);
      return hold(
        `<a href="${escapeHtml(decodeBasicEntities(href))}" target="_blank" rel="noopener noreferrer">${renderedLabel}</a>`,
      );
    },
  );
  let html = escapeHtml(decodeBasicEntities(working));
  html = html.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  html = html.replace(/__([^_]+)__/g, '<u>$1</u>');
  html = html.replace(/~~([^~]+)~~/g, '<s>$1</s>');
  html = html.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
  return html;
}

function renderInline(text: string): string {
  const tokens: string[] = [];
  return restoreTokens(renderInlineWith(text, tokens), tokens);
}

function stripTrailingHardBreak(line: string): string {
  const trailing = /\\+$/.exec(line);
  if (trailing && trailing[0].length % 2 === 1) return line.slice(0, -1);
  return line;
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
  let listType: 'ul' | 'ol' | 'task' | null = null;
  let paragraph: string[] = [];
  const closeList = () => {
    if (listType) {
      out.push(listType === 'ol' ? '</ol>' : '</ul>');
      listType = null;
    }
  };
  const closeParagraph = () => {
    if (paragraph.length > 0) {
      out.push(`<p>${paragraph.map(renderInline).join('<br />')}</p>`);
      paragraph = [];
    }
  };
  const closeBlocks = () => {
    closeParagraph();
    closeList();
  };
  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    const heading = /^(#{1,6})\s+(.+)$/.exec(line);
    if (heading) {
      closeBlocks();
      const level = heading[1]?.length ?? 1;
      out.push(`<h${level}>${renderInline(heading[2] ?? '')}</h${level}>`);
      continue;
    }
    const task = /^\s*[-*]\s+\[([ xX])\]\s+(.+)$/.exec(line);
    if (task) {
      closeParagraph();
      if (listType !== 'task') {
        closeList();
        out.push('<ul class="journal-task-list">');
        listType = 'task';
      }
      const checked = task[1]?.toLowerCase() === 'x';
      out.push(
        `<li class="journal-task-item"><input type="checkbox" disabled${checked ? ' checked' : ''} /> <span>${renderInline(task[2] ?? '')}</span></li>`,
      );
      continue;
    }
    const bullet = /^\s*[-*]\s+(.+)$/.exec(line);
    if (bullet) {
      closeParagraph();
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
      closeParagraph();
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
      closeBlocks();
      out.push(`<blockquote>${renderInline(quote[1] ?? '')}</blockquote>`);
      continue;
    }
    if (line.trim().length === 0) {
      closeBlocks();
      continue;
    }
    closeList();
    paragraph.push(stripTrailingHardBreak(line));
  }
  closeBlocks();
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


export async function deleteJournalEntry(store: LocalStore, id: JournalEntryId): Promise<void> {
  await store.journalEntries.delete(id);
}

export function journalDateLabel(entry: Pick<JournalEntry, 'date'>): string {
  return entry.date;
}

export function journalEntryDateKey(entry: Pick<JournalEntry, 'createdAt' | 'date'>): DateKey {
  return entry.date ?? dateKeyOfTimestamp(entry.createdAt);
}

export {
  base64ToBytes,
  bytesToBase64,
  expandJournalImportFiles,
  importJournalEntries,
  JOURNAL_IMPORT_SOURCES,
  MAX_IMPORT_BODY_CHARS,
  MAX_IMPORT_PHOTO_BYTES,
  MAX_IMPORT_PHOTOS_PER_ENTRY,
  parseDateText,
  parseJournalImport,
  parseJournalImportFiles,
  previewJournalImport,
  type ImportedJournalEntry,
  type ImportJournalResult,
  type JournalImportFile,
  type JournalImportPreview,
  type JournalImportResult,
  type JournalImportSource,
} from './journalImport';
