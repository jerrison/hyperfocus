import { z } from 'zod';
import {
  attentionBudgetLimitIdSchema,
  blockIdSchema,
  blockingPresetIdSchema,
  blockingUnlockIdSchema,
  coachMemoryIdSchema,
  coachMessageIdSchema,
  coachTargetIdSchema,
  coachThreadIdSchema,
  compassAssessmentIdSchema,
  compassRecommendationIdSchema,
  focusSessionIdSchema,
  goalIdSchema,
  journalEntryIdSchema,
  loopIdSchema,
  loopRunIdSchema,
  milestoneIdSchema,
  noticeIdSchema,
  reportIdSchema,
  seasonIdSchema,
  seasonPlanIdSchema,
  subtaskIdSchema,
  syncSessionIdSchema,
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
  completionDates: z.array(dateKeySchema).default([]),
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

export const blockSourceSchema = z.enum(['local', 'systemCalendar']);
export type BlockSource = z.infer<typeof blockSourceSchema>;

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
  source: blockSourceSchema.default('local'),
  externalId: z.string().nullable().default(null),
});
export type Block = z.infer<typeof blockSchema>;

export const protectedTimeScopeSchema = z.enum(['full-week', 'remaining-week', 'today']);
export type ProtectedTimeScope = z.infer<typeof protectedTimeScopeSchema>;

