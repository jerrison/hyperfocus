import { describe, expect, it } from 'vitest';
import {
  buildDesktopSnapshot,
  buildTrayMenuTemplate,
  clampReminderSize,
  clampSpotlightHeight,
  clampSpotlightWidth,
  clampWidgetWidth,
  COMPACT_HEIGHT,
  defaultShortcuts,
  defaultWidgetPosition,
  displayedElapsedMs,
  fitOnScreen,
  isPointInHoverZone,
  registerShortcuts,
  REMINDER_MARGIN,
  REMINDER_TIMER_GAP,
  reminderWindowPosition,
  resumeLabel,
  SPOTLIGHT_MAX_HEIGHT_RATIO,
  SPOTLIGHT_TOP_RATIO,
  SPOTLIGHT_WIDTH,
  spotlightMaxHeight,
  spotlightPosition,
  trayClock,
  trayTitle,
  trayTooltip,
  truncateTrayTitle,
  WIDGET_BUBBLE_SIZE,
  WIDGET_CARD_INSET,
  WIDGET_MAX_WIDTH,
  WIDGET_MIN_WIDTH,
  type DesktopSnapshot,
  type TrayMenuState,
} from './desktop';
import {
  blockSchema,
  focusSessionSchema,
  goalSchema,
  subtaskSchema,
  taskSchema,
  type Block,
  type FocusSession,
  type Goal,
  type Subtask,
  type Task,
} from './domain';
import { newBlockId, newFocusSessionId, newGoalId, newSubtaskId, newTaskId } from './ids';

const NOW = new Date('2026-12-26T10:00:00.000Z');
const at = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000).toISOString();

function goal(overrides: Partial<Goal> = {}): Goal {
  return goalSchema.parse({
    id: newGoalId(),
    name: 'Research',
    kind: 'season',
    color: 'blue',
    icon: 'code',
    archived: false,
    order: 0,
    createdAt: NOW.toISOString(),
    ...overrides,
  });
}

function task(overrides: Partial<Task> = {}): Task {
  return taskSchema.parse({
    id: newTaskId(),
    title: 'Task',
    notes: '',
    goalId: null,
    estimatedMinutes: null,
    deadline: null,
    plannedFor: null,
    plannedOrder: null,
    isHabit: false,
    recurrence: null,
    completedAt: null,
    order: 0,
    createdAt: NOW.toISOString(),
    ...overrides,
  });
}

