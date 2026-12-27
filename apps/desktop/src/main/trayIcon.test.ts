import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { resolveTrayIconPath, trayIconFileName } from './trayIcon';

describe('tray icon selection', () => {
  it('uses the Windows .ico on win32 and the embedded template elsewhere', () => {
    expect(trayIconFileName('win32')).toBe('tray-win.ico');
    expect(trayIconFileName('darwin')).toBeNull();
    expect(trayIconFileName('linux')).toBeNull();
  });

  it('finds the Windows tray icon in packaged resources or the dev resources folder', () => {
    expect(
      resolveTrayIconPath({
        platform: 'win32',
        resourcesPath: 'C:\\Program Files\\Superfocus Clone\\resources',
        appPath: 'C:\\Program Files\\Superfocus Clone\\resources\\app.asar',
        dirname: 'C:\\Program Files\\Superfocus Clone\\resources\\app.asar\\out\\main',
        exists: (candidate) => candidate.endsWith('tray-win.ico') && candidate.includes('Program Files'),
      }),
    ).toContain('tray-win.ico');
    const expected = join('/repo/apps/desktop', 'resources', 'tray-win.ico');
    expect(
      resolveTrayIconPath({
        platform: 'win32',
        appPath: '/repo/apps/desktop',
        dirname: '/repo/apps/desktop/out/main',
        exists: (candidate) => candidate === expected,
      }),
    ).toBe(expected);
    expect(
      resolveTrayIconPath({
        platform: 'win32',
        appPath: '/repo/apps/desktop',
        dirname: '/repo/apps/desktop/out/main',
        exists: () => false,
      }),
    ).toBeNull();
    expect(
      resolveTrayIconPath({
        platform: 'darwin',
        appPath: '/repo/apps/desktop',
        dirname: '/repo/apps/desktop/out/main',
        exists: () => true,
      }),
    ).toBeNull();
  });
});
