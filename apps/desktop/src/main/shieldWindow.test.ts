import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BrowserWindow } from 'electron';
import type { ShieldLockData } from '@superfocus/core';
import { IPC } from '../shared/ipc';
import { SHIELD_MAX_HEIGHT, SHIELD_MIN_HEIGHT, ShieldWindowController, clampShieldHeight } from './shieldWindow';

class FakeWindow {
  destroyed = false;
  visible = false;
  focused = false;
  loading = true;
  size: [number, number] = [420, 340];
  position: [number, number] = [0, 0];
  contentSizeCalls: Array<{ width: number; height: number; visible: boolean }> = [];
  positionCalls: Array<{ x: number; y: number; visible: boolean }> = [];
  sent: Array<{ channel: string; payload: unknown }> = [];
  #listeners = new Map<string, Array<(...args: unknown[]) => void>>();
  #loadListeners: Array<() => void> = [];
  webContents = {
    isLoading: () => this.loading,
    once: (event: string, callback: () => void) => {
      if (event === 'did-finish-load') this.#loadListeners.push(callback);
    },
    send: (channel: string, payload: unknown) => {
      this.sent.push({ channel, payload });
    },
  };

  on(event: string, callback: (...args: unknown[]) => void): void {
    const list = this.#listeners.get(event) ?? [];
    list.push(callback);
    this.#listeners.set(event, list);
  }

  isDestroyed(): boolean {
    return this.destroyed;
  }

  isVisible(): boolean {
    return this.visible;
  }

  isMinimized(): boolean {
    return false;
  }

  show(): void {
    this.visible = true;
  }

  hide(): void {
    this.visible = false;
  }

  focus(): void {
    this.focused = true;
  }

  setContentSize(width: number, height: number): void {
    this.contentSizeCalls.push({ width, height, visible: this.visible });
    this.size = [width, height];
  }

  getSize(): [number, number] {
    return [...this.size];
  }

  getContentSize(): [number, number] {
    return [...this.size];
  }

  setPosition(x: number, y: number): void {
    this.positionCalls.push({ x, y, visible: this.visible });
    this.position = [x, y];
  }

  getPosition(): [number, number] {
    return [...this.position];
  }

