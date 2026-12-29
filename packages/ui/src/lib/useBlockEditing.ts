import { useCallback, useMemo } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  addBlockAsSubtaskInStore,
  applyBlockMutation,
  convertBlockAllDayInStore,
  createBlockInStore,
  createRitualBlockInStore,
  createTaskWithDeadlineInStore,
  deleteBlockInStore,
  duplicateBlockToNextDayInStore,
  editBlockInStore,
  moveBlockInStore,
  pasteBlockAt,
  pasteBlockInStore,
  pinTaskToCalendarInStore,
  saveTaskWithUndo,
  setBlockCompletionInStore,
  setTaskCompletionInStore,
  unpinBlockToStackInStore,
  type Block,
  type BlockMutation,
  type BlockMoveTarget,
  type DateKey,
  type GoalId,
  type RecurrenceScope,
  type Ritual,
  type Task,
  type TaskId,
} from '@superfocus/core';
import { useLocalStore } from '../data/LocalStoreContext';
import { useUndo } from '../undo/UndoContext';

export function useBlockEditing() {
  const store = useLocalStore();
  const queryClient = useQueryClient();
  const { record } = useUndo();

  const refresh = useCallback(async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['blocks'] }),
      queryClient.invalidateQueries({ queryKey: ['tasks'] }),
      queryClient.invalidateQueries({ queryKey: ['subtasks'] }),
    ]);
  }, [queryClient]);

  return useMemo(
    () => ({
      refresh,
      applyMutations: async (mutation: BlockMutation, description: string) => {
        const entry = await applyBlockMutation(store, mutation, description);
        record(entry);
        await refresh();
        return entry;
      },
      createBlock: async (block: Block) => {
        const result = await createBlockInStore(store, block);
        record(result.entry);
        await refresh();
        return result.block;
      },
      createRitual: async (kind: Ritual, dateKey: DateKey, startMinutes: number) => {
        const result = await createRitualBlockInStore(store, kind, dateKey, startMinutes);
        record(result.entry);
        await refresh();
        return result.block;
      },
      editBlock: async (
        block: Block,
        occurrenceDate: DateKey,
        changes: Partial<Block>,
        scope: RecurrenceScope = 'occurrence',
        description = 'Edited block',
      ) => {
        const result = await editBlockInStore(store, block, occurrenceDate, changes, scope, description);
        record(result.entry);
        await refresh();
        return result.mutation;
      },
      moveBlock: async (
        block: Block,
        occurrenceDate: DateKey,
        target: BlockMoveTarget,
        scope: RecurrenceScope = 'occurrence',
        description = 'Moved block',
      ) => {
        const result = await moveBlockInStore(store, block, occurrenceDate, target, scope, description);
        record(result.entry);
        await refresh();
        return result.mutation;
      },
      deleteBlock: async (
        block: Block,
        occurrenceDate: DateKey,
        scope: RecurrenceScope = 'occurrence',
        description = 'Deleted block',
      ) => {
        const result = await deleteBlockInStore(store, block, occurrenceDate, scope, description);
        record(result.entry);
        await refresh();
        return result.mutation;
      },
      duplicateToNextDay: async (block: Block, occurrenceDate: DateKey) => {
        const result = await duplicateBlockToNextDayInStore(store, block, occurrenceDate);
        record(result.entry);
        await refresh();
        return result.block;
      },
      duplicateBlockAt: async (block: Block, target: BlockMoveTarget) => {
        const copy = pasteBlockAt(block, target.dateKey, target.startMinutes, target.endMinutes);
        const entry = await applyBlockMutation(store, { save: [copy], delete: [] }, 'Duplicated block');
        record(entry);
        await refresh();
        return copy;
      },
      pasteBlock: async (source: Block, targetDate: DateKey, startMinutes: number) => {
        const result = await pasteBlockInStore(store, source, targetDate, startMinutes);
        record(result.entry);
        await refresh();
        return result.block;
      },
      convertAllDay: async (
        block: Block,
        occurrenceDate: DateKey,
        toAllDay: boolean,
        scope: RecurrenceScope = 'occurrence',
        target?: { dateKey?: DateKey; startMinutes?: number; durationMinutes?: number },
      ) => {
        const result = await convertBlockAllDayInStore(store, block, occurrenceDate, toAllDay, scope, target);
        record(result.entry);
        await refresh();
        return result.mutation;
      },
      addAsSubtask: async (block: Block, occurrenceDate: DateKey, targetTaskId: TaskId) => {
        const result = await addBlockAsSubtaskInStore(store, block, occurrenceDate, targetTaskId);
        if (!result) return null;
        record(result.entry);
        await refresh();
        return result.subtask;
      },
      pinTask: async (task: Task, dateKey: DateKey, startMinutes?: number) => {
        const result = await pinTaskToCalendarInStore(store, task, dateKey, startMinutes);
        record(result.entry);
        await refresh();
        return result.block;
      },
      unpinBlock: async (block: Block, occurrenceDate: DateKey) => {
        const result = await unpinBlockToStackInStore(store, block, occurrenceDate);
        record(result.entry);
        await refresh();
        return result.task;
      },
      createTaskWithDeadline: async (dateKey: DateKey, options: { title?: string; goalId?: GoalId | null } = {}) => {
        const result = await createTaskWithDeadlineInStore(store, dateKey, options);
        record(result.entry);
        await refresh();
        return result.task;
      },
      completeBlock: async (block: Block, occurrenceDate: DateKey, completed: boolean, task?: Task | null) => {
        const result = await setBlockCompletionInStore(store, block, occurrenceDate, completed, task);
        record(result.entry);
        await refresh();
        return result.block;
      },
      toggleTaskComplete: async (task: Task, completed: boolean, dateKey: DateKey, blocks: readonly Block[]) => {
        const result = await setTaskCompletionInStore(store, task, completed, blocks, dateKey);
        record(result.entry);
        await refresh();
        return result.task;
      },
      saveTask: async (before: Task | null, after: Task, description: string) => {
        const entry = await saveTaskWithUndo(store, before, after, description);
        record(entry);
        await refresh();
        return after;
      },
    }),
    [refresh, record, store],
  );
}
