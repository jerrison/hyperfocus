import { dateKeyOfTimestamp, toDateKey } from './date';
import {
  defaultDesktopSettings,
  defaultFocusSettings,
  defaultMusicSettings,
  defaultReminderSettings,
  type Block,
  type ChimeStyle,
  type DateKey,
  type DesktopSettings,
  type EnergyRating,
  type FocusAssessment,
  type FocusSession,
  type FocusSettings,
  type MusicSettings,
  type MusicStationId,
  type Pomodoro,
  type PomodoroPreference,
  type ReminderSettings,
  type Subtask,
  type Task,
} from './domain';
import {
  applyAutoBreak,
  createFocusSession,
  finishFocusSession,
  pauseFocusSession,
  resumeFocusSession,
  sessionLabel,
} from './focus';
import { newNoticeId, newSubtaskId, type BlockId, type FocusSessionId, type NoticeId, type SubtaskId, type TaskId } from './ids';
import { splitBlockOccurrence } from './recurrence';
import type { LocalStore } from './store';
import { canCompleteTask } from './tasks';
import type { Notice, NoticeType } from './domain';

export async function getFocusSettings(store: LocalStore): Promise<FocusSettings> {
  return (await store.focusSettings.get('focus')) ?? defaultFocusSettings;
}

export async function saveFocusSettings(
  store: LocalStore,
  patch: Partial<Omit<FocusSettings, 'id'>>,
): Promise<FocusSettings> {
  const current = await getFocusSettings(store);
  const next: FocusSettings = { ...current, ...patch, id: 'focus' };
  await store.focusSettings.save(next);
  return next;
}

export async function getReminderSettings(store: LocalStore): Promise<ReminderSettings> {
  return (await store.reminderSettings.get('reminders')) ?? defaultReminderSettings;
}

export async function saveReminderSettings(
  store: LocalStore,
  patch: Partial<Omit<ReminderSettings, 'id'>>,
): Promise<ReminderSettings> {
  const current = await getReminderSettings(store);
  const next: ReminderSettings = { ...current, ...patch, id: 'reminders' };
  await store.reminderSettings.save(next);
  return next;
}

export async function getMusicSettings(store: LocalStore): Promise<MusicSettings> {
  return (await store.musicSettings.get('music')) ?? defaultMusicSettings;
}

export async function saveMusicSettings(
  store: LocalStore,
  patch: Partial<Omit<MusicSettings, 'id'>>,
): Promise<MusicSettings> {
  const current = await getMusicSettings(store);
  const next: MusicSettings = { ...current, ...patch, id: 'music' };
  await store.musicSettings.save(next);
  return next;
}

export async function getDesktopSettings(store: LocalStore): Promise<DesktopSettings> {
  return (await store.desktopSettings.get('desktop')) ?? defaultDesktopSettings;
}

export async function saveDesktopSettings(
  store: LocalStore,
  patch: Partial<Omit<DesktopSettings, 'id'>>,
): Promise<DesktopSettings> {
  const current = await getDesktopSettings(store);
  const next: DesktopSettings = { ...current, ...patch, id: 'desktop' };
  await store.desktopSettings.save(next);
  return next;
}

export async function getOpenFocusSession(store: LocalStore): Promise<FocusSession | null> {
  const sessions = await store.focusSessions.list();
  const open = sessions.filter((session) => session.status === 'active' || session.status === 'paused');
  open.sort((a, b) => b.startedAt.localeCompare(a.startedAt) || a.id.localeCompare(b.id));
  return open[0] ?? null;
}

export async function getLatestEndedSession(store: LocalStore): Promise<FocusSession | null> {
  const sessions = await store.focusSessions.list();
  const ended = sessions.filter((session) => session.status === 'ended');
  ended.sort((a, b) => (b.endedAt ?? '').localeCompare(a.endedAt ?? '') || a.id.localeCompare(b.id));
  return ended[0] ?? null;
}

