import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  TRACKING_AFK_THRESHOLD_SEC,
  TRACKING_CAPTURE_STALL_MS,
  TRACKING_CHUNK_MS,
  TRACKING_DEFAULT_HINTS,
  TRACKING_HIDDEN_TITLE,
  TRACKING_MIN_CHUNK_FRAMES,
  TRACKING_MIN_IDLE_SPAN_MS,
  TRACKING_RESPAWN_DELAY_MS,
  TRACKING_SCREENSHOT_INTERVAL_SEC,
  TRACKING_SPOOL_CAP_BYTES,
  TRACKING_STREAM_RETENTION_MS,
  TRACKING_TICK_MS,
} from '@superfocus/core';
import { BUDGET_IDLE_SECONDS, BUDGET_MAX_ACCRUAL_GAP_MS, BUDGET_TRACK_INTERVAL_MS } from './budgetTracker';

const helperSource = readFileSync(fileURLToPath(new URL('../../native/sffocuswatch.swift', import.meta.url)), 'utf8');
const windowsSource = readFileSync(fileURLToPath(new URL('./windows.ts', import.meta.url)), 'utf8');
const laneSource = readFileSync(
  fileURLToPath(new URL('../../../../packages/ui/src/components/calendar/RealityLane.tsx', import.meta.url)),
  'utf8',
);

describe('mechanics: native helper source', () => {
  it('scans /Applications, /System/Applications and ~/Applications one folder down', () => {
    expect(helperSource).toContain('"/Applications"');
    expect(helperSource).toContain('"/System/Applications"');
    expect(helperSource).toContain('home + "/Applications"');
    expect(helperSource).toContain('scan(root, depth: 1)');
  });

  it('looks again every 0.3 seconds and hides already-open blocked apps', () => {
    expect(helperSource).toContain('withTimeInterval: 0.3');
    expect(helperSource).toContain('app.hide()');
  });

  it('asks a newly opened blocked app to quit and forces it if it refuses', () => {
    expect(helperSource).toContain('app.terminate()');
    expect(helperSource).toContain('app.forceTerminate()');
  });

  it('treats an empty allow list as closing nothing and supports blocking every app', () => {
    expect(helperSource).toContain('if allowSpecified { return !allow.isEmpty && !allow.contains(id) }');
    expect(helperSource).toContain('if blockAll { return true }');
    expect(helperSource).toContain('case "--block-all":');
  });

  it('exempts itself, Finder, System Settings, Screenshot and VoiceOver Utility', () => {
    for (const id of [
      'me.superfocus.clone',
      'me.superfocus.desktop',
      'com.apple.finder',
      'com.apple.systempreferences',
      'com.apple.screenshot.launcher',
      'com.apple.voiceoverutility',
    ]) {
      expect(helperSource).toContain(`"${id}"`);
    }
  });
});

describe('mechanics: reality tracking helper', () => {
  it('supports screenshots, composite and request-screen modes with privacy rules', () => {
    expect(helperSource).toContain('case "--screenshots":');
    expect(helperSource).toContain('case "--privacy-rules":');
    expect(helperSource).toContain('case "composite":');
    expect(helperSource).toContain('case "request-screen":');
    expect(helperSource).toContain('SCScreenshotManager.captureImage');
    expect(helperSource).toContain('CGWindowListCopyWindowInfo');
    expect(helperSource).toContain('AVAssetWriter(outputURL');
    expect(helperSource).toContain('CGRequestScreenCaptureAccess');
  });

  it('takes a frame every 10 s, a heartbeat every 5 s and treats 180 s idle as away', () => {
    expect(helperSource).toContain('trackingScreenshotIntervalSec: Double = 10');
    expect(helperSource).toContain('trackingHeartbeatIntervalSec: Double = 5');
    expect(helperSource).toContain('trackingAfkThresholdSec: Double = 180');
    expect(helperSource).toContain(TRACKING_HIDDEN_TITLE);
    expect(helperSource).toContain('"yubico"');
  });

  it('hides blocked window titles in the helper and in the reality lane', () => {
    expect(TRACKING_HIDDEN_TITLE).toBe('hidden by your privacy settings');
    expect(laneSource).toContain('Hidden by your privacy settings');
    expect(laneSource).toContain('Fill in idle time');
    expect(helperSource).toContain('rules.blocksTitle(rawTitle)');
    expect(helperSource).toContain('case urlPatterns');
    expect(helperSource).toContain('captureStateLock');
    expect(helperSource).toContain('if written.isEmpty');
    expect(helperSource).toContain('CGSSessionScreenIsLocked');
    expect(helperSource).toContain('guard !self.isLocked() else { return }');
    expect(helperSource).toContain('self?.setLocked(isLock)');
  });
});

describe('mechanics: reality tracking cadence and retention', () => {
  it('matches 10 s frames, 15 min chunks, 6 frames minimum, 24 h stream, 5 GB spool, 3 min stall, 5 s respawn, 60 s tick and 60 s idle', () => {
    expect(TRACKING_SCREENSHOT_INTERVAL_SEC).toBe(10);
    expect(TRACKING_CHUNK_MS).toBe(15 * 60_000);
    expect(TRACKING_MIN_CHUNK_FRAMES).toBe(6);
    expect(TRACKING_STREAM_RETENTION_MS).toBe(24 * 60 * 60_000);
    expect(TRACKING_SPOOL_CAP_BYTES).toBe(5 * 1024 * 1024 * 1024);
    expect(TRACKING_CAPTURE_STALL_MS).toBe(3 * 60_000);
    expect(TRACKING_RESPAWN_DELAY_MS).toBe(5_000);
    expect(TRACKING_TICK_MS).toBe(60_000);
    expect(TRACKING_MIN_IDLE_SPAN_MS).toBe(60_000);
    expect(TRACKING_AFK_THRESHOLD_SEC).toBe(180);
  });

  it('ships the 16 default privacy hints', () => {
    expect(TRACKING_DEFAULT_HINTS).toHaveLength(16);
    expect(TRACKING_DEFAULT_HINTS).toContain('1password');
    expect(TRACKING_DEFAULT_HINTS).toContain('protonpass');
    expect(TRACKING_DEFAULT_HINTS).toContain('yubico');
  });
});

describe('mechanics: attention budget tracker', () => {
  it('ticks every 10 s, counts at most a 60 s gap and stops counting after 300 s idle', () => {
    expect(BUDGET_TRACK_INTERVAL_MS).toBe(10_000);
    expect(BUDGET_MAX_ACCRUAL_GAP_MS).toBe(60_000);
    expect(BUDGET_IDLE_SECONDS).toBe(300);
  });
});

describe('mechanics: main window', () => {
  it('opens at 1440×900, is never smaller than 800×600 and puts the window buttons at 19, 15', () => {
    expect(windowsSource).toContain('width: 1440');
    expect(windowsSource).toContain('height: 900');
    expect(windowsSource).toContain('minWidth: 800');
    expect(windowsSource).toContain('minHeight: 600');
    expect(windowsSource).toContain('trafficLightPosition: { x: 19, y: 15 }');
    expect(windowsSource).toContain("titleBarStyle: 'hiddenInset'");
  });
});
