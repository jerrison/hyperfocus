import { parseBraindump, applyBraindump, type BraindumpDraft } from './braindump';
import { toDateKey } from './date';
import {
  appSettingsSchema,
  defaultAppSettings,
  defaultToolkitSettings,
  toolkitSettingsSchema,
  type AppSettings,
  type CoachProviderSettings,
  type CoachSettings,
  type DateKey,
  type DesktopAppSettings,
  type ExtensionId,
  type ExtensionToggles,
  type Goal,
  type OnboardingState,
  type PrivacySettings,
  type ProfileSettings,
  type Task,
  type TimeSettings,
  type ToolkitSettings,
} from './domain';
import {
  defaultShortcuts,
  type ShortcutAction,
  type ShortcutMap,
} from './desktop';
import { ensureSampleData, seedSampleData } from './seed';
import type { LocalStore } from './store';
import { createTask, nextOrder } from './tasks';

export async function getAppSettings(store: LocalStore): Promise<AppSettings> {
  return (await store.appSettings.get('app')) ?? defaultAppSettings;
}

export async function saveAppSettings(
  store: LocalStore,
  patch: Partial<Omit<AppSettings, 'id'>>,
): Promise<AppSettings> {
  const current = await getAppSettings(store);
  const next = appSettingsSchema.parse({ ...current, ...patch, id: 'app' });
  await store.appSettings.save(next);
  return next;
}

export async function saveProfileSettings(store: LocalStore, patch: Partial<ProfileSettings>): Promise<AppSettings> {
  const current = await getAppSettings(store);
  return saveAppSettings(store, { profile: { ...current.profile, ...patch } });
}

export async function saveTimeSettings(store: LocalStore, patch: Partial<TimeSettings>): Promise<AppSettings> {
  const current = await getAppSettings(store);
  return saveAppSettings(store, { time: { ...current.time, ...patch } });
}

export async function saveCoachSettings(store: LocalStore, patch: Partial<CoachSettings>): Promise<AppSettings> {
  const current = await getAppSettings(store);
  return saveAppSettings(store, { coach: { ...current.coach, ...patch } });
}

export async function saveCoachProviderSettings(
  store: LocalStore,
  patch: Partial<CoachProviderSettings>,
): Promise<AppSettings> {
  const current = await getAppSettings(store);
  return saveAppSettings(store, { coach: { ...current.coach, provider: { ...current.coach.provider, ...patch } } });
}

export async function saveDesktopAppSettings(
  store: LocalStore,
  patch: Partial<DesktopAppSettings>,
): Promise<AppSettings> {
  const current = await getAppSettings(store);
  return saveAppSettings(store, { desktop: { ...current.desktop, ...patch } });
}

export async function savePrivacySettings(store: LocalStore, patch: Partial<PrivacySettings>): Promise<AppSettings> {
  const current = await getAppSettings(store);
  return saveAppSettings(store, { privacy: { ...current.privacy, ...patch } });
}

export async function saveOnboardingState(
  store: LocalStore,
  patch: Partial<OnboardingState>,
): Promise<AppSettings> {
  const current = await getAppSettings(store);
  return saveAppSettings(store, { onboarding: { ...current.onboarding, ...patch } });
}

export async function completeOnboarding(
  store: LocalStore,
  choice: 'sample' | 'fresh',
  now: Date = new Date(),
): Promise<AppSettings> {
  const current = await getAppSettings(store);
  return saveAppSettings(store, {
    onboarding: {
      ...current.onboarding,
      completedAt: now.toISOString(),
      sampleDataChoice: choice,
      welcomeSeenAt: current.onboarding.welcomeSeenAt ?? now.toISOString(),
    },
  });
}

export async function resetOnboarding(store: LocalStore, sampleDataChoice: 'pending' | 'fresh' = 'pending'): Promise<AppSettings> {
  const current = await getAppSettings(store);
  return saveAppSettings(store, {
    onboarding: {
      ...current.onboarding,
      completedAt: null,
      sampleDataChoice,
      walkthroughCompletedAt: null,
      walkthroughStep: 0,
    },
  });
}

export async function completeWalkthrough(store: LocalStore, now: Date = new Date()): Promise<AppSettings> {
  const current = await getAppSettings(store);
  return saveAppSettings(store, {
    onboarding: { ...current.onboarding, walkthroughCompletedAt: now.toISOString(), walkthroughStep: 0 },
  });
}

