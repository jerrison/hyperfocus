import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryStorageAdapter, createLocalStore } from '@superfocus/core';
import { LocalStoreProvider } from '../data/LocalStoreContext';
import { AppEnvironmentProvider, type AppEnvironment } from '../environment';
import { createTestBridge, seedCompletedOnboarding } from './helpers';

export function renderWithProviders(
  ui: ReactNode,
  options: { storage?: MemoryStorageAdapter; environment?: AppEnvironment; seed?: boolean } = {},
) {
  const storage = options.storage ?? new MemoryStorageAdapter();
  if (options.seed !== false) seedCompletedOnboarding(storage);
  const store = createLocalStore(storage);
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const result = render(
    <QueryClientProvider client={queryClient}>
      <LocalStoreProvider store={store}>
        <AppEnvironmentProvider
          value={options.environment ?? { platform: 'darwin', bridge: createTestBridge() }}
        >
          {ui}
        </AppEnvironmentProvider>
      </LocalStoreProvider>
    </QueryClientProvider>,
  );
  return { ...result, storage, store, queryClient };
}
