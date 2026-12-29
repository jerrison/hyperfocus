import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import { useEffect, useState, type ReactNode } from 'react';
import { MobileApp } from './mobile/MobileApp';
import {
  bootstrapStore,
  createBrowserStorageAdapter,
  createLocalStore,
  ensureCoachSyncs,
  toDateKey,
  type LocalStore,
  type StorageAdapter,
} from '@superfocus/core';
import { MusicProvider } from './audio/MusicProvider';
import { LocalStoreProvider, useLocalStore } from './data/LocalStoreContext';
import { AppEnvironmentProvider, useAppEnvironment, type AppEnvironment } from './environment';
import { FocusProvider } from './focus/FocusContext';
import { createAppRouter, type AppRouter } from './router';
import { useApplyTheme } from './state/uiStore';
import { UndoProvider } from './undo/UndoContext';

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
    bootstrapStore(store, toDateKey(new Date()))
      .then(() => ensureCoachSyncs(store))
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

const BLOCKING_COLLECTIONS = new Set([
  'blockingPresets',
  'blockingSettings',
  'blockingUnlocks',
  'focusSessions',
  'blocks',
  'tasks',
  'toolkitSettings',
  'topThingDays',
  'topThingSettings',
  'settings',
]);

const BUDGET_COLLECTIONS = new Set(['attentionBudgetSettings', 'attentionBudgetDays']);

function StoreSync() {
  const { bridge } = useAppEnvironment();
  const queryClient = useQueryClient();

  useEffect(() => {
    return bridge?.onStoreChanged?.((collection) => {
      void queryClient.invalidateQueries({ queryKey: [collection] });
      if (BLOCKING_COLLECTIONS.has(collection)) {
        void queryClient.invalidateQueries({ queryKey: ['blockingState'] });
      }
      if (BUDGET_COLLECTIONS.has(collection)) {
        void queryClient.invalidateQueries({ queryKey: ['budgetSnapshot'] });
      }
      if (collection === 'toolkitSettings' || collection === 'desktopSettings') {
        void queryClient.invalidateQueries({ queryKey: ['trackingPrefs'] });
      }
    });
  }, [bridge, queryClient]);

  return null;
}

function FocusShell({ children }: { children: ReactNode }) {
  const store = useLocalStore();
  const { bridge } = useAppEnvironment();
  return (
    <FocusProvider bridge={bridge} store={store}>
      <MusicProvider>
        <StoreSync />
        {children}
      </MusicProvider>
    </FocusProvider>
  );
}

const MOBILE_PLATFORMS = new Set(['android', 'ios', 'mobile']);

function useMobileViewport(): boolean {
  const [narrow, setNarrow] = useState(
    () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 767px)').matches,
  );
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const query = window.matchMedia('(max-width: 767px)');
    const update = () => setNarrow(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  return narrow;
}

function AppRoot({ router }: { router: AppRouter }) {
  const { platform } = useAppEnvironment();
  const narrow = useMobileViewport();
  const mobile = MOBILE_PLATFORMS.has(platform) || narrow;
  return mobile ? <MobileApp /> : <RouterProvider router={router} />;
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
      <UndoProvider>
        <LocalStoreProvider store={localStore}>
          <AppEnvironmentProvider
            value={{ platform: environment?.platform ?? 'web', bridge: environment?.bridge }}
          >
            <FocusShell>
              <StoreBootstrap>
                <AppRoot router={appRouter} />
              </StoreBootstrap>
            </FocusShell>
          </AppEnvironmentProvider>
        </LocalStoreProvider>
      </UndoProvider>
    </QueryClientProvider>
  );
}
