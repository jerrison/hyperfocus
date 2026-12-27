import { describe, expect, it } from 'vitest';
import { EXTENSION_CARDS, INTEGRATION_CARDS, clearSystemCalendar, importSystemCalendar, parseIcs, systemCalendarBlocks, systemCalendarSummary } from './toolkit';
import { getToolkitSettings, saveTimeSettings, setExtensionEnabled } from './settings';
import { MemoryStorageAdapter } from './storage';
import { createLocalStore } from './store';

const NOW = new Date('2026-12-26T15:00:00.000Z');

const ICS = [
  'BEGIN:VCALENDAR',
  'VERSION:2.0',
  'BEGIN:VEVENT',
  'UID:event-1@example.test',
  'DTSTART:20261228T170000Z',
  'DTEND:20261228T180000Z',
  'SUMMARY:Team sync',
  'DESCRIPTION:Weekly catch up\\nBring notes',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:event-2@example.test',
  'DTSTART;VALUE=DATE:20261229',
  'DTEND;VALUE=DATE:20261230',
  'SUMMARY:Offsite',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'DTSTART:20261230T090000Z',
  'SUMMARY:No uid event',
  'END:VEVENT',
  'END:VCALENDAR',
].join('\r\n');

describe('toolkit', () => {
  it('lists 8 extension cards and 6 integration cards', () => {
    expect(EXTENSION_CARDS).toHaveLength(8);
    expect(new Set(EXTENSION_CARDS.map((card) => card.id)).size).toBe(8);
    expect(INTEGRATION_CARDS).toHaveLength(6);
    expect(INTEGRATION_CARDS.find((card) => card.id === 'calendar')?.local).toBe(true);
  });

  it('persists extension toggles', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    const defaults = await getToolkitSettings(store);
    expect(defaults.extensions.stack).toBe(true);
    expect(defaults.extensions.realityTracking).toBe(false);
    const next = await setExtensionEnabled(store, 'realityTracking', true);
    expect(next.extensions.realityTracking).toBe(true);
    expect((await getToolkitSettings(store)).extensions.realityTracking).toBe(true);
  });

  it('parses ICS events including all-day and folded lines', () => {
    const events = parseIcs(ICS.replace('SUMMARY:Team sync', 'SUMMARY:Team\r\n  sync'));
    expect(events).toHaveLength(3);
    expect(events[0]).toMatchObject({
      externalId: 'ics:event-1@example.test',
      title: 'Team sync',
      isAllDay: false,
      notes: 'Weekly catch up\nBring notes',
    });
    expect(events[0]?.startTime).toBe('2026-12-28T17:00:00.000Z');
    expect(events[1]).toMatchObject({ title: 'Offsite', isAllDay: true });
    expect(events[2]?.title).toBe('No uid event');
    expect(events[2]?.externalId).toMatch(/^ics:/);
  });

  it('imports system calendar events as read-only blocks and updates them on re-import', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    const first = await importSystemCalendar(store, 'calendar.ics', ICS, NOW);
    expect(first).toEqual({ events: 3, imported: 3, updated: 0 });
    const blocks = await store.blocks.list();
    expect(systemCalendarBlocks(blocks)).toHaveLength(3);
    const teamSync = blocks.find((block) => block.title === 'Team sync');
    expect(teamSync?.source).toBe('systemCalendar');
    expect(teamSync?.type).toBe('event');
    expect(teamSync?.excludedFromFocusScore).toBe(true);
    expect(systemCalendarSummary(blocks, '2026-12-26')).toEqual({ total: 3, upcoming: 3 });

    const updatedIcs = ICS.replace('SUMMARY:Team sync', 'SUMMARY:Team sync (moved)');
    const second = await importSystemCalendar(store, 'calendar.ics', updatedIcs, NOW);
    expect(second).toEqual({ events: 3, imported: 0, updated: 3 });
    expect((await store.blocks.list()).some((block) => block.title === 'Team sync (moved)')).toBe(true);
    const settings = await getToolkitSettings(store);
    expect(settings.systemCalendar).toEqual({ lastImportedAt: NOW.toISOString(), lastFileName: 'calendar.ics', eventCount: 3 });

    const removed = await clearSystemCalendar(store);
    expect(removed).toBe(3);
    expect(await store.blocks.list()).toEqual([]);
    expect((await getToolkitSettings(store)).systemCalendar.eventCount).toBe(0);
  });

  it('parses TZID, DURATION and skips cancelled events', () => {
    const ics = [
      'BEGIN:VCALENDAR',
      'BEGIN:VEVENT',
      'UID:tz-1@example.test',
      'DTSTART;TZID=America/New_York:20261228T090000',
      'DURATION:PT1H30M',
      'SUMMARY:New York standup',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:cancelled@example.test',
      'DTSTART:20261228T170000Z',
      'STATUS:CANCELLED',
      'SUMMARY:Cancelled meeting',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n');
    const events = parseIcs(ics);
    expect(events).toHaveLength(1);
    expect(events[0]?.startTime).toBe('2026-12-28T14:00:00.000Z');
    expect(events[0]?.endTime).toBe('2026-12-28T15:30:00.000Z');
  });

  it('removes system events that disappear from a re-imported file', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    await importSystemCalendar(store, 'calendar.ics', ICS, NOW);
    const onlyFirst = [
      'BEGIN:VCALENDAR',
      'BEGIN:VEVENT',
      'UID:event-1@example.test',
      'DTSTART:20261228T170000Z',
      'DTEND:20261228T180000Z',
      'SUMMARY:Team sync',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n');
    const second = await importSystemCalendar(store, 'calendar.ics', onlyFirst, NOW);
    expect(second).toEqual({ events: 1, imported: 0, updated: 1 });
    expect(systemCalendarBlocks(await store.blocks.list())).toHaveLength(1);
  });

  it('marks ended imports complete when calendar imports are treated as events', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    await saveTimeSettings(store, { treatAllImportsAsEvents: true });
    const ics = [
      'BEGIN:VCALENDAR',
      'BEGIN:VEVENT',
      'UID:past@example.test',
      'DTSTART:20261226T100000Z',
      'DTEND:20261226T110000Z',
      'SUMMARY:Past meeting',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:future@example.test',
      'DTSTART:20261228T170000Z',
      'DTEND:20261228T180000Z',
      'SUMMARY:Future meeting',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n');
    await importSystemCalendar(store, 'calendar.ics', ics, NOW);
    const blocks = await store.blocks.list();
    expect(blocks.find((block) => block.title === 'Past meeting')?.isCompleted).toBe(true);
    expect(blocks.find((block) => block.title === 'Future meeting')?.isCompleted).toBe(false);
  });

  it('deduplicates events that share a UID on import and re-import', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    const ics = [
      'BEGIN:VCALENDAR',
      'BEGIN:VEVENT',
      'UID:dup@example.test',
      'DTSTART:20261228T170000Z',
      'DTEND:20261228T180000Z',
      'SUMMARY:First copy',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:dup@example.test',
      'DTSTART:20261229T170000Z',
      'DTEND:20261229T180000Z',
      'SUMMARY:Second copy',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n');
    const first = await importSystemCalendar(store, 'calendar.ics', ics, NOW);
    expect(first).toEqual({ events: 1, imported: 1, updated: 0 });
    expect(systemCalendarBlocks(await store.blocks.list())).toHaveLength(1);
    const second = await importSystemCalendar(store, 'calendar.ics', ics.replace('Second copy', 'Second copy moved'), NOW);
    expect(second).toEqual({ events: 1, imported: 0, updated: 1 });
    const blocks = systemCalendarBlocks(await store.blocks.list());
    expect(blocks).toHaveLength(1);
    expect(blocks[0]?.title).toBe('Second copy moved');
  });

  it('keeps event notes when a nested alarm has its own description', () => {
    const ics = [
      'BEGIN:VCALENDAR',
      'BEGIN:VEVENT',
      'UID:alarm@example.test',
      'DTSTART:20261228T170000Z',
      'DTEND:20261228T180000Z',
      'SUMMARY:Team sync',
      'DESCRIPTION:Event notes',
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      'TRIGGER:-PT10M',
      'DESCRIPTION:Alarm reminder text',
      'END:VALARM',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n');
    const events = parseIcs(ics);
    expect(events).toHaveLength(1);
    expect(events[0]?.notes).toBe('Event notes');
  });
});
