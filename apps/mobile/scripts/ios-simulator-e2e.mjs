import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const mobileDir = join(scriptDir, '..');
const repoDir = join(mobileDir, '..', '..');

const BUNDLE_ID = process.env.IOS_BUNDLE_ID ?? 'me.superfocus.clone';
const APP_PATH = resolve(process.env.APP_PATH ?? join(mobileDir, 'build/Build/Products/Debug-iphonesimulator/App.app'));
const OUT_DIR = resolve(process.env.OUT_DIR ?? join(repoDir, 'ios-e2e-artifacts'));
const TIMEOUT_MS = Number(process.env.E2E_TIMEOUT_MS ?? 600_000);
const DEVICE_NAME = process.env.IOS_DEVICE_NAME ?? '';

mkdirSync(OUT_DIR, { recursive: true });

function simctl(...args) {
  return execFileSync('xcrun', ['simctl', ...args], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 }).trim();
}

function simctlBuffer(...args) {
  return execFileSync('xcrun', ['simctl', ...args], { maxBuffer: 64 * 1024 * 1024 });
}

function sleep(ms) {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
}

function pickDevice() {
  const raw = simctl('list', 'devices', 'available', '-j');
  const parsed = JSON.parse(raw);
  const devices = Object.values(parsed.devices ?? {}).flat();
  const iphones = devices.filter((device) => /iPhone/i.test(device.name) && device.isAvailable !== false);
  if (iphones.length === 0) throw new Error('No available iPhone simulator found');
  if (DEVICE_NAME) {
    const exact = iphones.find((device) => device.name === DEVICE_NAME);
    if (exact) return exact;
  }
  const preferred = iphones.find((device) => /iPhone 1[6-9] Pro/i.test(device.name)) ?? iphones.find((device) => /iPhone 1[6-9]/i.test(device.name));
  return preferred ?? iphones[0];
}

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
}

function copyIfExists(from, to) {
  if (existsSync(from)) copyFileSync(from, to);
}

async function main() {
  if (!existsSync(APP_PATH)) {
    throw new Error(`App bundle not found at ${APP_PATH}. Build the simulator app first.`);
  }
  const device = pickDevice();
  console.log(`Using simulator ${device.name} (${device.udid})`);
  try {
    simctl('boot', device.udid);
  } catch {
    // Already booted.
  }
  simctl('bootstatus', device.udid, '-b');
  try {
    simctl('ui', device.udid, 'appearance', 'light');
  } catch {
    // Appearance override is best effort.
  }
  try {
    simctl('terminate', device.udid, BUNDLE_ID);
  } catch {
    // Not running.
  }
  try {
    simctl('uninstall', device.udid, BUNDLE_ID);
  } catch {
    // Not installed yet.
  }
  simctl('install', device.udid, APP_PATH);
  const container = simctl('get_app_container', device.udid, BUNDLE_ID, 'data');
  const e2eDir = join(container, 'Documents', 'e2e');
  rmSync(e2eDir, { recursive: true, force: true });
  const launchOutput = simctl('launch', device.udid, BUNDLE_ID, '--e2e');
  console.log(`Launched ${BUNDLE_ID}: ${launchOutput}`);
  const started = Date.now();
  let lastRequest = '';
  let result = null;

  while (Date.now() - started < TIMEOUT_MS) {
    if (!existsSync(e2eDir)) {
      await sleep(250);
      continue;
    }
    const resultPath = join(e2eDir, 'result.json');
    if (existsSync(resultPath)) {
      result = readJson(resultPath);
      if (result) break;
    }

    const hostRequest = readJson(join(e2eDir, 'host-request.json'));
    if (hostRequest && hostRequest.id) {
      const name = String(hostRequest.name ?? 'screenshot').replace(/[^a-zA-Z0-9._-]/g, '-');
      const file = name.endsWith('.png') ? name : `${name}.png`;
      simctlBuffer('io', device.udid, 'screenshot', join(OUT_DIR, file));
      console.log(`screenshot ${file}`);
      writeFileSync(join(e2eDir, `host-ack-${hostRequest.id}`), 'ok');
      rmSync(join(e2eDir, 'host-request.json'), { force: true });
      lastRequest = `screenshot ${file}`;
    }

    const openUrlRequest = readJson(join(e2eDir, 'openurl-request.json'));
    if (openUrlRequest && openUrlRequest.id) {
      simctl('openurl', device.udid, String(openUrlRequest.url ?? ''));
      console.log(`openurl ${openUrlRequest.url}`);
      writeFileSync(join(e2eDir, `openurl-ack-${openUrlRequest.id}`), 'ok');
      rmSync(join(e2eDir, 'openurl-request.json'), { force: true });
      lastRequest = `openurl ${openUrlRequest.url}`;
    }

    const appearanceRequest = readJson(join(e2eDir, 'appearance-request.json'));
    if (appearanceRequest && appearanceRequest.id) {
      const mode = appearanceRequest.dark ? 'dark' : 'light';
      simctl('ui', device.udid, 'appearance', mode);
      console.log(`appearance ${mode}`);
      writeFileSync(join(e2eDir, `appearance-ack-${appearanceRequest.id}`), 'ok');
      rmSync(join(e2eDir, 'appearance-request.json'), { force: true });
      lastRequest = `appearance ${mode}`;
    }

    await sleep(150);
  }

  copyIfExists(join(e2eDir, 'log.txt'), join(OUT_DIR, 'log.txt'));
  copyIfExists(join(e2eDir, 'result.json'), join(OUT_DIR, 'result.json'));

  if (!result) {
    try {
      simctlBuffer('io', device.udid, 'screenshot', join(OUT_DIR, 'ios-timeout.png'));
    } catch {
      // Ignore screenshot failure.
    }
    try {
      const logs = execFileSync(
        'xcrun',
        ['simctl', 'spawn', device.udid, 'log', 'show', '--last', '3m', '--style', 'compact', '--predicate', 'process == "App"'],
        { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 },
      );
      writeFileSync(join(OUT_DIR, 'device-log.txt'), logs);
    } catch {
      // Ignore log collection failure.
    }
    const logPath = join(OUT_DIR, 'log.txt');
    if (existsSync(logPath)) console.error(readFileSync(logPath, 'utf8'));
    throw new Error(`Timed out after ${Math.round((Date.now() - started) / 1000)}s waiting for the iOS E2E result (last handled: ${lastRequest || 'none'})`);
  }

  console.log(`iOS E2E result: ${result.passed} passed, ${result.failed} failed`);
  for (const error of result.errors ?? []) console.error(`FAIL ${error}`);
  const files = readdirSync(OUT_DIR).sort();
  console.log(`Artifacts in ${OUT_DIR}: ${files.join(', ')}`);
  if ((result.failed ?? 0) > 0 || (result.passed ?? 0) === 0) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
