import { toDateKey } from './date';
import { blockSchema, type Block, type ExtensionId } from './domain';
import { newBlockId } from './ids';
import { getAppSettings, saveToolkitSettings } from './settings';
import type { LocalStore } from './store';

export interface ExtensionCard {
  id: ExtensionId;
  name: string;
  description: string;
  detail: string;
  badge?: string;
  localOnly?: boolean;
}

export const EXTENSION_CARDS: readonly ExtensionCard[] = [
  {
    id: 'distractionBlocking',
    name: 'Distraction Blocking',
    description: 'Close or hide chosen apps and websites during focus, protected time and sleep.',
    detail: 'Presets block or allow chosen apps and websites during focus, sleep, protected time and Top Thing. Set them up in Settings → Distraction Blocking.',
  },
  {
    id: 'attentionBudget',
    name: 'Attention Budget',
    description: 'A daily allowance of minutes for distracting apps and websites.',
    detail: 'Daily minute allowances for distracting apps and websites, with a heads-up before they run out. Set them up in Settings → Attention Budget.',
  },
  {
    id: 'topThing',
    name: 'Top Thing',
    description: 'Promise your coach one task a day and lock distractions until it is done.',
    detail: 'Pick one task a day, lock distractions until it is done, and share what you got done. Set it up in Settings → Top Thing.',
  },
  {
    id: 'pomodoro',
    name: 'Pomodoro',
    description: 'A repeating work-and-break rhythm (25/5, 50/10, or 90/15) for focus sessions.',
    detail: 'Runs in the focus timer and floating timer. Pick a rhythm on the Focus page.',
  },
  {
    id: 'realityTracking',
    name: 'Reality Tracking',
    description: 'See where your day really went, next to what you planned.',
    detail: 'Desktop only. Captures local chunks and heartbeats during focus with a privacy blocklist; needs Screen Recording and Accessibility permissions. Nothing is uploaded.',
  },
  {
    id: 'meetingsCoach',
    name: 'Meetings Coach',
    description: 'Never miss an action item from a meeting.',
    detail: 'Local-first: no meeting provider is connected. Paste meeting notes into your journal or braindump instead.',
    localOnly: true,
  },
  {
    id: 'writingCoach',
    name: 'Writing Coach',
    description: 'Get a second read on what you wrote.',
    detail: 'Local-first: writing feedback stays on your device; there is no server review.',
    localOnly: true,
  },
  {
    id: 'stack',
    name: 'Stack',
    description: 'Sequence the tasks you plan to do today and project them onto your calendar.',
    detail: 'Runs on the Tasks page and calendar.',
  },
];

export type IntegrationId = 'calendar' | 'slack' | 'meetings' | 'mcp' | 'api' | 'connectors';

export interface IntegrationCard {
  id: IntegrationId;
  name: string;
  description: string;
  detail: string;
  badge?: string;
  local: boolean;
}

export const INTEGRATION_CARDS: readonly IntegrationCard[] = [
  {
    id: 'calendar',
    name: 'Calendar',
    description: 'Your local calendar and a read-only system calendar import.',
    detail:
      'Your blocks in this app are the local calendar. Import an .ics export from Apple Calendar or Outlook to read system events into your calendar — one-way and read-only.',
    local: true,
  },
  {
    id: 'slack',
    name: 'Slack',
    description: "Show teammates when you're in deep work",
    detail: 'The local-first clone has no Slack account or server connection. Nothing leaves this device.',
    local: false,
  },
  {
    id: 'meetings',
    name: 'Meetings',
    description: 'Never miss an action item from a meeting',
    detail: 'No meeting connectors (Fathom, Grain, Granola, Zoom) in the local-first clone. Paste notes into your journal or braindump instead.',
    local: false,
  },
  {
    id: 'mcp',
    name: 'MCP',
    description: 'Bring your tasks, goals and calendar into any AI assistant',
    detail: 'No MCP server runs in the local-first clone. Your data stays in the local store and can be exported as JSON.',
    local: false,
  },
  {
    id: 'api',
    name: 'API',
    description: 'Build your own tools on Superfocus',
    detail: 'There is no hosted API. Export and import your data as JSON from Settings → General.',
    local: false,
  },
  {
    id: 'connectors',
    name: 'Connectors for your coach',
    description: 'Gmail, Notion, Linear and many more',
    badge: 'Beta',
    detail: 'No third-party connectors in the local-first clone. Your coach reads only the data in this app.',
    local: false,
  },
];

export interface ParsedIcsEvent {
  externalId: string;
  title: string;
  startTime: string;
  endTime: string;
  isAllDay: boolean;
  notes: string;
}

function unfoldIcs(contents: string): string[] {
  const rawLines = contents.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const lines: string[] = [];
  for (const line of rawLines) {
    if ((line.startsWith(' ') || line.startsWith('\t')) && lines.length > 0) {
      lines[lines.length - 1] = `${lines[lines.length - 1]}${line.slice(1)}`;
    } else {
      lines.push(line);
    }
  }
  return lines;
}

