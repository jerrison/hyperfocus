import {
  defaultDesktopSettings,
  defaultPrivacyBlocklist,
  desktopSettingsSchema,
  type PrivacyBlocklist,
} from './domain';
import { collectionNames, type CollectionName } from './storage';
import { collectionSchemas, type LocalStore } from './store';
import { redactBlockedHeartbeat, type Heartbeat, type TrackingChunk } from './tracking';

export const DATA_EXPORT_FORMAT = 'superfocus-clone-export';
export const DATA_EXPORT_VERSION = 1;

export interface DataExport {
  format: typeof DATA_EXPORT_FORMAT;
  version: typeof DATA_EXPORT_VERSION;
  exportedAt: string;
  collections: Record<CollectionName, unknown[]>;
}

type ProviderSlot = { section: 'coach'; key: 'provider' } | { section: 'journal'; key: 'transcription' };

const PROVIDER_SLOTS: readonly ProviderSlot[] = [
  { section: 'coach', key: 'provider' },
  { section: 'journal', key: 'transcription' },
];

function providerIn(item: Record<string, unknown>, slot: ProviderSlot): Record<string, unknown> | null {
  const section = item[slot.section];
  if (!isRecord(section)) return null;
  const provider = section[slot.key];
  return isRecord(provider) ? provider : null;
}

function replaceProvider(
  item: Record<string, unknown>,
  slot: ProviderSlot,
  provider: Record<string, unknown>,
): Record<string, unknown> {
  const section = item[slot.section] as Record<string, unknown>;
  return { ...item, [slot.section]: { ...section, [slot.key]: provider } };
}

function redactSettings(item: unknown): unknown {
  if (!isRecord(item)) return item;
  let next: Record<string, unknown> = item;
  for (const slot of PROVIDER_SLOTS) {
    const provider = providerIn(next, slot);
    if (provider && typeof provider.apiKey === 'string' && provider.apiKey.length > 0) {
      next = replaceProvider(next, slot, { ...provider, apiKey: '' });
    }
  }
  return next;
}

interface ProviderIdentity {
  mode: string;
  baseUrl: string;
  model: string;
  apiKey: string;
}

function identityOf(provider: Record<string, unknown> | null): ProviderIdentity | null {
  if (!provider) return null;
  return {
    mode: typeof provider.mode === 'string' ? provider.mode : '',
    baseUrl: typeof provider.baseUrl === 'string' ? provider.baseUrl : '',
    model: typeof provider.model === 'string' ? provider.model : '',
    apiKey: typeof provider.apiKey === 'string' ? provider.apiKey : '',
  };
}

function withPreservedKey(item: unknown, existingSettings: unknown): unknown {
  if (!isRecord(item) || !isRecord(existingSettings)) return item;
  let next: Record<string, unknown> = item;
  for (const slot of PROVIDER_SLOTS) {
    const existingProvider = providerIn(existingSettings, slot);
    const existing = identityOf(existingProvider);
    if (!existing || !existing.apiKey || !existingProvider) continue;
    const provider = providerIn(next, slot);
    if (!provider) {
      const section = isRecord(next[slot.section]) ? (next[slot.section] as Record<string, unknown>) : {};
      next = { ...next, [slot.section]: { ...section, [slot.key]: existingProvider } };
      continue;
    }
    const incoming = identityOf(provider);
    if (!incoming || incoming.apiKey.length > 0) continue;
    if (incoming.mode !== existing.mode || incoming.baseUrl !== existing.baseUrl || incoming.model !== existing.model) continue;
    next = replaceProvider(next, slot, { ...provider, apiKey: existing.apiKey });
  }
  return next;
}

export async function exportAllData(store: LocalStore, now: Date = new Date()): Promise<DataExport> {
  const collections = {} as Record<CollectionName, unknown[]>;
  for (const name of collectionNames) {
    const items = await store[name].list();
    const sorted = [...items].sort((a, b) => a.id.localeCompare(b.id));
    collections[name] = name === 'appSettings' ? sorted.map(redactSettings) : sorted;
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

function sanitizeImportedChunk(chunk: TrackingChunk, blocklist: PrivacyBlocklist): TrackingChunk {
  let changed = false;
  const heartbeats: Heartbeat[] = chunk.heartbeats.map((beat) => {
    const next = redactBlockedHeartbeat(beat, blocklist);
    if (next !== beat) changed = true;
    return next;
  });
  return changed ? { ...chunk, heartbeats } : chunk;
}

export async function importAllData(store: LocalStore, json: string): Promise<ImportDataResult> {
  const { collections } = parseDataExport(json);
  const existingSettings = await store.appSettings.list();
  const existingSettingsItem = existingSettings[0] ?? null;
  const validated: Partial<Record<CollectionName, { id: string }[]>> = {};
  for (const name of collectionNames) {
    const items = collections[name];
    if (!items) continue;
    const schema = collectionSchemas[name];
    const parsedItems: { id: string }[] = [];
    for (let index = 0; index < items.length; index += 1) {
      const candidate = name === 'appSettings' ? withPreservedKey(items[index], existingSettingsItem) : items[index];
      const result = schema.safeParse(candidate);
      if (!result.success) {
        throw new Error(`Collection “${name}” has an invalid item at position ${index + 1}.`);
      }
      parsedItems.push(result.data);
    }
    validated[name] = parsedItems;
  }
  const desktopCandidate =
    validated.desktopSettings?.[0] ?? (await store.desktopSettings.get('desktop')) ?? defaultDesktopSettings;
  const importedBlocklist = desktopSettingsSchema.parse(desktopCandidate).tracking.privacyBlocklist ?? defaultPrivacyBlocklist;
  const counts = {} as Record<CollectionName, number>;
  let total = 0;
  for (const name of collectionNames) {
    const rawItems = validated[name] ?? [];
    const items =
      name === 'trackingChunks'
        ? (rawItems as unknown as TrackingChunk[]).map((chunk) => sanitizeImportedChunk(chunk, importedBlocklist))
        : rawItems;
    const incomingIds = new Set(items.map((item) => item.id));
    const existing = await store[name].list();
    for (const item of items) {
      await store[name].save(item as never);
    }
    for (const old of existing) {
      if (!incomingIds.has(old.id)) await store[name].delete(old.id as never);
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
    coachReports: 'Coach reports',
    coachTargets: 'Coaching loops',
    compassAssessments: 'Compass assessments',
    coachKickoff: 'Coach kickoff',
    loops: 'Loops',
    loopRuns: 'Loop runs',
    syncSessions: 'Syncs',
    blockingPresets: 'Blocking presets',
    blockingSettings: 'Blocking settings',
    blockingUnlocks: 'Blocking unlocks',
    attentionBudgetSettings: 'Attention budget settings',
    attentionBudgetDays: 'Attention budget days',
    topThingSettings: 'Top Thing settings',
    topThingDays: 'Top Thing days',
    trackingChunks: 'Tracking chunks',
    trackingIdleSpans: 'Tracking idle spans',
    trackingCards: 'Tracking cards',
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
