import { describe, expect, it } from 'vitest';
import {
  applyAutoBreak,
  breakChimeKey,
  computeFocusQuality,
  createFocusSession,
  desktopPomodoro,
  distractionPausedMs,
  finishFocusSession,
  focusHistory,
  focusQualityBand,
  focusQualityCopy,
  focusedMsFromSession,
  formatClock,
  formatDurationMs,
  isPomodoroPreset,
  pauseFocusSession,
  pomodoroPhase,
  resumeFocusSession,
  sessionFocusQuality,
  updateBlockTimesForSession,
} from './focus';
import { blockSchema, focusSessionSchema, type Block, type FocusSession } from './domain';
import { newBlockId, newFocusSessionId } from './ids';

const T0 = new Date('2026-12-26T10:00:00.000Z');
const at = (minutes: number, seconds = 0) => new Date(T0.getTime() + minutes * 60_000 + seconds * 1_000);

function session(overrides: Partial<FocusSession> = {}): FocusSession {
  return focusSessionSchema.parse({
    id: newFocusSessionId(),
    blockId: null,
    taskId: null,
    status: 'active',
    startedAt: T0.toISOString(),
    plannedDurationMs: null,
    pauses: [],
    endedAt: null,
    actualFocusDurationMs: null,
    ...overrides,
  });
}

function block(overrides: Partial<Block> = {}): Block {
  return blockSchema.parse({
    id: newBlockId(),
    title: 'Deep work',
    notes: '',
    type: 'task',
    startTime: '2026-12-26T10:00:00.000Z',
    endTime: '2026-12-26T11:00:00.000Z',
    goalId: null,
    taskId: null,
    isCompleted: false,
    isAllDay: false,
    ritual: null,
    recurrence: null,
    ...overrides,
  });
}

describe('formatClock', () => {
  it('formats mm:ss below one hour and h:mm:ss from one hour', () => {
    expect(formatClock(0)).toBe('00:00');
    expect(formatClock(59_999)).toBe('00:59');
    expect(formatClock(60_000)).toBe('01:00');
    expect(formatClock(25 * 60_000)).toBe('25:00');
    expect(formatClock(59 * 60_000 + 59_000)).toBe('59:59');
    expect(formatClock(60 * 60_000)).toBe('1:00:00');
    expect(formatClock(90 * 60_000 + 5_000)).toBe('1:30:05');
    expect(formatClock(10 * 60 * 60_000)).toBe('10:00:00');
  });

  it('clamps negative values to zero', () => {
    expect(formatClock(-5_000)).toBe('00:00');
  });
});

describe('formatDurationMs', () => {
  it('formats minutes and hours like the original', () => {
    expect(formatDurationMs(0)).toBe('0m');
    expect(formatDurationMs(30_000)).toBe('0m');
    expect(formatDurationMs(60_000)).toBe('1m');
    expect(formatDurationMs(45 * 60_000)).toBe('45m');
    expect(formatDurationMs(60 * 60_000)).toBe('1h');
    expect(formatDurationMs(90 * 60_000)).toBe('1h 30m');
    expect(formatDurationMs(125 * 60_000)).toBe('2h 5m');
  });
});

describe('focusedMsFromSession', () => {
  it('computes now - start - pauses', () => {
    const active = session();
    expect(focusedMsFromSession(active, at(10).getTime())).toBe(10 * 60_000);
  });

  it('subtracts completed pauses', () => {
    const paused = session({
      pauses: [{ pausedAt: at(5).toISOString(), resumedAt: at(8).toISOString(), reason: 'manual', breakEndsAt: null }],
    });
    expect(focusedMsFromSession(paused, at(10).getTime())).toBe(7 * 60_000);
  });

  it('subtracts the current open pause while paused', () => {
    const paused = session({
      status: 'paused',
      pauses: [{ pausedAt: at(5).toISOString(), resumedAt: null, reason: 'manual', breakEndsAt: null }],
    });
    expect(focusedMsFromSession(paused, at(10).getTime())).toBe(5 * 60_000);
    expect(focusedMsFromSession(paused, at(20).getTime())).toBe(5 * 60_000);
  });

  it('adds durationOffsetMs and never goes negative', () => {
    const offset = session({ durationOffsetMs: 120_000 });
    expect(focusedMsFromSession(offset, at(1).getTime())).toBe(3 * 60_000);
    expect(focusedMsFromSession(session(), at(-5).getTime())).toBe(0);
  });
});

