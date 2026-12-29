import { describe, expect, it } from 'vitest';
import type { BrowserWindow } from 'electron';
import {
  destroyOverlayWindows,
  setBoundsIfChanged,
  setContentSizeIfChanged,
  setPositionIfChanged,
} from './windows';

function fakeWindow(options: { destroyed?: boolean } = {}) {
  let destroyed = options.destroyed ?? false;
  let destroyCalls = 0;
  return {
    isDestroyed: () => destroyed,
    destroy: () => {
      destroyCalls += 1;
      destroyed = true;
    },
    get destroyed() {
      return destroyed;
    },
    get destroyCalls() {
      return destroyCalls;
    },
  };
}

describe('destroyOverlayWindows', () => {
  it('destroys every window except the main window', () => {
    const main = fakeWindow();
    const mini = fakeWindow();
    const reminder = fakeWindow();
    const shield = fakeWindow();
    const spotlight = fakeWindow();
    destroyOverlayWindows(
      [main, mini, reminder, shield, spotlight] as unknown as BrowserWindow[],
      main as unknown as BrowserWindow,
    );
    expect(main.destroyed).toBe(false);
    expect(mini.destroyed).toBe(true);
    expect(reminder.destroyed).toBe(true);
    expect(shield.destroyed).toBe(true);
    expect(spotlight.destroyed).toBe(true);
  });

  it('skips windows that are already destroyed', () => {
    const main = fakeWindow();
    const destroyed = fakeWindow({ destroyed: true });
    const overlay = fakeWindow();
    destroyOverlayWindows(
      [main, destroyed, overlay] as unknown as BrowserWindow[],
      main as unknown as BrowserWindow,
    );
    expect(destroyed.destroyCalls).toBe(0);
    expect(overlay.destroyed).toBe(true);
  });

  it('destroys every window when there is no main window', () => {
    const mini = fakeWindow();
    const reminder = fakeWindow();
    destroyOverlayWindows([mini, reminder] as unknown as BrowserWindow[], null);
    expect(mini.destroyed).toBe(true);
    expect(reminder.destroyed).toBe(true);
  });

  it('keeps destroying the remaining windows when one destroy throws', () => {
    const main = fakeWindow();
    const failing = {
      isDestroyed: () => false,
      destroy: () => {
        throw new Error('destroy failed');
      },
    };
    const reminder = fakeWindow();
    destroyOverlayWindows(
      [main, failing, reminder] as unknown as BrowserWindow[],
      main as unknown as BrowserWindow,
    );
    expect(main.destroyed).toBe(false);
    expect(reminder.destroyed).toBe(true);
  });
});

function fakeFrameWindow(options: {
  bounds?: { x: number; y: number; width: number; height: number };
  size?: [number, number];
  position?: [number, number];
} = {}) {
  const bounds = options.bounds ?? { x: 10, y: 20, width: 320, height: 96 };
  const size = options.size ?? [bounds.width, bounds.height];
  const position = options.position ?? [bounds.x, bounds.y];
  const calls: string[] = [];
  const window = {
    getBounds: () => ({ ...bounds }),
    setBounds: (next: { x: number; y: number; width: number; height: number }, animate?: boolean) => {
      calls.push(`bounds:${next.x},${next.y},${next.width},${next.height}:${animate ?? false}`);
      Object.assign(bounds, next);
    },
    getSize: () => [...size] as [number, number],
    getContentSize: () => [...size] as [number, number],
    setContentSize: (width: number, height: number) => {
      calls.push(`content:${width}x${height}`);
      size[0] = width;
      size[1] = height;
    },
    getPosition: () => [...position] as [number, number],
    setPosition: (x: number, y: number) => {
      calls.push(`position:${x},${y}`);
      position[0] = x;
      position[1] = y;
    },
  };
  return { window: window as unknown as BrowserWindow, calls };
}

describe('overlay frame guards', () => {
  it('skips setBounds when the window already has the target bounds', () => {
    const { window, calls } = fakeFrameWindow();
    expect(setBoundsIfChanged(window, { x: 10, y: 20, width: 320, height: 96 })).toBe(false);
    expect(calls).toEqual([]);
  });

  it('sets bounds when any edge changes', () => {
    const { window, calls } = fakeFrameWindow();
    expect(setBoundsIfChanged(window, { x: 10, y: 20, width: 320, height: 112 })).toBe(true);
    expect(setBoundsIfChanged(window, { x: 10, y: 20, width: 320, height: 112 })).toBe(false);
    expect(setBoundsIfChanged(window, { x: 12, y: 20, width: 320, height: 112 }, true)).toBe(true);
    expect(calls).toEqual(['bounds:10,20,320,112:false', 'bounds:12,20,320,112:true']);
  });

  it('skips setContentSize when the window already has that size', () => {
    const { window, calls } = fakeFrameWindow();
    expect(setContentSizeIfChanged(window, 320, 96)).toBe(false);
    expect(setContentSizeIfChanged(window, 380, 96)).toBe(true);
    expect(setContentSizeIfChanged(window, 380, 96)).toBe(false);
    expect(calls).toEqual(['content:380x96']);
  });

  it('skips setPosition when the window is already at that position', () => {
    const { window, calls } = fakeFrameWindow();
    expect(setPositionIfChanged(window, 10, 20)).toBe(false);
    expect(setPositionIfChanged(window, 10, 24)).toBe(true);
    expect(setPositionIfChanged(window, 10, 24)).toBe(false);
    expect(calls).toEqual(['position:10,24']);
  });
});
