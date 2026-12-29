import { chmod, mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createLocalStore,
  MemoryStorageAdapter,
  TRACKING_HIDDEN_TITLE,
  type CollectionName,
  type LocalStore,
} from '@superfocus/core';
import { NativeHelperRunner } from './helper';
import { TrackingCapture, type TrackingPermissions } from './trackingCapture';

const JPEG_BASE64 =
  '/9j/4AAQSkZJRgABAQAASABIAAD/4QBMRXhpZgAATU0AKgAAAAgAAYdpAAQAAAABAAAAGgAAAAAAA6ABAAMAAAABAAEAAKACAAQAAAABAAAAAqADAAQAAAABAAAAAgAAAAD/7QA4UGhvdG9zaG9wIDMuMAA4QklNBAQAAAAAAAA4QklNBCUAAAAAABDUHYzZjwCyBOmACZjs+EJ+/8AAEQgAAgACAwEiAAIRAQMRAf/EAB8AAAEFAQEBAQEBAAAAAAAAAAABAgMEBQYHCAkKC//EALUQAAIBAwMCBAMFBQQEAAABfQECAwAEEQUSITFBBhNRYQcicRQygZGhCCNCscEVUtHwJDNicoIJChYXGBkaJSYnKCkqNDU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6g4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2drh4uPk5ebn6Onq8fLz9PX29/j5+v/EAB8BAAMBAQEBAQEBAQEAAAAAAAABAgMEBQYHCAkKC//EALURAAIBAgQEAwQHBQQEAAECdwABAgMRBAUhMQYSQVEHYXETIjKBCBRCkaGxwQkjM1LwFWJy0QoWJDThJfEXGBkaJicoKSo1Njc4OTpDREVGR0hJSlNUVVZXWFlaY2RlZmdoaWpzdHV2d3h5eoKDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uLj5OXm5+jp6vLz9PX29/j5+v/bAEMAAgICAgICAwICAwUDAwMFBgUFBQUGCAYGBgYGCAoICAgICAgKCgoKCgoKCgwMDAwMDA4ODg4ODw8PDw8PDw8PD//bAEMBAgICBAQEBwQEBxALCQsQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEP/dAAQAAf/aAAwDAQACEQMRAD8A+L6KKK/lM/38P//Z';

const FAKE_HELPER = `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
const log = (line) => {
  const file = process.env.FAKE_HELPER_LOG;
  if (file) fs.appendFileSync(file, line + '\\n');
};
log('spawn ' + args.join(' '));
const flag = (name) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : null;
};
const command = args[0];
if (command === 'list-apps') {
  console.log(JSON.stringify([
    { bundleId: 'com.1password.1password', name: '1Password' },
    { bundleId: 'com.tinyspeck.slackmacgap', name: 'Slack' },
  ]));
  process.exit(0);
}
if (command === 'request-screen') {
  log('request-screen');
  process.exit(0);
}
if (command === 'composite') {
  const failMarker = process.env.FAKE_HELPER_FAIL_COMPOSITE_ONCE;
  if (failMarker && fs.existsSync(failMarker)) {
    fs.unlinkSync(failMarker);
    process.exit(1);
  }
  const dir = flag('--dir');
  const out = flag('--out');
  const frames = fs.readdirSync(dir).filter((name) => /^\\d+\\.jpg$/.test(name)).map((name) => Number(name.slice(0, -4))).sort((a, b) => a - b);
  fs.writeFileSync(out, Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypmp42'), Buffer.from('fake-video')]));
  console.log(JSON.stringify({ frames: frames.length, frameTimestampsMs: frames, durationSec: frames.length }));
  process.exit(0);
}
if (args.includes('--screenshots')) {
  const dir = flag('--screenshots');
  const rulesPath = flag('--privacy-rules');
  let rules = { blockedIdentifiers: [], urlPatterns: [], useDefaults: true };
  if (rulesPath && fs.existsSync(rulesPath)) rules = JSON.parse(fs.readFileSync(rulesPath, 'utf8'));
  fs.mkdirSync(dir, { recursive: true });
  const hints = ['1password','authy','bitwarden','dashlane','enpass','keeper','keepass','keychainaccess','lastpass','ledger','nordpass','passwords','protonpass','secrets','trezor','yubico'];
  const norm = (value) => String(value || '').toLowerCase().replace(/\\s+/g, '');
  const blockedIds = [...((rules.blockedIdentifiers || []).map(norm)), ...(rules.useDefaults !== false ? hints : [])].filter(Boolean);
  const isBlocked = (front, name) => blockedIds.some((id) => norm(front).includes(id) || norm(name).includes(id));
  const scenarioPath = process.env.FAKE_HELPER_SCENARIO;
  const scenario = scenarioPath && fs.existsSync(scenarioPath) ? JSON.parse(fs.readFileSync(scenarioPath, 'utf8')) : {};
  const beats = scenario.beats && scenario.beats.length > 0 ? scenario.beats : [{ front: 'com.microsoft.VSCode', frontName: 'Code', title: 'tracking.test.ts — hyperfocus' }];
  const beatMs = Number(process.env.FAKE_HELPER_BEAT_MS || 100);
  const frameMs = Number(process.env.FAKE_HELPER_FRAME_MS || 100);
  const stallAfter = Number(process.env.FAKE_HELPER_STALL_AFTER_MS || 0);
  const started = Date.now();
  const jpeg = Buffer.from(${JSON.stringify(JPEG_BASE64)}, 'base64');
  let index = 0;
  let lastFrame = 0;
  const emit = () => {
    const beat = beats[index % beats.length];
    index += 1;
    const redact = process.env.FAKE_HELPER_REDACT !== '0';
    const blocked = redact ? isBlocked(beat.front, beat.frontName) : false;
    const title = blocked ? '${TRACKING_HIDDEN_TITLE}' : (beat.title || null);
    process.stdout.write(JSON.stringify({
      ts: new Date().toISOString(),
      afk: !!beat.afk,
      front: beat.front || null,
      frontName: beat.frontName || null,
      title,
      blocked,
      allowed: !blocked,
      idleSeconds: beat.afk ? 200 : 0,
    }) + '\\n');
    const now = Date.now();
    if ((!stallAfter || now - started < stallAfter) && now - lastFrame >= frameMs) {
      lastFrame = now;
      fs.writeFileSync(path.join(dir, now + '.jpg'), jpeg);
    }
  };
  emit();
  const timer = setInterval(emit, beatMs);
  process.on('SIGTERM', () => {
    clearInterval(timer);
    process.exit(0);
  });
}
`;

