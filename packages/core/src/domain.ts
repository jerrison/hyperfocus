import { z } from 'zod';
import {
  blockIdSchema,
  focusSessionIdSchema,
  goalIdSchema,
  journalEntryIdSchema,
  milestoneIdSchema,
  noticeIdSchema,
  seasonIdSchema,
  seasonPlanIdSchema,
  subtaskIdSchema,
  taskIdSchema,
} from './ids';

export const dateKeySchema = z.iso.date();
export type DateKey = z.infer<typeof dateKeySchema>;

export const timestampSchema = z.iso.datetime({ offset: true });
export type Timestamp = z.infer<typeof timestampSchema>;

export const seasonStatusSchema = z.enum(['planning', 'active', 'completed']);
export type SeasonStatus = z.infer<typeof seasonStatusSchema>;

export const seasonSchema = z.object({
  id: seasonIdSchema,
  name: z.string().min(1),
  number: z.number().int().positive().default(1),
  startDate: dateKeySchema,
  endDate: dateKeySchema,
  status: seasonStatusSchema,
  manifesto: z.string().nullable(),
  manifestoSignerName: z.string().nullable().default(null),
  manifestoSignedAt: timestampSchema.nullable().default(null),
  wrappedAt: timestampSchema.nullable().default(null),
  keepCoachMemory: z.boolean().default(true),
  createdAt: timestampSchema,
});
export type Season = z.infer<typeof seasonSchema>;

export const goalKindSchema = z.enum(['season', 'support', 'inbox']);
export type GoalKind = z.infer<typeof goalKindSchema>;

export const goalSchema = z.object({
  id: goalIdSchema,
  name: z.string().min(1),
  kind: goalKindSchema,
  color: z.string().min(1),
  icon: z.string().min(1),
  archived: z.boolean(),
  completedAt: timestampSchema.nullable().default(null),
  order: z.number().int().nonnegative().default(0),
  createdAt: timestampSchema,
});
export type Goal = z.infer<typeof goalSchema>;

export const milestoneSchema = z.object({
  id: milestoneIdSchema,
  goalId: goalIdSchema,
  title: z.string().min(1),
  dueDate: dateKeySchema.nullable(),
  completedAt: timestampSchema.nullable(),
  order: z.number().int().nonnegative(),
  createdAt: timestampSchema,
});
export type Milestone = z.infer<typeof milestoneSchema>;

export const taskSchema = z.object({
  id: taskIdSchema,
  title: z.string().min(1),
  notes: z.string(),
  goalId: goalIdSchema.nullable(),
  milestoneId: milestoneIdSchema.nullable().default(null),
  estimatedMinutes: z.number().int().positive().nullable(),
  deadline: dateKeySchema.nullable(),
  plannedFor: dateKeySchema.nullable(),
  plannedOrder: z.number().int().nonnegative().nullable(),
  isHabit: z.boolean(),
  recurrence: z.string().nullable(),
  completedAt: timestampSchema.nullable(),
  order: z.number().int().nonnegative().default(0),
  createdAt: timestampSchema,
});
export type Task = z.infer<typeof taskSchema>;

export const subtaskSchema = z.object({
  id: subtaskIdSchema,
  taskId: taskIdSchema,
  title: z.string().min(1),
  completedAt: timestampSchema.nullable(),
  blockId: blockIdSchema.nullable(),
  order: z.number().int().nonnegative(),
});
export type Subtask = z.infer<typeof subtaskSchema>;

export const seasonPlanStepSchema = z.enum([
  'intro',
  'duration',
  'select-goals',
  'ramble',
  'followups',
  'review',
  'manifesto',
  'done',
]);
export type SeasonPlanStep = z.infer<typeof seasonPlanStepSchema>;

export const seasonPlanFollowupSchema = z.object({
  question: z.string().min(1),
  answer: z.string(),
});
export type SeasonPlanFollowup = z.infer<typeof seasonPlanFollowupSchema>;

export const seasonPlanDraftGoalSchema = z.object({
  key: z.string().min(1),
  name: z.string().min(1),
  kind: z.enum(['season', 'support']),
  color: z.string().min(1),
  icon: z.string().min(1),
});
export type SeasonPlanDraftGoal = z.infer<typeof seasonPlanDraftGoalSchema>;

