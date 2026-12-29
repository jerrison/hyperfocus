import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IPC } from '../shared/ipc';
import { SpotlightController } from './spotlight';
import type * as WindowsModule from './windows';

type Rect = { x: number; y: number; width: number; height: number };

const harness = vi.hoisted(() => {
  class FakeWindow {
    bounds: Rect;
    visible = false;
    focused = false;
    destroyed = false;
    opacity = 1;
    loading = true;
    shadowInvalidations = 0;
    boundsCalls: Array<{ bounds: Rect; animate: boolean; visible: boolean }> = [];
    sent: Array<{ channel: string; payload: unknown }> = [];
    loadListeners: Array<() => void> = [];
    listeners = new Map<string, Array<() => void>>();
    webContents = {
      isLoading: () => this.loading,
      once: (event: string, callback: () => void) => {
        if (event === 'did-finish-load') this.loadListeners.push(callback);
      },
      removeListener: (event: string, callback: () => void) => {
        if (event === 'did-finish-load') {
          this.loadListeners = this.loadListeners.filter((listener) => listener !== callback);
        }
      },
      send: (channel: string, payload: unknown) => {
        this.sent.push({ channel, payload });
      },
    };

    constructor(
      readonly entry: string,
      options: { x?: number; y?: number; width: number; height: number },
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

    setBounds(next: Rect, animate = false): void {
      this.boundsCalls.push({ bounds: { ...next }, animate, visible: this.visible });
      this.bounds = { ...next };
    }

    isVisible(): boolean {
      return this.visible;
    }

    setOpacity(opacity: number): void {
      this.opacity = opacity;
    }

    show(): void {
      this.visible = true;
    }

    focus(): void {
      this.focused = true;
    }

    hide(): void {
      this.visible = false;
    }

    invalidateShadow(): void {
      this.shadowInvalidations += 1;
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
    workArea: { x: 0, y: 45, width: 1736, height: 1037 } as Rect,
  };
});

vi.mock('electron', () => ({
  screen: {
    getCursorScreenPoint: () => ({ x: 100, y: 100 }),
    getDisplayNearestPoint: () => ({ workArea: harness.workArea }),
    getDisplayMatching: () => ({ workArea: harness.workArea }),
  },
}));

vi.mock('./windows', async (importOriginal) => {
  const actual = await importOriginal<typeof WindowsModule>();
  return {
    ...actual,
    createOverlayWindow: (entry: string, options: { x?: number; y?: number; width: number; height: number }) => {
      const window = new harness.FakeWindow(entry, options);
      harness.created.push(window);
      return window;
    },
  };
});

let controller: SpotlightController;

beforeEach(() => {
  harness.created.length = 0;
  harness.workArea = { x: 0, y: 45, width: 1736, height: 1037 };
  controller = new SpotlightController();
});

afterEach(() => {
  controller.destroy();
});

describe('SpotlightController', () => {
  it('creates the spotlight at its final position without calling setBounds', () => {
    controller.show('task');
    const window = harness.created[0]!;
    expect(window.entry).toBe('spotlight/index.html');
    expect(window.bounds).toEqual({ x: 628, y: 294, width: 480, height: 140 });
    expect(window.boundsCalls).toEqual([]);
    window.finishLoad();
    expect(window.boundsCalls).toEqual([]);
    expect(window.visible).toBe(true);
    expect(window.focused).toBe(true);
    expect(window.opacity).toBe(0);
    expect(window.sent.some((entry) => entry.channel === IPC.spotlightOpened)).toBe(true);

    controller.ready(1);
    expect(window.opacity).toBe(1);
  });

  it('defers a resize reported while hidden until the spotlight is shown', () => {
    controller.show('task');
    const window = harness.created[0]!;
    controller.resize(220, 480);
    expect(window.boundsCalls).toEqual([]);
    expect(window.bounds).toEqual({ x: 628, y: 294, width: 480, height: 140 });

    window.finishLoad();
    expect(window.visible).toBe(true);
    expect(window.boundsCalls).toEqual([
      { bounds: { x: 628, y: 294, width: 480, height: 220 }, animate: false, visible: true },
    ]);
  });

  it('moves the spotlight only when the cursor display changes between shows', () => {
    controller.show('task');
    const window = harness.created[0]!;
    window.finishLoad();
    controller.hide();
    controller.show('journal');
    expect(window.boundsCalls).toEqual([]);

    controller.hide();
    harness.workArea = { x: 1736, y: 45, width: 1440, height: 900 };
    controller.show('task');
    expect(window.boundsCalls).toEqual([
      { bounds: { x: 2216, y: 261, width: 480, height: 140 }, animate: false, visible: true },
    ]);
  });

  it('skips a spotlight resize that does not change the bounds', () => {
    controller.show('coach');
    const window = harness.created[0]!;
    window.finishLoad();
    controller.resize(140, 480);
    expect(window.boundsCalls).toEqual([]);

    controller.resize(200, 480);
    expect(window.boundsCalls).toEqual([
      { bounds: { x: 628, y: 294, width: 480, height: 200 }, animate: false, visible: true },
    ]);
    controller.resize(200, 480);
    expect(window.boundsCalls).toHaveLength(1);

    controller.resize(200, 720);
    expect(window.boundsCalls).toHaveLength(2);
    expect(window.bounds).toEqual({ x: 508, y: 294, width: 720, height: 200 });

    controller.resize(5000, 480);
    expect(window.bounds).toEqual({ x: 628, y: 294, width: 480, height: 747 });
  });
});
