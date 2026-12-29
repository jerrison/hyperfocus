import { unzipSync } from 'fflate';
import { toDateKey } from './date';
import {
  journalAttachmentSchema,
  journalEntrySchema,
  type DateKey,
  type JournalAttachment,
  type JournalEntryFormat,
  type JournalEntryKind,
  type JournalEntrySource,
} from './domain';
import { newJournalEntryId } from './ids';
import type { LocalStore } from './store';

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
  source: JournalImportSource | null;
  entries: ImportedJournalEntry[];
  skipped: number;
  undated: number;
  tooLong: number;
  photos: number;
}

export interface JournalImportFile {
  name: string;
  bytes: Uint8Array;
}

export type JournalImportSource =
  | 'day_one'
  | 'apple_journal'
  | 'notion'
  | 'obsidian'
  | 'daylio'
  | 'evernote'
  | 'google_keep'
  | 'bear'
  | 'apple_notes'
  | 'markdown'
  | 'superfocus'
  | 'csv';

export const JOURNAL_IMPORT_SOURCES: readonly JournalImportSource[] = [
  'day_one',
  'apple_journal',
  'notion',
  'obsidian',
  'daylio',
  'evernote',
  'google_keep',
  'bear',
  'apple_notes',
  'markdown',
  'superfocus',
  'csv',
];

export const MAX_IMPORT_BODY_CHARS = 20_000;
export const MAX_IMPORT_PHOTO_BYTES = 5 * 1024 * 1024;
export const MAX_IMPORT_PHOTOS_PER_ENTRY = 10;

const ARCHIVE_EXTENSIONS = ['.zip', '.bear2bk'];
const IMAGE_MIME_BY_EXT: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  heic: 'image/heic',
  heif: 'image/heif',
};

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

function hasExtension(name: string, extensions: readonly string[]): boolean {
  const lower = name.toLowerCase();
  return extensions.some((extension) => lower.endsWith(extension));
}

function normalizePath(value: string): string {
  const parts = value.replace(/\\/g, '/').replace(/^\.\//, '').split('/');
  const stack: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') stack.pop();
    else stack.push(part);
  }
  return stack.join('/');
}

function isJunkPath(path: string): boolean {
  return /(^|\/)(__MACOSX|\.DS_Store)(\/|$)/.test(path);
}

function basename(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

function dirname(path: string): string {
  const index = path.lastIndexOf('/');
  return index === -1 ? '' : path.slice(0, index);
}

function stripExtension(name: string): string {
  const base = basename(name);
  const index = base.lastIndexOf('.');
  return index <= 0 ? base : base.slice(0, index);
}

function resolvePath(baseDir: string, relative: string): string {
  if (!relative) return '';
  const clean = relative.replace(/\\/g, '/');
  if (clean.startsWith('/')) return normalizePath(clean);
  return normalizePath(baseDir ? `${baseDir}/${clean}` : clean);
}

function mimeFromName(name: string): string | null {
  const index = name.lastIndexOf('.');
  if (index === -1) return null;
  return IMAGE_MIME_BY_EXT[name.slice(index + 1).toLowerCase()] ?? null;
}

function decodeText(bytes: Uint8Array): string {
  return new TextDecoder('utf-8').decode(bytes).replace(/^\uFEFF/, '');
}

function encodeText(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function bytesToBase64(bytes: Uint8Array): string {
  let output = '';
  for (let index = 0; index < bytes.length; index += 3) {
    const first = bytes[index] ?? 0;
    const second = bytes[index + 1];
    const third = bytes[index + 2];
    output += BASE64_ALPHABET[first >> 2];
    output += BASE64_ALPHABET[((first & 3) << 4) | ((second ?? 0) >> 4)];
    output += second === undefined ? '=' : BASE64_ALPHABET[((second & 15) << 2) | ((third ?? 0) >> 6)];
    output += third === undefined ? '=' : BASE64_ALPHABET[third & 63];
  }
  return output;
}

export function base64ToBytes(value: string): Uint8Array {
  const clean = value.replace(/\s+/g, '');
  const lookup = new Map<string, number>();
  for (let index = 0; index < BASE64_ALPHABET.length; index += 1) lookup.set(BASE64_ALPHABET[index] ?? '', index);
  const bytes: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (const char of clean) {
    if (char === '=') break;
    const decoded = lookup.get(char);
    if (decoded === undefined) continue;
    buffer = (buffer << 6) | decoded;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >> bits) & 0xff);
    }
  }
  return new Uint8Array(bytes);
}

function makePhotoAttachment(
  bytes: Uint8Array,
  name: string,
  mimeType: string,
  createdAt: string,
): JournalAttachment | null {
  if (bytes.length === 0 || bytes.length > MAX_IMPORT_PHOTO_BYTES) return null;
  return journalAttachmentSchema.parse({
    id: crypto.randomUUID(),
    kind: 'photo',
    dataUrl: `data:${mimeType};base64,${bytesToBase64(bytes)}`,
    name,
    mimeType,
    durationMs: null,
    transcript: null,
    createdAt,
  });
}

interface ParserOutput {
  entries: ImportedJournalEntry[];
  skipped: number;
  undated: number;
  tooLong: number;
}

function countPhotos(entries: readonly ImportedJournalEntry[]): number {
  return entries.reduce(
    (total, entry) => total + (entry.attachments ?? []).filter((attachment) => attachment.kind === 'photo').length,
    0,
  );
}

function finalizeOutput(
  output: ParserOutput,
  format: string,
  source: JournalImportSource | null,
): JournalImportResult {
  const entries: ImportedJournalEntry[] = [];
  let skipped = output.skipped;
  let tooLong = output.tooLong;
  for (const entry of output.entries) {
    if (entry.body.length > MAX_IMPORT_BODY_CHARS) {
      tooLong += 1;
      continue;
    }
    if (!entry.body.trim() && (entry.attachments ?? []).length === 0) {
      skipped += 1;
      continue;
    }
    if (entry.attachments && entry.attachments.length > 0) {
      let photos = 0;
      const capped = entry.attachments.filter((attachment) => {
        if (attachment.kind !== 'photo') return true;
        photos += 1;
        return photos <= MAX_IMPORT_PHOTOS_PER_ENTRY;
      });
      entries.push(capped.length === entry.attachments.length ? entry : { ...entry, attachments: capped });
      continue;
    }
    entries.push(entry);
  }
  return { format, source, entries, skipped, undated: output.undated, tooLong, photos: countPhotos(entries) };
}

const MAX_ARCHIVE_ENTRIES = 2000;
const MAX_ARCHIVE_BYTES = 256 * 1024 * 1024;
const MAX_ARCHIVE_DEPTH = 3;

export function expandJournalImportFiles(files: readonly JournalImportFile[]): Map<string, Uint8Array> {
  const output = new Map<string, Uint8Array>();
  const budget = { entries: MAX_ARCHIVE_ENTRIES, bytes: MAX_ARCHIVE_BYTES };
  const add = (rawName: string, bytes: Uint8Array, depth = 0) => {
    const name = normalizePath(rawName);
    if (!name || isJunkPath(name)) return;
    if (hasExtension(name, ARCHIVE_EXTENSIONS)) {
      if (depth >= MAX_ARCHIVE_DEPTH) throw new Error('That archive is nested too deeply.');
      let entries: Record<string, Uint8Array>;
      try {
        entries = unzipSync(bytes, {
          filter(file) {
            if (file.name.endsWith('/')) return false;
            budget.entries -= 1;
            if (budget.entries < 0) throw new Error('That archive has too many files.');
            budget.bytes -= file.originalSize;
            if (budget.bytes < 0) throw new Error('That archive is too large.');
            return true;
          },
        });
      } catch (error) {
        if (error instanceof Error && (error.message.startsWith('That archive has') || error.message.startsWith('That archive is'))) {
          throw error;
        }
        throw new Error('That archive could not be opened.');
      }
      const list = Object.entries(entries);
      const parent = dirname(name);
      let prefix = parent;
      const targetName = (entryName: string, base: string) => {
        const safeEntry = normalizePath(entryName);
        return safeEntry ? normalizePath(base ? `${base}/${safeEntry}` : safeEntry) : '';
      };
      if (list.some(([entryName]) => output.has(targetName(entryName, prefix)))) {
        const stem = stripExtension(basename(name));
        let counter = 2;
        let candidate = normalizePath(parent ? `${parent}/${stem}-${counter}` : `${stem}-${counter}`);
        while (counter < 10_000 && list.some(([entryName]) => output.has(targetName(entryName, candidate)))) {
          counter += 1;
          candidate = normalizePath(parent ? `${parent}/${stem}-${counter}` : `${stem}-${counter}`);
        }
        prefix = candidate;
      }
      for (const [entryName, data] of list) {
        const target = targetName(entryName, prefix);
        if (target) add(target, data, depth + 1);
      }
      return;
    }
    output.set(name, bytes);
  };
  for (const file of files) add(file.name, file.bytes);
  return output;
}

