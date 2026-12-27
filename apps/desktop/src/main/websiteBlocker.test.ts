import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  HOSTS_BLOCK_END,
  HOSTS_BLOCK_START,
  MemoryStorageAdapter,
  attentionBudgetDaySchema,
  createBlockingPreset,
  createBudgetLimit,
  createLocalStore,
  focusSessionSchema,
  getBlockingSettings,
  newFocusSessionId,
  saveAttentionBudgetDay,
  saveToolkitSettings,
  toDateKey,
  type CollectionName,
  type LocalStore,
} from '@superfocus/core';
import { WebsiteBlocker } from './websiteBlocker';

const NOW = new Date(2026, 11, 27, 10, 0, 0);
const SLACK = 'com.tinyspeck.slackmacgap';

let tempDir: string | null = null;

afterEach(async () => {
  if (tempDir) await rm(tempDir, { recursive: true, force: true });
  tempDir = null;
});

interface Harness {
  store: LocalStore;
  blocker: WebsiteBlocker;
  hostsFilePath: string;
  changed: CollectionName[][];
}

async function setup(): Promise<Harness> {
  tempDir = await mkdtemp(join(tmpdir(), 'website-blocker-test-'));
  const hostsFilePath = join(tempDir, 'hosts');
  await writeFile(hostsFilePath, '127.0.0.1 localhost\n', 'utf8');
  const store = createLocalStore(new MemoryStorageAdapter());
  await saveToolkitSettings(store, {
    extensions: {
      distractionBlocking: true,
      attentionBudget: true,
      topThing: false,
      pomodoro: false,
      realityTracking: false,
      meetingsCoach: false,
      writingCoach: false,
      stack: true,
    },
  });
  await createBlockingPreset(
    store,
    {
      name: 'Deep work',
      websites: ['x.com'],
      desktopApps: [{ bundleId: SLACK, name: 'Slack', icon: null }],
      locksDuring: { focus: true },
    },
    NOW,
  );
  await store.focusSessions.save(
    focusSessionSchema.parse({
      id: newFocusSessionId(),
      blockId: null,
      taskId: null,
      status: 'active',
      startedAt: new Date(NOW.getTime() - 60_000).toISOString(),
      plannedDurationMs: null,
      pauses: [],
      endedAt: null,
      actualFocusDurationMs: null,
    }),
  );
  const limit = await createBudgetLimit(
    store,
    {
      name: 'Social',
      limitMinutes: 1,
      items: [
        { kind: 'website', urlPattern: 'reddit.com' },
        { kind: 'desktop_app', bundleId: SLACK, name: 'Slack', icon: null },
      ],
    },
    NOW,
  );
  await saveAttentionBudgetDay(
    store,
    attentionBudgetDaySchema.parse({
      id: toDateKey(NOW),
      localDate: toDateKey(NOW),
      usedMs: { [limit.id]: 60_000 },
    }),
  );
  const changed: CollectionName[][] = [];
  const blocker = new WebsiteBlocker({
    store,
    userDataDir: tempDir,
    platform: 'darwin',
    hostsFilePath,
    now: () => NOW,
    onStoreChanged: (collections) => changed.push(collections),
  });
  await blocker.start();
  return { store, blocker, hostsFilePath, changed };
}