export async function restartWalkthrough(store: LocalStore): Promise<AppSettings> {
  const current = await getAppSettings(store);
  return saveAppSettings(store, {
    onboarding: { ...current.onboarding, walkthroughCompletedAt: null, walkthroughStep: 0 },
  });
}

export async function getToolkitSettings(store: LocalStore): Promise<ToolkitSettings> {
  return (await store.toolkitSettings.get('toolkit')) ?? defaultToolkitSettings;
}

export async function saveToolkitSettings(
  store: LocalStore,
  patch: Partial<Omit<ToolkitSettings, 'id'>>,
): Promise<ToolkitSettings> {
  const current = await getToolkitSettings(store);
  const next = toolkitSettingsSchema.parse({ ...current, ...patch, id: 'toolkit' });
  await store.toolkitSettings.save(next);
  return next;
}

export async function setExtensionEnabled(
  store: LocalStore,
  extension: ExtensionId,
  enabled: boolean,
): Promise<ToolkitSettings> {
  const current = await getToolkitSettings(store);
  const extensions: ExtensionToggles = { ...current.extensions, [extension]: enabled };
  return saveToolkitSettings(store, { extensions });
}

export interface BootstrapResult {
  settings: AppSettings;
  seeded: boolean;
}

export async function bootstrapStore(
  store: LocalStore,
  todayKey: DateKey,
  now: Date = new Date(),
): Promise<BootstrapResult> {
  const settings = await getAppSettings(store);
  const onboarding = settings.onboarding;
  if (onboarding.completedAt === null) {
    if (onboarding.sampleDataChoice === 'fresh') return { settings, seeded: false };
    const seeded = await ensureSampleData(store, todayKey, now);
    return { settings, seeded };
  }
  if (onboarding.sampleDataChoice === 'sample') {
    const seeded = await ensureSampleData(store, todayKey, now);
    return { settings, seeded };
  }
  return { settings, seeded: false };
}

export async function chooseSampleData(store: LocalStore, todayKey: DateKey, now: Date = new Date()): Promise<AppSettings> {
  await seedSampleData(store, todayKey, now);
  return completeOnboarding(store, 'sample', now);
}

export async function chooseFreshStart(store: LocalStore, now: Date = new Date()): Promise<AppSettings> {
  await clearUserData(store);
  return completeOnboarding(store, 'fresh', now);
}

const USER_DATA_COLLECTIONS = [
  'seasons',
  'seasonPlans',
  'goals',
  'milestones',
  'tasks',
  'subtasks',
  'blocks',
  'focusSessions',
  'journalEntries',
  'settings',
  'focusSettings',
  'reminderSettings',
  'musicSettings',
  'desktopSettings',
  'notices',
  'coachThreads',
  'coachMessages',
  'coachMemory',
  'coachSyncs',
  'syncSessions',
  'loops',
  'loopRuns',
  'toolkitSettings',
] as const;

export async function clearUserData(store: LocalStore): Promise<void> {
  for (const collection of USER_DATA_COLLECTIONS) {
    await store[collection].clear();
  }
}

export async function startFresh(store: LocalStore): Promise<AppSettings> {
  await clearUserData(store);
  const current = await getAppSettings(store);
  return saveAppSettings(store, {
    onboarding: {
      ...current.onboarding,
      completedAt: null,
      sampleDataChoice: 'fresh',
      walkthroughCompletedAt: null,
      walkthroughStep: 0,
    },
  });
}

export function mergeShortcuts(defaults: ShortcutMap, overrides: Record<string, string>): ShortcutMap {
  const merged: ShortcutMap = { ...defaults };
  for (const action of Object.keys(defaults) as ShortcutAction[]) {
    const override = overrides[action];
    if (typeof override === 'string' && override.trim().length > 0) merged[action] = override.trim();
  }
  return merged;
}

export function effectiveShortcuts(settings: AppSettings, isMac: boolean): ShortcutMap {
  return mergeShortcuts(defaultShortcuts(isMac), settings.desktop.shortcuts);
}

function acceleratorParts(accelerator: string): { modifiers: Set<string>; key: string } {
  const tokens = accelerator.split('+').map((token) => token.trim()).filter(Boolean);
  const modifiers = new Set<string>();
  let key = '';
  for (const token of tokens) {
    const lower = token.toLowerCase();
    if (lower === 'commandorcontrol' || lower === 'cmdorctrl') {
      modifiers.add('CommandOrControl');
    } else if (lower === 'command' || lower === 'cmd' || lower === 'meta' || lower === 'super') {
      modifiers.add('Command');
    } else if (lower === 'control' || lower === 'ctrl') {
      modifiers.add('Control');
    } else if (lower === 'alt' || lower === 'option') {
      modifiers.add('Alt');
    } else if (lower === 'shift') {
      modifiers.add('Shift');
    } else {
      key = token;
    }
  }
  return { modifiers, key };
}

