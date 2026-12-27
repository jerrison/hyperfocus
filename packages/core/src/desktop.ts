import { toDateKey } from './date';
import type {
  Block,
  DateKey,
  EnergyRating,
  FocusAssessment,
  FocusSession,
  FocusSettings,
  Goal,
  MusicStationId,
  NoticeType,
  PomodoroPreference,
  Subtask,
  Task,
} from './domain';
import {
  desktopPomodoro,
  distractionPausedMs,
  focusQualityCopy,
  focusedMsFromSession,
  formatClock,
  isPomodoroPreset,
  isSessionRunning,
  POMODORO_PRESETS,
  sessionFocusQuality,
  toDesktopStatus,
  totalPausedMs,
  type DesktopPomodoroState,
} from './focus';
import { expandBlock, expandBlocks } from './recurrence';
import { isTaskCompletedOn } from './tasks';
import type { ReminderBlockKind } from './reminders';
import type { SpotlightMode } from './spotlight';
import type { BlockId, FocusSessionId, TaskId } from './ids';

export const WIDGET_MIN_WIDTH = 320;
export const WIDGET_MAX_WIDTH = 600;
export const WIDGET_BUBBLE_SIZE = 68;
export const WIDGET_CARD_INSET = 16;
export const COMPACT_HEIGHT = 96;
export const HOVER_POLL_MS = 120;
export const HOVER_MARGIN = 8;
export const REMINDER_WIDTH = 380;
export const REMINDER_MIN_HEIGHT = 96;
export const REMINDER_MARGIN = 24;
export const REMINDER_TIMER_GAP = 10;
export const NOTICE_LINGER_MS = 10 * 60_000;
export const REMINDER_REVEAL_FALLBACK_MS = 600;
export const SPOTLIGHT_WIDTH = 480;
export const SPOTLIGHT_MIN_HEIGHT = 88;
export const SPOTLIGHT_INITIAL_HEIGHT = 140;
export const SPOTLIGHT_MAX_HEIGHT_RATIO = 0.72;
export const SPOTLIGHT_TOP_RATIO = 0.24;
export const SPOTLIGHT_MAX_WIDTH = 900;
export const REVEAL_TIMEOUT_MS = 1_000;
export const TRAY_MAX_TITLE_LEN = 22;
export const TRAY_TICK_MS = 1_000;
export const WIDGET_DEFAULT_MARGIN = 24;

export type DesktopStatus = 'idle' | 'active' | 'paused';
export type DesktopTheme = 'light' | 'dark';

export interface DesktopSubtask {
  id: Subtask['id'];
  title: string;
  done: boolean;
}

export interface DesktopTaskInfo {
  id: Task['id'] | '';
  blockId: BlockId | null;
  title: string;
  goalColor: string | null;
  notes: string;
  subtasks: DesktopSubtask[];
  hasOtherOpenBlocks: boolean;
  finishable: boolean;
}

export type DesktopBlockKind = 'task' | 'event' | 'dailySync' | 'weeklySync';

export interface DesktopRemainingBlock {
  blockId: BlockId;
  taskId: TaskId | null;
  taskTitle: string;
  goalColor: string | null;
  startMs: number;
  endMs: number;
  kind: DesktopBlockKind;
  occurrenceDate: DateKey;
}

export interface DesktopPlannedTask {
  taskId: TaskId;
  taskTitle: string;
  goalColor: string | null;
}

export interface DesktopMusicState {
  isPlaying: boolean;
  station: MusicStationId | null;
  track: string | null;
  volume: number;
}

export interface DesktopSummary {
  sessionId: FocusSessionId;
  label: string;
  focusedMs: number;
  pausedMs: number;
  quality: number;
  qualityCopy: string;
  taskId: TaskId | null;
  blockId: BlockId | null;
  taskTitle: string | null;
  finishable: boolean;
  taskFinished: boolean | null;
  energyRating: EnergyRating | null;
  reflection: string | null;
  assessment: FocusAssessment | null;
}