export const calendarSettingsSchema = z.object({
  id: z.literal('calendar'),
  view: z.enum(['day', 'threeDays', 'week', 'month']).default('week'),
  hourHeight: z.number().int().positive().default(72),
  timeFormat: z.enum(['24h', '12h']).default('24h'),
  sleepWakeUpMinutes: z.number().int().min(0).max(1440).default(420),
  sleepWindDownMinutes: z.number().int().min(0).max(1440).default(1380),
  protectedTimeVisible: z.boolean().default(true),
  protectedTimeMovesBlocks: z.boolean().default(true),
  protectedTimeScope: protectedTimeScopeSchema.default('full-week'),
  showScheduledTasks: z.boolean().default(true),
  showTasksFinishedToday: z.boolean().default(true),
  showAllFinishedTasks: z.boolean().default(false),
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

export const privacyBlocklistSchema = z.object({
  blockedIdentifiers: z.array(z.string()).default([]),
  urlPatterns: z.array(z.string()).default([]),
  useDefaults: z.boolean().default(true),
});
export type PrivacyBlocklist = z.infer<typeof privacyBlocklistSchema>;

export const defaultPrivacyBlocklist: PrivacyBlocklist = privacyBlocklistSchema.parse({});

export const trackingSettingsSchema = z.object({
  privacyBlocklist: privacyBlocklistSchema.default(defaultPrivacyBlocklist),
  didSeedDefaultBlockedApps: z.boolean().default(false),
  didPromptScreenRecording: z.boolean().default(false),
  introSeen: z.boolean().default(false),
  trackingSinceMs: z.number().int().nonnegative().nullable().default(null),
});
export type TrackingSettings = z.infer<typeof trackingSettingsSchema>;

export const defaultTrackingSettings: TrackingSettings = trackingSettingsSchema.parse({});

export const desktopSettingsSchema = z.object({
  id: z.literal('desktop'),
  notificationPermissionPrimed: z.boolean().default(false),
  budgetHeadsUp: dismissedKeysSchema.default({ day: '1970-01-01', keys: [] }),
  summaryOwner: z.enum(['main', 'widget']).nullable().default(null),
  summaryMigrationDone: z.boolean().default(false),
  tracking: trackingSettingsSchema.default(defaultTrackingSettings),
});
export type DesktopSettings = z.infer<typeof desktopSettingsSchema>;

export const defaultDesktopSettings: DesktopSettings = desktopSettingsSchema.parse({ id: 'desktop' });

export const noticeTypeSchema = z.enum([
  'meeting_report',
  'writing_report',
  'weekly_report',
  'season_report',
  'coach_reminder',
  'budget',
  'system',
]);
export type NoticeType = z.infer<typeof noticeTypeSchema>;

export const noticeSchema = z.object({
  id: noticeIdSchema,
  type: noticeTypeSchema,
  title: z.string().min(1),
  body: z.string(),
  route: z.string().nullable().default(null),
  reportId: z.string().nullable().optional(),
  createdAt: timestampSchema,
  readAt: timestampSchema.nullable().default(null),
});
export type Notice = z.infer<typeof noticeSchema>;

export const journalEntryKindSchema = z.enum(['note', 'reflection', 'unlockReason', 'imported']);
export type JournalEntryKind = z.infer<typeof journalEntryKindSchema>;

export const journalEntrySourceSchema = z.enum([
  'local',
  'day_one',
  'apple_journal',
  'notion',
  'obsidian',
  'evernote',
  'google_keep',
  'daylio',
  'bear',
  'apple_notes',
  'markdown',
  'json',
  'html',
  'csv',
]);
export type JournalEntrySource = z.infer<typeof journalEntrySourceSchema>;

export const journalEntryFormatSchema = z.enum(['plain', 'markdown']);
export type JournalEntryFormat = z.infer<typeof journalEntryFormatSchema>;

export const journalAttachmentSchema = z.object({
  id: z.string().min(1),
  kind: z.enum(['photo', 'voice']),
  dataUrl: z.string().min(1),
  name: z.string().default(''),
  mimeType: z.string().default(''),
  durationMs: z.number().int().nonnegative().nullable().default(null),
  transcript: z.string().nullable().default(null),
  createdAt: timestampSchema,
});
export type JournalAttachment = z.infer<typeof journalAttachmentSchema>;

export const journalEntrySchema = z.object({
  id: journalEntryIdSchema,
  body: z.string(),
  date: dateKeySchema,
  kind: journalEntryKindSchema,
  createdAt: timestampSchema,
  updatedAt: timestampSchema.nullable().default(null),
  title: z.string().nullable().default(null),
  format: journalEntryFormatSchema.default('plain'),
  showOnCalendar: z.boolean().default(false),
  tags: z.array(z.string()).default([]),
  attachments: z.array(journalAttachmentSchema).default([]),
  source: journalEntrySourceSchema.default('local'),
  externalId: z.string().nullable().default(null),
});
export type JournalEntry = z.infer<typeof journalEntrySchema>;

export const coachThreadKindSchema = z.enum(['chat', 'dailySync', 'weeklySync', 'loop', 'kickoff']);
export type CoachThreadKind = z.infer<typeof coachThreadKindSchema>;

export const coachThreadSchema = z.object({
  id: coachThreadIdSchema,
  title: z.string().min(1),
  kind: coachThreadKindSchema.default('chat'),
  loopId: loopIdSchema.nullable().default(null),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
});
export type CoachThread = z.infer<typeof coachThreadSchema>;

export const coachProposalKindSchema = z.enum(['createBlock', 'moveBlock', 'completeTask', 'createTask']);
export type CoachProposalKind = z.infer<typeof coachProposalKindSchema>;

export const coachProposalSchema = z.object({
  id: z.string().min(1),
  kind: coachProposalKindSchema,
  title: z.string().min(1),
  detail: z.string().default(''),
  status: z.enum(['pending', 'kept', 'skipped']).default('pending'),
  payload: z.record(z.string(), z.unknown()).default({}),
});
export type CoachProposal = z.infer<typeof coachProposalSchema>;

export const coachMessageSchema = z.object({
  id: coachMessageIdSchema,
  threadId: coachThreadIdSchema,
  role: z.enum(['user', 'coach']),
  body: z.string(),
  createdAt: timestampSchema,
  suggestions: z.array(z.string()).default([]),
  proposal: coachProposalSchema.nullable().default(null),
  attachments: z.array(journalAttachmentSchema).default([]),
  source: z.enum(['local', 'llm']).default('local'),
});
export type CoachMessage = z.infer<typeof coachMessageSchema>;

export const coachMemoryEntrySchema = z.object({
  id: coachMemoryIdSchema,
  questionKey: z.string().nullable().default(null),
  text: z.string().min(1),
  kind: z.enum(['fact', 'preference', 'correction']).default('fact'),
  source: z.enum(['answer', 'chat', 'manual']).default('manual'),
  createdAt: timestampSchema,
  updatedAt: timestampSchema.nullable().default(null),
});
export type CoachMemoryEntry = z.infer<typeof coachMemoryEntrySchema>;

export const coachSyncKindSchema = z.enum(['daily', 'weekly']);
export type CoachSyncKind = z.infer<typeof coachSyncKindSchema>;

export const coachSyncSchema = z.object({
  id: z.string().min(1),
  kind: coachSyncKindSchema,
  name: z.string().min(1),
  enabled: z.boolean().default(true),
  time: z.string().regex(/^\d{2}:\d{2}$/).default('08:00'),
  weekdays: z.array(z.number().int().min(0).max(6)).default([1, 2, 3, 4, 5]),
  instructions: z.string().default(''),
  builtIn: z.boolean().default(false),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
});
export type CoachSync = z.infer<typeof coachSyncSchema>;

export const syncAnswerSchema = z.object({
  question: z.string(),
  answer: z.string(),
});
export type SyncAnswer = z.infer<typeof syncAnswerSchema>;

export const syncSessionSchema = z.object({
  id: syncSessionIdSchema,
  kind: coachSyncKindSchema,
  syncId: z.string().nullable().default(null),
  date: dateKeySchema,
  threadId: coachThreadIdSchema.nullable().default(null),
  status: z.enum(['in_progress', 'completed']).default('in_progress'),
  answers: z.array(syncAnswerSchema).default([]),
  summary: z.string().nullable().default(null),
  startedAt: timestampSchema,
  completedAt: timestampSchema.nullable().default(null),
});
export type SyncSession = z.infer<typeof syncSessionSchema>;

export const reportKindSchema = z.enum(['meeting', 'writing', 'weekly', 'season']);
export type ReportKind = z.infer<typeof reportKindSchema>;

export const reportSourceSchema = z.enum(['paste', 'fathom', 'grain', 'granola', 'zoom', 'gmail', 'slack', 'coach']);
export type ReportSource = z.infer<typeof reportSourceSchema>;

export const reportActionItemSchema = z.object({
  id: z.string().min(1),
  text: z.string().min(1),
  taskId: taskIdSchema.nullable().default(null),
});
export type ReportActionItem = z.infer<typeof reportActionItemSchema>;

export const reportTargetGradeSchema = z.object({
  targetId: coachTargetIdSchema,
  label: z.string().min(1),
  score: z.number().int().min(1).max(5),
  note: z.string().default(''),
});
export type ReportTargetGrade = z.infer<typeof reportTargetGradeSchema>;

export const coachReportSchema = z.object({
  id: reportIdSchema,
  kind: reportKindSchema,
  title: z.string().min(1),
  occurredAt: timestampSchema,
  source: reportSourceSchema.default('paste'),
  sourceLabel: z.string().default(''),
  rawText: z.string().default(''),
  summary: z.string().default(''),
  wentWell: z.array(z.string()).default([]),
  notWell: z.array(z.string()).default([]),
  recommendations: z.array(z.string()).default([]),
  actionItems: z.array(reportActionItemSchema).default([]),
  targetGrades: z.array(reportTargetGradeSchema).default([]),
  why: z.array(z.string()).default([]),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
});
export type CoachReport = z.infer<typeof coachReportSchema>;

export const coachTargetSourceSchema = z.enum(['meeting_report', 'writing_report']);
export type CoachTargetSource = z.infer<typeof coachTargetSourceSchema>;

export const coachTargetGradeSchema = z.object({
  reportId: reportIdSchema,
  score: z.number().int().min(1).max(5),
  note: z.string().default(''),
  gradedAt: timestampSchema,
});
export type CoachTargetGrade = z.infer<typeof coachTargetGradeSchema>;

export const coachTargetSchema = z.object({
  id: coachTargetIdSchema,
  label: z.string().min(1),
  detail: z.string().default(''),
  source: coachTargetSourceSchema,
  status: z.enum(['active', 'ended']).default('active'),
  startedAt: timestampSchema,
  endedAt: timestampSchema.nullable().default(null),
  grades: z.array(coachTargetGradeSchema).default([]),
});
export type CoachTarget = z.infer<typeof coachTargetSchema>;

export const compassActionTypeSchema = z.enum([
  'schedule_task',
  'add_task',
  'edit_block',
  'refine_goal',
  'capture_reflection',
  'other',
]);
export type CompassActionType = z.infer<typeof compassActionTypeSchema>;

export const compassRecommendationSchema = z.object({
  id: compassRecommendationIdSchema,
  actionType: compassActionTypeSchema,
  title: z.string().min(1),
  detail: z.string().default(''),
  status: z.enum(['pending', 'applied', 'dismissed']).default('pending'),
  payload: z.record(z.string(), z.unknown()).default({}),
  response: z.string().nullable().default(null),
  settledAt: timestampSchema.nullable().default(null),
});
export type CompassRecommendation = z.infer<typeof compassRecommendationSchema>;

export const compassAnswerSchema = z.object({
  question: z.string(),
  answer: z.string(),
});
export type CompassAnswer = z.infer<typeof compassAnswerSchema>;

export const compassGoalLineSchema = z.object({
  goalId: goalIdSchema,
  goalName: z.string(),
  color: z.string(),
  status: z.enum(['on_track', 'needs_attention', 'off_track']),
  progress: z.number().int().min(0).max(100),
  text: z.string(),
});
export type CompassGoalLine = z.infer<typeof compassGoalLineSchema>;

export const compassAssessmentSchema = z.object({
  id: compassAssessmentIdSchema,
  date: dateKeySchema,
  week: dateKeySchema,
  seasonId: seasonIdSchema.nullable().default(null),
  summary: z.string().default(''),
  answers: z.array(compassAnswerSchema).default([]),
  goalLines: z.array(compassGoalLineSchema).default([]),
  recommendations: z.array(compassRecommendationSchema).default([]),
  createdAt: timestampSchema,
});
export type CompassAssessment = z.infer<typeof compassAssessmentSchema>;

export const coachKickoffStatusSchema = z.enum(['not_started', 'in_progress', 'later', 'completed']);
export type CoachKickoffStatus = z.infer<typeof coachKickoffStatusSchema>;

export const coachKickoffSchema = z.object({
  id: z.literal('kickoff'),
  status: coachKickoffStatusSchema.default('not_started'),
  step: z.number().int().min(0).default(0),
  answers: z.record(z.string(), z.string()).default({}),
  threadId: coachThreadIdSchema.nullable().default(null),
  kickoffBlockId: blockIdSchema.nullable().default(null),
  startedAt: timestampSchema.nullable().default(null),
  completedAt: timestampSchema.nullable().default(null),
});
export type CoachKickoff = z.infer<typeof coachKickoffSchema>;

export const defaultCoachKickoff: CoachKickoff = coachKickoffSchema.parse({ id: 'kickoff' });

export const loopScheduleSchema = z.enum(['once', 'daily', 'weekly']);
export type LoopSchedule = z.infer<typeof loopScheduleSchema>;

export const loopSchema = z.object({
  id: loopIdSchema,
  name: z.string().min(1),
  description: z.string().default(''),
  templateId: z.string().nullable().default(null),
  schedule: loopScheduleSchema.default('daily'),
  time: z.string().regex(/^\d{2}:\d{2}$/).default('09:00'),
  weekdays: z.array(z.number().int().min(0).max(6)).default([1, 2, 3, 4, 5]),
  enabled: z.boolean().default(true),
  instructions: z.string().default(''),
  lastRunAt: timestampSchema.nullable().default(null),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
});
export type Loop = z.infer<typeof loopSchema>;

export const loopRunStatusSchema = z.enum(['running', 'ok', 'skipped_empty', 'skipped_app', 'failed', 'capped']);
export type LoopRunStatus = z.infer<typeof loopRunStatusSchema>;

export const loopRunSchema = z.object({
  id: loopRunIdSchema,
  loopId: loopIdSchema,
  status: loopRunStatusSchema,
  startedAt: timestampSchema,
  endedAt: timestampSchema.nullable().default(null),
  summary: z.string().default(''),
  threadId: coachThreadIdSchema.nullable().default(null),
});
export type LoopRun = z.infer<typeof loopRunSchema>;

export const extensionIdSchema = z.enum([
  'distractionBlocking',
  'attentionBudget',
  'topThing',
  'pomodoro',
  'realityTracking',
  'meetingsCoach',
  'writingCoach',
  'stack',
]);
export type ExtensionId = z.infer<typeof extensionIdSchema>;

export const extensionTogglesSchema = z.object({
  distractionBlocking: z.boolean().default(false),
  attentionBudget: z.boolean().default(false),
  topThing: z.boolean().default(false),
  pomodoro: z.boolean().default(false),
  realityTracking: z.boolean().default(false),
  meetingsCoach: z.boolean().default(false),
  writingCoach: z.boolean().default(false),
  stack: z.boolean().default(true),
});
export type ExtensionToggles = z.infer<typeof extensionTogglesSchema>;

export const defaultExtensionToggles: ExtensionToggles = extensionTogglesSchema.parse({});

export const systemCalendarStateSchema = z.object({
  lastImportedAt: timestampSchema.nullable().default(null),
  lastFileName: z.string().nullable().default(null),
  eventCount: z.number().int().nonnegative().default(0),
});
export type SystemCalendarState = z.infer<typeof systemCalendarStateSchema>;

export const toolkitSettingsSchema = z.object({
  id: z.literal('toolkit'),
  extensions: extensionTogglesSchema.default(defaultExtensionToggles),
  systemCalendar: systemCalendarStateSchema.default({ lastImportedAt: null, lastFileName: null, eventCount: 0 }),
});
export type ToolkitSettings = z.infer<typeof toolkitSettingsSchema>;

export const defaultToolkitSettings: ToolkitSettings = toolkitSettingsSchema.parse({ id: 'toolkit' });

export const coachProviderModeSchema = z.enum(['local', 'openai-compatible']);
export type CoachProviderMode = z.infer<typeof coachProviderModeSchema>;

export const coachProviderSettingsSchema = z.object({
  mode: coachProviderModeSchema.default('local'),
  baseUrl: z.string().default(''),
  model: z.string().default(''),
  apiKey: z.string().default(''),
});
export type CoachProviderSettings = z.infer<typeof coachProviderSettingsSchema>;

export const defaultCoachProviderSettings: CoachProviderSettings = coachProviderSettingsSchema.parse({});

export const coachSettingsSchema = z.object({
  language: z.string().default('auto'),
  provider: coachProviderSettingsSchema.default(defaultCoachProviderSettings),
});
export type CoachSettings = z.infer<typeof coachSettingsSchema>;

export const defaultCoachSettings: CoachSettings = coachSettingsSchema.parse({});

export const transcriptionProviderModeSchema = z.enum(['local', 'openai-compatible']);
export type TranscriptionProviderMode = z.infer<typeof transcriptionProviderModeSchema>;

export const transcriptionProviderSettingsSchema = z.object({
  mode: transcriptionProviderModeSchema.default('local'),
  baseUrl: z.string().default(''),
  model: z.string().default(''),
  apiKey: z.string().default(''),
});
export type TranscriptionProviderSettings = z.infer<typeof transcriptionProviderSettingsSchema>;

export const defaultTranscriptionProviderSettings: TranscriptionProviderSettings =
  transcriptionProviderSettingsSchema.parse({});

export const journalSettingsSchema = z.object({
  transcription: transcriptionProviderSettingsSchema.default(defaultTranscriptionProviderSettings),
});
export type JournalSettings = z.infer<typeof journalSettingsSchema>;

export const defaultJournalSettings: JournalSettings = journalSettingsSchema.parse({});

export const profileSettingsSchema = z.object({
  displayName: z.string().default('Friend'),
  email: z.string().default(''),
});
export type ProfileSettings = z.infer<typeof profileSettingsSchema>;

export const defaultProfileSettings: ProfileSettings = profileSettingsSchema.parse({});

export const timeSettingsSchema = z.object({
  timezone: z.string().default('local'),
  weekStartsOn: z.enum(['monday', 'sunday']).default('monday'),
  treatAllImportsAsEvents: z.boolean().default(false),
  autoAssignGoals: z.boolean().default(true),
});
export type TimeSettings = z.infer<typeof timeSettingsSchema>;

export const defaultTimeSettings: TimeSettings = timeSettingsSchema.parse({});

export const desktopAppSettingsSchema = z.object({
  openAtLogin: z.boolean().default(false),
  shortcuts: z.record(z.string(), z.string()).default({}),
});
export type DesktopAppSettings = z.infer<typeof desktopAppSettingsSchema>;

export const defaultDesktopAppSettings: DesktopAppSettings = desktopAppSettingsSchema.parse({});

export const privacySettingsSchema = z.object({
  productAnalytics: z.boolean().default(false),
  usageDataAndAds: z.boolean().default(false),
});
export type PrivacySettings = z.infer<typeof privacySettingsSchema>;

export const defaultPrivacySettings: PrivacySettings = privacySettingsSchema.parse({});

export const onboardingStateSchema = z.object({
  completedAt: timestampSchema.nullable().default(null),
  sampleDataChoice: z.enum(['pending', 'sample', 'fresh']).default('pending'),
  walkthroughCompletedAt: timestampSchema.nullable().default(null),
  walkthroughStep: z.number().int().nonnegative().default(0),
  welcomeSeenAt: timestampSchema.nullable().default(null),
});
export type OnboardingState = z.infer<typeof onboardingStateSchema>;

export const defaultOnboardingState: OnboardingState = onboardingStateSchema.parse({});

export const lastTaskImportSchema = z.object({
  source: z.string(),
  count: z.number().int().nonnegative(),
  at: timestampSchema,
});
export type LastTaskImport = z.infer<typeof lastTaskImportSchema>;

export const appSettingsSchema = z.object({
  id: z.literal('app'),
  profile: profileSettingsSchema.default(defaultProfileSettings),
  time: timeSettingsSchema.default(defaultTimeSettings),
  sidebarTasksShortcut: z.boolean().default(true),
  coach: coachSettingsSchema.default(defaultCoachSettings),
  journal: journalSettingsSchema.default(defaultJournalSettings),
  desktop: desktopAppSettingsSchema.default(defaultDesktopAppSettings),
  privacy: privacySettingsSchema.default(defaultPrivacySettings),
  onboarding: onboardingStateSchema.default(defaultOnboardingState),
  lastTaskImport: lastTaskImportSchema.nullable().default(null),
});
export type AppSettings = z.infer<typeof appSettingsSchema>;

export const defaultAppSettings: AppSettings = appSettingsSchema.parse({ id: 'app' });

export const blockingPresetModeSchema = z.enum(['block', 'allow']);
export type BlockingPresetMode = z.infer<typeof blockingPresetModeSchema>;

export const desktopAppRefSchema = z.object({
  bundleId: z.string().min(1),
  name: z.string().min(1),
  icon: z.string().nullable().default(null),
});
export type DesktopAppRef = z.infer<typeof desktopAppRefSchema>;

export const blockingLocksDuringSchema = z.object({
  focus: z.boolean().default(false),
  sleep: z.boolean().default(false),
  protectedTime: z.boolean().default(false),
  topThing: z.boolean().default(false),
});
export type BlockingLocksDuring = z.infer<typeof blockingLocksDuringSchema>;

export const defaultBlockingLocksDuring: BlockingLocksDuring = blockingLocksDuringSchema.parse({});

export const blockingPresetSchema = z.object({
  id: blockingPresetIdSchema,
  name: z.string().min(1),
  mode: blockingPresetModeSchema.default('block'),
  websites: z.array(z.string().min(1)).default([]),
  desktopApps: z.array(desktopAppRefSchema).default([]),
  locksDuring: blockingLocksDuringSchema.default(defaultBlockingLocksDuring),
  order: z.number().int().nonnegative().default(0),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
});
export type BlockingPreset = z.infer<typeof blockingPresetSchema>;

export const holdSecondsSchema = z.union([z.literal(10), z.literal(20), z.literal(30), z.literal(60)]);
export type HoldSeconds = z.infer<typeof holdSecondsSchema>;

export const websiteBlockingStateSchema = z.object({
  hostsApplied: z.boolean().default(false),
  lastAppliedAt: timestampSchema.nullable().default(null),
  extensionGeneratedAt: timestampSchema.nullable().default(null),
});
export type WebsiteBlockingState = z.infer<typeof websiteBlockingStateSchema>;

export const blockingSettingsSchema = z.object({
  id: z.literal('blocking'),
  holdSeconds: holdSecondsSchema.nullable().default(null),
  websiteBlocking: websiteBlockingStateSchema.default({
    hostsApplied: false,
    lastAppliedAt: null,
    extensionGeneratedAt: null,
  }),
});
export type BlockingSettings = z.infer<typeof blockingSettingsSchema>;

export const defaultBlockingSettings: BlockingSettings = blockingSettingsSchema.parse({ id: 'blocking' });

export const blockingUnlockKindSchema = z.enum(['timed', 'reason', 'local']);
export type BlockingUnlockKind = z.infer<typeof blockingUnlockKindSchema>;

export const blockingUnlockSchema = z.object({
  id: blockingUnlockIdSchema,
  windowId: z.string().min(1),
  kind: blockingUnlockKindSchema,
  until: timestampSchema.nullable().default(null),
  reason: z.string().nullable().default(null),
  createdAt: timestampSchema,
});
export type BlockingUnlock = z.infer<typeof blockingUnlockSchema>;

export const attentionBudgetItemSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('desktop_app'),
    bundleId: z.string().min(1),
    name: z.string().min(1),
    icon: z.string().nullable().default(null),
  }),
  z.object({
    kind: z.literal('website'),
    urlPattern: z.string().min(1),
  }),
]);
export type AttentionBudgetItem = z.infer<typeof attentionBudgetItemSchema>;

