import { vi } from 'vitest';
import { defaultAppSettings, type MemoryStorageAdapter } from '@superfocus/core';
import type { DesktopBridge } from '../lib/windows';

export function seedCompletedOnboarding(
  storage: MemoryStorageAdapter,
  choice: 'sample' | 'fresh' = 'sample',
): void {
  void storage.put('appSettings', 'app', {
    ...defaultAppSettings,
    onboarding: {
      ...defaultAppSettings.onboarding,
      completedAt: '2026-01-01T00:00:00.000Z',
      sampleDataChoice: choice,
      walkthroughCompletedAt: '2026-01-01T00:00:00.000Z',
      welcomeSeenAt: '2026-01-01T00:00:00.000Z',
    },
  });
}

export function createTestBridge(overrides: Partial<DesktopBridge> = {}): DesktopBridge {
  return {
    platform: 'darwin',
    openWindow: vi.fn(async () => undefined),
    ...overrides,
  };
}
