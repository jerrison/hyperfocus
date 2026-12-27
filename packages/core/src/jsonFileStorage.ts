import { cloneValue, isPersistedStore, parsePersistedStore, type PersistedStore } from './persisted';
import type { CollectionName, StorageAdapter } from './storage';

export interface JsonFileIO {
  read(): Promise<string | null>;
  write(contents: string): Promise<void>;
  backup?(contents: string): Promise<void>;
}

export class JsonFileStorageAdapter implements StorageAdapter {
  readonly #io: JsonFileIO;
  #data: PersistedStore | null = null;
  #loading: Promise<PersistedStore> | null = null;
  #writeChain: Promise<void> = Promise.resolve();
  #corruptRaw: string | null = null;

  constructor(io: JsonFileIO) {
    this.#io = io;
  }

  async #load(): Promise<PersistedStore> {
    if (this.#data) return this.#data;
    if (!this.#loading) {
      this.#loading = this.#io
        .read()
        .then((raw) => {
          if (raw !== null && raw.trim().length > 0 && !isPersistedStore(raw)) {
            this.#corruptRaw = raw;
          }
          const data = parsePersistedStore(raw);
          this.#data = data;
          return data;
        })
        .catch((error: unknown) => {
          this.#loading = null;
          throw error;
        });
    }
    return this.#loading;
  }

  async #persist(): Promise<void> {
    const snapshot = JSON.stringify(this.#data, null, 2);
    const corruptRaw = this.#corruptRaw;
    this.#corruptRaw = null;
    const write = async () => {
      if (corruptRaw !== null && this.#io.backup) {
        await this.#io.backup(corruptRaw);
      }
      await this.#io.write(snapshot);
    };
    this.#writeChain = this.#writeChain.then(write, write);
    await this.#writeChain;
  }

  async get(collection: CollectionName, id: string): Promise<unknown | null> {
    const data = await this.#load();
    const value = data.collections[collection]?.[id];
    return value === undefined ? null : cloneValue(value);
  }

  async put(collection: CollectionName, id: string, value: unknown): Promise<void> {
    const data = await this.#load();
    const bucket = data.collections[collection] ?? {};
    bucket[id] = cloneValue(value);
    data.collections[collection] = bucket;
    await this.#persist();
  }

  async delete(collection: CollectionName, id: string): Promise<void> {
    const data = await this.#load();
    const bucket = data.collections[collection];
    if (!bucket) return;
    delete bucket[id];
    await this.#persist();
  }

  async list(collection: CollectionName): Promise<unknown[]> {
    const data = await this.#load();
    const bucket = data.collections[collection];
    return bucket ? Object.values(bucket).map((value) => cloneValue(value)) : [];
  }

  async clear(collection: CollectionName): Promise<void> {
    const data = await this.#load();
    delete data.collections[collection];
    await this.#persist();
  }
}