export const attentionBudgetLimitSchema = z.object({
  id: attentionBudgetLimitIdSchema,
  name: z.string().default(''),
  limitMinutes: z.number().int().min(1).max(1440),
  weekdays: z.array(z.number().int().min(0).max(6)).default([0, 1, 2, 3, 4, 5, 6]),
  enabled: z.boolean().default(true),
  items: z.array(attentionBudgetItemSchema).default([]),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
});
export type AttentionBudgetLimit = z.infer<typeof attentionBudgetLimitSchema>;

export const attentionBudgetSettingsSchema = z.object({
  id: z.literal('budget'),
  limits: z.array(attentionBudgetLimitSchema).default([]),
});
export type AttentionBudgetSettings = z.infer<typeof attentionBudgetSettingsSchema>;

export const defaultAttentionBudgetSettings: AttentionBudgetSettings = attentionBudgetSettingsSchema.parse({ id: 'budget' });

export const attentionBudgetUnlockSchema = z.object({
  reason: z.string().nullable().default(null),
  at: timestampSchema,
});
export type AttentionBudgetUnlock = z.infer<typeof attentionBudgetUnlockSchema>;

export const attentionBudgetDaySchema = z.object({
  id: dateKeySchema,
  localDate: dateKeySchema,
  usedMs: z.record(z.string(), z.number().nonnegative()).default({}),
  warned: z.array(z.string()).default([]),
  reached: z.array(z.string()).default([]),
  extendedSeconds: z.record(z.string(), z.number().nonnegative()).default({}),
  unlockedToday: z.record(z.string(), attentionBudgetUnlockSchema).default({}),
});
export type AttentionBudgetDay = z.infer<typeof attentionBudgetDaySchema>;

