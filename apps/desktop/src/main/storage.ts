import { app } from 'electron';
import { join } from 'node:path';
import { JsonFileStorageAdapter } from '@superfocus/core';
import { createFileIO } from './storageFile';

export function storageFilePath(): string {
  return join(app.getPath('userData'), 'store.json');
}

export function createDesktopStorage(): JsonFileStorageAdapter {
  return new JsonFileStorageAdapter(createFileIO(storageFilePath()));
}
