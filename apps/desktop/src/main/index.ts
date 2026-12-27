import { app, BrowserWindow, ipcMain, shell } from 'electron';
import { join } from 'node:path';
import { collectionNames, type CollectionName } from '@superfocus/core';
import { isDesktopWindowKind } from '../shared/windows';
import { createDesktopStorage } from './storage';
import { createAppWindow } from './windows';

const APP_NAME = 'Superfocus Clone';

app.setName(APP_NAME);
const userDataOverride = process.env['SUPERFOCUS_USER_DATA_DIR'];
app.setPath('userData', userDataOverride && userDataOverride.length > 0 ? userDataOverride : join(app.getPath('appData'), 'superfocus-clone'));

function isCollectionName(value: unknown): value is CollectionName {
  return typeof value === 'string' && collectionNames.some((name) => name === value);
}

function assertCollection(value: unknown): asserts value is CollectionName {
  if (!isCollectionName(value)) throw new Error(`Unknown collection: ${String(value)}`);
}

function assertId(value: unknown): asserts value is string {
  if (typeof value !== 'string' || value.length === 0) throw new Error('Invalid entity id');
}

app.on('web-contents-created', (_event, contents) => {
  contents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url);
    return { action: 'deny' };
  });
});

app.whenReady().then(() => {
  const storage = createDesktopStorage();

  ipcMain.handle('desktop:open-window', (_event, kind: unknown) => {
    if (isDesktopWindowKind(kind)) createAppWindow(kind);
  });

  ipcMain.handle('storage:get', (_event, collection: unknown, id: unknown) => {
    assertCollection(collection);
    assertId(id);
    return storage.get(collection, id);
  });
  ipcMain.handle('storage:put', (_event, collection: unknown, id: unknown, value: unknown) => {
    assertCollection(collection);
    assertId(id);
    return storage.put(collection, id, value);
  });
  ipcMain.handle('storage:delete', (_event, collection: unknown, id: unknown) => {
    assertCollection(collection);
    assertId(id);
    return storage.delete(collection, id);
  });
  ipcMain.handle('storage:list', (_event, collection: unknown) => {
    assertCollection(collection);
    return storage.list(collection);
  });
  ipcMain.handle('storage:clear', (_event, collection: unknown) => {
    assertCollection(collection);
    return storage.clear(collection);
  });

  createAppWindow('main');

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createAppWindow('main');
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
