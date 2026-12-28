import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, Search, Shield } from 'lucide-react';
import { toast } from 'sonner';
import type { MobileBlockingSelection, MobileBlockingSettings } from '@superfocus/core';
import { useMobileSettings, useSaveMobileSettings } from '../data/queries';
import { cn } from '../lib/cn';
import type { NativeInstalledApp } from './native';
import { Segmented, Sheet } from './ui';
import { useNativeStatus } from './useMobileNative';

export interface BlockingScreenProps {
  onBack: () => void;
}

const EMPTY_SELECTION: MobileBlockingSelection = { apps: 0, categories: 0, webDomains: 0 };

function selectionLabel(selection: MobileBlockingSelection): string {
  const parts: string[] = [];
  if (selection.apps > 0) parts.push(`${selection.apps} ${selection.apps === 1 ? 'app' : 'apps'}`);
  if (selection.categories > 0) parts.push(`${selection.categories} ${selection.categories === 1 ? 'category' : 'categories'}`);
  if (selection.webDomains > 0) parts.push(`${selection.webDomains} ${selection.webDomains === 1 ? 'website' : 'websites'}`);
  return parts.length > 0 ? parts.join(' · ') : 'No apps chosen yet';
}

export function BlockingScreen({ onBack }: BlockingScreenProps) {
  const mobileSettings = useMobileSettings().data;
  const saveSettings = useSaveMobileSettings();
  const { status, refresh, native } = useNativeStatus();
  const isIOS = native.platform === 'ios';
  const [apps, setApps] = useState<NativeInstalledApp[]>([]);
  const [loadingApps, setLoadingApps] = useState(!isIOS);
  const [search, setSearch] = useState('');
  const [appsOverride, setAppsOverride] = useState<MobileBlockingSettings['apps'] | null>(null);
  const [disclosure, setDisclosure] = useState<'accessibility' | 'overlay' | 'screenTime' | null>(null);
  const [selectionBusy, setSelectionBusy] = useState(false);
  const pendingSavesRef = useRef(0);

  useEffect(() => {
    if (isIOS) {
      setLoadingApps(false);
      return;
    }
    let cancelled = false;
    setLoadingApps(true);
    void native
      .getInstalledApps()
      .then((list) => {
        if (!cancelled) setApps(list);
      })
      .catch(() => {
        if (!cancelled) setApps([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingApps(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isIOS, native]);

  const blocking = mobileSettings?.blocking;
  const selection = blocking?.selection ?? EMPTY_SELECTION;
  const hasSelection = selection.apps + selection.categories + selection.webDomains > 0;
  const currentApps = useMemo(() => appsOverride ?? blocking?.apps ?? [], [appsOverride, blocking?.apps]);
  const selected = useMemo(() => new Set(currentApps.map((app) => app.packageName)), [currentApps]);
  const filteredApps = useMemo(() => {
    const query = search.trim().toLowerCase();
    return apps
      .filter((app) => !query || app.label.toLowerCase().includes(query) || app.packageName.toLowerCase().includes(query))
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [apps, search]);

  const toggleApp = (app: NativeInstalledApp) => {
    const exists = currentApps.some((item) => item.packageName === app.packageName);
    const next = exists
      ? currentApps.filter((item) => item.packageName !== app.packageName)
      : [...currentApps, { packageName: app.packageName, label: app.label }];
    setAppsOverride(next);
    pendingSavesRef.current += 1;
    saveSettings.mutate(
      { blocking: { apps: next } },
      {
        onSettled: () => {
          pendingSavesRef.current -= 1;
          if (pendingSavesRef.current === 0) setAppsOverride(null);
        },
      },
    );
  };

  const requestNotifications = async () => {
    try {
      const next = await native.requestPermissions({ notifications: true });
      await refresh();
      if (next.notifications) {
        saveSettings.mutate({ notifications: { enabled: true } });
        toast('Notifications allowed');
      } else {
        toast('Notifications are off in system settings. Reminders stay off until you allow them.');
      }
    } catch {
      toast("Couldn't request notifications.");
    }
  };

  const openPicker = async () => {
    if (selectionBusy) return;
    setSelectionBusy(true);
    try {
      const result = await native.presentAppPicker();
      if (!result.available) {
        toast('Screen Time picker is not available in this build.');
        return;
      }
      saveSettings.mutate({
        blocking: {
          selection: { apps: result.apps, categories: result.categories, webDomains: result.webDomains },
        },
      });
    } catch {
      toast("Couldn't open the Screen Time picker.");
    } finally {
      setSelectionBusy(false);
    }
  };

  const requestScreenTime = async (thenPick = false) => {
    try {
      const next = await native.requestPermissions({ screenTime: true });
      await refresh();
      if (next.screenTime) {
        toast('Screen Time access allowed');
        if (thenPick) await openPicker();
      } else {
        toast('Screen Time access is off. You can allow it anytime.');
      }
    } catch {
      toast("Couldn't request Screen Time access.");
    }
  };

  const chooseApps = () => {
    if (!status.screenTimeAvailable) {
      toast('Screen Time blocking needs the Family Controls entitlement in this build.');
      return;
    }
    if (!status.screenTime) {
      setDisclosure('screenTime');
      return;
    }
    void openPicker();
  };

  const clearSelection = async () => {
    try {
      await native.clearBlockingSelection();
      saveSettings.mutate({ blocking: { selection: { apps: 0, categories: 0, webDomains: 0 } } });
    } catch {
      toast("Couldn't clear the selection.");
    }
  };

  const permissionRows: {
    key: 'accessibility' | 'overlay' | 'notifications' | 'exactAlarm' | 'batteryUnrestricted' | 'screenTime';
    label: string;
    target: 'accessibility' | 'overlay' | 'notifications' | 'exactAlarm' | 'screenTime' | 'appDetails';
    description: string;
  }[] = isIOS
    ? [
        {
          key: 'notifications',
          label: 'Notifications',
          target: 'notifications',
          description: 'One reminder before each block you schedule, with its title and start time. Optional.',
        },
        {
          key: 'screenTime',
          label: 'Screen Time access',
          target: 'screenTime',
          description:
            "Lets Superfocus shield apps you choose during focus sessions. Apple's Screen Time picker chooses the apps; Superfocus never sees your usage.",
        },
      ]
    : [
        {
          key: 'accessibility',
          label: 'Accessibility service',
          target: 'accessibility',
          description: 'Detects the foreground app only during focus sessions so chosen apps can be blocked.',
        },
        {
          key: 'overlay',
          label: 'Display over other apps',
          target: 'overlay',
          description: 'Shows the blocking screen over apps you choose during focus.',
        },
        {
          key: 'notifications',
          label: 'Notifications',
          target: 'notifications',
          description: 'One reminder before each block you schedule, with its title and start time. Optional.',
        },
        {
          key: 'exactAlarm',
          label: 'Exact reminders',
          target: 'exactAlarm',
          description: 'Exact alarms keep pre-block reminders on time. If denied, reminders may arrive a few minutes late.',
        },
        {
          key: 'batteryUnrestricted',
          label: 'Battery optimization',
          target: 'appDetails',
          description:
            'Optional: helps blocking and reminders keep working after a reboot or when the phone is idle. Blocking still works while the app is running without it.',
        },
      ];

  const openPermission = (row: (typeof permissionRows)[number]) => {
    if (row.key === 'accessibility' || row.key === 'overlay') {
      setDisclosure(row.key);
      return;
    }
    if (row.key === 'screenTime') {
      if (!status.screenTimeAvailable) {
        toast('Screen Time blocking needs the Family Controls entitlement in this build.');
        return;
      }
      if (!status.screenTime) {
        setDisclosure('screenTime');
        return;
      }
      void native.openSettings('screenTime');
      return;
    }
    if (row.key === 'notifications' && !status.notifications) {
      void requestNotifications();
      return;
    }
    void native.openSettings(row.target);
  };

  return (
    <section aria-label="App blocking" className="flex h-full min-h-0 flex-1 flex-col bg-card">
      <header className="flex h-12 shrink-0 items-center justify-between gap-2 px-4">
        <button
          type="button"
          aria-label="Back"
          onClick={onBack}
          className="flex size-9 items-center justify-center rounded-full bg-secondary text-foreground"
        >
          <ChevronLeft className="size-5" aria-hidden="true" />
        </button>
        <h1 className="text-body font-semibold text-foreground">App blocking</h1>
        <span className="w-9" />
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-24">
        <div className="flex flex-col gap-4">
          <section aria-label="Permissions" className="rounded-xl border border-border bg-surface-1 p-3">
            <div className="flex items-center gap-2">
              <Shield className="size-4 text-foreground" aria-hidden="true" />
              <h2 className="text-body font-semibold text-foreground">Permissions</h2>
            </div>
            <p className="mt-2 text-caption text-muted-foreground">
              Each permission is optional and requested only when you use that feature. You can change them anytime in{' '}
              {isIOS ? 'iOS Settings' : 'Android Settings'}.
            </p>
            <ul className="mt-2 flex flex-col gap-2">
              {permissionRows.map((row) => {
                const granted = status[row.key];
                const unavailable = row.key === 'screenTime' && !status.screenTimeAvailable;
                const actionLabel =
                  row.key === 'notifications' && !granted
                    ? 'Allow notifications'
                    : row.key === 'screenTime' && !granted
                      ? 'Allow Screen Time access'
                      : `Open ${row.label} settings`;
                return (
                  <li key={row.key} className="flex flex-col gap-2 rounded-lg border border-border-subtle bg-card p-3">
                    <div className="flex items-start gap-2">
                      <div className="min-w-0 flex-1">
                        <p className="text-body text-foreground">{row.label}</p>
                        <p className="text-caption text-muted-foreground">{row.description}</p>
                      </div>
                      <span
                        className={cn(
                          'shrink-0 rounded-full px-2 py-0.5 text-micro font-medium',
                          unavailable
                            ? 'bg-secondary text-muted-foreground'
                            : granted
                              ? 'bg-success-surface text-success-text'
                              : 'bg-warning-surface text-warning-text',
                        )}
                      >
                        {unavailable ? 'Unavailable' : granted ? 'On' : 'Off'}
                      </span>
                    </div>
                    <button
                      type="button"
                      aria-label={actionLabel}
                      onClick={() => openPermission(row)}
                      className="h-12 w-full shrink-0 rounded-full border border-border bg-card px-3 text-caption font-medium text-foreground"
                    >
                      {row.key === 'notifications' && !granted
                        ? 'Allow'
                        : row.key === 'screenTime' && !granted
                          ? 'Allow'
                          : 'Open'}
                    </button>
                  </li>
                );
              })}
            </ul>
            {!native.isNative ? (
              <p className="mt-2 text-caption text-muted-foreground">
                Permissions and app blocking run in the Android and iPhone apps. On the web you can still choose which apps
                to block.
              </p>
            ) : null}
          </section>

          <div className="flex items-center justify-between rounded-xl border border-border bg-card px-3 py-2.5">
            <div className="min-w-0 flex-1 pr-3">
              <p className="text-body font-medium text-foreground">Block distracting apps during focus</p>
              <p className="text-caption text-muted-foreground">Runs only while a focus session is active.</p>
            </div>
            <button
              type="button"
              role="switch"
              aria-label="Block distracting apps during focus"
              aria-checked={blocking?.enabled ?? false}
              onClick={() => saveSettings.mutate({ blocking: { enabled: !(blocking?.enabled ?? false) } })}
              className="flex h-12 w-14 shrink-0 items-center justify-center"
            >
              <span
                className={cn(
                  'flex h-7 w-12 items-center rounded-full p-0.5 transition-colors',
                  blocking?.enabled ? 'justify-end bg-primary' : 'justify-start bg-secondary',
                )}
              >
                <span className="size-6 rounded-full bg-card shadow-sm" />
              </span>
            </button>
          </div>

          <div className="flex flex-col gap-2">
            <p className="text-caption font-medium text-muted-foreground">Mode</p>
            <Segmented
              options={[
                { value: 'block', label: 'Block selected apps' },
                { value: 'allow', label: 'Allow only selected apps' },
              ]}
              value={blocking?.mode ?? 'block'}
              onChange={(mode) => saveSettings.mutate({ blocking: { mode } })}
              ariaLabel="Blocking mode"
              className="w-full justify-between"
            />
            <p className="text-caption text-muted-foreground">
              {blocking?.mode === 'allow'
                ? isIOS
                  ? 'Every other app is shielded during focus. Superfocus and system apps stay available; categories and websites are ignored in allow mode.'
                  : 'Every other app is blocked during focus. System apps, the launcher, permission dialogs and Superfocus stay available.'
                : isIOS
                  ? 'Selected apps are shielded during focus. Everything else stays available.'
                  : 'Selected apps show a blocking screen during focus. Everything else stays available.'}
            </p>
          </div>

          {isIOS ? (
            <section aria-label="Apps to block" className="flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <h2 className="text-body font-semibold text-foreground">
                  {blocking?.mode === 'allow' ? 'Allowed apps' : 'Apps to block'}
                </h2>
                <span data-testid="screen-time-summary" className="text-caption text-muted-foreground">
                  {selectionLabel(selection)}
                </span>
              </div>
              <div className="flex flex-col gap-2 rounded-xl border border-border bg-card p-3">
                <p className="text-caption text-muted-foreground">
                  {!status.screenTimeAvailable
                    ? "Screen Time blocking needs Apple's Family Controls entitlement. This build doesn't include it, so app blocking is unavailable."
                    : !status.screenTime
                      ? "Allow Screen Time access first, then choose apps in Apple's picker."
                      : blocking?.mode === 'allow'
                        ? "Choose the apps to allow in Apple's Screen Time picker. Superfocus only stores opaque tokens and never sees your usage."
                        : "Choose apps, categories or websites in Apple's Screen Time picker. Superfocus only stores opaque tokens and never sees your usage."}
                </p>
                <button
                  type="button"
                  disabled={!status.screenTimeAvailable || selectionBusy}
                  onClick={chooseApps}
                  className="h-12 w-full rounded-full bg-primary px-3 text-body font-medium text-primary-foreground disabled:opacity-40"
                >
                  {selectionBusy ? 'Opening picker…' : 'Choose apps with Screen Time'}
                </button>
                {hasSelection ? (
                  <button
                    type="button"
                    onClick={() => void clearSelection()}
                    className="h-12 w-full rounded-full border border-border bg-card px-3 text-caption font-medium text-foreground"
                  >
                    Clear selection
                  </button>
                ) : null}
              </div>
            </section>
          ) : (
            <section aria-label="Apps to block" className="flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <h2 className="text-body font-semibold text-foreground">
                  {blocking?.mode === 'allow' ? 'Allowed apps' : 'Apps to block'}
                </h2>
                <span className="text-caption text-muted-foreground">{selected.size} selected</span>
              </div>
              <div className="flex items-center gap-2 rounded-full border border-border bg-card px-3">
                <Search className="size-4 text-muted-foreground" aria-hidden="true" />
                <input
                  aria-label="Search apps"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Search apps…"
                  className="h-9 min-w-0 flex-1 bg-transparent text-body text-foreground outline-none placeholder:text-muted-foreground"
                />
              </div>
              {loadingApps ? (
                <p className="py-4 text-center text-caption text-muted-foreground">Loading apps…</p>
              ) : filteredApps.length === 0 ? (
                <p className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-caption text-muted-foreground">
                  {apps.length === 0
                    ? 'Installed apps are listed in the Android app.'
                    : 'No apps match that search.'}
                </p>
              ) : (
                <ul aria-label="Installed apps" className="flex flex-col gap-2">
                  {filteredApps.map((app) => {
                    const checked = selected.has(app.packageName);
                    return (
                      <li key={app.packageName}>
                        <button
                          type="button"
                          role="checkbox"
                          aria-checked={checked}
                          aria-label={app.label}
                          onClick={() => toggleApp(app)}
                          className={cn(
                            'flex w-full items-center gap-2.5 rounded-xl border p-2.5 text-left transition-colors',
                            checked ? 'border-primary bg-selected' : 'border-border bg-card',
                          )}
                        >
                          {app.icon ? (
                            <img src={app.icon} alt="" className="size-8 rounded-lg" />
                          ) : (
                            <span className="flex size-8 items-center justify-center rounded-lg bg-secondary text-caption font-semibold text-foreground">
                              {app.label.slice(0, 1).toUpperCase()}
                            </span>
                          )}
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-body text-foreground">{app.label}</span>
                            <span className="block truncate text-caption text-muted-foreground">{app.packageName}</span>
                          </span>
                          <span
                            className={cn(
                              'flex size-5 shrink-0 items-center justify-center rounded-md border text-micro',
                              checked ? 'border-primary bg-primary text-primary-foreground' : 'border-border-strong text-transparent',
                            )}
                          >
                            ✓
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          )}

          <p className="text-caption text-muted-foreground">
            {isIOS
              ? "Superfocus uses Apple's Screen Time to shield the apps you choose only while a focus session is active. It does not read your usage or screen content."
              : 'The Accessibility Service only checks which app is in the foreground during a focus session and shows the blocking screen over apps you selected. It does not read screen content or track activity outside Superfocus.'}
          </p>
        </div>
      </div>

      <Sheet
        open={disclosure === 'accessibility'}
        onClose={() => setDisclosure(null)}
        title="Before you enable Accessibility"
        testId="accessibility-disclosure"
      >
        <div className="flex flex-col gap-3 p-4 pb-6">
          <p className="text-body text-foreground">
            Superfocus uses Android&apos;s Accessibility Service only while a focus session is active. It checks which app is
            in the foreground and shows the blocking screen over apps you chose to block.
          </p>
          <ul className="flex list-disc flex-col gap-1 pl-5 text-body text-muted-foreground">
            <li>It does not read screen content, collect text or track activity outside focus sessions.</li>
            <li>It does not change other apps or settings.</li>
            <li>You can turn it off anytime in Android Settings → Accessibility.</li>
          </ul>
          <p className="text-caption text-muted-foreground">
            This is the same disclosure shown in the app listing. Blocking only works while the service is enabled.
          </p>
          <button
            type="button"
            onClick={() => {
              setDisclosure(null);
              void native.openSettings('accessibility');
            }}
            className="h-12 rounded-full bg-primary text-body font-medium text-primary-foreground"
          >
            Open Accessibility settings
          </button>
          <button
            type="button"
            onClick={() => setDisclosure(null)}
            className="h-12 rounded-full border border-border bg-card text-body font-medium text-foreground"
          >
            Not now
          </button>
        </div>
      </Sheet>

      <Sheet
        open={disclosure === 'overlay'}
        onClose={() => setDisclosure(null)}
        title="Before you allow display over other apps"
        testId="overlay-disclosure"
      >
        <div className="flex flex-col gap-3 p-4 pb-6">
          <p className="text-body text-foreground">
            Superfocus shows a full-screen blocking screen over apps you choose while a focus session is active. It does not
            read or change other apps.
          </p>
          <ul className="flex list-disc flex-col gap-1 pl-5 text-body text-muted-foreground">
            <li>The blocking screen appears only during focus and only over apps you selected.</li>
            <li>Pause or end focus from the blocking screen at any time.</li>
            <li>You can turn this permission off anytime in Android Settings.</li>
          </ul>
          <button
            type="button"
            onClick={() => {
              setDisclosure(null);
              void native.openSettings('overlay');
            }}
            className="h-12 rounded-full bg-primary text-body font-medium text-primary-foreground"
          >
            Open display settings
          </button>
          <button
            type="button"
            onClick={() => setDisclosure(null)}
            className="h-12 rounded-full border border-border bg-card text-body font-medium text-foreground"
          >
            Not now
          </button>
        </div>
      </Sheet>

      <Sheet
        open={disclosure === 'screenTime'}
        onClose={() => setDisclosure(null)}
        title="Before you allow Screen Time access"
        testId="screen-time-disclosure"
      >
        <div className="flex flex-col gap-3 p-4 pb-6">
          <p className="text-body text-foreground">
            Superfocus uses Apple&apos;s Screen Time (Family Controls) to shield apps you choose only while a focus session is
            active.
          </p>
          <ul className="flex list-disc flex-col gap-1 pl-5 text-body text-muted-foreground">
            <li>You pick apps, categories or websites in Apple&apos;s Screen Time picker.</li>
            <li>Superfocus stores opaque tokens and never sees your usage or screen content.</li>
            <li>Shields lift as soon as you pause or end focus, and you can revoke access anytime in iOS Settings.</li>
          </ul>
          <button
            type="button"
            onClick={() => {
              setDisclosure(null);
              void requestScreenTime(true);
            }}
            className="h-12 rounded-full bg-primary text-body font-medium text-primary-foreground"
          >
            Continue
          </button>
          <button
            type="button"
            onClick={() => setDisclosure(null)}
            className="h-12 rounded-full border border-border bg-card text-body font-medium text-foreground"
          >
            Not now
          </button>
        </div>
      </Sheet>
    </section>
  );
}
