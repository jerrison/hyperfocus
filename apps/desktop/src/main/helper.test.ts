import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { NativeHelperRunner, resolveHelperPath, type HelperEvent } from './helper';

let tempDir: string | null = null;

async function writeScript(contents: string): Promise<string> {
  tempDir = await mkdtemp(join(tmpdir(), 'sffocuswatch-test-'));
  const path = join(tempDir, 'fake-helper.sh');
  await writeFile(path, contents, 'utf8');
  await chmod(path, 0o755);
  return path;
}

afterEach(async () => {
  if (tempDir) await rm(tempDir, { recursive: true, force: true });
  tempDir = null;
});

describe('NativeHelperRunner', () => {
  it('parses JSON output from runJson', async () => {
    const path = await writeScript(
      '#!/bin/sh\necho \'{"name":"Slack","bundleId":"com.tinyspeck.slackmacgap"}\'\n',
    );
    const runner = new NativeHelperRunner(() => path);
    expect(runner.available()).toBe(true);
    expect(await runner.runJson(['installed-apps'])).toEqual({
      name: 'Slack',
      bundleId: 'com.tinyspeck.slackmacgap',
    });
  });

  it('reports the exit code of a helper command with runExit', async () => {
    const ok = await writeScript('#!/bin/sh\nexit 0\n');
    expect(await new NativeHelperRunner(() => ok).runExit(['request-screen'])).toBe(true);
    const failed = await writeScript('#!/bin/sh\nexit 1\n');
    expect(await new NativeHelperRunner(() => failed).runExit(['request-screen'])).toBe(false);
    expect(await new NativeHelperRunner(() => null).runExit(['request-screen'])).toBe(false);
  });

  it('returns null when the helper is missing or prints invalid JSON', async () => {
    const missing = new NativeHelperRunner(() => null);
    expect(missing.available()).toBe(false);
    expect(missing.path()).toBeNull();
    expect(await missing.runJson(['installed-apps'])).toBeNull();
    expect(missing.spawnStream(['watch'], () => undefined)).toBeNull();

    const path = await writeScript('#!/bin/sh\necho not-json\n');
    const runner = new NativeHelperRunner(() => path);
    expect(await runner.runJson(['installed-apps'])).toBeNull();
  });

  it('streams parsed JSON lines and ignores other output', async () => {
    const path = await writeScript(
      '#!/bin/sh\necho starting\necho \'{"blocked":"com.a","name":"A"}\'\necho \'{"blocked":"com.b"}\'\nsleep 5\n',
    );
    const runner = new NativeHelperRunner(() => path);
    const events: HelperEvent[] = [];
    const process = runner.spawnStream(['shield', '--apps', 'com.a,com.b'], (event) => events.push(event));
    expect(process).not.toBeNull();
    await new Promise<void>((resolve, reject) => {
      const started = Date.now();
      const timer = setInterval(() => {
        if (events.length >= 2) {
          clearInterval(timer);
          resolve();
        } else if (Date.now() - started > 3000) {
          clearInterval(timer);
          reject(new Error('timed out waiting for helper events'));
        }
      }, 10);
    });
    expect(events).toEqual([{ blocked: 'com.a', name: 'A' }, { blocked: 'com.b' }]);
    process?.stop();
    expect(process?.stopped).toBe(true);
  });

  it('ignores helper events that arrive after stop', async () => {
    const path = await writeScript(
      '#!/bin/sh\ntrap \'\' TERM\necho \'{"blocked":"com.a"}\'\nsleep 0.2\necho \'{"blocked":"com.b"}\'\nsleep 0.3\n',
    );
    const runner = new NativeHelperRunner(() => path);
    const events: HelperEvent[] = [];
    const process = runner.spawnStream(['watch', '--apps', 'com.a,com.b'], (event) => events.push(event));
    expect(process).not.toBeNull();
    const started = Date.now();
    while (events.length === 0 && Date.now() - started < 3000) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    expect(events).toEqual([{ blocked: 'com.a' }]);
    process?.stop();
    await new Promise((resolve) => setTimeout(resolve, 350));
    expect(events).toEqual([{ blocked: 'com.a' }]);
  });

  it('reports an unexpected exit once', async () => {
    const path = await writeScript('#!/bin/sh\necho \'{"blocked":"com.a"}\'\nexit 0\n');
    const runner = new NativeHelperRunner(() => path);
    let exits = 0;
    let resolveExit: () => void = () => undefined;
    const exited = new Promise<void>((resolve) => {
      resolveExit = resolve;
    });
    const process = runner.spawnStream(
      ['watch', '--apps', 'com.a'],
      () => undefined,
      () => {
        exits += 1;
        resolveExit();
      },
    );
    await exited;
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(exits).toBe(1);
    expect(process?.stopped).toBe(true);
  });

  it('honours SUPERFOCUS_HELPER_PATH', async () => {
    const path = await writeScript('#!/bin/sh\nexit 0\n');
    const previous = process.env['SUPERFOCUS_HELPER_PATH'];
    process.env['SUPERFOCUS_HELPER_PATH'] = path;
    try {
      expect(resolveHelperPath()).toBe(path);
    } finally {
      if (previous === undefined) delete process.env['SUPERFOCUS_HELPER_PATH'];
      else process.env['SUPERFOCUS_HELPER_PATH'] = previous;
    }
  });
});
