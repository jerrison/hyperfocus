import { describe, expect, it } from 'vitest';
import { createFileIO, type StorageFileOps } from './storageFile';

function errorWithCode(code: string): NodeJS.ErrnoException {
  const error = new Error(code) as NodeJS.ErrnoException;
  error.code = code;
  return error;
}

function fakeOps(overrides: Partial<StorageFileOps> = {}): StorageFileOps & { files: Map<string, string>; delays: number[] } {
  const files = new Map<string, string>();
  const delays: number[] = [];
  const ops: StorageFileOps & { files: Map<string, string>; delays: number[] } = {
    files,
    delays,
    mkdir: async () => undefined,
    readFile: async (path) => {
      const value = files.get(path);
      if (value === undefined) throw errorWithCode('ENOENT');
      return value;
    },
    rename: async (from, to) => {
      const value = files.get(from);
      if (value === undefined) throw errorWithCode('ENOENT');
      files.delete(from);
      files.set(to, value);
    },
    writeFile: async (path, contents) => {
      files.set(path, contents);
    },
    delay: async (ms) => {
      delays.push(ms);
    },
    ...overrides,
  };
  return ops;
}

describe('desktop storage file IO', () => {
  it('reads the store and treats a missing file as empty', async () => {
    const ops = fakeOps();
    const io = createFileIO('/data/store.json', ops);
    expect(await io.read()).toBeNull();
    ops.files.set('/data/store.json', '{"version":1}');
    expect(await io.read()).toBe('{"version":1}');
  });

  it('writes through a temp file and renames it into place', async () => {
    const ops = fakeOps();
    const io = createFileIO('/data/store.json', ops);
    await io.write('{"version":1}');
    expect(ops.files.get('/data/store.json')).toBe('{"version":1}');
    expect([...ops.files.keys()]).toEqual(['/data/store.json']);
  });

  it('retries transient Windows rename locks and succeeds', async () => {
    let attempts = 0;
    const ops = fakeOps({
      rename: async (from, to) => {
        attempts += 1;
        if (attempts < 3) throw errorWithCode(attempts === 1 ? 'EPERM' : 'EBUSY');
        const value = ops.files.get(from);
        if (value === undefined) throw errorWithCode('ENOENT');
        ops.files.delete(from);
        ops.files.set(to, value);
      },
    });
    const io = createFileIO('/data/store.json', ops);
    await io.write('{"version":2}');
    expect(attempts).toBe(3);
    expect(ops.files.get('/data/store.json')).toBe('{"version":2}');
    expect(ops.delays).toEqual([25, 50]);
  });

  it('gives up after repeated transient failures and does not retry other errors', async () => {
    let attempts = 0;
    const locked = createFileIO(
      '/data/store.json',
      fakeOps({
        rename: async () => {
          attempts += 1;
          throw errorWithCode('EPERM');
        },
      }),
    );
    await expect(locked.write('{}')).rejects.toThrow('EPERM');
    expect(attempts).toBe(8);

    let otherAttempts = 0;
    const broken = createFileIO(
      '/data/store.json',
      fakeOps({
        rename: async () => {
          otherAttempts += 1;
          throw errorWithCode('ENOSPC');
        },
      }),
    );
    await expect(broken.write('{}')).rejects.toThrow('ENOSPC');
    expect(otherAttempts).toBe(1);
  });

  it('backs up corrupt contents next to the store', async () => {
    const ops = fakeOps();
    const io = createFileIO('/data/store.json', ops);
    await io.backup?.('{oops');
    const backup = [...ops.files.keys()].find((path) => path.startsWith('/data/store.json.corrupt-'));
    expect(backup).toBeDefined();
    expect(ops.files.get(backup as string)).toBe('{oops');
  });
});