export interface StartFocusInput {
  blockId?: BlockId | null;
  taskId?: TaskId | null;
  occurrenceDate?: DateKey | null;
  now?: Date;
  pomodoro?: Pomodoro | null;
}

export async function startFocusInStore(store: LocalStore, input: StartFocusInput = {}): Promise<FocusSession> {
  const now = input.now ?? new Date();
  let block: Block | null = null;
  let task: Task | null = null;
  if (input.blockId) {
    block = await store.blocks.get(input.blockId);
    if (!block) throw new Error(`Unknown block: ${input.blockId}`);
    if (block.isAllDay || block.type === 'protected') throw new Error('Block cannot be focused');
    if (block.taskId) task = await store.tasks.get(block.taskId);
  }
  if (input.taskId) {
    task = await store.tasks.get(input.taskId);
    if (!task) throw new Error(`Unknown task: ${input.taskId}`);
  }
  if (!input.blockId && !input.taskId) throw new Error('A block or task is required to start focus');

  const existing = await getOpenFocusSession(store);
  if (existing) await finishFocusInStore(store, { now });
  const settings = await getFocusSettings(store);
  const pomodoro =
    input.pomodoro !== undefined
      ? input.pomodoro
      : settings.pomodoro.enabled
        ? { workMinutes: settings.pomodoro.workMinutes, breakMinutes: settings.pomodoro.breakMinutes }
        : null;

  let plannedDurationMs: number | null = null;
  if (block && !block.isAllDay) {
    const ms = new Date(block.endTime).getTime() - new Date(block.startTime).getTime();
    if (Number.isFinite(ms) && ms > 0) plannedDurationMs = ms;
  }
  if (plannedDurationMs === null && task?.estimatedMinutes) {
    plannedDurationMs = task.estimatedMinutes * 60_000;
  }

  const session = createFocusSession({
    blockId: input.blockId ?? null,
    taskId: input.taskId ?? block?.taskId ?? null,
    pomodoro,
    plannedDurationMs,
    occurrenceDate: input.occurrenceDate ?? null,
    now,
  });
  await store.focusSessions.save(session);
  return session;
}

export async function pauseFocusInStore(store: LocalStore, now: Date = new Date()): Promise<FocusSession | null> {
  const session = await getOpenFocusSession(store);
  if (!session || session.status !== 'active') return session;
  const next = pauseFocusSession(session, now);
  await store.focusSessions.save(next);
  return next;
}

export async function resumeFocusInStore(store: LocalStore, now: Date = new Date()): Promise<FocusSession | null> {
  const session = await getOpenFocusSession(store);
  if (!session || session.status !== 'paused') return session;
  const next = resumeFocusSession(session, now);
  await store.focusSessions.save(next);
  return next;
}

export interface FocusTickResult {
  session: FocusSession | null;
  transition: 'break-started' | null;
}

export async function tickFocusInStore(store: LocalStore, now: Date = new Date()): Promise<FocusTickResult> {
  const session = await getOpenFocusSession(store);
  if (!session) return { session: null, transition: null };
  const { session: next, transition } = applyAutoBreak(session, now);
  if (transition) await store.focusSessions.save(next);
  return { session: next, transition };
}

export interface FinishFocusResult {
  session: FocusSession;
  block: Block | null;
}

