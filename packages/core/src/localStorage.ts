import { cloneValue, emptyPersistedStore, parsePersistedStore, type PersistedStore } from './persisted';
import { MemoryStorageAdapter, type CollectionName, type StorageAdapter } from './storage';

export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export const BROWSER_STORAGE_KEY = 'superfocus-clone:store:v1';

export class LocalStorageAdapter implements StorageAdapter {
  readonly #storage: KeyValueStorage;
  readonly #key: string;
  #data: PersistedStore | null = null;

  constructor(storage: KeyValueStorage, key: string = BROWSER_STORAGE_KEY) {
    this.#storage = storage;
    this.#key = key;
  }

  #load(): PersistedStore {
    if (!this.#data) {
      this.#data = parsePersistedStore(this.#storage.getItem(this.#key));
    }
    return this.#data;
  }

  #bucket(collection: CollectionName): Record<string, unknown> {
    const data = this.#load();
    let bucket = data.collections[collection];
    if (!bucket) {
      bucket = {};
      data.collections[collection] = bucket;
    }
    return bucket;
  }

  #save(): void {
    this.#storage.setItem(this.#key, JSON.stringify(this.#load()));
  }

  async get(collection: CollectionName, id: string): Promise<unknown | null> {
    const value = this.#load().collections[collection]?.[id];
    return value === undefined ? null : cloneValue(value);
  }

  async put(collection: CollectionName, id: string, value: unknown): Promise<void> {
    const bucket = this.#bucket(collection);
    const previous = bucket[id];
    bucket[id] = cloneValue(value);
    try {
      this.#save();
    } catch (error) {
      if (previous === undefined) delete bucket[id];
      else bucket[id] = previous;
      throw error;
    }
  }

  async delete(collection: CollectionName, id: string): Promise<void> {
    const bucket = this.#load().collections[collection];
    if (!bucket) return;
    const previous = bucket[id];
    if (previous === undefined) return;
    delete bucket[id];
    try {
      this.#save();
    } catch (error) {
      bucket[id] = previous;
      throw error;
    }
  }

  async list(collection: CollectionName): Promise<unknown[]> {
    const bucket = this.#load().collections[collection];
    return bucket ? Object.values(bucket).map((value) => cloneValue(value)) : [];
  }

  async clear(collection: CollectionName): Promise<void> {
    const data = this.#load();
    const previous = data.collections[collection];
    delete data.collections[collection];
    try {
      this.#save();
    } catch (error) {
      if (previous !== undefined) data.collections[collection] = previous;
      throw error;
    }
  }
}

export function createBrowserStorageAdapter(): StorageAdapter {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const probe = '__superfocus_probe__';
      window.localStorage.setItem(probe, '1');
      window.localStorage.removeItem(probe);
      return new LocalStorageAdapter(window.localStorage);
    }
  } catch {
    // Storage can be unavailable (private mode, sandboxed frames); fall back to memory.
  }
  return new MemoryStorageAdapter();
}

export { emptyPersistedStore };
