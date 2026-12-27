import { BrowserWindow, screen } from 'electron';
import { join } from 'node:path';
import type { DesktopWindowKind } from '../shared/windows';

const APP_TITLE = 'Superfocus';

interface WindowSpec {
  entry: string;
  width: number;
  height: number;
  minWidth?: number;
  minHeight?: number;
  maxWidth?: number;
  maxHeight?: number;
  frame: boolean;
  resizable: boolean;
  alwaysOnTop: boolean;
  skipTaskbar: boolean;
  show: boolean;
  position?: 'shield' | 'spotlight';
}

const WINDOW_SPECS: Record<DesktopWindowKind, WindowSpec> = {
  main: {
    entry: 'index.html',
    width: 1440,
    height: 900,
    minWidth: 800,
    minHeight: 600,
    frame: true,
    resizable: true,
    alwaysOnTop: false,
    skipTaskbar: false,
    show: false,
  },
  mini: {
    entry: 'mini/index.html',
    width: 360,
    height: 96,
    minWidth: 320,
    maxWidth: 600,
    frame: false,
    resizable: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    show: false,
  },
  reminder: {
    entry: 'reminder/index.html',
    width: 380,
    height: 120,
    frame: false,
    resizable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    show: false,
  },
  shield: {
    entry: 'shield/index.html',
    width: 420,
    height: 340,
    frame: false,
    resizable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    show: false,
    position: 'shield',
  },
  spotlight: {
    entry: 'spotlight/index.html',
    width: 480,
    height: 140,
    minHeight: 88,
    maxWidth: 900,
    frame: false,
    resizable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    show: false,
    position: 'spotlight',
  },
};

const windows = new Map<DesktopWindowKind, BrowserWindow>();

function positionWindow(window: BrowserWindow, spec: WindowSpec): void {
  if (!spec.position) return;
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const area = display.workArea;
  const bounds = window.getBounds();

  if (spec.position === 'shield') {
    window.setBounds({
      x: Math.round(area.x + (area.width - bounds.width) / 2),
      y: Math.round(area.y + area.height / 3),
      width: bounds.width,
      height: bounds.height,
    });
    return;
  }

  const maxHeight = Math.round(area.height * 0.72);
  window.setBounds({
    x: Math.round(area.x + (area.width - bounds.width) / 2),
    y: Math.round(area.y + area.height * 0.24),
    width: bounds.width,
    height: Math.min(bounds.height, maxHeight),
  });
}

export function createAppWindow(kind: DesktopWindowKind): BrowserWindow {
  const existing = windows.get(kind);
  if (existing && !existing.isDestroyed()) {
    existing.show();
    existing.focus();
    return existing;
  }

  const spec = WINDOW_SPECS[kind];
  const isMacMain = process.platform === 'darwin' && kind === 'main';
  const window = new BrowserWindow({
    width: spec.width,
    height: spec.height,
    minWidth: spec.minWidth,
    minHeight: spec.minHeight,
    maxWidth: spec.maxWidth,
    maxHeight: spec.maxHeight,
    frame: spec.frame,
    resizable: spec.resizable,
    alwaysOnTop: spec.alwaysOnTop,
    skipTaskbar: spec.skipTaskbar,
    show: spec.show,
    title: APP_TITLE,
    backgroundColor: '#f5f5f5',
    ...(isMacMain ? { titleBarStyle: 'hiddenInset' as const, trafficLightPosition: { x: 19, y: 15 } } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  window.once('ready-to-show', () => {
    positionWindow(window, spec);
    window.show();
  });

  window.on('closed', () => {
    windows.delete(kind);
  });

  const devServerUrl = process.env['ELECTRON_RENDERER_URL'];
  if (devServerUrl) {
    const base = devServerUrl.endsWith('/') ? devServerUrl : `${devServerUrl}/`;
    void window.loadURL(new URL(spec.entry, base).toString());
  } else {
    void window.loadFile(join(__dirname, `../renderer/${spec.entry}`));
  }

  windows.set(kind, window);
  return window;
}
