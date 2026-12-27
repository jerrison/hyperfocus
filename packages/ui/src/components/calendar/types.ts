import type { Block, BlockOccurrence, DateKey, GoalId, Task } from '@superfocus/core';
import type { SlotLayout } from '../../lib/calendar';

export interface DayBlock {
  occurrence: BlockOccurrence;
  startHours: number;
  endHours: number;
  slot: SlotLayout;
}

export interface AllDayItem {
  id: string;
  kind: 'block' | 'deadline';
  title: string;
  goalId: GoalId | null;
  block?: Block;
  task?: Task;
  occurrenceDate?: DateKey;
}

export interface DragPreview {
  blockId: Block['id'];
  occurrenceDate: DateKey;
  dayIndex: number;
  start: number;
  end: number;
}