export const topThingDayStateSchema = z.enum(['planned', 'done']);
export type TopThingDayState = z.infer<typeof topThingDayStateSchema>;

export const topThingDaySchema = z.object({
  id: dateKeySchema,
  date: dateKeySchema,
  state: topThingDayStateSchema.default('planned'),
  taskId: taskIdSchema,
  presetId: blockingPresetIdSchema.nullable().default(null),
  lockOff: z.boolean().default(false),
  doneNote: z.string().nullable().default(null),
  doneAt: timestampSchema.nullable().default(null),
  keepTaskOpen: z.boolean().default(false),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
});
export type TopThingDay = z.infer<typeof topThingDaySchema>;

export const topThingSettingsSchema = z.object({
  id: z.literal('topThing'),
  doneNote: z.boolean().default(true),
  keepClosed: z.boolean().default(true),
  presetId: blockingPresetIdSchema.nullable().default(null),
});
export type TopThingSettings = z.infer<typeof topThingSettingsSchema>;

export const defaultTopThingSettings: TopThingSettings = topThingSettingsSchema.parse({ id: 'topThing' });

export const mobileBlockedAppSchema = z.object({
  packageName: z.string().min(1),
  label: z.string().min(1),
});
export type MobileBlockedApp = z.infer<typeof mobileBlockedAppSchema>;

