import { app, ipcMain, Menu, shell } from 'electron';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { collectionNames, type CollectionName, type DesktopCommand, type SpotlightMode } from '@superfocus/core';
import type { ReminderCommand } from '../shared/bridge';
import { IPC } from '../shared/ipc';
import { isDesktopWindowKind } from '../shared/windows';
import { DEEP_LINK_SCHEME, deepLinkFromArgv, parseDeepLink } from './deepLink';
import { DesktopRuntime } from './runtime';
import { createDesktopStorage } from './storage';
import {
  assertBoolean,
  assertBudgetUsage,
  assertDateKey,
  assertDesktopCommand,
  assertExportFileName,
  assertExternalUrl,
  assertFiniteNumber,
  assertReminderCommand,
  assertRoute,
  assertShieldCommand,
  assertShortcutMap,
  assertSize,
  assertSpotlightMode,
  assertString,
  isAllowedExternalUrl,
  isInternalUrl,
} from './validation';
import { createMainWindow, getMainWindow, markQuitting, openWindow, showMainWindow } from './windows';

const APP_NAME = 'Superfocus Clone';
const APP_USER_MODEL_ID = 'me.superfocus.clone';

app.setName(APP_NAME);
if (process.platform === 'win32') app.setAppUserModelId(APP_USER_MODEL_ID);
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

let runtime: DesktopRuntime | null = null;
let pendingDeepLinkRoute: string | null = null;

function handleDeepLink(url: string): boolean {
  const target = parseDeepLink(url);
  if (!target) return false;
  if (runtime) runtime.sendNavigate({ route: target.route, type: 'open_link' });
  else pendingDeepLinkRoute = target.route;
  return true;
}

function registerDeepLinkProtocol(): void {
  if (process.platform === 'darwin' || !app.isPackaged) return;
  app.setAsDefaultProtocolClient(DEEP_LINK_SCHEME);
}