export async function finishFocusInStore(
  store: LocalStore,
  options: { now?: Date } = {},
): Promise<FinishFocusResult | null> {
  const session = await getOpenFocusSession(store);
  if (!session) return null;
  const now = options.now ?? new Date();
  const storedBlock = session.blockId ? await store.blocks.get(session.blockId) : null;
  const task = session.taskId
    ? await store.tasks.get(session.taskId)
    : storedBlock?.taskId
      ? await store.tasks.get(storedBlock.taskId)
      : null;
  let block = storedBlock;
  let series: Block | null = null;
  if (storedBlock?.recurrence) {
    const occurrenceDate = session.occurrenceDate ?? dateKeyOfTimestamp(session.startedAt);
    const split = splitBlockOccurrence(storedBlock, occurrenceDate);
    if (split) {
      series = split.series;
      block = split.single;
    } else {
      const blocks = await store.blocks.list();
      block =
        blocks.find(
          (item) =>
            item.id !== storedBlock.id &&
            item.recurrence === null &&
            dateKeyOfTimestamp(item.startTime) === occurrenceDate &&
            item.title === storedBlock.title &&
            (item.taskId ?? null) === (storedBlock.taskId ?? null),
        ) ?? null;
    }
  }
  const settings = await getFocusSettings(store);
  const { session: ended, block: updatedBlock } = finishFocusSession(session, {
    now,
    label: sessionLabel({ block, task }),
    block,
    updateBlockTimes: settings.updateBlockTimes,
  });
  const endedWithBlock: FocusSession = storedBlock?.recurrence
    ? { ...ended, blockId: updatedBlock?.id ?? null }
    : ended;
  if (series) await store.blocks.save(series);
  await store.focusSessions.save(endedWithBlock);
  if (updatedBlock) await store.blocks.save(updatedBlock);
  return { session: endedWithBlock, block: updatedBlock };
}

export async function setFocusPomodoroInStore(
  store: LocalStore,
  pref: PomodoroPreference,
): Promise<FocusSettings> {
  const settings = await saveFocusSettings(store, { pomodoro: pref });
  const session = await getOpenFocusSession(store);
  if (session) {
    const pomodoro = pref.enabled ? { workMinutes: pref.workMinutes, breakMinutes: pref.breakMinutes } : null;
    await store.focusSessions.save({ ...session, pomodoro });
  }
  return settings;
}

export async function setUpdateBlockTimesInStore(store: LocalStore, value: boolean): Promise<FocusSettings> {
  return saveFocusSettings(store, { updateBlockTimes: value });
}

export async function setAutoShowWidgetInStore(store: LocalStore, value: boolean): Promise<FocusSettings> {
  return saveFocusSettings(store, { autoShowWidget: value });
}

export async function setWidgetMiniInStore(store: LocalStore, value: boolean): Promise<FocusSettings> {
  return saveFocusSettings(store, { widgetMini: value });
}

export async function setChimeStyleInStore(store: LocalStore, style: ChimeStyle): Promise<FocusSettings> {
  return saveFocusSettings(store, { chimeStyle: style });
}

export async function setTaskFinishedInStore(
  store: LocalStore,
  sessionId: FocusSessionId,
  finished: boolean,
  now: Date = new Date(),
): Promise<FocusSession | null> {
  const session = await store.focusSessions.get(sessionId);
  if (!session) return null;
  const updated: FocusSession = { ...session, taskFinished: finished };
  await store.focusSessions.save(updated);
  const block = session.blockId ? await store.blocks.get(session.blockId) : null;
  const taskId = session.taskId ?? block?.taskId ?? null;
  if (taskId) {
    const task = await store.tasks.get(taskId);
    if (task && canCompleteTask(task) && !task.isHabit) {
      await store.tasks.save({ ...task, completedAt: finished ? now.toISOString() : null });
    }
  }
  return updated;
}

export async function submitSessionAssessmentInStore(
  store: LocalStore,
  sessionId: FocusSessionId,
  assessment: FocusAssessment,
): Promise<FocusSession | null> {
  const session = await store.focusSessions.get(sessionId);
  if (!session) return null;
  const updated: FocusSession = {
    ...session,
    assessment: { rating: assessment.rating, feedback: assessment.feedback ?? null },
  };
  await store.focusSessions.save(updated);
  return updated;
}

