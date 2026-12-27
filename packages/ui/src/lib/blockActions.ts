import { expandBlocks, newBlockId, timestampFor, type Block, type DateKey, type Task } from '@superfocus/core';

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
  const occurrence = expandBlocks([block], occurrenceDate, occurrenceDate).find((item) => item.block.id === block.id);
  if (!occurrence) return block;
  const series: Block = {
    ...block,
    recurrenceExceptions: [...new Set([...block.recurrenceExceptions, occurrenceDate])],
  };
  const single: Block = {
    ...block,
    id: newBlockId(),
    startTime: timestampFor(occurrenceDate, occurrence.startMinutes),
    endTime: timestampFor(occurrenceDate, occurrence.endMinutes),
    isCompleted: completed,
    recurrence: null,
    recurrenceExceptions: [],
  };
  await save.mutateAsync(series);
  await save.mutateAsync(single);
  return single;
}
