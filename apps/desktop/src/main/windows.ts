import { BrowserWindow, app, shell } from 'electron';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { DesktopWindowKind } from '../shared/windows';
import { isAllowedExternalUrl } from './validation';

const APP_TITLE = 'Superfocus';

function mainWindowIcon(): string | undefined {
  if (process.platform !== 'win32') return undefined;
  const candidates = [
    join(process.resourcesPath, 'icon.ico'),
    join(app.getAppPath(), 'resources', 'icon.ico'),
    join(__dirname, '../../resources/icon.ico'),
  ];
  return candidates.find((candidate) => existsSync(candidate));
}

const windows = new Map<DesktopWindowKind, BrowserWindow>();
let quitting = false;

export function markQuitting(): void {
  quitting = true;
}

function openExternalSafely(url: string): void {
  if (isAllowedExternalUrl(url)) void shell.openExternal(url);
}

function loadRenderer(win: BrowserWindow, entry: string): void {
  const devServerUrl = process.env['ELECTRON_RENDERER_URL'];
  if (devServerUrl) {
    const base = devServerUrl.endsWith('/') ? devServerUrl : `${devServerUrl}/`;
    void win.loadURL(new URL(entry, base).toString());
  } else {
    void win.loadFile(join(__dirname, `../renderer/${entry}`));
  }
}

export interface OverlayWindowOptions {
  width: number;
  height: number;
  x?: number;
  y?: number;
  resizable?: boolean;
  movable?: boolean;
  focusable?: boolean;
}

export function createOverlayWindow(entry: string, options: OverlayWindowOptions): BrowserWindow {
  const win = new BrowserWindow({
    width: options.width,
    height: options.height,
    ...(options.x !== undefined ? { x: options.x } : {}),
    ...(options.y !== undefined ? { y: options.y } : {}),
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: options.resizable ?? false,
    movable: options.movable ?? true,
    focusable: options.focusable ?? true,
    closable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    hasShadow: false,
    ...(process.platform === 'darwin' ? { type: 'panel' as const } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });
  win.setAlwaysOnTop(true, 'screen-saver');
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
  win.webContents.setWindowOpenHandler(({ url }) => {
    openExternalSafely(url);
    return { action: 'deny' };
  });
  loadRenderer(win, entry);
  return win;
}

export function createMainWindow(): BrowserWindow {
  const existing = windows.get('main');
  if (existing && !existing.isDestroyed()) return existing;
  const isMac = process.platform === 'darwin';
  const icon = mainWindowIcon();
  const window = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 800,
    minHeight: 600,
    frame: true,
    resizable: true,
    show: false,
    title: APP_TITLE,
    backgroundColor: '#f5f5f5',
    ...(isMac ? { titleBarStyle: 'hiddenInset' as const, trafficLightPosition: { x: 19, y: 15 } } : {}),
    ...(icon ? { icon } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });
  window.once('ready-to-show', () => {
    window.show();
  });
  window.on('close', (event) => {
    if (quitting) return;
    event.preventDefault();
    window.hide();
  });
  window.on('closed', () => {
    windows.delete('main');
  });
  window.webContents.setWindowOpenHandler(({ url }) => {
    openExternalSafely(url);
    return { action: 'deny' };
  });
  loadRenderer(window, 'index.html');
  windows.set('main', window);
  return window;
}

export function getMainWindow(): BrowserWindow | null {
  const window = windows.get('main');
  return window && !window.isDestroyed() ? window : null;
}

export function showMainWindow(): BrowserWindow {
  const window = getMainWindow() ?? createMainWindow();
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
  return window;
}

export function openWindow(kind: DesktopWindowKind): BrowserWindow | null {
  if (kind === 'main') return showMainWindow();
  return null;
}

export function allWindows(): BrowserWindow[] {
  return BrowserWindow.getAllWindows().filter((window) => !window.isDestroyed());
}

export function broadcast(channel: string, ...args: unknown[]): void {
  for (const window of allWindows()) {
    window.webContents.send(channel, ...args);
  }
}
