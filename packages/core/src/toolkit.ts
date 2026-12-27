import { toDateKey } from './date';
import { blockSchema, type Block, type ExtensionId } from './domain';
import { newBlockId } from './ids';
import { getToolkitSettings, saveToolkitSettings } from './settings';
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
    detail: 'The Shield and app blocking land in GTD-282. Turning this on saves your choice for when they arrive.',
  },
  {
    id: 'attentionBudget',
    name: 'Attention Budget',
    description: 'A daily allowance of minutes for distracting apps and websites.',
    detail: 'Attention Budget lands in GTD-282. Turning this on saves your choice for when it arrives.',
  },
  {
    id: 'topThing',
    name: 'Top Thing',
    description: 'Promise your coach one task a day and lock distractions until it is done.',
    detail: 'Top Thing lands in GTD-282. Turning this on saves your choice for when it arrives.',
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
    detail: 'Desktop only. Needs Screen Recording and Accessibility permissions. Capture itself is not part of this build.',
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
  const date = utc ? new Date(Date.UTC(year, month - 1, day, hours, minutes, seconds)) : new Date(year, month - 1, day, hours, minutes, seconds);
  if (Number.isNaN(date.getTime())) return null;
  void params;
  return { iso: date.toISOString(), isDateOnly: false };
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
  const flush = () => {
    if (!current) return;
    const start = current.DTSTART ? parseIcsDate(current.DTSTART.value, current.DTSTART.params) : null;
    if (!start) {
      current = null;
      return;
    }
    const end = current.DTEND ? parseIcsDate(current.DTEND.value, current.DTEND.params) : null;
    const title = current.SUMMARY ? unescapeIcsText(current.SUMMARY.value).trim() : 'Untitled event';
    const notes = current.DESCRIPTION ? unescapeIcsText(current.DESCRIPTION.value).trim() : '';
    const uid = current.UID?.value.trim() ?? '';
    const isAllDay = start.isDateOnly;
    let endIso = end?.iso ?? null;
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
      continue;
    }
    if (trimmed === 'END:VEVENT') {
      flush();
      continue;
    }
    if (!current) continue;
    const colon = line.indexOf(':');
    if (colon < 0) continue;
    const keyPart = line.slice(0, colon);
    const value = line.slice(colon + 1);
    const [name, ...paramParts] = keyPart.split(';');
    const key = (name ?? '').toUpperCase();
    if (!['DTSTART', 'DTEND', 'SUMMARY', 'DESCRIPTION', 'UID'].includes(key)) continue;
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
  const events = parseIcs(contents);
  const existing = await store.blocks.list();
  const byExternalId = new Map(
    existing.filter((block) => block.source === 'systemCalendar' && block.externalId).map((block) => [block.externalId as string, block]),
  );
  let imported = 0;
  let updated = 0;
  for (const event of events) {
    const match = byExternalId.get(event.externalId);
    if (match) {
      const next: Block = blockSchema.parse({
        ...match,
        title: event.title,
        notes: event.notes,
        startTime: event.startTime,
        endTime: event.endTime,
        isAllDay: event.isAllDay,
      });
      await store.blocks.save(next);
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
        isCompleted: false,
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
      imported += 1;
    }
  }
  const current = await getToolkitSettings(store);
  await saveToolkitSettings(store, {
    systemCalendar: {
      lastImportedAt: now.toISOString(),
      lastFileName: fileName,
      eventCount: events.length,
    },
  });
  void current;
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
