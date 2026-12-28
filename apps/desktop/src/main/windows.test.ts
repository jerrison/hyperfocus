import { describe, expect, it } from 'vitest';
import type { BrowserWindow } from 'electron';
import { destroyOverlayWindows } from './windows';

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
