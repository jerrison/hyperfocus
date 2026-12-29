import type { Block, BlockOccurrence, DateKey, GoalId, JournalEntry, Milestone, Task, TaskId } from '@superfocus/core';
import type { SlotLayout } from '../../lib/calendar';

export interface DayBlock {
  occurrence: BlockOccurrence;
  startHours: number;
  endHours: number;
  slot: SlotLayout;
}

export interface AllDayItem {
  id: string;
  kind: 'block' | 'deadline' | 'milestone' | 'journal';
  title: string;
  goalId: GoalId | null;
  block?: Block;
  task?: Task;
  milestone?: Milestone;
  journal?: JournalEntry;
  occurrenceDate?: DateKey;
}

export interface DragPreview {
  blockId: Block['id'];
  occurrenceDate: DateKey;
  dayIndex: number;
  start: number;
  end: number;
  modifier?: 'none' | 'duplicate' | 'subtask';
  subtaskTargetTaskId?: TaskId | null;
  allDayTargetDate?: DateKey | null;
}

export type CalendarContextTarget =
  | { kind: 'slot'; dateKey: DateKey; minutes: number; allDay?: boolean }
  | { kind: 'block'; block: Block; occurrenceDate: DateKey }
  | { kind: 'deadline'; task: Task; dateKey: DateKey }
  | { kind: 'stack'; task: Task };
