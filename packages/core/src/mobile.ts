import { addDays, dateKeyOfTimestamp, toDateKey, timestampFor } from './date';
import {
  defaultMobileSettings,
  mobileSettingsSchema,
  type Block,
  type DateKey,
  type FocusSession,
  type Goal,
  type MobileBlockingSettings,
  type MobileNotificationSettings,
  type MobileQuietHours,
  type MobileSettings,
  type MobileWidgetSettings,
  type Notice,
  type Task,
} from './domain';
import { focusedMsFromSession } from './focus';
import { computeFocusScore } from './focusScore';
import { expandBlocks } from './recurrence';
import type { LocalStore } from './store';
import { isTaskCompletedOn } from './tasks';

export const MOBILE_OWN_PACKAGE = 'me.superfocus.clone';

export const MOBILE_EXEMPT_PACKAGES: readonly string[] = [
  MOBILE_OWN_PACKAGE,
  'com.android.systemui',
  'com.android.launcher',
  'com.android.launcher2',
  'com.android.launcher3',
  'com.google.android.apps.nexuslauncher',
  'com.android.inputmethod.latin',
  'com.google.android.inputmethod.latin',
  'com.android.dialer',
  'com.google.android.dialer',
  'com.android.server.telecom',
  'com.android.phone',
  'com.android.settings',
  'com.android.permissioncontroller',
  'com.google.android.permissioncontroller',
  'com.android.intentresolver',
  'com.android.documentsui',
];

export async function getMobileSettings(store: LocalStore): Promise<MobileSettings> {
  return (await store.mobileSettings.get('mobile')) ?? defaultMobileSettings;
}

export interface MobileSettingsPatch {
  blocking?: Partial<MobileBlockingSettings>;
  notifications?: Partial<Omit<MobileNotificationSettings, 'quietHours'>> & {
    quietHours?: Partial<MobileNotificationSettings['quietHours']>;
  };
  widgets?: Partial<MobileWidgetSettings>;
}

export async function saveMobileSettings(store: LocalStore, patch: MobileSettingsPatch): Promise<MobileSettings> {
  const current = await getMobileSettings(store);
  const notificationsPatch = patch.notifications ?? {};
  const next = mobileSettingsSchema.parse({
    ...current,
    blocking: { ...current.blocking, ...(patch.blocking ?? {}) },
    notifications: {
      ...current.notifications,
      ...notificationsPatch,
      quietHours: { ...current.notifications.quietHours, ...(notificationsPatch.quietHours ?? {}) },
    },
    widgets: { ...current.widgets, ...(patch.widgets ?? {}) },
  });
  await store.mobileSettings.save(next);
  return next;
}

export function isExemptMobilePackage(packageName: string, ownPackage: string = MOBILE_OWN_PACKAGE): boolean {
  if (packageName === ownPackage) return true;
  if (MOBILE_EXEMPT_PACKAGES.includes(packageName)) return true;
  return packageName.startsWith('android') || packageName.startsWith('com.android.systemui');
}

export function isAppBlockedByMobileSettings(
  settings: Pick<MobileSettings, 'blocking'>,
  packageName: string,
  options: { ownPackage?: string } = {},
): boolean {
  if (!settings.blocking.enabled) return false;
  if (isExemptMobilePackage(packageName, options.ownPackage ?? MOBILE_OWN_PACKAGE)) return false;
  const listed = settings.blocking.apps.some((app) => app.packageName === packageName);
  if (settings.blocking.mode === 'allow') {
    if (settings.blocking.apps.length === 0) return false;
    return !listed;
  }
  return listed;
}

export interface MobileReminder {
  id: string;
  blockId: string;
  occurrenceDate: DateKey;
  title: string;
  body: string;
  atMs: number;
  startMs: number;
  startMinutes: number;
  leadSeconds: number;
  goalId: string | null;
  recurrence: string | null;
  recurrenceExceptions: DateKey[];
  seriesStartDate: DateKey;
  clock24: boolean;
}

