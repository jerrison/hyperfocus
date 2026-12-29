import { expect, test } from '@playwright/test';
import { launchApp, VIEWPORT, type AppSession } from './helpers';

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

  const nativeBounds = await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find((window) => window.getTitle() === 'Superfocus');
    return win?.getBounds() ?? null;
  });
  // Exercise a point outside the native window when the OS or a tiling WM made it smaller than the viewport.
  const point = {
    x: nativeBounds && nativeBounds.width < VIEWPORT.width ? VIEWPORT.width - 10 : Math.floor(VIEWPORT.width / 2),
    y: nativeBounds && nativeBounds.height < VIEWPORT.height ? VIEWPORT.height - 10 : Math.floor(VIEWPORT.height / 2),
  };

  await page.evaluate(() => {
    const events: { x: number; y: number }[] = [];
    (window as unknown as { __harnessPointerEvents: typeof events }).__harnessPointerEvents = events;
    window.addEventListener('mousemove', (event) => events.push({ x: event.clientX, y: event.clientY }), true);
  });
  await page.mouse.move(point.x, point.y);
  await expect
    .poll(() =>
      page.evaluate(
        () => (window as unknown as { __harnessPointerEvents: { x: number; y: number }[] }).__harnessPointerEvents,
      ),
    )
    .toContainEqual(point);
});

test('does not resize the native main window during launch', async () => {
  session = await launchApp({
    onLaunched: async (app) => {
      await app.evaluate(({ BrowserWindow }) => {
        const main = BrowserWindow.getAllWindows().find((window) => window.getTitle() === 'Superfocus');
        const original = BrowserWindow.prototype.setBounds;
        const calls: Parameters<typeof original>[] = [];
        (globalThis as { __setBoundsCalls?: Parameters<typeof original>[] }).__setBoundsCalls = calls;
        BrowserWindow.prototype.setBounds = function (
          this: InstanceType<typeof BrowserWindow>,
          ...args: Parameters<typeof original>
        ) {
          if (this === main || this.getTitle() === 'Superfocus') calls.push(args);
          return original.apply(this, args);
        };
      });
    },
  });

  const calls = await session.app.evaluate(
    () => (globalThis as { __setBoundsCalls?: unknown[] }).__setBoundsCalls ?? [],
  );
  expect(calls).toEqual([]);
});
