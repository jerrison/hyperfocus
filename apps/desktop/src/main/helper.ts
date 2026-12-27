import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { basename, join } from 'node:path';

function isPackagedExecutable(): boolean {
  if (process.env['ELECTRON_FORCE_IS_PACKAGED']) return true;
  const execFile = basename(process.execPath).toLowerCase();
  return process.platform === 'win32' ? execFile !== 'electron.exe' : execFile !== 'electron';
}

export interface HelperEvent {
  [key: string]: unknown;
}

export interface HelperProcess {
  stop(): void;
  readonly stopped: boolean;
}

export interface HelperRunner {
  path(): string | null;
  available(): boolean;
  runJson<T>(args: string[], timeoutMs?: number): Promise<T | null>;
  spawnStream(args: string[], onEvent: (event: HelperEvent) => void, onExit?: () => void): HelperProcess | null;
}

export function helperFileName(platform: string): string | null {
  if (platform === 'darwin') return 'sffocuswatch';
  if (platform === 'win32') return 'sffocuswatch.exe';
  return null;
}

export interface HelperPathOptions {
  platform?: string;
  isPackaged?: boolean;
  resourcesPath?: string;
  appPath?: string;
  dirname?: string;
  env?: NodeJS.ProcessEnv;
  exists?: (path: string) => boolean;
}

export function resolveHelperPath(options: HelperPathOptions = {}): string | null {
  const env = options.env ?? process.env;
  const override = env['SUPERFOCUS_HELPER_PATH'];
  if (override && override.length > 0) return override;
  const platform = options.platform ?? process.platform;
  const fileName = helperFileName(platform);
  if (!fileName) return null;
  const exists = options.exists ?? existsSync;
  const candidates: string[] = [];
  const isPackaged = options.isPackaged ?? isPackagedExecutable();
  if (isPackaged) {
    const resourcesPath = options.resourcesPath ?? process.resourcesPath;
    if (resourcesPath) candidates.push(join(resourcesPath, fileName));
  }
  if (options.appPath) candidates.push(join(options.appPath, 'resources', fileName));
  candidates.push(join(options.dirname ?? __dirname, '../../resources', fileName));
  return candidates.find((candidate) => exists(candidate)) ?? null;
}

export interface HelperInvocation {
  command: string;
  args: string[];
  env: NodeJS.ProcessEnv;
}

const SCRIPT_EXTENSIONS = ['.js', '.mjs', '.cjs'];

export function helperInvocation(
  bin: string,
  args: string[],
  env: NodeJS.ProcessEnv = process.env,
): HelperInvocation {
  const lower = bin.toLowerCase();
  if (SCRIPT_EXTENSIONS.some((extension) => lower.endsWith(extension))) {
    return {
      command: process.execPath,
      args: [bin, ...args],
      env: { ...env, ELECTRON_RUN_AS_NODE: '1' },
    };
  }
  return { command: bin, args, env };
}

function parseJsonLine(line: string): HelperEvent | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith('{')) return null;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as HelperEvent;
  } catch {
    // Ignore malformed lines from the helper.
  }
  return null;
}

export class NativeHelperRunner implements HelperRunner {
  readonly #resolvePath: () => string | null;

  constructor(resolvePath: () => string | null = resolveHelperPath) {
    this.#resolvePath = resolvePath;
  }

  path(): string | null {
    return this.#resolvePath();
  }

  available(): boolean {
    return this.path() !== null;
  }

  runJson<T>(args: string[], timeoutMs = 15_000): Promise<T | null> {
    const bin = this.path();
    if (!bin) return Promise.resolve(null);
    const invocation = helperInvocation(bin, args);
    return new Promise<T | null>((resolve) => {
      let stdout = '';
      let settled = false;
      const finish = (value: T | null): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(value);
      };
      let child: ChildProcess;
      try {
        child = spawn(invocation.command, invocation.args, {
          stdio: ['ignore', 'pipe', 'ignore'],
          windowsHide: true,
          env: invocation.env,
        });
      } catch {
        resolve(null);
        return;
      }
      const timer = setTimeout(() => {
        try {
          child.kill('SIGTERM');
        } catch {
          // The process may already be gone.
        }
        finish(null);
      }, timeoutMs);
      child.stdout?.on('data', (chunk: Buffer) => {
        stdout += chunk.toString('utf8');
      });
      child.on('error', () => finish(null));
      child.on('close', () => {
        try {
          finish(JSON.parse(stdout) as T);
        } catch {
          finish(null);
        }
      });
    });
  }

  spawnStream(args: string[], onEvent: (event: HelperEvent) => void, onExit?: () => void): HelperProcess | null {
    const bin = this.path();
    if (!bin) return null;
    const invocation = helperInvocation(bin, args);
    let child: ChildProcess;
    try {
      child = spawn(invocation.command, invocation.args, {
        stdio: ['ignore', 'pipe', 'ignore'],
        windowsHide: true,
        env: invocation.env,
      });
    } catch {
      return null;
    }
    let stopped = false;
    let buffer = '';
    child.stdout?.on('data', (chunk: Buffer) => {
      buffer += chunk.toString('utf8');
      let newline = buffer.indexOf('\n');
      while (newline >= 0) {
        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 1);
        const event = parseJsonLine(line);
        if (event) onEvent(event);
        newline = buffer.indexOf('\n');
      }
    });
    child.on('error', () => {
      if (!stopped) {
        stopped = true;
        onExit?.();
      }
    });
    child.on('close', () => {
      if (!stopped) {
        stopped = true;
        onExit?.();
      }
    });
    return {
      get stopped() {
        return stopped;
      },
      stop() {
        if (stopped) return;
        stopped = true;
        try {
          child.kill('SIGTERM');
        } catch {
          // The process may already be gone.
        }
      },
    };
  }
}