function formatMinutes(minutes: number, clock24: boolean): string {
  const total = ((Math.round(minutes) % 1440) + 1440) % 1440;
  const hours = Math.floor(total / 60);
  const mins = total % 60;
  if (clock24) return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}`;
  const suffix = hours < 12 ? 'AM' : 'PM';
  const hour12 = hours % 12 === 0 ? 12 : hours % 12;
  return `${hour12}:${String(mins).padStart(2, '0')} ${suffix}`;
}

function leadCopy(leadSeconds: number): string {
  if (leadSeconds <= 0) return 'Starts now';
  if (leadSeconds % 60 === 0) {
    const minutes = leadSeconds / 60;
    return `Starts in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`;
  }
  return `Starts in ${leadSeconds} seconds`;
}

export interface ReminderScheduleInput {
  blocks: readonly Block[];
  from: Date;
  leadSeconds: number;
  enabled: boolean;
  horizonHours?: number;
  clock24?: boolean;
  quietHours?: MobileQuietHours;
}

export function isInQuietHours(atMs: number, quietHours: MobileQuietHours | null | undefined): boolean {
  if (!quietHours?.enabled) return false;
  const start = ((Math.round(quietHours.startMinutes) % 1440) + 1440) % 1440;
  const end = ((Math.round(quietHours.endMinutes) % 1440) + 1440) % 1440;
  if (start === end) return false;
  const date = new Date(atMs);
  const minutes = date.getHours() * 60 + date.getMinutes();
  if (start < end) return minutes >= start && minutes < end;
  return minutes >= start || minutes < end;
}

export function buildReminderSchedule(input: ReminderScheduleInput): MobileReminder[] {
  if (!input.enabled) return [];
  const fromMs = input.from.getTime();
  const horizonHours = input.horizonHours ?? 48;
  const horizonMs = horizonHours * 60 * 60 * 1000;
  const fromKey = toDateKey(input.from);
  const horizonEndKey = addDays(fromKey, Math.ceil(horizonHours / 24) + 1);
  const farEndKey = addDays(fromKey, 366);
  const recurringBlocks = input.blocks.filter((block) => block.recurrence);
  const singleBlocks = input.blocks.filter((block) => !block.recurrence);
  const horizonOccurrences = expandBlocks([...recurringBlocks], fromKey, horizonEndKey);
  const recurringWithHorizon = new Set(horizonOccurrences.map((occurrence) => occurrence.block.id));
  const nextBeyondHorizon = recurringBlocks.flatMap((block) => {
    if (recurringWithHorizon.has(block.id)) return [];
    const next = expandBlocks([block], fromKey, farEndKey).find(
      (occurrence) => Date.parse(timestampFor(occurrence.dateKey, occurrence.startMinutes)) - input.leadSeconds * 1_000 > fromMs,
    );
    return next ? [next] : [];
  });
  const beyondKeys = new Set(nextBeyondHorizon.map((occurrence) => `${occurrence.block.id}:${occurrence.dateKey}`));
  const occurrences = [
    ...expandBlocks([...singleBlocks], fromKey, farEndKey),
    ...horizonOccurrences,
    ...nextBeyondHorizon,
  ];
  const leadMs = input.leadSeconds * 1_000;
  const clock24 = input.clock24 ?? true;
  const seen = new Set<string>();
  const reminders: MobileReminder[] = [];
  for (const occurrence of occurrences) {
    const block = occurrence.block;
    if (block.isAllDay || block.isCompleted || block.type === 'protected') continue;
    const startMs = Date.parse(timestampFor(occurrence.dateKey, occurrence.startMinutes));
    const atMs = startMs - leadMs;
    if (atMs <= fromMs) continue;
    if (isInQuietHours(atMs, input.quietHours)) continue;
    const id = `${block.id}:${occurrence.dateKey}`;
    if (block.recurrence && atMs > fromMs + horizonMs && !beyondKeys.has(id)) continue;
    if (seen.has(id)) continue;
    seen.add(id);
    reminders.push({
      id,
      blockId: block.id,
      occurrenceDate: occurrence.dateKey,
      title: block.title,
      body: `${leadCopy(input.leadSeconds)} · ${formatMinutes(occurrence.startMinutes, clock24)}`,
      atMs,
      startMs,
      startMinutes: occurrence.startMinutes,
      leadSeconds: input.leadSeconds,
      goalId: block.goalId,
      recurrence: block.recurrence,
      recurrenceExceptions: block.recurrenceExceptions,
      seriesStartDate: toDateKey(new Date(block.startTime)),
      clock24,
    });
  }
  return reminders.sort((a, b) => a.atMs - b.atMs || a.id.localeCompare(b.id));
}

export interface WidgetScheduleItem {
  id: string;
  blockId: string;
  occurrenceDate: DateKey;
  title: string;
  timeLabel: string;
  startMinutes: number;
  endMinutes: number;
  goalColor: string | null;
  completed: boolean;
}

export interface WidgetSchedule {
  next: WidgetScheduleItem | null;
  items: WidgetScheduleItem[];
}

export interface WidgetProgress {
  focusScore: number;
  focusedMinutes: number;
  completedBlocks: number;
  totalBlocks: number;
  habitsDone: number;
  habitsTotal: number;
}

export interface WidgetHabit {
  id: string;
  title: string;
  color: string | null;
  completedToday: boolean;
  streak: number;
  last7: boolean[];
}

export interface WidgetHabitGrid {
  days: DateKey[];
  habits: { id: string; title: string; color: string | null; cells: boolean[] }[];
}

export interface WidgetSnapshot {
  generatedAt: string;
  todayKey: DateKey;
  enabled: boolean;
  schedule: WidgetSchedule;
  progress: WidgetProgress;
  habits: WidgetHabit[];
  habitGrid: WidgetHabitGrid;
}

export interface WidgetSnapshotInput {
  todayKey: DateKey;
  now: Date;
  blocks: readonly Block[];
  tasks: readonly Task[];
  goals: readonly Goal[];
  focusSessions: readonly FocusSession[];
  clock24?: boolean;
  enabled?: boolean;
}

function lastDays(todayKey: DateKey, count: number): DateKey[] {
  return Array.from({ length: count }, (_, index) => addDays(todayKey, index - (count - 1)));
}

function habitStreak(task: Task, todayKey: DateKey): number {
  let streak = 0;
  let cursor = todayKey;
  if (!isTaskCompletedOn(task, cursor)) cursor = addDays(cursor, -1);
  while (isTaskCompletedOn(task, cursor)) {
    streak += 1;
    cursor = addDays(cursor, -1);
  }
  return streak;
}

export function buildWidgetSnapshot(input: WidgetSnapshotInput): WidgetSnapshot {
  const { todayKey, now, blocks, tasks, goals, focusSessions } = input;
  const clock24 = input.clock24 ?? true;
  const archivedGoalIds = new Set(goals.filter((goal) => goal.archived).map((goal) => goal.id));
  const goalById = new Map(goals.map((goal) => [goal.id, goal]));
  const nowMinutes = now.getHours() * 60 + now.getMinutes();

  const occurrences = expandBlocks([...blocks], todayKey, todayKey)
    .filter(
      (occurrence) =>
        occurrence.dateKey === todayKey &&
        !occurrence.block.isAllDay &&
        occurrence.block.type !== 'protected' &&
        (!occurrence.block.goalId || !archivedGoalIds.has(occurrence.block.goalId)),
    )
    .sort((a, b) => a.startMinutes - b.startMinutes || a.block.title.localeCompare(b.block.title));
  const items: WidgetScheduleItem[] = occurrences.map((occurrence) => {
    const goal = occurrence.block.goalId ? goalById.get(occurrence.block.goalId) : undefined;
    return {
      id: `${occurrence.block.id}:${occurrence.dateKey}`,
      blockId: occurrence.block.id,
      occurrenceDate: occurrence.dateKey,
      title: occurrence.block.title,
      timeLabel: formatMinutes(occurrence.startMinutes, clock24),
      startMinutes: occurrence.startMinutes,
      endMinutes: occurrence.endMinutes,
      goalColor: goal?.color ?? null,
      completed: occurrence.block.isCompleted,
    };
  });
  const next = items.find((item) => !item.completed && item.endMinutes > nowMinutes) ?? null;

  const score = computeFocusScore({ dateKey: todayKey, blocks: [...blocks], tasks: [...tasks] });
  let focusedMs = 0;
  for (const session of focusSessions) {
    if (session.status === 'ended') {
      if (session.endedAt && dateKeyOfTimestamp(session.endedAt) === todayKey) {
        focusedMs += session.actualFocusDurationMs ?? 0;
      }
    } else if (session.startedAt && dateKeyOfTimestamp(session.startedAt) === todayKey) {
      focusedMs += focusedMsFromSession(session, now.getTime());
    }
  }

  const habitTasks = tasks
    .filter((task) => task.isHabit && (!task.goalId || !archivedGoalIds.has(task.goalId)))
    .sort((a, b) => a.order - b.order || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  const days = lastDays(todayKey, 7);
  const habits: WidgetHabit[] = habitTasks.map((task) => {
    const goal = task.goalId ? goalById.get(task.goalId) : undefined;
    return {
      id: task.id,
      title: task.title,
      color: goal?.color ?? null,
      completedToday: isTaskCompletedOn(task, todayKey),
      streak: habitStreak(task, todayKey),
      last7: days.map((day) => isTaskCompletedOn(task, day)),
    };
  });
  const habitGrid: WidgetHabitGrid = {
    days,
    habits: habits.map((habit) => ({ id: habit.id, title: habit.title, color: habit.color, cells: habit.last7 })),
  };

  return {
    generatedAt: now.toISOString(),
    todayKey,
    enabled: input.enabled ?? true,
    schedule: { next, items },
    progress: {
      focusScore: score.score,
      focusedMinutes: Math.round(focusedMs / 60_000),
      completedBlocks: score.detail.completedBlocks,
      totalBlocks: score.detail.totalBlocks,
      habitsDone: habits.filter((habit) => habit.completedToday).length,
      habitsTotal: habits.length,
    },
    habits,
    habitGrid,
  };
}

export type MobileTab = 'calendar' | 'tasks' | 'coach' | 'journal' | 'stats' | 'focus' | 'settings' | 'blocking' | 'braindump';

export interface MobileIntent {
  action?: string | null;
  tab?: string | null;
  blockId?: string | null;
  occurrenceDate?: string | null;
  taskId?: string | null;
  text?: string | null;
  image?: string | null;
  url?: string | null;
}

export interface MobileIntentResult {
  tab: MobileTab | null;
  openBlock: { blockId: string; occurrenceDate: DateKey | null } | null;
  brainDumpText: string | null;
  brainDumpImage: string | null;
  toggleHabitId: string | null;
  startFocusBlockId: string | null;
  openTaskId: string | null;
  focusAction: 'pause' | 'end' | null;
  quickAdd: boolean;
  openReportId: string | null;
}

const TAB_NAMES: readonly MobileTab[] = [
  'calendar',
  'tasks',
  'coach',
  'journal',
  'stats',
  'focus',
  'settings',
  'blocking',
  'braindump',
];

function asTab(value: string | null | undefined): MobileTab | null {
  return value && (TAB_NAMES as readonly string[]).includes(value) ? (value as MobileTab) : null;
}

function asDateKey(value: string | null | undefined): DateKey | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year ?? 0, (month ?? 1) - 1, day ?? 1));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== (month ?? 1) - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return value as DateKey;
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function resolveMobileIntent(intent: MobileIntent | null | undefined): MobileIntentResult {
  const result: MobileIntentResult = {
    tab: null,
    openBlock: null,
    brainDumpText: null,
    brainDumpImage: null,
    toggleHabitId: null,
    startFocusBlockId: null,
    openTaskId: null,
    focusAction: null,
    quickAdd: false,
    openReportId: null,
  };
  if (!intent) return result;
  const action = (intent.action ?? '').trim();
  if (action === 'pauseFocus' || action === 'endFocus') {
    result.tab = 'focus';
    result.focusAction = action === 'pauseFocus' ? 'pause' : 'end';
    return result;
  }
  if (action === 'share' || action === 'SEND') {
    const text = (intent.text ?? '').trim();
    result.tab = 'braindump';
    result.brainDumpText = text || null;
    result.brainDumpImage = intent.image ?? null;
    return result;
  }
  if (action === 'toggleHabit' && intent.taskId) {
    result.tab = 'tasks';
    result.toggleHabitId = intent.taskId;
    return result;
  }
  if (action === 'openBlock' && intent.blockId) {
    result.tab = 'calendar';
    result.openBlock = { blockId: intent.blockId, occurrenceDate: asDateKey(intent.occurrenceDate) };
    return result;
  }
  if (action === 'startFocus' && intent.blockId) {
    result.tab = 'focus';
    result.startFocusBlockId = intent.blockId;
    return result;
  }
  if (action === 'openTask' && intent.taskId) {
    result.tab = 'tasks';
    result.openTaskId = intent.taskId;
    return result;
  }
  if (action === 'openTab') {
    result.tab = asTab(intent.tab);
    return result;
  }
  const url = (intent.url ?? '').trim();
  if (url.startsWith('superfocus://')) {
    const withoutScheme = url.slice('superfocus://'.length);
    const [pathPart, queryPart = ''] = withoutScheme.split('?');
    const segments = (pathPart ?? '').split('/').filter(Boolean);
    const params = new URLSearchParams(queryPart);
    const head = segments[0] ?? '';
    if (head === 'block' && segments[1]) {
      result.tab = 'calendar';
      result.openBlock = { blockId: safeDecode(segments[1]), occurrenceDate: asDateKey(params.get('date')) };
    } else if (head === 'focus' && (segments[1] === 'pause' || segments[1] === 'end')) {
      result.tab = 'focus';
      result.focusAction = segments[1] === 'pause' ? 'pause' : 'end';
    } else if (head === 'focus' && segments[1]) {
      result.tab = 'focus';
      result.startFocusBlockId = safeDecode(segments[1]);
    } else if (head === 'habit' && segments[1]) {
      result.tab = 'tasks';
      result.toggleHabitId = safeDecode(segments[1]);
    } else if (head === 'task' && segments[1]) {
      result.tab = 'tasks';
      result.openTaskId = safeDecode(segments[1]);
    } else if (head === 'braindump') {
      result.tab = 'braindump';
      result.brainDumpText = params.get('text');
    } else if (head === 'quick-add' || head === 'quickadd') {
      result.quickAdd = true;
    } else if (head === 'report' && segments[1]) {
      result.tab = 'coach';
      result.openReportId = safeDecode(segments[1]);
    } else if (head === 'coach' && params.get('report')) {
      result.tab = 'coach';
      result.openReportId = safeDecode(params.get('report') ?? '');
    } else {
      result.tab = asTab(head);
    }
    return result;
  }
  if (intent.text && intent.text.trim()) {
    result.tab = 'braindump';
    result.brainDumpText = intent.text.trim();
  } else if (intent.tab) {
    result.tab = asTab(intent.tab);
  }
  return result;
}

export function mobileShareUrl(text: string): string {
  return `superfocus://braindump?text=${encodeURIComponent(text)}`;
}