export interface DesktopSnapshot {
  status: DesktopStatus;
  theme: DesktopTheme;
  elapsedMs: number;
  pausedMs: number;
  distractionPausedMs: number;
  sessionStartedAt: string | null;
  pomodoro: DesktopPomodoroState | null;
  plannedMs: number | null;
  scheduleStartMs: number | null;
  scheduleEndMs: number | null;
  startedOverTime: boolean;
  currentTask: DesktopTaskInfo | null;
  remainingBlocks: DesktopRemainingBlock[];
  plannedTasks: DesktopPlannedTask[];
  music: DesktopMusicState;
  sessionId: FocusSessionId | null;
  blockEnded: boolean;
  summary: DesktopSummary | null;
  summaryOwner: 'main' | 'widget' | null;
  widgetVisible: boolean;
}

export interface BuildDesktopSnapshotInput {
  session: FocusSession | null;
  summarySession?: FocusSession | null;
  blocks: readonly Block[];
  tasks: readonly Task[];
  subtasks: readonly Subtask[];
  goals: readonly Goal[];
  theme: DesktopTheme;
  music: DesktopMusicState;
  nowMs: number;
  widgetVisible?: boolean;
  summaryOwner?: 'main' | 'widget' | null;
}

function blockKind(block: Block): DesktopBlockKind {
  if (block.ritual === 'dailySync' || block.ritual === 'weeklySync') return block.ritual;
  return block.type === 'event' ? 'event' : 'task';
}

function buildSummary(
  summarySession: FocusSession | null | undefined,
  blocks: readonly Block[],
  tasks: readonly Task[],
): DesktopSummary | null {
  if (!summarySession || summarySession.status !== 'ended' || summarySession.summaryDismissedAt !== null) return null;
  const block = summarySession.blockId ? (blocks.find((item) => item.id === summarySession.blockId) ?? null) : null;
  let task: Task | null = null;
  if (summarySession.taskId) task = tasks.find((item) => item.id === summarySession.taskId) ?? null;
  if (!task && block?.taskId) task = tasks.find((item) => item.id === block.taskId) ?? null;
  const endedAtMs = summarySession.endedAt ? new Date(summarySession.endedAt).getTime() : Date.now();
  const quality = sessionFocusQuality(summarySession, endedAtMs);
  const finishable = task ? !task.recurrence && !task.isHabit && block?.type !== 'event' : false;
  return {
    sessionId: summarySession.id,
    label: summarySession.label ?? task?.title ?? block?.title ?? 'Focus session',
    focusedMs: summarySession.actualFocusDurationMs ?? 0,
    pausedMs: distractionPausedMs(summarySession, endedAtMs),
    quality,
    qualityCopy: focusQualityCopy(quality),
    taskId: task?.id ?? null,
    blockId: block?.id ?? null,
    taskTitle: task?.title ?? null,
    finishable,
    taskFinished: summarySession.taskFinished,
    energyRating: summarySession.energyRating,
    reflection: summarySession.reflection,
    assessment: summarySession.assessment,
  };
}

