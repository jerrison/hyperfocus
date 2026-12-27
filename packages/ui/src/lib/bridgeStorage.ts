import type { CollectionName, StorageAdapter } from '@superfocus/core';

export interface StorageBridge {
  get(collection: CollectionName, id: string): Promise<unknown | null>;
  put(collection: CollectionName, id: string, value: unknown): Promise<void>;
  delete(collection: CollectionName, id: string): Promise<void>;
  list(collection: CollectionName): Promise<unknown[]>;
  clear(collection: CollectionName): Promise<void>;
}

export function createBridgeStorageAdapter(bridge: StorageBridge): StorageAdapter {
  return {
    get: (collection, id) => bridge.get(collection, id),
    put: (collection, id, value) => bridge.put(collection, id, value),
    delete: (collection, id) => bridge.delete(collection, id),
    list: (collection) => bridge.list(collection),
    clear: (collection) => bridge.clear(collection),
  };
}
