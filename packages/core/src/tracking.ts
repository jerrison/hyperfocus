import { z } from 'zod';
import { fromDateKey, toDateKey } from './date';
import {
  defaultPrivacyBlocklist,
  privacyBlocklistSchema,
  timestampSchema,
  type Block,
  type DateKey,
  type FocusSession,
  type PrivacyBlocklist,
  type Task,
} from './domain';
import { blockIdSchema, taskIdSchema, type BlockId, type GoalId, type TaskId } from './ids';
import { expandBlocks } from './recurrence';

export const TRACKING_SCREENSHOT_INTERVAL_SEC = 10;
export const TRACKING_SCREENSHOT_INTERVAL_MS = TRACKING_SCREENSHOT_INTERVAL_SEC * 1_000;
export const TRACKING_CHUNK_MS = 15 * 60_000;
export const TRACKING_MIN_CHUNK_FRAMES = 6;
export const TRACKING_STREAM_RETENTION_MS = 24 * 60 * 60_000;
export const TRACKING_SPOOL_CAP_BYTES = 5 * 1024 * 1024 * 1024;
export const TRACKING_CAPTURE_STALL_MS = 3 * 60_000;
export const TRACKING_RESPAWN_DELAY_MS = 5_000;
export const TRACKING_TICK_MS = 60_000;
export const TRACKING_MIN_IDLE_SPAN_MS = 60_000;
export const TRACKING_AFK_THRESHOLD_SEC = 180;
export const TRACKING_HIDDEN_TITLE = 'hidden by your privacy settings';
export const TRACKING_FILLED_IN_LABEL = 'Filled in';
export const TRACKING_HEARTBEAT_COVERAGE_MS = 10_000;
export const TRACKING_MIN_UNTRACKED_GAP_MS = 60_000;

export const TRACKING_DEFAULT_HINTS = [
  '1password',
  'authy',
  'bitwarden',
  'dashlane',
  'enpass',
  'keeper',
  'keepass',
  'keychainaccess',
  'lastpass',
  'ledger',
  'nordpass',
  'passwords',
  'protonpass',
  'secrets',
  'trezor',
  'yubico',
] as const;

export { defaultPrivacyBlocklist, privacyBlocklistSchema };
export type { PrivacyBlocklist };

export interface TrackingPrefs {
  canTrack: boolean;
  autoTracking: boolean;
  screenGranted: boolean;
  screenPrompted: boolean;
  axGranted: boolean;
  introSeen: boolean;
  blocklist: PrivacyBlocklist;
  captureStartedMs: number | null;
}

export function normalizeIdentifier(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, '');
}

export function resolveBlockedIdentifiers(blocklist: PrivacyBlocklist): string[] {
  const resolved = new Set<string>();
  for (const identifier of blocklist.blockedIdentifiers) {
    const normalized = normalizeIdentifier(identifier);
    if (normalized) resolved.add(normalized);
  }
  if (blocklist.useDefaults) {
    for (const hint of TRACKING_DEFAULT_HINTS) resolved.add(hint);
  }
  return [...resolved];
}

export function isBlockedIdentifier(
  bundleId: string | null | undefined,
  name: string | null | undefined,
  blocklist: PrivacyBlocklist,
): boolean {
  const candidates = [bundleId, name]
    .map((value) => (value ? normalizeIdentifier(value) : ''))
    .filter((value) => value.length > 0);
  if (candidates.length === 0) return false;
  return resolveBlockedIdentifiers(blocklist).some((identifier) =>
    candidates.some((candidate) => candidate.includes(identifier)),
  );
}

export function isBlockedUrlTitle(
  title: string | null | undefined,
  blocklist: PrivacyBlocklist,
): boolean {
  if (!title) return false;
  const haystack = title.toLowerCase();
  return blocklist.urlPatterns
    .map((pattern) => pattern.trim().toLowerCase())
    .filter((pattern) => pattern.length > 0)
    .some((pattern) => haystack.includes(pattern));
}

export function isBlockedWindow(
  bundleId: string | null | undefined,
  name: string | null | undefined,
  title: string | null | undefined,
  blocklist: PrivacyBlocklist,
): boolean {
  return isBlockedIdentifier(bundleId, name, blocklist) || isBlockedUrlTitle(title, blocklist);
}

export function redactBlockedHeartbeat(beat: Heartbeat, blocklist: PrivacyBlocklist): Heartbeat {
  const blocked =
    beat.blocked ||
    beat.title === TRACKING_HIDDEN_TITLE ||
    isBlockedWindow(beat.front, beat.frontName, beat.title, blocklist);
  if (!blocked) return beat;
  if (beat.blocked && beat.allowed === false && beat.title === TRACKING_HIDDEN_TITLE) return beat;
  return { ...beat, blocked: true, allowed: false, title: TRACKING_HIDDEN_TITLE };
}

