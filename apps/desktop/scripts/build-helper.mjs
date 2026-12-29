import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const desktopDir = dirname(scriptDir);
const source = join(desktopDir, 'native', 'sffocuswatch.swift');
const outputDir = join(desktopDir, 'resources');
const output = join(outputDir, 'sffocuswatch');

export function helperPaths() {
  return { source, outputDir, output };
}

export function buildHelper({ platform = process.platform, log = console.log } = {}) {
  if (platform !== 'darwin') {
    log(`[helper] skipping macOS helper build on ${platform}`);
    return { built: false, reason: 'platform' };
  }
  if (!existsSync(source)) {
    log(`[helper] source not found at ${source}`);
    return { built: false, reason: 'missing-source' };
  }
  mkdirSync(outputDir, { recursive: true });
  const result = spawnSync(
    'swiftc',
    [
      '-O',
      '-swift-version',
      '5',
      '-framework',
      'AppKit',
      '-framework',
      'Foundation',
      '-framework',
      'AVFoundation',
      '-framework',
      'CoreMedia',
      '-framework',
      'CoreVideo',
      '-framework',
      'CoreGraphics',
      '-framework',
      'ScreenCaptureKit',
      '-o',
      output,
      source,
    ],
    { stdio: 'inherit' },
  );
  if (result.error) {
    log(`[helper] swiftc failed to start: ${result.error.message}`);
    return { built: false, reason: 'spawn-error' };
  }
  if (result.status !== 0) {
    log(`[helper] swiftc exited with ${result.status}`);
    return { built: false, reason: 'compile-error' };
  }
  chmodSync(output, 0o755);
  const size = statSync(output).size;
  log(`[helper] built ${output} (${size} bytes)`);
  return { built: true, output, size };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const result = buildHelper();
  if (!result.built && result.reason === 'compile-error') process.exit(1);
}
