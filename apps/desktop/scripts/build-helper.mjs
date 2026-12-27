import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const desktopDir = dirname(scriptDir);
const swiftSource = join(desktopDir, 'native', 'sffocuswatch.swift');
const goSourceDir = join(desktopDir, 'native', 'windows-helper');
const outputDir = join(desktopDir, 'resources');
const macOutput = join(outputDir, 'sffocuswatch');
const winOutput = join(outputDir, 'sffocuswatch.exe');

export function helperPaths() {
  return { source: swiftSource, goSourceDir, outputDir, output: macOutput, windowsOutput: winOutput };
}

export function buildMacHelper({ platform = process.platform, log = console.log } = {}) {
  if (platform !== 'darwin') {
    log(`[helper] skipping macOS helper build on ${platform}`);
    return { built: false, reason: 'platform' };
  }
  if (!existsSync(swiftSource)) {
    log(`[helper] source not found at ${swiftSource}`);
    return { built: false, reason: 'missing-source' };
  }
  mkdirSync(outputDir, { recursive: true });
  const result = spawnSync(
    'swiftc',
    ['-O', '-swift-version', '5', '-framework', 'AppKit', '-framework', 'Foundation', '-o', macOutput, swiftSource],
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
  chmodSync(macOutput, 0o755);
  const size = statSync(macOutput).size;
  log(`[helper] built ${macOutput} (${size} bytes)`);
  return { built: true, output: macOutput, size };
}

export function buildWindowsHelper({ platform = process.platform, arch = process.arch, log = console.log, env = process.env } = {}) {
  if (platform !== 'win32') {
    log(`[helper] skipping Windows helper build on ${platform}`);
    return { built: false, reason: 'platform' };
  }
  if (!existsSync(join(goSourceDir, 'go.mod'))) {
    log(`[helper] source not found at ${goSourceDir}`);
    return { built: false, reason: 'missing-source' };
  }
  mkdirSync(outputDir, { recursive: true });
  const goarch = arch === 'arm64' ? 'arm64' : 'amd64';
  const result = spawnSync('go', ['build', '-trimpath', '-ldflags', '-s -w', '-o', winOutput, '.'], {
    cwd: goSourceDir,
    stdio: 'inherit',
    env: { ...env, CGO_ENABLED: '0', GOOS: 'windows', GOARCH: goarch },
  });
  if (result.error) {
    log(`[helper] go failed to start: ${result.error.message}`);
    return { built: false, reason: 'spawn-error' };
  }
  if (result.status !== 0) {
    log(`[helper] go build exited with ${result.status}`);
    return { built: false, reason: 'compile-error' };
  }
  const size = statSync(winOutput).size;
  log(`[helper] built ${winOutput} (${size} bytes)`);
  return { built: true, output: winOutput, size };
}

export function buildHelper(options = {}) {
  const platform = options.platform ?? process.platform;
  if (platform === 'darwin') return buildMacHelper(options);
  if (platform === 'win32') return buildWindowsHelper(options);
  (options.log ?? console.log)(`[helper] skipping native helper build on ${platform}`);
  return { built: false, reason: 'platform' };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const result = process.argv.includes('--windows') ? buildWindowsHelper({ platform: 'win32' }) : buildHelper();
  if (!result.built && (result.reason === 'compile-error' || result.reason === 'spawn-error')) process.exit(1);
}
