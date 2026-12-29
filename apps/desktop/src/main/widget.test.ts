import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WidgetController } from './widget';
import type * as WindowsModule from './windows';

type Rect = { x: number; y: number; width: number; height: number };

const harness = vi.hoisted(() => {
  class FakeWindow {
    bounds: Rect;
    minSize: [number, number] = [0, 0];
    visible = false;
    focused = false;
    destroyed = false;
    ignoreMouse = false;
    boundsCalls: Array<{ bounds: Rect; animate: boolean }> = [];
    minSizeCalls: Array<[number, number]> = [];
    sent: Array<{ channel: string; payload: unknown }> = [];
    listeners = new Map<string, Array<() => void>>();
    webContents = {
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
      this.boundsCalls.push({ bounds: { ...next }, animate });
      const resized = next.width !== this.bounds.width || next.height !== this.bounds.height;
      const moved = next.x !== this.bounds.x || next.y !== this.bounds.y;
      this.bounds = { ...next };
      if (resized) this.emit('resized');
      if (moved) this.emit('moved');
    }

    setMinimumSize(width: number, height: number): void {
      this.minSizeCalls.push([width, height]);
      this.minSize = [width, height];
    }

    getMinimumSize(): [number, number] {
      return [...this.minSize];
    }

    isVisible(): boolean {
      return this.visible;
    }

    showInactive(): void {
      this.visible = true;
    }

    focus(): void {
      this.focused = true;
    }

    hide(): void {
      this.visible = false;
    }

    setIgnoreMouseEvents(ignore: boolean): void {
      this.ignoreMouse = ignore;
    }

    destroy(): void {
      this.destroyed = true;
      this.emit('closed');
    }
  }

  return {
    FakeWindow,
    created: [] as FakeWindow[],
    userDataDir: '',
    workArea: { x: 0, y: 45, width: 1736, height: 1037 },
  };
});

vi.mock('electron', () => ({
  app: { getPath: () => harness.userDataDir },
  screen: {
    getPrimaryDisplay: () => ({ workArea: harness.workArea }),
    getDisplayNearestPoint: () => ({ workArea: harness.workArea }),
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

let controller: WidgetController;

beforeEach(() => {
  harness.created.length = 0;
  harness.userDataDir = mkdtempSync(join(tmpdir(), 'widget-test-'));
  controller = new WidgetController();
});

afterEach(() => {
  try {
    controller.destroy();
  } catch {
    // The test may have already destroyed the window.
  }
  rmSync(harness.userDataDir, { recursive: true, force: true });
});

describe('WidgetController', () => {
  it('creates the floating timer at its default position without calling setBounds', () => {
    controller.ensure();
    const window = harness.created[0]!;
    expect(window.entry).toBe('mini/index.html');
    expect(window.bounds).toEqual({ x: 1392, y: 69, width: 320, height: 96 });
    expect(window.boundsCalls).toEqual([]);
  });

  it('keeps the hidden floating timer frame unchanged until it is shown', () => {
    controller.ensure();
    const window = harness.created[0]!;
    controller.resize(226, 16);
    controller.resize(226, 16);
    expect(window.boundsCalls).toEqual([]);
    expect(window.bounds).toEqual({ x: 1392, y: 69, width: 320, height: 96 });

    controller.show();
    expect(window.visible).toBe(true);
    expect(window.boundsCalls).toEqual([
      { bounds: { x: 1392, y: 69, width: 320, height: 242 }, animate: false },
    ]);
  });

  it('skips redundant frame changes while the floating timer is visible', () => {
    controller.ensure();
    const window = harness.created[0]!;
    controller.show();
    expect(window.boundsCalls).toEqual([]);

    controller.resize(226, 16);
    controller.resize(226, 16);
    expect(window.boundsCalls).toHaveLength(1);

    controller.setWidth(320);
    expect(window.boundsCalls).toHaveLength(1);
    controller.setWidth(900);
    expect(window.boundsCalls).toHaveLength(2);
    expect(window.bounds).toEqual({ x: 1136, y: 69, width: 600, height: 242 });
    controller.setWidth(100);
    expect(window.boundsCalls).toHaveLength(3);
    expect(window.bounds).toEqual({ x: 1136, y: 69, width: 320, height: 242 });
  });

  it('moves an off-screen saved position on screen only when the floating timer is shown', () => {
    writeFileSync(
      join(harness.userDataDir, 'floating-window-state.json'),
      JSON.stringify({ x: 9999, y: 69, width: 320 }),
    );
    controller.ensure();
    const window = harness.created[0]!;
    expect(window.bounds).toEqual({ x: 9999, y: 69, width: 320, height: 96 });
    expect(window.boundsCalls).toEqual([]);

    controller.show();
    expect(window.boundsCalls).toEqual([
      { bounds: { x: 1416, y: 69, width: 320, height: 96 }, animate: false },
    ]);
  });

  it('skips a move to the position the floating timer already has', () => {
    controller.ensure();
    const window = harness.created[0]!;
    controller.show();
    controller.move(120, 140);
    controller.move(120, 140);
    expect(window.boundsCalls).toEqual([{ bounds: { x: 120, y: 140, width: 320, height: 96 }, animate: false }]);
  });

  it('sets the minimum width once and applies a wider minimum only when shown', () => {
    controller.ensure();
    const window = harness.created[0]!;
    controller.setMinWidth(320);
    controller.setMinWidth(320);
    expect(window.minSizeCalls).toEqual([[320, 96]]);
    expect(window.boundsCalls).toEqual([]);

    controller.setMinWidth(400);
    expect(window.minSizeCalls).toEqual([
      [320, 96],
      [400, 96],
    ]);
    expect(window.boundsCalls).toEqual([]);
    controller.show();
    expect(window.boundsCalls).toEqual([
      { bounds: { x: 1336, y: 69, width: 400, height: 96 }, animate: false },
    ]);
  });

  it('clamps an external resize only when it leaves the allowed bounds', () => {
    controller.ensure();
    const window = harness.created[0]!;
    window.bounds = { x: 1392, y: 69, width: 700, height: 300 };
    window.emit('resized');
    expect(window.boundsCalls).toEqual([
      { bounds: { x: 1392, y: 69, width: 600, height: 300 }, animate: false },
    ]);

    window.bounds = { x: 1392, y: 69, width: 600, height: 300 };
    window.emit('resized');
    expect(window.boundsCalls).toHaveLength(1);
  });
});