export async function submitSessionReflectionInStore(
  store: LocalStore,
  sessionId: FocusSessionId,
  input: { energyRating: EnergyRating | null; reflection: string | null },
): Promise<FocusSession | null> {
  const session = await store.focusSessions.get(sessionId);
  if (!session) return null;
  const updated: FocusSession = {
    ...session,
    energyRating: input.energyRating,
    reflection: input.reflection,
  };
  await store.focusSessions.save(updated);
  if (session.blockId) {
    const block = await store.blocks.get(session.blockId);
    if (block) {
      await store.blocks.save({ ...block, energyRating: input.energyRating, reflection: input.reflection });
    }
  }
  return updated;
}

export async function dismissSessionSummaryInStore(
  store: LocalStore,
  sessionId: FocusSessionId,
  now: Date = new Date(),
): Promise<FocusSession | null> {
  const session = await store.focusSessions.get(sessionId);
  if (!session) return null;
  const updated: FocusSession = { ...session, summaryDismissedAt: now.toISOString() };
  await store.focusSessions.save(updated);
  return updated;
}

export async function dismissBlockEndInStore(
  store: LocalStore,
  sessionId: FocusSessionId,
): Promise<FocusSession | null> {
  const session = await store.focusSessions.get(sessionId);
  if (!session) return null;
  const updated: FocusSession = { ...session, blockEndDismissed: true };
  await store.focusSessions.save(updated);
  return updated;
}

export async function updateSessionNotesInStore(
  store: LocalStore,
  sessionId: FocusSessionId,
  text: string,
): Promise<void> {
  const session = await store.focusSessions.get(sessionId);
  if (!session) return;
  const block = session.blockId ? await store.blocks.get(session.blockId) : null;
  const taskId = session.taskId ?? block?.taskId ?? null;
  if (taskId) {
    const task = await store.tasks.get(taskId);
    if (task) await store.tasks.save({ ...task, notes: text });
    return;
  }
  if (block) await store.blocks.save({ ...block, notes: text });
}

export async function toggleSubtaskInStore(
  store: LocalStore,
  subtaskId: SubtaskId,
  now: Date = new Date(),
): Promise<Subtask | null> {
  const subtask = await store.subtasks.get(subtaskId);
  if (!subtask) return null;
  const updated: Subtask = { ...subtask, completedAt: subtask.completedAt ? null : now.toISOString() };
  await store.subtasks.save(updated);
  return updated;
}

export async function addSubtaskInStore(store: LocalStore, taskId: TaskId, title: string): Promise<Subtask> {
  const trimmed = title.trim();
  const existing = (await store.subtasks.list()).filter((subtask) => subtask.taskId === taskId);
  const order = existing.reduce((max, subtask) => Math.max(max, subtask.order), -1) + 1;
  const subtask: Subtask = {
    id: newSubtaskId(),
    taskId,
    title: trimmed.length > 0 ? trimmed : 'Subtask',
    completedAt: null,
    blockId: null,
    order,
  };
  await store.subtasks.save(subtask);
  return subtask;
}

export async function updateSubtaskTitleInStore(
  store: LocalStore,
  subtaskId: SubtaskId,
  title: string,
): Promise<Subtask | null> {
  const subtask = await store.subtasks.get(subtaskId);
  const trimmed = title.trim();
  if (!subtask || trimmed.length === 0) return subtask;
  const updated: Subtask = { ...subtask, title: trimmed };
  await store.subtasks.save(updated);
  return updated;
}

export async function deleteSubtaskInStore(store: LocalStore, subtaskId: SubtaskId): Promise<void> {
  await store.subtasks.delete(subtaskId);
}

