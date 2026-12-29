import { screen, type BrowserWindow } from 'electron';
import {
  REMINDER_MIN_HEIGHT,
  REMINDER_REVEAL_FALLBACK_MS,
  REMINDER_WIDTH,
  clampReminderSize,
  reminderWindowPosition,
  type ReminderWindowData,
} from '@superfocus/core';
import { IPC } from '../shared/ipc';
import { createOverlayWindow, setContentSizeIfChanged, setPositionIfChanged } from './windows';

type Bounds = { x: number; y: number; width: number; height: number };

export class ReminderWindowController {
  #window: BrowserWindow | null = null;
  #latestData: ReminderWindowData | null = null;
  #pendingShow = false;
  #pendingSize: { width: number; height: number } | null = null;
  #revealTimer: ReturnType<typeof setTimeout> | null = null;
  readonly #getTimerBounds: () => Bounds | null;

  constructor(getTimerBounds: () => Bounds | null) {
    this.#getTimerBounds = getTimerBounds;
  }

  ensure(): BrowserWindow {
    if (this.#window && !this.#window.isDestroyed()) return this.#window;
    const size = { width: REMINDER_WIDTH, height: REMINDER_MIN_HEIGHT };
    const position = this.#targetPosition(size);
    const window = createOverlayWindow('reminder/index.html', {
      width: size.width,
      height: size.height,
      x: position.x,
      y: position.y,
      movable: false,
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

  show(data: ReminderWindowData): void {
    const window = this.ensure();
    this.#latestData = data;
    this.#pendingShow = true;
    if (window.webContents.isLoading()) {
      window.webContents.once('did-finish-load', () => this.#dispatch());
    } else {
      this.#dispatch();
    }
  }

  pushData(data: ReminderWindowData): void {
    this.#latestData = data;
    const window = this.getWindow();
    if (window?.isVisible()) window.webContents.send(IPC.reminderData, data);
  }

  resend(): void {
    const window = this.getWindow();
    if (!window || !this.#latestData) return;
    if (!this.#pendingShow && !window.isVisible()) return;
    window.webContents.send(IPC.reminderData, this.#latestData);
  }

  resize(size: { width: number; height: number }): void {
    const window = this.getWindow();
    if (!window) return;
    const clamped = clampReminderSize(size);
    if (window.isVisible()) {
      setContentSizeIfChanged(window, clamped.width, clamped.height);
      this.#position(window);
    } else {
      this.#pendingSize = clamped;
    }
    this.#revealIfPending();
  }

  hide(): void {
    this.#pendingShow = false;
    if (this.#revealTimer) clearTimeout(this.#revealTimer);
    this.#revealTimer = null;
    this.getWindow()?.hide();
  }

  isVisible(): boolean {
    return this.getWindow()?.isVisible() ?? false;
  }

  destroy(): void {
    this.hide();
    this.getWindow()?.destroy();
    this.#window = null;
  }

  #dispatch(): void {
    const window = this.getWindow();
    if (!this.#pendingShow || !window || !this.#latestData) return;
    window.webContents.send(IPC.reminderData, this.#latestData);
    if (this.#revealTimer) clearTimeout(this.#revealTimer);
    this.#revealTimer = setTimeout(() => this.#revealIfPending(), REMINDER_REVEAL_FALLBACK_MS);
  }

  #revealIfPending(): void {
    const window = this.getWindow();
    if (!this.#pendingShow || !window) return;
    this.#pendingShow = false;
    if (this.#revealTimer) clearTimeout(this.#revealTimer);
    this.#revealTimer = null;
    window.showInactive();
    const pendingSize = this.#pendingSize;
    this.#pendingSize = null;
    if (pendingSize) setContentSizeIfChanged(window, pendingSize.width, pendingSize.height);
    this.#position(window);
  }

  #position(window: BrowserWindow): void {
    const size = window.getContentSize();
    const width = size[0] ?? REMINDER_WIDTH;
    const height = size[1] ?? REMINDER_MIN_HEIGHT;
    const position = this.#targetPosition({ width, height });
    setPositionIfChanged(window, position.x, position.y);
  }

  #targetPosition(size: { width: number; height: number }): { x: number; y: number } {
    const point = screen.getCursorScreenPoint();
    const workArea = screen.getDisplayNearestPoint(point).workArea;
    return reminderWindowPosition(workArea, size, this.#getTimerBounds());
  }
}
