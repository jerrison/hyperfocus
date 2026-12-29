import { app, screen, type BrowserWindow } from 'electron';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
  COMPACT_HEIGHT,
  HOVER_POLL_MS,
  WIDGET_MAX_WIDTH,
  WIDGET_MIN_WIDTH,
  clampWidgetWidth,
  defaultWidgetPosition,
  fitOnScreen,
  isPointInHoverZone,
} from '@superfocus/core';
import { IPC } from '../shared/ipc';
import { createOverlayWindow, setBoundsIfChanged } from './windows';

interface FloatingWindowState {
  x?: number;
  y?: number;
  width?: number;
}

function statePath(): string {
  return join(app.getPath('userData'), 'floating-window-state.json');
}

function loadState(): FloatingWindowState {
  try {
    return JSON.parse(readFileSync(statePath(), 'utf8')) as FloatingWindowState;
  } catch {
    return {};
  }
}

function saveStateFile(state: FloatingWindowState): void {
  try {
    mkdirSync(dirname(statePath()), { recursive: true });
    writeFileSync(statePath(), JSON.stringify(state));
  } catch (error) {
    console.error('[widget] failed to save floating window state', error);
  }
}

export class WidgetController {
  #window: BrowserWindow | null = null;
  #size = { width: WIDGET_MIN_WIDTH, height: COMPACT_HEIGHT };
  #minWidth = WIDGET_MIN_WIDTH;
  #pendingPosition: { x: number; y: number } | null = null;
  #hoverPoll: ReturnType<typeof setInterval> | null = null;
  #lastHoverInside: boolean | null = null;
  #saveMoveTimer: ReturnType<typeof setTimeout> | null = null;
  #saveWidthTimer: ReturnType<typeof setTimeout> | null = null;

