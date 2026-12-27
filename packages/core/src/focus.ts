import { addDays, dateKeyOfTimestamp } from './date';
import {
  focusSessionSchema,
  type Block,
  type DateKey,
  type FocusPause,
  type FocusSession,
  type Pomodoro,
  type Task,
} from './domain';
import { newFocusSessionId, type BlockId, type TaskId } from './ids';

export const MS_PER_SECOND = 1_000;
export const MS_PER_MINUTE = 60_000;

export const POMODORO_PRESETS: readonly Pomodoro[] = [
  { workMinutes: 25, breakMinutes: 5 },
  { workMinutes: 50, breakMinutes: 10 },
  { workMinutes: 90, breakMinutes: 15 },
];

export function isPomodoroPreset(cycle: Pomodoro): boolean {
  return POMODORO_PRESETS.some(
    (preset) => preset.workMinutes === cycle.workMinutes && preset.breakMinutes === cycle.breakMinutes,
  );
}

export function formatClock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / MS_PER_SECOND));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

export function formatDurationMs(ms: number): string {
  if (ms <= 0) return '0m';
  const minutes = Math.floor(ms / MS_PER_MINUTE);
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  if (hours > 0 && mins > 0) return `${hours}h ${mins}m`;
  if (hours > 0) return `${hours}h`;
  return `${mins}m`;
}

export function isSessionRunning(status: FocusSession['status']): boolean {
  return status === 'active' || status === 'paused';
}

export function toDesktopStatus(status: FocusSession['status'] | null | undefined): 'active' | 'paused' | 'idle' {
  if (status === 'active') return 'active';
  if (status === 'paused') return 'paused';
  return 'idle';
}

export function openPauseOf(session: Pick<FocusSession, 'pauses'>): FocusPause | null {
  for (let index = session.pauses.length - 1; index >= 0; index -= 1) {
    const pause = session.pauses[index];
    if (pause && pause.resumedAt === null) return pause;
  }
  return null;
}

export function openPauseIndex(session: Pick<FocusSession, 'pauses'>): number {
  for (let index = session.pauses.length - 1; index >= 0; index -= 1) {
    const pause = session.pauses[index];
    if (pause && pause.resumedAt === null) return index;
  }
  return -1;
}

export function totalPausedMs(session: Pick<FocusSession, 'pauses'>, nowMs: number): number {
  let total = 0;
  for (const pause of session.pauses) {
    const from = new Date(pause.pausedAt).getTime();
    const to = pause.resumedAt ? new Date(pause.resumedAt).getTime() : nowMs;
    if (Number.isFinite(from) && Number.isFinite(to) && to > from) total += to - from;
  }
  return total;
}

export function distractionPausedMs(session: Pick<FocusSession, 'pauses'>, nowMs: number): number {
  let total = 0;
  for (const pause of session.pauses) {
    if (pause.reason === 'break') continue;
    const from = new Date(pause.pausedAt).getTime();
    const to = pause.resumedAt ? new Date(pause.resumedAt).getTime() : nowMs;
    if (Number.isFinite(from) && Number.isFinite(to) && to > from) total += to - from;
  }
  return total;
}

export function focusedMsFromSession(
  session: Pick<FocusSession, 'startedAt' | 'status' | 'pauses' | 'durationOffsetMs'>,
  nowMs: number,
): number {
  const startedAtMs = new Date(session.startedAt).getTime();
  if (!Number.isFinite(startedAtMs)) return 0;
  const elapsed = nowMs - startedAtMs;
  let currentPauseMs = 0;
  const open = openPauseOf(session);
  if (session.status === 'paused' && open) {
    currentPauseMs = Math.max(0, nowMs - new Date(open.pausedAt).getTime());
  }
  const resumedPausedMs = session.pauses.reduce((sum, pause) => {
    if (!pause.resumedAt) return sum;
    const from = new Date(pause.pausedAt).getTime();
    const to = new Date(pause.resumedAt).getTime();
    return Number.isFinite(from) && Number.isFinite(to) && to > from ? sum + (to - from) : sum;
  }, 0);
  return Math.max(0, elapsed - resumedPausedMs - currentPauseMs + (Number(session.durationOffsetMs) || 0));
}

export type PomodoroPhase = 'work' | 'break' | 'overtime';

