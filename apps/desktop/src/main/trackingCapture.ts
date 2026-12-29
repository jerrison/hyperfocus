import {
  chunkDirStartMs,
  chunkMetaFor,
  defaultDesktopSettings,
  defaultPrivacyBlocklist,
  defaultTrackingSettings,
  desktopSettingsSchema,
  frameTimestamps,
  heartbeatSchema,
  heartbeatTimeMs,
  isCaptureStalled,
  isIdleSpan,
  parseHeartbeatLine,
  privacyBlocklistSchema,
  redactBlockedHeartbeat,
  seedPrivacyBlocklist,
  shouldKeepChunk,
  trimHeartbeatStream,
  allHeartbeatsAfk,
  TRACKING_CAPTURE_STALL_MS,
  TRACKING_CHUNK_MS,
  TRACKING_MIN_IDLE_SPAN_MS,
  TRACKING_RESPAWN_DELAY_MS,
  TRACKING_SCREENSHOT_INTERVAL_SEC,
  TRACKING_SPOOL_CAP_BYTES,
  TRACKING_STREAM_RETENTION_MS,
  TRACKING_TICK_MS,
  type CollectionName,
  type DesktopSettings,
  type Heartbeat,
  type LocalStore,
  type PrivacyBlocklist,
  type TrackingChunk,
  type TrackingIdleSpan,
  type TrackingPrefs,
} from '@superfocus/core';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve, sep } from 'node:path';
import type { HelperEvent, HelperProcess, HelperRunner } from './helper';

export type { TrackingPrefs };

export interface TrackingPermissions {
  screenGranted: boolean;
  axGranted: boolean;
}

export interface RunningAppEntry {
  bundleId: string;
  name: string;
}

export interface TrackingCaptureOptions {
  userDataDir: string;
  helper: HelperRunner;
  store: LocalStore;
  platform?: string;
  now?: () => number;
  env?: Record<string, string | undefined>;
  permissions?: () => TrackingPermissions;
  getAutoTracking: () => Promise<boolean>;
  setAutoTracking: (enabled: boolean) => Promise<void>;
  promptAccessibility?: () => boolean;
  onStoreChanged?: (collections: CollectionName[]) => void;
  onCaptureStalled?: (info: { consecutiveStalls: number; staleMs: number }) => void;
  onPrefsChanged?: () => void;
}

interface TrackingConfig {
  screenshotIntervalMs: number;
  chunkMs: number;
  tickMs: number;
  stallMs: number;
  respawnMs: number;
  retentionMs: number;
  spoolCapBytes: number;
  minIdleMs: number;
}

