import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReminderWindowData } from '@superfocus/core';
import { ReminderWindowController } from './reminderWindow';
import type * as WindowsModule from './windows';

type Rect = { x: number; y: number; width: number; height: number };

const harness = vi.hoisted(() => {
  class FakeWindow {
    bounds: Rect;
    visible = false;
    destroyed = false;
    loading = true;
    contentSizeCalls: Array<{ width: number; height: number; visible: boolean }> = [];
    positionCalls: Array<{ x: number; y: number; animate: boolean; visible: boolean }> = [];
    sent: Array<{ channel: string; payload: unknown }> = [];
    loadListeners: Array<() => void> = [];
    listeners = new Map<string, Array<() => void>>();
    webContents = {
      isLoading: () => this.loading,
      once: (event: string, callback: () => void) => {
        if (event === 'did-finish-load') this.loadListeners.push(callback);
      },
      send: (channel: string, payload: unknown) => {
        this.sent.push({ channel, payload });
      },
    };

    constructor(
      readonly entry: string,
      options: { x?: number; y?: number; width: number; height: number; movable?: boolean },
    ) {
      this.bounds = { x: options.x ?? 0, y: options.y ?? 0, width: options.width, height: options.height };
    }

    on(event: string, callback: () => void): void {
      const list = this.listeners.get(event) ?? [];
      list.push(callback);
      this.listeners.set(event, list);
    }

    emit(event: string): void {
      for (const callback of this.listeners.get(event) ?? []) callback();
    }

    isDestroyed(): boolean {
      return this.destroyed;
    }

    getBounds(): Rect {
      return { ...this.bounds };
    }

    getSize(): [number, number] {
      return [this.bounds.width, this.bounds.height];
    }

    getContentSize(): [number, number] {
      return [this.bounds.width, this.bounds.height];
    }

    getPosition(): [number, number] {
      return [this.bounds.x, this.bounds.y];
    }

    setContentSize(width: number, height: number): void {
      this.contentSizeCalls.push({ width, height, visible: this.visible });
      this.bounds.width = width;
      this.bounds.height = height;
    }

    setPosition(x: number, y: number, animate = false): void {
      this.positionCalls.push({ x, y, animate, visible: this.visible });
      this.bounds.x = x;
      this.bounds.y = y;
    }

    isVisible(): boolean {
      return this.visible;
    }

    showInactive(): void {
      this.visible = true;
    }

    hide(): void {
      this.visible = false;
    }

    destroy(): void {
      this.destroyed = true;
      this.emit('closed');
    }

    finishLoad(): void {
      this.loading = false;
      for (const callback of this.loadListeners.splice(0)) callback();
    }
  }

  return {
    FakeWindow,
    created: [] as FakeWindow[],
    workArea: { x: 0, y: 45, width: 1736, height: 1037 },
  };
});

vi.mock('electron', () => ({
  screen: {
    getCursorScreenPoint: () => ({ x: 100, y: 100 }),
    getDisplayNearestPoint: () => ({ workArea: harness.workArea }),
  },
}));

vi.mock('./windows', async (importOriginal) => {
  const actual = await importOriginal<typeof WindowsModule>();
  return {
    ...actual,
    createOverlayWindow: (
      entry: string,
      options: { x?: number; y?: number; width: number; height: number; movable?: boolean },
    ) => {
      const window = new harness.FakeWindow(entry, options);
      harness.created.push(window);
      return window;
    },
  };
});

const NOTICE: ReminderWindowData = {
  kind: 'notice',
  id: 'notice-1',
  type: 'system',
  title: 'Reminders are on',
  body: 'Superfocus will nudge you before blocks start.',
  ctaLabel: 'Open',
  route: '/focus',
  theme: 'light',
};

let timerBounds: Rect | null = null;
let controller: ReminderWindowController;

beforeEach(() => {
  harness.created.length = 0;
  timerBounds = null;
  controller = new ReminderWindowController(() => timerBounds);
});

afterEach(() => {
  controller.destroy();
});

describe('ReminderWindowController', () => {
  it('creates the reminder at its final position and reveals it without frame changes', () => {
    controller.show(NOTICE);
    const window = harness.created[0]!;
    expect(window.entry).toBe('reminder/index.html');
    expect(window.bounds).toEqual({ x: 1332, y: 69, width: 380, height: 96 });

    window.finishLoad();
    controller.resize({ width: 380, height: 96 });
    controller.resize({ width: 380, height: 96 });
    expect(window.visible).toBe(true);
    expect(window.contentSizeCalls).toEqual([]);
    expect(window.positionCalls).toEqual([]);
  });

  it('places the reminder below the visible floating timer when they overlap', () => {
    timerBounds = { x: 1392, y: 69, width: 320, height: 242 };
    controller.show(NOTICE);
    const window = harness.created[0]!;
    expect(window.bounds).toEqual({ x: 1332, y: 321, width: 380, height: 96 });
    expect(window.positionCalls).toEqual([]);
  });

  it('resizes and repositions only when the reported height or position changes', () => {
    timerBounds = { x: 1392, y: 69, width: 320, height: 242 };
    controller.show(NOTICE);
    const window = harness.created[0]!;
    window.finishLoad();
    controller.resize({ width: 380, height: 96 });
    expect(window.visible).toBe(true);
    expect(window.contentSizeCalls).toEqual([]);
    expect(window.positionCalls).toEqual([]);

    timerBounds = null;
    controller.resize({ width: 380, height: 140 });
    expect(window.contentSizeCalls).toEqual([{ width: 380, height: 140, visible: true }]);
    expect(window.positionCalls).toEqual([{ x: 1332, y: 69, animate: false, visible: true }]);
    expect(window.bounds).toEqual({ x: 1332, y: 69, width: 380, height: 140 });

    controller.resize({ width: 380, height: 140 });
    expect(window.contentSizeCalls).toEqual([{ width: 380, height: 140, visible: true }]);
    expect(window.positionCalls).toEqual([{ x: 1332, y: 69, animate: false, visible: true }]);
  });

  it('defers a taller hidden reminder until it is revealed', () => {
    timerBounds = { x: 1392, y: 69, width: 320, height: 242 };
    controller.show(NOTICE);
    const window = harness.created[0]!;
    expect(window.bounds).toEqual({ x: 1332, y: 321, width: 380, height: 96 });
    window.finishLoad();

    timerBounds = null;
    controller.resize({ width: 380, height: 140 });
    expect(window.visible).toBe(true);
    expect(window.contentSizeCalls).toEqual([{ width: 380, height: 140, visible: true }]);
    expect(window.positionCalls).toEqual([{ x: 1332, y: 69, animate: false, visible: true }]);
    expect(window.bounds).toEqual({ x: 1332, y: 69, width: 380, height: 140 });
  });

  it('clamps the reported height to the reminder minimum', () => {
    controller.show(NOTICE);
    const window = harness.created[0]!;
    window.finishLoad();
    controller.resize({ width: 380, height: 40 });
    expect(window.visible).toBe(true);
    expect(window.contentSizeCalls).toEqual([]);
    controller.resize({ width: 380, height: 180 });
    expect(window.contentSizeCalls).toEqual([{ width: 380, height: 180, visible: true }]);
  });
});
