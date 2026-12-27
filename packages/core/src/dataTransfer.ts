import { collectionNames, type CollectionName } from './storage';
import { collectionSchemas, type LocalStore } from './store';

export const DATA_EXPORT_FORMAT = 'superfocus-clone-export';
export const DATA_EXPORT_VERSION = 1;

export interface DataExport {
  format: typeof DATA_EXPORT_FORMAT;
  version: typeof DATA_EXPORT_VERSION;
  exportedAt: string;
  collections: Record<CollectionName, unknown[]>;
}

export async function exportAllData(store: LocalStore, now: Date = new Date()): Promise<DataExport> {
  const collections = {} as Record<CollectionName, unknown[]>;
  for (const name of collectionNames) {
    const items = await store[name].list();
    collections[name] = [...items].sort((a, b) => a.id.localeCompare(b.id));
  }
  return {
    format: DATA_EXPORT_FORMAT,
    version: DATA_EXPORT_VERSION,
    exportedAt: now.toISOString(),
    collections,
  };
}

export function serializeDataExport(data: DataExport): string {
  return JSON.stringify(data, null, 2);
}

export interface ImportDataResult {
  counts: Record<CollectionName, number>;
  total: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function parseDataExport(json: string): { collections: Partial<Record<CollectionName, unknown[]>> } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new Error('That file is not valid JSON.');
  }
  if (!isRecord(parsed) || !isRecord(parsed.collections)) {
    throw new Error('That file is not a Superfocus export.');
  }
  const collections: Partial<Record<CollectionName, unknown[]>> = {};
  for (const name of collectionNames) {
    const bucket = parsed.collections[name];
    if (bucket === undefined) continue;
    if (Array.isArray(bucket)) {
      collections[name] = bucket;
    } else if (isRecord(bucket)) {
      collections[name] = Object.values(bucket);
    } else {
      throw new Error(`Collection “${name}” is not a list.`);
    }
  }
  return { collections };
}

export async function importAllData(store: LocalStore, json: string): Promise<ImportDataResult> {
  const { collections } = parseDataExport(json);
  const validated: Partial<Record<CollectionName, { id: string }[]>> = {};
  for (const name of collectionNames) {
    const items = collections[name];
    if (!items) continue;
    const schema = collectionSchemas[name];
    const parsedItems: { id: string }[] = [];
    for (let index = 0; index < items.length; index += 1) {
      const result = schema.safeParse(items[index]);
      if (!result.success) {
        throw new Error(`Collection “${name}” has an invalid item at position ${index + 1}.`);
      }
      parsedItems.push(result.data);
    }
    validated[name] = parsedItems;
  }
  for (const name of collectionNames) {
    await store[name].clear();
  }
  const counts = {} as Record<CollectionName, number>;
  let total = 0;
  for (const name of collectionNames) {
    const items = validated[name] ?? [];
    for (const item of items) {
      await store[name].save(item as never);
    }
    counts[name] = items.length;
    total += items.length;
  }
  return { counts, total };
}

export function dataExportSummary(data: DataExport): { label: string; count: number }[] {
  const labels: Partial<Record<CollectionName, string>> = {
    seasons: 'Seasons',
    goals: 'Goals',
    milestones: 'Milestones',
    tasks: 'Tasks',
    subtasks: 'Subtasks',
    blocks: 'Blocks',
    focusSessions: 'Focus sessions',
    journalEntries: 'Journal entries',
    coachThreads: 'Coach conversations',
    coachMessages: 'Coach messages',
    coachMemory: 'Coach memory',
    loops: 'Loops',
    loopRuns: 'Loop runs',
    syncSessions: 'Syncs',
  };
  const rows: { label: string; count: number }[] = [];
  for (const name of collectionNames) {
    const label = labels[name];
    if (!label) continue;
    const count = data.collections[name]?.length ?? 0;
    if (count > 0) rows.push({ label, count });
  }
  return rows;
}
