import {
  MUSIC_STATIONS,
  REASON_MAX_LENGTH,
  privacyBlocklistSchema,
  type DesktopCommand,
  type PrivacyBlocklist,
  type ShieldCommand,
  type SpotlightMode,
} from '@superfocus/core';
import type { ReminderCommand } from '../shared/bridge';

const CHIME_STYLES = new Set(['off', 'chime', 'bowl', 'wood', 'kalimba', 'glass', 'digital']);
const STATION_IDS = new Set<string>(MUSIC_STATIONS.map((station) => station.id));
const COMMAND_TYPES = new Set<DesktopCommand['type']>([
  'startBlock',
  'startTask',
  'pause',
  'resume',
  'finish',
  'setPomodoro',
  'toggleBlockReminders',
  'toggleAutoShow',
  'toggleWidgetMini',
  'setUpdateBlockTimes',
  'setChimeStyle',
  'setTaskFinished',
  'submitAssessment',
  'submitReflection',
  'updateNotes',
  'toggleSubtask',
  'addSubtask',
  'updateSubtask',
  'deleteSubtask',
  'reorderSubtasks',
  'selectStation',
  'selectTrack',
  'toggleMusic',
  'setMusicVolume',
  'dismissBlockEnd',
  'dismissSummary',
  'dismissReminder',
  'markNoticeRead',
  'setReminderLead',
  'openSpotlight',
  'toggleWidget',
  'showWidget',
  'hideWidget',
  'openMain',
  'quit',
]);

export function isAllowedExternalUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' || parsed.protocol === 'mailto:';
  } catch {
    return false;
  }
}

export function isInternalUrl(url: string): boolean {
  if (url.startsWith('file://') || url === 'about:blank') return true;
  const devServerUrl = process.env['ELECTRON_RENDERER_URL'];
  if (!devServerUrl) return false;
  try {
    return new URL(url).origin === new URL(devServerUrl).origin;
  } catch {
    return false;
  }
}

export function assertFiniteNumber(value: unknown, name: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`Invalid ${name}`);
  return value;
}

export function assertString(value: unknown, name: string, allowEmpty = false): string {
  if (typeof value !== 'string' || (!allowEmpty && value.length === 0)) throw new Error(`Invalid ${name}`);
  return value;
}

export function assertBoolean(value: unknown, name: string): boolean {
  if (typeof value !== 'boolean') throw new Error(`Invalid ${name}`);
  return value;
}

export function assertSpotlightMode(value: unknown): SpotlightMode {
  if (value !== 'task' && value !== 'journal' && value !== 'coach') throw new Error('Invalid spotlight mode');
  return value;
}

export function assertDateKey(value: unknown): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error('Invalid date key');
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(year ?? 0, (month ?? 1) - 1, day ?? 1);
  if (date.getFullYear() !== year || date.getMonth() !== (month ?? 1) - 1 || date.getDate() !== day) {
    throw new Error('Invalid date key');
  }
  return value;
}

export function assertRoute(value: unknown): string {
  if (typeof value !== 'string' || !value.startsWith('/')) throw new Error('Invalid route');
  return value;
}

const SHORTCUT_ACTIONS = new Set(['newTask', 'newJournalEntry', 'askCoach', 'toggleWidget', 'showMain']);

export function assertShortcutMap(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid shortcuts');
  const result: Record<string, string> = {};
  for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
    if (!SHORTCUT_ACTIONS.has(key)) throw new Error('Invalid shortcut action');
    if (typeof raw !== 'string' || raw.trim().length === 0 || raw.length > 64) {
      throw new Error('Invalid shortcut accelerator');
    }
    result[key] = raw.trim();
  }
  return result;
}