export interface PomodoroPhaseState {
  phase: PomodoroPhase;
  phaseRemainingMs: number;
  overtimeMs: number;
  cycle: number;
}

export interface PomodoroPhaseInput {
  startTime: string;
  pauses: readonly FocusPause[];
  pomodoro: Pomodoro;
  status: FocusSession['status'];
  now: number;
}

export function pomodoroPhase(input: PomodoroPhaseInput): PomodoroPhaseState {
  const { pauses, pomodoro, status, now } = input;
  const breaks = pauses.filter((pause) => pause.reason === 'break');
  const openPause = openPauseOf({ pauses: [...pauses] });

  if (status === 'paused' && openPause?.reason === 'break' && openPause.breakEndsAt) {
    const remainingMs = new Date(openPause.breakEndsAt).getTime() - now;
    return {
      phase: remainingMs > 0 ? 'break' : 'overtime',
      phaseRemainingMs: Math.max(0, remainingMs),
      overtimeMs: Math.max(0, -remainingMs),
      cycle: breaks.length,
    };
  }

  const lastBreak = breaks[breaks.length - 1];
  const workStartMs = lastBreak?.resumedAt
    ? new Date(lastBreak.resumedAt).getTime()
    : new Date(input.startTime).getTime();
  const workEndMs = openPause ? new Date(openPause.pausedAt).getTime() : now;
  let pausedMs = 0;
  for (const pause of pauses) {
    if (!pause.resumedAt) continue;
    const from = Math.max(new Date(pause.pausedAt).getTime(), workStartMs);
    const to = Math.min(new Date(pause.resumedAt).getTime(), workEndMs);
    if (to > from) pausedMs += to - from;
  }
  const workedMs = Math.max(0, workEndMs - workStartMs - pausedMs);
  return {
    phase: 'work',
    phaseRemainingMs: Math.max(0, pomodoro.workMinutes * MS_PER_MINUTE - workedMs),
    overtimeMs: 0,
    cycle: breaks.length + 1,
  };
}

export interface DesktopPomodoroState extends PomodoroPhaseState {
  phaseTotalMs: number;
  counting: boolean;
}

export function desktopPomodoro(
  session: Pick<FocusSession, 'startedAt' | 'pauses' | 'status'>,
  pomodoro: Pomodoro,
  status: 'active' | 'paused' | 'idle',
  nowMs: number,
): DesktopPomodoroState {
  const state = pomodoroPhase({
    startTime: session.startedAt,
    pauses: session.pauses,
    pomodoro,
    status: session.status,
    now: nowMs,
  });
  const phaseMinutes = state.phase === 'work' ? pomodoro.workMinutes : pomodoro.breakMinutes;
  return {
    ...state,
    phaseTotalMs: phaseMinutes * MS_PER_MINUTE,
    counting: status === 'active' || state.phase !== 'work',
  };
}

export type FocusQualityBand = 'locked-in' | 'solid' | 'in-and-out' | 'tough';

export function focusQualityBand(score: number): FocusQualityBand {
  if (score >= 90) return 'locked-in';
  if (score >= 70) return 'solid';
  if (score >= 50) return 'in-and-out';
  return 'tough';
}

export function focusQualityCopy(score: number): string {
  switch (focusQualityBand(score)) {
    case 'locked-in':
      return 'Locked in. Great session';
    case 'solid':
      return 'Solid focus with a few distractions';
    case 'in-and-out':
      return 'In and out of focus';
    case 'tough':
      return 'Tough one. The distractions won today';
  }
}

export function computeFocusQuality(input: { focusedMs: number; plannedMs: number | null; pausedMs: number }): number {
  const focused = Math.max(0, input.focusedMs);
  if (focused <= 0) return 0;
  const paused = Math.max(0, input.pausedMs);
  const planned = input.plannedMs !== null && input.plannedMs > 0 ? input.plannedMs : 0;
  const numerator = planned > 0 ? Math.min(focused, planned) : focused;
  const denominator = planned > 0 ? planned + paused : focused + paused;
  if (denominator <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((100 * numerator) / denominator)));
}

export function sessionFocusQuality(session: FocusSession, nowMs: number = Date.now()): number {
  if (session.focusQuality !== null) return session.focusQuality;
  const focusedMs = session.actualFocusDurationMs ?? focusedMsFromSession(session, nowMs);
  const pausedMs = distractionPausedMs(session, nowMs);
  return computeFocusQuality({ focusedMs, plannedMs: session.plannedDurationMs, pausedMs });
}

