import type { z } from 'zod';
import type { CollectionName, StorageAdapter } from './storage';

export interface EntityCollection<T extends { id: string }> {
  get(id: T['id']): Promise<T | null>;
  list(): Promise<T[]>;
  save(entity: T): Promise<void>;
  delete(id: T['id']): Promise<void>;
  clear(): Promise<void>;
}

export interface CollectionOptions<T extends { id: string }> {
  adapter: StorageAdapter;
  name: CollectionName;
  schema: z.ZodType<T>;
}

export function createCollection<T extends { id: string }>(options: CollectionOptions<T>): EntityCollection<T> {
  const { adapter, name, schema } = options;

  return {
    async get(id) {
      const raw = await adapter.get(name, id);
      return raw === null ? null : schema.parse(raw);
    },
    async list() {
      const raw = await adapter.list(name);
      return raw.map((item) => schema.parse(item));
    },
    async save(entity) {
      const parsed = schema.parse(entity);
      await adapter.put(name, parsed.id, parsed);
    },
    async delete(id) {
      await adapter.delete(name, id);
    },
    async clear() {
      await adapter.clear(name);
    },
  };
}