export function assertPrivacyBlocklist(value: unknown): PrivacyBlocklist {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid privacy blocklist');
  const input = value as Record<string, unknown>;
  const readList = (raw: unknown, name: string): string[] => {
    if (raw === undefined) return [];
    if (!Array.isArray(raw) || raw.length > 500) throw new Error(`Invalid ${name}`);
    return raw.map((item) => {
      if (typeof item !== 'string' || item.length > 200) throw new Error(`Invalid ${name}`);
      return item.trim();
    }).filter((item) => item.length > 0);
  };
  return privacyBlocklistSchema.parse({
    blockedIdentifiers: readList(input.blockedIdentifiers, 'blockedIdentifiers'),
    urlPatterns: readList(input.urlPatterns, 'urlPatterns'),
    useDefaults: input.useDefaults === undefined ? true : assertBoolean(input.useDefaults, 'useDefaults'),
  });
}

export function assertExportFileName(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 120) {
    throw new Error('Invalid export file name');
  }
  if (value.includes('/') || value.includes('\\') || value.includes('..') || value.startsWith('.')) {
    throw new Error('Invalid export file name');
  }
  if (!/^[A-Za-z0-9._-]+$/.test(value)) throw new Error('Invalid export file name');
  return value;
}

export function assertExternalUrl(value: unknown): string {
  if (typeof value !== 'string' || !isAllowedExternalUrl(value)) throw new Error('Invalid external URL');
  return value;
}

export function assertBudgetUsage(value: unknown): { title: string; limitMinutes: number; usedMinutes: number } {
  if (!value || typeof value !== 'object') throw new Error('Invalid budget usage');
  const input = value as Record<string, unknown>;
  const title = assertString(input.title, 'budget title').trim();
  if (title.length === 0) throw new Error('Invalid budget title');
  return {
    title,
    limitMinutes: assertFiniteNumber(input.limitMinutes, 'limitMinutes'),
    usedMinutes: assertFiniteNumber(input.usedMinutes, 'usedMinutes'),
  };
}

export function assertSize(value: unknown, name = 'size'): { width: number; height: number } {
  if (!value || typeof value !== 'object') throw new Error(`Invalid ${name}`);
  const size = value as Record<string, unknown>;
  return {
    width: assertFiniteNumber(size.width, `${name}.width`),
    height: assertFiniteNumber(size.height, `${name}.height`),
  };
}

export function assertReminderCommand(value: unknown): ReminderCommand {
  if (!value || typeof value !== 'object') throw new Error('Invalid reminder command');
  const command = value as Record<string, unknown>;
  if (command.type === 'openNotice' || command.type === 'dismissNotice') {
    return { type: command.type, noticeId: assertString(command.noticeId, 'noticeId') };
  }
  if (command.type === 'start' || command.type === 'join' || command.type === 'openSync' || command.type === 'dismiss') {
    return { type: command.type, blockId: assertString(command.blockId, 'blockId') };
  }
  throw new Error('Invalid reminder command');
}

function assertReason(value: unknown): string {
  const reason = assertString(value, 'reason');
  if (reason.length > REASON_MAX_LENGTH) throw new Error('Reason is too long');
  return reason;
}

export function assertShieldCommand(value: unknown): ShieldCommand {
  if (!value || typeof value !== 'object') throw new Error('Invalid shield command');
  const command = value as Record<string, unknown>;
  switch (command.type) {
    case 'dismiss':
    case 'unlockTimed':
    case 'pauseSession':
    case 'extendBudget':
      return { type: command.type };
    case 'unlock':
      return { type: 'unlock', reason: assertReason(command.reason) };
    case 'unlockLocal':
      return command.timed === undefined
        ? { type: 'unlockLocal' }
        : { type: 'unlockLocal', timed: assertBoolean(command.timed, 'timed') };
    case 'unlockBudgetToday':
      return { type: 'unlockBudgetToday', reason: assertReason(command.reason) };
    default:
      throw new Error('Invalid shield command');
  }
}

