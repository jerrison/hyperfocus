import { BrowserWindow, shell } from 'electron';
import { join } from 'node:path';
import type { DesktopWindowKind } from '../shared/windows';
import { isAllowedExternalUrl } from './validation';

const APP_TITLE = 'Superfocus';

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
  minWidth?: number;
  minHeight?: number;
  resizable?: boolean;
  movable?: boolean;
  focusable?: boolean;
}

export interface WindowBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function setBoundsIfChanged(window: BrowserWindow, bounds: WindowBounds, animate = false): boolean {
  const current = window.getBounds();
  if (
    current.x === bounds.x &&
    current.y === bounds.y &&
    current.width === bounds.width &&
    current.height === bounds.height
  ) {
    return false;
  }
  window.setBounds(bounds, animate);
  return true;
}

export function setContentSizeIfChanged(window: BrowserWindow, width: number, height: number): boolean {
  const [currentWidth, currentHeight] = window.getContentSize();
  if (currentWidth === width && currentHeight === height) return false;
  window.setContentSize(width, height);
  return true;
}

export function setPositionIfChanged(window: BrowserWindow, x: number, y: number): boolean {
  const [currentX, currentY] = window.getPosition();
  if (currentX === x && currentY === y) return false;
  window.setPosition(x, y, false);
  return true;
}

export function createOverlayWindow(entry: string, options: OverlayWindowOptions): BrowserWindow {
  const win = new BrowserWindow({
    width: options.width,
    height: options.height,
    ...(options.x !== undefined ? { x: options.x } : {}),
    ...(options.y !== undefined ? { y: options.y } : {}),
    ...(options.minWidth !== undefined ? { minWidth: options.minWidth } : {}),
    ...(options.minHeight !== undefined ? { minHeight: options.minHeight } : {}),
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

export function destroyOverlayWindows(
  windows: BrowserWindow[] = allWindows(),
  main: BrowserWindow | null = getMainWindow(),
): void {
  for (const window of windows) {
    if (window.isDestroyed() || window === main) continue;
    try {
      window.destroy();
    } catch (error) {
      console.error('[windows] failed to destroy overlay window', error);
    }
  }
}

export function broadcast(channel: string, ...args: unknown[]): void {
  for (const window of allWindows()) {
    window.webContents.send(channel, ...args);
  }
}