describe('WebsiteBlocker', () => {
  it('serves blocked sites and the shield page on localhost', async () => {
    const h = await setup();
    expect(h.blocker.baseUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    const response = await fetch(`${h.blocker.baseUrl}/blocked-sites.json`);
    expect(response.status).toBe(200);
    const payload = (await response.json()) as {
      websites: string[];
      rules: Array<{ action: { redirect: { url: string } }; condition: { requestDomains: string[] } }>;
    };
    expect(payload.websites).toEqual(['reddit.com', 'x.com']);
    expect(payload.rules).toHaveLength(2);
    expect(payload.rules[0]?.condition.requestDomains).toEqual(['reddit.com']);
    expect(payload.rules[0]?.action.redirect.url).toBe(`${h.blocker.baseUrl}/shield?site=reddit.com`);

    const shield = await fetch(`${h.blocker.baseUrl}/shield?site=x.com`);
    expect(shield.status).toBe(200);
    const html = await shield.text();
    expect(html).toContain('x.com is blocked');

    const missing = await fetch(`${h.blocker.baseUrl}/nope`);
    expect(missing.status).toBe(404);
  });

  it('writes the browser extension with initial rules and the config URL', async () => {
    const h = await setup();
    const manifest = JSON.parse(await readFile(join(h.blocker.extensionDir, 'manifest.json'), 'utf8')) as {
      manifest_version: number;
      permissions: string[];
    };
    expect(manifest.manifest_version).toBe(3);
    expect(manifest.permissions).toContain('declarativeNetRequest');
    expect(manifest.permissions).toContain('alarms');
    const background = await readFile(join(h.blocker.extensionDir, 'background.js'), 'utf8');
    expect(background).toContain(`${h.blocker.baseUrl}/blocked-sites.json`);
    expect(background).toContain('reddit.com');
    expect(background).toContain('x.com');
    const status = await h.blocker.status();
    expect(status.extensionGeneratedAt).not.toBeNull();
  });

  it('does not expose the blocked sites list to other origins', async () => {
    const h = await setup();
    const response = await fetch(`${h.blocker.baseUrl}/blocked-sites.json`);
    expect(response.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('reports hostsApplied from the hosts file after the store is cleared', async () => {
    const h = await setup();
    await h.blocker.applyHosts();
    await h.store.blockingSettings.clear();
    const status = await h.blocker.status();
    expect(status.hostsApplied).toBe(true);
    await h.blocker.removeHosts();
    expect((await h.blocker.status()).hostsApplied).toBe(false);
  });

  it('ignores preset websites while Distraction Blocking is off', async () => {
    const h = await setup();
    await saveToolkitSettings(h.store, {
      extensions: {
        distractionBlocking: false,
        attentionBudget: true,
        topThing: false,
        pomodoro: false,
        realityTracking: false,
        meetingsCoach: false,
        writingCoach: false,
        stack: true,
      },
    });
    expect(await h.blocker.managedWebsites()).toEqual(['reddit.com']);
    expect(await h.blocker.blockedWebsites()).toEqual(['reddit.com']);
  });

  it('ignores budget websites while the Attention Budget extension is off', async () => {
    const h = await setup();
    await saveToolkitSettings(h.store, {
      extensions: {
        distractionBlocking: true,
        attentionBudget: false,
        topThing: false,
        pomodoro: false,
        realityTracking: false,
        meetingsCoach: false,
        writingCoach: false,
        stack: true,
      },
    });
    expect(await h.blocker.managedWebsites()).toEqual(['x.com']);
    expect(await h.blocker.blockedWebsites()).toEqual(['x.com']);
  });

  it('uses the Windows hosts path by default on win32', () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    const blocker = new WebsiteBlocker({
      store,
      userDataDir: tempDir ?? tmpdir(),
      platform: 'win32',
      env: { SystemRoot: 'C:\\Windows' },
    });
    expect(blocker.hostsFilePath).toBe('C:\\Windows\\System32\\drivers\\etc\\hosts');
  });

  it('applies and removes the managed hosts block idempotently', async () => {
    const h = await setup();
    const applied = await h.blocker.applyHosts();
    expect(applied).toEqual({
      applied: true,
      websites: ['reddit.com', 'x.com'],
      hostsFilePath: h.hostsFilePath,
    });
    const contents = await readFile(h.hostsFilePath, 'utf8');
    expect(contents).toContain('127.0.0.1 localhost');
    expect(contents).toContain(HOSTS_BLOCK_START);
    expect(contents).toContain('0.0.0.0 x.com');
    expect(contents).toContain('0.0.0.0 www.x.com');
    expect(contents).toContain('0.0.0.0 reddit.com');
    expect(contents).toContain(HOSTS_BLOCK_END);
    let settings = await getBlockingSettings(h.store);
    expect(settings.websiteBlocking.hostsApplied).toBe(true);
    expect(settings.websiteBlocking.lastAppliedAt).toBe(NOW.toISOString());
    expect(h.changed).toContainEqual(['blockingSettings']);

    await h.blocker.applyHosts();
    const again = await readFile(h.hostsFilePath, 'utf8');
    expect(again.split(HOSTS_BLOCK_START)).toHaveLength(2);

    const removed = await h.blocker.removeHosts();
    expect(removed).toEqual({ applied: false, hostsFilePath: h.hostsFilePath });
    const cleaned = await readFile(h.hostsFilePath, 'utf8');
    expect(cleaned).toBe('127.0.0.1 localhost\n');
    settings = await getBlockingSettings(h.store);
    expect(settings.websiteBlocking.hostsApplied).toBe(false);
    expect(settings.websiteBlocking.lastAppliedAt).toBeNull();
  });

  it('removes the hosts block when nothing is managed', async () => {
    const h = await setup();
    await h.blocker.applyHosts();
    await h.store.blockingPresets.clear();
    await h.store.attentionBudgetSettings.clear();
    const result = await h.blocker.applyHosts();
    expect(result.applied).toBe(false);
    expect(await readFile(h.hostsFilePath, 'utf8')).toBe('127.0.0.1 localhost\n');
  });

  it('skips allowlist presets when collecting managed websites', async () => {
    const h = await setup();
    await createBlockingPreset(
      h.store,
      {
        name: 'Allowlist',
        mode: 'allow',
        websites: ['docs.google.com'],
        desktopApps: [{ bundleId: SLACK, name: 'Slack', icon: null }],
        locksDuring: { focus: true },
      },
      NOW,
    );
    expect(await h.blocker.managedWebsites()).toEqual(['reddit.com', 'x.com']);
    expect(await h.blocker.blockedWebsites()).toEqual(['reddit.com', 'x.com']);
  });

  it('uses an administrator prompt for the real hosts file on macOS', async () => {
    tempDir = await mkdtemp(join(tmpdir(), 'website-blocker-admin-'));
    const store = createLocalStore(new MemoryStorageAdapter());
    await saveToolkitSettings(store, {
      extensions: {
        distractionBlocking: true,
        attentionBudget: false,
        topThing: false,
        pomodoro: false,
        realityTracking: false,
        meetingsCoach: false,
        writingCoach: false,
        stack: true,
      },
    });
    await createBlockingPreset(store, { name: 'Deep work', websites: ['x.com'] }, NOW);
    const calls: Array<{ command: string; args: string[] }> = [];
    const blocker = new WebsiteBlocker({
      store,
      userDataDir: tempDir,
      platform: 'darwin',
      hostsFilePath: '/etc/hosts',
      now: () => NOW,
      runAdmin: async (command, args) => {
        calls.push({ command, args });
      },
    });
    const result = await blocker.applyHosts();
    expect(result.applied).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.command).toBe('osascript');
    expect(calls[0]?.args[0]).toBe('-e');
    expect(calls[0]?.args[1]).toContain('with administrator privileges');
    expect(calls[0]?.args[1]).toContain('/etc/hosts');
    const tempHosts = await readFile(join(tempDir, 'hosts.tmp'), 'utf8');
    expect(tempHosts).toContain('0.0.0.0 x.com');
  });

  it('stops serving requests after stop', async () => {
    const h = await setup();
    const baseUrl = h.blocker.baseUrl;
    await h.blocker.stop();
    expect(h.blocker.baseUrl).toBeNull();
    await expect(fetch(`${baseUrl}/blocked-sites.json`)).rejects.toThrow();
  });
});