export function assertDesktopCommand(value: unknown): DesktopCommand {
  if (!value || typeof value !== 'object') throw new Error('Invalid command');
  const command = value as Record<string, unknown>;
  if (typeof command.type !== 'string' || !COMMAND_TYPES.has(command.type as DesktopCommand['type'])) {
    throw new Error('Invalid command');
  }
  switch (command.type) {
    case 'startBlock':
      assertString(command.blockId, 'blockId');
      if (command.occurrenceDate !== undefined && command.occurrenceDate !== null) {
        assertDateKey(command.occurrenceDate);
      }
      break;
    case 'startTask':
      assertString(command.taskId, 'taskId');
      break;
    case 'finish':
      if (command.origin !== undefined && command.origin !== 'main' && command.origin !== 'widget' && command.origin !== 'tray') {
        throw new Error('Invalid finish origin');
      }
      break;
    case 'setPomodoro': {
      if (!command.pref || typeof command.pref !== 'object') throw new Error('Invalid pomodoro');
      const pref = command.pref as Record<string, unknown>;
      assertBoolean(pref.enabled, 'pomodoro.enabled');
      assertFiniteNumber(pref.workMinutes, 'pomodoro.workMinutes');
      assertFiniteNumber(pref.breakMinutes, 'pomodoro.breakMinutes');
      break;
    }
    case 'setUpdateBlockTimes':
      assertBoolean(command.value, 'value');
      break;
    case 'setChimeStyle':
      if (typeof command.style !== 'string' || !CHIME_STYLES.has(command.style)) throw new Error('Invalid chime style');
      break;
    case 'setTaskFinished':
      assertString(command.sessionId, 'sessionId');
      assertBoolean(command.finished, 'finished');
      break;
    case 'submitAssessment':
      assertString(command.sessionId, 'sessionId');
      if (command.rating !== 'up' && command.rating !== 'down') throw new Error('Invalid rating');
      if (command.feedback !== undefined && command.feedback !== null) assertString(command.feedback, 'feedback', true);
      break;
    case 'submitReflection':
      assertString(command.sessionId, 'sessionId');
      if (command.energyRating !== null && command.energyRating !== 'energizing' && command.energyRating !== 'draining') {
        throw new Error('Invalid energy rating');
      }
      if (command.reflection !== undefined && command.reflection !== null) {
        assertString(command.reflection, 'reflection', true);
      }
      break;
    case 'updateNotes':
      assertString(command.sessionId, 'sessionId');
      assertString(command.text, 'text', true);
      break;
    case 'toggleSubtask':
    case 'deleteSubtask':
      assertString(command.subtaskId, 'subtaskId');
      break;
    case 'updateSubtask':
      assertString(command.subtaskId, 'subtaskId');
      assertString(command.title, 'title');
      break;
    case 'addSubtask':
      assertString(command.taskId, 'taskId');
      assertString(command.title, 'title');
      break;
    case 'reorderSubtasks':
      assertString(command.taskId, 'taskId');
      if (!Array.isArray(command.ids) || command.ids.some((id) => typeof id !== 'string')) {
        throw new Error('Invalid subtask ids');
      }
      break;
    case 'selectStation':
      if (command.station !== null && (typeof command.station !== 'string' || !STATION_IDS.has(command.station))) {
        throw new Error('Invalid station');
      }
      if (command.track !== undefined && command.track !== null) assertString(command.track, 'track');
      break;
    case 'selectTrack':
      if (command.track !== null) assertString(command.track, 'track');
      break;
    case 'setMusicVolume':
      assertFiniteNumber(command.volume, 'volume');
      break;
    case 'dismissBlockEnd':
    case 'dismissSummary':
      assertString(command.sessionId, 'sessionId');
      break;
    case 'dismissReminder':
      assertString(command.key, 'key');
      break;
    case 'markNoticeRead':
      assertString(command.noticeId, 'noticeId');
      break;
    case 'setReminderLead':
      assertFiniteNumber(command.leadSeconds, 'leadSeconds');
      break;
    case 'openSpotlight':
      assertSpotlightMode(command.mode);
      break;
    default:
      break;
  }
  return value as DesktopCommand;
}