describe('pomodoroPhase', () => {
  const pomodoro = { workMinutes: 25, breakMinutes: 5 };

  it('counts down the work stretch', () => {
    const state = pomodoroPhase({
      startTime: T0.toISOString(),
      pauses: [],
      pomodoro,
      status: 'active',
      now: at(10).getTime(),
    });
    expect(state).toEqual({ phase: 'work', phaseRemainingMs: 15 * 60_000, overtimeMs: 0, cycle: 1 });
  });

  it('excludes manual pauses from the work stretch', () => {
    const pauses = [{ pausedAt: at(5).toISOString(), resumedAt: at(10).toISOString(), reason: 'manual' as const, breakEndsAt: null }];
    const state = pomodoroPhase({
      startTime: T0.toISOString(),
      pauses,
      pomodoro,
      status: 'active',
      now: at(20).getTime(),
    });
    expect(state.phaseRemainingMs).toBe(10 * 60_000);
  });

  it('freezes the work stretch while paused manually', () => {
    const pauses = [{ pausedAt: at(10).toISOString(), resumedAt: null, reason: 'manual' as const, breakEndsAt: null }];
    const state = pomodoroPhase({
      startTime: T0.toISOString(),
      pauses,
      pomodoro,
      status: 'paused',
      now: at(40).getTime(),
    });
    expect(state).toEqual({ phase: 'work', phaseRemainingMs: 15 * 60_000, overtimeMs: 0, cycle: 1 });
  });

  it('shows the break countdown while paused on a break', () => {
    const pauses = [
      {
        pausedAt: at(25).toISOString(),
        resumedAt: null,
        reason: 'break' as const,
        breakEndsAt: at(30).toISOString(),
      },
    ];
    const state = pomodoroPhase({
      startTime: T0.toISOString(),
      pauses,
      pomodoro,
      status: 'paused',
      now: at(27).getTime(),
    });
    expect(state).toEqual({ phase: 'break', phaseRemainingMs: 3 * 60_000, overtimeMs: 0, cycle: 1 });
  });

  it('counts overtime after the break ends until resume', () => {
    const pauses = [
      {
        pausedAt: at(25).toISOString(),
        resumedAt: null,
        reason: 'break' as const,
        breakEndsAt: at(30).toISOString(),
      },
    ];
    const state = pomodoroPhase({
      startTime: T0.toISOString(),
      pauses,
      pomodoro,
      status: 'paused',
      now: at(33).getTime(),
    });
    expect(state).toEqual({ phase: 'overtime', phaseRemainingMs: 0, overtimeMs: 3 * 60_000, cycle: 1 });
  });

  it('starts a fresh work stretch after the break is resumed and increments the cycle', () => {
    const pauses = [
      {
        pausedAt: at(25).toISOString(),
        resumedAt: at(31).toISOString(),
        reason: 'break' as const,
        breakEndsAt: at(30).toISOString(),
      },
    ];
    const state = pomodoroPhase({
      startTime: T0.toISOString(),
      pauses,
      pomodoro,
      status: 'active',
      now: at(41).getTime(),
    });
    expect(state).toEqual({ phase: 'work', phaseRemainingMs: 15 * 60_000, overtimeMs: 0, cycle: 2 });
  });

  it('desktopPomodoro adds phaseTotalMs and counting', () => {
    const active = session({ pomodoro });
    const work = desktopPomodoro(active, pomodoro, 'active', at(5).getTime());
    expect(work.phaseTotalMs).toBe(25 * 60_000);
    expect(work.counting).toBe(true);

    const paused = session({
      status: 'paused',
      pomodoro,
      pauses: [{ pausedAt: at(5).toISOString(), resumedAt: null, reason: 'manual', breakEndsAt: null }],
    });
    const pausedState = desktopPomodoro(paused, pomodoro, 'paused', at(6).getTime());
    expect(pausedState.counting).toBe(false);

    const onBreak = session({
      status: 'paused',
      pomodoro,
      pauses: [{ pausedAt: at(25).toISOString(), resumedAt: null, reason: 'break', breakEndsAt: at(30).toISOString() }],
    });
    const breakState = desktopPomodoro(onBreak, pomodoro, 'paused', at(26).getTime());
    expect(breakState.phase).toBe('break');
    expect(breakState.phaseTotalMs).toBe(5 * 60_000);
    expect(breakState.counting).toBe(true);
  });

  it('recognises the three presets', () => {
    expect(isPomodoroPreset({ workMinutes: 25, breakMinutes: 5 })).toBe(true);
    expect(isPomodoroPreset({ workMinutes: 50, breakMinutes: 10 })).toBe(true);
    expect(isPomodoroPreset({ workMinutes: 90, breakMinutes: 15 })).toBe(true);
    expect(isPomodoroPreset({ workMinutes: 30, breakMinutes: 5 })).toBe(false);
  });
});

