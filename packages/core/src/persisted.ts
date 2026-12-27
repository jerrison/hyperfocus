import { collectionNames, type CollectionName } from './storage';

export interface PersistedStore {
  version: 1;
  collections: Partial<Record<CollectionName, Record<string, unknown>>>;
}

export function emptyPersistedStore(): PersistedStore {
  return { version: 1, collections: {} };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isPersistedStore(raw: string | null): boolean {
  if (!raw) return false;
  try {
    const parsed: unknown = JSON.parse(raw);
    return isRecord(parsed) && isRecord(parsed.collections);
  } catch {
    return false;
  }
}

export function parsePersistedStore(raw: string | null): PersistedStore {
  if (!raw) return emptyPersistedStore();
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed) || !isRecord(parsed.collections)) return emptyPersistedStore();
    const collections: PersistedStore['collections'] = {};
    for (const name of collectionNames) {
      const bucket = parsed.collections[name];
      if (isRecord(bucket)) collections[name] = bucket;
    }
    return { version: 1, collections };
  } catch {
    return emptyPersistedStore();
  }
}

export function cloneValue<T>(value: T): T {
  return structuredClone(value);
}
