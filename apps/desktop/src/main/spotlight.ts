import { screen, type BrowserWindow } from 'electron';
import {
  REVEAL_TIMEOUT_MS,
  SPOTLIGHT_INITIAL_HEIGHT,
  SPOTLIGHT_WIDTH,
  clampSpotlightHeight,
  clampSpotlightWidth,
  spotlightMaxHeight,
  spotlightPosition,
  type SpotlightDayBlock,
  type SpotlightGoalData,
  type SpotlightMode,
  type SpotlightOpenedRequest,
} from '@superfocus/core';
import { IPC } from '../shared/ipc';
import { createOverlayWindow, setBoundsIfChanged, type WindowBounds } from './windows';

export class SpotlightController {
  #window: BrowserWindow | null = null;
  #openMode: SpotlightMode | null = null;
  #openId = 0;
  #pinned = false;
  #awaitingReveal = false;
  #pendingBounds: WindowBounds | null = null;
  #pendingResize: { height: number; width: number } | null = null;
  #revealTimeout: ReturnType<typeof setTimeout> | null = null;
  #loadListener: (() => void) | null = null;
  #latestData: { goals: SpotlightGoalData[] } | null = null;

  ensure(): BrowserWindow {
    if (this.#window && !this.#window.isDestroyed()) return this.#window;
    const position = spotlightPosition(
      screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea,
      SPOTLIGHT_WIDTH,
    );
    const window = createOverlayWindow('spotlight/index.html', {
      width: SPOTLIGHT_WIDTH,
      height: SPOTLIGHT_INITIAL_HEIGHT,
      x: position.x,
      y: position.y,
    });
    window.on('blur', () => {
      if (this.#pinned) return;
      this.hide();
    });
    window.on('closed', () => {
      this.#window = null;
      this.#pinned = false;
    });
    this.#window = window;
    return window;
  }

  getWindow(): BrowserWindow | null {
    return this.#window && !this.#window.isDestroyed() ? this.#window : null;
  }

  show(mode: SpotlightMode = 'task'): void {
    const window = this.ensure();
    const visible = window.isVisible();
    window.setOpacity(0);
    if (!visible) {
      const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
      const position = spotlightPosition(display.workArea, SPOTLIGHT_WIDTH);
      this.#pendingBounds = {
        x: position.x,
        y: position.y,
        width: SPOTLIGHT_WIDTH,
        height: SPOTLIGHT_INITIAL_HEIGHT,
      };
    }
    this.#openMode = mode;
    this.#pinned = false;
    this.#openId += 1;
    this.#awaitingReveal = true;
    if (window.webContents.isLoading()) {
      if (this.#loadListener) window.webContents.removeListener('did-finish-load', this.#loadListener);
      this.#loadListener = () => {
        this.#loadListener = null;
        this.#dispatchOpened();
      };
      window.webContents.once('did-finish-load', this.#loadListener);
    } else {
      this.#dispatchOpened();
    }
  }

  toggle(mode: SpotlightMode = 'task'): void {
    const showing = this.isVisible() || this.#awaitingReveal;
    if (showing && this.#openMode === mode) this.hide();
    else this.show(mode);
  }

  hide(): void {
    this.#awaitingReveal = false;
    this.#pendingBounds = null;
    this.#pendingResize = null;
    this.#clearRevealTimeout();
    this.#pinned = false;
    this.#openMode = null;
    const window = this.getWindow();
    window?.webContents.send(IPC.spotlightHidden);
    window?.hide();
  }

  ready(openId: number): void {
    if (openId === this.#openId) this.#reveal();
  }

  setPinned(pinned: boolean): void {
    this.#pinned = pinned;
  }

  resize(height: number, width: number = SPOTLIGHT_WIDTH): void {
    const window = this.getWindow();
    if (!window) return;
    if (!window.isVisible()) {
      if (this.#awaitingReveal) this.#pendingResize = { height, width };
      return;
    }
    this.#applyResize(window, height, width);
  }

  setData(data: { goals: SpotlightGoalData[] }): void {
    this.#latestData = data;
    const window = this.getWindow();
    if (window?.isVisible()) window.webContents.send(IPC.spotlightData, data);
  }

  sendDayBlocks(data: { dateKey: string; blocks: SpotlightDayBlock[] }): void {
    this.getWindow()?.webContents.send(IPC.spotlightDayBlocks, data);
  }

  isVisible(): boolean {
    return this.getWindow()?.isVisible() ?? false;
  }

  destroy(): void {
    this.#awaitingReveal = false;
    this.#pendingBounds = null;
    this.#pendingResize = null;
    this.#clearRevealTimeout();
    const window = this.getWindow();
    if (window && this.#loadListener) window.webContents.removeListener('did-finish-load', this.#loadListener);
    this.#loadListener = null;
    window?.destroy();
    this.#window = null;
  }

  #dispatchOpened(): void {
    const window = this.getWindow();
    if (!this.#awaitingReveal || !window || !this.#openMode) return;
    window.show();
    window.focus();
    const pendingBounds = this.#pendingBounds;
    this.#pendingBounds = null;
    if (pendingBounds) setBoundsIfChanged(window, pendingBounds);
    const pendingResize = this.#pendingResize;
    this.#pendingResize = null;
    if (pendingResize) this.#applyResize(window, pendingResize.height, pendingResize.width);
    if (this.#latestData) window.webContents.send(IPC.spotlightData, this.#latestData);
    const request: SpotlightOpenedRequest = {
      mode: this.#openMode,
      openId: this.#openId,
      maxHeight: spotlightMaxHeight(screen.getDisplayMatching(window.getBounds()).workArea),
    };
    window.webContents.send(IPC.spotlightOpened, request);
    this.#clearRevealTimeout();
    this.#revealTimeout = setTimeout(() => this.#reveal(), REVEAL_TIMEOUT_MS);
  }

  #applyResize(window: BrowserWindow, height: number, width: number): void {
    const maxHeight = spotlightMaxHeight(screen.getDisplayMatching(window.getBounds()).workArea);
    const h = clampSpotlightHeight(height, maxHeight);
    const bounds = window.getBounds();
    const w = clampSpotlightWidth(width, this.#openMode);
    setBoundsIfChanged(window, {
      x: Math.round(bounds.x + (bounds.width - w) / 2),
      y: bounds.y,
      width: w,
      height: h,
    });
    if (process.platform === 'darwin') window.invalidateShadow();
  }

  #reveal(): void {
    this.#clearRevealTimeout();
    const window = this.getWindow();
    if (!this.#awaitingReveal || !window) return;
    this.#awaitingReveal = false;
    window.setOpacity(1);
  }

  #clearRevealTimeout(): void {
    if (this.#revealTimeout) clearTimeout(this.#revealTimeout);
    this.#revealTimeout = null;
  }
}
