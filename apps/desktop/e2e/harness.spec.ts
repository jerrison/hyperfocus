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
  const { page } = session;

  const viewport = await page.evaluate(() => ({
    width: window.innerWidth,
    height: window.innerHeight,
    devicePixelRatio: window.devicePixelRatio,
  }));
  expect(viewport).toEqual({ width: VIEWPORT.width, height: VIEWPORT.height, devicePixelRatio: 1 });

  await page.evaluate(() => {
    const events: { x: number; y: number }[] = [];
    (window as unknown as { __harnessPointerEvents: typeof events }).__harnessPointerEvents = events;
    window.addEventListener('mousemove', (event) => events.push({ x: event.clientX, y: event.clientY }), true);
  });
  await page.mouse.move(VIEWPORT.width - 10, VIEWPORT.height - 10);
  await expect
    .poll(() =>
      page.evaluate(
        () => (window as unknown as { __harnessPointerEvents: { x: number; y: number }[] }).__harnessPointerEvents,
      ),
    )
    .toContainEqual({ x: VIEWPORT.width - 10, y: VIEWPORT.height - 10 });
});
