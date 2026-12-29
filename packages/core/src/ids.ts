import { z } from 'zod';

export const seasonIdSchema = z.uuid().brand<'SeasonId'>();
export type SeasonId = z.infer<typeof seasonIdSchema>;

export const seasonPlanIdSchema = z.uuid().brand<'SeasonPlanId'>();
export type SeasonPlanId = z.infer<typeof seasonPlanIdSchema>;

export const goalIdSchema = z.uuid().brand<'GoalId'>();
export type GoalId = z.infer<typeof goalIdSchema>;

export const milestoneIdSchema = z.uuid().brand<'MilestoneId'>();
export type MilestoneId = z.infer<typeof milestoneIdSchema>;

export const taskIdSchema = z.uuid().brand<'TaskId'>();
export type TaskId = z.infer<typeof taskIdSchema>;

export const subtaskIdSchema = z.uuid().brand<'SubtaskId'>();
export type SubtaskId = z.infer<typeof subtaskIdSchema>;

export const blockIdSchema = z.uuid().brand<'BlockId'>();
export type BlockId = z.infer<typeof blockIdSchema>;

export const focusSessionIdSchema = z.uuid().brand<'FocusSessionId'>();
export type FocusSessionId = z.infer<typeof focusSessionIdSchema>;

export const journalEntryIdSchema = z.uuid().brand<'JournalEntryId'>();
export type JournalEntryId = z.infer<typeof journalEntryIdSchema>;

export const noticeIdSchema = z.uuid().brand<'NoticeId'>();
export type NoticeId = z.infer<typeof noticeIdSchema>;

export const coachThreadIdSchema = z.uuid().brand<'CoachThreadId'>();
export type CoachThreadId = z.infer<typeof coachThreadIdSchema>;

export const coachMessageIdSchema = z.uuid().brand<'CoachMessageId'>();
export type CoachMessageId = z.infer<typeof coachMessageIdSchema>;

export const coachMemoryIdSchema = z.uuid().brand<'CoachMemoryId'>();
export type CoachMemoryId = z.infer<typeof coachMemoryIdSchema>;

export const loopIdSchema = z.uuid().brand<'LoopId'>();
export type LoopId = z.infer<typeof loopIdSchema>;

export const loopRunIdSchema = z.uuid().brand<'LoopRunId'>();
export type LoopRunId = z.infer<typeof loopRunIdSchema>;

export const syncSessionIdSchema = z.uuid().brand<'SyncSessionId'>();
export type SyncSessionId = z.infer<typeof syncSessionIdSchema>;

export const reportIdSchema = z.uuid().brand<'ReportId'>();
export type ReportId = z.infer<typeof reportIdSchema>;

export const coachTargetIdSchema = z.uuid().brand<'CoachTargetId'>();
export type CoachTargetId = z.infer<typeof coachTargetIdSchema>;

export const compassAssessmentIdSchema = z.uuid().brand<'CompassAssessmentId'>();
export type CompassAssessmentId = z.infer<typeof compassAssessmentIdSchema>;

export const compassRecommendationIdSchema = z.uuid().brand<'CompassRecommendationId'>();
export type CompassRecommendationId = z.infer<typeof compassRecommendationIdSchema>;

export const blockingPresetIdSchema = z.uuid().brand<'BlockingPresetId'>();
export type BlockingPresetId = z.infer<typeof blockingPresetIdSchema>;

export const blockingUnlockIdSchema = z.uuid().brand<'BlockingUnlockId'>();
export type BlockingUnlockId = z.infer<typeof blockingUnlockIdSchema>;

export const attentionBudgetLimitIdSchema = z.uuid().brand<'AttentionBudgetLimitId'>();
export type AttentionBudgetLimitId = z.infer<typeof attentionBudgetLimitIdSchema>;

export function newSeasonId(): SeasonId {
  return seasonIdSchema.parse(crypto.randomUUID());
}

export function newSeasonPlanId(): SeasonPlanId {
  return seasonPlanIdSchema.parse(crypto.randomUUID());
}

export function newGoalId(): GoalId {
  return goalIdSchema.parse(crypto.randomUUID());
}

export function newMilestoneId(): MilestoneId {
  return milestoneIdSchema.parse(crypto.randomUUID());
}

export function newTaskId(): TaskId {
  return taskIdSchema.parse(crypto.randomUUID());
}

export function newSubtaskId(): SubtaskId {
  return subtaskIdSchema.parse(crypto.randomUUID());
}

export function newBlockId(): BlockId {
  return blockIdSchema.parse(crypto.randomUUID());
}

export function newFocusSessionId(): FocusSessionId {
  return focusSessionIdSchema.parse(crypto.randomUUID());
}

export function newJournalEntryId(): JournalEntryId {
  return journalEntryIdSchema.parse(crypto.randomUUID());
}

export function newNoticeId(): NoticeId {
  return noticeIdSchema.parse(crypto.randomUUID());
}

export function newCoachThreadId(): CoachThreadId {
  return coachThreadIdSchema.parse(crypto.randomUUID());
}

export function newCoachMessageId(): CoachMessageId {
  return coachMessageIdSchema.parse(crypto.randomUUID());
}

export function newCoachMemoryId(): CoachMemoryId {
  return coachMemoryIdSchema.parse(crypto.randomUUID());
}

export function newLoopId(): LoopId {
  return loopIdSchema.parse(crypto.randomUUID());
}

export function newLoopRunId(): LoopRunId {
  return loopRunIdSchema.parse(crypto.randomUUID());
}

export function newSyncSessionId(): SyncSessionId {
  return syncSessionIdSchema.parse(crypto.randomUUID());
}

export function newReportId(): ReportId {
  return reportIdSchema.parse(crypto.randomUUID());
}

export function newCoachTargetId(): CoachTargetId {
  return coachTargetIdSchema.parse(crypto.randomUUID());
}

export function newCompassAssessmentId(): CompassAssessmentId {
  return compassAssessmentIdSchema.parse(crypto.randomUUID());
}

export function newCompassRecommendationId(): CompassRecommendationId {
  return compassRecommendationIdSchema.parse(crypto.randomUUID());
}

export function newBlockingPresetId(): BlockingPresetId {
  return blockingPresetIdSchema.parse(crypto.randomUUID());
}

export function newBlockingUnlockId(): BlockingUnlockId {
  return blockingUnlockIdSchema.parse(crypto.randomUUID());
}

export function newAttentionBudgetLimitId(): AttentionBudgetLimitId {
  return attentionBudgetLimitIdSchema.parse(crypto.randomUUID());
}