// ---------------------------------------------------------------------------
// Date parsing
// ---------------------------------------------------------------------------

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
  const iso = /(\d{4})[-_.](\d{2})[-_.](\d{2})/.exec(basename(fileName));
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

type DateOrder = 'day-first' | 'month-first';

const MONTH_LOCALES = ['en-US', 'en-GB', 'ro', 'fr', 'de', 'es', 'pt-BR', 'it', 'nl', 'sv', 'da', 'nb', 'fi', 'pl', 'ru', 'tr'];
let monthLookup: Map<string, number> | null = null;

function normalizeMonthName(value: string): string {
  return value.toLowerCase().replace(/\./g, '').trim();
}

function monthNumber(name: string): number | null {
  const normalized = normalizeMonthName(name);
  const english = MONTHS[normalized];
  if (english) return english;
  if (!monthLookup) {
    const map = new Map<string, number>();
    for (const locale of MONTH_LOCALES) {
      for (const style of ['long', 'short'] as const) {
        for (const withDay of [false, true]) {
          try {
            const format = new Intl.DateTimeFormat(locale, { month: style, ...(withDay ? { day: 'numeric' } : {}) });
            for (let month = 0; month < 12; month += 1) {
              const part = format.formatToParts(new Date(2026, month, 15)).find((item) => item.type === 'month')?.value;
              if (part) map.set(normalizeMonthName(part), month + 1);
            }
          } catch {
            // Unsupported locale; skip.
          }
        }
      }
    }
    map.set('sept', 9);
    monthLookup = map;
  }
  return monthLookup.get(normalized) ?? null;
}

function defaultDateOrder(): DateOrder {
  try {
    const parts = new Intl.DateTimeFormat(undefined, { month: 'numeric', day: 'numeric' }).formatToParts(new Date(2026, 8, 23));
    const dayIndex = parts.findIndex((part) => part.type === 'day');
    const monthIndex = parts.findIndex((part) => part.type === 'month');
    if (dayIndex !== -1 && monthIndex !== -1) return dayIndex < monthIndex ? 'day-first' : 'month-first';
  } catch {
    // Fall through.
  }
  return 'month-first';
}

function detectDateOrder(texts: readonly string[]): DateOrder {
  const seen = new Set<DateOrder>();
  for (const text of texts) {
    const first = text.replace(/^@/, '').trim().split(/\s+/)[0] ?? '';
    const match = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(first);
    if (!match) continue;
    const left = Number(match[1]);
    const right = Number(match[2]);
    if (left > 12 && right <= 12) seen.add('day-first');
    if (right > 12 && left <= 12) seen.add('month-first');
  }
  if (seen.size === 1) return [...seen][0] as DateOrder;
  return defaultDateOrder();
}

interface ParsedDate {
  date: Date;
  hasTime: boolean;
}

const TIME_SUFFIX = /[\sT,]+(\d{1,2}):(\d{2})(?::\d{2})?\s*([ap]\.?m\.?)?$/i;
const TRAILING_ZONE = /\s*\((?:(?:GMT|UTC)[^)]*|[A-Z]{2,5})\)\s*$/;
const LEADING_WEEKDAY = /^[^\d\s,]+,\s+/;
const ISO_DATE = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/;
const LOCAL_DATE = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/;

function parseFlexibleDate(text: string, order: DateOrder = defaultDateOrder()): ParsedDate | null {
  const trimmed = text.trim();
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/.exec(trimmed)) {
    const parsed = new Date(trimmed);
    return Number.isNaN(parsed.getTime()) ? null : { date: parsed, hasTime: true };
  }
  let cleaned = trimmed.replace(/^@\s*/, '').replace(TRAILING_ZONE, '').replace(/\s+/g, ' ').trim();
  if (LEADING_WEEKDAY.test(cleaned) && !/^\d/.test(cleaned)) {
    const withoutWeekday = cleaned.replace(LEADING_WEEKDAY, '');
    if (/\d/.test(withoutWeekday)) cleaned = withoutWeekday;
  }
  let time: { rest: string; hours: number; minutes: number } | null = null;
  const timeMatch = TIME_SUFFIX.exec(cleaned);
  if (timeMatch) {
    let hours = Number(timeMatch[1]);
    const minutes = Number(timeMatch[2]);
    const suffix = timeMatch[3]?.toLowerCase().replace(/\./g, '');
    if (suffix === 'pm' && hours < 12) hours += 12;
    if (suffix === 'am' && hours === 12) hours = 0;
    if (hours <= 23 && minutes <= 59) {
      time = { rest: cleaned.slice(0, timeMatch.index).trim(), hours, minutes };
    }
  }
  const dateText = (time ? time.rest : cleaned).replace(/,\s*$/, '').trim();
  let year: number;
  let month: number;
  let day: number;
  const isoMatch = ISO_DATE.exec(dateText);
  const localMatch = LOCAL_DATE.exec(dateText);
  const dayMonth = /^(\d{1,2})\.?\s+([\p{L}][\p{L}.]*)(?:\s+(\d{4}))?$/u.exec(
    dateText.replace(/ de /g, ' ').replace(/,/g, ' ').replace(/\s+/g, ' ').trim(),
  );
  const monthDay = /^([\p{L}][\p{L}.]*)\s+(\d{1,2})(?:,?\s+(\d{4}))?$/u.exec(
    dateText.replace(/ de /g, ' ').replace(/,/g, ' ').replace(/\s+/g, ' ').trim(),
  );
  if (isoMatch) {
    year = Number(isoMatch[1]);
    month = Number(isoMatch[2]);
    day = Number(isoMatch[3]);
  } else if (localMatch) {
    const first = Number(localMatch[1]);
    const second = Number(localMatch[2]);
    year = Number(localMatch[3]);
    const dayFirst = first > 12 ? true : second > 12 ? false : order === 'day-first';
    day = dayFirst ? first : second;
    month = dayFirst ? second : first;
  } else if (dayMonth) {
    const resolved = monthNumber(dayMonth[2] ?? '');
    if (!resolved || !dayMonth[3]) return null;
    year = Number(dayMonth[3]);
    month = resolved;
    day = Number(dayMonth[1]);
  } else if (monthDay) {
    const resolved = monthNumber(monthDay[1] ?? '');
    if (!resolved || !monthDay[3]) return null;
    year = Number(monthDay[3]);
    month = resolved;
    day = Number(monthDay[2]);
  } else {
    return null;
  }
  if (!validDateKey(year, month, day)) return null;
  return {
    date: new Date(year, month - 1, day, time?.hours ?? 0, time?.minutes ?? 0),
    hasTime: Boolean(time),
  };
}

// ---------------------------------------------------------------------------
// Text helpers
// ---------------------------------------------------------------------------

function decodeEntities(value: string): string {
  return value
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&#39;/g, "'")
    .replace(/&hellip;/gi, '…')
    .replace(/&mdash;/gi, '—')
    .replace(/&ndash;/gi, '–')
    .replace(/&rsquo;/gi, '’')
    .replace(/&lsquo;/gi, '‘')
    .replace(/&ldquo;/gi, '“')
    .replace(/&rdquo;/gi, '”')
    .replace(/&#x([0-9a-f]+);/gi, (_match, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);/g, (_match, decimal: string) => {
      const code = Number(decimal);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    });
}

