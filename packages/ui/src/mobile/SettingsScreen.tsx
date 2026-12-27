import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Bell, ChevronLeft, ChevronRight, Moon, Shield, Smartphone, Sun } from 'lucide-react';
import { toast } from 'sonner';
import { saveProfileSettings } from '@superfocus/core';
import { useLocalStore } from '../data/LocalStoreContext';
import { useAppSettings, useMobileSettings, useSaveMobileSettings } from '../data/queries';
import { cn } from '../lib/cn';
import { useUiStore } from '../state/uiStore';
import { useNativeStatus } from './useMobileNative';

const LEADS: readonly { value: number; label: string }[] = [
  { value: 0, label: 'At start time' },
  { value: 60, label: '1 minute before' },
  { value: 120, label: '2 minutes before' },
  { value: 300, label: '5 minutes before' },
  { value: 600, label: '10 minutes before' },
];

export interface SettingsScreenProps {
  onClose: () => void;
  onOpenBlocking: () => void;
}

export function SettingsScreen({ onClose, onOpenBlocking }: SettingsScreenProps) {
  const store = useLocalStore();
  const queryClient = useQueryClient();
  const appSettings = useAppSettings().data;
  const mobileSettings = useMobileSettings().data;
  const saveMobile = useSaveMobileSettings();
  const { status, refresh, native } = useNativeStatus();
  const theme = useUiStore((state) => state.theme);
  const setTheme = useUiStore((state) => state.setTheme);
  const [name, setName] = useState(appSettings?.profile.displayName ?? 'Friend');

  useEffect(() => {
    setName(appSettings?.profile.displayName ?? 'Friend');
  }, [appSettings?.profile.displayName]);

  const saveName = async () => {
    const next = name.trim() || 'Friend';
    if (next === (appSettings?.profile.displayName ?? 'Friend')) return;
    await saveProfileSettings(store, { displayName: next });
    await queryClient.invalidateQueries();
    toast('Profile saved');
  };

  const enableNotifications = async () => {
    await native.requestPermissions({ notifications: true });
    await refresh();
    saveMobile.mutate({ notifications: { enabled: true } });
  };

  const blocking = mobileSettings?.blocking;
  const notifications = mobileSettings?.notifications;
  const widgets = mobileSettings?.widgets;

  return (
    <section aria-label="Settings" className="flex h-full min-h-0 flex-1 flex-col bg-card">
      <header className="flex h-12 shrink-0 items-center justify-between gap-2 px-4">
        <button
          type="button"
          aria-label="Close settings"
          onClick={onClose}
          className="flex size-9 items-center justify-center rounded-full bg-secondary text-foreground"
        >
          <ChevronLeft className="size-5" aria-hidden="true" />
        </button>
        <h1 className="text-body font-semibold text-foreground">Settings</h1>
        <span className="w-9" />
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-24">
        <div className="flex flex-col gap-4">
          <section aria-label="Profile" className="rounded-xl border border-border bg-surface-1 p-3">
            <label className="flex flex-col gap-1 text-caption text-muted-foreground">
              Display name
              <input
                aria-label="Display name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                onBlur={() => void saveName()}
                className="h-10 rounded-xl border border-border bg-card px-3 text-body text-foreground outline-none"
              />
            </label>
          </section>

          <section aria-label="Appearance" className="rounded-xl border border-border bg-surface-1 p-3">
            <p className="text-caption font-medium text-muted-foreground">Appearance</p>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <button
                type="button"
                aria-pressed={theme === 'light'}
                onClick={() => setTheme('light')}
                className={cn(
                  'inline-flex h-10 items-center justify-center gap-2 rounded-full border text-body font-medium',
                  theme === 'light' ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-card text-foreground',
                )}
              >
                <Sun className="size-4" aria-hidden="true" />
                Light
              </button>
              <button
                type="button"
                aria-pressed={theme === 'dark'}
                onClick={() => setTheme('dark')}
                className={cn(
                  'inline-flex h-10 items-center justify-center gap-2 rounded-full border text-body font-medium',
                  theme === 'dark' ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-card text-foreground',
                )}
              >
                <Moon className="size-4" aria-hidden="true" />
                Dark
              </button>
            </div>
          </section>

          <button
            type="button"
            onClick={onOpenBlocking}
            className="flex items-center gap-3 rounded-xl border border-border bg-card p-3 text-left"
          >
            <span className="flex size-9 items-center justify-center rounded-full bg-secondary text-foreground">
              <Shield className="size-4" aria-hidden="true" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-body font-medium text-foreground">App blocking</span>
              <span className="block text-caption text-muted-foreground">
                {blocking?.enabled
                  ? `On · ${blocking.apps.length} ${blocking.apps.length === 1 ? 'app' : 'apps'} · ${blocking.mode === 'allow' ? 'allow list' : 'block list'}`
                  : 'Off · choose distracting apps to block during focus'}
              </span>
            </span>
            <ChevronRight className="size-4 text-muted-foreground" aria-hidden="true" />
          </button>

          <section aria-label="Notifications" className="rounded-xl border border-border bg-surface-1 p-3">
            <div className="flex items-center gap-2">
              <Bell className="size-4 text-foreground" aria-hidden="true" />
              <h2 className="text-body font-semibold text-foreground">Notifications</h2>
              <span
                className={cn(
                  'ml-auto rounded-full px-2 py-0.5 text-micro font-medium',
                  status.notifications ? 'bg-success-surface text-success-text' : 'bg-warning-surface text-warning-text',
                )}
              >
                {status.notifications ? 'Allowed' : 'Not allowed'}
              </span>
            </div>
            <div className="mt-2 flex items-center justify-between rounded-lg border border-border-subtle bg-card px-3 py-2">
              <span className="text-body text-foreground">Pre-block reminders</span>
              <button
                type="button"
                role="switch"
                aria-label="Pre-block reminders"
                aria-checked={notifications?.enabled ?? true}
                onClick={() => saveMobile.mutate({ notifications: { enabled: !(notifications?.enabled ?? true) } })}
                className={cn(
                  'flex h-7 w-12 items-center rounded-full p-0.5 transition-colors',
                  (notifications?.enabled ?? true) ? 'justify-end bg-primary' : 'justify-start bg-secondary',
                )}
              >
                <span className="size-6 rounded-full bg-card shadow-sm" />
              </button>
            </div>
            <label className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-border-subtle bg-card px-3 py-2 text-body text-foreground">
              Remind me before a block
              <select
                aria-label="Reminder lead time"
                value={notifications?.leadSeconds ?? 120}
                onChange={(event) => saveMobile.mutate({ notifications: { leadSeconds: Number(event.target.value) } })}
                className="h-8 rounded-lg border border-border bg-card px-2 text-caption text-foreground"
              >
                {LEADS.map((lead) => (
                  <option key={lead.value} value={lead.value}>
                    {lead.label}
                  </option>
                ))}
              </select>
            </label>
            {!status.notifications ? (
              <button
                type="button"
                onClick={() => void enableNotifications()}
                className="mt-2 h-9 w-full rounded-full border border-border bg-card text-caption font-medium text-foreground"
              >
                Allow notifications
              </button>
            ) : null}
          </section>

          <section aria-label="Widgets" className="rounded-xl border border-border bg-surface-1 p-3">
            <div className="flex items-center gap-2">
              <Smartphone className="size-4 text-foreground" aria-hidden="true" />
              <h2 className="text-body font-semibold text-foreground">Home-screen widgets</h2>
              <button
                type="button"
                role="switch"
                aria-label="Home-screen widgets"
                aria-checked={widgets?.enabled ?? true}
                onClick={() => saveMobile.mutate({ widgets: { enabled: !(widgets?.enabled ?? true) } })}
                className={cn(
                  'ml-auto flex h-7 w-12 items-center rounded-full p-0.5 transition-colors',
                  (widgets?.enabled ?? true) ? 'justify-end bg-primary' : 'justify-start bg-secondary',
                )}
              >
                <span className="size-6 rounded-full bg-card shadow-sm" />
              </button>
            </div>
            <p className="mt-2 text-caption text-muted-foreground">
              Schedule, Progress today, Habit and Habit grid widgets are available from your Android home screen. They update
              whenever the app syncs.
            </p>
          </section>

          <section aria-label="About" className="rounded-xl border border-border bg-surface-1 p-3">
            <h2 className="text-body font-semibold text-foreground">About</h2>
            <p className="mt-1 text-caption text-muted-foreground">
              Superfocus Clone · local-first Android companion. No account, no servers; your data stays on this device.
            </p>
          </section>
        </div>
      </div>
    </section>
  );
}