export interface CreateFocusSessionInput {
  blockId?: BlockId | null;
  taskId?: TaskId | null;
  pomodoro?: Pomodoro | null;
  plannedDurationMs?: number | null;
  occurrenceDate?: DateKey | null;
  now?: Date;
}

export function createFocusSession(input: CreateFocusSessionInput = {}): FocusSession {
  const now = input.now ?? new Date();
  const planned =
    input.plannedDurationMs !== null && input.plannedDurationMs !== undefined && input.plannedDurationMs > 0
      ? Math.round(input.plannedDurationMs)
      : null;
  return focusSessionSchema.parse({
    id: newFocusSessionId(),
    blockId: input.blockId ?? null,
    taskId: input.taskId ?? null,
    status: 'active',
    startedAt: now.toISOString(),
    plannedDurationMs: planned,
    pauses: [],
    endedAt: null,
    actualFocusDurationMs: null,
    pomodoro: input.pomodoro ?? null,
    occurrenceDate: input.occurrenceDate ?? null,
  });
}

export function pauseFocusSession(session: FocusSession, now: Date = new Date()): FocusSession {
  if (session.status !== 'active') return session;
  const pause: FocusPause = {
    pausedAt: now.toISOString(),
    resumedAt: null,
    reason: 'manual',
    breakEndsAt: null,
  };
  return { ...session, status: 'paused', pauses: [...session.pauses, pause] };
}

export function resumeFocusSession(session: FocusSession, now: Date = new Date()): FocusSession {
  if (session.status !== 'paused') return session;
  const index = openPauseIndex(session);
  if (index === -1) return { ...session, status: 'active' };
  const iso = now.toISOString();
  return {
    ...session,
    status: 'active',
    pauses: session.pauses.map((pause, pauseIndex) => (pauseIndex === index ? { ...pause, resumedAt: iso } : pause)),
  };
}

export type FocusTransition = 'break-started' | null;

export function applyAutoBreak(
  session: FocusSession,
  now: Date = new Date(),
): { session: FocusSession; transition: FocusTransition } {
  if (session.status !== 'active' || !session.pomodoro) return { session, transition: null };
  const nowMs = now.getTime();
  const state = pomodoroPhase({
    startTime: session.startedAt,
    pauses: session.pauses,
    pomodoro: session.pomodoro,
    status: session.status,
    now: nowMs,
  });
  if (state.phase !== 'work' || state.phaseRemainingMs > 0) return { session, transition: null };
  const breaks = session.pauses.filter((pause) => pause.reason === 'break');
  const lastBreak = breaks[breaks.length - 1];
  const workStartMs = lastBreak?.resumedAt
    ? new Date(lastBreak.resumedAt).getTime()
    : new Date(session.startedAt).getTime();
  const workEndMs = openPauseOf(session) ? new Date(openPauseOf(session)?.pausedAt as string).getTime() : nowMs;
  let pausedInStretchMs = 0;
  for (const pause of session.pauses) {
    if (!pause.resumedAt) continue;
    const from = Math.max(new Date(pause.pausedAt).getTime(), workStartMs);
    const to = Math.min(new Date(pause.resumedAt).getTime(), workEndMs);
    if (to > from) pausedInStretchMs += to - from;
  }
  const workEndAtMs = Math.min(
    nowMs,
    workStartMs + pausedInStretchMs + session.pomodoro.workMinutes * MS_PER_MINUTE,
  );
  const breakEndsAt = new Date(workEndAtMs + session.pomodoro.breakMinutes * MS_PER_MINUTE).toISOString();
  const pause: FocusPause = {
    pausedAt: new Date(workEndAtMs).toISOString(),
    resumedAt: null,
    reason: 'break',
    breakEndsAt,
  };
  return {
    session: { ...session, status: 'paused', pauses: [...session.pauses, pause] },
    transition: 'break-started',
  };
}

export function breakChimeKey(session: FocusSession | null, nowMs: number): string | null {
  if (!session || session.status !== 'paused') return null;
  const open = openPauseOf(session);
  if (!open || open.reason !== 'break' || !open.breakEndsAt) return null;
  return new Date(open.breakEndsAt).getTime() <= nowMs ? open.pausedAt : null;
}