describe('session lifecycle', () => {
  it('creates an active session with the given pomodoro and planned duration', () => {
    const created = createFocusSession({
      blockId: newBlockId(),
      taskId: null,
      pomodoro: { workMinutes: 50, breakMinutes: 10 },
      plannedDurationMs: 60 * 60_000,
      now: T0,
    });
    expect(created.status).toBe('active');
    expect(created.startedAt).toBe(T0.toISOString());
    expect(created.pomodoro).toEqual({ workMinutes: 50, breakMinutes: 10 });
    expect(created.plannedDurationMs).toBe(60 * 60_000);
    expect(created.pauses).toEqual([]);
  });

  it('pauses and resumes, recording the pause window', () => {
    const active = session();
    const paused = pauseFocusSession(active, at(10));
    expect(paused.status).toBe('paused');
    expect(paused.pauses).toHaveLength(1);
    expect(paused.pauses[0]).toMatchObject({ pausedAt: at(10).toISOString(), resumedAt: null, reason: 'manual' });

    const resumed = resumeFocusSession(paused, at(15));
    expect(resumed.status).toBe('active');
    expect(resumed.pauses[0]?.resumedAt).toBe(at(15).toISOString());
    expect(focusedMsFromSession(resumed, at(20).getTime())).toBe(15 * 60_000);
  });

  it('ignores pause when not active and resume when not paused', () => {
    const paused = session({ status: 'paused' });
    expect(pauseFocusSession(paused, at(1))).toBe(paused);
    const active = session();
    expect(resumeFocusSession(active, at(1))).toBe(active);
  });

  it('auto-starts a break when the work stretch ends', () => {
    const active = session({ pomodoro: { workMinutes: 25, breakMinutes: 5 } });
    const before = applyAutoBreak(active, at(24, 59));
    expect(before.transition).toBeNull();

    const { session: onBreak, transition } = applyAutoBreak(active, at(25));
    expect(transition).toBe('break-started');
    expect(onBreak.status).toBe('paused');
    expect(onBreak.pauses).toHaveLength(1);
    expect(onBreak.pauses[0]).toMatchObject({
      pausedAt: at(25).toISOString(),
      resumedAt: null,
      reason: 'break',
      breakEndsAt: at(30).toISOString(),
    });

    const phase = pomodoroPhase({
      startTime: onBreak.startedAt,
      pauses: onBreak.pauses,
      pomodoro: { workMinutes: 25, breakMinutes: 5 },
      status: onBreak.status,
      now: at(26).getTime(),
    });
    expect(phase.phase).toBe('break');
    expect(phase.phaseRemainingMs).toBe(4 * 60_000);
  });

  it('anchors a delayed auto-break to the end of the work stretch', () => {
    const active = session({ pomodoro: { workMinutes: 25, breakMinutes: 5 } });
    const { session: onBreak, transition } = applyAutoBreak(active, at(40));
    expect(transition).toBe('break-started');
    expect(onBreak.pauses[0]).toMatchObject({
      pausedAt: at(25).toISOString(),
      resumedAt: null,
      reason: 'break',
      breakEndsAt: at(30).toISOString(),
    });
    const phase = pomodoroPhase({
      startTime: onBreak.startedAt,
      pauses: onBreak.pauses,
      pomodoro: { workMinutes: 25, breakMinutes: 5 },
      status: onBreak.status,
      now: at(40).getTime(),
    });
    expect(phase.phase).toBe('overtime');
    expect(phase.overtimeMs).toBe(10 * 60_000);
    expect(focusedMsFromSession(onBreak, at(40).getTime())).toBe(25 * 60_000);
  });

  it('does not auto-break without a pomodoro or when already paused', () => {
    expect(applyAutoBreak(session(), at(60)).transition).toBeNull();
    const paused = session({ status: 'paused', pomodoro: { workMinutes: 25, breakMinutes: 5 } });
    expect(applyAutoBreak(paused, at(60)).transition).toBeNull();
  });

  it('reports the break chime key once the break has ended', () => {
    const onBreak = session({
      status: 'paused',
      pomodoro: { workMinutes: 25, breakMinutes: 5 },
      pauses: [{ pausedAt: at(25).toISOString(), resumedAt: null, reason: 'break', breakEndsAt: at(30).toISOString() }],
    });
    expect(breakChimeKey(onBreak, at(29).getTime())).toBeNull();
    expect(breakChimeKey(onBreak, at(30).getTime())).toBe(at(25).toISOString());
    expect(breakChimeKey(session(), at(30).getTime())).toBeNull();
  });

  it('resumes from a break and starts a new work stretch', () => {
    const onBreak = session({
      status: 'paused',
      pomodoro: { workMinutes: 25, breakMinutes: 5 },
      pauses: [{ pausedAt: at(25).toISOString(), resumedAt: null, reason: 'break', breakEndsAt: at(30).toISOString() }],
    });
    const resumed = resumeFocusSession(onBreak, at(32));
    expect(resumed.status).toBe('active');
    const phase = pomodoroPhase({
      startTime: resumed.startedAt,
      pauses: resumed.pauses,
      pomodoro: { workMinutes: 25, breakMinutes: 5 },
      status: resumed.status,
      now: at(37).getTime(),
    });
    expect(phase.phase).toBe('work');
    expect(phase.phaseRemainingMs).toBe(20 * 60_000);
    expect(phase.cycle).toBe(2);
  });
});