function startApp(): void {
  registerDeepLinkProtocol();
  if (process.platform !== 'darwin') Menu.setApplicationMenu(null);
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
  ipcMain.handle(IPC.command, (_event, command: DesktopCommand) =>
    desktopRuntime.handleCommand(assertDesktopCommand(command)),
  );
  ipcMain.handle(IPC.openSpotlight, (_event, mode: SpotlightMode) => desktopRuntime.openSpotlight(assertSpotlightMode(mode)));
  ipcMain.handle(
    IPC.notifyBudgetUsage,
    (_event, input: { title: string; limitMinutes: number; usedMinutes: number }) =>
      desktopRuntime.notifyBudgetUsage(assertBudgetUsage(input)),
  );
  ipcMain.handle(IPC.getTrayState, () => desktopRuntime.getTrayState());
  ipcMain.handle(IPC.invokeTrayItem, (_event, id: string) => desktopRuntime.invokeTrayItem(assertString(id, 'id')));
  ipcMain.handle(IPC.takePendingNavigation, () => desktopRuntime.takePendingNavigation());
  ipcMain.handle(IPC.rendererReady, () => desktopRuntime.markRendererReady());

  ipcMain.handle(IPC.widgetMove, (_event, x: number, y: number) =>
    desktopRuntime.widget.move(assertFiniteNumber(x, 'x'), assertFiniteNumber(y, 'y')),
  );
  ipcMain.handle(IPC.widgetGetBounds, () => desktopRuntime.widget.getBounds());
  ipcMain.handle(IPC.widgetSetWidth, (_event, width: number) =>
    desktopRuntime.widget.setWidth(assertFiniteNumber(width, 'width')),
  );
  ipcMain.handle(IPC.widgetResize, (_event, height: number, slack?: number) =>
    desktopRuntime.widget.resize(
      assertFiniteNumber(height, 'height'),
      slack === undefined ? undefined : assertFiniteNumber(slack, 'slack'),
    ),
  );
  ipcMain.handle(IPC.widgetSetMinWidth, (_event, width: number) =>
    desktopRuntime.widget.setMinWidth(assertFiniteNumber(width, 'width')),
  );
  ipcMain.handle(IPC.widgetSetMiniMode, (_event, on: boolean) =>
    desktopRuntime.widget.setMiniMode(assertBoolean(on, 'miniMode')),
  );
  ipcMain.handle(IPC.widgetSetMini, (_event, on: boolean) => desktopRuntime.setWidgetMini(assertBoolean(on, 'mini')));
  ipcMain.handle(IPC.widgetGetMini, async () => {
    const settings = await desktopRuntime.store.focusSettings.get('focus');
    return settings?.widgetMini ?? true;
  });
  ipcMain.handle(IPC.widgetHide, () => desktopRuntime.widget.hide());
  ipcMain.handle(IPC.widgetShow, () => desktopRuntime.widget.show());
  ipcMain.handle(IPC.widgetFocus, () => desktopRuntime.widget.focus());
  ipcMain.handle(IPC.widgetRefreshHover, () => desktopRuntime.widget.refreshHover());

  ipcMain.handle(IPC.spotlightHide, () => desktopRuntime.hideSpotlight());
  ipcMain.handle(IPC.spotlightResize, (_event, height: number, width?: number) =>
    desktopRuntime.resizeSpotlight(
      assertFiniteNumber(height, 'height'),
      width === undefined ? undefined : assertFiniteNumber(width, 'width'),
    ),
  );
  ipcMain.handle(IPC.spotlightSetPinned, (_event, pinned: boolean) =>
    desktopRuntime.setSpotlightPinned(assertBoolean(pinned, 'pinned')),
  );
  ipcMain.handle(IPC.spotlightReady, (_event, openId: number) =>
    desktopRuntime.readySpotlight(assertFiniteNumber(openId, 'openId')),
  );
  ipcMain.handle(IPC.spotlightRequestDayBlocks, (_event, dateKey: string) =>
    desktopRuntime.requestSpotlightDayBlocks(assertDateKey(dateKey)),
  );
  ipcMain.handle(IPC.spotlightHandOffCoach, (_event, payload: { prompt: string }) => {
    if (!payload || typeof payload !== 'object') throw new Error('Invalid coach handoff');
    return desktopRuntime.handOffCoach({ prompt: assertString(payload.prompt, 'prompt', true) });
  });
  ipcMain.handle(IPC.spotlightNavigate, (_event, route: string) =>
    desktopRuntime.spotlightNavigate(assertRoute(route)),
  );

  ipcMain.handle(IPC.reminderResize, (_event, size: { width: number; height: number }) =>
    desktopRuntime.reminderResize(assertSize(size, 'reminder size')),
  );
  ipcMain.handle(IPC.reminderReady, () => desktopRuntime.reminderReady());
  ipcMain.handle(IPC.reminderCommand, (_event, command: ReminderCommand) =>
    desktopRuntime.handleReminderCommand(assertReminderCommand(command)),
  );

  ipcMain.handle(IPC.shieldReady, () => desktopRuntime.shieldReady());
  ipcMain.handle(IPC.shieldResize, (_event, height: number) =>
    desktopRuntime.shieldResize(assertFiniteNumber(height, 'height')),
  );
  ipcMain.handle(IPC.shieldCommand, (_event, command: unknown) =>
    desktopRuntime.handleShieldCommand(assertShieldCommand(command)),
  );

  ipcMain.handle(IPC.blockingListInstalledApps, () => desktopRuntime.listInstalledApps());
  ipcMain.handle(IPC.blockingListRunningApps, () => desktopRuntime.listRunningApps());
  ipcMain.handle(IPC.blockingStatus, () => desktopRuntime.getBlockingStatus());
  ipcMain.handle(IPC.blockingShowShield, () => desktopRuntime.showShieldForActive());
  ipcMain.handle(IPC.blockingApplyHosts, () => desktopRuntime.applyHosts());
  ipcMain.handle(IPC.blockingRemoveHosts, () => desktopRuntime.removeHosts());
  ipcMain.handle(IPC.blockingGenerateExtension, () => desktopRuntime.generateExtension());
  ipcMain.handle(IPC.blockingWebsiteStatus, () => desktopRuntime.getWebsiteStatus());
  ipcMain.handle(IPC.blockingForceUnlockBudget, () => desktopRuntime.forceUnlockBudget());

  ipcMain.handle(IPC.appInfo, () => desktopRuntime.getAppInfo());
  ipcMain.handle(IPC.setOpenAtLogin, (_event, enabled: boolean) =>
    desktopRuntime.setOpenAtLogin(assertBoolean(enabled, 'openAtLogin')),
  );
  ipcMain.handle(IPC.setShortcuts, (_event, shortcuts: unknown) =>
    desktopRuntime.applyShortcuts(assertShortcutMap(shortcuts)),
  );
  ipcMain.handle(IPC.writeExport, async (_event, fileName: unknown, contents: unknown) => {
    const safeName = assertExportFileName(fileName);
    const text = assertString(contents, 'contents', true);
    const exportDir = join(app.getPath('userData'), 'exports');
    await mkdir(exportDir, { recursive: true });
    const filePath = join(exportDir, safeName);
    await writeFile(filePath, text, 'utf8');
    return { path: filePath };
  });
  ipcMain.handle(IPC.openExternal, async (_event, url: unknown) => {
    await shell.openExternal(assertExternalUrl(url));
  });

  const main = createMainWindow();
  main.once('ready-to-show', () => {
    void desktopRuntime.start();
  });

  const initialLink = deepLinkFromArgv(process.argv);
  if (initialLink) handleDeepLink(initialLink);
  if (pendingDeepLinkRoute) {
    desktopRuntime.sendNavigate({ route: pendingDeepLinkRoute, type: 'open_link' });
    pendingDeepLinkRoute = null;
  }

  app.on('activate', () => {
    if (!getMainWindow()) createMainWindow();
    else showMainWindow();
  });
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', (_event, commandLine) => {
    const link = deepLinkFromArgv(commandLine);
    if (!link || !handleDeepLink(link)) showMainWindow();
  });

  app.on('open-url', (event, url) => {
    event.preventDefault();
    handleDeepLink(url);
  });

  app.on('web-contents-created', (_event, contents) => {
    contents.setWindowOpenHandler(({ url }) => {
      if (isAllowedExternalUrl(url)) void shell.openExternal(url);
      return { action: 'deny' };
    });
    contents.on('will-navigate', (event, url) => {
      if (isInternalUrl(url)) return;
      event.preventDefault();
      if (isAllowedExternalUrl(url)) void shell.openExternal(url);
    });
  });

  app.on('before-quit', () => {
    markQuitting();
    runtime?.stop();
  });

  app.whenReady().then(startApp);

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
