import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  NativeHelperRunner,
  helperFileName,
  helperInvocation,
  resolveHelperPath,
  type HelperEvent,
} from './helper';

let tempDir: string | null = null;

async function writeScript(contents: string, name = 'fake-helper.mjs'): Promise<string> {
  tempDir = await mkdtemp(join(tmpdir(), 'sffocuswatch-test-'));
  const path = join(tempDir, name);
  await writeFile(path, contents, 'utf8');
  return path;
}

afterEach(async () => {
  if (tempDir) await rm(tempDir, { recursive: true, force: true });
  tempDir = null;
});

describe('helper paths and invocation', () => {
  it('names the helper per platform', () => {
    expect(helperFileName('darwin')).toBe('sffocuswatch');
    expect(helperFileName('win32')).toBe('sffocuswatch.exe');
    expect(helperFileName('linux')).toBeNull();
  });

  it('resolves the packaged Windows helper from resources', () => {
    const expected = join('/app/resources', 'sffocuswatch.exe');
    const resolved = resolveHelperPath({
      platform: 'win32',
      isPackaged: true,
      resourcesPath: '/app/resources',
      appPath: '/app/app.asar',
      dirname: '/app/out/main',
      env: {},
      exists: (candidate) => candidate === expected,
    });
    expect(resolved).toBe(expected);
  });

  it('resolves the macOS helper from the dev resources folder', () => {
    const expected = join('/repo/apps/desktop', 'resources', 'sffocuswatch');
    const resolved = resolveHelperPath({
      platform: 'darwin',
      isPackaged: false,
      resourcesPath: '/app/resources',
      appPath: '/repo/apps/desktop',
      dirname: '/repo/apps/desktop/out/main',
      env: {},
      exists: (candidate) => candidate === expected,
    });
    expect(resolved).toBe(expected);
  });

  it('returns null on platforms without a helper and when no candidate exists', () => {
    expect(
      resolveHelperPath({
        platform: 'linux',
        isPackaged: false,
        appPath: '/repo',
        dirname: '/repo/out/main',
        env: {},
        exists: () => true,
      }),
    ).toBeNull();
    expect(
      resolveHelperPath({
        platform: 'win32',
        isPackaged: true,
        resourcesPath: '/app/resources',
        appPath: '/app/app.asar',
        dirname: '/app/out/main',
        env: {},
        exists: () => false,
      }),
    ).toBeNull();
  });

  it('runs JavaScript fake helpers through Node on every platform', () => {
    const invocation = helperInvocation('/tmp/fake-helper.mjs', ['shield', '--apps', 'slack.exe'], { PATH: '/bin' });
    expect(invocation.command).toBe(process.execPath);
    expect(invocation.args).toEqual(['/tmp/fake-helper.mjs', 'shield', '--apps', 'slack.exe']);
    expect(invocation.env['ELECTRON_RUN_AS_NODE']).toBe('1');
    expect(invocation.env['PATH']).toBe('/bin');

    const binary = helperInvocation('/app/resources/sffocuswatch.exe', ['list-apps'], { PATH: '/bin' });
    expect(binary.command).toBe('/app/resources/sffocuswatch.exe');
    expect(binary.args).toEqual(['list-apps']);
    expect(binary.env['ELECTRON_RUN_AS_NODE']).toBeUndefined();
  });
});

describe('NativeHelperRunner', () => {
  it('parses JSON output from runJson', async () => {
    const path = await writeScript(
      'process.stdout.write(JSON.stringify({ name: "Slack", bundleId: "com.tinyspeck.slackmacgap" }) + "\\n");\n',
    );
    const runner = new NativeHelperRunner(() => path);
    expect(runner.available()).toBe(true);
    expect(await runner.runJson(['installed-apps'])).toEqual({
      name: 'Slack',
      bundleId: 'com.tinyspeck.slackmacgap',
    });
  });

  it('returns null when the helper is missing or prints invalid JSON', async () => {
    const missing = new NativeHelperRunner(() => null);
    expect(missing.available()).toBe(false);
    expect(missing.path()).toBeNull();
    expect(await missing.runJson(['installed-apps'])).toBeNull();
    expect(missing.spawnStream(['watch'], () => undefined)).toBeNull();

    const path = await writeScript('process.stdout.write("not-json\\n");\n');
    const runner = new NativeHelperRunner(() => path);
    expect(await runner.runJson(['installed-apps'])).toBeNull();
  });

  it('streams parsed JSON lines and ignores other output', async () => {
    const path = await writeScript(
      [
        'console.log("starting");',
        'console.log(JSON.stringify({ blocked: "com.a", name: "A" }));',
        'console.log(JSON.stringify({ blocked: "com.b" }));',
        'setInterval(() => {}, 1000);',
      ].join('\n'),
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
        } else if (Date.now() - started > 5000) {
          clearInterval(timer);
          reject(new Error('timed out waiting for helper events'));
        }
      }, 10);
    });
    expect(events).toEqual([{ blocked: 'com.a', name: 'A' }, { blocked: 'com.b' }]);
    process?.stop();
    expect(process?.stopped).toBe(true);
  });

  it('reports an unexpected exit once', async () => {
    const path = await writeScript(
      'console.log(JSON.stringify({ blocked: "com.a" }));\nprocess.exit(0);\n',
    );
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
    const path = await writeScript('process.exit(0);\n');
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