let tempDir: string | null = null;
let capture: TrackingCapture | null = null;

async function setup(options: {
  beats?: unknown[];
  env?: Record<string, string>;
  autoTracking?: boolean;
  permissions?: () => TrackingPermissions;
  promptAccessibility?: () => boolean;
  onCaptureStalled?: (info: { consecutiveStalls: number; staleMs: number }) => void;
} = {}) {
  tempDir = await mkdtemp(join(tmpdir(), 'tracking-capture-test-'));
  const helperPath = join(tempDir, 'fake-helper.cjs');
  await writeFile(helperPath, FAKE_HELPER, 'utf8');
  await chmod(helperPath, 0o755);
  const scenarioPath = join(tempDir, 'scenario.json');
  await writeFile(
    scenarioPath,
    JSON.stringify({
      beats: options.beats ?? [
        { front: 'com.microsoft.VSCode', frontName: 'Code', title: 'tracking.test.ts — hyperfocus' },
      ],
    }),
    'utf8',
  );
  const logPath = join(tempDir, 'helper.log');
  const store: LocalStore = createLocalStore(new MemoryStorageAdapter());
  let autoTracking = options.autoTracking ?? false;
  const changed: CollectionName[][] = [];
  const env: Record<string, string | undefined> = {
    ...process.env,
    FAKE_HELPER_SCENARIO: scenarioPath,
    FAKE_HELPER_LOG: logPath,
    FAKE_HELPER_BEAT_MS: '40',
    FAKE_HELPER_FRAME_MS: '40',
    SUPERFOCUS_TRACKING_SCREENSHOT_INTERVAL_SEC: '0.05',
    SUPERFOCUS_TRACKING_CHUNK_MS: '400',
    SUPERFOCUS_TRACKING_TICK_MS: '60',
    SUPERFOCUS_TRACKING_STALL_MS: '200',
    SUPERFOCUS_TRACKING_RESPAWN_MS: '80',
    SUPERFOCUS_TRACKING_MIN_IDLE_MS: '100',
    ...options.env,
  };
  const permissions = options.permissions ?? (() => ({ screenGranted: true, axGranted: true }));
  const runner = new NativeHelperRunner(() => helperPath, env);
  const buildCapture = () =>
    new TrackingCapture({
      userDataDir: tempDir!,
      helper: runner,
      store,
      platform: 'darwin',
      env,
      permissions,
      getAutoTracking: async () => autoTracking,
      setAutoTracking: async (enabled) => {
        autoTracking = enabled;
      },
      promptAccessibility: options.promptAccessibility,
      onStoreChanged: (collections) => changed.push(collections),
      onCaptureStalled: options.onCaptureStalled,
    });
  capture = buildCapture();
  return {
    dir: tempDir,
    store,
    capture,
    logPath,
    changed,
    setAutoTracking: (value: boolean) => {
      autoTracking = value;
    },
    createCapture: () => {
      capture = buildCapture();
      return capture;
    },
  };
}

async function waitFor<T>(check: () => Promise<T | null | undefined | false> | T | null | undefined | false, timeoutMs = 4000): Promise<T> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const value = await check();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error('timed out waiting for condition');
}

async function readLog(logPath: string): Promise<string> {
  try {
    return await readFile(logPath, 'utf8');
  } catch {
    return '';
  }
}

afterEach(async () => {
  capture?.stop();
  capture = null;
  if (tempDir) await rm(tempDir, { recursive: true, force: true });
  tempDir = null;
});