export function buildDesktopSnapshot(input: BuildDesktopSnapshotInput): DesktopSnapshot {
  const { session, blocks, tasks, subtasks, goals, theme, music, nowMs } = input;
  const goalColorById = new Map<string, string>();
  const goalNameById = new Map<string, string>();
  for (const goal of goals) {
    goalColorById.set(goal.id, goal.color);
    goalNameById.set(goal.id, goal.name);
  }
  const tasksById = new Map<string, Task>();
  for (const task of tasks) tasksById.set(task.id, task);

  const todayKey = toDateKey(new Date(nowMs));
  const blockTitle = (block: Block): string =>
    block.title ||
    (block.taskId ? tasksById.get(block.taskId)?.title : undefined) ||
    (block.goalId ? goalNameById.get(block.goalId) : undefined) ||
    'Untitled';

  const remainingBlocks: DesktopRemainingBlock[] = expandBlocks([...blocks], todayKey, todayKey)
    .filter(
      (occurrence) =>
        occurrence.dateKey === todayKey &&
        !occurrence.block.isCompleted &&
        !occurrence.block.isAllDay &&
        occurrence.block.type !== 'protected' &&
        occurrence.block.id !== session?.blockId,
    )
    .sort((a, b) => a.startTime.localeCompare(b.startTime) || a.block.id.localeCompare(b.block.id))
    .map((occurrence) => ({
      blockId: occurrence.block.id,
      taskId: occurrence.block.taskId,
      taskTitle: blockTitle(occurrence.block),
      goalColor: occurrence.block.goalId ? (goalColorById.get(occurrence.block.goalId) ?? null) : null,
      startMs: new Date(occurrence.startTime).getTime(),
      endMs: new Date(occurrence.endTime).getTime(),
      kind: blockKind(occurrence.block),
      occurrenceDate: occurrence.dateKey,
    }));

  const activeBlock = session?.blockId ? (blocks.find((block) => block.id === session.blockId) ?? null) : null;
  const activeTaskId = session
    ? (activeBlock?.taskId ?? session.taskId ?? null)
    : null;
  const plannedTasks: DesktopPlannedTask[] = tasks
    .filter(
      (task) =>
        (task.isHabit ? !isTaskCompletedOn(task, todayKey) : task.completedAt === null) &&
        task.plannedFor === todayKey &&
        task.id !== activeTaskId &&
        !remainingBlocks.some((block) => block.taskId === task.id),
    )
    .sort(
      (a, b) =>
        (a.plannedOrder ?? Number.MAX_SAFE_INTEGER) - (b.plannedOrder ?? Number.MAX_SAFE_INTEGER) ||
        a.order - b.order ||
        a.createdAt.localeCompare(b.createdAt) ||
        a.id.localeCompare(b.id),
    )
    .map((task) => ({
      taskId: task.id,
      taskTitle: task.title,
      goalColor: task.goalId ? (goalColorById.get(task.goalId) ?? null) : null,
    }));

  const status = toDesktopStatus(session?.status);
  const summary = session ? null : buildSummary(input.summarySession, blocks, tasks);
  const summaryOwner = summary ? (input.summaryOwner ?? 'main') : null;
  const widgetVisible = input.widgetVisible ?? false;

  if (!session || status === 'idle') {
    return {
      status: 'idle',
      theme,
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
      remainingBlocks,
      plannedTasks,
      music,
      sessionId: null,
      blockEnded: false,
      summary,
      summaryOwner,
      widgetVisible,
    };
  }

  const task = activeTaskId ? (tasksById.get(activeTaskId) ?? null) : null;
  const goalColor = activeBlock?.goalId
    ? (goalColorById.get(activeBlock.goalId) ?? null)
    : task?.goalId
      ? (goalColorById.get(task.goalId) ?? null)
      : null;

  const plannedMs =
    session.plannedDurationMs ??
    (activeBlock && !activeBlock.isAllDay
      ? new Date(activeBlock.endTime).getTime() - new Date(activeBlock.startTime).getTime()
      : task?.estimatedMinutes
        ? task.estimatedMinutes * 60_000
        : null);

  const sessionStartMs = new Date(session.startedAt).getTime();
  const occurrence =
    activeBlock && activeBlock.recurrence && session.occurrenceDate
      ? expandBlock(activeBlock, session.occurrenceDate, session.occurrenceDate).find(
          (item) => item.block.id === activeBlock.id,
        )
      : null;
  const blockStartMs =
    activeBlock && !activeBlock.isAllDay
      ? new Date(occurrence?.startTime ?? activeBlock.startTime).getTime()
      : Number.NaN;
  const blockEndMs =
    activeBlock && !activeBlock.isAllDay
      ? new Date(occurrence?.endTime ?? activeBlock.endTime).getTime()
      : Number.NaN;
  const hasSchedule =
    Number.isFinite(sessionStartMs) && Number.isFinite(blockStartMs) && Number.isFinite(blockEndMs) && blockEndMs > blockStartMs;
  const scheduleStartMs = hasSchedule ? Math.min(sessionStartMs, blockStartMs) : null;
  const scheduleEndMs = hasSchedule ? blockEndMs : null;
  const startedOverTime = hasSchedule && sessionStartMs >= blockEndMs;

  const scopedSubtasks = task
    ? subtasks
        .filter(
          (subtask) =>
            subtask.taskId === task.id &&
            (activeBlock ? subtask.blockId === null || subtask.blockId === activeBlock.id : subtask.blockId === null),
        )
        .sort((a, b) => a.order - b.order || a.id.localeCompare(b.id))
        .map((subtask) => ({ id: subtask.id, title: subtask.title, done: subtask.completedAt !== null }))
    : [];

  const currentTask: DesktopTaskInfo | null = task
    ? {
        id: task.id,
        blockId: activeBlock?.id ?? null,
        title: task.title,
        goalColor,
        notes: task.notes,
        subtasks: scopedSubtasks,
        hasOtherOpenBlocks: blocks.some(
          (block) => block.taskId === task.id && block.id !== activeBlock?.id && !block.isCompleted,
        ),
        finishable: !task.recurrence && !task.isHabit && activeBlock?.type !== 'event',
      }
    : activeBlock
      ? {
          id: '',
          blockId: activeBlock.id,
          title: blockTitle(activeBlock),
          goalColor,
          notes: activeBlock.notes,
          subtasks: [],
          hasOtherOpenBlocks: false,
          finishable: false,
        }
      : null;

  const pomodoro = session.pomodoro ? desktopPomodoro(session, session.pomodoro, status, nowMs) : null;
  const blockEnded =
    isSessionRunning(session.status) &&
    scheduleEndMs !== null &&
    !startedOverTime &&
    nowMs > scheduleEndMs &&
    !session.blockEndDismissed;

  return {
    status,
    theme,
    elapsedMs: focusedMsFromSession(session, nowMs),
    pausedMs: totalPausedMs(session, nowMs),
    distractionPausedMs: distractionPausedMs(session, nowMs),
    sessionStartedAt: session.startedAt,
    pomodoro,
    plannedMs,
    scheduleStartMs,
    scheduleEndMs,
    startedOverTime,
    currentTask,
    remainingBlocks,
    plannedTasks,
    music,
    sessionId: session.id,
    blockEnded,
    summary,
    summaryOwner,
    widgetVisible,
  };
}

