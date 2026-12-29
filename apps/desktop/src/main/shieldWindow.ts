import { screen, type BrowserWindow } from 'electron';
import {
  SHIELD_INITIAL_HEIGHT,
  SHIELD_REVEAL_FALLBACK_MS,
  SHIELD_WIDTH,
  shieldPosition,
  type Rect,
  type ShieldWindowData,
} from '@superfocus/core';
import { IPC } from '../shared/ipc';
import { createOverlayWindow, setContentSizeIfChanged, setPositionIfChanged } from './windows';

export interface ShieldWindowOptions {
  width: number;
  height: number;
  x: number;
  y: number;
}

export interface ShieldWindowDeps {
  createWindow?: (options: ShieldWindowOptions) => BrowserWindow;
  workArea?: () => Rect;
  revealFallbackMs?: number;
}

export const SHIELD_MIN_HEIGHT = 140;
export const SHIELD_MAX_HEIGHT = 900;

export function clampShieldHeight(height: number): number {
  return Math.min(SHIELD_MAX_HEIGHT, Math.max(SHIELD_MIN_HEIGHT, Math.round(height)));
}

export class ShieldWindowController {
  #window: BrowserWindow | null = null;
  #latestData: ShieldWindowData | null = null;
  #pendingShow = false;
  #pendingHeight: number | null = null;
  #revealTimer: ReturnType<typeof setTimeout> | null = null;
  readonly #deps: ShieldWindowDeps;

  constructor(deps: ShieldWindowDeps = {}) {
    this.#deps = deps;
  }

  ensure(): BrowserWindow {
    if (this.#window && !this.#window.isDestroyed()) return this.#window;
    const area = this.#workArea();
    const position = shieldPosition(area, { width: SHIELD_WIDTH, height: SHIELD_INITIAL_HEIGHT });
    const window = this.#deps.createWindow
      ? this.#deps.createWindow({
          width: SHIELD_WIDTH,
          height: SHIELD_INITIAL_HEIGHT,
          x: position.x,
          y: position.y,
        })
      : createOverlayWindow('shield/index.html', {
          width: SHIELD_WIDTH,
          height: SHIELD_INITIAL_HEIGHT,
          x: position.x,
          y: position.y,
          movable: true,
        });
    window.on('closed', () => {
      this.#window = null;
    });
    this.#window = window;
    return window;
  }

  getWindow(): BrowserWindow | null {
    return this.#window && !this.#window.isDestroyed() ? this.#window : null;
  }

  show(data: ShieldWindowData): void {
    const window = this.ensure();
    this.#latestData = data;
    this.#pendingShow = true;
    if (window.webContents.isLoading()) {
      window.webContents.once('did-finish-load', () => this.#dispatch());
    } else {
      this.#dispatch();
    }
  }

  push(data: ShieldWindowData): void {
    this.#latestData = data;
    const window = this.getWindow();
    if (window?.isVisible()) window.webContents.send(IPC.shieldData, data);
  }

  ready(): void {
    const window = this.getWindow();
    if (!window || !this.#latestData) return;
    window.webContents.send(IPC.shieldData, this.#latestData);
    if (this.#pendingShow && !this.#revealTimer) this.#scheduleReveal();
  }

  resize(height: number): void {
    const window = this.getWindow();
    if (!window) return;
    const clamped = clampShieldHeight(height);
    if (window.isVisible()) {
      setContentSizeIfChanged(window, SHIELD_WIDTH, clamped);
      const position = shieldPosition(this.#workArea(), { width: SHIELD_WIDTH, height: clamped });
      setPositionIfChanged(window, position.x, position.y);
    } else {
      this.#pendingHeight = clamped;
    }
    this.#revealIfPending();
  }

  hide(): void {
    this.#pendingShow = false;
    this.#latestData = null;
    if (this.#revealTimer) clearTimeout(this.#revealTimer);
    this.#revealTimer = null;
    this.getWindow()?.hide();
  }

  isVisible(): boolean {
    return this.getWindow()?.isVisible() ?? false;
  }

  focus(): void {
    const window = this.getWindow();
    if (!window) return;
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
  }

  destroy(): void {
    this.hide();
    this.getWindow()?.destroy();
    this.#window = null;
  }

  #workArea(): Rect {
    if (this.#deps.workArea) return this.#deps.workArea();
    const point = screen.getCursorScreenPoint();
    return screen.getDisplayNearestPoint(point).workArea;
  }

  #dispatch(): void {
    const window = this.getWindow();
    if (!window || !this.#latestData) return;
    window.webContents.send(IPC.shieldData, this.#latestData);
    if (this.#pendingShow) this.#scheduleReveal();
  }

  #scheduleReveal(): void {
    if (this.#revealTimer) clearTimeout(this.#revealTimer);
    this.#revealTimer = setTimeout(() => this.#revealIfPending(), this.#deps.revealFallbackMs ?? SHIELD_REVEAL_FALLBACK_MS);
  }

  #revealIfPending(): void {
    const window = this.getWindow();
    if (!this.#pendingShow || !window) return;
    this.#pendingShow = false;
    if (this.#revealTimer) clearTimeout(this.#revealTimer);
    this.#revealTimer = null;
    window.show();
    const pendingHeight = this.#pendingHeight;
    this.#pendingHeight = null;
    const size = window.getContentSize();
    const width = size[0] ?? SHIELD_WIDTH;
    const height = pendingHeight ?? size[1] ?? SHIELD_INITIAL_HEIGHT;
    if (pendingHeight !== null) setContentSizeIfChanged(window, SHIELD_WIDTH, pendingHeight);
    const position = shieldPosition(this.#workArea(), { width, height });
    setPositionIfChanged(window, position.x, position.y);
    window.focus();
  }
}
