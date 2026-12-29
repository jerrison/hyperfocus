import { describe, expect, it } from 'vitest';
import { toDateKey } from './date';
import {
  blockSchema,
  defaultPrivacyBlocklist,
  focusSessionSchema,
  privacyBlocklistSchema,
  taskSchema,
  type Block,
  type FocusSession,
  type Task,
} from './domain';
import { newBlockId, newFocusSessionId, newGoalId, newTaskId } from './ids';
import {
  TRACKING_AFK_THRESHOLD_SEC,
  TRACKING_CAPTURE_STALL_MS,
  TRACKING_CHUNK_MS,
  TRACKING_DEFAULT_HINTS,
  TRACKING_HIDDEN_TITLE,
  TRACKING_MIN_CHUNK_FRAMES,
  TRACKING_MIN_IDLE_SPAN_MS,
  TRACKING_RESPAWN_DELAY_MS,
  TRACKING_SCREENSHOT_INTERVAL_SEC,
  TRACKING_SPOOL_CAP_BYTES,
  TRACKING_STREAM_RETENTION_MS,
  TRACKING_TICK_MS,
  allHeartbeatsAfk,
  appendHeartbeatLines,
  buildRealityLane,
  chunkMetaFor,
  frameFileName,
  frameTimestamps,
  heartbeatSchema,
  heartbeatTimeMs,
  isBlockedIdentifier,
  isBlockedUrlTitle,
  isBlockedWindow,
  isCaptureStalled,
  isIdleSpan,
  matchesTargetTitle,
  normalizeIdentifier,
  parseHeartbeatLine,
  resolveBlockedIdentifiers,
  seedPrivacyBlocklist,
  shouldKeepChunk,
  spoolPurgePlan,
  titleTokens,
  trimHeartbeatStream,
  type Heartbeat,
  type TrackingCard,
  type TrackingChunk,
  type TrackingIdleSpan,
} from './tracking';

const NOW = new Date(2026, 11, 29, 14, 0, 0);
const DATE_KEY = toDateKey(NOW);
const at = (minutesFromNow: number) => new Date(NOW.getTime() + minutesFromNow * 60_000);

function beat(ms: number, overrides: Partial<Heartbeat> = {}): Heartbeat {
  return heartbeatSchema.parse({
    ts: new Date(ms).toISOString(),
    afk: false,
    front: 'com.microsoft.VSCode',
    frontName: 'Code',
    title: 'tracking.test.ts — hyperfocus',
    blocked: false,
    allowed: true,
    idleSeconds: 0,
    ...overrides,
  });
}

function chunk(id: string, startMs: number, endMs: number, heartbeats: Heartbeat[]): TrackingChunk {
  return {
    id,
    startedAtMs: startMs,
    endedAtMs: endMs,
    frameTimestampsMs: [],
    heartbeats,
    videoFile: null,
    videoBytes: 0,
    timezone: 'local',
    platform: 'darwin',
    createdAt: new Date(startMs).toISOString(),
  };
}

function idleSpan(id: string, startMs: number, endMs: number): TrackingIdleSpan {
  return {
    id,
    startedAtMs: startMs,
    endedAtMs: endMs,
    timezone: 'local',
    createdAt: new Date(startMs).toISOString(),
  };
}

function card(id: string, startMs: number, endMs: number, label: string): TrackingCard {
  return {
    id,
    startedAtMs: startMs,
    endedAtMs: endMs,
    label,
    kind: 'idle-fill',
    taskId: null,
    blockId: null,
    createdAt: new Date(startMs).toISOString(),
    updatedAt: new Date(startMs).toISOString(),
  };
}

function denseBeats(startMs: number, endMs: number, overrides: Partial<Heartbeat> = {}): Heartbeat[] {
  const beats: Heartbeat[] = [];
  for (let ms = startMs; ms < endMs; ms += 5_000) beats.push(beat(ms, overrides));
  return beats;
}