export const seasonPlanSchema = z.object({
  id: seasonPlanIdSchema,
  step: seasonPlanStepSchema,
  durationWeeks: z.number().int().min(1).max(52),
  startDate: dateKeySchema,
  selectedGoalIds: z.array(goalIdSchema),
  draftGoals: z.array(seasonPlanDraftGoalSchema),
  rambleText: z.string(),
  followups: z.array(seasonPlanFollowupSchema),
  manifestoText: z.string(),
  signerName: z.string(),
  keepCoachMemory: z.boolean(),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
});
export type SeasonPlan = z.infer<typeof seasonPlanSchema>;

export const blockTypeSchema = z.enum(['task', 'event', 'protected', 'habit', 'ritual']);
export type BlockType = z.infer<typeof blockTypeSchema>;

export const ritualSchema = z.enum(['dailySync', 'weeklySync']);
export type Ritual = z.infer<typeof ritualSchema>;

export const energyRatingSchema = z.enum(['energizing', 'draining']);
export type EnergyRating = z.infer<typeof energyRatingSchema>;

export const blockSchema = z.object({
  id: blockIdSchema,
  title: z.string().min(1),
  notes: z.string(),
  type: blockTypeSchema,
  startTime: timestampSchema,
  endTime: timestampSchema,
  goalId: goalIdSchema.nullable(),
  taskId: taskIdSchema.nullable(),
  isCompleted: z.boolean(),
  isAllDay: z.boolean(),
  ritual: ritualSchema.nullable(),
  recurrence: z.string().nullable(),
  recurrenceExceptions: z.array(dateKeySchema).default([]),
  excludedFromFocusScore: z.boolean().default(false),
  energyRating: energyRatingSchema.nullable().default(null),
  reflection: z.string().nullable().default(null),
});
export type Block = z.infer<typeof blockSchema>;

export const calendarSettingsSchema = z.object({
  id: z.literal('calendar'),
  view: z.enum(['day', 'week', 'month']).default('week'),
  hourHeight: z.number().int().positive().default(72),
  timeFormat: z.enum(['24h', '12h']).default('24h'),
  sleepWakeUpMinutes: z.number().int().min(0).max(1440).default(420),
  sleepWindDownMinutes: z.number().int().min(0).max(1440).default(1380),
  protectedTimeVisible: z.boolean().default(true),
  protectedTimeMovesBlocks: z.boolean().default(true),
  showRealityLane: z.boolean().default(true),
});
export type CalendarSettings = z.infer<typeof calendarSettingsSchema>;

export const defaultCalendarSettings: CalendarSettings = calendarSettingsSchema.parse({ id: 'calendar' });

export const focusSessionStatusSchema = z.enum(['active', 'paused', 'ended']);
export type FocusSessionStatus = z.infer<typeof focusSessionStatusSchema>;

export const pomodoroSchema = z.object({
  workMinutes: z.number().int().min(1).max(240),
  breakMinutes: z.number().int().min(1).max(120),
});
export type Pomodoro = z.infer<typeof pomodoroSchema>;

export const pomodoroPreferenceSchema = pomodoroSchema.extend({
  enabled: z.boolean(),
});
export type PomodoroPreference = z.infer<typeof pomodoroPreferenceSchema>;

export const defaultPomodoroPreference: PomodoroPreference = { enabled: false, workMinutes: 25, breakMinutes: 5 };

export const focusAssessmentSchema = z.object({
  rating: z.enum(['up', 'down']),
  feedback: z.string().nullable(),
});
export type FocusAssessment = z.infer<typeof focusAssessmentSchema>;

export const focusPauseSchema = z.object({
  pausedAt: timestampSchema,
  resumedAt: timestampSchema.nullable(),
  reason: z.enum(['manual', 'break']),
  breakEndsAt: timestampSchema.nullable(),
});
export type FocusPause = z.infer<typeof focusPauseSchema>;