export async function reorderSubtasksInStore(
  store: LocalStore,
  taskId: TaskId,
  ids: readonly SubtaskId[],
): Promise<void> {
  const subtasks = (await store.subtasks.list()).filter((subtask) => subtask.taskId === taskId);
  const position = new Map(ids.map((id, index) => [id, index]));
  const ordered = [...subtasks].sort(
    (a, b) =>
      (position.get(a.id) ?? Number.MAX_SAFE_INTEGER) - (position.get(b.id) ?? Number.MAX_SAFE_INTEGER) ||
      a.order - b.order,
  );
  for (let index = 0; index < ordered.length; index += 1) {
    const subtask = ordered[index];
    if (subtask && subtask.order !== index) await store.subtasks.save({ ...subtask, order: index });
  }
}

export async function setMusicStationInStore(
  store: LocalStore,
  station: MusicStationId | null,
  track?: string | null,
): Promise<MusicSettings> {
  if (station === null) return saveMusicSettings(store, { station: null, track: null, playing: false });
  return saveMusicSettings(store, {
    station,
    track: track ?? null,
    playing: true,
  });
}

export async function setMusicTrackInStore(store: LocalStore, track: string | null): Promise<MusicSettings> {
  return saveMusicSettings(store, { track });
}

export async function toggleMusicInStore(store: LocalStore): Promise<MusicSettings> {
  const current = await getMusicSettings(store);
  if (!current.station) return current;
  return saveMusicSettings(store, { playing: !current.playing });
}

export async function setMusicVolumeInStore(store: LocalStore, volume: number): Promise<MusicSettings> {
  const clamped = Math.max(0, Math.min(100, Math.round(volume)));
  return saveMusicSettings(store, { volume: clamped });
}

export async function setBlockRemindersEnabledInStore(store: LocalStore, enabled: boolean): Promise<ReminderSettings> {
  return saveReminderSettings(store, { enabled });
}

export async function setReminderLeadInStore(store: LocalStore, leadSeconds: number): Promise<ReminderSettings> {
  const clamped = Math.max(0, Math.min(3600, Math.round(leadSeconds)));
  return saveReminderSettings(store, { leadSeconds: clamped });
}

export async function dismissReminderInStore(
  store: LocalStore,
  key: string,
  now: Date = new Date(),
): Promise<ReminderSettings> {
  const current = await getReminderSettings(store);
  const day = toDateKey(now);
  const keys = current.dismissed.day === day ? current.dismissed.keys : [];
  if (keys.includes(key)) return current;
  return saveReminderSettings(store, { dismissed: { day, keys: [...keys, key] } });
}

export async function addNoticeInStore(
  store: LocalStore,
  input: { type: NoticeType; title: string; body: string; route?: string | null; now?: Date },
): Promise<Notice> {
  const notice: Notice = {
    id: newNoticeId(),
    type: input.type,
    title: input.title,
    body: input.body,
    route: input.route ?? null,
    createdAt: (input.now ?? new Date()).toISOString(),
    readAt: null,
  };
  await store.notices.save(notice);
  return notice;
}

export async function markNoticeReadInStore(
  store: LocalStore,
  noticeId: NoticeId,
  now: Date = new Date(),
): Promise<Notice | null> {
  const notice = await store.notices.get(noticeId);
  if (!notice) return null;
  const updated: Notice = { ...notice, readAt: notice.readAt ?? now.toISOString() };
  await store.notices.save(updated);
  return updated;
}

export async function markNotificationPermissionPrimedInStore(store: LocalStore): Promise<DesktopSettings> {
  return saveDesktopSettings(store, { notificationPermissionPrimed: true });
}

export async function recordBudgetHeadsUpInStore(
  store: LocalStore,
  key: string,
  now: Date = new Date(),
): Promise<DesktopSettings> {
  const current = await getDesktopSettings(store);
  const day = toDateKey(now);
  const keys = current.budgetHeadsUp.day === day ? current.budgetHeadsUp.keys : [];
  if (keys.includes(key)) return current;
  return saveDesktopSettings(store, { budgetHeadsUp: { day, keys: [...keys, key] } });
}

export function sessionDateKey(session: FocusSession): string {
  return dateKeyOfTimestamp(session.endedAt ?? session.startedAt);
}