export function emptyDesktopSnapshot(theme: DesktopTheme = 'light'): DesktopSnapshot {
  return {
    status: 'idle',
    theme,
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
    remainingBlocks: [],
    plannedTasks: [],
    music: { isPlaying: false, station: null, track: null, volume: 30 },
    sessionId: null,
    blockEnded: false,
    summary: null,
    summaryOwner: null,
    widgetVisible: false,
  };
}

export interface BlockReminderData {
  kind: 'block';
  blockId: string;
  title: string;
  color: string | null;
  goalName: string | null;
  goalIcon: string | null;
  blockKind: ReminderBlockKind;
  startMs: number;
  leadSeconds: number;
  theme: DesktopTheme;
  sessionRunning: boolean;
}

export interface NoticeReminderData {
  kind: 'notice';
  id: string;
  type: NoticeType;
  title: string;
  body: string;
  ctaLabel: string | null;
  route: string | null;
  theme: DesktopTheme;
}

export type ReminderWindowData = BlockReminderData | NoticeReminderData;

export interface SpotlightGoalData {
  id: Goal['id'];
  name: string;
  color: string;
  archived: boolean;
}

export interface SpotlightDayBlock {
  id: string;
  title: string;
  startTime: string;
  endTime: string;
  goalColor: string | null;
}

export interface SpotlightOpenedRequest {
  mode: SpotlightMode;
  openId: number;
  maxHeight: number;
}