export const focusSessionSchema = z.object({
  id: focusSessionIdSchema,
  blockId: blockIdSchema.nullable(),
  taskId: taskIdSchema.nullable(),
  status: focusSessionStatusSchema,
  startedAt: timestampSchema,
  plannedDurationMs: z.number().int().positive().nullable(),
  pauses: z.array(focusPauseSchema),
  endedAt: timestampSchema.nullable(),
  actualFocusDurationMs: z.number().int().nonnegative().nullable(),
  pomodoro: pomodoroSchema.nullable().default(null),
  durationOffsetMs: z.number().int().default(0),
  focusQuality: z.number().int().min(0).max(100).nullable().default(null),
  label: z.string().nullable().default(null),
  assessment: focusAssessmentSchema.nullable().default(null),
  energyRating: energyRatingSchema.nullable().default(null),
  reflection: z.string().nullable().default(null),
  taskFinished: z.boolean().nullable().default(null),
  summaryDismissedAt: timestampSchema.nullable().default(null),
  blockEndDismissed: z.boolean().default(false),
  occurrenceDate: dateKeySchema.nullable().default(null),
});
export type FocusSession = z.infer<typeof focusSessionSchema>;

export const chimeStyleSchema = z.enum(['off', 'chime', 'bowl', 'wood', 'kalimba', 'glass', 'digital']);
export type ChimeStyle = z.infer<typeof chimeStyleSchema>;

export const focusSettingsSchema = z.object({
  id: z.literal('focus'),
  pomodoro: pomodoroPreferenceSchema.default(defaultPomodoroPreference),
  updateBlockTimes: z.boolean().default(true),
  autoShowWidget: z.boolean().default(true),
  widgetMini: z.boolean().default(true),
  chimeStyle: chimeStyleSchema.default('chime'),
});
export type FocusSettings = z.infer<typeof focusSettingsSchema>;

export const defaultFocusSettings: FocusSettings = focusSettingsSchema.parse({ id: 'focus' });

export const dismissedKeysSchema = z.object({
  day: dateKeySchema,
  keys: z.array(z.string()),
});
export type DismissedKeys = z.infer<typeof dismissedKeysSchema>;

export const reminderSettingsSchema = z.object({
  id: z.literal('reminders'),
  enabled: z.boolean().default(true),
  leadSeconds: z.number().int().min(0).max(3600).default(120),
  dismissed: dismissedKeysSchema.default({ day: '1970-01-01', keys: [] }),
});
export type ReminderSettings = z.infer<typeof reminderSettingsSchema>;

export const defaultReminderSettings: ReminderSettings = reminderSettingsSchema.parse({ id: 'reminders' });

export const musicStationIdSchema = z.enum([
  'lofi',
  'electronic',
  'synthwave',
  'cinematic',
  'ambient',
  'office',
  'deep-focus',
]);
export type MusicStationId = z.infer<typeof musicStationIdSchema>;

export const musicSettingsSchema = z.object({
  id: z.literal('music'),
  volume: z.number().int().min(0).max(100).default(30),
  station: musicStationIdSchema.nullable().default(null),
  track: z.string().nullable().default(null),
  playing: z.boolean().default(false),
});
export type MusicSettings = z.infer<typeof musicSettingsSchema>;

export const defaultMusicSettings: MusicSettings = musicSettingsSchema.parse({ id: 'music' });

export const desktopSettingsSchema = z.object({
  id: z.literal('desktop'),
  notificationPermissionPrimed: z.boolean().default(false),
  budgetHeadsUp: dismissedKeysSchema.default({ day: '1970-01-01', keys: [] }),
  summaryOwner: z.enum(['main', 'widget']).nullable().default(null),
  summaryMigrationDone: z.boolean().default(false),
});
export type DesktopSettings = z.infer<typeof desktopSettingsSchema>;

export const defaultDesktopSettings: DesktopSettings = desktopSettingsSchema.parse({ id: 'desktop' });

export const noticeTypeSchema = z.enum(['meeting_report', 'writing_report', 'coach_reminder', 'budget', 'system']);
export type NoticeType = z.infer<typeof noticeTypeSchema>;

export const noticeSchema = z.object({
  id: noticeIdSchema,
  type: noticeTypeSchema,
  title: z.string().min(1),
  body: z.string(),
  route: z.string().nullable().default(null),
  createdAt: timestampSchema,
  readAt: timestampSchema.nullable().default(null),
});
export type Notice = z.infer<typeof noticeSchema>;

export const journalEntryKindSchema = z.enum(['note', 'reflection', 'unlockReason', 'imported']);
export type JournalEntryKind = z.infer<typeof journalEntryKindSchema>;

export const journalEntrySchema = z.object({
  id: journalEntryIdSchema,
  body: z.string(),
  date: dateKeySchema,
  kind: journalEntryKindSchema,
  createdAt: timestampSchema,
});
export type JournalEntry = z.infer<typeof journalEntrySchema>;
