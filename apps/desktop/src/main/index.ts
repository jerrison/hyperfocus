import { app, ipcMain, shell } from 'electron';
import { join } from 'node:path';
import { collectionNames, type CollectionName, type DesktopCommand, type SpotlightMode } from '@superfocus/core';
import type { ReminderCommand } from '../shared/bridge';
import { IPC } from '../shared/ipc';
import { isDesktopWindowKind } from '../shared/windows';
import { DesktopRuntime } from './runtime';
import { createDesktopStorage } from './storage';
import { createMainWindow, getMainWindow, openWindow, showMainWindow } from './windows';

const APP_NAME = 'Superfocus Clone';

app.setName(APP_NAME);
const userDataOverride = process.env['SUPERFOCUS_USER_DATA_DIR'];
app.setPath(
  'userData',
  userDataOverride && userDataOverride.length > 0 ? userDataOverride : join(app.getPath('appData'), 'superfocus-clone'),
);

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

let runtime: DesktopRuntime | null = null;

app.on('before-quit', () => {
  runtime?.stop();
});

app.whenReady().then(() => {
  const storage = createDesktopStorage();
  const desktopRuntime = new DesktopRuntime(storage);
  runtime = desktopRuntime;

  ipcMain.handle(IPC.openWindow, (_event, kind: unknown) => {
    if (isDesktopWindowKind(kind)) openWindow(kind);
  });

  ipcMain.handle('storage:get', (_event, collection: unknown, id: unknown) => {
    assertCollection(collection);
    assertId(id);
    return storage.get(collection, id);
  });
  ipcMain.handle('storage:put', async (_event, collection: unknown, id: unknown, value: unknown) => {
    assertCollection(collection);
    assertId(id);
    await storage.put(collection, id, value);
    await desktopRuntime.onStorageChanged(collection);
  });
  ipcMain.handle('storage:delete', async (_event, collection: unknown, id: unknown) => {
    assertCollection(collection);
    assertId(id);
    await storage.delete(collection, id);
    await desktopRuntime.onStorageChanged(collection);
  });
  ipcMain.handle('storage:list', (_event, collection: unknown) => {
    assertCollection(collection);
    return storage.list(collection);
  });
  ipcMain.handle('storage:clear', async (_event, collection: unknown) => {
    assertCollection(collection);
    await storage.clear(collection);
    await desktopRuntime.onStorageChanged(collection);
  });

  ipcMain.handle(IPC.getSnapshot, () => desktopRuntime.snapshot);
  ipcMain.handle(IPC.command, (_event, command: DesktopCommand) => desktopRuntime.handleCommand(command));
  ipcMain.handle(IPC.openSpotlight, (_event, mode: SpotlightMode) => desktopRuntime.openSpotlight(mode));
  ipcMain.handle(
    IPC.notifyBudgetUsage,
    (_event, input: { title: string; limitMinutes: number; usedMinutes: number }) =>
      desktopRuntime.notifyBudgetUsage(input),
  );
  ipcMain.handle(IPC.getTrayState, () => desktopRuntime.getTrayState());
  ipcMain.handle(IPC.invokeTrayItem, (_event, id: string) => desktopRuntime.invokeTrayItem(id));
  ipcMain.handle(IPC.takePendingNavigation, () => desktopRuntime.takePendingNavigation());

  ipcMain.handle(IPC.widgetMove, (_event, x: number, y: number) => desktopRuntime.widget.move(x, y));
  ipcMain.handle(IPC.widgetSetWidth, (_event, width: number) => desktopRuntime.widget.setWidth(width));
  ipcMain.handle(IPC.widgetResize, (_event, height: number, slack?: number) => desktopRuntime.widget.resize(height, slack));
  ipcMain.handle(IPC.widgetSetMinWidth, (_event, width: number) => desktopRuntime.widget.setMinWidth(width));
  ipcMain.handle(IPC.widgetSetMiniMode, (_event, on: boolean) => desktopRuntime.widget.setMiniMode(on));
  ipcMain.handle(IPC.widgetSetMini, (_event, on: boolean) => desktopRuntime.setWidgetMini(on));
  ipcMain.handle(IPC.widgetGetMini, async () => {
    const settings = await desktopRuntime.store.focusSettings.get('focus');
    return settings?.widgetMini ?? true;
  });
  ipcMain.handle(IPC.widgetHide, () => desktopRuntime.widget.hide());
  ipcMain.handle(IPC.widgetShow, () => desktopRuntime.widget.show());
  ipcMain.handle(IPC.widgetFocus, () => desktopRuntime.widget.focus());

  ipcMain.handle(IPC.spotlightHide, () => desktopRuntime.hideSpotlight());
  ipcMain.handle(IPC.spotlightResize, (_event, height: number, width?: number) => desktopRuntime.resizeSpotlight(height, width));
  ipcMain.handle(IPC.spotlightSetPinned, (_event, pinned: boolean) => desktopRuntime.setSpotlightPinned(pinned));
  ipcMain.handle(IPC.spotlightReady, (_event, openId: number) => desktopRuntime.readySpotlight(openId));
  ipcMain.handle(IPC.spotlightRequestDayBlocks, (_event, dateKey: string) => desktopRuntime.requestSpotlightDayBlocks(dateKey));
  ipcMain.handle(IPC.spotlightHandOffCoach, (_event, payload: { prompt: string }) => desktopRuntime.handOffCoach(payload));
  ipcMain.handle(IPC.spotlightNavigate, (_event, route: string) => desktopRuntime.spotlightNavigate(route));

  ipcMain.handle(IPC.reminderResize, (_event, size: { width: number; height: number }) =>
    desktopRuntime.reminderResize(size),
  );
  ipcMain.handle(IPC.reminderCommand, (_event, command: ReminderCommand) => desktopRuntime.handleReminderCommand(command));

  const main = createMainWindow();
  main.once('ready-to-show', () => {
    void desktopRuntime.start();
  });

  app.on('activate', () => {
    if (!getMainWindow()) createMainWindow();
    else showMainWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
