import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import { useState } from 'react';
import { createLocalStore, MemoryStorageAdapter, type LocalStore } from '@superfocus/core';
import { LocalStoreProvider } from './data/LocalStoreContext';
import { AppEnvironmentProvider, type AppEnvironment } from './environment';
import { createAppRouter, type AppRouter } from './router';
import { useApplyTheme } from './state/uiStore';

export interface AppProps {
  router?: AppRouter;
  store?: LocalStore;
  environment?: Partial<AppEnvironment>;
}

export function App({ router, store, environment }: AppProps) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: { staleTime: 30_000 },
        },
      }),
  );
  const [localStore] = useState(() => store ?? createLocalStore(new MemoryStorageAdapter()));
  const [appRouter] = useState(() => router ?? createAppRouter());
  useApplyTheme();

  return (
    <QueryClientProvider client={queryClient}>
      <LocalStoreProvider store={localStore}>
        <AppEnvironmentProvider
          value={{ platform: environment?.platform ?? 'web', bridge: environment?.bridge }}
        >
          <RouterProvider router={appRouter} />
        </AppEnvironmentProvider>
      </LocalStoreProvider>
    </QueryClientProvider>
  );
}