export function seedPrivacyBlocklist(
  blocklist: PrivacyBlocklist,
  apps: readonly { bundleId: string; name: string }[],
): PrivacyBlocklist {
  if (!blocklist.useDefaults) return blocklist;
  const known = new Set(blocklist.blockedIdentifiers.map(normalizeIdentifier));
  const added: string[] = [];
  for (const app of apps) {
    const candidates = [app.bundleId, app.name].map(normalizeIdentifier);
    if (!TRACKING_DEFAULT_HINTS.some((hint) => candidates.some((candidate) => candidate.includes(hint)))) continue;
    const bundleId = app.bundleId.trim().toLowerCase();
    if (!bundleId || known.has(normalizeIdentifier(bundleId))) continue;
    known.add(normalizeIdentifier(bundleId));
    added.push(bundleId);
  }
  if (added.length === 0) return blocklist;
  return { ...blocklist, blockedIdentifiers: [...blocklist.blockedIdentifiers, ...added] };
}

export const heartbeatSchema = z.object({
  ts: z.string(),
  afk: z.boolean().default(false),
  front: z.string().nullable().default(null),
  frontName: z.string().nullable().default(null),
  title: z.string().nullable().default(null),
  blocked: z.boolean().default(false),
  allowed: z.boolean().default(true),
  idleSeconds: z.number().nonnegative().default(0),
});
export type Heartbeat = z.infer<typeof heartbeatSchema>;

