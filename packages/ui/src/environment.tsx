import { createContext, useContext, type ReactNode } from 'react';
import type { DesktopBridge } from './lib/windows';

export interface AppEnvironment {
  platform: string;
  bridge?: DesktopBridge;
}

const AppEnvironmentContext = createContext<AppEnvironment>({ platform: 'web' });

export function AppEnvironmentProvider({ value, children }: { value: AppEnvironment; children: ReactNode }) {
  return <AppEnvironmentContext.Provider value={value}>{children}</AppEnvironmentContext.Provider>;
}

export function useAppEnvironment(): AppEnvironment {
  return useContext(AppEnvironmentContext);
}