describe('tracking constants', () => {
  it('matches the original cadence, retention, spool and stall numbers', () => {
    expect(TRACKING_SCREENSHOT_INTERVAL_SEC).toBe(10);
    expect(TRACKING_CHUNK_MS).toBe(15 * 60_000);
    expect(TRACKING_MIN_CHUNK_FRAMES).toBe(6);
    expect(TRACKING_STREAM_RETENTION_MS).toBe(24 * 60 * 60_000);
    expect(TRACKING_SPOOL_CAP_BYTES).toBe(5 * 1024 * 1024 * 1024);
    expect(TRACKING_CAPTURE_STALL_MS).toBe(3 * 60_000);
    expect(TRACKING_RESPAWN_DELAY_MS).toBe(5_000);
    expect(TRACKING_TICK_MS).toBe(60_000);
    expect(TRACKING_MIN_IDLE_SPAN_MS).toBe(60_000);
    expect(TRACKING_AFK_THRESHOLD_SEC).toBe(180);
    expect(TRACKING_HIDDEN_TITLE).toBe('hidden by your privacy settings');
  });

  it('lists the 16 password and wallet privacy hints', () => {
    expect(TRACKING_DEFAULT_HINTS).toHaveLength(16);
    expect(new Set(TRACKING_DEFAULT_HINTS).size).toBe(16);
    for (const hint of ['1password', 'bitwarden', 'keychainaccess', 'protonpass', 'trezor', 'yubico']) {
      expect(TRACKING_DEFAULT_HINTS).toContain(hint);
    }
  });
});

describe('privacy blocklist', () => {
  it('resolves defaults and custom identifiers, normalized', () => {
    const blocklist = privacyBlocklistSchema.parse({
      blockedIdentifiers: ['  com.example.Bank ', 'com.example.bank'],
      useDefaults: true,
    });
    const resolved = resolveBlockedIdentifiers(blocklist);
    expect(resolved).toContain('com.example.bank');
    expect(resolved).toContain('1password');
    expect(resolved.filter((id) => id === 'com.example.bank')).toHaveLength(1);
    expect(resolved).toHaveLength(17);
  });

  it('matches blocked apps by bundle id or name, case and space insensitive', () => {
    expect(isBlockedIdentifier('com.1password.1password', '1Password', defaultPrivacyBlocklist)).toBe(true);
    expect(isBlockedIdentifier('com.apple.keychainaccess', 'Keychain Access', defaultPrivacyBlocklist)).toBe(true);
    expect(isBlockedIdentifier('com.protonmail.protonpass', 'Proton Pass', defaultPrivacyBlocklist)).toBe(true);
    expect(isBlockedIdentifier('com.apple.passwords', 'Passwords', defaultPrivacyBlocklist)).toBe(true);
    expect(isBlockedIdentifier('com.tinyspeck.slackmacgap', 'Slack', defaultPrivacyBlocklist)).toBe(false);
    expect(isBlockedIdentifier('com.example.bank', 'My Bank', { ...defaultPrivacyBlocklist, blockedIdentifiers: ['com.example.bank'] })).toBe(true);
  });

  it('turns default hints off when useDefaults is false', () => {
    const blocklist = privacyBlocklistSchema.parse({ blockedIdentifiers: [], useDefaults: false });
    expect(resolveBlockedIdentifiers(blocklist)).toEqual([]);
    expect(isBlockedIdentifier('com.1password.1password', '1Password', blocklist)).toBe(false);
    expect(normalizeIdentifier('  Keychain Access ')).toBe('keychainaccess');
  });

  it('seeds matched installed apps into the blocklist without duplicates', () => {
    const seeded = seedPrivacyBlocklist(defaultPrivacyBlocklist, [
      { bundleId: 'com.1password.1password', name: '1Password' },
      { bundleId: 'com.apple.Safari', name: 'Safari' },
      { bundleId: 'com.bitwarden.desktop', name: 'Bitwarden' },
    ]);
    expect(seeded.blockedIdentifiers).toEqual(['com.1password.1password', 'com.bitwarden.desktop']);
    expect(seeded.useDefaults).toBe(true);
    const again = seedPrivacyBlocklist(seeded, [{ bundleId: 'com.1password.1password', name: '1Password' }]);
    expect(again.blockedIdentifiers).toEqual(seeded.blockedIdentifiers);
  });

  it('does not seed default-matched apps when default hints are off', () => {
    const blocklist = privacyBlocklistSchema.parse({
      blockedIdentifiers: ['com.example.bank'],
      useDefaults: false,
    });
    const seeded = seedPrivacyBlocklist(blocklist, [
      { bundleId: 'com.1password.1password', name: '1Password' },
      { bundleId: 'com.apple.Safari', name: 'Safari' },
    ]);
    expect(seeded).toEqual(blocklist);
  });

  it('hides window titles whose title matches a URL pattern', () => {
    const blocklist = privacyBlocklistSchema.parse({
      blockedIdentifiers: [],
      urlPatterns: ['bank.example', '  SECRET '],
      useDefaults: false,
    });
    expect(isBlockedUrlTitle('Online Banking — bank.example/login', blocklist)).toBe(true);
    expect(isBlockedUrlTitle('secret project — Notes', blocklist)).toBe(true);
    expect(isBlockedUrlTitle('tracking.test.ts — hyperfocus', blocklist)).toBe(false);
    expect(isBlockedUrlTitle(null, blocklist)).toBe(false);
    expect(isBlockedWindow('com.apple.Safari', 'Safari', 'bank.example — Safari', blocklist)).toBe(true);
    expect(isBlockedWindow('com.apple.Safari', 'Safari', 'Tracking — Safari', blocklist)).toBe(false);
  });
});