export const mobileBlockingSelectionSchema = z.object({
  apps: z.number().int().min(0).default(0),
  categories: z.number().int().min(0).default(0),
  webDomains: z.number().int().min(0).default(0),
});
export type MobileBlockingSelection = z.infer<typeof mobileBlockingSelectionSchema>;

export const mobileBlockingSettingsSchema = z.object({
  enabled: z.boolean().default(false),
  mode: z.enum(['block', 'allow']).default('block'),
  apps: z.array(mobileBlockedAppSchema).default([]),
  selection: mobileBlockingSelectionSchema.default({ apps: 0, categories: 0, webDomains: 0 }),
  lockDuringFocus: z.boolean().default(true),
});
export type MobileBlockingSettings = z.infer<typeof mobileBlockingSettingsSchema>;

export const mobileQuietHoursSchema = z.object({
  enabled: z.boolean().default(false),
  startMinutes: z.number().int().min(0).max(1439).default(1320),
  endMinutes: z.number().int().min(0).max(1439).default(420),
});
export type MobileQuietHours = z.infer<typeof mobileQuietHoursSchema>;

export const mobileNotificationSettingsSchema = z.object({
  enabled: z.boolean().default(true),
  leadSeconds: z.number().int().min(0).max(3600).default(120),
  quietHours: mobileQuietHoursSchema.default({ enabled: false, startMinutes: 1320, endMinutes: 420 }),
  hideDetails: z.boolean().default(true),
  reportNotifications: z.boolean().default(false),
});
export type MobileNotificationSettings = z.infer<typeof mobileNotificationSettingsSchema>;

export const mobileWidgetSettingsSchema = z.object({
  enabled: z.boolean().default(true),
});
export type MobileWidgetSettings = z.infer<typeof mobileWidgetSettingsSchema>;

export const mobileSettingsSchema = z.object({
  id: z.literal('mobile'),
  blocking: mobileBlockingSettingsSchema.default({
    enabled: false,
    mode: 'block',
    apps: [],
    selection: { apps: 0, categories: 0, webDomains: 0 },
    lockDuringFocus: true,
  }),
  notifications: mobileNotificationSettingsSchema.default({
    enabled: true,
    leadSeconds: 120,
    quietHours: { enabled: false, startMinutes: 1320, endMinutes: 420 },
    hideDetails: true,
    reportNotifications: false,
  }),
  widgets: mobileWidgetSettingsSchema.default({ enabled: true }),
});
export type MobileSettings = z.infer<typeof mobileSettingsSchema>;

export const defaultMobileSettings: MobileSettings = mobileSettingsSchema.parse({ id: 'mobile' });
