import { existsSync } from 'node:fs';
import { join } from 'node:path';

export function trayIconFileName(platform: string): string | null {
  return platform === 'win32' ? 'tray-win.ico' : null;
}

export interface TrayIconPathOptions {
  platform?: string;
  resourcesPath?: string;
  appPath?: string;
  dirname?: string;
  exists?: (path: string) => boolean;
}

export function resolveTrayIconPath(options: TrayIconPathOptions = {}): string | null {
  const platform = options.platform ?? process.platform;
  const fileName = trayIconFileName(platform);
  if (!fileName) return null;
  const exists = options.exists ?? existsSync;
  const candidates: string[] = [];
  if (options.resourcesPath) candidates.push(join(options.resourcesPath, fileName));
  if (options.appPath) candidates.push(join(options.appPath, 'resources', fileName));
  if (options.dirname) candidates.push(join(options.dirname, '../../resources', fileName));
  return candidates.find((candidate) => exists(candidate)) ?? null;
}
