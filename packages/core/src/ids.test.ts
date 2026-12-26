import { describe, expect, it } from 'vitest';
import {
  newBlockId,
  newFocusSessionId,
  newGoalId,
  newJournalEntryId,
  newSeasonId,
  newSubtaskId,
  newTaskId,
  seasonIdSchema,
} from './ids';

describe('ids', () => {
  it('creates branded UUIDs that pass their schema', () => {
    const id = newSeasonId();
    expect(seasonIdSchema.parse(id)).toBe(id);
    expect(newGoalId()).not.toBe(newGoalId());
    expect(newTaskId()).toMatch(/^[0-9a-f-]{36}$/);
    expect(newSubtaskId()).toMatch(/^[0-9a-f-]{36}$/);
    expect(newBlockId()).toMatch(/^[0-9a-f-]{36}$/);
    expect(newFocusSessionId()).toMatch(/^[0-9a-f-]{36}$/);
    expect(newJournalEntryId()).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('rejects values that are not UUIDs', () => {
    expect(seasonIdSchema.safeParse('not-a-uuid').success).toBe(false);
  });
});