export function formatAccelerator(accelerator: string, isMac: boolean): string {
  const { modifiers, key } = acceleratorParts(accelerator);
  const displayKey = key.length === 1 ? key.toUpperCase() : key;
  if (isMac) {
    const hasCommand = modifiers.has('Command') || modifiers.has('CommandOrControl');
    const hasControl = modifiers.has('Control');
    const symbols: string[] = [];
    if (hasControl) symbols.push('⌃');
    if (modifiers.has('Alt')) symbols.push('⌥');
    if (modifiers.has('Shift')) symbols.push('⇧');
    if (hasCommand) symbols.push('⌘');
    return `${symbols.join('')}${displayKey}`;
  }
  const parts: string[] = [];
  if (modifiers.has('CommandOrControl') || modifiers.has('Control')) parts.push('Ctrl');
  if (modifiers.has('Command')) parts.push('Win');
  if (modifiers.has('Alt')) parts.push('Alt');
  if (modifiers.has('Shift')) parts.push('Shift');
  parts.push(displayKey);
  return parts.join('+');
}

const SPECIAL_KEYS: Record<string, string> = {
  ' ': 'Space',
  arrowup: 'Up',
  arrowdown: 'Down',
  arrowleft: 'Left',
  arrowright: 'Right',
  enter: 'Enter',
  tab: 'Tab',
  escape: 'Escape',
  backspace: 'Backspace',
  delete: 'Delete',
  home: 'Home',
  end: 'End',
  pageup: 'PageUp',
  pagedown: 'PageDown',
};

export interface ShortcutKeyEvent {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}

export function acceleratorFromKeyEvent(event: ShortcutKeyEvent, isMac: boolean): string | null {
  const lower = event.key.toLowerCase();
  if (['meta', 'control', 'alt', 'shift', 'os'].includes(lower)) return null;
  if (lower === 'escape') return null;
  const modifiers: string[] = [];
  if (isMac) {
    if (event.metaKey) modifiers.push('Command');
    if (event.ctrlKey) modifiers.push('Control');
    if (event.altKey) modifiers.push('Alt');
    if (event.shiftKey) modifiers.push('Shift');
  } else {
    if (event.ctrlKey) modifiers.push('CommandOrControl');
    if (event.altKey) modifiers.push('Alt');
    if (event.shiftKey) modifiers.push('Shift');
    if (event.metaKey) modifiers.push('Super');
  }
  const isFunctionKey = /^f([1-9]|1[0-2])$/.test(lower);
  if (modifiers.length === 0 && !isFunctionKey) return null;
  let key: string;
  if (lower.length === 1) key = lower.toUpperCase();
  else key = SPECIAL_KEYS[lower] ?? (isFunctionKey ? lower.toUpperCase() : null) ?? '';
  if (!key) return null;
  return [...modifiers, key].join('+');
}

export function findShortcutConflict(
  shortcuts: ShortcutMap,
  action: ShortcutAction,
  accelerator: string,
): ShortcutAction | null {
  const normalized = accelerator.toLowerCase();
  for (const other of Object.keys(shortcuts) as ShortcutAction[]) {
    if (other === action) continue;
    if (shortcuts[other].toLowerCase() === normalized) return other;
  }
  return null;
}

export function shortcutActionLabel(action: ShortcutAction): string {
  switch (action) {
    case 'newTask':
      return 'New task';
    case 'newJournalEntry':
      return 'New journal entry';
    case 'askCoach':
      return 'Ask your coach';
    case 'toggleWidget':
      return 'Toggle floating timer';
    case 'showMain':
      return 'Show Superfocus';
  }
}

export const SHORTCUT_ACTIONS: readonly ShortcutAction[] = [
  'newTask',
  'newJournalEntry',
  'askCoach',
  'toggleWidget',
  'showMain',
];

export interface TaskImportResult {
  tasks: Task[];
  skipped: number;
}

function parseCsvLine(line: string): string[] {
  const cells: string[] = [];
  let current = '';
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (quoted) {
      if (char === '"' && line[index + 1] === '"') {
        current += '"';
        index += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        current += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ',') {
      cells.push(current);
      current = '';
    } else {
      current += char;
    }
  }
  cells.push(current);
  return cells;
}