const BLOCK_TAGS = new Set(['P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'LI', 'TR', 'BLOCKQUOTE', 'PRE', 'SECTION', 'ARTICLE']);

function htmlToText(html: string): string {
  const withoutScripts = html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '');
  let output = '';
  const tokens = withoutScripts.split(/(<[^>]+>)/);
  for (const token of tokens) {
    if (!token) continue;
    if (token.startsWith('<')) {
      const tagMatch = /^<\/?\s*([a-zA-Z][\w-]*)/.exec(token);
      if (!tagMatch) continue;
      const tag = (tagMatch[1] ?? '').toUpperCase();
      if (tag === 'BR') {
        output += '\n';
        continue;
      }
      if (BLOCK_TAGS.has(tag)) output += '\n';
      if (tag === 'LI' && !token.startsWith('</')) output += '- ';
      continue;
    }
    output += decodeEntities(token);
  }
  return output
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function findElementHtmlByClass(html: string, className: string): string | null {
  const openTag = /<([a-zA-Z][\w-]*)\b[^>]*\bclass\s*=\s*("([^"]*)"|'([^']*)')[^>]*>/g;
  let match: RegExpExecArray | null;
  while ((match = openTag.exec(html))) {
    const tag = match[1] ?? '';
    const classes = (match[3] ?? match[4] ?? '').split(/\s+/);
    if (!classes.includes(className)) continue;
    const start = match.index + match[0].length;
    const tagPattern = new RegExp(`<(/?)${tag}\\b[^>]*>`, 'gi');
    tagPattern.lastIndex = start;
    let depth = 1;
    let inner: RegExpExecArray | null;
    while ((inner = tagPattern.exec(html))) {
      if (inner[1] === '/') depth -= 1;
      else if (!inner[0].endsWith('/>')) depth += 1;
      if (depth === 0) return html.slice(start, inner.index);
    }
    return html.slice(start);
  }
  return null;
}

function textByClass(html: string, className: string): string {
  const inner = findElementHtmlByClass(html, className);
  return inner === null ? '' : htmlToText(inner);
}

function textsByClass(html: string, classNames: readonly string[]): string[] {
  const texts: string[] = [];
  for (const className of classNames) {
    const openTag = new RegExp(`<[a-zA-Z][\\w-]*\\b[^>]*\\bclass\\s*=\\s*("[^"]*"|'[^']*')[^>]*>`, 'g');
    let match: RegExpExecArray | null;
    while ((match = openTag.exec(html))) {
      const classes = match[1]?.replace(/["']/g, '').split(/\s+/) ?? [];
      if (!classes.includes(className)) continue;
      const inner = findElementHtmlByClass(html.slice(match.index), className);
      const text = inner === null ? '' : htmlToText(inner);
      if (text) texts.push(text);
    }
  }
  return texts;
}

function parseCsvRows(contents: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const text = contents.replace(/^\uFEFF/, '');
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        cell += char;
      }
      continue;
    }
    if (char === '"') {
      quoted = true;
    } else if (char === ',') {
      row.push(cell);
      cell = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[index + 1] === '\n') index += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += char;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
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

function cleanMarkdownBody(markdown: string): string {
  return markdown
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]*!\[[^\]]*\]\([^)]*\)[ \t]*/g, ' ')
    .replace(/[ \t]*!\[\[[^\]]+\]\][ \t]*/g, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<\/?[a-z][^>]*>/gi, '')
    .replace(/\\([\\`*_{}[\]()#+\-.!>|~<])/g, '$1')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function joinBodyParts(parts: readonly (string | null | undefined)[]): string {
  return parts
    .map((part) => (part ?? '').trim())
    .filter((part) => part.length > 0)
    .join('\n\n');
}

function hashtags(tags: readonly string[]): string[] {
  return tags
    .map((tag) => tag.trim())
    .filter(Boolean)
    .map((tag) => `#${tag.replace(/^#/, '').replace(/\s+/g, '-')}`);
}

// ---------------------------------------------------------------------------
// JSON / Superfocus / Day One / Google Keep
// ---------------------------------------------------------------------------

function parseJsonEntriesFromText(contents: string, fileName: string): JournalImportResult | null {
  const lower = fileName.toLowerCase();
  const trimmed = contents.trim();
  if (!lower.endsWith('.json') && !trimmed.startsWith('{') && !trimmed.startsWith('[')) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    if (lower.endsWith('.json')) throw new Error('That file is not valid JSON.');
    return null;
  }
  return parseJsonImportValue(parsed, fileName);
}

function parseJsonImportValue(parsed: unknown, fileName: string): JournalImportResult | null {
  const entries: ImportedJournalEntry[] = [];
  let undated = 0;
  let skipped = 0;
  const push = (raw: Record<string, unknown>, source: JournalEntrySource) => {
    const bodyValue = raw.body ?? raw.text ?? raw.textContent ?? raw.content ?? raw.note ?? raw.richText;
    const body = typeof bodyValue === 'string' ? bodyValue.trim() : '';
    const parsedAttachments = journalAttachmentSchema.array().safeParse(raw.attachments);
    const attachments = parsedAttachments.success ? parsedAttachments.data : [];
    if (!body && attachments.length === 0) {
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
    const rawSource =
      typeof raw.source === 'string' && JOURNAL_SOURCES.has(raw.source as JournalEntrySource)
        ? (raw.source as JournalEntrySource)
        : undefined;
    const entrySource: JournalEntrySource = rawSource && rawSource !== 'local' ? rawSource : detectedSource;
    const tags = Array.isArray(raw.tags)
      ? raw.tags.filter((tag): tag is string => typeof tag === 'string' && tag.trim().length > 0).map((tag) => tag.trim())
      : [];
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
      attachments,
    });
  };

  if (Array.isArray(parsed)) {
    for (const item of parsed) {
      if (item && typeof item === 'object') push(item as Record<string, unknown>, sourceFromFileName(fileName, 'json'));
      else skipped += 1;
    }
    return finalizeOutput({ entries, skipped, undated, tooLong: 0 }, 'json', null);
  }
  if (!parsed || typeof parsed !== 'object') return null;
  const record = parsed as Record<string, unknown>;
  if (record.format === 'superfocus-journal' && Array.isArray(record.entries)) {
    for (const item of record.entries) {
      if (item && typeof item === 'object') push(item as Record<string, unknown>, 'json');
      else skipped += 1;
    }
    return finalizeOutput({ entries, skipped, undated, tooLong: 0 }, 'superfocus-journal', 'superfocus');
  }
  if (Array.isArray(record.entries)) {
    const source = sourceFromFileName(fileName, 'json');
    for (const item of record.entries) {
      if (item && typeof item === 'object') push(item as Record<string, unknown>, source);
      else skipped += 1;
    }
    return finalizeOutput(
      { entries, skipped, undated, tooLong: 0 },
      source,
      source === 'day_one' ? 'day_one' : null,
    );
  }
  if (record.collections && typeof record.collections === 'object' && !Array.isArray(record.collections)) {
    const journalEntries = (record.collections as Record<string, unknown>).journalEntries;
    if (Array.isArray(journalEntries)) {
      for (const item of journalEntries) {
        if (item && typeof item === 'object') push(item as Record<string, unknown>, 'json');
        else skipped += 1;
      }
      return finalizeOutput({ entries, skipped, undated, tooLong: 0 }, 'superfocus-journal', 'superfocus');
    }
  }
  return null;
}

