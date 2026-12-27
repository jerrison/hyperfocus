import { splitBlockOccurrence, type Block, type DateKey, type Task } from '@superfocus/core';

export interface BlockSaver {
  mutateAsync: (block: Block) => Promise<unknown>;
}

export interface TaskSaver {
  mutateAsync: (task: Task) => Promise<unknown>;
}

export async function setTaskCompleted(task: Task, completed: boolean, save: TaskSaver): Promise<Task> {
  const updated: Task = { ...task, completedAt: completed ? new Date().toISOString() : null };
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
