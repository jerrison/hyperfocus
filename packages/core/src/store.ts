import { createCollection } from './collection';
import {
  blockSchema,
  calendarSettingsSchema,
  desktopSettingsSchema,
  focusSessionSchema,
  focusSettingsSchema,
  goalSchema,
  journalEntrySchema,
  milestoneSchema,
  musicSettingsSchema,
  noticeSchema,
  reminderSettingsSchema,
  seasonPlanSchema,
  seasonSchema,
  subtaskSchema,
  taskSchema,
} from './domain';
import type { StorageAdapter } from './storage';

export function createLocalStore(adapter: StorageAdapter) {
  return {
    seasons: createCollection({ adapter, name: 'seasons', schema: seasonSchema }),
    seasonPlans: createCollection({ adapter, name: 'seasonPlans', schema: seasonPlanSchema }),
    goals: createCollection({ adapter, name: 'goals', schema: goalSchema }),
    milestones: createCollection({ adapter, name: 'milestones', schema: milestoneSchema }),
    tasks: createCollection({ adapter, name: 'tasks', schema: taskSchema }),
    subtasks: createCollection({ adapter, name: 'subtasks', schema: subtaskSchema }),
    blocks: createCollection({ adapter, name: 'blocks', schema: blockSchema }),
    focusSessions: createCollection({ adapter, name: 'focusSessions', schema: focusSessionSchema }),
    journalEntries: createCollection({ adapter, name: 'journalEntries', schema: journalEntrySchema }),
    settings: createCollection({ adapter, name: 'settings', schema: calendarSettingsSchema }),
    focusSettings: createCollection({ adapter, name: 'focusSettings', schema: focusSettingsSchema }),
    reminderSettings: createCollection({ adapter, name: 'reminderSettings', schema: reminderSettingsSchema }),
    musicSettings: createCollection({ adapter, name: 'musicSettings', schema: musicSettingsSchema }),
    desktopSettings: createCollection({ adapter, name: 'desktopSettings', schema: desktopSettingsSchema }),
    notices: createCollection({ adapter, name: 'notices', schema: noticeSchema }),
  };
}

export type LocalStore = ReturnType<typeof createLocalStore>;