function positiveNumber(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

function resolveConfig(env: Record<string, string | undefined>): TrackingConfig {
  return {
    screenshotIntervalMs:
      positiveNumber(env['SUPERFOCUS_TRACKING_SCREENSHOT_INTERVAL_SEC'], TRACKING_SCREENSHOT_INTERVAL_SEC) * 1_000,
    chunkMs: positiveNumber(env['SUPERFOCUS_TRACKING_CHUNK_MS'], TRACKING_CHUNK_MS),
    tickMs: positiveNumber(env['SUPERFOCUS_TRACKING_TICK_MS'], TRACKING_TICK_MS),
    stallMs: positiveNumber(env['SUPERFOCUS_TRACKING_STALL_MS'], TRACKING_CAPTURE_STALL_MS),
    respawnMs: positiveNumber(env['SUPERFOCUS_TRACKING_RESPAWN_MS'], TRACKING_RESPAWN_DELAY_MS),
    retentionMs: positiveNumber(env['SUPERFOCUS_TRACKING_STREAM_RETENTION_MS'], TRACKING_STREAM_RETENTION_MS),
    spoolCapBytes: positiveNumber(env['SUPERFOCUS_TRACKING_SPOOL_CAP_BYTES'], TRACKING_SPOOL_CAP_BYTES),
    minIdleMs: positiveNumber(env['SUPERFOCUS_TRACKING_MIN_IDLE_MS'], TRACKING_MIN_IDLE_SPAN_MS),
  };
}

interface StreamEntry {
  ms: number;
  beat: Heartbeat;
}

interface CompositeResult {
  frames: number;
  frameTimestampsMs?: number[];
  durationSec?: number;
}

export class TrackingCapture {
  readonly #options: TrackingCaptureOptions;
  readonly #config: TrackingConfig;
  readonly #spoolRoot: string;
  readonly #currentDir: string;
  readonly #streamPath: string;
  readonly #privacyRulesPath: string;
  readonly #trackingDir: string;
  readonly #videosDir: string;
  readonly #platform: string;
  readonly #now: () => number;

  #stream: StreamEntry[] = [];
  #child: HelperProcess | null = null;
  #deliberateStop = false;
  #chunkStartMs = 0;
  #tickTimer: ReturnType<typeof setInterval> | null = null;
  #respawnTimer: ReturnType<typeof setTimeout> | null = null;
  #processing: Promise<void> = Promise.resolve();
  #syncQueue: Promise<void> = Promise.resolve();
  #toggleQueue: Promise<void> = Promise.resolve();
  #settingsQueue: Promise<void> = Promise.resolve();
  #generation = 0;
  #locked = false;
  #suspended = false;
  #pauseStartedMs: number | null = null;
  #lastFrameMs = 0;
  #consecutiveStalls = 0;
  #trackingSinceMs: number | null = null;
  #privacyBlocklist: PrivacyBlocklist = defaultPrivacyBlocklist;
  #seeding: Promise<void> | null = null;
  #started = false;

  constructor(options: TrackingCaptureOptions) {
    this.#options = options;
    this.#config = resolveConfig(options.env ?? process.env);
    this.#spoolRoot = join(options.userDataDir, 'tracking-spool');
    this.#currentDir = join(this.#spoolRoot, 'current');
    this.#streamPath = join(this.#spoolRoot, 'stream.jsonl');
    this.#privacyRulesPath = join(options.userDataDir, 'tracking-privacy.json');
    this.#trackingDir = join(options.userDataDir, 'tracking');
    this.#videosDir = join(this.#trackingDir, 'videos');
    this.#platform = options.platform ?? process.platform;
    this.#now = options.now ?? (() => Date.now());
  }

  async start(): Promise<void> {
    if (this.#started) return;
    this.#started = true;
    this.#loadStream();
    const settings = await this.#loadDesktopSettings();
    this.#privacyBlocklist = settings.tracking.privacyBlocklist;
    this.#trackingSinceMs = settings.tracking.trackingSinceMs;
    this.#writePrivacyRules();
    await this.sync();
    await this.#maintain();
  }

  stop(): void {
    if (this.#tickTimer) {
      clearInterval(this.#tickTimer);
      this.#tickTimer = null;
    }
    if (this.#respawnTimer) {
      clearTimeout(this.#respawnTimer);
      this.#respawnTimer = null;
    }
    this.#stopHelperWithoutFlush();
    this.#pauseStartedMs = null;
    this.#stream = [];
  }

  sync(): Promise<void> {
    const run = this.#syncQueue.then(() => this.#syncNow());
    this.#syncQueue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  async #syncNow(): Promise<void> {
    if (await this.#shouldRun()) {
      await this.#seedDefaultBlockedApps();
      await this.#startHelper();
    } else {
      if (this.#child) this.#stopHelper(true);
      if (!(await this.#wantsTracking())) this.#pauseStartedMs = null;
    }
    if (!this.#tickTimer) {
      this.#tickTimer = setInterval(() => {
        void this.tick().catch((error: unknown) => {
          console.error('[trackingCapture] tick failed', error);
        });
      }, this.#config.tickMs);
    }
  }

  async #maintain(): Promise<void> {
    try {
      this.#stream = trimHeartbeatStream(this.#stream, this.#now(), this.#config.retentionMs);
      this.#persistStream();
      if (!this.#child) this.#sweepLeftoverFrames();
      await this.processPendingChunks();
      await this.#purgeSpool();
    } catch (error) {
      console.error('[trackingCapture] maintenance failed', error);
    }
  }

  async tick(): Promise<void> {
    await this.sync();
    this.#watchdog();
    if (this.#child && this.#now() - this.#chunkStartMs >= this.#config.chunkMs) {
      this.#rotate(this.#now());
    }
    await this.#maintain();
  }

  async flushPartialChunk(): Promise<void> {
    if (!this.#child) return;
    this.#rotate(this.#now(), true);
    await this.processPendingChunks();
  }

  processPendingChunks(): Promise<void> {
    const run = this.#processing.then(() => this.#processPendingChunksNow());
    this.#processing = run.catch(() => undefined);
    return run;
  }

  async getPrefs(): Promise<TrackingPrefs> {
    const canTrack = this.#canTrack();
    if (canTrack) {
      await this.#seedDefaultBlockedApps();
      const autoTracking = await this.#options.getAutoTracking();
      const permissions = this.#permissions();
      if (
        autoTracking &&
        permissions.screenGranted &&
        permissions.axGranted &&
        !this.#child &&
        !this.#locked &&
        !this.#suspended
      ) {
        await this.sync();
      }
    }
    const settings = await this.#loadDesktopSettings();
    const autoTracking = await this.#options.getAutoTracking();
    const permissions = this.#permissions();
    const capturing = this.#child !== null;
    return {
      canTrack,
      autoTracking,
      screenGranted: permissions.screenGranted,
      screenPrompted: settings.tracking.didPromptScreenRecording,
      axGranted: permissions.axGranted,
      introSeen: settings.tracking.introSeen || (autoTracking && permissions.screenGranted),
      blocklist: settings.tracking.privacyBlocklist,
      captureStartedMs: capturing ? settings.tracking.trackingSinceMs : null,
    };
  }

  toggleAutoTracking(): Promise<boolean> {
    const run = this.#toggleQueue.then(() => this.#toggleAutoTrackingNow());
    this.#toggleQueue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  async #toggleAutoTrackingNow(): Promise<boolean> {
    const current = await this.#options.getAutoTracking();
    const enabling = !current;
    if (enabling) {
      this.#promptAccessibility();
      if (!this.#permissions().screenGranted) await this.requestScreenRecording();
    }
    await this.#options.setAutoTracking(enabling);
    const now = this.#now();
    if (enabling) {
      await this.#saveTrackingSettings({ introSeen: true, trackingSinceMs: now });
      this.#trackingSinceMs = now;
      await this.sync();
    } else {
      try {
        this.#stopHelper(true);
        await this.processPendingChunks();
      } finally {
        await this.sync();
      }
    }
    this.#options.onPrefsChanged?.();
    return enabling;
  }

  async setPrivacyBlocklist(value: unknown): Promise<PrivacyBlocklist> {
    const blocklist = privacyBlocklistSchema.parse(value);
    this.#privacyBlocklist = blocklist;
    await this.#saveTrackingSettings({ privacyBlocklist: blocklist });
    if (!this.#writePrivacyRules()) throw new Error('Could not write privacy rules');
    await this.#sanitizeStoredTracking();
    if (this.#child) {
      this.#stopHelper();
      await this.#startHelper();
    }
    this.#options.onStoreChanged?.(['desktopSettings']);
    this.#options.onPrefsChanged?.();
    return blocklist;
  }

  async reloadSettings(): Promise<void> {
    const settings = await this.#loadDesktopSettings();
    this.#privacyBlocklist = settings.tracking.privacyBlocklist;
    this.#trackingSinceMs = settings.tracking.trackingSinceMs;
    this.#writePrivacyRules();
    await this.#sanitizeStoredTracking();
    if (this.#started) {
      if (this.#child) {
        this.#stopHelper(true);
        await this.processPendingChunks();
      }
      await this.sync();
    }
    this.#options.onPrefsChanged?.();
  }

  async #sanitizeStoredTracking(): Promise<void> {
    await this.#processing.catch(() => undefined);
    let streamChanged = false;
    this.#stream = this.#stream.map((entry) => {
      const beat = redactBlockedHeartbeat(entry.beat, this.#privacyBlocklist);
      if (beat === entry.beat) return entry;
      streamChanged = true;
      return { ...entry, beat };
    });
    if (streamChanged) this.#persistStream();
    let chunksChanged = false;
    const chunks = await this.#options.store.trackingChunks.list();
    for (const chunk of chunks) {
      let changed = false;
      const heartbeats = chunk.heartbeats.map((beat) => {
        const next = redactBlockedHeartbeat(beat, this.#privacyBlocklist);
        if (next !== beat) changed = true;
        return next;
      });
      if (!changed) continue;
      await this.#options.store.trackingChunks.save({ ...chunk, heartbeats });
      chunksChanged = true;
    }
    if (chunksChanged) this.#options.onStoreChanged?.(['trackingChunks']);
  }

  async listApps(): Promise<RunningAppEntry[]> {
    const result = await this.#options.helper.runJson<unknown>(['list-apps']);
    if (!Array.isArray(result)) return [];
    return result
      .map((item) => {
        if (!item || typeof item !== 'object') return null;
        const entry = item as Record<string, unknown>;
        if (typeof entry.bundleId !== 'string' || typeof entry.name !== 'string') return null;
        return { bundleId: entry.bundleId, name: entry.name };
      })
      .filter((item): item is RunningAppEntry => item !== null);
  }

  async requestScreenRecording(): Promise<boolean> {
    if (this.#platform === 'win32') {
      await this.#saveTrackingSettings({ didPromptScreenRecording: true });
      await this.sync();
      return true;
    }
    if (this.#permissions().screenGranted) {
      await this.sync();
      return true;
    }
    await this.#saveTrackingSettings({ didPromptScreenRecording: true });
    const helper = this.#options.helper;
    if (!helper.available()) {
      const granted = this.#permissions().screenGranted;
      if (granted) await this.sync();
      return granted;
    }
    await helper.runExit(['request-screen']);
    const granted = this.#permissions().screenGranted;
    if (granted) await this.sync();
    this.#options.onPrefsChanged?.();
    return granted;
  }

  async requestAccessibility(): Promise<boolean> {
    const granted = this.#promptAccessibility();
    if (granted) await this.sync();
    this.#options.onPrefsChanged?.();
    return granted;
  }

  async deleteStoredData(): Promise<void> {
    const wasRunning = this.#child !== null;
    const now = this.#now();
    this.#stopHelperWithoutFlush();
    this.#stream = [];
    this.#pauseStartedMs = null;
    await this.#processing.catch(() => undefined);
    rmSync(this.#spoolRoot, { recursive: true, force: true });
    rmSync(this.#trackingDir, { recursive: true, force: true });
    await Promise.all([
      this.#options.store.trackingChunks.clear(),
      this.#options.store.trackingIdleSpans.clear(),
      this.#options.store.trackingCards.clear(),
    ]);
    const trackingSinceMs = wasRunning ? now : null;
    await this.#saveTrackingSettings({ trackingSinceMs });
    this.#trackingSinceMs = trackingSinceMs;
    this.#options.onStoreChanged?.(['trackingChunks', 'trackingIdleSpans', 'trackingCards', 'desktopSettings']);
    if (wasRunning) {
      this.#writePrivacyRules();
      await this.#startHelper();
    }
    this.#options.onPrefsChanged?.();
  }

  setLocked(locked: boolean): void {
    this.#locked = locked;
    this.#updatePauseState();
  }

  setSuspended(suspended: boolean): void {
    this.#suspended = suspended;
    this.#updatePauseState();
  }

  get capturing(): boolean {
    return this.#child !== null;
  }

  get spoolRoot(): string {
    return this.#spoolRoot;
  }

  get currentDir(): string {
    return this.#currentDir;
  }

  get privacyRulesPath(): string {
    return this.#privacyRulesPath;
  }

  #canTrack(): boolean {
    if (this.#platform !== 'darwin' && this.#platform !== 'win32') return false;
    return this.#options.helper.available();
  }

  #permissions(): TrackingPermissions {
    if (this.#options.permissions) return this.#options.permissions();
    if (this.#platform === 'win32') return { screenGranted: true, axGranted: true };
    const env = this.#options.env ?? process.env;
    const forced = env['SUPERFOCUS_TRACKING_FORCE_PERMISSIONS'];
    if (forced === 'granted') return { screenGranted: true, axGranted: true };
    if (forced === 'denied') return { screenGranted: false, axGranted: false };
    return { screenGranted: false, axGranted: false };
  }

  async #wantsTracking(): Promise<boolean> {
    if (!this.#canTrack()) return false;
    const autoTracking = await this.#options.getAutoTracking();
    if (!autoTracking) return false;
    const permissions = this.#permissions();
    return permissions.screenGranted && permissions.axGranted;
  }

  async #shouldRun(): Promise<boolean> {
    if (this.#locked || this.#suspended) return false;
    return this.#wantsTracking();
  }

  #promptAccessibility(): boolean {
    if (this.#platform === 'win32') return true;
    if (this.#options.promptAccessibility) return this.#options.promptAccessibility();
    return this.#permissions().axGranted;
  }

  async #readDesktopSettings(): Promise<DesktopSettings> {
    const raw = await this.#options.store.desktopSettings.get('desktop');
    return raw ? desktopSettingsSchema.parse(raw) : defaultDesktopSettings;
  }

  async #loadDesktopSettings(): Promise<DesktopSettings> {
    await this.#settingsQueue;
    return this.#readDesktopSettings();
  }

  #saveTrackingSettings(patch: Partial<DesktopSettings['tracking']>): Promise<void> {
    const run = this.#settingsQueue.then(async () => {
      const current = await this.#readDesktopSettings();
      const tracking = { ...defaultTrackingSettings, ...current.tracking, ...patch };
      await this.#options.store.desktopSettings.save({ ...current, tracking });
    });
    this.#settingsQueue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  #writePrivacyRules(): boolean {
    try {
      mkdirSync(this.#options.userDataDir, { recursive: true });
      writeFileSync(this.#privacyRulesPath, JSON.stringify(this.#privacyBlocklist), 'utf8');
      return true;
    } catch (error) {
      console.error('[trackingCapture] could not write privacy rules', error);
      return false;
    }
  }

  async #seedDefaultBlockedApps(): Promise<void> {
    if (this.#seeding) return this.#seeding;
    this.#seeding = (async () => {
      const initial = await this.#loadDesktopSettings();
      if (initial.tracking.didSeedDefaultBlockedApps) return;
      const apps = await this.listApps();
      if (apps.length === 0) return;
      await this.#settingsQueue;
      const current = await this.#readDesktopSettings();
      if (current.tracking.didSeedDefaultBlockedApps) return;
      const userChanged =
        JSON.stringify(current.tracking.privacyBlocklist) !== JSON.stringify(initial.tracking.privacyBlocklist);
      const seeded = userChanged
        ? current.tracking.privacyBlocklist
        : seedPrivacyBlocklist(current.tracking.privacyBlocklist, apps);
      await this.#saveTrackingSettings({
        privacyBlocklist: seeded,
        didSeedDefaultBlockedApps: true,
      });
      this.#privacyBlocklist = seeded;
      this.#writePrivacyRules();
    })().finally(() => {
      this.#seeding = null;
    });
    return this.#seeding;
  }

  async #startHelper(): Promise<void> {
    if (this.#child) return;
    if (this.#locked || this.#suspended) return;
    const helper = this.#options.helper;
    if (!helper.available()) return;
    if (!this.#writePrivacyRules()) return;
    try {
      mkdirSync(this.#currentDir, { recursive: true });
    } catch (error) {
      console.error('[trackingCapture] could not create spool directory', error);
      return;
    }
    this.#sweepLeftoverFrames();
    this.#deliberateStop = false;
    const now = this.#now();
    this.#chunkStartMs = now;
    this.#lastFrameMs = now;
    if (this.#trackingSinceMs === null) {
      this.#trackingSinceMs = now;
      await this.#saveTrackingSettings({ trackingSinceMs: now });
    }
    if (this.#child) return;
    const generation = ++this.#generation;
    const process = helper.spawnStream(
      ['--screenshots', this.#currentDir, '--privacy-rules', this.#privacyRulesPath],
      (event) => {
        if (generation !== this.#generation) return;
        this.#onHeartbeat(event);
      },
      () => this.#onHelperExit(generation),
    );
    if (!process) return;
    this.#child = process;
  }

  #stopHelper(flush = false): void {
    this.#deliberateStop = true;
    if (this.#respawnTimer) {
      clearTimeout(this.#respawnTimer);
      this.#respawnTimer = null;
    }
    const child = this.#child;
    this.#child = null;
    this.#generation += 1;
    child?.stop();
    if (this.#chunkStartMs > 0) {
      this.#rotate(this.#now(), flush);
      this.#chunkStartMs = 0;
    }
    void this.processPendingChunks().catch((error: unknown) => {
      console.error('[trackingCapture] flush failed', error);
    });
  }

  #stopHelperWithoutFlush(): void {
    this.#deliberateStop = true;
    if (this.#respawnTimer) {
      clearTimeout(this.#respawnTimer);
      this.#respawnTimer = null;
    }
    const child = this.#child;
    this.#child = null;
    this.#generation += 1;
    child?.stop();
    this.#chunkStartMs = 0;
  }

  #loadStream(): void {
    if (!existsSync(this.#streamPath)) return;
    try {
      const now = this.#now();
      const entries: StreamEntry[] = [];
      for (const line of readFileSync(this.#streamPath, 'utf8').split('\n')) {
        if (!line.trim()) continue;
        const beat = parseHeartbeatLine(line);
        if (!beat) continue;
        const ms = heartbeatTimeMs(beat);
        if (ms <= 0 || now - ms > this.#config.retentionMs) continue;
        entries.push({ ms, beat });
      }
      entries.sort((a, b) => a.ms - b.ms);
      this.#stream = entries;
    } catch (error) {
      console.error('[trackingCapture] could not load heartbeat stream', error);
    }
  }

  #appendStreamBeat(beat: Heartbeat): void {
    try {
      mkdirSync(this.#spoolRoot, { recursive: true });
      appendFileSync(this.#streamPath, `${JSON.stringify(beat)}\n`, 'utf8');
    } catch (error) {
      console.error('[trackingCapture] could not persist heartbeat', error);
    }
  }

  #persistStream(): void {
    if (this.#stream.length === 0 && !existsSync(this.#streamPath)) return;
    try {
      mkdirSync(this.#spoolRoot, { recursive: true });
      const tempPath = `${this.#streamPath}.tmp`;
      const body = this.#stream.map((entry) => JSON.stringify(entry.beat)).join('\n');
      writeFileSync(tempPath, body.length > 0 ? `${body}\n` : '', 'utf8');
      renameSync(tempPath, this.#streamPath);
    } catch (error) {
      console.error('[trackingCapture] could not persist heartbeat stream', error);
    }
  }

  #onHeartbeat(event: HelperEvent): void {
    const parsed = heartbeatSchema.safeParse(event);
    if (!parsed.success) return;
    const raw = parsed.data;
    const ms = heartbeatTimeMs(raw);
    if (ms <= 0) return;
    const beat: Heartbeat = redactBlockedHeartbeat(raw, this.#privacyBlocklist);
    this.#stream.push({ ms, beat });
    this.#appendStreamBeat(beat);
  }

  #onHelperExit(generation: number): void {
    if (generation !== this.#generation) return;
    this.#child = null;
    if (this.#deliberateStop) return;
    void this.#shouldRun().then((run) => {
      if (!run) return;
      this.#scheduleRespawn();
    });
  }

  #scheduleRespawn(): void {
    if (this.#respawnTimer) clearTimeout(this.#respawnTimer);
    this.#respawnTimer = setTimeout(() => {
      this.#respawnTimer = null;
      void this.sync();
    }, this.#config.respawnMs);
  }

  #newestFrameMs(): number {
    if (!existsSync(this.#currentDir)) return 0;
    const times = readdirSync(this.#currentDir)
      .filter((name) => /^\d+\.jpg$/.test(name))
      .map((name) => Number(name.slice(0, -4)))
      .filter((value) => Number.isFinite(value));
    return times.length > 0 ? Math.max(...times) : 0;
  }

  #userLooksAway(): boolean {
    const latest = this.#stream[this.#stream.length - 1];
    return latest !== undefined && latest.beat.afk && this.#now() - latest.ms < this.#config.stallMs;
  }

  #watchdog(): void {
    const now = this.#now();
    this.#lastFrameMs = Math.max(this.#lastFrameMs, this.#newestFrameMs());
    const stalled = isCaptureStalled({
      helperRunning: this.#child !== null,
      paused: this.#locked || this.#suspended,
      userAway: this.#userLooksAway(),
      lastFrameMs: this.#lastFrameMs,
      nowMs: now,
      stallMs: this.#config.stallMs,
    });
    if (!stalled) {
      this.#consecutiveStalls = 0;
      return;
    }
    this.#consecutiveStalls += 1;
    const staleMs = now - this.#lastFrameMs;
    console.error(
      `[trackingCapture] no frames for ${Math.round(staleMs / 1000)}s, respawning helper (stall #${this.#consecutiveStalls})`,
    );
    this.#options.onCaptureStalled?.({ consecutiveStalls: this.#consecutiveStalls, staleMs });
    this.#stopHelper();
    this.#scheduleRespawn();
  }

  #updatePauseState(): void {
    if (!this.#started) return;
    const paused = this.#locked || this.#suspended;
    if (paused) {
      if (this.#pauseStartedMs === null && this.#child) this.#pauseStartedMs = this.#now();
      void this.sync();
      return;
    }
    if (this.#pauseStartedMs === null) {
      void this.sync();
      return;
    }
    const startedAtMs = this.#pauseStartedMs;
    this.#pauseStartedMs = null;
    const endedAtMs = this.#now();
    if (!isIdleSpan(startedAtMs, endedAtMs, this.#config.minIdleMs)) {
      void this.sync();
      return;
    }
    void this.#shouldRun().then((run) => {
      if (!run) return;
      void this.#recordIdleSpan(startedAtMs, endedAtMs);
      void this.sync();
    });
  }

  async #recordIdleSpan(startedAtMs: number, endedAtMs: number): Promise<void> {
    const span: TrackingIdleSpan = {
      id: `idle-${startedAtMs}-${endedAtMs}`,
      startedAtMs,
      endedAtMs,
      timezone: this.#timezone(),
      createdAt: new Date(this.#now()).toISOString(),
    };
    await this.#options.store.trackingIdleSpans.save(span);
    this.#options.onStoreChanged?.(['trackingIdleSpans']);
  }

  #videoPathFor(videoFile: string): string | null {
    if (!/^videos\/\d+\.mp4$/.test(videoFile)) return null;
    const videosRoot = resolve(this.#videosDir);
    const target = resolve(this.#trackingDir, videoFile);
    return target.startsWith(`${videosRoot}${sep}`) ? target : null;
  }

  #timezone(): string {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || 'local';
    } catch {
      return 'local';
    }
  }

  #sweepLeftoverFrames(): void {
    if (!existsSync(this.#currentDir)) return;
    const frames = readdirSync(this.#currentDir).filter((name) => /^\d+\.jpg$/.test(name));
    if (frames.length === 0) return;
    const times = frames.map((name) => Number(name.slice(0, -4))).filter((value) => Number.isFinite(value));
    if (times.length === 0) return;
    const meta = chunkMetaFor({
      windowStartMs: Math.min(...times),
      cutoffMs: Math.max(...times) + this.#config.screenshotIntervalMs,
      frameTimesMs: times,
      intervalMs: this.#config.screenshotIntervalMs,
      flush: true,
    });
    if (!meta) return;
    const chunkDir = join(this.#spoolRoot, `chunk-${meta.startMs}`);
    mkdirSync(chunkDir, { recursive: true });
    if (!this.#moveFrames(frames, chunkDir)) return;
    writeFileSync(join(chunkDir, 'meta.json'), JSON.stringify(meta), 'utf8');
  }

  #moveFrames(frames: string[], chunkDir: string): number {
    let moved = 0;
    for (const name of frames) {
      try {
        renameSync(join(this.#currentDir, name), join(chunkDir, name));
        moved += 1;
      } catch (error) {
        console.warn('[trackingCapture] could not move frame', name, error);
      }
    }
    if (moved === 0) {
      try {
        if (readdirSync(chunkDir).length === 0) rmSync(chunkDir, { recursive: true, force: true });
      } catch {
        // Ignore cleanup races.
      }
    }
    return moved;
  }

  #rotate(cutoffMs: number, flush = false): string | null {
    if (!existsSync(this.#currentDir)) return null;
    const names = readdirSync(this.#currentDir).filter((name) => /^\d+\.jpg$/.test(name));
    const frames = names.filter((name) => Number(name.slice(0, -4)) <= cutoffMs);
    const windowStartMs = this.#chunkStartMs;
    this.#chunkStartMs = cutoffMs;
    if (frames.length === 0) return null;
    const times = frames.map((name) => Number(name.slice(0, -4))).filter((value) => Number.isFinite(value));
    const meta = chunkMetaFor({
      windowStartMs,
      cutoffMs,
      frameTimesMs: times,
      intervalMs: this.#config.screenshotIntervalMs,
      flush,
    });
    if (!meta) return null;
    const chunkDir = join(this.#spoolRoot, `chunk-${meta.startMs}`);
    mkdirSync(chunkDir, { recursive: true });
    if (this.#moveFrames(frames, chunkDir) === 0) return null;
    writeFileSync(join(chunkDir, 'meta.json'), JSON.stringify(meta), 'utf8');
    return chunkDir;
  }

  #chunkDirs(): string[] {
    if (!existsSync(this.#spoolRoot)) return [];
    return readdirSync(this.#spoolRoot)
      .filter((name) => name.startsWith('chunk-'))
      .sort((a, b) => (chunkDirStartMs(a) ?? 0) - (chunkDirStartMs(b) ?? 0) || a.localeCompare(b))
      .map((name) => join(this.#spoolRoot, name));
  }

  #beatsBetween(startMs: number, endMs: number): Heartbeat[] {
    return this.#stream
      .filter((entry) => entry.ms >= startMs && entry.ms < endMs)
      .map((entry) => entry.beat);
  }

  async #processPendingChunksNow(): Promise<void> {
    const dirs = this.#chunkDirs();
    for (const chunkDir of dirs) {
      try {
        await this.#processChunkDir(chunkDir);
      } catch (error) {
        console.error('[trackingCapture] chunk processing failed', error);
      }
    }
  }

  async #processChunkDir(chunkDir: string): Promise<void> {
    const metaPath = join(chunkDir, 'meta.json');
    if (!existsSync(metaPath)) return;
    let meta: { startMs: number; endMs: number; flush?: boolean; attempts?: number; lastTriedAt?: number };
    try {
      meta = JSON.parse(readFileSync(metaPath, 'utf8')) as typeof meta;
    } catch {
      rmSync(chunkDir, { recursive: true, force: true });
      return;
    }
    if (
      typeof meta.startMs !== 'number' ||
      typeof meta.endMs !== 'number' ||
      !Number.isFinite(meta.startMs) ||
      !Number.isFinite(meta.endMs)
    ) {
      rmSync(chunkDir, { recursive: true, force: true });
      return;
    }
    if (this.#now() - meta.startMs > this.#config.retentionMs) {
      rmSync(chunkDir, { recursive: true, force: true });
      return;
    }
    const flush = meta.flush === true;
    const rawBeats = this.#beatsBetween(meta.startMs, meta.endMs);
    const beats = rawBeats.map((beat) => redactBlockedHeartbeat(beat, this.#privacyBlocklist));
    if (allHeartbeatsAfk(beats)) {
      if (isIdleSpan(meta.startMs, meta.endMs, this.#config.minIdleMs)) {
        await this.#recordIdleSpan(meta.startMs, meta.endMs);
      }
      rmSync(chunkDir, { recursive: true, force: true });
      return;
    }
    const outPath = join(chunkDir, 'video.mp4');
    let result: CompositeResult | null = null;
    try {
      result = await this.#options.helper.runJson<CompositeResult>(
        ['composite', '--dir', chunkDir, '--out', outPath],
        30_000,
      );
    } catch {
      result = null;
    }
    const frameCount = result && typeof result.frames === 'number' ? result.frames : 0;
    const hasOutput = existsSync(outPath);
    if (!result || !hasOutput) {
      if (!existsSync(metaPath)) return;
      const attempts = (typeof meta.attempts === 'number' ? meta.attempts : 0) + 1;
      if (attempts < 6) {
        try {
          writeFileSync(metaPath, JSON.stringify({ ...meta, attempts, lastTriedAt: this.#now() }), 'utf8');
        } catch {
          return;
        }
        console.error(
          `[trackingCapture] composite failed for ${chunkDir.split('/').pop()} (attempt ${attempts}); retrying`,
        );
        return;
      }
      console.error(
        `[trackingCapture] discarding ${chunkDir.split('/').pop()}: composite failed after ${attempts} attempts`,
      );
      rmSync(chunkDir, { recursive: true, force: true });
      return;
    }
    if (!shouldKeepChunk(frameCount, flush)) {
      console.error(`[trackingCapture] discarding ${chunkDir.split('/').pop()}: ${frameCount} frames`);
      rmSync(chunkDir, { recursive: true, force: true });
      return;
    }
    const videoBytes = statSync(outPath).size;
    mkdirSync(this.#videosDir, { recursive: true });
    const videoName = `${meta.startMs}.mp4`;
    const targetPath = join(this.#videosDir, videoName);
    try {
      renameSync(outPath, targetPath);
    } catch {
      rmSync(targetPath, { force: true });
      renameSync(outPath, targetPath);
    }
    const frameTimestampsMs = Array.isArray(result.frameTimestampsMs)
      ? result.frameTimestampsMs.filter((value): value is number => typeof value === 'number' && Number.isFinite(value))
      : frameTimestamps(readdirSync(chunkDir));
    const record: TrackingChunk = {
      id: `chunk-${meta.startMs}`,
      startedAtMs: meta.startMs,
      endedAtMs: meta.endMs,
      frameTimestampsMs,
      heartbeats: beats.map((beat) => redactBlockedHeartbeat(beat, this.#privacyBlocklist)),
      videoFile: `videos/${videoName}`,
      videoBytes,
      timezone: this.#timezone(),
      platform: this.#platform,
      createdAt: new Date(this.#now()).toISOString(),
    };
    await this.#options.store.trackingChunks.save(record);
    rmSync(chunkDir, { recursive: true, force: true });
    this.#options.onStoreChanged?.(['trackingChunks']);
    this.#options.onPrefsChanged?.();
  }

  async #purgeSpool(): Promise<void> {
    const now = this.#now();
    const dirs = this.#chunkDirs();
    const pending: Array<{ dir: string; startMs: number; size: number }> = [];
    for (const dir of dirs) {
      const startMs = chunkDirStartMs(dir) ?? 0;
      if (startMs > 0 && now - startMs > this.#config.retentionMs) {
        rmSync(dir, { recursive: true, force: true });
        continue;
      }
      let size = 0;
      try {
        for (const name of readdirSync(dir)) {
          try {
            size += statSync(join(dir, name)).size;
          } catch {
            // Ignore disappearing files.
          }
        }
      } catch {
        // Ignore disappearing directories.
      }
      pending.push({ dir, startMs, size });
    }
    let archived: TrackingChunk[] = [];
    try {
      archived = await this.#options.store.trackingChunks.list();
    } catch {
      archived = [];
    }
    const items: Array<
      | { kind: 'pending'; startMs: number; size: number; dir: string }
      | { kind: 'archived'; startMs: number; size: number; chunk: TrackingChunk }
    > = [
      ...pending.map((entry) => ({
        kind: 'pending' as const,
        startMs: entry.startMs,
        size: entry.size,
        dir: entry.dir,
      })),
      ...archived.map((chunk) => ({
        kind: 'archived' as const,
        startMs: chunk.startedAtMs,
        size: chunk.videoBytes,
        chunk,
      })),
    ].sort(
      (a, b) =>
        a.startMs - b.startMs ||
        (a.kind === b.kind ? 0 : a.kind === 'archived' ? -1 : 1),
    );
    let total = items.reduce((sum, item) => sum + item.size, 0);
    let removedChunks = false;
    for (const item of items) {
      if (total <= this.#config.spoolCapBytes) break;
      if (item.kind === 'pending') {
        rmSync(item.dir, { recursive: true, force: true });
        total -= item.size;
        continue;
      }
      try {
        await this.#options.store.trackingChunks.delete(item.chunk.id);
      } catch (error) {
        console.error('[trackingCapture] could not remove old chunk', error);
        continue;
      }
      removedChunks = true;
      if (item.chunk.videoFile) {
        const videoPath = this.#videoPathFor(item.chunk.videoFile);
        if (videoPath) {
          try {
            rmSync(videoPath, { force: true });
          } catch (error) {
            console.error('[trackingCapture] could not remove old video', error);
          }
        }
      }
      total -= item.size;
    }
    if (removedChunks) {
      this.#options.onStoreChanged?.(['trackingChunks']);
      this.#options.onPrefsChanged?.();
    }
  }
}
