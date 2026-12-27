import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { JsonFileIO } from '@superfocus/core';

const TRANSIENT_WRITE_CODES = new Set(['EPERM', 'EACCES', 'EBUSY']);
const WRITE_ATTEMPTS = 8;

export interface StorageFileOps {
  mkdir(path: string, options: { recursive: true }): Promise<unknown>;
  readFile(path: string, encoding: 'utf8'): Promise<string>;
  rename(from: string, to: string): Promise<void>;
  writeFile(path: string, contents: string, encoding: 'utf8'): Promise<void>;
  delay(ms: number): Promise<void>;
}

const defaultOps: StorageFileOps = {
  mkdir: (path, options) => mkdir(path, options),
  readFile: (path, encoding) => readFile(path, encoding),
  rename: (from, to) => rename(from, to),
  writeFile: (path, contents, encoding) => writeFile(path, contents, encoding),
  delay: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

export function createFileIO(filePath: string, ops: StorageFileOps = defaultOps): JsonFileIO {
  return {
    async read() {
      try {
        return await ops.readFile(filePath, 'utf8');
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw error;
      }
    },
    async write(contents) {
      await ops.mkdir(dirname(filePath), { recursive: true });
      const tempPath = `${filePath}.${process.pid}.tmp`;
      let lastError: unknown;
      for (let attempt = 0; attempt < WRITE_ATTEMPTS; attempt += 1) {
        try {
          await ops.writeFile(tempPath, contents, 'utf8');
          await ops.rename(tempPath, filePath);
          return;
        } catch (error) {
          lastError = error;
          const code = (error as NodeJS.ErrnoException).code;
          if (!code || !TRANSIENT_WRITE_CODES.has(code)) throw error;
          await ops.delay(25 * (attempt + 1));
        }
      }
      throw lastError;
    },
    async backup(contents) {
      await ops.mkdir(dirname(filePath), { recursive: true });
      await ops.writeFile(`${filePath}.corrupt-${Date.now()}.bak`, contents, 'utf8');
    },
  };
}