export interface NavigatePayload {
  route: string;
  handoff?: { prompt: string } | null;
  type?: string;
}

export function displayedElapsedMs(snapshot: DesktopSnapshot, nowMs: number, receivedAt: number): number {
  if (snapshot.status === 'idle') return 0;
  if (snapshot.status === 'paused') return snapshot.elapsedMs;
  return snapshot.elapsedMs + Math.max(0, nowMs - receivedAt);
}

export function trayClock(snapshot: DesktopSnapshot, nowMs: number, receivedAt: number): string {
  const pomodoro = snapshot.pomodoro;
  if (!pomodoro) return formatClock(displayedElapsedMs(snapshot, nowMs, receivedAt));
  const tickMs = pomodoro.counting ? Math.max(0, nowMs - receivedAt) : 0;
  if (pomodoro.phase === 'overtime') return `+${formatClock(pomodoro.overtimeMs + tickMs)}`;
  return formatClock(Math.max(0, pomodoro.phaseRemainingMs - tickMs));
}

export function truncateTrayTitle(text: string, maxLength: number = TRAY_MAX_TITLE_LEN): string {
  return text.length > maxLength ? `${text.slice(0, maxLength - 1)}…` : text;
}

export function trayTitle(snapshot: DesktopSnapshot, nowMs: number, receivedAt: number): string {
  if (snapshot.status === 'idle') return '';
  const clock = trayClock(snapshot, nowMs, receivedAt);
  const taskTitle = snapshot.currentTask?.title;
  const label = taskTitle ? `${clock} · ${truncateTrayTitle(taskTitle)}` : clock;
  return ` ${label}`;
}

export function trayTooltip(snapshot: DesktopSnapshot, nowMs: number, receivedAt: number): string {
  if (snapshot.status === 'idle') return 'Superfocus';
  const taskTitle = snapshot.currentTask?.title ?? 'Focusing';
  return `${taskTitle} · ${trayClock(snapshot, nowMs, receivedAt)}`;
}

export function resumeLabel(snapshot: DesktopSnapshot): string {
  const phase = snapshot.pomodoro?.phase;
  if (phase === 'break') return 'Skip break';
  if (phase === 'overtime') return 'Back to focus';
  return 'Resume';
}

export type ShortcutAction = 'newTask' | 'newJournalEntry' | 'askCoach' | 'toggleWidget' | 'showMain';

export type ShortcutMap = Record<ShortcutAction, string>;

export function defaultShortcuts(isMac: boolean): ShortcutMap {
  return {
    newTask: 'CommandOrControl+Shift+A',
    newJournalEntry: 'CommandOrControl+Shift+J',
    askCoach: isMac ? 'CommandOrControl+Control+C' : 'Alt+Shift+C',
    toggleWidget: 'CommandOrControl+Shift+F',
    showMain: 'CommandOrControl+Shift+S',
  };
}

export const SHORTCUT_LABELS: Record<ShortcutAction, string> = {
  newTask: 'Quick-schedule spotlight',
  newJournalEntry: 'New-journal-entry',
  askCoach: 'Ask-coach',
  toggleWidget: 'Floating-timer toggle',
  showMain: 'Show-main-window',
};

export interface ShortcutRegistrar {
  register(accelerator: string, callback: () => void): boolean;
}

export function registerShortcuts(
  registrar: ShortcutRegistrar,
  shortcuts: ShortcutMap,
  handlers: Record<ShortcutAction, () => void>,
): Record<ShortcutAction, boolean> {
  const register = (action: ShortcutAction): boolean => {
    const accelerator = shortcuts[action];
    try {
      return registrar.register(accelerator, handlers[action]);
    } catch {
      return false;
    }
  };
  return {
    newTask: register('newTask'),
    newJournalEntry: register('newJournalEntry'),
    askCoach: register('askCoach'),
    toggleWidget: register('toggleWidget'),
    showMain: register('showMain'),
  };
}