export function parseHeartbeatLine(line: string): Heartbeat | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith('{')) return null;
  try {
    const parsed = heartbeatSchema.safeParse(JSON.parse(trimmed));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function appendHeartbeatLines(
  previous: string,
  chunk: string,
  push: (beat: Heartbeat) => void,
): string {
  const lines = (previous + chunk).split('\n');
  const rest = lines.pop() ?? '';
  for (const line of lines) {
    if (!line.trim()) continue;
    const beat = parseHeartbeatLine(line);
    if (beat) push(beat);
  }
  return rest;
}

export function heartbeatTimeMs(beat: Heartbeat): number {
  const ms = Date.parse(beat.ts);
  return Number.isFinite(ms) ? ms : 0;
}

export const trackingVideoFileSchema = z.string().regex(/^videos\/\d+\.mp4$/);

export const trackingChunkSchema = z.object({
  id: z.string().min(1),
  startedAtMs: z.number().int().nonnegative(),
  endedAtMs: z.number().int().nonnegative(),
  frameTimestampsMs: z.array(z.number().int().nonnegative()).default([]),
  heartbeats: z.array(heartbeatSchema).default([]),
  videoFile: trackingVideoFileSchema.nullable().default(null),
  videoBytes: z.number().int().nonnegative().default(0),
  timezone: z.string().default('local'),
  platform: z.string().default('darwin'),
  createdAt: timestampSchema,
});
export type TrackingChunk = z.infer<typeof trackingChunkSchema>;

export const trackingIdleSpanSchema = z.object({
  id: z.string().min(1),
  startedAtMs: z.number().int().nonnegative(),
  endedAtMs: z.number().int().nonnegative(),
  timezone: z.string().default('local'),
  createdAt: timestampSchema,
});
export type TrackingIdleSpan = z.infer<typeof trackingIdleSpanSchema>;

export const trackingCardKindSchema = z.enum(['idle-fill', 'card']);
export type TrackingCardKind = z.infer<typeof trackingCardKindSchema>;

export const trackingCardSchema = z.object({
  id: z.string().min(1),
  startedAtMs: z.number().int().nonnegative(),
  endedAtMs: z.number().int().nonnegative(),
  label: z.string().min(1),
  kind: trackingCardKindSchema.default('idle-fill'),
  taskId: taskIdSchema.nullable().default(null),
  blockId: blockIdSchema.nullable().default(null),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
});
export type TrackingCard = z.infer<typeof trackingCardSchema>;

export function newTrackingCardId(): string {
  return `card-${crypto.randomUUID()}`;
}

export interface ChunkMeta {
  startMs: number;
  endMs: number;
  flush: boolean;
  attempts?: number;
  lastTriedAt?: number;
}

export function frameFileName(ms: number): string {
  return `${Math.round(ms)}.jpg`;
}

export function frameTimestamps(fileNames: readonly string[]): number[] {
  return fileNames
    .filter((name) => /^\d+\.jpg$/.test(name))
    .map((name) => Number(name.slice(0, -4)))
    .filter((value) => Number.isFinite(value))
    .sort((a, b) => a - b);
}

export function chunkMetaFor(input: {
  windowStartMs: number;
  cutoffMs: number;
  frameTimesMs: readonly number[];
  intervalMs?: number;
  flush?: boolean;
}): ChunkMeta | null {
  const intervalMs = input.intervalMs ?? TRACKING_SCREENSHOT_INTERVAL_MS;
  const times = input.frameTimesMs.filter((time) => time <= input.cutoffMs).sort((a, b) => a - b);
  if (times.length === 0) return null;
  const first = times[0]!;
  const last = times[times.length - 1]!;
  return {
    startMs: Math.max(input.windowStartMs, first - intervalMs),
    endMs: Math.min(input.cutoffMs, last + intervalMs),
    flush: input.flush ?? false,
  };
}

export function shouldKeepChunk(frameCount: number, flush = false): boolean {
  return flush || frameCount >= TRACKING_MIN_CHUNK_FRAMES;
}

export function allHeartbeatsAfk(beats: readonly Heartbeat[]): boolean {
  return beats.length > 0 && beats.every((beat) => beat.afk);
}

export function isCaptureStalled(input: {
  helperRunning: boolean;
  paused: boolean;
  userAway: boolean;
  lastFrameMs: number;
  nowMs: number;
  stallMs?: number;
}): boolean {
  const stallMs = input.stallMs ?? TRACKING_CAPTURE_STALL_MS;
  return (
    input.helperRunning &&
    !input.paused &&
    !input.userAway &&
    input.nowMs - input.lastFrameMs >= stallMs
  );
}

export function trimHeartbeatStream<T extends { ms: number }>(
  stream: readonly T[],
  nowMs: number,
  retentionMs = TRACKING_STREAM_RETENTION_MS,
): T[] {
  const cutoff = nowMs - retentionMs;
  return stream.filter((entry) => entry.ms >= cutoff);
}

export function isIdleSpan(startedAtMs: number, endedAtMs: number, minMs = TRACKING_MIN_IDLE_SPAN_MS): boolean {
  return endedAtMs - startedAtMs >= minMs;
}

export function chunkDirStartMs(dir: string): number | null {
  const base = dir.split(/[\\/]/).pop() ?? dir;
  const match = /^chunk-(\d+)$/.exec(base);
  return match ? Number(match[1]) : null;
}

export function spoolPurgePlan(
  entries: readonly { dir: string; size: number }[],
  capBytes = TRACKING_SPOOL_CAP_BYTES,
): string[] {
  const sorted = [...entries].sort((a, b) => {
    const aStart = chunkDirStartMs(a.dir) ?? Number.MAX_SAFE_INTEGER;
    const bStart = chunkDirStartMs(b.dir) ?? Number.MAX_SAFE_INTEGER;
    return aStart - bStart || a.dir.localeCompare(b.dir);
  });
  let total = sorted.reduce((sum, entry) => sum + entry.size, 0);
  const remove: string[] = [];
  for (const entry of sorted) {
    if (total <= capBytes) break;
    remove.push(entry.dir);
    total -= entry.size;
  }
  return remove;
}

export type RealitySegmentKind =
  | 'taskWork'
  | 'blockWork'
  | 'otherWork'
  | 'distraction'
  | 'private'
  | 'filled'
  | 'idle'
  | 'notTracked';

export interface RealitySegment {
  id: string;
  kind: RealitySegmentKind;
  startedAtMs: number;
  endedAtMs: number;
  durationMs: number;
  minutes: number;
  label: string;
  app: string | null;
  title: string | null;
  taskId: TaskId | null;
  blockId: BlockId | null;
  goalId: GoalId | null;
  fillLabel: string | null;
}

export interface FocusQualityRow {
  key: string;
  label: string;
  app: string | null;
  title: string | null;
  minutes: number;
  durationMs: number;
  taskId: TaskId | null;
  blockId: BlockId | null;
  goalId: GoalId | null;
  filled: boolean;
}

export interface FillableSpan {
  startedAtMs: number;
  endedAtMs: number;
  kind: 'idle' | 'notTracked';
  minutes: number;
}

export interface FocusQualityBreakdown {
  startedAtMs: number;
  endedAtMs: number;
  totalMinutes: number;
  trackedMinutes: number;
  untrackedMinutes: number;
  taskWork: FocusQualityRow[];
  blockWork: FocusQualityRow[];
  otherWork: FocusQualityRow[];
  pulledAway: FocusQualityRow[];
  filledMinutes: number;
  focusScore: number | null;
  fillableSpans: FillableSpan[];
}

export interface RealityLaneInput {
  dateKey: DateKey;
  nowMs: number;
  chunks: readonly TrackingChunk[];
  idleSpans: readonly TrackingIdleSpan[];
  cards: readonly TrackingCard[];
  blocks: readonly Block[];
  tasks: readonly Task[];
  focusSessions: readonly FocusSession[];
  trackingSinceMs?: number | null;
  window?: { startedAtMs: number; endedAtMs: number } | null;
  excludeSpans?: readonly { startedAtMs: number; endedAtMs: number }[];
  minUntrackedGapMs?: number;
}

export interface RealityLaneResult {
  segments: RealitySegment[];
  breakdown: FocusQualityBreakdown;
  trackingSinceMs: number | null;
}

const STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'from',
  'this',
  'that',
  'your',
  'you',
  'are',
  'was',
  'were',
  'have',
  'has',
  'had',
  'not',
  'but',
  'all',
  'any',
  'can',
  'into',
  'onto',
  'over',
  'under',
  'about',
  'after',
  'before',
  'while',
  'what',
  'when',
  'where',
  'which',
  'who',
  'how',
  'why',
  'will',
  'would',
  'should',
  'could',
  'then',
  'than',
  'them',
  'they',
  'their',
  'there',
  'here',
  'been',
  'being',
]);

export function titleTokens(title: string): string[] {
  return title
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((token) => {
      if (STOP_WORDS.has(token)) return false;
      const length = [...token].length;
      if (length >= 3) return true;
      return length >= 2 && /[^\x00-\x7F]/.test(token);
    });
}

