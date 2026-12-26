import { z } from 'zod';

export const seasonIdSchema = z.uuid().brand<'SeasonId'>();
export type SeasonId = z.infer<typeof seasonIdSchema>;

export const goalIdSchema = z.uuid().brand<'GoalId'>();
export type GoalId = z.infer<typeof goalIdSchema>;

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

export function newSeasonId(): SeasonId {
  return seasonIdSchema.parse(crypto.randomUUID());
}

export function newGoalId(): GoalId {
  return goalIdSchema.parse(crypto.randomUUID());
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