function block(overrides: Partial<Block> = {}): Block {
  return blockSchema.parse({
    id: newBlockId(),
    title: 'Block',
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

function subtask(taskId: Task['id'], title: string, order: number, overrides: Partial<Subtask> = {}): Subtask {
  return subtaskSchema.parse({
    id: newSubtaskId(),
    taskId,
    title,
    completedAt: null,
    blockId: null,
    order,
    ...overrides,
  });
}

function session(overrides: Partial<FocusSession> = {}): FocusSession {
  return focusSessionSchema.parse({
    id: newFocusSessionId(),
    blockId: null,
    taskId: null,
    status: 'active',
    startedAt: NOW.toISOString(),
    plannedDurationMs: null,
    pauses: [],
    endedAt: null,
    actualFocusDurationMs: null,
    ...overrides,
  });
}

const baseInput = {
  theme: 'light' as const,
  music: { isPlaying: false, station: null, track: null, volume: 30 },
  nowMs: NOW.getTime(),
};

describe('buildDesktopSnapshot', () => {
  it('returns an idle snapshot with remaining blocks and planned tasks for today', () => {
    const research = goal();
    const activeTask = task({ title: 'Active task', plannedFor: '2026-12-26' });
    const planned = task({ title: 'Planned task', goalId: research.id, plannedFor: '2026-12-26', plannedOrder: 1 });
    const scheduled = task({ title: 'Scheduled task', plannedFor: '2026-12-26', plannedOrder: 0 });
    const completed = task({ title: 'Done task', plannedFor: '2026-12-26', completedAt: at(-30) });
    const blocks = [
      block({ title: 'Scheduled task', taskId: scheduled.id, startTime: at(60), endTime: at(120) }),
      block({ title: 'Done block', isCompleted: true, startTime: at(60), endTime: at(120) }),
      block({ title: 'All day', isAllDay: true, startTime: '2026-12-26T00:00:00.000Z', endTime: '2026-12-27T00:00:00.000Z' }),
      block({ title: 'Protected', type: 'protected', startTime: at(60), endTime: at(120) }),
      block({ title: 'Tomorrow', startTime: '2026-12-27T10:00:00.000Z', endTime: '2026-12-27T11:00:00.000Z' }),
    ];
    const snapshot = buildDesktopSnapshot({
      ...baseInput,
      session: null,
      blocks,
      tasks: [activeTask, planned, scheduled, completed],
      subtasks: [],
      goals: [research],
    });
    expect(snapshot.status).toBe('idle');
    expect(snapshot.currentTask).toBeNull();
    expect(snapshot.remainingBlocks.map((item) => item.taskTitle)).toEqual(['Scheduled task']);
    expect(snapshot.remainingBlocks[0]?.kind).toBe('task');
    expect(snapshot.plannedTasks.map((item) => item.taskTitle)).toEqual(['Planned task', 'Active task']);
    expect(snapshot.plannedTasks[0]?.goalColor).toBe('blue');
    expect(snapshot.summary).toBeNull();
  });

  it('keeps a habit planned for today after it was completed yesterday', () => {
    const habit = task({
      title: 'Meditate',
      isHabit: true,
      recurrence: 'FREQ=DAILY',
      plannedFor: '2026-12-26',
      completedAt: '2026-12-25T08:00:00.000Z',
    });
    const doneToday = task({
      title: 'Done habit',
      isHabit: true,
      recurrence: 'FREQ=DAILY',
      plannedFor: '2026-12-26',
      completedAt: at(-30),
    });
    const snapshot = buildDesktopSnapshot({
      ...baseInput,
      session: null,
      blocks: [],
      tasks: [habit, doneToday],
      subtasks: [],
      goals: [],
    });
    expect(snapshot.plannedTasks.map((item) => item.taskTitle)).toEqual(['Meditate']);
  });

  it('falls back to the block task when the summary session task was deleted', () => {
    const blockTask = task({ title: 'Block task' });
    const summaryBlock = block({ title: 'Block task', taskId: blockTask.id });
    const ended = session({
      status: 'ended',
      blockId: summaryBlock.id,
      taskId: newTaskId(),
      startedAt: at(-30),
      endedAt: at(0),
      actualFocusDurationMs: 30 * 60_000,
      focusQuality: 100,
    });
    const snapshot = buildDesktopSnapshot({
      ...baseInput,
      session: null,
      summarySession: ended,
      blocks: [summaryBlock],
      tasks: [blockTask],
      subtasks: [],
      goals: [],
    });
    expect(snapshot.summary?.taskId).toBe(blockTask.id);
    expect(snapshot.summary?.taskTitle).toBe('Block task');
    expect(snapshot.summary?.finishable).toBe(true);
  });

  it('does not show a summary while a session is active', () => {
    const activeBlock = block({ startTime: at(-10), endTime: at(50) });
    const active = session({ blockId: activeBlock.id, startedAt: at(-10) });
    const ended = session({
      status: 'ended',
      startedAt: at(-60),
      endedAt: at(-30),
      actualFocusDurationMs: 30 * 60_000,
      focusQuality: 100,
    });
    const snapshot = buildDesktopSnapshot({
      ...baseInput,
      session: active,
      summarySession: ended,
      blocks: [activeBlock],
      tasks: [],
      subtasks: [],
      goals: [],
    });
    expect(snapshot.summary).toBeNull();
    expect(snapshot.summaryOwner).toBeNull();
  });

  it('reports distraction pause time separately from break pauses', () => {
    const active = session({
      startedAt: at(-30),
      pomodoro: { workMinutes: 25, breakMinutes: 5 },
      pauses: [
        { pausedAt: at(-20), resumedAt: at(-15), reason: 'manual', breakEndsAt: null },
        { pausedAt: at(-5), resumedAt: null, reason: 'break', breakEndsAt: at(0) },
      ],
    });
    const snapshot = buildDesktopSnapshot({
      ...baseInput,
      session: active,
      blocks: [],
      tasks: [],
      subtasks: [],
      goals: [],
    });
    expect(snapshot.pausedMs).toBe(10 * 60_000);
    expect(snapshot.distractionPausedMs).toBe(5 * 60_000);
    expect(snapshot.sessionStartedAt).toBe(at(-30));
  });

  it('excludes break pauses from the summary paused breakdown', () => {
    const ended = session({
      status: 'ended',
      startedAt: at(-30),
      endedAt: at(0),
      actualFocusDurationMs: 25 * 60_000,
      pauses: [
        { pausedAt: at(-20), resumedAt: at(-15), reason: 'manual', breakEndsAt: null },
        { pausedAt: at(-5), resumedAt: at(-1), reason: 'break', breakEndsAt: at(0) },
      ],
    });
    const snapshot = buildDesktopSnapshot({
      ...baseInput,
      session: null,
      summarySession: ended,
      blocks: [],
      tasks: [],
      subtasks: [],
      goals: [],
    });
    expect(snapshot.summary?.pausedMs).toBe(5 * 60_000);
  });

  it('describes an active session with task, subtasks, schedule and pomodoro', () => {
    const research = goal();
    const activeTask = task({ title: 'Deep work', notes: 'Notes', goalId: research.id });
    const activeBlock = block({
      title: 'Deep work block',
      taskId: activeTask.id,
      goalId: research.id,
      startTime: at(-10),
      endTime: at(50),
    });
    const otherBlock = block({ title: 'Other block', taskId: activeTask.id, startTime: at(120), endTime: at(180) });
    const subtasks = [
      subtask(activeTask.id, 'First', 0),
      subtask(activeTask.id, 'Second', 1, { completedAt: at(-5) }),
      subtask(activeTask.id, 'Block scoped', 2, { blockId: activeBlock.id }),
      subtask(activeTask.id, 'Other block scoped', 3, { blockId: otherBlock.id }),
    ];
    const active = session({
      blockId: activeBlock.id,
      taskId: activeTask.id,
      startedAt: at(-10),
      pomodoro: { workMinutes: 25, breakMinutes: 5 },
    });
    const snapshot = buildDesktopSnapshot({
      ...baseInput,
      session: active,
      blocks: [activeBlock, otherBlock],
      tasks: [activeTask],
      subtasks,
      goals: [research],
    });
    expect(snapshot.status).toBe('active');
    expect(snapshot.elapsedMs).toBe(10 * 60_000);
    expect(snapshot.currentTask).toMatchObject({
      id: activeTask.id,
      blockId: activeBlock.id,
      title: 'Deep work',
      goalColor: 'blue',
      notes: 'Notes',
      hasOtherOpenBlocks: true,
      finishable: true,
    });
    expect(snapshot.currentTask?.subtasks.map((item) => item.title)).toEqual(['First', 'Second', 'Block scoped']);
    expect(snapshot.currentTask?.subtasks[1]?.done).toBe(true);
    expect(snapshot.plannedMs).toBe(60 * 60_000);
    expect(snapshot.scheduleStartMs).toBe(new Date(at(-10)).getTime());
    expect(snapshot.scheduleEndMs).toBe(new Date(at(50)).getTime());
    expect(snapshot.startedOverTime).toBe(false);
    expect(snapshot.pomodoro).toMatchObject({ phase: 'work', phaseRemainingMs: 15 * 60_000, counting: true });
    expect(snapshot.remainingBlocks.map((item) => item.taskTitle)).toEqual(['Other block']);
    expect(snapshot.blockEnded).toBe(false);
  });

  it('flags blockEnded after the block end unless the session started over time or was dismissed', () => {
    const activeBlock = block({ startTime: at(-90), endTime: at(-30) });
    const active = session({ blockId: activeBlock.id, startedAt: at(-120) });
    const afterEnd = buildDesktopSnapshot({
      ...baseInput,
      session: active,
      blocks: [activeBlock],
      tasks: [],
      subtasks: [],
      goals: [],
    });
    expect(afterEnd.blockEnded).toBe(true);

    const dismissed = buildDesktopSnapshot({
      ...baseInput,
      session: { ...active, blockEndDismissed: true },
      blocks: [activeBlock],
      tasks: [],
      subtasks: [],
      goals: [],
    });
    expect(dismissed.blockEnded).toBe(false);

    const startedLate = session({ blockId: activeBlock.id, startedAt: at(-10) });
    const overTime = buildDesktopSnapshot({
      ...baseInput,
      session: startedLate,
      blocks: [activeBlock],
      tasks: [],
      subtasks: [],
      goals: [],
    });
    expect(overTime.startedOverTime).toBe(true);
    expect(overTime.blockEnded).toBe(false);
  });

  it('uses the focused occurrence times for recurring block end prompts', () => {
    const series = block({
      title: 'Daily standup',
      recurrence: 'FREQ=DAILY',
      startTime: new Date(2026, 11, 26, 10, 0, 0).toISOString(),
      endTime: new Date(2026, 11, 26, 11, 0, 0).toISOString(),
    });
    const active = session({
      blockId: series.id,
      startedAt: new Date(2026, 11, 27, 10, 5, 0).toISOString(),
      occurrenceDate: '2026-12-27',
    });
    const during = buildDesktopSnapshot({
      ...baseInput,
      nowMs: new Date(2026, 11, 27, 10, 30, 0).getTime(),
      session: active,
      blocks: [series],
      tasks: [],
      subtasks: [],
      goals: [],
    });
    expect(during.scheduleEndMs).toBe(new Date(2026, 11, 27, 11, 0, 0).getTime());
    expect(during.startedOverTime).toBe(false);
    expect(during.blockEnded).toBe(false);
    const after = buildDesktopSnapshot({
      ...baseInput,
      nowMs: new Date(2026, 11, 27, 11, 1, 0).getTime(),
      session: active,
      blocks: [series],
      tasks: [],
      subtasks: [],
      goals: [],
    });
    expect(after.blockEnded).toBe(true);
  });

  it('supports a block without a task and a task without a block', () => {
    const blockOnly = block({ title: 'Event block', type: 'event', notes: 'Bring notes' });
    const blockSnapshot = buildDesktopSnapshot({
      ...baseInput,
      session: session({ blockId: blockOnly.id }),
      blocks: [blockOnly],
      tasks: [],
      subtasks: [],
      goals: [],
    });
    expect(blockSnapshot.currentTask).toMatchObject({
      id: '',
      blockId: blockOnly.id,
      title: 'Event block',
      notes: 'Bring notes',
      finishable: false,
    });

    const taskOnly = task({ title: 'Task only', estimatedMinutes: 45, goalId: goal().id });
    const taskSnapshot = buildDesktopSnapshot({
      ...baseInput,
      session: session({ taskId: taskOnly.id }),
      blocks: [],
      tasks: [taskOnly],
      subtasks: [],
      goals: [],
    });
    expect(taskSnapshot.currentTask?.title).toBe('Task only');
    expect(taskSnapshot.plannedMs).toBe(45 * 60_000);
  });

  it('builds the session summary for an ended, undismissed session', () => {
    const activeTask = task({ title: 'Deep work' });
    const ended = session({
      status: 'ended',
      taskId: activeTask.id,
      startedAt: at(-50),
      endedAt: at(0),
      plannedDurationMs: 60 * 60_000,
      actualFocusDurationMs: 50 * 60_000,
      focusQuality: 83,
      label: 'Deep work',
    });
    const snapshot = buildDesktopSnapshot({
      ...baseInput,
      session: null,
      summarySession: ended,
      blocks: [],
      tasks: [activeTask],
      subtasks: [],
      goals: [],
    });
    expect(snapshot.summary).toMatchObject({
      sessionId: ended.id,
      label: 'Deep work',
      focusedMs: 50 * 60_000,
      quality: 83,
      qualityCopy: 'Solid focus with a few distractions',
      taskId: activeTask.id,
      taskTitle: 'Deep work',
      finishable: true,
      taskFinished: null,
      energyRating: null,
      assessment: null,
    });

    const dismissed = buildDesktopSnapshot({
      ...baseInput,
      session: null,
      summarySession: { ...ended, summaryDismissedAt: at(0) },
      blocks: [],
      tasks: [activeTask],
      subtasks: [],
      goals: [],
    });
    expect(dismissed.summary).toBeNull();
  });
});

describe('tray title, clock and tooltip', () => {
  const activeSnapshot = (overrides: Partial<DesktopSnapshot> = {}): DesktopSnapshot => ({
    status: 'active',
    theme: 'light',
    elapsedMs: 65_000,
    pausedMs: 0,
    distractionPausedMs: 0,
    sessionStartedAt: NOW.toISOString(),
    pomodoro: null,
    plannedMs: null,
    scheduleStartMs: null,
    scheduleEndMs: null,
    startedOverTime: false,
    currentTask: {
      id: '',
      blockId: null,
      title: 'Configuring GitHub Copilot and Stripe tax settings',
      goalColor: null,
      notes: '',
      subtasks: [],
      hasOtherOpenBlocks: false,
      finishable: false,
    },
    remainingBlocks: [],
    plannedTasks: [],
    music: { isPlaying: false, station: null, track: null, volume: 30 },
    sessionId: null,
    blockEnded: false,
    summary: null,
    summaryOwner: null,
    widgetVisible: false,
    ...overrides,
  });

  it('ticks elapsed time while active and freezes while paused', () => {
    const snapshot = activeSnapshot();
    expect(displayedElapsedMs(snapshot, NOW.getTime() + 5_000, NOW.getTime())).toBe(70_000);
    expect(displayedElapsedMs({ ...snapshot, status: 'paused' }, NOW.getTime() + 5_000, NOW.getTime())).toBe(65_000);
    expect(trayClock(snapshot, NOW.getTime() + 5_000, NOW.getTime())).toBe('01:10');
  });

  it('shows pomodoro remaining time and overtime', () => {
    const work = activeSnapshot({
      pomodoro: { phase: 'work', phaseRemainingMs: 15 * 60_000, overtimeMs: 0, cycle: 1, phaseTotalMs: 25 * 60_000, counting: true },
    });
    expect(trayClock(work, NOW.getTime() + 1_000, NOW.getTime())).toBe('14:59');
    const pausedWork = activeSnapshot({
      status: 'paused',
      pomodoro: { phase: 'work', phaseRemainingMs: 15 * 60_000, overtimeMs: 0, cycle: 1, phaseTotalMs: 25 * 60_000, counting: false },
    });
    expect(trayClock(pausedWork, NOW.getTime() + 5_000, NOW.getTime())).toBe('15:00');
    const overtime = activeSnapshot({
      status: 'paused',
      pomodoro: { phase: 'overtime', phaseRemainingMs: 0, overtimeMs: 60_000, cycle: 1, phaseTotalMs: 5 * 60_000, counting: true },
    });
    expect(trayClock(overtime, NOW.getTime() + 2_000, NOW.getTime())).toBe('+01:02');
  });

  it('formats the macOS tray title with a leading space and a 22 character task cap', () => {
    const snapshot = activeSnapshot();
    expect(trayTitle(snapshot, NOW.getTime(), NOW.getTime())).toBe(' 01:05 · Configuring GitHub Co…');
    expect(truncateTrayTitle('short')).toBe('short');
    expect(truncateTrayTitle('1234567890123456789012')).toBe('1234567890123456789012');
    expect(truncateTrayTitle('12345678901234567890123')).toBe('123456789012345678901…');
    const noTask = activeSnapshot({ currentTask: null });
    expect(trayTitle(noTask, NOW.getTime(), NOW.getTime())).toBe(' 01:05');
    const idle = activeSnapshot({ status: 'idle', currentTask: null });
    expect(trayTitle(idle, NOW.getTime(), NOW.getTime())).toBe('');
    expect(trayTooltip(idle, NOW.getTime(), NOW.getTime())).toBe('Superfocus');
    expect(trayTooltip(snapshot, NOW.getTime(), NOW.getTime())).toBe(
      'Configuring GitHub Copilot and Stripe tax settings · 01:05',
    );
  });

  it('labels the resume action from the pomodoro phase', () => {
    expect(resumeLabel(activeSnapshot())).toBe('Resume');
    expect(
      resumeLabel(
        activeSnapshot({
          status: 'paused',
          pomodoro: { phase: 'break', phaseRemainingMs: 60_000, overtimeMs: 0, cycle: 1, phaseTotalMs: 300_000, counting: true },
        }),
      ),
    ).toBe('Skip break');
    expect(
      resumeLabel(
        activeSnapshot({
          status: 'paused',
          pomodoro: { phase: 'overtime', phaseRemainingMs: 0, overtimeMs: 60_000, cycle: 1, phaseTotalMs: 300_000, counting: true },
        }),
      ),
    ).toBe('Back to focus');
  });
});

describe('buildTrayMenuTemplate', () => {
  const state: TrayMenuState = {
    pomodoro: { enabled: false, workMinutes: 25, breakMinutes: 5 },
    blockReminders: true,
    autoShowWidget: true,
    widgetMini: true,
    widgetVisible: false,
    appName: 'Superfocus Clone',
    version: '0.0.0',
    isMac: true,
  };
  const idleSnapshot: DesktopSnapshot = {
    status: 'idle',
    theme: 'light',
    elapsedMs: 0,
    pausedMs: 0,
    distractionPausedMs: 0,
    sessionStartedAt: null,
    pomodoro: null,
    plannedMs: null,
    scheduleStartMs: null,
    scheduleEndMs: null,
    startedOverTime: false,
    currentTask: null,
    remainingBlocks: [
      {
        blockId: newBlockId(),
        taskId: null,
        taskTitle: 'Deep work',
        goalColor: null,
        startMs: 0,
        endMs: 1,
        kind: 'task',
        occurrenceDate: '2026-12-26',
      },
    ],
    plannedTasks: [{ taskId: newTaskId(), taskTitle: 'Plan the week', goalColor: null }],
    music: { isPlaying: false, station: null, track: null, volume: 30 },
    sessionId: null,
    blockEnded: false,
    summary: null,
    summaryOwner: null,
    widgetVisible: false,
  };

  it('offers Focus on…, Add task, reminders, pomodoro, widget and quit when idle', () => {
    const menu = buildTrayMenuTemplate(idleSnapshot, state);
    const ids = menu.map((item) =>
      item.type === 'separator' ? '---' : item.type === 'label' ? 'label' : item.id,
    );
    expect(ids).toEqual([
      'focus-on',
      '---',
      'add-task',
      '---',
      'block-reminders',
      'pomodoro',
      'auto-show',
      'widget-mini',
      'toggle-widget',
      '---',
      'open-main',
      '---',
      'label',
      '---',
      'quit',
    ]);
    const focusOn = menu.find((item) => item.type === 'submenu' && item.id === 'focus-on');
    expect(focusOn && focusOn.type === 'submenu' ? focusOn.items.map((item) => (item.type === 'item' ? item.label : '')) : []).toEqual([
      'Deep work',
      'Plan the week',
    ]);
    const addTask = menu.find((item) => item.type === 'item' && item.id === 'add-task');
    expect(addTask).toMatchObject({ accelerator: 'CommandOrControl+Shift+A', command: { type: 'openSpotlight', mode: 'task' } });
    const toggle = menu.find((item) => item.type === 'item' && item.id === 'toggle-widget');
    expect(toggle).toMatchObject({ label: 'Show floating timer for this session', accelerator: 'CommandOrControl+Shift+F' });
    const version = menu.find((item) => item.type === 'label' && item.label.includes('v0.0.0'));
    expect(version).toBeTruthy();
  });

  it('offers Pause and Finish while active, and Skip break / Back to focus while paused', () => {
    const active: DesktopSnapshot = {
      ...idleSnapshot,
      status: 'active',
      currentTask: {
        id: '',
        blockId: null,
        title: 'Plan the week',
        goalColor: null,
        notes: '',
        subtasks: [],
        hasOtherOpenBlocks: false,
        finishable: true,
      },
    };
    const activeMenu = buildTrayMenuTemplate(active, state);
    expect(activeMenu[0]).toEqual({ type: 'label', label: 'Plan the week', enabled: false });
    expect(activeMenu[1]).toMatchObject({ id: 'pause', label: 'Pause', command: { type: 'pause' } });
    expect(activeMenu[2]).toMatchObject({ id: 'finish', label: 'Finish', command: { type: 'finish', origin: 'tray' } });
    expect(activeMenu.some((item) => item.type === 'submenu' && item.id === 'focus-on')).toBe(false);

    const onBreak: DesktopSnapshot = {
      ...active,
      status: 'paused',
      pomodoro: { phase: 'break', phaseRemainingMs: 60_000, overtimeMs: 0, cycle: 1, phaseTotalMs: 300_000, counting: true },
    };
    const breakMenu = buildTrayMenuTemplate(onBreak, state);
    expect(breakMenu[1]).toMatchObject({ id: 'resume', label: 'Skip break', command: { type: 'resume' } });
    const overtimeMenu = buildTrayMenuTemplate(
      { ...onBreak, pomodoro: { ...onBreak.pomodoro!, phase: 'overtime', overtimeMs: 60_000 } },
      state,
    );
    expect(overtimeMenu[1]).toMatchObject({ label: 'Back to focus' });
  });

  it('lists Off, the three presets and a custom preset in the Pomodoro submenu', () => {
    const menu = buildTrayMenuTemplate(idleSnapshot, {
      ...state,
      pomodoro: { enabled: true, workMinutes: 40, breakMinutes: 8 },
    });
    const pomodoro = menu.find((item) => item.type === 'submenu' && item.id === 'pomodoro');
    if (!pomodoro || pomodoro.type !== 'submenu') throw new Error('missing pomodoro submenu');
    expect(pomodoro.items.map((item) => (item.type === 'radio' ? item.label : ''))).toEqual([
      'Off',
      '25 / 5',
      '50 / 10',
      '90 / 15',
      '40 / 8',
    ]);
    expect(pomodoro.items[4]).toMatchObject({ checked: true });
    expect(pomodoro.items[1]).toMatchObject({ checked: false, command: { type: 'setPomodoro', pref: { enabled: true, workMinutes: 25, breakMinutes: 5 } } });
  });
});

describe('window geometry', () => {
  it('clamps the floating timer width between 320 and 600', () => {
    expect(WIDGET_MIN_WIDTH).toBe(320);
    expect(WIDGET_MAX_WIDTH).toBe(600);
    expect(clampWidgetWidth(100)).toBe(320);
    expect(clampWidgetWidth(420)).toBe(420);
    expect(clampWidgetWidth(900)).toBe(600);
    expect(clampWidgetWidth(250, 360)).toBe(360);
    expect(clampWidgetWidth(250, 100)).toBe(320);
  });

  it('places the floating timer top-right by default and fits it on screen', () => {
    const workArea = { x: 0, y: 25, width: 1440, height: 875 };
    expect(defaultWidgetPosition(workArea, 360)).toEqual({ x: 1056, y: 49 });
    expect(fitOnScreen({ x: -50, y: 900, width: 360, height: 96 }, workArea)).toEqual({ x: 0, y: 804, roomBelow: 0 });
    expect(fitOnScreen({ x: 2000, y: 0, width: 360, height: 96 }, workArea)).toEqual({ x: 1080, y: 25, roomBelow: 779 });
  });

  it('uses the 68 px bubble zone with an 8 px margin until hovered', () => {
    const bounds = { x: 100, y: 100, width: 360, height: 96 };
    const bubbleCenter = { x: bounds.x + WIDGET_CARD_INSET + WIDGET_BUBBLE_SIZE / 2, y: bounds.y + WIDGET_CARD_INSET + WIDGET_BUBBLE_SIZE / 2 };
    expect(isPointInHoverZone(bubbleCenter, bounds, false)).toBe(true);
    expect(isPointInHoverZone({ x: bounds.x + 300, y: bounds.y + 50 }, bounds, false)).toBe(false);
    expect(isPointInHoverZone({ x: bounds.x + 300, y: bounds.y + 50 }, bounds, true)).toBe(true);
    expect(isPointInHoverZone({ x: bounds.x + WIDGET_CARD_INSET - 9, y: bubbleCenter.y }, bounds, false)).toBe(false);
    expect(isPointInHoverZone({ x: bounds.x + WIDGET_CARD_INSET - 8, y: bubbleCenter.y }, bounds, false)).toBe(true);
  });

  it('places the reminder top-right and below the floating timer when they overlap', () => {
    const workArea = { x: 0, y: 25, width: 1440, height: 875 };
    const size = { width: 380, height: 120 };
    expect(reminderWindowPosition(workArea, size, null)).toEqual({ x: 1440 - 380 - REMINDER_MARGIN, y: 25 + REMINDER_MARGIN });
    const timer = { x: 1056, y: 49, width: 360, height: 96 };
    expect(reminderWindowPosition(workArea, size, timer)).toEqual({
      x: 1440 - 380 - REMINDER_MARGIN,
      y: timer.y + timer.height + REMINDER_TIMER_GAP,
    });
    const farTimer = { x: 0, y: 400, width: 360, height: 96 };
    expect(reminderWindowPosition(workArea, size, farTimer)).toEqual({ x: 1440 - 380 - REMINDER_MARGIN, y: 25 + REMINDER_MARGIN });
    const tallTimer = { x: 1000, y: 40, width: 320, height: 800 };
    const clamped = reminderWindowPosition(workArea, size, tallTimer);
    expect(clamped.y).toBe(workArea.y + workArea.height - size.height);
    expect(clamped.y + size.height).toBeLessThanOrEqual(workArea.y + workArea.height);
  });

  it('positions and clamps the spotlight window', () => {
    const workArea = { x: 0, y: 25, width: 1440, height: 875 };
    expect(spotlightPosition(workArea, SPOTLIGHT_WIDTH)).toEqual({ x: 480, y: Math.round(25 + 875 * SPOTLIGHT_TOP_RATIO) });
    expect(spotlightMaxHeight(workArea)).toBe(Math.round(875 * SPOTLIGHT_MAX_HEIGHT_RATIO));
    expect(clampSpotlightHeight(40, 600)).toBe(88);
    expect(clampSpotlightHeight(900, 600)).toBe(600);
    expect(clampSpotlightWidth(700, 'task')).toBe(480);
    expect(clampSpotlightWidth(700, 'coach')).toBe(700);
    expect(clampSpotlightWidth(1200, 'coach')).toBe(900);
    expect(clampReminderSize({ width: 500, height: 40 })).toEqual({ width: 380, height: 96 });
    expect(COMPACT_HEIGHT).toBe(96);
  });
});

describe('shortcuts', () => {
  it('uses the original default accelerators per platform', () => {
    expect(defaultShortcuts(true)).toEqual({
      newTask: 'CommandOrControl+Shift+A',
      newJournalEntry: 'CommandOrControl+Shift+J',
      askCoach: 'CommandOrControl+Control+C',
      toggleWidget: 'CommandOrControl+Shift+F',
      showMain: 'CommandOrControl+Shift+S',
    });
    expect(defaultShortcuts(false).askCoach).toBe('Alt+Shift+C');
  });

  it('registers each handler and reports failures without throwing', () => {
    const registered: string[] = [];
    const calls: string[] = [];
    const handlers = {
      newTask: () => calls.push('newTask'),
      newJournalEntry: () => calls.push('newJournalEntry'),
      askCoach: () => calls.push('askCoach'),
      toggleWidget: () => calls.push('toggleWidget'),
      showMain: () => calls.push('showMain'),
    };
    const result = registerShortcuts(
      {
        register(accelerator, callback) {
          registered.push(accelerator);
          if (accelerator === 'CommandOrControl+Shift+J') return false;
          if (accelerator === 'CommandOrControl+Control+C') throw new Error('invalid');
          callback();
          return true;
        },
      },
      defaultShortcuts(true),
      handlers,
    );
    expect(result).toEqual({ newTask: true, newJournalEntry: false, askCoach: false, toggleWidget: true, showMain: true });
    expect(registered).toHaveLength(5);
    expect(calls).toEqual(['newTask', 'toggleWidget', 'showMain']);
  });
});