function resolveDayOneDate(entry: Record<string, unknown>): DateKey | null {
  const creationDate = entry.creationDate;
  if (typeof creationDate !== 'string' && typeof creationDate !== 'number') return null;
  const parsed = new Date(creationDate);
  if (Number.isNaN(parsed.getTime())) return null;
  if (entry.isAllDay === true && typeof entry.timeZone === 'string' && entry.timeZone.trim()) {
    try {
      const formatted = new Intl.DateTimeFormat('en-CA', {
        timeZone: entry.timeZone.trim(),
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(parsed);
      const direct = parseDateText(formatted);
      if (direct) return direct;
    } catch {
      // Fall through to local date.
    }
  }
  return toDateKey(parsed);
}

function unescapeMarkdown(value: string): string {
  return value.replace(/\\([\\`*_{}[\]()#+\-.!>|~<])/g, '$1');
}

function parseDayOneFiles(files: Map<string, Uint8Array>): JournalImportResult {
  const entries: ImportedJournalEntry[] = [];
  let undated = 0;
  let skipped = 0;
  const byBaseName = new Map<string, string>();
  for (const path of files.keys()) {
    const base = basename(path).toLowerCase();
    if (!byBaseName.has(base)) byBaseName.set(base, path);
  }
  for (const [path, bytes] of files) {
    if (!path.toLowerCase().endsWith('.json')) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(decodeText(bytes));
    } catch {
      continue;
    }
    const records = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object' && Array.isArray((parsed as { entries?: unknown }).entries)
        ? ((parsed as { entries: unknown[] }).entries ?? [])
        : null;
    if (!records) continue;
    for (const item of records) {
      if (!item || typeof item !== 'object') {
        skipped += 1;
        continue;
      }
      const raw = item as Record<string, unknown>;
      const date = resolveDayOneDate(raw);
      if (!date) {
        undated += 1;
        continue;
      }
      const text = typeof raw.text === 'string' ? unescapeMarkdown(raw.text).trim() : '';
      const tags = Array.isArray(raw.tags)
        ? raw.tags.filter((tag): tag is string => typeof tag === 'string' && tag.trim().length > 0)
        : [];
      const body = joinBodyParts([text, hashtags(tags).join(' ')]);
      const attachments: JournalAttachment[] = [];
      const seenPhotoKeys = new Set<string>();
      const photos = Array.isArray(raw.photos) ? raw.photos : [];
      for (const photo of photos) {
        if (!photo || typeof photo !== 'object') continue;
        const photoRecord = photo as { md5?: unknown; type?: unknown };
        const md5 = typeof photoRecord.md5 === 'string' ? photoRecord.md5.trim() : '';
        const type = typeof photoRecord.type === 'string' ? photoRecord.type.trim().replace(/^\./, '') : '';
        if (!md5 || !type || seenPhotoKeys.has(md5)) continue;
        seenPhotoKeys.add(md5);
        const candidate = `${md5}.${type}`.toLowerCase();
        const matchPath = byBaseName.get(candidate) ?? byBaseName.get(`${md5}.${type}`);
        if (!matchPath) continue;
        const mimeType = mimeFromName(matchPath);
        if (!mimeType) continue;
        const attachment = makePhotoAttachment(files.get(matchPath) ?? new Uint8Array(), basename(matchPath), mimeType, isoForDate(date, raw.creationDate));
        if (attachment) attachments.push(attachment);
      }
      if (!body && attachments.length === 0) {
        skipped += 1;
        continue;
      }
      entries.push({
        externalId: typeof raw.uuid === 'string' && raw.uuid ? raw.uuid : null,
        date,
        body,
        title: null,
        kind: 'imported',
        format: 'markdown',
        source: 'day_one',
        createdAt: isoForDate(date, raw.creationDate),
        tags,
        showOnCalendar: false,
        attachments,
      });
    }
  }
  return finalizeOutput({ entries, skipped, undated, tooLong: 0 }, 'day_one', 'day_one');
}

// ---------------------------------------------------------------------------
// Apple Journal (HTML export)
// ---------------------------------------------------------------------------

function appleJournalPhotos(html: string, path: string, files: Map<string, Uint8Array>, date: DateKey): JournalAttachment[] {
  const attachments: JournalAttachment[] = [];
  const seen = new Set<string>();
  const gridPattern = /<div\b[^>]*\bclass\s*=\s*("([^"]*)"|'([^']*)')[^>]*>/gi;
  let match: RegExpExecArray | null;
  while ((match = gridPattern.exec(html))) {
    const classes = (match[2] ?? match[3] ?? '').split(/\s+/);
    if (!classes.includes('gridItem') || !classes.some((name) => /^assetType_(photo|livePhoto)$/.test(name))) continue;
    const chunk = html.slice(match.index, match.index + 4000);
    const srcMatch = /<img\b[^>]*\bsrc\s*=\s*("([^"]*)"|'([^']*)')/i.exec(chunk);
    const src = (srcMatch?.[2] ?? srcMatch?.[3] ?? '').trim();
    if (!src) continue;
    let decoded = src;
    try {
      decoded = decodeURIComponent(src);
    } catch {
      decoded = src;
    }
    const resolved = resolvePath(dirname(path), decoded);
    const bytes = files.get(resolved) ?? files.get(normalizePath(decoded));
    if (!bytes) continue;
    const mimeType = mimeFromName(resolved);
    if (!mimeType || seen.has(resolved)) continue;
    seen.add(resolved);
    const attachment = makePhotoAttachment(bytes, basename(resolved), mimeType, isoForDate(date));
    if (attachment) attachments.push(attachment);
  }
  return attachments;
}

function parseAppleJournalFiles(files: Map<string, Uint8Array>): JournalImportResult {
  const entries: ImportedJournalEntry[] = [];
  let undated = 0;
  let skipped = 0;
  for (const [path, bytes] of files) {
    const base = basename(path);
    if (!/\.html?$/i.test(base) || base.toLowerCase() === 'index.html') continue;
    const date = parseDateFromFileName(base);
    if (!date) {
      undated += 1;
      continue;
    }
    const html = decodeText(bytes);
    const title = textByClass(html, 'title') || null;
    const bodyInner = findElementHtmlByClass(html, 'bodyText');
    let text = bodyInner !== null ? htmlToText(bodyInner) : '';
    if (!text) {
      text = textsByClass(html, ['p2', 'p3'])
        .map((part) => part.trim())
        .filter(Boolean)
        .join('\n');
    }
    const attachments = appleJournalPhotos(html, path, files, date);
    if (!text.trim() && attachments.length === 0) {
      skipped += 1;
      continue;
    }
    entries.push({
      externalId: base,
      date,
      body: text.trim(),
      title,
      kind: 'imported',
      format: 'plain',
      source: 'apple_journal',
      createdAt: isoForDate(date),
      tags: [],
      showOnCalendar: false,
      attachments,
    });
  }
  return finalizeOutput({ entries, skipped, undated, tooLong: 0 }, 'apple_journal', 'apple_journal');
}

// ---------------------------------------------------------------------------
// Daylio CSV / generic CSV
// ---------------------------------------------------------------------------

function parseDaylioFiles(files: Map<string, Uint8Array>): JournalImportResult {
  const entries: ImportedJournalEntry[] = [];
  let undated = 0;
  let skipped = 0;
  for (const [path, bytes] of files) {
    if (!path.toLowerCase().endsWith('.csv')) continue;
    const rows = parseCsvRows(decodeText(bytes));
    if (rows.length === 0) continue;
    const header = (rows[0] ?? []).map((cell) => cell.trim().toLowerCase());
    const indexOf = (name: string) => header.indexOf(name);
    const dateIndex = indexOf('full_date');
    const timeIndex = indexOf('time');
    const moodIndex = indexOf('mood');
    const activitiesIndex = indexOf('activities');
    const titleIndex = indexOf('note_title');
    const noteIndex = indexOf('note');
    if (dateIndex === -1) continue;
    for (const row of rows.slice(1)) {
      if (row.every((cell) => !cell.trim())) continue;
      const dateText = (row[dateIndex] ?? '').trim();
      const timeText = timeIndex >= 0 ? (row[timeIndex] ?? '').trim() : '';
      const parsed = parseFlexibleDate(`${dateText} ${timeText}`.trim(), 'day-first') ?? parseFlexibleDate(dateText, 'day-first');
      if (!parsed) {
        undated += 1;
        continue;
      }
      const date = toDateKey(parsed.date);
      const mood = moodIndex >= 0 ? (row[moodIndex] ?? '').trim() : '';
      const activities = activitiesIndex >= 0 ? (row[activitiesIndex] ?? '').split('|').map((item) => item.trim()).filter(Boolean).join(', ') : '';
      const title = titleIndex >= 0 ? (row[titleIndex] ?? '').trim() : '';
      const note = noteIndex >= 0 ? (row[noteIndex] ?? '').trim() : '';
      const body = joinBodyParts([
        title,
        [note, mood ? `Mood: ${mood}` : '', activities ? `Activities: ${activities}` : ''].filter(Boolean).join('\n'),
      ]);
      if (!body) {
        skipped += 1;
        continue;
      }
      entries.push({
        externalId: `${dateText} ${timeText}`.trim() || null,
        date,
        body,
        title: null,
        kind: 'imported',
        format: 'plain',
        source: 'daylio',
        createdAt: isoForDate(date),
        tags: [],
        showOnCalendar: false,
      });
    }
  }
  return finalizeOutput({ entries, skipped, undated, tooLong: 0 }, 'daylio', 'daylio');
}

function parseGenericCsvFiles(files: Map<string, Uint8Array>): JournalImportResult {
  const entries: ImportedJournalEntry[] = [];
  let undated = 0;
  let skipped = 0;
  for (const [path, bytes] of files) {
    if (!path.toLowerCase().endsWith('.csv')) continue;
    const rows = parseCsvRows(decodeText(bytes));
    if (rows.length === 0) continue;
    const header = (rows[0] ?? []).map((cell) => cell.trim().toLowerCase());
    const dateIndex = header.findIndex((name) => name === 'full_date' || name === 'date');
    const noteIndex = header.findIndex((name) => name === 'note' || name === 'notes' || name === 'body' || name === 'text');
    const titleIndex = header.findIndex((name) => name === 'note_title' || name === 'title');
    for (const row of rows.slice(1)) {
      if (row.every((cell) => !cell.trim())) continue;
      const body = (noteIndex >= 0 ? row[noteIndex] : '')?.trim() ?? '';
      if (!body) {
        skipped += 1;
        continue;
      }
      const date = dateIndex >= 0 ? parseDateText(row[dateIndex] ?? '') : null;
      if (!date) {
        undated += 1;
        continue;
      }
      const title = titleIndex >= 0 ? (row[titleIndex]?.trim() ?? '') : '';
      entries.push({
        externalId: null,
        date,
        body,
        title: title.length > 0 ? title : null,
        kind: 'imported',
        format: 'plain',
        source: 'csv',
        createdAt: isoForDate(date),
        tags: [],
        showOnCalendar: false,
      });
    }
  }
  return finalizeOutput({ entries, skipped, undated, tooLong: 0 }, 'csv', 'csv');
}

// ---------------------------------------------------------------------------
// Evernote ENEX
// ---------------------------------------------------------------------------

function parseEnexDate(value: string): DateKey | null {
  const match = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z?$/.exec(value.trim());
  if (!match) return null;
  return validDateKey(Number(match[1]), Number(match[2]), Number(match[3]));
}

function parseEvernoteFiles(files: Map<string, Uint8Array>): JournalImportResult {
  const entries: ImportedJournalEntry[] = [];
  let undated = 0;
  let skipped = 0;
  for (const [path, bytes] of files) {
    if (!path.toLowerCase().endsWith('.enex')) continue;
    const contents = decodeText(bytes);
    const notes = contents.match(/<note>[\s\S]*?<\/note>/gi) ?? [];
    const fileDate = parseDateFromFileName(path);
    for (const note of notes) {
      const titleMatch = /<title>([\s\S]*?)<\/title>/i.exec(note);
      const title = titleMatch?.[1] ? decodeEntities(htmlToText(titleMatch[1])).trim() : '';
      const contentMatch = /<content>([\s\S]*?)<\/content>/i.exec(note);
      let rawContent = contentMatch?.[1] ?? '';
      const cdata = /^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/.exec(rawContent);
      if (cdata) rawContent = cdata[1] ?? '';
      else rawContent = decodeEntities(rawContent);
      const text = htmlToText(rawContent);
      const hasResources = /<resource>[\s\S]*?<\/resource>/i.test(note);
      if (!text.trim() && !hasResources) {
        skipped += 1;
        continue;
      }
      const createdMatch = /<created>([\s\S]*?)<\/created>/i.exec(note);
      const date = (createdMatch?.[1] ? parseEnexDate(createdMatch[1]) : null) ?? fileDate;
      if (!date) {
        undated += 1;
        continue;
      }
      const tags = [...note.matchAll(/<tag>([\s\S]*?)<\/tag>/gi)]
        .map((match) => decodeEntities(match[1] ?? '').trim())
        .filter(Boolean);
      const attachments: JournalAttachment[] = [];
      for (const resource of note.match(/<resource>[\s\S]*?<\/resource>/gi) ?? []) {
        const mime = /<mime>([\s\S]*?)<\/mime>/i.exec(resource)?.[1]?.trim() ?? '';
        const data = /<data>([\s\S]*?)<\/data>/i.exec(resource)?.[1];
        if (!data || !/^image\/(jpeg|png|webp|gif|heic|heif)$/i.test(mime)) continue;
        const fileName = /<file-name>([\s\S]*?)<\/file-name>/i.exec(resource)?.[1]?.trim() || `photo-${attachments.length + 1}`;
        const attachment = makePhotoAttachment(base64ToBytes(data), fileName, mime.toLowerCase(), isoForDate(date));
        if (attachment) attachments.push(attachment);
      }
      if (!text.trim() && attachments.length === 0) {
        skipped += 1;
        continue;
      }
      entries.push({
        externalId: `${createdMatch?.[1]?.trim() ?? ''}-${title}`,
        date,
        body: joinBodyParts([text, hashtags(tags).join(' ')]),
        title: title.length > 0 ? title : null,
        kind: 'imported',
        format: 'plain',
        source: 'evernote',
        createdAt: isoForDate(date),
        tags,
        showOnCalendar: false,
        attachments,
      });
    }
  }
  return finalizeOutput({ entries, skipped, undated, tooLong: 0 }, 'evernote', 'evernote');
}

// ---------------------------------------------------------------------------
// Google Keep
// ---------------------------------------------------------------------------

function parseKeepObject(raw: Record<string, unknown>, path: string, files: Map<string, Uint8Array>): ImportedJournalEntry | null {
  if (raw.isTrashed === true) return null;
  const createdUsec = typeof raw.createdTimestampUsec === 'number' ? raw.createdTimestampUsec : 0;
  if (!createdUsec || createdUsec <= 0) return null;
  const date = dateKeyFromTimestamp(createdUsec);
  if (!date) return null;
  const title = typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim() : null;
  const text = typeof raw.textContent === 'string' ? raw.textContent.trim() : '';
  const list = Array.isArray(raw.listContent)
    ? raw.listContent
        .map((item) => {
          if (!item || typeof item !== 'object') return '';
          const record = item as { text?: unknown; isChecked?: unknown };
          const value = typeof record.text === 'string' ? record.text : '';
          return value ? `- ${record.isChecked === true ? '[x] ' : ''}${value}` : '';
        })
        .filter(Boolean)
        .join('\n')
    : '';
  const body = joinBodyParts([text, list]);
  const tags = Array.isArray(raw.labels)
    ? raw.labels
        .map((label) => (label && typeof label === 'object' ? (label as { name?: unknown }).name : null))
        .filter((name): name is string => typeof name === 'string' && name.trim().length > 0)
        .map((name) => name.trim())
    : [];
  const attachments: JournalAttachment[] = [];
  const seen = new Set<string>();
  for (const attachment of Array.isArray(raw.attachments) ? raw.attachments : []) {
    if (!attachment || typeof attachment !== 'object') continue;
    const filePath = typeof (attachment as { filePath?: unknown }).filePath === 'string' ? (attachment as { filePath: string }).filePath : '';
    if (!filePath) continue;
    const resolved = resolvePath(dirname(path), filePath);
    const bytes = files.get(resolved);
    if (!bytes || seen.has(resolved)) continue;
    seen.add(resolved);
    const mimeType = mimeFromName(resolved);
    if (!mimeType) continue;
    const photo = makePhotoAttachment(bytes, basename(resolved), mimeType, isoForDate(date));
    if (photo) attachments.push(photo);
  }
  if (!body && attachments.length === 0) return null;
  return {
    externalId: stripExtension(basename(path)),
    date,
    body,
    title,
    kind: 'imported',
    format: list ? 'markdown' : 'plain',
    source: 'google_keep',
    createdAt: isoForDate(date, typeof raw.userEditedTimestampUsec === 'number' ? Math.floor(raw.userEditedTimestampUsec / 1000) : undefined),
    tags,
    showOnCalendar: false,
    attachments,
  };
}

function parseGoogleKeepFiles(files: Map<string, Uint8Array>): JournalImportResult {
  const entries: ImportedJournalEntry[] = [];
  let skipped = 0;
  for (const [path, bytes] of files) {
    if (!path.toLowerCase().endsWith('.json')) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(decodeText(bytes));
    } catch {
      continue;
    }
    const records = Array.isArray(parsed) ? parsed : [parsed];
    for (const record of records) {
      if (!record || typeof record !== 'object') continue;
      const raw = record as Record<string, unknown>;
      if (raw.isTrashed === true) continue;
      if (typeof raw.createdTimestampUsec !== 'number') continue;
      const entry = parseKeepObject(raw, path, files);
      if (entry) entries.push(entry);
      else skipped += 1;
    }
  }
  return finalizeOutput({ entries, skipped, undated: 0, tooLong: 0 }, 'google_keep', 'google_keep');
}

// ---------------------------------------------------------------------------
// Bear
// ---------------------------------------------------------------------------

const BEAR_BUNDLE_KEY = 'net.shinyfrog.bear';
const BEAR_TEXT_FILES = ['text.md', 'text.markdown', 'text.txt'];

function parseBearFiles(files: Map<string, Uint8Array>): JournalImportResult {
  const entries: ImportedJournalEntry[] = [];
  let undated = 0;
  let skipped = 0;
  const byBaseName = new Map<string, string>();
  for (const path of files.keys()) {
    const base = basename(path).toLowerCase();
    if (!byBaseName.has(base)) byBaseName.set(base, path);
  }
  for (const [path, bytes] of files) {
    if (basename(path).toLowerCase() !== 'info.json') continue;
    const dir = dirname(path);
    let info: Record<string, unknown> | null = null;
    try {
      const parsed = JSON.parse(decodeText(bytes)) as Record<string, unknown>;
      const bear = parsed[BEAR_BUNDLE_KEY];
      if (bear && typeof bear === 'object') info = bear as Record<string, unknown>;
    } catch {
      info = null;
    }
    if (!info || typeof info.uniqueIdentifier !== 'string' || !info.uniqueIdentifier || info.trashed === true) continue;
    const textPath = BEAR_TEXT_FILES.map((name) => (dir ? `${dir}/${name}` : name)).find((candidate) => files.has(candidate));
    if (!textPath) continue;
    const rawText = decodeText(files.get(textPath) ?? new Uint8Array());
    if (!rawText.trim()) {
      skipped += 1;
      continue;
    }
    const parsedDate = typeof info.creationDate === 'string' ? new Date(info.creationDate) : null;
    if (!parsedDate || Number.isNaN(parsedDate.getTime())) {
      undated += 1;
      continue;
    }
    const date = toDateKey(parsedDate);
    const attachments = markdownPhotos(rawText, textPath, files, byBaseName, isoForDate(date));
    entries.push({
      externalId: info.uniqueIdentifier,
      date,
      body: cleanMarkdownBody(rawText),
      title: null,
      kind: 'imported',
      format: 'markdown',
      source: 'bear',
      createdAt: isoForDate(date, info.creationDate),
      tags: [],
      showOnCalendar: false,
      attachments,
    });
  }
  return finalizeOutput({ entries, skipped, undated, tooLong: 0 }, 'bear', 'bear');
}

// ---------------------------------------------------------------------------
// Markdown (Notion, Obsidian, Apple Notes, Markdown)
// ---------------------------------------------------------------------------

const MARKDOWN_EXTENSIONS = ['.md', '.markdown', '.txt'];
const FRONTMATTER_PATTERN = /^---\n([\s\S]*?)\n---\n?/;
const PROPERTY_PATTERN = /^([^:\n]{1,40}):\s+(.+)$/;
const DATE_PROPERTY_PATTERN = /^(date|created|created at|created_at|created on|creation date|day|when|time|datetime|datum|fecha)$/i;
const HEADING_PATTERN = /^(#{1,6})\s+(.*)$/;
const HEADING_TIME_PATTERN = /\s*\((\d{1,2}):(\d{2})\)\s*$/;
const HEADING_SEPARATOR = /\s+[—–|-]\s+|:\s+/;
const BEAR_ID_SUFFIX = /\s+([0-9a-f]{32})$/;
const WIKI_IMAGE_PATTERN = /!\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/g;
const MARKDOWN_IMAGE_PATTERN = /!\[[^\]]*\]\(([^)]*)\)/g;
const PHOTO_COUNT_LINE = /^\d+ photos?$/;

interface MarkdownFile {
  path: string;
  key: string;
  name: string;
  title: string | null;
  properties: [string, string][];
  frontMatter: Map<string, string>;
  lines: string[];
}

function parseMarkdownFile(path: string, rawText: string): MarkdownFile {
  let text = rawText.replace(/\r\n?/g, '\n');
  const frontMatter = new Map<string, string>();
  const frontMatch = FRONTMATTER_PATTERN.exec(text);
  if (frontMatch) {
    for (const line of (frontMatch[1] ?? '').split('\n')) {
      const property = PROPERTY_PATTERN.exec(line.trim());
      if (property) frontMatter.set((property[1] ?? '').trim().toLowerCase(), (property[2] ?? '').trim().replace(/^["']|["']$/g, ''));
    }
    text = text.slice(frontMatch[0].length);
  }
  const lines = text.split('\n');
  let index = 0;
  while (index < lines.length && !(lines[index] ?? '').trim()) index += 1;
  let title: string | null = null;
  const headingMatch = HEADING_PATTERN.exec(lines[index] ?? '');
  if (headingMatch && headingMatch[1]?.length === 1) {
    const headingText = (headingMatch[2] ?? '').trim();
    const looksLikeDate =
      parseFlexibleDate(headingText, 'day-first') !== null ||
      parseFlexibleDate(headingText, 'month-first') !== null ||
      parseHeadingDate(headingText, 'day-first') !== null ||
      parseHeadingDate(headingText, 'month-first') !== null;
    if (!looksLikeDate) {
      title = headingText;
      index += 1;
    }
  }
  const properties: [string, string][] = [];
  let cursor = index;
  while (cursor < lines.length && !(lines[cursor] ?? '').trim()) cursor += 1;
  while (cursor < lines.length) {
    const line = lines[cursor] ?? '';
    const property = PROPERTY_PATTERN.exec(line);
    if (!property || HEADING_PATTERN.test(line)) break;
    properties.push([(property[1] ?? '').trim(), (property[2] ?? '').trim()]);
    cursor += 1;
  }
  const stem = stripExtension(basename(path));
  const bearSuffix = BEAR_ID_SUFFIX.exec(stem)?.[1];
  return {
    path,
    key: bearSuffix ?? path,
    name: stem.replace(BEAR_ID_SUFFIX, ''),
    title,
    properties,
    frontMatter,
    lines: lines.slice(index),
  };
}

interface HeadingEntry {
  date: ParsedDate;
  title: string | null;
  level: number;
  lines: string[];
}

function parseHeadingDate(text: string, order: DateOrder): { date: ParsedDate; title: string | null } | null {
  const direct = parseFlexibleDate(text, order);
  if (direct) return { date: direct, title: null };
  const separator = HEADING_SEPARATOR.exec(text);
  if (!separator) return null;
  const left = parseFlexibleDate(text.slice(0, separator.index), order);
  if (!left) return null;
  const title = text.slice(separator.index + separator[0].length).trim();
  return { date: left, title: title || null };
}

function markdownHeadingEntries(
  lines: readonly string[],
  order: DateOrder,
): { entries: HeadingEntry[]; preamble: string[] } {
  const entries: HeadingEntry[] = [];
  const preamble: string[] = [];
  let currentDate: { date: ParsedDate; level: number } | null = null;
  for (const line of lines) {
    const heading = HEADING_PATTERN.exec(line);
    if (heading) {
      const level = heading[1]?.length ?? 1;
      const text = (heading[2] ?? '').trim();
      const parsed = parseHeadingDate(text, order);
      if (parsed) {
        currentDate = { date: parsed.date, level };
        entries.push({ date: parsed.date, title: parsed.title, level, lines: [] });
        continue;
      }
      const timeMatch = HEADING_TIME_PATTERN.exec(text);
      if (currentDate && level > currentDate.level && timeMatch) {
        const titleText = text.slice(0, timeMatch.index).trim();
        const base = currentDate.date.date;
        const withTime = new Date(
          base.getFullYear(),
          base.getMonth(),
          base.getDate(),
          Number(timeMatch[1]),
          Number(timeMatch[2]),
        );
        if (entries.at(-1)?.lines.every((item) => !item.trim()) && entries.at(-1)?.title === null && entries.at(-1)?.level === currentDate.level) {
          // Keep the date heading entry even if empty: it may still hold a day-level note.
        }
        entries.push({
          date: { date: withTime, hasTime: true },
          title: /^note$/i.test(titleText) ? null : titleText || null,
          level,
          lines: [],
        });
        continue;
      }
    }
    if (entries.length === 0) {
      preamble.push(line);
      continue;
    }
    entries.at(-1)?.lines.push(line);
  }
  return { entries, preamble };
}

function resolveMarkdownFileDate(file: MarkdownFile, order: DateOrder): { date: ParsedDate; propertyLine: string | null } | null {
  for (const [key, value] of file.frontMatter) {
    if (!DATE_PROPERTY_PATTERN.test(key)) continue;
    const parsed = parseFlexibleDate(value, order);
    if (parsed) return { date: parsed, propertyLine: null };
  }
  const propertyCandidates = file.properties
    .filter(([key]) => DATE_PROPERTY_PATTERN.test(key))
    .map(([key, value]) => ({ line: `${key}: ${value}`, date: parseFlexibleDate(value, order) }))
    .filter((item): item is { line: string; date: ParsedDate } => item.date !== null);
  const propertyDate = propertyCandidates[0] ?? null;
  const titleDate = file.title ? parseFlexibleDate(file.title, order) : null;
  if (titleDate) {
    if (
      propertyDate &&
      propertyDate.date.hasTime &&
      !titleDate.hasTime &&
      propertyDate.date.date.toDateString() === titleDate.date.toDateString()
    ) {
      return { date: propertyDate.date, propertyLine: propertyDate.line };
    }
    return { date: titleDate, propertyLine: null };
  }
  if (propertyDate) return { date: propertyDate.date, propertyLine: propertyDate.line };
  const nameDate = parseFlexibleDate(file.name, order);
  if (nameDate) return { date: nameDate, propertyLine: null };
  const fileDate = parseDateFromFileName(file.name);
  if (fileDate) return { date: { date: new Date(`${fileDate}T00:00:00`), hasTime: false }, propertyLine: null };
  return null;
}

function markdownPhotos(
  text: string,
  path: string,
  files: Map<string, Uint8Array>,
  byBaseName: Map<string, string>,
  createdAt: string,
): JournalAttachment[] {
  const attachments: JournalAttachment[] = [];
  const seen = new Set<string>();
  const addPath = (candidate: string) => {
    if (!candidate || seen.has(candidate)) return;
    const bytes = files.get(candidate);
    if (!bytes) return;
    const mimeType = mimeFromName(candidate);
    if (!mimeType) return;
    seen.add(candidate);
    const attachment = makePhotoAttachment(bytes, basename(candidate), mimeType, createdAt);
    if (attachment) attachments.push(attachment);
  };
  for (const match of text.matchAll(MARKDOWN_IMAGE_PATTERN)) {
    let target = (match[1] ?? '').trim().replace(/\s+".*"$/, '');
    if (!target) continue;
    try {
      target = decodeURIComponent(target);
    } catch {
      // Keep the raw target.
    }
    const resolved = resolvePath(dirname(path), target);
    if (files.has(resolved)) addPath(resolved);
    else {
      const fallback = byBaseName.get(basename(resolved).toLowerCase());
      if (fallback) addPath(fallback);
    }
  }
  for (const match of text.matchAll(WIKI_IMAGE_PATTERN)) {
    const target = basename((match[1] ?? '').trim());
    const found = byBaseName.get(target.toLowerCase());
    if (found) addPath(found);
  }
  return attachments.slice(0, MAX_IMPORT_PHOTOS_PER_ENTRY);
}

function formatDateTimeKey(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

type MarkdownImportSource = 'notion' | 'obsidian' | 'apple_notes' | 'markdown' | 'bear';

function parseMarkdownFiles(
  files: Map<string, Uint8Array>,
  source: MarkdownImportSource,
): JournalImportResult {
  const byBaseName = new Map<string, string>();
  for (const path of files.keys()) {
    const base = basename(path).toLowerCase();
    if (!byBaseName.has(base)) byBaseName.set(base, path);
  }
  const markdownFiles: MarkdownFile[] = [];
  for (const [path, bytes] of files) {
    if (!hasExtension(path, MARKDOWN_EXTENSIONS)) continue;
    markdownFiles.push(parseMarkdownFile(path, decodeText(bytes)));
  }
  const order =
    detectDateOrder(
      markdownFiles.flatMap((file) => [
        ...file.properties.map(([, value]) => value),
        file.title ?? '',
        ...file.lines
          .filter((line) => HEADING_PATTERN.test(line))
          .map((line) => line.replace(HEADING_PATTERN, '$2')),
      ]),
    ) ?? defaultDateOrder();
  const entries: ImportedJournalEntry[] = [];
  const undated: string[] = [];
  for (const file of markdownFiles) {
    const { entries: headingEntries, preamble } = markdownHeadingEntries(file.lines, order);
    let preambleStart = 0;
    let preambleEnd = preamble.length;
    while (preambleStart < preambleEnd && !preamble[preambleStart]?.trim()) preambleStart += 1;
    while (preambleEnd > preambleStart && !preamble[preambleEnd - 1]?.trim()) preambleEnd -= 1;
    const preambleLines = preamble.slice(preambleStart, preambleEnd);
    if (headingEntries.length > 0 && preambleLines.length > 0) {
      const firstEntry = headingEntries[0];
      if (firstEntry) firstEntry.lines = [...preambleLines, '', ...firstEntry.lines];
    }
    const fileDate = headingEntries.length > 0 ? null : resolveMarkdownFileDate(file, order);
    if (fileDate) {
      const lines = file.lines.filter((line) => line.trim() !== fileDate.propertyLine);
      const content = lines.join('\n');
      const attachments = markdownPhotos(content, file.path, files, byBaseName, isoForDate(toDateKey(fileDate.date.date)));
      const body = cleanMarkdownBody(content.replace(/^\d+ photos?$/gm, ''));
      entries.push({
        externalId: file.key,
        date: toDateKey(fileDate.date.date),
        body,
        title: file.title && !parseFlexibleDate(file.title, order) ? file.title : null,
        kind: 'imported',
        format: 'markdown',
        source,
        createdAt: isoForDate(toDateKey(fileDate.date.date)),
        tags: [],
        showOnCalendar: false,
        attachments,
      });
      continue;
    }
    if (headingEntries.length === 0) {
      undated.push(basename(file.path));
      continue;
    }
    const key = file.key !== file.path ? file.key : file.name.replace(/\d{4}[-_.]\d{2}[-_.]\d{2}/g, '').replace(/[-_\s]+$/, '').trim();
    const seenTimes = new Map<string, number>();
    for (const heading of headingEntries) {
      const stamp = formatDateTimeKey(heading.date.date);
      const dup = seenTimes.get(stamp) ?? 0;
      seenTimes.set(stamp, dup + 1);
      const content = heading.lines.filter((line) => !PHOTO_COUNT_LINE.test(line.trim())).join('\n');
      const attachments = markdownPhotos(content, file.path, files, byBaseName, isoForDate(toDateKey(heading.date.date)));
      const body = cleanMarkdownBody(content);
      if (!body && attachments.length === 0) continue;
      entries.push({
        externalId: `${key}#${stamp}#${dup}`,
        date: toDateKey(heading.date.date),
        body,
        title: heading.title,
        kind: 'imported',
        format: 'markdown',
        source,
        createdAt: isoForDate(toDateKey(heading.date.date)),
        tags: [],
        showOnCalendar: false,
        attachments,
      });
    }
  }
  return finalizeOutput({ entries, skipped: 0, undated: undated.length, tooLong: 0 }, source, source);
}

// ---------------------------------------------------------------------------
// HTML fallback (legacy single-page import)
// ---------------------------------------------------------------------------

function parseHtmlImport(contents: string, fileName: string): JournalImportResult {
  const source = sourceFromFileName(fileName, 'html');
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(contents);
  const text = htmlToText(contents);
  if (text.length === 0) return finalizeOutput({ entries: [], skipped: 1, undated: 0, tooLong: 0 }, source, null);
  const date = parseDateFromFileName(fileName) ?? parseDateText(text.slice(0, 80));
  if (!date) return finalizeOutput({ entries: [], skipped: 0, undated: 1, tooLong: 0 }, source, null);
  return finalizeOutput(
    {
      entries: [
        {
          externalId: null,
          date,
          body: text,
          title: titleMatch?.[1] ? htmlToText(titleMatch[1]) : null,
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
      tooLong: 0,
    },
    source,
    null,
  );
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

function emptyResult(format: string, source: JournalImportSource | null): JournalImportResult {
  return { format, source, entries: [], skipped: 0, undated: 0, tooLong: 0, photos: 0 };
}

function detectFilesSource(files: Map<string, Uint8Array>): JournalImportSource {
  const names = [...files.keys()];
  if (names.some((name) => name.toLowerCase().endsWith('.enex'))) return 'evernote';
  for (const [path, bytes] of files) {
    if (basename(path).toLowerCase() === 'info.json') {
      const text = decodeText(bytes);
      if (text.includes(BEAR_BUNDLE_KEY)) return 'bear';
    }
  }
  for (const [path, bytes] of files) {
    if (!path.toLowerCase().endsWith('.json')) continue;
    try {
      const parsed = JSON.parse(decodeText(bytes)) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const record = parsed as Record<string, unknown>;
        if (record.format === 'superfocus-journal' || (record.collections && typeof record.collections === 'object')) return 'superfocus';
        if (Array.isArray(record.entries)) return 'day_one';
      }
      if (Array.isArray(parsed) && parsed.some((item) => item && typeof item === 'object' && 'createdTimestampUsec' in item)) {
        return 'google_keep';
      }
      if (parsed && typeof parsed === 'object' && 'createdTimestampUsec' in (parsed as Record<string, unknown>)) {
        return 'google_keep';
      }
    } catch {
      // Ignore unreadable JSON during detection.
    }
  }
  if (names.some((name) => /\.html?$/i.test(name))) return 'apple_journal';
  if (names.some((name) => name.toLowerCase().endsWith('.csv'))) {
    for (const [path, bytes] of files) {
      if (!path.toLowerCase().endsWith('.csv')) continue;
      const header = (parseCsvRows(decodeText(bytes))[0] ?? []).map((cell) => cell.trim().toLowerCase());
      if (header.includes('full_date') || (header.includes('mood') && header.includes('activities'))) return 'daylio';
    }
    return 'csv';
  }
  if (names.some((name) => hasExtension(name, MARKDOWN_EXTENSIONS))) return 'markdown';
  if (names.some((name) => name.toLowerCase().endsWith('.json'))) return 'day_one';
  return 'markdown';
}

export function parseJournalImportFiles(
  inputFiles: readonly JournalImportFile[],
  source: JournalImportSource | 'auto',
): JournalImportResult {
  const files = expandJournalImportFiles(inputFiles);
  if (files.size === 0) return emptyResult(source === 'auto' ? 'auto' : source, source === 'auto' ? null : source);
  const resolved = source === 'auto' ? detectFilesSource(files) : source;
  switch (resolved) {
    case 'day_one':
      return parseDayOneFiles(files);
    case 'apple_journal':
      return parseAppleJournalFiles(files);
    case 'daylio':
      return parseDaylioFiles(files);
    case 'evernote':
      return parseEvernoteFiles(files);
    case 'google_keep':
      return parseGoogleKeepFiles(files);
    case 'bear':
      return parseBearFiles(files);
    case 'notion':
    case 'obsidian':
    case 'apple_notes':
    case 'markdown':
      return parseMarkdownFiles(files, resolved);
    case 'superfocus': {
      const entries: ImportedJournalEntry[] = [];
      let skipped = 0;
      let undated = 0;
      let matched = false;
      for (const [path, bytes] of files) {
        if (!path.toLowerCase().endsWith('.json')) continue;
        const result = parseJsonEntriesFromText(decodeText(bytes), path);
        if (!result) continue;
        matched = true;
        entries.push(...result.entries);
        skipped += result.skipped;
        undated += result.undated;
      }
      if (!matched) return emptyResult('superfocus-journal', 'superfocus');
      return finalizeOutput({ entries, skipped, undated, tooLong: 0 }, 'superfocus-journal', 'superfocus');
    }
    case 'csv':
      return parseGenericCsvFiles(files);
    default:
      return emptyResult(resolved, resolved);
  }
}

export function parseJournalImport(fileName: string, contents: string): JournalImportResult {
  const lower = fileName.toLowerCase();
  const trimmed = contents.trim();
  if (lower.endsWith('.enex')) {
    return parseEvernoteFiles(new Map([[fileName, encodeText(contents)]]));
  }
  if (lower.endsWith('.json')) {
    const result = parseJsonEntriesFromText(contents, fileName);
    if (result) return result;
    throw new Error('That JSON file has no journal entries.');
  }
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    const result = parseJsonEntriesFromText(contents, fileName);
    if (result) return result;
  }
  if (lower.endsWith('.csv')) {
    const header = (parseCsvRows(contents)[0] ?? []).map((cell) => cell.trim().toLowerCase());
    const isDaylio =
      lower.includes('daylio') || header.includes('full_date') || (header.includes('mood') && header.includes('activities'));
    const map = new Map([[fileName, encodeText(contents)]]);
    return isDaylio ? parseDaylioFiles(map) : parseGenericCsvFiles(map);
  }
  if (lower.endsWith('.html') || lower.endsWith('.htm')) {
    return parseHtmlImport(contents, fileName);
  }
  const source = sourceFromFileName(fileName, 'markdown');
  const resolvedSource: JournalImportSource =
    source === 'notion' || source === 'obsidian' || source === 'apple_notes' ? source : 'markdown';
  return parseMarkdownFiles(new Map([[fileName, encodeText(contents)]]), resolvedSource);
}

interface DedupeEntry {
  id?: string;
  externalId: string | null;
  date: DateKey;
  body: string;
  attachments?: readonly { kind: string; dataUrl?: string }[];
}

function dedupeKey(entry: DedupeEntry): string {
  const body = entry.body.trim();
  if (body.length > 0) return `${entry.date}:${body}`;
  const firstPhoto = (entry.attachments ?? []).find((attachment) => attachment.kind === 'photo' && attachment.dataUrl);
  return firstPhoto?.dataUrl ? `${entry.date}::photo:${firstPhoto.dataUrl}` : `${entry.date}:`;
}

function createDedupe(existing: readonly DedupeEntry[]) {
  const ids = new Set<string>();
  const keys = new Set<string>();
  const remember = (entry: DedupeEntry) => {
    if (entry.id) ids.add(entry.id);
    if (entry.externalId) ids.add(entry.externalId);
    keys.add(dedupeKey(entry));
  };
  for (const entry of existing) remember(entry);
  return {
    isKnown: (entry: DedupeEntry) => (entry.externalId ? ids.has(entry.externalId) : keys.has(dedupeKey(entry))),
    remember,
  };
}

export interface ImportJournalResult {
  imported: number;
  skipped: number;
  undated: number;
  entries: ReturnType<typeof journalEntrySchema.parse>[];
}

export async function importJournalEntries(
  store: LocalStore,
  result: JournalImportResult,
  now: Date = new Date(),
): Promise<ImportJournalResult> {
  const existing = await store.journalEntries.list();
  const dedupe = createDedupe(existing);
  const saved: ImportJournalResult['entries'] = [];
  let skipped = result.skipped;
  for (const item of result.entries) {
    if (dedupe.isKnown(item)) {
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
    dedupe.remember(entry);
    saved.push(entry);
  }
  void now;
  return { imported: saved.length, skipped, undated: result.undated, entries: saved };
}

export interface JournalImportPreview {
  newEntries: ImportedJournalEntry[];
  known: number;
  photos: number;
  first: DateKey | null;
  last: DateKey | null;
  undated: number;
  tooLong: number;
  dayOnly: boolean;
}

export function previewJournalImport(
  existing: readonly {
    id?: string;
    externalId: string | null;
    date: DateKey;
    body: string;
    attachments?: readonly { kind: string; dataUrl?: string }[];
  }[],
  result: JournalImportResult,
): JournalImportPreview {
  const dedupe = createDedupe(existing);
  const newEntries: ImportedJournalEntry[] = [];
  for (const entry of result.entries) {
    if (dedupe.isKnown(entry)) continue;
    newEntries.push(entry);
    dedupe.remember(entry);
  }
  const dates = newEntries.map((entry) => entry.date).sort();
  return {
    newEntries,
    known: result.entries.length - newEntries.length,
    photos: countPhotos(newEntries),
    first: dates[0] ?? null,
    last: dates.at(-1) ?? null,
    undated: result.undated,
    tooLong: result.tooLong,
    dayOnly: result.source === 'apple_journal' && newEntries.length > 0,
  };
}
