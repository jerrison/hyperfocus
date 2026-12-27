import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import { useEffect, useState, type ReactNode } from 'react';
import {
  createBrowserStorageAdapter,
  createLocalStore,
  ensureSampleData,
  toDateKey,
  type LocalStore,
  type StorageAdapter,
} from '@superfocus/core';
import { LocalStoreProvider, useLocalStore } from './data/LocalStoreContext';
import { AppEnvironmentProvider, type AppEnvironment } from './environment';
import { createAppRouter, type AppRouter } from './router';
import { useApplyTheme } from './state/uiStore';

export interface AppProps {
  router?: AppRouter;
  store?: LocalStore;
  storage?: StorageAdapter;
  environment?: Partial<AppEnvironment>;
}

function StoreBootstrap({ children }: { children: ReactNode }) {
  const store = useLocalStore();
  const queryClient = useQueryClient();
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    ensureSampleData(store, toDateKey(new Date()))
      .then(() => queryClient.invalidateQueries())
      .catch((error: unknown) => {
        console.error('Failed to prepare the local store', error);
      })
      .finally(() => {
        if (!cancelled) setReady(true);
      });
    return () => {
      cancelled = true;
    };
  }, [store, queryClient]);

  if (!ready) {
    return (
      <div className="flex h-screen items-center justify-center bg-background text-body text-muted-foreground">
        Loading…
      </div>
    );
  }
  return <>{children}</>;
}

export function App({ router, store, storage, environment }: AppProps) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: { staleTime: 30_000 },
        },
      }),
  );
  const [localStore] = useState(() => store ?? createLocalStore(storage ?? createBrowserStorageAdapter()));
  const [appRouter] = useState(() => router ?? createAppRouter());
  useApplyTheme();

  return (
    <QueryClientProvider client={queryClient}>
      <LocalStoreProvider store={localStore}>
        <AppEnvironmentProvider
          value={{ platform: environment?.platform ?? 'web', bridge: environment?.bridge }}
        >
          <StoreBootstrap>
            <RouterProvider router={appRouter} />
          </StoreBootstrap>
        </AppEnvironmentProvider>
      </LocalStoreProvider>
    </QueryClientProvider>
  );
}