function unescapeIcsText(value: string): string {
  return value
    .replace(/\\n/gi, '\n')
    .replace(/\\,/g, ',')
    .replace(/\\;/g, ';')
    .replace(/\\\\/g, '\\');
}

function parseTzid(params: string): string | null {
  const match = /(?:^|;)TZID=([^;:]+)/i.exec(params);
  if (!match?.[1]) return null;
  return match[1].trim().replace(/^"|"$/g, '');
}

function zonedTimeToUtc(
  year: number,
  month: number,
  day: number,
  hours: number,
  minutes: number,
  seconds: number,
  timeZone: string,
): Date | null {
  try {
    const utcGuess = Date.UTC(year, month - 1, day, hours, minutes, seconds);
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
    let timestamp = utcGuess;
    for (let index = 0; index < 3; index += 1) {
      const parts = formatter.formatToParts(new Date(timestamp));
      const value = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? NaN);
      const asUtc = Date.UTC(value('year'), value('month') - 1, value('day'), value('hour'), value('minute'), value('second'));
      if (!Number.isFinite(asUtc)) return null;
      const diff = utcGuess - asUtc;
      if (diff === 0) break;
      timestamp += diff;
    }
    const date = new Date(timestamp);
    return Number.isNaN(date.getTime()) ? null : date;
  } catch {
    return null;
  }
}

function parseIcsDate(value: string, params: string): { iso: string; isDateOnly: boolean } | null {
  const trimmed = value.trim();
  const dateOnly = /^(\d{4})(\d{2})(\d{2})$/.exec(trimmed);
  if (dateOnly) {
    const year = Number(dateOnly[1]);
    const month = Number(dateOnly[2]);
    const day = Number(dateOnly[3]);
    const date = new Date(year, month - 1, day, 0, 0, 0, 0);
    if (Number.isNaN(date.getTime())) return null;
    return { iso: date.toISOString(), isDateOnly: true };
  }
  const dateTime = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z)?$/.exec(trimmed);
  if (!dateTime) return null;
  const year = Number(dateTime[1]);
  const month = Number(dateTime[2]);
  const day = Number(dateTime[3]);
  const hours = Number(dateTime[4]);
  const minutes = Number(dateTime[5]);
  const seconds = Number(dateTime[6]);
  const utc = Boolean(dateTime[7]);
  const tzid = parseTzid(params);
  const date = utc
    ? new Date(Date.UTC(year, month - 1, day, hours, minutes, seconds))
    : tzid
      ? (zonedTimeToUtc(year, month, day, hours, minutes, seconds, tzid) ?? new Date(year, month - 1, day, hours, minutes, seconds))
      : new Date(year, month - 1, day, hours, minutes, seconds);
  if (Number.isNaN(date.getTime())) return null;
  return { iso: date.toISOString(), isDateOnly: false };
}

function parseIcsDuration(value: string): number | null {
  const match = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/i.exec(value.trim());
  if (!match) return null;
  const sign = match[1] === '-' ? -1 : 1;
  const weeks = Number(match[2] ?? 0);
  const days = Number(match[3] ?? 0);
  const hours = Number(match[4] ?? 0);
  const minutes = Number(match[5] ?? 0);
  const seconds = Number(match[6] ?? 0);
  const ms = (((weeks * 7 + days) * 24 + hours) * 60 + minutes) * 60_000 + seconds * 1000;
  return ms > 0 ? sign * ms : null;
}

function hashString(value: string): string {
  let hash = 0;
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 31 + value.charCodeAt(index)) | 0;
  }
  return Math.abs(hash).toString(36);
}