describe('heartbeats', () => {
  it('parses valid JSONL heartbeats and ignores malformed lines', () => {
    const line = JSON.stringify({ ts: '2026-12-29T13:00:00.000Z', front: 'com.a', title: 'A', afk: false });
    expect(parseHeartbeatLine(line)).toMatchObject({ front: 'com.a', title: 'A', afk: false, blocked: false });
    expect(parseHeartbeatLine('not json')).toBeNull();
    expect(parseHeartbeatLine('{"front":')).toBeNull();
    expect(parseHeartbeatLine('[]')).toBeNull();
    expect(heartbeatTimeMs(heartbeatSchema.parse({ ts: '2026-12-29T13:00:00.000Z' }))).toBe(Date.parse('2026-12-29T13:00:00.000Z'));
  });

  it('reassembles lines split across chunks and keeps the remainder', () => {
    const beats: Heartbeat[] = [];
    const first = '{"ts":"2026-12-29T13:00:00.000Z","front":"com.a"}\n{"ts":"2026-12-29T13:00:05.000Z","fr';
    const remainder = appendHeartbeatLines('', first, (item) => beats.push(item));
    expect(beats).toHaveLength(1);
    expect(remainder).toBe('{"ts":"2026-12-29T13:00:05.000Z","fr');
    const rest = appendHeartbeatLines(remainder, 'ont":"com.b"}\n', (item) => beats.push(item));
    expect(rest).toBe('');
    expect(beats.map((item) => item.front)).toEqual(['com.a', 'com.b']);
  });
});