  ensure(): BrowserWindow {
    if (this.#window && !this.#window.isDestroyed()) return this.#window;
    const state = loadState();
    const width = clampWidgetWidth(state.width ?? WIDGET_MIN_WIDTH);
    const fallback = defaultWidgetPosition(screen.getPrimaryDisplay().workArea, width);
    this.#size = { width, height: COMPACT_HEIGHT };
    const window = createOverlayWindow('mini/index.html', {
      width,
      height: COMPACT_HEIGHT,
      x: state.x ?? fallback.x,
      y: state.y ?? fallback.y,
      minWidth: this.#minWidth,
      minHeight: COMPACT_HEIGHT,
      resizable: true,
    });
    window.on('moved', () => this.#saveState());
    window.on('resized', () => this.#syncBounds());
    window.on('closed', () => {
      this.#window = null;
      this.stopHoverPoll();
    });
    this.#window = window;
    return window;
  }

  getWindow(): BrowserWindow | null {
    return this.#window && !this.#window.isDestroyed() ? this.#window : null;
  }

  show(): void {
    const window = this.ensure();
    window.showInactive();
    this.ensureOnScreen();
  }

  focus(): void {
    const window = this.ensure();
    if (!window.isVisible()) window.showInactive();
    this.ensureOnScreen();
    window.focus();
  }

  hide(): void {
    this.getWindow()?.hide();
  }

  isVisible(): boolean {
    return this.getWindow()?.isVisible() ?? false;
  }

  getBounds(): { x: number; y: number; width: number; height: number } | null {
    const window = this.getWindow();
    return window ? window.getBounds() : null;
  }

  resize(height: number, slack = 0): void {
    const window = this.getWindow();
    if (!window) return;
    const bounds = window.getBounds();
    const display = screen.getDisplayNearestPoint({
      x: Math.round(bounds.x + this.#size.width / 2),
      y: Math.round(bounds.y + bounds.height / 2),
    });
    const maxHeight = Math.max(COMPACT_HEIGHT, display.workArea.height);
    const clamped = Math.min(maxHeight, Math.max(COMPACT_HEIGHT, Math.round(height)));
    const fit = fitOnScreen({ ...bounds, width: this.#size.width, height: clamped }, display.workArea);
    this.#size = {
      width: this.#size.width,
      height: Math.min(maxHeight, clamped + Math.min(Math.round(slack), fit.roomBelow)),
    };
    if (window.isVisible()) this.#place(fit.x, fit.y);
  }

  move(x: number, y: number): void {
    const window = this.getWindow();
    if (!window) return;
    if (window.isVisible()) {
      this.#pendingPosition = null;
      this.#place(x, y);
    } else {
      this.#pendingPosition = { x: Math.round(x), y: Math.round(y) };
    }
    if (this.#saveMoveTimer) clearTimeout(this.#saveMoveTimer);
    this.#saveMoveTimer = setTimeout(() => this.#saveState(), 500);
  }

  setWidth(width: number): void {
    const window = this.getWindow();
    if (!window) return;
    const clamped = Math.min(Math.max(Math.round(width), this.#minWidth), WIDGET_MAX_WIDTH);
    this.#size = { ...this.#size, width: clamped };
    if (window.isVisible()) this.ensureOnScreen();
    if (this.#saveWidthTimer) clearTimeout(this.#saveWidthTimer);
    this.#saveWidthTimer = setTimeout(() => this.#saveState(), 500);
  }

  setMinWidth(width: number): void {
    const window = this.getWindow();
    if (!window) return;
    this.#minWidth = Math.min(Math.max(Math.round(width), WIDGET_MIN_WIDTH), WIDGET_MAX_WIDTH);
    const [minWidth, minHeight] = window.getMinimumSize();
    if (minWidth !== this.#minWidth || minHeight !== COMPACT_HEIGHT) {
      window.setMinimumSize(this.#minWidth, COMPACT_HEIGHT);
    }
    if (this.#size.width < this.#minWidth) {
      this.#size = { ...this.#size, width: this.#minWidth };
      if (window.isVisible()) this.ensureOnScreen();
    }
  }

  setMiniMode(on: boolean): void {
    const window = this.getWindow();
    if (!window) return;
    this.stopHoverPoll();
    if (!on) {
      window.setIgnoreMouseEvents(false);
      return;
    }
    this.#hoverPoll = setInterval(() => {
      const current = this.getWindow();
      if (!current) return;
      const point = screen.getCursorScreenPoint();
      const bounds = current.getBounds();
      const inside = isPointInHoverZone(point, bounds, this.#lastHoverInside ?? false);
      this.#applyHoverState(inside);
    }, HOVER_POLL_MS);
  }

  refreshHover(): void {
    const window = this.getWindow();
    if (!window || !this.#hoverPoll) return;
    const point = screen.getCursorScreenPoint();
    const bounds = window.getBounds();
    this.#applyHoverState(isPointInHoverZone(point, bounds, true), true);
  }

  stopHoverPoll(): void {
    if (this.#hoverPoll) clearInterval(this.#hoverPoll);
    this.#hoverPoll = null;
    this.#lastHoverInside = null;
  }

  destroy(): void {
    this.stopHoverPoll();
    if (this.#saveMoveTimer) {
      clearTimeout(this.#saveMoveTimer);
      this.#saveMoveTimer = null;
    }
    if (this.#saveWidthTimer) {
      clearTimeout(this.#saveWidthTimer);
      this.#saveWidthTimer = null;
    }
    this.#saveState();
    this.getWindow()?.destroy();
    this.#window = null;
  }

  #applyHoverState(inside: boolean, force = false): void {
    const window = this.getWindow();
    if (!window || (!force && inside === this.#lastHoverInside)) return;
    this.#lastHoverInside = inside;
    window.setIgnoreMouseEvents(!inside, { forward: true });
    window.webContents.send(IPC.widgetHover, inside);
  }

  #place(x: number, y: number): void {
    const window = this.getWindow();
    if (!window) return;
    setBoundsIfChanged(window, { x: Math.round(x), y: Math.round(y), ...this.#size }, false);
  }

  ensureOnScreen(): void {
    const window = this.getWindow();
    if (!window) return;
    const bounds = window.getBounds();
    const x = this.#pendingPosition?.x ?? bounds.x;
    const y = this.#pendingPosition?.y ?? bounds.y;
    const display = screen.getDisplayNearestPoint({
      x: Math.round(x + this.#size.width / 2),
      y: Math.round(y + this.#size.height / 2),
    });
    const fit = fitOnScreen({ x, y, width: this.#size.width, height: this.#size.height }, display.workArea);
    this.#pendingPosition = null;
    this.#place(fit.x, fit.y);
  }

  #syncBounds(): void {
    const window = this.getWindow();
    if (!window) return;
    const bounds = window.getBounds();
    const width = clampWidgetWidth(bounds.width);
    const height = Math.max(COMPACT_HEIGHT, bounds.height);
    if (width !== this.#size.width || height !== this.#size.height) {
      this.#size = { width, height };
    }
    if (window.isVisible() && (width !== bounds.width || height !== bounds.height)) {
      setBoundsIfChanged(window, { ...bounds, width, height }, false);
    }
    this.#saveState();
  }

  #saveState(): void {
    const window = this.getWindow();
    if (!window) return;
    const bounds = window.getBounds();
    const x = this.#pendingPosition?.x ?? bounds.x;
    const y = this.#pendingPosition?.y ?? bounds.y;
    saveStateFile({ x, y, width: clampWidgetWidth(this.#size.width) });
  }
}