  destroy(): void {
    this.destroyed = true;
    for (const listener of this.#listeners.get('closed') ?? []) listener();
  }

  finishLoad(): void {
    this.loading = false;
    for (const listener of this.#loadListeners.splice(0)) listener();
  }
}

const DATA: ShieldLockData = {
  kind: 'lock',
  window: {
    id: 'focus:1:preset',
    kind: 'focus',
    mode: 'block',
    presetName: 'Deep work',
    title: 'Deep work',
    endMs: null,
  },
  appName: 'Slack',
  appIcon: null,
  holdSeconds: 10,
  unlockState: 'idle',
  error: null,
  theme: 'light',
};

function createHarness() {
  const windows: FakeWindow[] = [];
  const controller = new ShieldWindowController({
    createWindow: (options) => {
      const window = new FakeWindow();
      window.size = [options.width, options.height];
      window.position = [options.x, options.y];
      windows.push(window);
      return window as unknown as BrowserWindow;
    },
    workArea: () => ({ x: 0, y: 0, width: 1440, height: 900 }),
    revealFallbackMs: 600,
  });
  return { controller, windows };
}

describe('clampShieldHeight', () => {
  it('keeps the shield between its minimum and maximum height', () => {
    expect(clampShieldHeight(100)).toBe(SHIELD_MIN_HEIGHT);
    expect(clampShieldHeight(2000)).toBe(SHIELD_MAX_HEIGHT);
    expect(clampShieldHeight(340.4)).toBe(340);
  });
});

describe('ShieldWindowController', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('waits for the renderer to load and reveals after the fallback delay', () => {
    const { controller, windows } = createHarness();
    controller.show(DATA);
    expect(windows).toHaveLength(1);
    const window = windows[0]!;
    expect(window.size).toEqual([420, 340]);
    expect(window.position).toEqual([510, 187]);
    expect(window.sent).toHaveLength(0);
    expect(window.visible).toBe(false);

    window.finishLoad();
    expect(window.sent).toEqual([{ channel: IPC.shieldData, payload: DATA }]);
    expect(window.visible).toBe(false);

    vi.advanceTimersByTime(600);
    expect(window.visible).toBe(true);
    expect(window.focused).toBe(true);
    expect(window.position).toEqual([510, 187]);
    expect(window.contentSizeCalls).toEqual([]);
    expect(window.positionCalls).toEqual([]);
  });

  it('reveals immediately when the renderer reports its height', () => {
    const { controller, windows } = createHarness();
    controller.show(DATA);
    const window = windows[0]!;
    window.finishLoad();
    controller.ready();
    expect(window.sent).toHaveLength(2);
    controller.resize(520);
    expect(window.size).toEqual([420, 520]);
    expect(window.visible).toBe(true);
    expect(window.position).toEqual([510, 127]);
    controller.resize(5000);
    expect(window.size).toEqual([420, SHIELD_MAX_HEIGHT]);
    expect(window.contentSizeCalls).toEqual([
      { width: 420, height: 520, visible: true },
      { width: 420, height: SHIELD_MAX_HEIGHT, visible: true },
    ]);
    expect(window.positionCalls).toEqual([
      { x: 510, y: 127, visible: true },
      { x: 510, y: 0, visible: true },
    ]);
  });

  it('repositions a visible shield when its height changes', () => {
    const { controller, windows } = createHarness();
    controller.show(DATA);
    const window = windows[0]!;
    window.finishLoad();
    controller.ready();
    vi.advanceTimersByTime(600);
    expect(window.position).toEqual([510, 187]);
    controller.resize(520);
    expect(window.size).toEqual([420, 520]);
    expect(window.position).toEqual([510, 127]);
    expect(window.contentSizeCalls).toEqual([{ width: 420, height: 520, visible: true }]);
    expect(window.positionCalls).toEqual([{ x: 510, y: 127, visible: true }]);
  });

  it('hides and clears data, and ignores late ready calls', () => {
    const { controller, windows } = createHarness();
    controller.show(DATA);
    const window = windows[0]!;
    window.finishLoad();
    controller.hide();
    expect(window.visible).toBe(false);
    const sentBefore = window.sent.length;
    controller.ready();
    expect(window.sent).toHaveLength(sentBefore);
    vi.advanceTimersByTime(1000);
    expect(window.visible).toBe(false);
  });

  it('pushes updates only while visible', () => {
    const { controller, windows } = createHarness();
    controller.show(DATA);
    const window = windows[0]!;
    window.finishLoad();
    const next: ShieldLockData = { ...DATA, unlockState: 'offline' };
    controller.push(next);
    expect(window.sent).toHaveLength(1);
    controller.resize(400);
    expect(window.visible).toBe(true);
    controller.push(next);
    expect(window.sent.at(-1)).toEqual({ channel: IPC.shieldData, payload: next });
  });

  it('destroys the window and hides on destroy', () => {
    const { controller, windows } = createHarness();
    controller.show(DATA);
    const window = windows[0]!;
    controller.destroy();
    expect(window.destroyed).toBe(true);
    expect(controller.getWindow()).toBeNull();
    expect(controller.isVisible()).toBe(false);
  });

  it('skips resize and position changes that leave the shield where it is', () => {
    const { controller, windows } = createHarness();
    controller.show(DATA);
    const window = windows[0]!;
    window.finishLoad();
    controller.ready();
    expect(window.contentSizeCalls).toEqual([]);
    expect(window.positionCalls).toEqual([]);

    controller.resize(340);
    expect(window.visible).toBe(true);
    expect(window.contentSizeCalls).toEqual([]);
    expect(window.positionCalls).toEqual([]);

    controller.resize(520);
    controller.resize(520);
    expect(window.contentSizeCalls).toEqual([{ width: 420, height: 520, visible: true }]);
    expect(window.positionCalls).toEqual([{ x: 510, y: 127, visible: true }]);
    expect(window.visible).toBe(true);
  });
});