describe('chunking, stall, retention and spool rules', () => {
  it('computes chunk metadata from frame timestamps with the screenshot interval on both sides', () => {
    const windowStart = 1_000_000;
    const cutoff = 2_000_000;
    const times = [windowStart + 5_000, windowStart + 15_000, windowStart + 25_000];
    expect(chunkMetaFor({ windowStartMs: windowStart, cutoffMs: cutoff, frameTimesMs: times })).toEqual({
      startMs: windowStart,
      endMs: windowStart + 35_000,
      flush: false,
    });
    expect(chunkMetaFor({ windowStartMs: windowStart, cutoffMs: cutoff, frameTimesMs: [] })).toBeNull();
    const late = chunkMetaFor({
      windowStartMs: windowStart,
      cutoffMs: windowStart + 30_000,
      frameTimesMs: times,
      flush: true,
    });
    expect(late).toEqual({ startMs: windowStart, endMs: windowStart + 30_000, flush: true });
  });

  it('keeps chunks with at least 6 frames or a flush, and detects all-afk chunks', () => {
    expect(shouldKeepChunk(5)).toBe(false);
    expect(shouldKeepChunk(6)).toBe(true);
    expect(shouldKeepChunk(1, true)).toBe(true);
    expect(allHeartbeatsAfk([beat(0, { afk: true })])).toBe(true);
    expect(allHeartbeatsAfk([beat(0, { afk: true }), beat(5_000, { afk: false })])).toBe(false);
    expect(allHeartbeatsAfk([])).toBe(false);
  });

  it('stalls only when the helper runs, is not paused or away, and 3 minutes pass without a frame', () => {
    const base = { helperRunning: true, paused: false, userAway: false, lastFrameMs: 0, nowMs: TRACKING_CAPTURE_STALL_MS };
    expect(isCaptureStalled(base)).toBe(true);
    expect(isCaptureStalled({ ...base, nowMs: TRACKING_CAPTURE_STALL_MS - 1 })).toBe(false);
    expect(isCaptureStalled({ ...base, helperRunning: false })).toBe(false);
    expect(isCaptureStalled({ ...base, paused: true })).toBe(false);
    expect(isCaptureStalled({ ...base, userAway: true })).toBe(false);
  });

  it('trims the heartbeat stream after 24 hours', () => {
    const stream = [
      { ms: NOW.getTime() - TRACKING_STREAM_RETENTION_MS - 1, beat: beat(0) },
      { ms: NOW.getTime() - 60_000, beat: beat(0) },
    ];
    expect(trimHeartbeatStream(stream, NOW.getTime())).toHaveLength(1);
  });

  it('purges the oldest chunks first until the spool fits the 5 GB cap', () => {
    const entries = [
      { dir: '/spool/chunk-300', size: 400 },
      { dir: '/spool/chunk-100', size: 400 },
      { dir: '/spool/chunk-200', size: 400 },
    ];
    expect(spoolPurgePlan(entries, 800)).toEqual(['/spool/chunk-100']);
    expect(spoolPurgePlan(entries, 400)).toEqual(['/spool/chunk-100', '/spool/chunk-200']);
    expect(spoolPurgePlan(entries, 2000)).toEqual([]);
    expect(spoolPurgePlan([{ dir: '/spool/chunk-1', size: 900 }], 800)).toEqual(['/spool/chunk-1']);
  });

  it('counts idle spans from 60 seconds and names frames by epoch milliseconds', () => {
    expect(isIdleSpan(0, 59_999)).toBe(false);
    expect(isIdleSpan(0, 60_000)).toBe(true);
    expect(frameFileName(1234)).toBe('1234.jpg');
    expect(frameTimestamps(['200.jpg', '100.jpg', 'meta.json', 'abc.jpg'])).toEqual([100, 200]);
  });
});