export function matchesTargetTitle(
  targetTitle: string | null | undefined,
  beat: { title?: string | null; frontName?: string | null; front?: string | null },
): boolean {
  const tokens = targetTitle ? titleTokens(targetTitle) : [];
  if (tokens.length === 0) return !targetTitle || !/[^\x00-\x7F]/.test(targetTitle);
  const haystack = [beat.title, beat.frontName, beat.front]
    .filter((value): value is string => Boolean(value))
    .join(' ')
    .toLowerCase();
  if (!haystack) return false;
  return tokens.some((token) => haystack.includes(token));
}

interface Span {
  start: number;
  end: number;
}

interface ClassifiedInterval extends Span {
  kind: 'taskWork' | 'blockWork' | 'otherWork' | 'distraction' | 'private';
  app: string;
  title: string;
  taskId: TaskId | null;
  blockId: BlockId | null;
  goalId: GoalId | null;
}

interface CardInterval extends Span {
  card: TrackingCard;
  goalId: GoalId | null;
}

type IdleInterval = Span;

interface BlockWindow extends Span {
  block: Block;
  task: Task | null;
  title: string;
}

function subtractCuts(span: Span, cuts: readonly Span[]): Span[] {
  let pieces: Span[] = [span];
  for (const cut of cuts) {
    if (cut.end <= span.start || cut.start >= span.end) continue;
    const next: Span[] = [];
    for (const piece of pieces) {
      if (cut.end <= piece.start || cut.start >= piece.end) {
        next.push(piece);
        continue;
      }
      if (cut.start > piece.start) next.push({ start: piece.start, end: cut.start });
      if (cut.end < piece.end) next.push({ start: cut.end, end: piece.end });
    }
    pieces = next;
    if (pieces.length === 0) break;
  }
  return pieces.filter((piece) => piece.end > piece.start);
}

function subtractAll(span: Span, cuts: readonly Span[]): Span[] {
  return subtractCuts(span, cuts);
}

function mergeSpans(spans: readonly Span[]): Span[] {
  const sorted = [...spans].filter((span) => span.end > span.start).sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: Span[] = [];
  for (const span of sorted) {
    const last = merged[merged.length - 1];
    if (last && span.start <= last.end) {
      last.end = Math.max(last.end, span.end);
    } else {
      merged.push({ ...span });
    }
  }
  return merged;
}