export function mobileReportUrl(reportId: string): string {
  return `superfocus://report/${encodeURIComponent(reportId)}`;
}

export interface MobileReportNotification {
  id: string;
  reportId: string;
  title: string;
  body: string;
  url: string;
}

const MOBILE_REPORT_NOTICE_TYPES = new Set(['meeting_report', 'writing_report', 'weekly_report', 'season_report']);

export function mobileReportNotifications(
  notices: readonly Notice[],
  settings: Pick<MobileNotificationSettings, 'reportNotifications' | 'hideDetails'>,
): MobileReportNotification[] {
  if (!settings.reportNotifications) return [];
  return notices
    .filter((notice) => !notice.readAt && notice.reportId && MOBILE_REPORT_NOTICE_TYPES.has(notice.type))
    .map((notice) => ({
      id: `${notice.id}:${settings.hideDetails ? 'hidden' : 'detail'}`,
      reportId: notice.reportId ?? '',
      title: settings.hideDetails ? 'Superfocus' : notice.title,
      body: settings.hideDetails ? 'A new report is ready.' : notice.body,
      url: mobileReportUrl(notice.reportId ?? ''),
    }));
}

export function mobileBlockUrl(blockId: string, occurrenceDate?: DateKey | null): string {
  return occurrenceDate
    ? `superfocus://block/${encodeURIComponent(blockId)}?date=${occurrenceDate}`
    : `superfocus://block/${encodeURIComponent(blockId)}`;
}
