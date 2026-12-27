import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { BUDGET_IDLE_SECONDS, BUDGET_MAX_ACCRUAL_GAP_MS, BUDGET_TRACK_INTERVAL_MS } from './budgetTracker';

const helperSource = readFileSync(fileURLToPath(new URL('../../native/sffocuswatch.swift', import.meta.url)), 'utf8');
const windowsHelperSource = readFileSync(
  fileURLToPath(new URL('../../native/windows-helper/apps_windows.go', import.meta.url)),
  'utf8',
);
const windowsHelperArgs = readFileSync(
  fileURLToPath(new URL('../../native/windows-helper/args.go', import.meta.url)),
  'utf8',
);
const windowsHelperShield = readFileSync(
  fileURLToPath(new URL('../../native/windows-helper/shield.go', import.meta.url)),
  'utf8',
);
const buildHelperSource = readFileSync(fileURLToPath(new URL('../../scripts/build-helper.mjs', import.meta.url)), 'utf8');
const packageJsonSource = readFileSync(fileURLToPath(new URL('../../package.json', import.meta.url)), 'utf8');
const builderConfig = readFileSync(fileURLToPath(new URL('../../electron-builder.yml', import.meta.url)), 'utf8');
const mainIndexSource = readFileSync(fileURLToPath(new URL('./index.ts', import.meta.url)), 'utf8');
const windowsSource = readFileSync(fileURLToPath(new URL('./windows.ts', import.meta.url)), 'utf8');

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

describe('mechanics: Windows helper and shell', () => {
  it('exempts itself, the clone, superfocus.exe, superfocus staging.exe and explorer.exe', () => {
    for (const id of [
      'superfocus.exe',
      'superfocus staging.exe',
      'superfocus clone.exe',
      'explorer.exe',
      'sffocuswatch.exe',
      'electron.exe',
    ]) {
      expect(windowsHelperArgs).toContain(`"${id}"`);
    }
  });

  it('looks again every 0.3 seconds, minimizes already-open blocked apps and closes newly opened ones', () => {
    expect(windowsHelperShield).toContain('300 * time.Millisecond');
    expect(windowsHelperSource).toContain('swMinimize');
    expect(windowsHelperSource).toContain('wmClose');
    expect(windowsHelperSource).toContain('terminateProcess');
    expect(windowsHelperSource).toContain('time.Sleep(1 * time.Second)');
  });

  it('treats an empty allow list as closing nothing and supports blocking every app', () => {
    expect(windowsHelperArgs).toContain('return len(policy.allow) > 0 && !policy.allow[id]');
    expect(windowsHelperArgs).toContain('if policy.blockAll {');
    expect(windowsHelperArgs).toContain('case "--block-all":');
  });

  it('builds the Windows helper with Go and bundles it with the app icon', () => {
    expect(buildHelperSource).toContain('buildWindowsHelper');
    expect(buildHelperSource).toContain("GOOS: 'windows'");
    expect(buildHelperSource).toContain('sffocuswatch.exe');
    expect(buildHelperSource).toContain("process.argv.includes('--windows')");
    expect(packageJsonSource).toContain('node scripts/build-helper.mjs --windows && electron-vite build && electron-builder --win');
    expect(builderConfig).toContain('from: resources/sffocuswatch.exe');
    expect(builderConfig).toContain('to: sffocuswatch.exe');
    expect(builderConfig).toContain('icon: resources/icon.ico');
  });

  it('has no app menu on Windows, one instance, deep links and an AppUserModelId', () => {
    expect(mainIndexSource).toContain("app.setAppUserModelId(APP_USER_MODEL_ID)");
    expect(mainIndexSource).toContain("if (process.platform !== 'darwin') Menu.setApplicationMenu(null)");
    expect(mainIndexSource).toContain('app.requestSingleInstanceLock()');
    expect(mainIndexSource).toContain("app.on('second-instance'");
    expect(mainIndexSource).toContain('setAsDefaultProtocolClient');
  });
});