export type TrayMenuItem =
  | { type: 'separator' }
  | { type: 'label'; label: string; enabled: false }
  | {
      type: 'item';
      id: string;
      label: string;
      accelerator?: string;
      command?: DesktopCommand;
      enabled?: boolean;
    }
  | {
      type: 'checkbox';
      id: string;
      label: string;
      checked: boolean;
      accelerator?: string;
      command?: DesktopCommand;
    }
  | { type: 'radio'; id: string; label: string; checked: boolean; command?: DesktopCommand }
  | { type: 'submenu'; id: string; label: string; items: TrayMenuItem[] };

export interface TrayMenuState {
  pomodoro: PomodoroPreference;
  blockReminders: boolean;
  autoShowWidget: boolean;
  widgetMini: boolean;
  widgetVisible: boolean;
  appName: string;
  version: string;
  isMac: boolean;
}

export type DesktopCommand =
  | { type: 'startBlock'; blockId: BlockId; occurrenceDate?: DateKey }
  | { type: 'startTask'; taskId: TaskId }
  | { type: 'pause' }
  | { type: 'resume' }
  | { type: 'finish'; origin?: 'main' | 'widget' | 'tray' }
  | { type: 'setPomodoro'; pref: PomodoroPreference }
  | { type: 'toggleBlockReminders' }
  | { type: 'toggleAutoShow' }
  | { type: 'toggleWidgetMini' }
  | { type: 'setUpdateBlockTimes'; value: boolean }
  | { type: 'setChimeStyle'; style: FocusSettings['chimeStyle'] }
  | { type: 'setTaskFinished'; sessionId: FocusSessionId; finished: boolean }
  | { type: 'submitAssessment'; sessionId: FocusSessionId; rating: 'up' | 'down'; feedback?: string | null }
  | {
      type: 'submitReflection';
      sessionId: FocusSessionId;
      energyRating: EnergyRating | null;
      reflection?: string | null;
    }
  | { type: 'updateNotes'; sessionId: FocusSessionId; text: string }
  | { type: 'toggleSubtask'; subtaskId: Subtask['id'] }
  | { type: 'addSubtask'; taskId: TaskId; title: string }
  | { type: 'updateSubtask'; subtaskId: Subtask['id']; title: string }
  | { type: 'deleteSubtask'; subtaskId: Subtask['id'] }
  | { type: 'reorderSubtasks'; taskId: TaskId; ids: Subtask['id'][] }
  | { type: 'selectStation'; station: MusicStationId | null; track?: string | null }
  | { type: 'selectTrack'; track: string | null }
  | { type: 'toggleMusic' }
  | { type: 'setMusicVolume'; volume: number }
  | { type: 'dismissBlockEnd'; sessionId: FocusSessionId }
  | { type: 'dismissSummary'; sessionId: FocusSessionId }
  | { type: 'dismissReminder'; key: string }
  | { type: 'markNoticeRead'; noticeId: string }
  | { type: 'setReminderLead'; leadSeconds: number }
  | { type: 'openSpotlight'; mode: 'task' | 'journal' | 'coach' }
  | { type: 'toggleWidget' }
  | { type: 'showWidget' }
  | { type: 'hideWidget' }
  | { type: 'openMain' }
  | { type: 'quit' };

