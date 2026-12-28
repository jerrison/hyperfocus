import { setTaskCompletion, splitBlockOccurrence, toDateKey, type Block, type DateKey, type Task } from '@superfocus/core';

export interface BlockSaver {
  mutateAsync: (block: Block) => Promise<unknown>;
}

export interface TaskSaver {
  mutateAsync: (task: Task) => Promise<unknown>;
}

export async function setTaskCompleted(
  task: Task,
  completed: boolean,
  save: TaskSaver,
  dateKey: DateKey = toDateKey(new Date()),
): Promise<Task> {
  const updated = setTaskCompletion(task, completed, dateKey, new Date().toISOString());
  await save.mutateAsync(updated);
  return updated;
}

export async function setBlockOccurrenceCompleted(
  block: Block,
  occurrenceDate: DateKey,
  completed: boolean,
  save: BlockSaver,
): Promise<Block> {
  if (!block.recurrence) {
    const updated: Block = { ...block, isCompleted: completed };
    await save.mutateAsync(updated);
    return updated;
  }
  const split = splitBlockOccurrence(block, occurrenceDate);
  if (!split) return block;
  const single: Block = { ...split.single, isCompleted: completed };
  await save.mutateAsync(split.series);
  await save.mutateAsync(single);
  return single;
}