describe('TrackingCapture', () => {
  it('reports tracking prefs, starts capture on toggle and archives a composited chunk locally', async () => {
    const ctx = await setup();
    await ctx.capture.start();
    const before = await ctx.capture.getPrefs();
    expect(before).toMatchObject({
      canTrack: true,
      autoTracking: false,
      screenGranted: true,
      axGranted: true,
      screenPrompted: false,
      captureStartedMs: null,
    });
    expect(before.blocklist.useDefaults).toBe(true);
    expect(await readFile(ctx.capture.privacyRulesPath, 'utf8')).toContain('"useDefaults":true');
    expect(ctx.capture.capturing).toBe(false);

    const enabled = await ctx.capture.toggleAutoTracking();
    expect(enabled).toBe(true);
    expect(ctx.capture.capturing).toBe(true);
    const prefs = await ctx.capture.getPrefs();
    expect(prefs.autoTracking).toBe(true);
    expect(prefs.captureStartedMs).not.toBeNull();
    expect(prefs.blocklist.blockedIdentifiers).toContain('com.1password.1password');

    const chunk = await waitFor(async () => {
      const chunks = await ctx.store.trackingChunks.list();
      return chunks.length > 0 ? chunks[0] : null;
    });
    expect(chunk.heartbeats.length).toBeGreaterThan(0);
    expect(chunk.heartbeats[0]).toMatchObject({ front: 'com.microsoft.VSCode', title: 'tracking.test.ts — hyperfocus' });
    expect(chunk.frameTimestampsMs.length).toBeGreaterThanOrEqual(6);
    expect(chunk.videoFile).toBe(`videos/${chunk.startedAtMs}.mp4`);
    expect(chunk.videoBytes).toBeGreaterThan(0);
    expect(existsSync(join(ctx.dir, 'tracking', chunk.videoFile!))).toBe(true);
    expect(existsSync(join(ctx.dir, 'tracking-spool', `chunk-${chunk.startedAtMs}`))).toBe(false);
    expect(ctx.changed.flat()).toContain('trackingChunks');
    expect(await readLog(ctx.logPath)).toContain('--screenshots');
    expect(await readLog(ctx.logPath)).toContain('--privacy-rules');

    const disabled = await ctx.capture.toggleAutoTracking();
    expect(disabled).toBe(false);
    expect(ctx.capture.capturing).toBe(false);
    expect((await ctx.capture.getPrefs()).captureStartedMs).toBeNull();
  }, 15_000);

  it('rewrites privacy rules, restarts the helper and hides titles of blocked apps', async () => {
    const ctx = await setup({
      beats: [{ front: 'com.tinyspeck.slackmacgap', frontName: 'Slack', title: '#general — Slack' }],
      autoTracking: true,
    });
    await ctx.capture.start();
    await waitFor(async () => (await readLog(ctx.logPath)).split('\n').filter((line) => line.includes('--screenshots')).length >= 1);
    await ctx.capture.setPrivacyBlocklist({
      blockedIdentifiers: ['com.tinyspeck.slackmacgap'],
      urlPatterns: [],
      useDefaults: false,
    });
    const rules = JSON.parse(await readFile(ctx.capture.privacyRulesPath, 'utf8')) as {
      blockedIdentifiers: string[];
      useDefaults: boolean;
    };
    expect(rules.blockedIdentifiers).toEqual(['com.tinyspeck.slackmacgap']);
    expect(rules.useDefaults).toBe(false);
    await waitFor(async () => (await readLog(ctx.logPath)).split('\n').filter((line) => line.includes('--screenshots')).length >= 2);
    const chunk = await waitFor(async () => {
      const chunks = await ctx.store.trackingChunks.list();
      return chunks.find((item) => item.heartbeats.some((beat) => beat.blocked && beat.title === TRACKING_HIDDEN_TITLE)) ?? null;
    });
    const blockedBeat = chunk.heartbeats.find((beat) => beat.blocked);
    expect(blockedBeat).toMatchObject({ title: TRACKING_HIDDEN_TITLE, allowed: false, front: 'com.tinyspeck.slackmacgap' });
  }, 15_000);

  it('records an all-afk chunk as an idle span instead of a video chunk', async () => {
    const ctx = await setup({
      beats: [{ afk: true, front: 'com.apple.finder', frontName: 'Finder', title: 'Finder' }],
      autoTracking: true,
    });
    await ctx.capture.start();
    const span = await waitFor(async () => {
      const spans = await ctx.store.trackingIdleSpans.list();
      return spans.length > 0 ? spans[0] : null;
    });
    expect(span.endedAtMs - span.startedAtMs).toBeGreaterThanOrEqual(100);
    expect(await ctx.store.trackingChunks.list()).toEqual([]);
  }, 15_000);

  it('discards a chunk with fewer than 6 frames unless it is a flush', async () => {
    const ctx = await setup({
      env: { FAKE_HELPER_FRAME_MS: '250', SUPERFOCUS_TRACKING_CHUNK_MS: '120' },
      autoTracking: true,
    });
    await ctx.capture.start();
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(await ctx.store.trackingChunks.list()).toEqual([]);
    await waitFor(
      async () =>
        (await readdir(join(ctx.dir, 'tracking-spool'))).filter((name) => name.startsWith('chunk-')).length === 0,
    );
  }, 15_000);

  it('respawning the helper after a stall', async () => {
    const stalls: Array<{ consecutiveStalls: number; staleMs: number }> = [];
    let stalledAt = 0;
    const ctx = await setup({
      env: {
        FAKE_HELPER_STALL_AFTER_MS: '120',
        SUPERFOCUS_TRACKING_CHUNK_MS: '5000',
        SUPERFOCUS_TRACKING_RESPAWN_MS: '120',
      },
      autoTracking: true,
      onCaptureStalled: (info) => {
        stalls.push(info);
        stalledAt = Date.now();
      },
    });
    await ctx.capture.start();
    await waitFor(async () => (await readLog(ctx.logPath)).split('\n').filter((line) => line.includes('--screenshots')).length >= 2, 5000);
    expect(stalls.length).toBeGreaterThanOrEqual(1);
    expect(stalls[0]?.staleMs).toBeGreaterThanOrEqual(200);
    expect(Date.now() - stalledAt).toBeGreaterThanOrEqual(90);
    expect(ctx.capture.capturing).toBe(true);
  }, 15_000);

  it('records an idle span of at least 60 seconds of lock or suspend and ignores shorter pauses', async () => {
    const ctx = await setup({ autoTracking: true, env: { SUPERFOCUS_TRACKING_MIN_IDLE_MS: '120' } });
    await ctx.capture.start();
    ctx.capture.setLocked(true);
    await new Promise((resolve) => setTimeout(resolve, 180));
    ctx.capture.setLocked(false);
    const span = await waitFor(async () => {
      const spans = await ctx.store.trackingIdleSpans.list();
      return spans.length > 0 ? spans[0] : null;
    });
    expect(span.endedAtMs - span.startedAtMs).toBeGreaterThanOrEqual(120);

    const countBefore = (await ctx.store.trackingIdleSpans.list()).length;
    ctx.capture.setSuspended(true);
    await new Promise((resolve) => setTimeout(resolve, 30));
    ctx.capture.setSuspended(false);
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect((await ctx.store.trackingIdleSpans.list()).length).toBe(countBefore);
  }, 15_000);

  it('purges the oldest spool chunk directories when over the spool cap', async () => {
    const ctx = await setup({ env: { SUPERFOCUS_TRACKING_SPOOL_CAP_BYTES: '150' } });
    await ctx.capture.start();
    const spool = ctx.capture.spoolRoot;
    const now = Date.now();
    await mkdir(join(spool, `chunk-${now - 2000}`), { recursive: true });
    await mkdir(join(spool, `chunk-${now - 1000}`), { recursive: true });
    await writeFile(join(spool, `chunk-${now - 2000}`, 'frame.jpg'), Buffer.alloc(100));
    await writeFile(join(spool, `chunk-${now - 1000}`, 'frame.jpg'), Buffer.alloc(100));
    await ctx.capture.tick();
    expect(existsSync(join(spool, `chunk-${now - 2000}`))).toBe(false);
    expect(existsSync(join(spool, `chunk-${now - 1000}`))).toBe(true);
  }, 15_000);

  it('purges pending chunks older than the retention window', async () => {
    const ctx = await setup({ env: { SUPERFOCUS_TRACKING_STREAM_RETENTION_MS: '500' } });
    await ctx.capture.start();
    const spool = ctx.capture.spoolRoot;
    const now = Date.now();
    const oldDir = join(spool, `chunk-${now - 2000}`);
    const recentDir = join(spool, `chunk-${now}`);
    await mkdir(oldDir, { recursive: true });
    await mkdir(recentDir, { recursive: true });
    await writeFile(join(oldDir, '1.jpg'), Buffer.alloc(10));
    await writeFile(join(recentDir, '2.jpg'), Buffer.alloc(10));
    await ctx.capture.tick();
    expect(existsSync(oldDir)).toBe(false);
    expect(existsSync(recentDir)).toBe(true);
  }, 15_000);

  it('caps archived videos and chunk records at the spool cap by removing the oldest', async () => {
    const ctx = await setup({ env: { SUPERFOCUS_TRACKING_SPOOL_CAP_BYTES: '1500' } });
    await ctx.capture.start();
    const videosDir = join(ctx.dir, 'tracking', 'videos');
    await mkdir(videosDir, { recursive: true });
    await writeFile(join(videosDir, '100.mp4'), Buffer.alloc(1000));
    await writeFile(join(videosDir, '200.mp4'), Buffer.alloc(1000));
    const now = Date.now();
    const makeChunk = (id: string, startMs: number, file: string) => ({
      id,
      startedAtMs: startMs,
      endedAtMs: startMs + 60_000,
      frameTimestampsMs: [],
      heartbeats: [],
      videoFile: `videos/${file}`,
      videoBytes: 1000,
      timezone: 'local',
      platform: 'darwin',
      createdAt: new Date(startMs).toISOString(),
    });
    await ctx.store.trackingChunks.save(makeChunk('chunk-old', now - 120_000, '100.mp4'));
    await ctx.store.trackingChunks.save(makeChunk('chunk-new', now - 60_000, '200.mp4'));
    await ctx.capture.tick();
    expect((await ctx.store.trackingChunks.list()).map((chunk) => chunk.id)).toEqual(['chunk-new']);
    expect(existsSync(join(videosDir, '100.mp4'))).toBe(false);
    expect(existsSync(join(videosDir, '200.mp4'))).toBe(true);
  }, 15_000);

  it('starts capturing when getPrefs notices permissions were granted outside the app', async () => {
    let permissions: TrackingPermissions = { screenGranted: false, axGranted: true };
    const ctx = await setup({ autoTracking: true, permissions: () => permissions });
    await ctx.capture.start();
    expect(ctx.capture.capturing).toBe(false);
    permissions = { screenGranted: true, axGranted: true };
    const prefs = await ctx.capture.getPrefs();
    expect(prefs.captureStartedMs).not.toBeNull();
    expect(ctx.capture.capturing).toBe(true);
    await waitFor(async () => (await ctx.store.trackingChunks.list()).length > 0);
  }, 15_000);

  it('enforces the privacy blocklist and URL patterns on raw helper heartbeats', async () => {
    const ctx = await setup({
      beats: [
        { front: 'com.1password.1password', frontName: '1Password', title: 'Secret Vault — 1Password' },
        { front: 'com.tinyspeck.slackmacgap', frontName: 'Slack', title: '#general — Slack' },
      ],
      autoTracking: true,
      env: { FAKE_HELPER_REDACT: '0' },
    });
    await ctx.capture.start();
    const hidden = await waitFor(async () => {
      const chunks = await ctx.store.trackingChunks.list();
      const beats = chunks.flatMap((chunk) => chunk.heartbeats);
      return (
        beats.find(
          (beat) =>
            beat.front === 'com.1password.1password' && beat.blocked && beat.title === TRACKING_HIDDEN_TITLE,
        ) ?? null
      );
    });
    expect(hidden).toMatchObject({ blocked: true, allowed: false, title: TRACKING_HIDDEN_TITLE });
    expect(JSON.stringify(await ctx.store.trackingChunks.list())).not.toContain('Secret Vault');
    await ctx.capture.setPrivacyBlocklist({
      blockedIdentifiers: [],
      urlPatterns: ['#general'],
      useDefaults: false,
    });
    const urlHidden = await waitFor(async () => {
      const chunks = await ctx.store.trackingChunks.list();
      const beats = chunks.flatMap((chunk) => chunk.heartbeats);
      return (
        beats.find(
          (beat) =>
            beat.front === 'com.tinyspeck.slackmacgap' && beat.blocked && beat.title === TRACKING_HIDDEN_TITLE,
        ) ?? null
      );
    });
    expect(urlHidden).toMatchObject({ blocked: true, allowed: false, title: TRACKING_HIDDEN_TITLE });
  }, 15_000);

  it('serializes rapid tracking toggles', async () => {
    const ctx = await setup();
    await ctx.capture.start();
    const results = await Promise.all([ctx.capture.toggleAutoTracking(), ctx.capture.toggleAutoTracking()]);
    expect(results).toEqual([true, false]);
    expect(ctx.capture.capturing).toBe(false);
  }, 15_000);

  it('retries a failed composite before saving the chunk', async () => {
    const marker = join(tmpdir(), `superfocus-composite-fail-${Date.now()}.marker`);
    await writeFile(marker, '1', 'utf8');
    const ctx = await setup({
      autoTracking: true,
      env: { FAKE_HELPER_FAIL_COMPOSITE_ONCE: marker },
    });
    await ctx.capture.start();
    const chunk = await waitFor(async () => {
      const chunks = await ctx.store.trackingChunks.list();
      return chunks[0] ?? null;
    }, 6000);
    expect(chunk.videoBytes).toBeGreaterThan(0);
    expect(existsSync(marker)).toBe(false);
    const compositeCalls = (await readLog(ctx.logPath))
      .split('\n')
      .filter((line) => line.startsWith('spawn composite')).length;
    expect(compositeCalls).toBeGreaterThanOrEqual(2);
  }, 15_000);

  it('keeps a short chunk when flushed and turns an all-AFK flush into an idle span', async () => {
    const ctx = await setup({
      autoTracking: true,
      env: { FAKE_HELPER_FRAME_MS: '200', SUPERFOCUS_TRACKING_CHUNK_MS: '5000' },
    });
    await ctx.capture.start();
    await waitFor(async () => {
      const names = await readdir(ctx.capture.currentDir);
      return names.some((name) => name.endsWith('.jpg'));
    });
    await ctx.capture.flushPartialChunk();
    const chunk = await waitFor(async () => {
      const chunks = await ctx.store.trackingChunks.list();
      return chunks[0] ?? null;
    });
    expect(chunk.frameTimestampsMs.length).toBeLessThan(6);
    expect(chunk.heartbeats.length).toBeGreaterThan(0);
    await ctx.capture.toggleAutoTracking();
    await ctx.capture.toggleAutoTracking();
    await ctx.store.trackingChunks.clear();
    await ctx.capture.flushPartialChunk();
  }, 15_000);

  it('records an all-AFK flush as an idle span instead of a video chunk', async () => {
    const ctx = await setup({
      beats: [{ afk: true, front: 'com.apple.finder', frontName: 'Finder', title: 'Finder' }],
      autoTracking: true,
      env: { FAKE_HELPER_FRAME_MS: '200', SUPERFOCUS_TRACKING_CHUNK_MS: '5000' },
    });
    await ctx.capture.start();
    await waitFor(async () => {
      const names = await readdir(ctx.capture.currentDir);
      return names.filter((name) => name.endsWith('.jpg')).length >= 2;
    });
    await ctx.capture.flushPartialChunk();
    await waitFor(async () => (await ctx.store.trackingIdleSpans.list()).length > 0);
    expect(await ctx.store.trackingChunks.list()).toEqual([]);
  }, 15_000);

  it('resets pause state when capture stops and starts again on unlock', async () => {
    const ctx = await setup({ autoTracking: true, env: { SUPERFOCUS_TRACKING_MIN_IDLE_MS: '100' } });
    await ctx.capture.start();
    ctx.capture.setLocked(true);
    await new Promise((resolve) => setTimeout(resolve, 120));
    await ctx.capture.toggleAutoTracking();
    await new Promise((resolve) => setTimeout(resolve, 100));
    await ctx.capture.toggleAutoTracking();
    ctx.capture.setLocked(false);
    await waitFor(async () => ctx.capture.capturing, 3000);
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(await ctx.store.trackingIdleSpans.list()).toEqual([]);
  }, 15_000);

  it('recovers in-flight heartbeats and frames after a stop and restart', async () => {
    const ctx = await setup({ autoTracking: true, env: { SUPERFOCUS_TRACKING_CHUNK_MS: '5000' } });
    await ctx.capture.start();
    await waitFor(async () => {
      const names = await readdir(ctx.capture.currentDir);
      return names.some((name) => name.endsWith('.jpg'));
    });
    await new Promise((resolve) => setTimeout(resolve, 120));
    ctx.capture.stop();
    const restarted = ctx.createCapture();
    await restarted.start();
    const chunk = await waitFor(async () => {
      const chunks = await ctx.store.trackingChunks.list();
      return chunks[0] ?? null;
    }, 6000);
    expect(chunk.heartbeats.length).toBeGreaterThan(0);
    expect(chunk.heartbeats[0]).toMatchObject({
      front: 'com.microsoft.VSCode',
      title: 'tracking.test.ts — hyperfocus',
    });
    expect(chunk.frameTimestampsMs.length).toBeGreaterThan(0);
  }, 15_000);

  it('discards an expired pending chunk before compositing or archiving it', async () => {
    const ctx = await setup({
      env: { SUPERFOCUS_TRACKING_STREAM_RETENTION_MS: '500', SUPERFOCUS_TRACKING_CHUNK_MS: '5000' },
    });
    const spool = ctx.capture.spoolRoot;
    const now = Date.now();
    const oldDir = join(spool, `chunk-${now - 2000}`);
    await mkdir(oldDir, { recursive: true });
    await writeFile(
      join(oldDir, 'meta.json'),
      JSON.stringify({ startMs: now - 2000, endMs: now - 1900, flush: true }),
      'utf8',
    );
    await writeFile(join(oldDir, `${now - 2000}.jpg`), Buffer.from(JPEG_BASE64, 'base64'));
    await ctx.capture.start();
    await waitFor(async () => !existsSync(oldDir));
    expect(await ctx.store.trackingChunks.list()).toEqual([]);
    expect(await readLog(ctx.logPath)).not.toContain('spawn composite');
  }, 15_000);

  it('maintains the spool, stream and pending chunks while tracking is off', async () => {
    const ctx = await setup({
      env: {
        SUPERFOCUS_TRACKING_STREAM_RETENTION_MS: '500',
        SUPERFOCUS_TRACKING_TICK_MS: '50',
      },
    });
    const spool = ctx.capture.spoolRoot;
    const now = Date.now();
    await mkdir(spool, { recursive: true });
    await writeFile(
      join(spool, 'stream.jsonl'),
      `${JSON.stringify({
        ts: new Date(now - 5000).toISOString(),
        afk: false,
        front: 'com.microsoft.VSCode',
        frontName: 'Code',
        title: 'old stream beat',
        blocked: false,
        allowed: true,
        idleSeconds: 0,
      })}\n`,
      'utf8',
    );
    const oldDir = join(spool, `chunk-${now - 2000}`);
    await mkdir(oldDir, { recursive: true });
    await writeFile(
      join(oldDir, 'meta.json'),
      JSON.stringify({ startMs: now - 2000, endMs: now - 1900, flush: true }),
      'utf8',
    );
    await writeFile(join(oldDir, `${now - 2000}.jpg`), Buffer.from(JPEG_BASE64, 'base64'));
    await ctx.capture.start();
    await waitFor(async () => !existsSync(oldDir));
    expect(ctx.capture.capturing).toBe(false);
    expect(await readFile(join(spool, 'stream.jsonl'), 'utf8')).not.toContain('old stream beat');
    const laterDir = join(spool, `chunk-${now - 1500}`);
    await mkdir(laterDir, { recursive: true });
    await writeFile(
      join(laterDir, 'meta.json'),
      JSON.stringify({ startMs: now - 1500, endMs: now - 1400, flush: true }),
      'utf8',
    );
    await writeFile(join(laterDir, `${now - 1500}.jpg`), Buffer.from(JPEG_BASE64, 'base64'));
    await waitFor(async () => !existsSync(laterDir));
    expect(await ctx.store.trackingChunks.list()).toEqual([]);
  }, 15_000);

  it('stops the helper before flushing and keeps a short chunk when tracking is turned off', async () => {
    const ctx = await setup({
      autoTracking: true,
      env: { FAKE_HELPER_FRAME_MS: '250', SUPERFOCUS_TRACKING_CHUNK_MS: '5000' },
    });
    await ctx.capture.start();
    await waitFor(async () => {
      const names = await readdir(ctx.capture.currentDir);
      return names.some((name) => name.endsWith('.jpg'));
    });
    const enabled = await ctx.capture.toggleAutoTracking();
    expect(enabled).toBe(false);
    expect(ctx.capture.capturing).toBe(false);
    const chunk = await waitFor(async () => {
      const chunks = await ctx.store.trackingChunks.list();
      return chunks[0] ?? null;
    });
    expect(chunk.frameTimestampsMs.length).toBeLessThan(6);
    expect(chunk.heartbeats.length).toBeGreaterThan(0);
  }, 15_000);

  it('flushes a short chunk when tracking is disabled through the store sync path', async () => {
    const ctx = await setup({
      autoTracking: true,
      env: { FAKE_HELPER_FRAME_MS: '250', SUPERFOCUS_TRACKING_CHUNK_MS: '5000' },
    });
    await ctx.capture.start();
    await waitFor(async () => {
      const names = await readdir(ctx.capture.currentDir);
      return names.some((name) => name.endsWith('.jpg'));
    });
    ctx.setAutoTracking(false);
    await ctx.capture.sync();
    expect(ctx.capture.capturing).toBe(false);
    const chunk = await waitFor(async () => {
      const chunks = await ctx.store.trackingChunks.list();
      return chunks[0] ?? null;
    });
    expect(chunk.frameTimestampsMs.length).toBeLessThan(6);
    expect(chunk.heartbeats.length).toBeGreaterThan(0);
  }, 15_000);

  it('stops capture while locked and resumes on unlock', async () => {
    const ctx = await setup({
      autoTracking: true,
      env: { FAKE_HELPER_FRAME_MS: '250', SUPERFOCUS_TRACKING_CHUNK_MS: '5000' },
    });
    await ctx.capture.start();
    expect(ctx.capture.capturing).toBe(true);
    ctx.capture.setLocked(true);
    await waitFor(async () => !ctx.capture.capturing);
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(ctx.capture.capturing).toBe(false);
    ctx.capture.setLocked(false);
    await waitFor(async () => ctx.capture.capturing);
    const spans = await ctx.store.trackingIdleSpans.list();
    expect(spans.length).toBeGreaterThanOrEqual(1);
  }, 15_000);

  it('flushes the open chunk on settings reload and does not restart when tracking is off', async () => {
    const ctx = await setup({
      autoTracking: true,
      env: { FAKE_HELPER_FRAME_MS: '250', SUPERFOCUS_TRACKING_CHUNK_MS: '5000' },
    });
    await ctx.capture.start();
    await waitFor(async () => {
      const names = await readdir(ctx.capture.currentDir);
      return names.some((name) => name.endsWith('.jpg'));
    });
    ctx.setAutoTracking(false);
    await ctx.capture.reloadSettings();
    expect(ctx.capture.capturing).toBe(false);
    const chunk = await waitFor(async () => {
      const chunks = await ctx.store.trackingChunks.list();
      return chunks[0] ?? null;
    });
    expect(chunk.frameTimestampsMs.length).toBeLessThan(6);
    expect(chunk.heartbeats.length).toBeGreaterThan(0);
  }, 15_000);

  it('reloads settings and scrubs stored chunks and the stream when the blocklist changes', async () => {
    const ctx = await setup({
      autoTracking: true,
      beats: [{ front: 'com.tinyspeck.slackmacgap', frontName: 'Slack', title: '#general — Slack' }],
      env: { FAKE_HELPER_REDACT: '0', SUPERFOCUS_TRACKING_CHUNK_MS: '400' },
    });
    await ctx.capture.start();
    await waitFor(async () => {
      const chunks = await ctx.store.trackingChunks.list();
      return chunks.some((chunk) => chunk.heartbeats.some((beat) => beat.title === '#general — Slack'));
    });
    const settings = await ctx.store.desktopSettings.get('desktop');
    await ctx.store.desktopSettings.save({
      ...(settings ?? {
        id: 'desktop' as const,
        notificationPermissionPrimed: false,
        budgetHeadsUp: { day: '1970-01-01', keys: [] },
        summaryOwner: null,
        summaryMigrationDone: false,
      }),
      tracking: {
        ...(settings?.tracking ?? {
          didSeedDefaultBlockedApps: false,
          didPromptScreenRecording: false,
          introSeen: false,
          trackingSinceMs: null,
        }),
        privacyBlocklist: {
          blockedIdentifiers: ['com.tinyspeck.slackmacgap'],
          urlPatterns: ['#general'],
          useDefaults: false,
        },
      },
    });
    await ctx.capture.reloadSettings();
    const rules = JSON.parse(await readFile(ctx.capture.privacyRulesPath, 'utf8')) as {
      blockedIdentifiers: string[];
      urlPatterns: string[];
    };
    expect(rules.blockedIdentifiers).toEqual(['com.tinyspeck.slackmacgap']);
    expect(rules.urlPatterns).toEqual(['#general']);
    await waitFor(async () => {
      const chunks = await ctx.store.trackingChunks.list();
      return chunks.some(
        (chunk) =>
          chunk.heartbeats.some(
            (beat) =>
              beat.front === 'com.tinyspeck.slackmacgap' &&
              beat.blocked &&
              beat.title === TRACKING_HIDDEN_TITLE,
          ) && !JSON.stringify(chunk).includes('#general — Slack'),
      );
    });
    const stored = await ctx.store.trackingChunks.list();
    expect(JSON.stringify(stored)).not.toContain('#general — Slack');
    const streamPath = join(ctx.capture.spoolRoot, 'stream.jsonl');
    if (existsSync(streamPath)) {
      expect(await readFile(streamPath, 'utf8')).not.toContain('#general — Slack');
    }
    await waitFor(
      async () => (await readLog(ctx.logPath)).split('\n').filter((line) => line.includes('--screenshots')).length >= 2,
    );
  }, 15_000);

  it('deletes stored tracking data, spool files and restarts capture cleanly', async () => {
    const ctx = await setup({ autoTracking: true });
    await ctx.capture.start();
    await waitFor(async () => (await ctx.store.trackingChunks.list()).length > 0);
    await ctx.store.trackingCards.save({
      id: 'card-1',
      startedAtMs: Date.now() - 120_000,
      endedAtMs: Date.now() - 60_000,
      label: 'Deep work',
      kind: 'idle-fill',
      taskId: null,
      blockId: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    await ctx.capture.deleteStoredData();
    expect(await ctx.store.trackingChunks.list()).toEqual([]);
    expect(await ctx.store.trackingIdleSpans.list()).toEqual([]);
    expect(await ctx.store.trackingCards.list()).toEqual([]);
    expect(existsSync(join(ctx.dir, 'tracking', 'videos'))).toBe(false);
    const prefs = await ctx.capture.getPrefs();
    expect(prefs.captureStartedMs).not.toBeNull();
    expect(ctx.capture.capturing).toBe(true);
    expect(existsSync(ctx.capture.privacyRulesPath)).toBe(true);
    await waitFor(async () => (await ctx.store.trackingChunks.list()).length > 0);
  }, 15_000);

  it('requests screen recording through the helper and tracks the prompt state', async () => {
    let permissions: TrackingPermissions = { screenGranted: false, axGranted: true };
    const ctx = await setup({ permissions: () => permissions });
    await ctx.capture.start();
    expect(await ctx.capture.requestScreenRecording()).toBe(false);
    expect(await readLog(ctx.logPath)).toContain('request-screen');
    expect((await ctx.capture.getPrefs()).screenPrompted).toBe(true);
    permissions = { screenGranted: true, axGranted: true };
    expect(await ctx.capture.requestScreenRecording()).toBe(true);
  }, 15_000);

  it('requests accessibility permission and reports it', async () => {
    let trusted = false;
    const ctx = await setup({
      permissions: () => ({ screenGranted: true, axGranted: trusted }),
      promptAccessibility: () => {
        trusted = true;
        return true;
      },
    });
    await ctx.capture.start();
    expect(await ctx.capture.requestAccessibility()).toBe(true);
    expect((await ctx.capture.getPrefs()).axGranted).toBe(true);
  }, 15_000);

  it('starts capturing after screen recording permission is granted while tracking is on', async () => {
    let permissions: TrackingPermissions = { screenGranted: false, axGranted: true };
    const ctx = await setup({ autoTracking: true, permissions: () => permissions });
    await ctx.capture.start();
    expect(ctx.capture.capturing).toBe(false);
    permissions = { screenGranted: true, axGranted: true };
    expect(await ctx.capture.requestScreenRecording()).toBe(true);
    expect(ctx.capture.capturing).toBe(true);
    await waitFor(async () => (await ctx.store.trackingChunks.list()).length > 0);
  }, 15_000);

  it('starts capturing after accessibility permission is granted while tracking is on', async () => {
    let trusted = false;
    const ctx = await setup({
      autoTracking: true,
      permissions: () => ({ screenGranted: true, axGranted: trusted }),
      promptAccessibility: () => {
        trusted = true;
        return true;
      },
    });
    await ctx.capture.start();
    expect(ctx.capture.capturing).toBe(false);
    expect(await ctx.capture.requestAccessibility()).toBe(true);
    expect(ctx.capture.capturing).toBe(true);
    await waitFor(async () => (await ctx.store.trackingChunks.list()).length > 0);
  }, 15_000);
});
