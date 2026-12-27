import { app } from 'electron';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { JsonFileStorageAdapter, type JsonFileIO } from '@superfocus/core';

export function storageFilePath(): string {
  return join(app.getPath('userData'), 'store.json');
}

export function createDesktopStorage(): JsonFileStorageAdapter {
  const filePath = storageFilePath();
  const io: JsonFileIO = {
    async read() {
      try {
        return await readFile(filePath, 'utf8');
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw error;
      }
    },
    async write(contents) {
      await mkdir(dirname(filePath), { recursive: true });
      const tempPath = `${filePath}.${process.pid}.tmp`;
      await writeFile(tempPath, contents, 'utf8');
      await rename(tempPath, filePath);
    },
    async backup(contents) {
      await mkdir(dirname(filePath), { recursive: true });
      await writeFile(`${filePath}.corrupt-${Date.now()}.bak`, contents, 'utf8');
    },
  };
  return new JsonFileStorageAdapter(io);
}