describe('reality lane and focus quality breakdown', () => {
  const goalId = newGoalId();
  const task: Task = taskSchema.parse({
    id: newTaskId(),
    title: 'Write tracking tests',
    notes: '',
    goalId,
    estimatedMinutes: 60,
    deadline: null,
    plannedFor: DATE_KEY,
    plannedOrder: 0,
    completedAt: null,
    isHabit: false,
    recurrence: null,
    createdAt: at(-120).toISOString(),
    updatedAt: at(-120).toISOString(),
    order: 0,
  });
  const block: Block = blockSchema.parse({
    id: newBlockId(),
    title: 'Write tracking tests',
    notes: '',
    type: 'task',
    startTime: at(-60).toISOString(),
    endTime: at(0).toISOString(),
    goalId,
    taskId: task.id,
    isCompleted: false,
    isAllDay: false,
    ritual: null,
    recurrence: null,
    createdAt: at(-120).toISOString(),
  });
  const session: FocusSession = focusSessionSchema.parse({
    id: newFocusSessionId(),
    blockId: block.id,
    taskId: task.id,
    status: 'ended',
    startedAt: at(-60).toISOString(),
    endedAt: at(0).toISOString(),
    pauses: [],
    plannedDurationMs: 60 * 60_000,
    actualFocusDurationMs: 60 * 60_000,
    occurrenceDate: DATE_KEY,
  });

  it('returns an empty lane when nothing was tracked', () => {
    const result = buildRealityLane({
      dateKey: DATE_KEY,
      nowMs: NOW.getTime(),
      chunks: [],
      idleSpans: [],
      cards: [],
      blocks: [],
      tasks: [],
      focusSessions: [],
    });
    expect(result.segments).toEqual([]);
    expect(result.breakdown.focusScore).toBeNull();
    expect(result.breakdown.untrackedMinutes).toBe(0);
  });

  it('attributes task work, distractions and private apps during a focus session, and marks gaps not tracked', () => {
    const start = at(-60).getTime();
    const beats: Heartbeat[] = [
      ...denseBeats(start, start + 10 * 60_000, { title: 'tracking.test.ts — hyperfocus', front: 'com.microsoft.VSCode', frontName: 'Code' }),
      ...denseBeats(start + 10 * 60_000, start + 15 * 60_000, { title: '#general — Slack', front: 'com.tinyspeck.slackmacgap', frontName: 'Slack' }),
      ...denseBeats(start + 15 * 60_000, start + 20 * 60_000, {
        title: TRACKING_HIDDEN_TITLE,
        front: 'com.1password.1password',
        frontName: '1Password',
        blocked: true,
        allowed: false,
      }),
      ...denseBeats(start + 20 * 60_000, start + 25 * 60_000, { title: 'tracking.test.ts — hyperfocus', front: 'com.microsoft.VSCode', frontName: 'Code' }),
      ...denseBeats(start + 25 * 60_000, start + 30 * 60_000, { title: 'tracking.test.ts — hyperfocus', front: 'com.microsoft.VSCode', frontName: 'Code' }),
    ];
    const result = buildRealityLane({
      dateKey: DATE_KEY,
      nowMs: NOW.getTime(),
      chunks: [chunk('chunk-a', start, start + 30 * 60_000, beats)],
      idleSpans: [],
      cards: [],
      blocks: [block],
      tasks: [task],
      focusSessions: [session],
      trackingSinceMs: start,
    });
    expect(result.trackingSinceMs).toBe(start);
    const kinds = result.segments.map((segment) => segment.kind);
    expect(kinds).toEqual(['taskWork', 'distraction', 'private', 'taskWork', 'notTracked']);
    expect(result.segments[0]).toMatchObject({ taskId: task.id, blockId: block.id, goalId, minutes: 10 });
    expect(result.segments[1]).toMatchObject({ label: '#general — Slack', app: 'Slack', minutes: 5 });
    expect(result.segments[2]).toMatchObject({ title: TRACKING_HIDDEN_TITLE, app: '1Password', minutes: 5 });
    expect(result.segments[4]).toMatchObject({ label: 'Not tracked', minutes: 30 });

    expect(result.breakdown.taskWork).toHaveLength(1);
    expect(result.breakdown.taskWork[0]).toMatchObject({ taskId: task.id, label: 'Write tracking tests', minutes: 20, goalId });
    expect(result.breakdown.pulledAway).toHaveLength(1);
    expect(result.breakdown.pulledAway[0]).toMatchObject({ app: 'Slack', title: '#general — Slack', minutes: 5 });
    expect(result.breakdown.otherWork).toHaveLength(1);
    expect(result.breakdown.otherWork[0]).toMatchObject({ app: '1Password', title: TRACKING_HIDDEN_TITLE, minutes: 5 });
    expect(result.breakdown.untrackedMinutes).toBe(30);
    expect(result.breakdown.focusScore).toBe(67);
    expect(result.breakdown.fillableSpans[0]).toMatchObject({ kind: 'notTracked', minutes: 30 });
  });

  it('shows idle spans with Fill in idle time and moves filled time into Filled in work', () => {
    const start = at(-60).getTime();
    const beats = [
      ...denseBeats(start, start + 20 * 60_000, { title: 'tracking.test.ts — hyperfocus', front: 'com.microsoft.VSCode', frontName: 'Code' }),
    ];
    const idle = idleSpan('idle-a', start + 20 * 60_000, start + 30 * 60_000);
    const baseInput = {
      dateKey: DATE_KEY,
      nowMs: NOW.getTime(),
      chunks: [chunk('chunk-a', start, start + 30 * 60_000, beats)],
      idleSpans: [idle],
      cards: [] as TrackingCard[],
      blocks: [block],
      tasks: [task],
      focusSessions: [session],
      trackingSinceMs: start,
    };
    const before = buildRealityLane(baseInput);
    expect(before.segments.map((segment) => segment.kind)).toEqual(['taskWork', 'idle', 'notTracked']);
    expect(before.segments[1]).toMatchObject({ label: 'Idle', minutes: 10 });
    expect(before.breakdown.untrackedMinutes).toBe(40);
    expect(before.breakdown.fillableSpans.map((span) => span.kind)).toEqual(['notTracked', 'idle']);
    expect(before.breakdown.focusScore).toBe(100);

    const after = buildRealityLane({
      ...baseInput,
      cards: [card('card-a', start + 20 * 60_000, start + 30 * 60_000, 'Deep work')],
    });
    expect(after.segments.map((segment) => segment.kind)).toEqual(['taskWork', 'filled', 'notTracked']);
    expect(after.segments[1]).toMatchObject({ label: 'Deep work', fillLabel: 'Deep work', app: 'Filled in', minutes: 10 });
    expect(after.breakdown.otherWork).toEqual([
      expect.objectContaining({ app: 'Filled in', title: 'Deep work', minutes: 10, filled: true }),
    ]);
    expect(after.breakdown.filledMinutes).toBe(10);
    expect(after.breakdown.untrackedMinutes).toBe(30);
    expect(after.breakdown.focusScore).toBe(100);
    expect(after.breakdown.fillableSpans.map((span) => span.kind)).toEqual(['notTracked']);
  });

  it('counts filled-in time as focus and other off-task work against the focus score', () => {
    const start = at(-60).getTime();
    const beats = [
      ...denseBeats(start, start + 10 * 60_000, { title: 'tracking.test.ts — hyperfocus', front: 'com.microsoft.VSCode', frontName: 'Code' }),
      ...denseBeats(start + 10 * 60_000, start + 20 * 60_000, { title: '#general — Slack', front: 'com.tinyspeck.slackmacgap', frontName: 'Slack' }),
      ...denseBeats(start + 20 * 60_000, start + 30 * 60_000, { title: 'tracking.test.ts — hyperfocus', front: 'com.microsoft.VSCode', frontName: 'Code' }),
    ];
    const result = buildRealityLane({
      dateKey: DATE_KEY,
      nowMs: NOW.getTime(),
      chunks: [chunk('chunk-a', start, start + 30 * 60_000, beats)],
      idleSpans: [],
      cards: [card('card-a', start + 30 * 60_000, start + 40 * 60_000, 'Reviewed PR')],
      blocks: [block],
      tasks: [task],
      focusSessions: [session],
      trackingSinceMs: start,
    });
    expect(result.breakdown.taskWork[0]?.minutes).toBe(20);
    expect(result.breakdown.pulledAway[0]?.minutes).toBe(10);
    expect(result.breakdown.otherWork[0]).toMatchObject({ app: 'Filled in', minutes: 10 });
    expect(result.breakdown.focusScore).toBe(75);
  });

  it('classifies time outside a focus session as block work when the title matches, otherwise other work', () => {
    const start = at(-60).getTime();
    const beats = [
      ...denseBeats(start, start + 10 * 60_000, { title: 'tracking.test.ts — hyperfocus', front: 'com.microsoft.VSCode', frontName: 'Code' }),
      ...denseBeats(start + 10 * 60_000, start + 20 * 60_000, { title: 'Inbox — Mail', front: 'com.apple.mail', frontName: 'Mail' }),
    ];
    const result = buildRealityLane({
      dateKey: DATE_KEY,
      nowMs: NOW.getTime(),
      chunks: [chunk('chunk-a', start, start + 20 * 60_000, beats)],
      idleSpans: [],
      cards: [],
      blocks: [block],
      tasks: [task],
      focusSessions: [],
      trackingSinceMs: start,
    });
    expect(result.segments.map((segment) => segment.kind)).toEqual(['blockWork', 'otherWork', 'notTracked']);
    expect(result.breakdown.blockWork[0]).toMatchObject({ blockId: block.id, taskId: task.id, label: 'Write tracking tests', minutes: 10 });
    expect(result.breakdown.otherWork[0]).toMatchObject({ app: 'Mail', title: 'Inbox — Mail', minutes: 10 });
    expect(result.breakdown.pulledAway).toEqual([]);
    expect(result.breakdown.focusScore).toBe(50);
    expect(result.breakdown.untrackedMinutes).toBe(40);
  });

  it('builds a bounded session window for the focus summary breakdown', () => {
    const start = at(-60).getTime();
    const beats = [
      ...denseBeats(start, start + 10 * 60_000, { title: 'tracking.test.ts — hyperfocus', front: 'com.microsoft.VSCode', frontName: 'Code' }),
      ...denseBeats(start + 10 * 60_000, start + 20 * 60_000, { title: '#general — Slack', front: 'com.tinyspeck.slackmacgap', frontName: 'Slack' }),
    ];
    const result = buildRealityLane({
      dateKey: DATE_KEY,
      nowMs: NOW.getTime(),
      chunks: [chunk('chunk-a', start, start + 30 * 60_000, beats)],
      idleSpans: [],
      cards: [],
      blocks: [block],
      tasks: [task],
      focusSessions: [session],
      trackingSinceMs: start,
      window: { startedAtMs: start, endedAtMs: start + 30 * 60_000 },
    });
    expect(result.breakdown.taskWork[0]?.minutes).toBe(10);
    expect(result.breakdown.pulledAway[0]?.minutes).toBe(10);
    expect(result.breakdown.untrackedMinutes).toBe(10);
    expect(result.breakdown.focusScore).toBe(50);
    expect(result.segments.map((segment) => segment.kind)).toEqual(['taskWork', 'distraction', 'notTracked']);
  });

  it('does not mark the whole night before the first chunk as not tracked on a past day', () => {
    const past = new Date(2026, 11, 28, 12, 0, 0);
    const pastKey = toDateKey(past);
    const start = new Date(2026, 11, 28, 10, 0, 0).getTime();
    const beats = denseBeats(start, start + 10 * 60_000, { title: 'tracking.test.ts — hyperfocus' });
    const result = buildRealityLane({
      dateKey: pastKey,
      nowMs: NOW.getTime(),
      chunks: [chunk('chunk-a', start, start + 10 * 60_000, beats)],
      idleSpans: [idleSpan('idle-a', start + 10 * 60_000, start + 20 * 60_000)],
      cards: [],
      blocks: [],
      tasks: [],
      focusSessions: [],
    });
    expect(result.segments.map((segment) => segment.kind)).toEqual(['otherWork', 'idle']);
    expect(result.segments.some((segment) => segment.kind === 'notTracked')).toBe(false);
    expect(result.breakdown.untrackedMinutes).toBe(10);
  });

  it('matches task title tokens against window titles and app names', () => {
    expect(matchesTargetTitle('Write tracking tests', { title: 'tracking.test.ts — hyperfocus' })).toBe(true);
    expect(matchesTargetTitle('Write tracking tests', { frontName: 'Slack', title: '#general' })).toBe(false);
    expect(matchesTargetTitle('PR', { title: 'Slack' })).toBe(true);
    expect(matchesTargetTitle(null, { title: 'Slack' })).toBe(true);
  });

  it('tokenizes non-ASCII task titles and does not treat them as matching every app', () => {
    expect(titleTokens('写报告')).toEqual(['写报告']);
    expect(titleTokens('报告')).toEqual(['报告']);
    expect(matchesTargetTitle('写报告', { title: '写报告 — Notion' })).toBe(true);
    expect(matchesTargetTitle('写报告', { frontName: 'Slack', title: '#general — Slack' })).toBe(false);
    expect(matchesTargetTitle('写', { frontName: 'Slack', title: '#general' })).toBe(false);
    expect(matchesTargetTitle('PR', { frontName: 'Slack', title: '#general' })).toBe(true);
  });

  it('does not count paused time as task work or distraction', () => {
    const start = at(-60).getTime();
    const pausedSession: FocusSession = focusSessionSchema.parse({
      ...session,
      pauses: [
        {
          pausedAt: at(-55).toISOString(),
          resumedAt: at(-45).toISOString(),
          reason: 'manual',
          breakEndsAt: null,
        },
      ],
    });
    const beats: Heartbeat[] = [
      ...denseBeats(start, start + 5 * 60_000, { title: 'tracking.test.ts — hyperfocus' }),
      ...denseBeats(start + 5 * 60_000, start + 15 * 60_000, {
        title: '#general — Slack',
        front: 'com.tinyspeck.slackmacgap',
        frontName: 'Slack',
      }),
      ...denseBeats(start + 15 * 60_000, start + 20 * 60_000, { title: 'tracking.test.ts — hyperfocus' }),
    ];
    const lane = buildRealityLane({
      dateKey: DATE_KEY,
      nowMs: NOW.getTime(),
      chunks: [chunk('chunk-pause', start, start + 20 * 60_000, beats)],
      idleSpans: [],
      cards: [],
      blocks: [],
      tasks: [],
      focusSessions: [pausedSession],
    });
    expect(lane.segments.some((segment) => segment.kind === 'distraction')).toBe(false);
    expect(lane.breakdown.taskWork[0]?.minutes).toBe(10);
    expect(lane.breakdown.pulledAway).toEqual([]);
    expect(lane.breakdown.otherWork).toHaveLength(1);
    expect(lane.breakdown.otherWork[0]).toMatchObject({ app: 'Slack', minutes: 10 });
    expect(lane.breakdown.focusScore).toBe(50);

    const summary = buildRealityLane({
      dateKey: DATE_KEY,
      nowMs: NOW.getTime(),
      chunks: [chunk('chunk-pause', start, start + 20 * 60_000, beats)],
      idleSpans: [],
      cards: [],
      blocks: [],
      tasks: [],
      focusSessions: [pausedSession],
      window: { startedAtMs: start, endedAtMs: start + 20 * 60_000 },
      excludeSpans: [{ startedAtMs: start + 5 * 60_000, endedAtMs: start + 15 * 60_000 }],
    });
    expect(summary.breakdown.totalMinutes).toBe(10);
    expect(summary.breakdown.untrackedMinutes).toBe(0);
    expect(summary.breakdown.taskWork[0]?.minutes).toBe(10);
    expect(summary.breakdown.otherWork).toEqual([]);
    expect(summary.breakdown.pulledAway).toEqual([]);
    expect(summary.breakdown.focusScore).toBe(100);
  });

  it('does not let a fill card overwrite tracked work', () => {
    const start = at(-60).getTime();
    const beats = [
      ...denseBeats(start, start + 10 * 60_000, { title: 'tracking.test.ts — hyperfocus', front: 'com.microsoft.VSCode', frontName: 'Code' }),
      ...denseBeats(start + 10 * 60_000, start + 20 * 60_000, { title: '#general — Slack', front: 'com.tinyspeck.slackmacgap', frontName: 'Slack' }),
    ];
    const result = buildRealityLane({
      dateKey: DATE_KEY,
      nowMs: NOW.getTime(),
      chunks: [chunk('chunk-a', start, start + 20 * 60_000, beats)],
      idleSpans: [],
      cards: [card('card-a', start + 5 * 60_000, start + 15 * 60_000, 'Deep work')],
      blocks: [block],
      tasks: [task],
      focusSessions: [session],
      trackingSinceMs: start,
    });
    expect(result.segments.some((segment) => segment.kind === 'filled')).toBe(false);
    expect(result.breakdown.filledMinutes).toBe(0);
    expect(result.breakdown.taskWork[0]?.minutes).toBe(10);
    expect(result.breakdown.pulledAway[0]?.minutes).toBe(10);
  });

  it('counts overlapping fill cards once when they start at the same time', () => {
    const start = at(-60).getTime();
    const result = buildRealityLane({
      dateKey: DATE_KEY,
      nowMs: NOW.getTime(),
      chunks: [],
      idleSpans: [],
      cards: [
        card('card-b', start, start + 10 * 60_000, 'Deep work'),
        card('card-a', start, start + 10 * 60_000, 'Planning'),
      ],
      blocks: [],
      tasks: [],
      focusSessions: [],
    });
    const filled = result.segments.filter((segment) => segment.kind === 'filled');
    expect(filled).toHaveLength(1);
    expect(filled[0]?.fillLabel).toBe('Planning');
    expect(result.breakdown.filledMinutes).toBe(10);
    expect(result.breakdown.otherWork).toHaveLength(1);
  });
});
