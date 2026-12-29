import { expect, test } from '@playwright/test';
import { launchApp, VIEWPORT, type AppSession } from './helpers';

const MAIN_WINDOW_TITLE = 'Superfocus';

type Point = { x: number; y: number };

let session: AppSession | undefined;

test.afterEach(async () => {
  if (session) {
    await session.close();
    await session.cleanup();
    session = undefined;
  }
});

test('pins the renderer viewport with CDP regardless of the native window bounds', async () => {
  session = await launchApp();
  const { app, page } = session;

  const viewport = await page.evaluate(() => ({
    width: window.innerWidth,
    height: window.innerHeight,
    devicePixelRatio: window.devicePixelRatio,
  }));
  expect(viewport).toEqual({ width: VIEWPORT.width, height: VIEWPORT.height, devicePixelRatio: 1 });

  const nativeBounds = await app.evaluate(({ BrowserWindow }, title) => {
    const win = BrowserWindow.getAllWindows().find((window) => window.getTitle() === title);
    return win?.getBounds() ?? null;
  }, MAIN_WINDOW_TITLE);
  // Exercise a point outside the native window when the OS or a tiling WM made it smaller than the viewport.
  const point: Point = {
    x: nativeBounds && nativeBounds.width < VIEWPORT.width ? VIEWPORT.width - 10 : Math.floor(VIEWPORT.width / 2),
    y: nativeBounds && nativeBounds.height < VIEWPORT.height ? VIEWPORT.height - 10 : Math.floor(VIEWPORT.height / 2),
  };

  await page.evaluate(() => {
    const events: Point[] = [];
    (window as unknown as { __harnessPointerEvents: Point[] }).__harnessPointerEvents = events;
    window.addEventListener('mousemove', (event) => events.push({ x: event.clientX, y: event.clientY }), true);
  });
  await page.mouse.move(point.x, point.y);
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __harnessPointerEvents: Point[] }).__harnessPointerEvents))
    .toContainEqual(point);
});

test('does not resize the native main window during launch', async () => {
  session = await launchApp({
    onLaunched: async (app) => {
      await app.evaluate(({ BrowserWindow }, title) => {
        const main = BrowserWindow.getAllWindows().find((window) => window.getTitle() === title);
        const original = BrowserWindow.prototype.setBounds;
        type SetBoundsArgs = Parameters<typeof original>;
        const calls: unknown[][] = [];
        (globalThis as { __setBoundsCalls?: unknown[][] }).__setBoundsCalls = calls;
        BrowserWindow.prototype.setBounds = function (
          this: InstanceType<typeof BrowserWindow>,
          ...args: SetBoundsArgs
        ) {
          if (this === main || this.getTitle() === title) calls.push(args);
          return original.apply(this, args);
        };
      }, MAIN_WINDOW_TITLE);
    },
  });

  const calls = await session.app.evaluate(
    () => (globalThis as { __setBoundsCalls?: unknown[][] }).__setBoundsCalls ?? [],
  );
  expect(calls).toEqual([]);
});
