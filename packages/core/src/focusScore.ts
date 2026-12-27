import { addDays } from './date';
import type { Block, DateKey, Task } from './domain';
import { expandBlocks, type BlockOccurrence } from './recurrence';

export interface FocusScoreDetail {
  completedMinutes: number;
  totalMinutes: number;
  completedBlocks: number;
  totalBlocks: number;
  plannedTasks: number;
  completedPlannedTasks: number;
  plannedTaskMinutes: number;
  completedPlannedTaskMinutes: number;
}

export interface FocusScore {
  dateKey: DateKey;
  score: number;
  fraction: number;
  detail: FocusScoreDetail;
}

function occurrenceMinutes(occurrence: BlockOccurrence): number {
  return Math.max(occurrence.endMinutes - occurrence.startMinutes, 0);
}

export function computeFocusScore(input: { dateKey: DateKey; blocks: Block[]; tasks: Task[] }): FocusScore {
  const { dateKey, blocks, tasks } = input;
  const dayOccurrences = expandBlocks(blocks, dateKey, dateKey).filter((occurrence) => occurrence.dateKey === dateKey);
  const countedBlocks = dayOccurrences.filter(
    (occurrence) =>
      occurrence.block.type !== 'protected' &&
      !occurrence.block.excludedFromFocusScore &&
      !occurrence.block.isAllDay,
  );

  const scheduledTaskIds = new Set(
    expandBlocks(blocks, dateKey, addDays(dateKey, 60))
      .filter((occurrence) => !occurrence.block.isAllDay && occurrence.block.taskId !== null)
      .map((occurrence) => occurrence.block.taskId),
  );

  const plannedTasks = tasks.filter(
    (task) =>
      task.plannedFor === dateKey &&
      task.estimatedMinutes !== null &&
      !task.isHabit &&
      !scheduledTaskIds.has(task.id),
  );

  const completedBlocks = countedBlocks.filter((occurrence) => occurrence.block.isCompleted);
  const completedTasks = plannedTasks.filter((task) => task.completedAt !== null);

  const plannedTaskMinutes = plannedTasks.reduce((sum, task) => sum + (task.estimatedMinutes ?? 0), 0);
  const completedPlannedTaskMinutes = completedTasks.reduce((sum, task) => sum + (task.estimatedMinutes ?? 0), 0);
  const totalMinutes = countedBlocks.reduce((sum, occurrence) => sum + occurrenceMinutes(occurrence), 0) + plannedTaskMinutes;
  const completedMinutes =
    completedBlocks.reduce((sum, occurrence) => sum + occurrenceMinutes(occurrence), 0) + completedPlannedTaskMinutes;
  const fraction = totalMinutes === 0 ? 0 : Math.min(1, completedMinutes / totalMinutes);
  const score = Math.max(0, Math.min(100, Math.round(fraction * 100)));

  return {
    dateKey,
    score,
    fraction,
    detail: {
      completedMinutes: Math.round(completedMinutes),
      totalMinutes: Math.round(totalMinutes),
      completedBlocks: completedBlocks.length + completedTasks.length,
      totalBlocks: countedBlocks.length + plannedTasks.length,
      plannedTasks: plannedTasks.length,
      completedPlannedTasks: completedTasks.length,
      plannedTaskMinutes,
      completedPlannedTaskMinutes,
    },
  };
}