export function parseIcs(contents: string): ParsedIcsEvent[] {
  const lines = unfoldIcs(contents);
  const events: ParsedIcsEvent[] = [];
  let current: Record<string, { value: string; params: string }> | null = null;
  let inAlarm = false;
  const flush = () => {
    if (!current) return;
    if (current.STATUS?.value.trim().toUpperCase() === 'CANCELLED') {
      current = null;
      return;
    }
    const start = current.DTSTART ? parseIcsDate(current.DTSTART.value, current.DTSTART.params) : null;
    if (!start) {
      current = null;
      return;
    }
    const end = current.DTEND ? parseIcsDate(current.DTEND.value, current.DTEND.params) : null;
    const durationMs = current.DURATION ? parseIcsDuration(current.DURATION.value) : null;
    const title = current.SUMMARY ? unescapeIcsText(current.SUMMARY.value).trim() : 'Untitled event';
    const notes = current.DESCRIPTION ? unescapeIcsText(current.DESCRIPTION.value).trim() : '';
    const uid = current.UID?.value.trim() ?? '';
    const isAllDay = start.isDateOnly;
    let endIso = end?.iso ?? null;
    if (!endIso && durationMs) {
      endIso = new Date(new Date(start.iso).getTime() + durationMs).toISOString();
    }
    if (!endIso) {
      endIso = isAllDay
        ? new Date(new Date(start.iso).getTime() + 86_400_000).toISOString()
        : new Date(new Date(start.iso).getTime() + 3_600_000).toISOString();
    }
    if (new Date(endIso).getTime() <= new Date(start.iso).getTime()) {
      endIso = new Date(new Date(start.iso).getTime() + (isAllDay ? 86_400_000 : 3_600_000)).toISOString();
    }
    events.push({
      externalId: uid ? `ics:${uid}` : `ics:${hashString(`${title}|${start.iso}|${endIso}`)}`,
      title: title || 'Untitled event',
      startTime: start.iso,
      endTime: endIso,
      isAllDay,
      notes,
    });
    current = null;
  };
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed === 'BEGIN:VEVENT') {
      current = {};
      inAlarm = false;
      continue;
    }
    if (trimmed === 'END:VEVENT') {
      flush();
      inAlarm = false;
      continue;
    }
    if (trimmed === 'BEGIN:VALARM') {
      inAlarm = true;
      continue;
    }
    if (trimmed === 'END:VALARM') {
      inAlarm = false;
      continue;
    }
    if (!current || inAlarm) continue;
    const colon = line.indexOf(':');
    if (colon < 0) continue;
    const keyPart = line.slice(0, colon);
    const value = line.slice(colon + 1);
    const [name, ...paramParts] = keyPart.split(';');
    const key = (name ?? '').toUpperCase();
    if (!['DTSTART', 'DTEND', 'DURATION', 'SUMMARY', 'DESCRIPTION', 'UID', 'STATUS'].includes(key)) continue;
    current[key] = { value, params: paramParts.join(';') };
  }
  return events;
}

export interface ImportSystemCalendarResult {
  events: number;
  imported: number;
  updated: number;
}

export async function importSystemCalendar(
  store: LocalStore,
  fileName: string,
  contents: string,
  now: Date = new Date(),
): Promise<ImportSystemCalendarResult> {
  const parsedEvents = parseIcs(contents);
  const uniqueEvents = new Map<string, ParsedIcsEvent>();
  for (const event of parsedEvents) uniqueEvents.set(event.externalId, event);
  const events = [...uniqueEvents.values()];
  const existing = await store.blocks.list();
  const settings = await getAppSettings(store);
  const treatAsEvents = settings.time.treatAllImportsAsEvents;
  const byExternalId = new Map(
    existing.filter((block) => block.source === 'systemCalendar' && block.externalId).map((block) => [block.externalId as string, block]),
  );
  const keptIds = new Set<string>();
  let imported = 0;
  let updated = 0;
  for (const event of events) {
    const ended = new Date(event.endTime).getTime() < now.getTime();
    const match = byExternalId.get(event.externalId);
    if (match) {
      const next: Block = blockSchema.parse({
        ...match,
        title: event.title,
        notes: event.notes,
        startTime: event.startTime,
        endTime: event.endTime,
        isAllDay: event.isAllDay,
        isCompleted: treatAsEvents ? ended : match.isCompleted,
      });
      await store.blocks.save(next);
      keptIds.add(next.id);
      updated += 1;
    } else {
      const block: Block = blockSchema.parse({
        id: newBlockId(),
        title: event.title,
        notes: event.notes,
        type: 'event',
        startTime: event.startTime,
        endTime: event.endTime,
        goalId: null,
        taskId: null,
        isCompleted: treatAsEvents ? ended : false,
        isAllDay: event.isAllDay,
        ritual: null,
        recurrence: null,
        recurrenceExceptions: [],
        excludedFromFocusScore: true,
        energyRating: null,
        reflection: null,
        source: 'systemCalendar',
        externalId: event.externalId,
      });
      await store.blocks.save(block);
      keptIds.add(block.id);
      imported += 1;
    }
  }
  for (const block of existing) {
    if (block.source === 'systemCalendar' && !keptIds.has(block.id)) {
      await store.blocks.delete(block.id);
    }
  }
  await saveToolkitSettings(store, {
    systemCalendar: {
      lastImportedAt: now.toISOString(),
      lastFileName: fileName,
      eventCount: events.length,
    },
  });
  return { events: events.length, imported, updated };
}

export async function clearSystemCalendar(store: LocalStore): Promise<number> {
  const blocks = await store.blocks.list();
  const systemBlocks = blocks.filter((block) => block.source === 'systemCalendar');
  for (const block of systemBlocks) await store.blocks.delete(block.id);
  await saveToolkitSettings(store, {
    systemCalendar: { lastImportedAt: null, lastFileName: null, eventCount: 0 },
  });
  return systemBlocks.length;
}

export function systemCalendarBlocks(blocks: readonly Block[]): Block[] {
  return blocks.filter((block) => block.source === 'systemCalendar');
}

export function systemCalendarSummary(blocks: readonly Block[], todayKey: string = toDateKey(new Date())): {
  total: number;
  upcoming: number;
} {
  const system = systemCalendarBlocks(blocks);
  return {
    total: system.length,
    upcoming: system.filter((block) => toDateKey(new Date(block.endTime)) >= todayKey).length,
  };
}