describe('focus quality', () => {
  it('maps scores to the four copy bands', () => {
    expect(focusQualityBand(90)).toBe('locked-in');
    expect(focusQualityCopy(90)).toBe('Locked in. Great session');
    expect(focusQualityCopy(89)).toBe('Solid focus with a few distractions');
    expect(focusQualityCopy(70)).toBe('Solid focus with a few distractions');
    expect(focusQualityCopy(69)).toBe('In and out of focus');
    expect(focusQualityCopy(50)).toBe('In and out of focus');
    expect(focusQualityCopy(49)).toBe('Tough one. The distractions won today');
    expect(focusQualityCopy(0)).toBe('Tough one. The distractions won today');
  });

  it('computes quality from focused, planned and paused time', () => {
    expect(computeFocusQuality({ focusedMs: 25 * 60_000, plannedMs: 25 * 60_000, pausedMs: 0 })).toBe(100);
    expect(computeFocusQuality({ focusedMs: 50 * 60_000, plannedMs: 60 * 60_000, pausedMs: 0 })).toBe(83);
    expect(computeFocusQuality({ focusedMs: 25 * 60_000, plannedMs: 25 * 60_000, pausedMs: 5 * 60_000 })).toBe(83);
    expect(computeFocusQuality({ focusedMs: 30 * 60_000, plannedMs: 25 * 60_000, pausedMs: 0 })).toBe(100);
    expect(computeFocusQuality({ focusedMs: 20 * 60_000, plannedMs: null, pausedMs: 5 * 60_000 })).toBe(80);
    expect(computeFocusQuality({ focusedMs: 0, plannedMs: 60 * 60_000, pausedMs: 0 })).toBe(0);
  });

  it('excludes scheduled break pauses from focus quality and distraction time', () => {
    const onBreak = session({
      status: 'paused',
      plannedDurationMs: 25 * 60_000,
      pomodoro: { workMinutes: 25, breakMinutes: 5 },
      pauses: [{ pausedAt: at(25).toISOString(), resumedAt: null, reason: 'break', breakEndsAt: at(30).toISOString() }],
    });
    expect(distractionPausedMs(onBreak, at(30).getTime())).toBe(0);
    const { session: ended } = finishFocusSession(onBreak, { now: at(30) });
    expect(ended.actualFocusDurationMs).toBe(25 * 60_000);
    expect(ended.focusQuality).toBe(100);
    expect(sessionFocusQuality(ended)).toBe(100);

    const manual = session({
      status: 'paused',
      plannedDurationMs: 25 * 60_000,
      pauses: [{ pausedAt: at(25).toISOString(), resumedAt: null, reason: 'manual', breakEndsAt: null }],
    });
    expect(distractionPausedMs(manual, at(30).getTime())).toBe(5 * 60_000);
    expect(finishFocusSession(manual, { now: at(30) }).session.focusQuality).toBe(83);
  });

  it('falls back to computing quality for sessions without a stored score', () => {
    const ended = session({
      status: 'ended',
      startedAt: T0.toISOString(),
      endedAt: at(50).toISOString(),
      plannedDurationMs: 60 * 60_000,
      actualFocusDurationMs: 50 * 60_000,
    });
    expect(sessionFocusQuality(ended)).toBe(83);
    const scored = session({ status: 'ended', focusQuality: 95 });
    expect(sessionFocusQuality(scored)).toBe(95);
  });
});

