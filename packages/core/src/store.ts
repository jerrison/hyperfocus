import { createCollection } from './collection';
import {
  blockSchema,
  calendarSettingsSchema,
  focusSessionSchema,
  goalSchema,
  journalEntrySchema,
  seasonSchema,
  subtaskSchema,
  taskSchema,
} from './domain';
import type { StorageAdapter } from './storage';

export function createLocalStore(adapter: StorageAdapter) {
  return {
    seasons: createCollection({ adapter, name: 'seasons', schema: seasonSchema }),
    goals: createCollection({ adapter, name: 'goals', schema: goalSchema }),
    tasks: createCollection({ adapter, name: 'tasks', schema: taskSchema }),
    subtasks: createCollection({ adapter, name: 'subtasks', schema: subtaskSchema }),
    blocks: createCollection({ adapter, name: 'blocks', schema: blockSchema }),
    focusSessions: createCollection({ adapter, name: 'focusSessions', schema: focusSessionSchema }),
    journalEntries: createCollection({ adapter, name: 'journalEntries', schema: journalEntrySchema }),
    settings: createCollection({ adapter, name: 'settings', schema: calendarSettingsSchema }),
  };
}

export type LocalStore = ReturnType<typeof createLocalStore>;
