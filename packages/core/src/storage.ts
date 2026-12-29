export const collectionNames = [
  'seasons',
  'seasonPlans',
  'goals',
  'milestones',
  'tasks',
  'subtasks',
  'blocks',
  'focusSessions',
  'journalEntries',
  'settings',
  'focusSettings',
  'reminderSettings',
  'musicSettings',
  'desktopSettings',
  'notices',
  'coachThreads',
  'coachMessages',
  'coachMemory',
  'coachSyncs',
  'syncSessions',
  'coachReports',
  'coachTargets',
  'compassAssessments',
  'coachKickoff',
  'loops',
  'loopRuns',
  'toolkitSettings',
  'appSettings',
  'blockingPresets',
  'blockingSettings',
  'blockingUnlocks',
  'attentionBudgetSettings',
  'attentionBudgetDays',
  'topThingSettings',
  'topThingDays',
  'mobileSettings',
  'trackingChunks',
  'trackingIdleSpans',
  'trackingCards',
] as const;

export type CollectionName = (typeof collectionNames)[number];

export interface StorageAdapter {
  get(collection: CollectionName, id: string): Promise<unknown | null>;
  put(collection: CollectionName, id: string, value: unknown): Promise<void>;
  delete(collection: CollectionName, id: string): Promise<void>;
  list(collection: CollectionName): Promise<unknown[]>;
  clear(collection: CollectionName): Promise<void>;
}

export class MemoryStorageAdapter implements StorageAdapter {
  readonly #collections = new Map<CollectionName, Map<string, unknown>>();

  #bucket(collection: CollectionName): Map<string, unknown> {
    let bucket = this.#collections.get(collection);
    if (!bucket) {
      bucket = new Map();
      this.#collections.set(collection, bucket);
    }
    return bucket;
  }

  async get(collection: CollectionName, id: string): Promise<unknown | null> {
    const value = this.#bucket(collection).get(id);
    return value === undefined ? null : structuredClone(value);
  }

  async put(collection: CollectionName, id: string, value: unknown): Promise<void> {
    this.#bucket(collection).set(id, structuredClone(value));
  }

  async delete(collection: CollectionName, id: string): Promise<void> {
    this.#bucket(collection).delete(id);
  }

  async list(collection: CollectionName): Promise<unknown[]> {
    return [...this.#bucket(collection).values()].map((value) => structuredClone(value));
  }

  async clear(collection: CollectionName): Promise<void> {
    this.#collections.delete(collection);
  }
}
