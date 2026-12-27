import { describe, expect, it } from 'vitest';
import { defaultPlatformPermissions } from './platform';

describe('platform permissions', () => {
  it('treats Windows screen capture and accessibility as always granted', () => {
    expect(defaultPlatformPermissions('win32')).toEqual({
      screenPermission: 'granted',
      accessibilityPermission: true,
    });
  });

  it('leaves macOS to the system probes and other platforms unknown', () => {
    expect(defaultPlatformPermissions('darwin')).toEqual({
      screenPermission: 'unknown',
      accessibilityPermission: false,
    });
    expect(defaultPlatformPermissions('linux')).toEqual({
      screenPermission: 'unknown',
      accessibilityPermission: false,
    });
  });
});