export function updateBlockTimesForSession(
  block: Block,
  session: Pick<FocusSession, 'startedAt' | 'actualFocusDurationMs'>,
): Block {
  const duration = session.actualFocusDurationMs ?? 0;
  if (duration <= 0) return block;
  const startMs = new Date(session.startedAt).getTime();
  if (!Number.isFinite(startMs)) return block;
  return {
    ...block,
    startTime: new Date(startMs).toISOString(),
    endTime: new Date(startMs + duration).toISOString(),
  };
}

export interface FinishFocusSessionInput {
  now?: Date;
  label?: string | null;
  block?: Block | null;
  updateBlockTimes?: boolean;
}

export interface FinishFocusSessionResult {
  session: FocusSession;
  block: Block | null;
}

export function finishFocusSession(session: FocusSession, input: FinishFocusSessionInput = {}): FinishFocusSessionResult {
  if (session.status === 'ended') return { session, block: input.block ?? null };
  const now = input.now ?? new Date();
  const nowMs = now.getTime();
  const iso = now.toISOString();
  const actualFocusDurationMs = Math.round(focusedMsFromSession(session, nowMs));
  const pauses = session.pauses.map((pause) => (pause.resumedAt ? pause : { ...pause, resumedAt: iso }));
  const pausedMs = distractionPausedMs({ pauses }, nowMs);
  const focusQuality = computeFocusQuality({
    focusedMs: actualFocusDurationMs,
    plannedMs: session.plannedDurationMs,
    pausedMs,
  });
  const ended: FocusSession = {
    ...session,
    status: 'ended',
    pauses,
    endedAt: iso,
    actualFocusDurationMs,
    focusQuality,
    label: input.label ?? session.label ?? null,
  };
  let block = input.block ?? null;
  if (block) {
    const completed: Block = { ...block, isCompleted: true };
    block = input.updateBlockTimes === false ? completed : updateBlockTimesForSession(completed, ended);
  }
  return { session: ended, block };
}

export function sessionLabel(input: { block?: Block | null; task?: Task | null }): string {
  return input.task?.title ?? input.block?.title ?? 'Focus session';
}

export interface FocusDayTotal {
  dateKey: DateKey;
  focusedMs: number;
  sessions: number;
}

export interface FocusHistorySummary {
  todayMs: number;
  todaySessions: number;
  totalMs: number;
  totalSessions: number;
  averageQuality: number | null;
  days: FocusDayTotal[];
}

export function sortFocusSessions(sessions: readonly FocusSession[]): FocusSession[] {
  return [...sessions].sort(
    (a, b) =>
      b.startedAt.localeCompare(a.startedAt) ||
      (b.endedAt ?? '').localeCompare(a.endedAt ?? '') ||
      a.id.localeCompare(b.id),
  );
}

export function focusHistory(
  sessions: readonly FocusSession[],
  todayKey: DateKey,
  days = 7,
): FocusHistorySummary {
  const ended = sessions.filter((session) => session.status === 'ended' && session.endedAt !== null);
  const totals = new Map<DateKey, { focusedMs: number; sessions: number }>();
  let totalMs = 0;
  let qualitySum = 0;
  let qualityCount = 0;
  for (const session of ended) {
    const ms = session.actualFocusDurationMs ?? 0;
    const key = dateKeyOfTimestamp(session.endedAt as string);
    const entry = totals.get(key) ?? { focusedMs: 0, sessions: 0 };
    entry.focusedMs += ms;
    entry.sessions += 1;
    totals.set(key, entry);
    totalMs += ms;
    if (session.focusQuality !== null) {
      qualitySum += session.focusQuality;
      qualityCount += 1;
    }
  }
  const dayList: FocusDayTotal[] = [];
  for (let offset = days - 1; offset >= 0; offset -= 1) {
    const key = addDays(todayKey, -offset);
    const entry = totals.get(key);
    dayList.push({ dateKey: key, focusedMs: entry?.focusedMs ?? 0, sessions: entry?.sessions ?? 0 });
  }
  const today = totals.get(todayKey);
  return {
    todayMs: today?.focusedMs ?? 0,
    todaySessions: today?.sessions ?? 0,
    totalMs,
    totalSessions: ended.length,
    averageQuality: qualityCount > 0 ? Math.round(qualitySum / qualityCount) : null,
    days: dayList,
  };
}