function buildIntervals(
  dateKey: DateKey,
  nowMs: number,
  input: RealityLaneInput,
): {
  windowStart: number;
  windowEnd: number;
  gapStart: number;
  gapEnd: number;
  tracked: ClassifiedInterval[];
  cards: CardInterval[];
  idle: IdleInterval[];
  trackingSinceMs: number | null;
} | null {
  const dayStart = fromDateKey(dateKey).getTime();
  const dayEnd = dayStart + 24 * 60 * 60_000;
  const isToday = dateKey === toDateKey(new Date(nowMs));
  let windowStart = dayStart;
  let windowEnd = isToday ? Math.min(nowMs, dayEnd) : dayEnd;
  if (input.window) {
    windowStart = Math.max(windowStart, input.window.startedAtMs);
    windowEnd = Math.min(windowEnd, input.window.endedAtMs);
  }
  if (windowEnd <= windowStart) return null;

  const tasksById = new Map<string, Task>();
  for (const task of input.tasks) tasksById.set(task.id, task);
  const blocksById = new Map<string, Block>();
  for (const block of input.blocks) blocksById.set(block.id, block);
  const occurrences = expandBlocks([...input.blocks], dateKey, dateKey)
    .filter(
      (occurrence) =>
        !occurrence.block.isAllDay &&
        occurrence.block.type !== 'protected' &&
        occurrence.startTime < new Date(dayEnd).toISOString(),
    )
    .map<BlockWindow>((occurrence) => {
      const task = occurrence.block.taskId ? (tasksById.get(occurrence.block.taskId) ?? null) : null;
      return {
        start: new Date(occurrence.startTime).getTime(),
        end: new Date(occurrence.endTime).getTime(),
        block: occurrence.block,
        task,
        title: occurrence.block.title || task?.title || '',
      };
    })
    .sort((a, b) => a.start - b.start);

  const activeSessions = input.focusSessions
    .map((session) => {
      const start = new Date(session.startedAt).getTime();
      const end = session.endedAt ? new Date(session.endedAt).getTime() : nowMs;
      const pauses = session.pauses
        .map((pause) => {
          const pauseStart = new Date(pause.pausedAt).getTime();
          const pauseEnd = pause.resumedAt ? new Date(pause.resumedAt).getTime() : end;
          return { start: pauseStart, end: pauseEnd };
        })
        .filter((pause) => Number.isFinite(pause.start) && Number.isFinite(pause.end) && pause.end > pause.start);
      return { session, start, end, pauses };
    })
    .filter((entry) => Number.isFinite(entry.start) && Number.isFinite(entry.end) && entry.end > entry.start)
    .sort((a, b) => a.start - b.start);

  const sessionAt = (ms: number) => {
    let match: { session: FocusSession; start: number; end: number; pauses: Span[] } | null = null;
    for (const entry of activeSessions) {
      if (ms >= entry.start && ms < entry.end && !entry.pauses.some((pause) => ms >= pause.start && ms < pause.end)) {
        match = entry;
      }
    }
    return match;
  };
  const blockAt = (ms: number) => occurrences.find((entry) => ms >= entry.start && ms < entry.end) ?? null;

  const classifyBeat = (beat: Heartbeat): Omit<ClassifiedInterval, 'start' | 'end'> => {
    const app = beat.frontName || beat.front || 'Unknown';
    const title = beat.title || '';
    if (beat.blocked || title === TRACKING_HIDDEN_TITLE) {
      return {
        kind: 'private',
        app,
        title: TRACKING_HIDDEN_TITLE,
        taskId: null,
        blockId: null,
        goalId: null,
      };
    }
    const sessionEntry = sessionAt(heartbeatTimeMs(beat));
    if (sessionEntry) {
      const session = sessionEntry.session;
      const sessionBlock = session.blockId ? (blocksById.get(session.blockId) ?? null) : null;
      const taskId = session.taskId ?? sessionBlock?.taskId ?? null;
      const task = taskId ? (tasksById.get(taskId) ?? null) : null;
      const blockId = session.blockId ?? null;
      const targetTitle = task?.title ?? sessionBlock?.title ?? session.label ?? null;
      const goalId = task?.goalId ?? sessionBlock?.goalId ?? null;
      if (!taskId && !blockId) {
        return { kind: 'otherWork', app, title, taskId: null, blockId: null, goalId };
      }
      if (!matchesTargetTitle(targetTitle, beat)) {
        return { kind: 'distraction', app, title, taskId: null, blockId: null, goalId: null };
      }
      if (taskId) {
        return { kind: 'taskWork', app, title, taskId, blockId, goalId };
      }
      if (blockId) {
        return { kind: 'blockWork', app, title, taskId: null, blockId, goalId };
      }
      return { kind: 'otherWork', app, title, taskId: null, blockId: null, goalId };
    }
    const block = blockAt(heartbeatTimeMs(beat));
    if (block) {
      const goalId = block.block.goalId ?? block.task?.goalId ?? null;
      if (matchesTargetTitle(block.title, beat)) {
        return {
          kind: 'blockWork',
          app,
          title,
          taskId: block.block.taskId,
          blockId: block.block.id,
          goalId,
        };
      }
      return { kind: 'otherWork', app, title, taskId: null, blockId: null, goalId: null };
    }
    return { kind: 'otherWork', app, title, taskId: null, blockId: null, goalId: null };
  };

  const trackedRaw: ClassifiedInterval[] = [];
  const idleRaw: Span[] = [];
  const excluded: Span[] = (input.excludeSpans ?? [])
    .map((span) => ({
      start: Math.max(span.startedAtMs, windowStart),
      end: Math.min(span.endedAtMs, windowEnd),
    }))
    .filter((span) => span.end > span.start);

  for (const chunk of input.chunks) {
    const chunkStart = chunk.startedAtMs;
    const chunkEnd = chunk.endedAtMs;
    if (chunkEnd <= windowStart || chunkStart >= windowEnd) continue;
    const beats = chunk.heartbeats
      .map((beat) => ({ beat, ms: heartbeatTimeMs(beat) }))
      .filter((entry) => entry.ms > 0)
      .sort((a, b) => a.ms - b.ms);
    for (let index = 0; index < beats.length; index += 1) {
      const entry = beats[index]!;
      const next = beats[index + 1];
      const start = Math.max(entry.ms, chunkStart, windowStart);
      const endLimit = Math.min(
        chunkEnd,
        windowEnd,
        next ? next.ms : entry.ms + TRACKING_HEARTBEAT_COVERAGE_MS,
        entry.ms + TRACKING_HEARTBEAT_COVERAGE_MS,
      );
      const end = Math.max(start, endLimit);
      if (end <= start) continue;
      const pieces = subtractAll({ start, end }, excluded);
      if (pieces.length === 0) continue;
      if (entry.beat.afk) {
        for (const piece of pieces) idleRaw.push(piece);
        continue;
      }
      const classified = classifyBeat(entry.beat);
      for (const piece of pieces) trackedRaw.push({ ...classified, start: piece.start, end: piece.end });
    }
  }

  for (const span of input.idleSpans) {
    const start = Math.max(span.startedAtMs, windowStart);
    const end = Math.min(span.endedAtMs, windowEnd);
    if (end > start) {
      for (const piece of subtractAll({ start, end }, excluded)) idleRaw.push(piece);
    }
  }

  const cards: CardInterval[] = [];
  for (const card of input.cards) {
    const start = Math.max(card.startedAtMs, windowStart);
    const end = Math.min(card.endedAtMs, windowEnd);
    if (end <= start) continue;
    const task = card.taskId ? (tasksById.get(card.taskId) ?? null) : null;
    const block = card.blockId ? (blocksById.get(card.blockId) ?? null) : null;
    const goalId = task?.goalId ?? block?.goalId ?? null;
    for (const piece of subtractAll({ start, end }, excluded)) {
      cards.push({ start: piece.start, end: piece.end, card, goalId });
    }
  }
  cards.sort((a, b) => a.start - b.start || a.end - b.end);

  const dataStarts: number[] = [];
  const dataEnds: number[] = [];
  for (const item of trackedRaw) {
    dataStarts.push(item.start);
    dataEnds.push(item.end);
  }
  for (const item of idleRaw) {
    dataStarts.push(item.start);
    dataEnds.push(item.end);
  }
  for (const card of cards) {
    dataStarts.push(card.start);
    dataEnds.push(card.end);
  }

  if (dataStarts.length === 0) {
    const trackingSinceMs =
      input.trackingSinceMs !== null && input.trackingSinceMs !== undefined
        ? Math.max(windowStart, input.trackingSinceMs)
        : null;
    return {
      windowStart,
      windowEnd,
      gapStart: windowStart,
      gapEnd: windowStart,
      tracked: [],
      cards: [],
      idle: [],
      trackingSinceMs,
    };
  }

  const firstDataStart = Math.min(...dataStarts);
  const lastDataEnd = Math.max(...dataEnds);
  const candidateStarts = [firstDataStart];
  if (input.trackingSinceMs !== null && input.trackingSinceMs !== undefined) {
    candidateStarts.push(Math.max(windowStart, input.trackingSinceMs));
  }
  const trackingSinceMs = Math.min(...candidateStarts);

  let gapStart: number;
  let gapEnd: number;
  if (input.window) {
    gapStart = windowStart;
    gapEnd = Math.min(windowEnd, Math.max(lastDataEnd, nowMs));
  } else if (isToday) {
    const trackingSinceToday =
      input.trackingSinceMs !== null &&
      input.trackingSinceMs !== undefined &&
      input.trackingSinceMs >= dayStart &&
      input.trackingSinceMs <= windowEnd
        ? input.trackingSinceMs
        : null;
    gapStart = trackingSinceToday !== null ? Math.min(trackingSinceToday, firstDataStart) : firstDataStart;
    gapStart = Math.max(windowStart, gapStart);
    gapEnd = windowEnd;
  } else {
    gapStart = firstDataStart;
    gapEnd = lastDataEnd;
  }

  return {
    windowStart,
    windowEnd,
    gapStart,
    gapEnd,
    tracked: trackedRaw,
    cards,
    idle: idleRaw,
    trackingSinceMs,
  };
}