describe('finishFocusSession', () => {
  it('records actual focus time, quality and label, and marks the block done', () => {
    const active = session({ plannedDurationMs: 60 * 60_000 });
    const target = block();
    const { session: ended, block: updated } = finishFocusSession(active, {
      now: at(50),
      label: 'Deep work',
      block: target,
      updateBlockTimes: true,
    });
    expect(ended.status).toBe('ended');
    expect(ended.endedAt).toBe(at(50).toISOString());
    expect(ended.actualFocusDurationMs).toBe(50 * 60_000);
    expect(ended.focusQuality).toBe(83);
    expect(ended.label).toBe('Deep work');
    expect(updated?.isCompleted).toBe(true);
    expect(updated?.startTime).toBe(T0.toISOString());
    expect(updated?.endTime).toBe(at(50).toISOString());
  });

  it('closes an open pause when finishing', () => {
    const paused = session({
      status: 'paused',
      pauses: [{ pausedAt: at(10).toISOString(), resumedAt: null, reason: 'manual', breakEndsAt: null }],
    });
    const { session: ended } = finishFocusSession(paused, { now: at(20) });
    expect(ended.pauses[0]?.resumedAt).toBe(at(20).toISOString());
    expect(ended.actualFocusDurationMs).toBe(10 * 60_000);
  });

  it('keeps block times when updateBlockTimes is off', () => {
    const active = session();
    const target = block();
    const { block: updated } = finishFocusSession(active, { now: at(30), block: target, updateBlockTimes: false });
    expect(updated?.isCompleted).toBe(true);
    expect(updated?.startTime).toBe(target.startTime);
    expect(updated?.endTime).toBe(target.endTime);
  });

  it('is idempotent for an already ended session', () => {
    const ended = session({ status: 'ended', endedAt: at(10).toISOString(), actualFocusDurationMs: 10 * 60_000 });
    const result = finishFocusSession(ended, { now: at(20) });
    expect(result.session).toBe(ended);
  });

  it('updateBlockTimesForSession moves the block to the actual focus window', () => {
    const target = block({ startTime: '2026-12-26T13:00:00.000Z', endTime: '2026-12-26T14:30:00.000Z' });
    const moved = updateBlockTimesForSession(target, {
      startedAt: '2026-12-26T13:05:00.000Z',
      actualFocusDurationMs: 50 * 60_000,
    });
    expect(moved.startTime).toBe('2026-12-26T13:05:00.000Z');
    expect(moved.endTime).toBe('2026-12-26T13:55:00.000Z');
    expect(updateBlockTimesForSession(target, { startedAt: T0.toISOString(), actualFocusDurationMs: 0 })).toBe(target);
  });
});

describe('focusHistory', () => {
  it('summarises today and the last seven days', () => {
    const sessions: FocusSession[] = [
      session({
        status: 'ended',
        startedAt: '2026-12-26T09:00:00.000Z',
        endedAt: '2026-12-26T09:50:00.000Z',
        actualFocusDurationMs: 50 * 60_000,
        focusQuality: 80,
      }),
      session({
        status: 'ended',
        startedAt: '2026-12-26T11:00:00.000Z',
        endedAt: '2026-12-26T11:25:00.000Z',
        actualFocusDurationMs: 25 * 60_000,
        focusQuality: 100,
      }),
      session({
        status: 'ended',
        startedAt: '2026-12-24T11:00:00.000Z',
        endedAt: '2026-12-24T11:30:00.000Z',
        actualFocusDurationMs: 30 * 60_000,
        focusQuality: 60,
      }),
      session({ status: 'active', startedAt: '2026-12-26T12:00:00.000Z' }),
    ];
    const history = focusHistory(sessions, '2026-12-26', 7);
    expect(history.todayMs).toBe(75 * 60_000);
    expect(history.todaySessions).toBe(2);
    expect(history.totalMs).toBe(105 * 60_000);
    expect(history.totalSessions).toBe(3);
    expect(history.averageQuality).toBe(80);
    expect(history.days).toHaveLength(7);
    expect(history.days[6]).toEqual({ dateKey: '2026-12-26', focusedMs: 75 * 60_000, sessions: 2 });
    expect(history.days[4]).toEqual({ dateKey: '2026-12-24', focusedMs: 30 * 60_000, sessions: 1 });
    expect(history.days[0]).toEqual({ dateKey: '2026-12-20', focusedMs: 0, sessions: 0 });
  });
});
