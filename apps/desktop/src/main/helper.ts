import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { app } from 'electron';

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
  runExit(args: string[], timeoutMs?: number): Promise<boolean>;
  spawnStream(args: string[], onEvent: (event: HelperEvent) => void, onExit?: () => void): HelperProcess | null;
}

export function resolveHelperPath(): string | null {
  const override = process.env['SUPERFOCUS_HELPER_PATH'];
  if (override && override.length > 0) return override;
  if (process.platform !== 'darwin') return null;
  const candidates: string[] = [];
  if (app.isPackaged) candidates.push(join(process.resourcesPath, 'sffocuswatch'));
  candidates.push(join(app.getAppPath(), 'resources', 'sffocuswatch'));
  candidates.push(join(__dirname, '../../resources/sffocuswatch'));
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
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
  readonly #env: Record<string, string> | undefined;

  constructor(resolvePath: () => string | null = resolveHelperPath, env?: Record<string, string | undefined>) {
    this.#resolvePath = resolvePath;
    this.#env = env
      ? Object.fromEntries(Object.entries(env).filter((entry): entry is [string, string] => entry[1] !== undefined))
      : undefined;
  }

  #spawnEnv(): NodeJS.ProcessEnv | undefined {
    return this.#env ? { ...process.env, ...this.#env } : undefined;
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
        child = spawn(bin, args, { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true, env: this.#spawnEnv() });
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

  runExit(args: string[], timeoutMs = 30_000): Promise<boolean> {
    const bin = this.path();
    if (!bin) return Promise.resolve(false);
    return new Promise<boolean>((resolve) => {
      let settled = false;
      const finish = (value: boolean): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(value);
      };
      let child: ChildProcess;
      try {
        child = spawn(bin, args, { stdio: ['ignore', 'ignore', 'ignore'], windowsHide: true, env: this.#spawnEnv() });
      } catch {
        resolve(false);
        return;
      }
      const timer = setTimeout(() => {
        try {
          child.kill('SIGTERM');
        } catch {
          // The process may already be gone.
        }
        finish(false);
      }, timeoutMs);
      child.on('error', () => finish(false));
      child.on('close', (code) => finish(code === 0));
    });
  }

  spawnStream(args: string[], onEvent: (event: HelperEvent) => void, onExit?: () => void): HelperProcess | null {
    const bin = this.path();
    if (!bin) return null;
    let child: ChildProcess;
    try {
      child = spawn(bin, args, { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true, env: this.#spawnEnv() });
    } catch {
      return null;
    }
    let stopped = false;
    let buffer = '';
    child.stdout?.on('data', (chunk: Buffer) => {
      if (stopped) return;
      buffer += chunk.toString('utf8');
      let newline = buffer.indexOf('\n');
      while (newline >= 0) {
        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 1);
        const event = parseJsonLine(line);
        if (event && !stopped) onEvent(event);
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