export function buildRealityLane(input: RealityLaneInput): RealityLaneResult {
  const built = buildIntervals(input.dateKey, input.nowMs, input);
  const emptyBreakdown: FocusQualityBreakdown = {
    startedAtMs: input.window?.startedAtMs ?? fromDateKey(input.dateKey).getTime(),
    endedAtMs: input.window?.endedAtMs ?? input.nowMs,
    totalMinutes: 0,
    trackedMinutes: 0,
    untrackedMinutes: 0,
    taskWork: [],
    blockWork: [],
    otherWork: [],
    pulledAway: [],
    filledMinutes: 0,
    focusScore: null,
    fillableSpans: [],
  };
  if (!built) return { segments: [], breakdown: emptyBreakdown, trackingSinceMs: null };
  const { windowStart, windowEnd, gapStart, gapEnd, tracked, cards, idle } = built;
  if (tracked.length === 0 && cards.length === 0 && idle.length === 0) {
    return { segments: [], breakdown: emptyBreakdown, trackingSinceMs: built.trackingSinceMs };
  }

  const resolvedTracked: ClassifiedInterval[] = [];
  const taken: Span[] = [];
  for (const interval of [...tracked].sort((a, b) => a.start - b.start || a.end - b.end)) {
    const pieces = subtractAll(interval, taken);
    for (const piece of pieces) {
      resolvedTracked.push({ ...interval, start: piece.start, end: piece.end });
      taken.push(piece);
    }
  }

  const sortedCards = [...cards].sort(
    (a, b) => a.start - b.start || a.end - b.end || a.card.id.localeCompare(b.card.id),
  );
  const resolvedCards: CardInterval[] = [];
  for (const card of sortedCards) {
    const pieces = subtractAll(card, taken);
    for (const piece of pieces) {
      resolvedCards.push({ ...card, start: piece.start, end: piece.end });
      taken.push(piece);
    }
  }

  const resolvedIdle: IdleInterval[] = [];
  for (const interval of mergeSpans(idle)) {
    const pieces = subtractAll(interval, taken);
    for (const piece of pieces) {
      resolvedIdle.push({ start: piece.start, end: piece.end });
      taken.push(piece);
    }
  }

  const coverage = mergeSpans(taken);
  const gapCandidates =
    gapEnd > gapStart
      ? subtractAll(
          { start: gapStart, end: gapEnd },
          (input.excludeSpans ?? [])
            .map((span) => ({ start: span.startedAtMs, end: span.endedAtMs }))
            .filter((span) => span.end > span.start),
        )
      : [];
  const gaps = gapCandidates
    .flatMap((piece) => subtractAll(piece, coverage))
    .filter((piece) => piece.end > piece.start);

  const rawSegments: RealitySegment[] = [];
  let idCounter = 0;
  const nextId = (kind: string) => `${kind}-${idCounter++}`;

  const pushSegment = (
    kind: RealitySegmentKind,
    start: number,
    end: number,
    fields: Partial<Omit<RealitySegment, 'id' | 'kind' | 'startedAtMs' | 'endedAtMs' | 'durationMs' | 'minutes'>> = {},
  ) => {
    const durationMs = Math.max(0, end - start);
    rawSegments.push({
      id: nextId(kind),
      kind,
      startedAtMs: start,
      endedAtMs: end,
      durationMs,
      minutes: Math.round(durationMs / 60_000),
      label: fields.label ?? '',
      app: fields.app ?? null,
      title: fields.title ?? null,
      taskId: fields.taskId ?? null,
      blockId: fields.blockId ?? null,
      goalId: fields.goalId ?? null,
      fillLabel: fields.fillLabel ?? null,
    });
  };

  for (const interval of resolvedTracked) {
    const label = interval.title || interval.app;
    pushSegment(interval.kind, interval.start, interval.end, {
      label,
      app: interval.app,
      title: interval.title || null,
      taskId: interval.taskId,
      blockId: interval.blockId,
      goalId: interval.goalId,
    });
  }
  for (const card of resolvedCards) {
    pushSegment('filled', card.start, card.end, {
      label: card.card.label,
      app: TRACKING_FILLED_IN_LABEL,
      title: card.card.label,
      taskId: card.card.taskId,
      blockId: card.card.blockId,
      goalId: card.goalId,
      fillLabel: card.card.label,
    });
  }
  const minIdleMs = TRACKING_MIN_IDLE_SPAN_MS;
  let shortIdleMs = 0;
  for (const interval of resolvedIdle) {
    if (interval.end - interval.start < minIdleMs) {
      shortIdleMs += interval.end - interval.start;
      continue;
    }
    pushSegment('idle', interval.start, interval.end, { label: 'Idle' });
  }
  const minGapMs = input.minUntrackedGapMs ?? TRACKING_MIN_UNTRACKED_GAP_MS;
  const gapSegments: Span[] = [];
  for (const gap of gaps) {
    if (gap.end - gap.start < minGapMs) continue;
    gapSegments.push(gap);
    pushSegment('notTracked', gap.start, gap.end, { label: 'Not tracked' });
  }

  rawSegments.sort((a, b) => a.startedAtMs - b.startedAtMs || a.endedAtMs - b.endedAtMs);
  const segments: RealitySegment[] = [];
  for (const segment of rawSegments) {
    const last = segments[segments.length - 1];
    if (
      last &&
      last.kind === segment.kind &&
      last.taskId === segment.taskId &&
      last.blockId === segment.blockId &&
      last.goalId === segment.goalId &&
      last.app === segment.app &&
      last.title === segment.title &&
      last.label === segment.label &&
      last.fillLabel === segment.fillLabel &&
      segment.startedAtMs <= last.endedAtMs + 1
    ) {
      last.endedAtMs = Math.max(last.endedAtMs, segment.endedAtMs);
      last.durationMs = last.endedAtMs - last.startedAtMs;
      last.minutes = Math.round(last.durationMs / 60_000);
      continue;
    }
    segments.push({ ...segment });
  }

  const tasksById = new Map<string, Task>();
  for (const task of input.tasks) tasksById.set(task.id, task);
  const blocksById = new Map<string, Block>();
  for (const block of input.blocks) blocksById.set(block.id, block);

  const taskRows = new Map<string, { row: FocusQualityRow; ms: number }>();
  const blockRows = new Map<string, { row: FocusQualityRow; ms: number }>();
  const otherRows = new Map<string, { row: FocusQualityRow; ms: number }>();
  const distractionRows = new Map<string, { row: FocusQualityRow; ms: number }>();
  let filledMs = 0;
  let untrackedMs = 0;
  const fillableSpans: FillableSpan[] = [];

  const addRow = (
    map: Map<string, { row: FocusQualityRow; ms: number }>,
    key: string,
    create: () => FocusQualityRow,
    ms: number,
  ) => {
    const existing = map.get(key);
    if (existing) {
      existing.ms += ms;
      existing.row.durationMs = existing.ms;
      existing.row.minutes = Math.round(existing.ms / 60_000);
      return;
    }
    const row = create();
    row.durationMs = ms;
    row.minutes = Math.round(ms / 60_000);
    map.set(key, { row, ms });
  };

  for (const segment of segments) {
    const ms = segment.durationMs;
    switch (segment.kind) {
      case 'taskWork': {
        const taskId = segment.taskId;
        if (!taskId) break;
        const task = tasksById.get(taskId) ?? null;
        const key = `task:${taskId}`;
        addRow(
          taskRows,
          key,
          () => ({
            key,
            label: task?.title ?? segment.label,
            app: null,
            title: null,
            minutes: 0,
            durationMs: 0,
            taskId,
            blockId: segment.blockId,
            goalId: task?.goalId ?? segment.goalId,
            filled: false,
          }),
          ms,
        );
        break;
      }
      case 'blockWork': {
        const blockId = segment.blockId;
        if (!blockId) break;
        const block = blocksById.get(blockId) ?? null;
        const task = block?.taskId ? (tasksById.get(block.taskId) ?? null) : null;
        const key = `block:${blockId}`;
        addRow(
          blockRows,
          key,
          () => ({
            key,
            label: block?.title || task?.title || segment.label,
            app: null,
            title: null,
            minutes: 0,
            durationMs: 0,
            taskId: block?.taskId ?? null,
            blockId,
            goalId: block?.goalId ?? task?.goalId ?? segment.goalId,
            filled: false,
          }),
          ms,
        );
        break;
      }
      case 'otherWork':
      case 'private': {
        const app = segment.app ?? 'Unknown';
        const title = segment.kind === 'private' ? TRACKING_HIDDEN_TITLE : (segment.title ?? '');
        const key = `${app}|${title}`;
        addRow(
          otherRows,
          key,
          () => ({
            key,
            label: title || app,
            app,
            title,
            minutes: 0,
            durationMs: 0,
            taskId: null,
            blockId: null,
            goalId: null,
            filled: false,
          }),
          ms,
        );
        break;
      }
      case 'distraction': {
        const app = segment.app ?? 'Unknown';
        const title = segment.title ?? '';
        const key = `${app}|${title}`;
        addRow(
          distractionRows,
          key,
          () => ({
            key,
            label: title || app,
            app,
            title,
            minutes: 0,
            durationMs: 0,
            taskId: null,
            blockId: null,
            goalId: null,
            filled: false,
          }),
          ms,
        );
        break;
      }
      case 'filled': {
        const label = segment.fillLabel ?? segment.label;
        const key = `${TRACKING_FILLED_IN_LABEL}|${label}`;
        addRow(
          otherRows,
          key,
          () => ({
            key,
            label,
            app: TRACKING_FILLED_IN_LABEL,
            title: label,
            minutes: 0,
            durationMs: 0,
            taskId: segment.taskId,
            blockId: segment.blockId,
            goalId: segment.goalId,
            filled: true,
          }),
          ms,
        );
        filledMs += ms;
        break;
      }
      case 'idle': {
        untrackedMs += ms;
        fillableSpans.push({
          startedAtMs: segment.startedAtMs,
          endedAtMs: segment.endedAtMs,
          kind: 'idle',
          minutes: Math.max(1, Math.round(ms / 60_000)),
        });
        break;
      }
      case 'notTracked': {
        untrackedMs += ms;
        fillableSpans.push({
          startedAtMs: segment.startedAtMs,
          endedAtMs: segment.endedAtMs,
          kind: 'notTracked',
          minutes: Math.max(1, Math.round(ms / 60_000)),
        });
        break;
      }
    }
  }

  untrackedMs += shortIdleMs;
  if (input.window) {
    const gapsBelowThreshold = gaps.reduce((sum, gap) => sum + (gap.end - gap.start), 0);
    const gapSegmentsMs = gapSegments.reduce((sum, gap) => sum + (gap.end - gap.start), 0);
    untrackedMs += Math.max(0, gapsBelowThreshold - gapSegmentsMs);
  } else {
    const smallGaps = gaps
      .filter((gap) => gap.end - gap.start < minGapMs)
      .reduce((sum, gap) => sum + (gap.end - gap.start), 0);
    untrackedMs += smallGaps;
  }

  const sortRows = (map: Map<string, { row: FocusQualityRow; ms: number }>): FocusQualityRow[] =>
    [...map.values()]
      .sort((a, b) => b.ms - a.ms || a.row.key.localeCompare(b.row.key))
      .map((entry) => ({ ...entry.row, minutes: Math.round(entry.ms / 60_000), durationMs: entry.ms }));

  const taskWork = sortRows(taskRows);
  const blockWork = sortRows(blockRows);
  const otherWork = sortRows(otherRows);
  const pulledAway = sortRows(distractionRows);

  let taskMs = 0;
  for (const entry of taskRows.values()) taskMs += entry.ms;
  let blockMs = 0;
  for (const entry of blockRows.values()) blockMs += entry.ms;
  let otherMs = 0;
  for (const entry of otherRows.values()) if (!entry.row.filled) otherMs += entry.ms;
  let distractionMs = 0;
  for (const entry of distractionRows.values()) distractionMs += entry.ms;

  const focusedMs = taskMs + blockMs + filledMs;
  const trackedMs = taskMs + blockMs + otherMs + filledMs + distractionMs;
  const focusScore = trackedMs > 0 ? Math.max(0, Math.min(100, Math.round((100 * focusedMs) / trackedMs))) : null;

  fillableSpans.sort(
    (a, b) => b.endedAtMs - b.startedAtMs - (a.endedAtMs - a.startedAtMs) || a.startedAtMs - b.startedAtMs,
  );

  return {
    segments,
    trackingSinceMs: built.trackingSinceMs,
    breakdown: {
      startedAtMs: input.window?.startedAtMs ?? windowStart,
      endedAtMs: input.window?.endedAtMs ?? windowEnd,
      totalMinutes: Math.round(trackedMs / 60_000),
      trackedMinutes: Math.round(trackedMs / 60_000),
      untrackedMinutes: Math.round(untrackedMs / 60_000),
      taskWork,
      blockWork,
      otherWork,
      pulledAway,
      filledMinutes: Math.round(filledMs / 60_000),
      focusScore,
      fillableSpans,
    },
  };
}
