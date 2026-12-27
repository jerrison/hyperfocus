export interface PlatformPermissions {
  screenPermission: string;
  accessibilityPermission: boolean;
}

export function defaultPlatformPermissions(platform: string): PlatformPermissions {
  if (platform === 'win32') return { screenPermission: 'granted', accessibilityPermission: true };
  return { screenPermission: 'unknown', accessibilityPermission: false };
}