export function buildTrayMenuTemplate(snapshot: DesktopSnapshot, state: TrayMenuState): TrayMenuItem[] {
  const shortcuts = defaultShortcuts(state.isMac);
  const items: TrayMenuItem[] = [];
  const idle = snapshot.status === 'idle';

  if (!idle) {
    if (snapshot.currentTask) {
      items.push({ type: 'label', label: snapshot.currentTask.title, enabled: false });
    }
    if (snapshot.status === 'active') {
      items.push({ type: 'item', id: 'pause', label: 'Pause', command: { type: 'pause' } });
    } else {
      items.push({ type: 'item', id: 'resume', label: resumeLabel(snapshot), command: { type: 'resume' } });
    }
    items.push({ type: 'item', id: 'finish', label: 'Finish', command: { type: 'finish', origin: 'tray' } });
    items.push({ type: 'separator' });
  }

  if (idle && (snapshot.remainingBlocks.length > 0 || snapshot.plannedTasks.length > 0)) {
    items.push({
      type: 'submenu',
      id: 'focus-on',
      label: 'Focus on…',
      items: [
        ...snapshot.remainingBlocks.map<TrayMenuItem>((block) => ({
          type: 'item',
          id: `block:${block.blockId}`,
          label: truncateTrayTitle(block.taskTitle),
          command: { type: 'startBlock', blockId: block.blockId, occurrenceDate: block.occurrenceDate },
        })),
        ...snapshot.plannedTasks.map<TrayMenuItem>((task) => ({
          type: 'item',
          id: `task:${task.taskId}`,
          label: truncateTrayTitle(task.taskTitle),
          command: { type: 'startTask', taskId: task.taskId },
        })),
      ],
    });
    items.push({ type: 'separator' });
  }

  items.push({
    type: 'item',
    id: 'add-task',
    label: 'Add task',
    accelerator: shortcuts.newTask,
    command: { type: 'openSpotlight', mode: 'task' },
  });
  items.push({ type: 'separator' });
  items.push({
    type: 'checkbox',
    id: 'block-reminders',
    label: 'Block reminders',
    checked: state.blockReminders,
    command: { type: 'toggleBlockReminders' },
  });

  const pref = state.pomodoro;
  const pomodoroItems: TrayMenuItem[] = [
    {
      type: 'radio',
      id: 'pomodoro-off',
      label: 'Off',
      checked: !pref.enabled,
      command: {
        type: 'setPomodoro',
        pref: { enabled: false, workMinutes: pref.workMinutes, breakMinutes: pref.breakMinutes },
      },
    },
    ...POMODORO_PRESETS.map<TrayMenuItem>((preset) => ({
      type: 'radio',
      id: `pomodoro-${preset.workMinutes}-${preset.breakMinutes}`,
      label: `${preset.workMinutes} / ${preset.breakMinutes}`,
      checked: pref.enabled && pref.workMinutes === preset.workMinutes && pref.breakMinutes === preset.breakMinutes,
      command: { type: 'setPomodoro', pref: { enabled: true, ...preset } },
    })),
  ];
  if (pref.enabled && !isPomodoroPreset(pref)) {
    pomodoroItems.push({
      type: 'radio',
      id: `pomodoro-custom-${pref.workMinutes}-${pref.breakMinutes}`,
      label: `${pref.workMinutes} / ${pref.breakMinutes}`,
      checked: true,
      command: { type: 'setPomodoro', pref },
    });
  }
  items.push({ type: 'submenu', id: 'pomodoro', label: 'Pomodoro', items: pomodoroItems });

  items.push({
    type: 'checkbox',
    id: 'auto-show',
    label: 'Show floating timer when focus starts',
    checked: state.autoShowWidget,
    command: { type: 'toggleAutoShow' },
  });
  items.push({
    type: 'checkbox',
    id: 'widget-mini',
    label: 'Minimise floating timer to bubble',
    checked: state.widgetMini,
    command: { type: 'toggleWidgetMini' },
  });
  items.push({
    type: 'item',
    id: 'toggle-widget',
    label: `${state.widgetVisible ? 'Hide' : 'Show'} floating timer for this session`,
    accelerator: shortcuts.toggleWidget,
    command: { type: state.widgetVisible ? 'hideWidget' : 'showWidget' },
  });
  items.push({ type: 'separator' });
  items.push({
    type: 'item',
    id: 'open-main',
    label: 'Open Superfocus',
    accelerator: shortcuts.showMain,
    command: { type: 'openMain' },
  });
  items.push({ type: 'separator' });
  items.push({ type: 'label', label: `${state.appName} v${state.version}`, enabled: false });
  items.push({ type: 'separator' });
  items.push({ type: 'item', id: 'quit', label: 'Quit Superfocus', command: { type: 'quit' } });
  return items;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Point {
  x: number;
  y: number;
}

export function clampWidgetWidth(width: number, minWidth: number = WIDGET_MIN_WIDTH): number {
  const clampedMin = Math.min(Math.max(Math.round(minWidth), WIDGET_MIN_WIDTH), WIDGET_MAX_WIDTH);
  return Math.min(Math.max(Math.round(width), clampedMin), WIDGET_MAX_WIDTH);
}

export function defaultWidgetPosition(workArea: Rect, width: number): Point {
  return {
    x: workArea.x + workArea.width - width - WIDGET_DEFAULT_MARGIN,
    y: workArea.y + WIDGET_DEFAULT_MARGIN,
  };
}

export function fitOnScreen(bounds: Rect, workArea: Rect): Point & { roomBelow: number } {
  const x = Math.round(Math.max(workArea.x, Math.min(bounds.x, workArea.x + workArea.width - bounds.width)));
  const y = Math.round(Math.max(workArea.y, Math.min(bounds.y, workArea.y + workArea.height - bounds.height)));
  return {
    x,
    y,
    roomBelow: Math.max(0, workArea.y + workArea.height - (y + bounds.height)),
  };
}

export function isPointInHoverZone(point: Point, bounds: Rect, lastHoverInside: boolean): boolean {
  const zone = lastHoverInside
    ? bounds
    : {
        x: bounds.x + WIDGET_CARD_INSET,
        y: bounds.y + WIDGET_CARD_INSET,
        width: WIDGET_BUBBLE_SIZE,
        height: WIDGET_BUBBLE_SIZE,
      };
  return (
    point.x >= zone.x - HOVER_MARGIN &&
    point.x <= zone.x + zone.width + HOVER_MARGIN &&
    point.y >= zone.y - HOVER_MARGIN &&
    point.y <= zone.y + zone.height + HOVER_MARGIN
  );
}

export function rectsIntersect(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

export function reminderWindowPosition(workArea: Rect, size: { width: number; height: number }, timerBounds: Rect | null): Point {
  const x = workArea.x + workArea.width - size.width - REMINDER_MARGIN;
  let y = workArea.y + REMINDER_MARGIN;
  const candidate: Rect = { x, y, width: size.width, height: size.height };
  if (timerBounds && rectsIntersect(candidate, timerBounds)) {
    y = timerBounds.y + timerBounds.height + REMINDER_TIMER_GAP;
    const maxY = workArea.y + workArea.height - size.height;
    if (y > maxY) y = Math.max(workArea.y, maxY);
  }
  return { x: Math.round(x), y: Math.round(y) };
}

export function spotlightPosition(workArea: Rect, width: number): Point {
  return {
    x: Math.round(workArea.x + (workArea.width - width) / 2),
    y: Math.round(workArea.y + workArea.height * SPOTLIGHT_TOP_RATIO),
  };
}

export function spotlightMaxHeight(workArea: Rect): number {
  return Math.round(workArea.height * SPOTLIGHT_MAX_HEIGHT_RATIO);
}

export function clampSpotlightHeight(height: number, maxHeight: number): number {
  return Math.min(maxHeight, Math.max(SPOTLIGHT_MIN_HEIGHT, Math.round(height)));
}

export function clampSpotlightWidth(width: number, mode: 'task' | 'journal' | 'coach' | null): number {
  if (mode !== 'coach') return SPOTLIGHT_WIDTH;
  return Math.min(SPOTLIGHT_MAX_WIDTH, Math.max(SPOTLIGHT_WIDTH, Math.round(width)));
}

export function clampReminderSize(size: { width: number; height: number }): { width: number; height: number } {
  return {
    width: Math.min(REMINDER_WIDTH, Math.round(size.width)),
    height: Math.max(REMINDER_MIN_HEIGHT, Math.round(size.height)),
  };
}
