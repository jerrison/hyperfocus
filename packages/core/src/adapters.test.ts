import { describe, expect, it } from 'vitest';
import {
  JsonFileStorageAdapter,
  LocalStorageAdapter,
  createLocalStore,
  newGoalId,
  newSeasonId,
  type JsonFileIO,
  type KeyValueStorage,
} from './index';

function fakeKeyValueStorage(): KeyValueStorage {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
}

function fakeJsonFileIO(
  initial: string | null = null,
): JsonFileIO & { contents: string | null; writes: number; backups: string[] } {
  const io = {
    contents: initial,
    writes: 0,
    backups: [] as string[],
    async read() {
      return io.contents;
    },
    async write(contents: string) {
      io.writes += 1;
      io.contents = contents;
    },
    async backup(contents: string) {
      io.backups.push(contents);
    },
  };
  return io;
}

describe('LocalStorageAdapter', () => {
  it('persists entities across adapter instances', async () => {
    const storage = fakeKeyValueStorage();
    const first = createLocalStore(new LocalStorageAdapter(storage));
    await first.seasons.save({
      id: newSeasonId(),
      name: 'Winter 2026',
      number: 1,
      startDate: '2026-12-01',
      endDate: '2027-02-28',
      status: 'active',
      manifesto: null,
      manifestoSignerName: null,
      manifestoSignedAt: null,
      wrappedAt: null,
      keepCoachMemory: true,
      createdAt: '2026-12-26T12:00:00.000Z',
    });

    const second = createLocalStore(new LocalStorageAdapter(storage));
    expect(await second.seasons.list()).toHaveLength(1);
    expect((await second.seasons.list())[0]?.name).toBe('Winter 2026');
  });

  it('returns copies and survives corrupt storage', async () => {
    const storage = fakeKeyValueStorage();
    storage.setItem('superfocus-clone:store:v1', '{not json');
    const adapter = new LocalStorageAdapter(storage);
    expect(await adapter.list('tasks')).toEqual([]);
    await adapter.put('tasks', 'a', { id: 'a', title: 'One' });
    const loaded = (await adapter.get('tasks', 'a')) as { title: string };
    loaded.title = 'Changed';
    expect(((await adapter.get('tasks', 'a')) as { title: string }).title).toBe('One');
  });

  it('rolls back the in-memory bucket when storage rejects a write', async () => {
    const map = new Map<string, string>();
    let failWrites = false;
    const storage: KeyValueStorage = {
      getItem: (key) => map.get(key) ?? null,
      setItem: (key, value) => {
        if (failWrites) throw new Error('QuotaExceededError');
        map.set(key, value);
      },
      removeItem: (key) => {
        map.delete(key);
      },
    };
    const adapter = new LocalStorageAdapter(storage);
    await adapter.put('tasks', 'a', { id: 'a', title: 'One' });
    failWrites = true;
    await expect(adapter.put('tasks', 'b', { id: 'b', title: 'Two' })).rejects.toThrow('QuotaExceededError');
    await expect(adapter.delete('tasks', 'a')).rejects.toThrow('QuotaExceededError');
    await expect(adapter.clear('tasks')).rejects.toThrow('QuotaExceededError');
    expect(await adapter.list('tasks')).toEqual([{ id: 'a', title: 'One' }]);
    failWrites = false;
    const reloaded = new LocalStorageAdapter(storage);
    expect(await reloaded.list('tasks')).toEqual([{ id: 'a', title: 'One' }]);
  });
});

describe('JsonFileStorageAdapter', () => {
  it('persists entities across adapter instances through the file IO', async () => {
    const io = fakeJsonFileIO();
    const first = createLocalStore(new JsonFileStorageAdapter(io));
    const goalId = newGoalId();
    await first.goals.save({
      id: goalId,
      name: 'Inbox',
      kind: 'inbox',
      color: 'gray',
      icon: 'inbox',
      archived: false,
      completedAt: null,
      order: 0,
      createdAt: '2026-12-26T12:00:00.000Z',
    });
    expect(io.contents).toContain('Inbox');

    const second = createLocalStore(new JsonFileStorageAdapter(io));
    expect(await second.goals.list()).toHaveLength(1);
    await second.goals.delete(goalId);
    expect(await second.goals.list()).toEqual([]);
  });

  it('serializes concurrent writes and keeps the latest state', async () => {
    const io = fakeJsonFileIO();
    const adapter = new JsonFileStorageAdapter(io);
    await Promise.all([
      adapter.put('tasks', 'a', { id: 'a', n: 1 }),
      adapter.put('tasks', 'b', { id: 'b', n: 2 }),
      adapter.put('tasks', 'c', { id: 'c', n: 3 }),
    ]);
    const reloaded = new JsonFileStorageAdapter(io);
    expect(await reloaded.list('tasks')).toHaveLength(3);
    expect(io.writes).toBe(3);
  });

  it('starts empty when the file is missing or corrupt', async () => {
    const missing = new JsonFileStorageAdapter(fakeJsonFileIO(null));
    expect(await missing.list('blocks')).toEqual([]);
    const corrupt = new JsonFileStorageAdapter(fakeJsonFileIO('{oops'));
    expect(await corrupt.list('blocks')).toEqual([]);
  });

  it('backs up a corrupt file before the first write overwrites it', async () => {
    const io = fakeJsonFileIO('{oops');
    const adapter = new JsonFileStorageAdapter(io);
    expect(await adapter.list('tasks')).toEqual([]);
    await adapter.put('tasks', 'a', { id: 'a', title: 'One' });
    expect(io.backups).toEqual(['{oops']);
    expect(io.contents).toContain('One');
    await adapter.put('tasks', 'b', { id: 'b', title: 'Two' });
    expect(io.backups).toEqual(['{oops']);
  });

  it('propagates read errors instead of resetting the file', async () => {
    const io = fakeJsonFileIO('{"version":1,"collections":{}}');
    io.read = async () => {
      throw new Error('EACCES');
    };
    const adapter = new JsonFileStorageAdapter(io);
    await expect(adapter.list('tasks')).rejects.toThrow('EACCES');
    await expect(adapter.put('tasks', 'a', { id: 'a' })).rejects.toThrow('EACCES');
    expect(io.writes).toBe(0);
  });

  it('retries the initial read after a transient read error', async () => {
    const io = fakeJsonFileIO('{"version":1,"collections":{"tasks":{"a":{"id":"a","title":"One"}}}}');
    const read = io.read.bind(io);
    let attempts = 0;
    io.read = async () => {
      attempts += 1;
      if (attempts === 1) throw new Error('EACCES');
      return read();
    };
    const adapter = new JsonFileStorageAdapter(io);
    await expect(adapter.list('tasks')).rejects.toThrow('EACCES');
    expect(await adapter.list('tasks')).toEqual([{ id: 'a', title: 'One' }]);
    expect(attempts).toBe(2);
  });
});