function parseEstimateCell(value: string): number | null {
  const trimmed = value.trim().toLowerCase();
  if (!trimmed) return null;
  const hours = /^(\d+(?:\.\d+)?)\s*h/.exec(trimmed);
  if (hours) return Math.round(Number(hours[1]) * 60);
  const minutes = /^(\d+)\s*m?/.exec(trimmed);
  if (minutes) return Number(minutes[1]);
  const numeric = Number(trimmed);
  return Number.isFinite(numeric) && numeric > 0 ? Math.round(numeric) : null;
}

function parseDeadlineCell(value: string): DateKey | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(trimmed);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}` as DateKey;
  const parsed = new Date(trimmed);
  if (!Number.isNaN(parsed.getTime())) return toDateKey(parsed);
  return null;
}

export async function importTasksFromCsv(
  store: LocalStore,
  contents: string,
  options: { now?: Date; autoAssignGoals?: boolean } = {},
): Promise<TaskImportResult> {
  const now = options.now ?? new Date();
  const goals = await store.goals.list();
  const existing = await store.tasks.list();
  const inbox = goals.find((goal) => goal.kind === 'inbox' && !goal.archived) ?? null;
  const lines = contents.replace(/\r\n/g, '\n').split('\n').filter((line) => line.trim().length > 0);
  if (lines.length === 0) return { tasks: [], skipped: 0 };
  const header = parseCsvLine(lines[0] ?? '').map((cell) => cell.trim().toLowerCase());
  const find = (...names: string[]) => header.findIndex((name) => names.includes(name));
  const titleIndex = find('title', 'name', 'task', 'content');
  const notesIndex = find('notes', 'note', 'description');
  const estimateIndex = find('estimate', 'estimated_minutes', 'minutes', 'estimate_minutes');
  const deadlineIndex = find('deadline', 'due', 'due_date', 'due date');
  const goalIndex = find('goal', 'goal_name', 'project', 'list');
  const created: Task[] = [];
  let skipped = 0;
  const startRow = titleIndex >= 0 ? 1 : 0;
  for (const line of lines.slice(startRow)) {
    const cells = parseCsvLine(line);
    const title = (titleIndex >= 0 ? cells[titleIndex] : cells[0])?.trim() ?? '';
    if (!title) {
      skipped += 1;
      continue;
    }
    const goalName = (goalIndex >= 0 ? cells[goalIndex] : '')?.trim().toLowerCase() ?? '';
    let goal: Goal | null = null;
    if (goalName) {
      goal = goals.find((item) => !item.archived && item.name.toLowerCase() === goalName) ?? null;
    }
    if (!goal && options.autoAssignGoals !== false) {
      const parsed = parseBraindump(title, { goals, todayKey: toDateKey(now), autoAssignGoals: true });
      const draft = parsed.drafts[0];
      if (draft?.goalId) goal = goals.find((item) => item.id === draft.goalId) ?? null;
    }
    if (!goal) goal = inbox;
    const task = createTask({
      title,
      notes: (notesIndex >= 0 ? cells[notesIndex] : '')?.trim() ?? '',
      estimatedMinutes: estimateIndex >= 0 ? parseEstimateCell(cells[estimateIndex] ?? '') : null,
      deadline: deadlineIndex >= 0 ? parseDeadlineCell(cells[deadlineIndex] ?? '') : null,
      goalId: goal?.id ?? null,
      order: nextOrder(existing.filter((item) => item.goalId === (goal?.id ?? null))),
      now,
    });
    await store.tasks.save(task);
    existing.push(task);
    created.push(task);
  }
  return { tasks: created, skipped };
}

export async function importTasksFromText(
  store: LocalStore,
  text: string,
  options: { now?: Date; autoAssignGoals?: boolean } = {},
): Promise<TaskImportResult> {
  const now = options.now ?? new Date();
  const goals = await store.goals.list();
  const parsed = parseBraindump(text, {
    goals,
    todayKey: toDateKey(now),
    autoAssignGoals: options.autoAssignGoals ?? true,
  });
  const drafts: BraindumpDraft[] = parsed.drafts;
  const tasks = await applyBraindump(store, drafts, now);
  return { tasks, skipped: parsed.skippedLines };
}

export async function recordTaskImport(
  store: LocalStore,
  source: string,
  count: number,
  now: Date = new Date(),
): Promise<AppSettings> {
  return saveAppSettings(store, { lastTaskImport: { source, count, at: now.toISOString() } });
}
