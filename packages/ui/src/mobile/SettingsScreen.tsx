import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Bell, ChevronLeft, ChevronRight, Download, HelpCircle, Monitor, Moon, Shield, Smartphone, Sun, Upload } from 'lucide-react';
import { toast } from 'sonner';
import { exportAllData, importAllData, saveProfileSettings, serializeDataExport } from '@superfocus/core';
import { useLocalStore } from '../data/LocalStoreContext';
import { useAppSettings, useMobileSettings, useSaveMobileSettings } from '../data/queries';
import { exportTimestamp, readFileText } from '../lib/exportFile';
import { cn } from '../lib/cn';
import { useUiStore } from '../state/uiStore';
import { HelpSheet } from './HelpSheet';
import { Sheet } from './ui';
import { useNativeStatus } from './useMobileNative';

const LEADS: readonly { value: number; label: string }[] = [
  { value: 0, label: 'At start time' },
  { value: 60, label: '1 minute before' },
  { value: 120, label: '2 minutes before' },
  { value: 300, label: '5 minutes before' },
  { value: 600, label: '10 minutes before' },
];

function formatMinutesInput(minutes: number): string {
  const total = ((Math.round(minutes) % 1440) + 1440) % 1440;
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

function parseMinutesInput(value: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const mins = Number(match[2]);
  if (hours < 0 || hours > 23 || mins < 0 || mins > 59) return null;
  return hours * 60 + mins;
}

function selectionSummary(selection: { apps: number; categories: number; webDomains: number } | undefined): string {
  if (!selection) return 'no apps chosen';
  const parts: string[] = [];
  if (selection.apps > 0) parts.push(`${selection.apps} ${selection.apps === 1 ? 'app' : 'apps'}`);
  if (selection.categories > 0) parts.push(`${selection.categories} ${selection.categories === 1 ? 'category' : 'categories'}`);
  if (selection.webDomains > 0) parts.push(`${selection.webDomains} ${selection.webDomains === 1 ? 'website' : 'websites'}`);
  return parts.length > 0 ? parts.join(' · ') : 'no apps chosen';
}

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
  const [helpOpen, setHelpOpen] = useState(false);
  const [pendingImport, setPendingImport] = useState<{ file: File; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [appInfo, setAppInfo] = useState<{ versionName: string; versionCode: number } | null>(null);
  const importInputRef = useRef<HTMLInputElement>(null);
  const blocking = mobileSettings?.blocking;
  const notifications = mobileSettings?.notifications;
  const widgets = mobileSettings?.widgets;
  const quietHours = notifications?.quietHours ?? { enabled: false, startMinutes: 1320, endMinutes: 420 };
  const isIOS = native.platform === 'ios';
  const remindersEnabled = (notifications?.enabled ?? true) && status.notifications;


  useEffect(() => {
    setName(appSettings?.profile.displayName ?? 'Friend');
  }, [appSettings?.profile.displayName]);

  useEffect(() => {
    let cancelled = false;
    void native
      .getAppInfo()
      .then((info) => {
        if (!cancelled) setAppInfo(info);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [native]);

  const saveName = async () => {
    const next = name.trim() || 'Friend';
    if (next === (appSettings?.profile.displayName ?? 'Friend')) return;
    await saveProfileSettings(store, { displayName: next });
    await queryClient.invalidateQueries();
    toast('Profile saved');
  };

  const enableNotifications = async () => {
    const next = await native.requestPermissions({ notifications: true });
    await refresh();
    saveMobile.mutate({ notifications: { enabled: next.notifications } });
    if (!next.notifications) toast('Notifications are off in system settings. You can allow them here anytime.');
  };

  const toggleReportNotifications = async () => {
    const next = !(notifications?.reportNotifications ?? false);
    if (next && !status.notifications) {
      const permission = await native.requestPermissions({ notifications: true });
      await refresh();
      if (!permission.notifications) {
        toast('Notifications are off in system settings. You can allow them here anytime.');
        return;
      }
      saveMobile.mutate({ notifications: { enabled: true, reportNotifications: true } });
      return;
    }
    saveMobile.mutate({ notifications: { reportNotifications: next } });
  };

  const toggleReminders = async () => {
    const next = !remindersEnabled;
    if (next && !status.notifications) {
      await enableNotifications();
      return;
    }
    saveMobile.mutate({ notifications: { enabled: next } });
  };

  const exportData = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const data = await exportAllData(store, new Date());
      const fileName = `superfocus-data-${exportTimestamp()}.json`;
      const path = await native.saveExportFile(fileName, serializeDataExport(data));
      toast(`Exported your data to ${path}`);
    } catch (error) {
      toast(error instanceof Error ? error.message : "Couldn't export your data.");
    } finally {
      setBusy(false);
    }
  };

  const importData = async (file: File | null) => {
    if (!file) return;
    try {
      const text = await readFileText(file);
      setPendingImport({ file, text });
    } catch (error) {
      toast(error instanceof Error ? error.message : "Couldn't import that file.");
    } finally {
      if (importInputRef.current) importInputRef.current.value = '';
    }
  };

  const confirmImport = async () => {
    if (!pendingImport || busy) return;
    const { file, text } = pendingImport;
    setBusy(true);
    try {
      const result = await importAllData(store, text);
      await queryClient.invalidateQueries();
      setPendingImport(null);
      toast(`Imported ${result.total} ${result.total === 1 ? 'item' : 'items'} from ${file.name}`);
    } catch (error) {
      toast(error instanceof Error ? error.message : "Couldn't import that file.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-label="Settings" className="flex h-full min-h-0 flex-1 flex-col bg-card">
      <header className="flex min-h-12 shrink-0 items-center justify-between gap-2 px-4">
        <button
          type="button"
          aria-label="Close settings"
          onClick={onClose}
          className="flex size-12 items-center justify-center rounded-full bg-secondary text-foreground"
        >
          <ChevronLeft className="size-5" aria-hidden="true" />
        </button>
        <h1 className="text-body font-semibold text-foreground">Settings</h1>
        <span className="w-12" />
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
                className="h-12 rounded-xl border border-border bg-card px-3 text-body text-foreground outline-none"
              />
            </label>
          </section>

          <section aria-label="Appearance" className="rounded-xl border border-border bg-surface-1 p-3">
            <p className="text-caption font-medium text-muted-foreground">Appearance</p>
            <div className="mt-2 grid grid-cols-3 gap-2">
              <button
                type="button"
                aria-pressed={theme === 'light'}
                onClick={() => setTheme('light')}
                className={cn(
                  'inline-flex h-12 items-center justify-center gap-1.5 rounded-full border text-caption font-medium',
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
                  'inline-flex h-12 items-center justify-center gap-1.5 rounded-full border text-caption font-medium',
                  theme === 'dark' ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-card text-foreground',
                )}
              >
                <Moon className="size-4" aria-hidden="true" />
                Dark
              </button>
              <button
                type="button"
                aria-pressed={theme === 'system'}
                onClick={() => setTheme('system')}
                className={cn(
                  'inline-flex h-12 items-center justify-center gap-1.5 rounded-full border text-caption font-medium',
                  theme === 'system' ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-card text-foreground',
                )}
              >
                <Monitor className="size-4" aria-hidden="true" />
                System
              </button>
            </div>
            <p className="mt-2 text-caption text-muted-foreground">
              System follows your phone&apos;s light or dark appearance, including widgets and the blocking screen.
            </p>
          </section>

          <button
            type="button"
            onClick={onOpenBlocking}
            className="flex items-center gap-3 rounded-xl border border-border bg-card p-3 text-left"
          >
            <span className="flex size-12 items-center justify-center rounded-full bg-secondary text-foreground">
              <Shield className="size-4" aria-hidden="true" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-body font-medium text-foreground">App blocking</span>
              <span className="block text-caption text-muted-foreground">
                {blocking?.enabled
                  ? isIOS
                    ? `On · ${selectionSummary(blocking.selection)} · ${blocking.mode === 'allow' ? 'allow list' : 'block list'}`
                    : `On · ${blocking.apps.length} ${blocking.apps.length === 1 ? 'app' : 'apps'} · ${blocking.mode === 'allow' ? 'allow list' : 'block list'}`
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
            <p className="mt-2 text-caption text-muted-foreground">
              We send one reminder before each block you schedule, with its title and start time. Optional — the app works
              without notifications, and you can turn reminders off anytime.
            </p>
            <div className="mt-2 flex min-h-12 items-center justify-between gap-2 rounded-lg border border-border-subtle bg-card px-3 py-2">
              <span className="text-body text-foreground">Pre-block reminders</span>
              <button
                type="button"
                role="switch"
                aria-label="Pre-block reminders"
                aria-checked={remindersEnabled}
                onClick={() => void toggleReminders()}
                className="flex h-12 w-14 shrink-0 items-center justify-center"
              >
                <span
                  className={cn(
                    'flex h-7 w-12 items-center rounded-full p-0.5 transition-colors',
                    remindersEnabled ? 'justify-end bg-primary' : 'justify-start bg-secondary',
                  )}
                >
                  <span className="size-6 rounded-full bg-card shadow-sm" />
                </span>
              </button>
            </div>
            <label className="mt-2 flex min-h-12 items-center justify-between gap-2 rounded-lg border border-border-subtle bg-card px-3 py-2 text-body text-foreground">
              Remind me before a block
              <select
                aria-label="Reminder lead time"
                value={notifications?.leadSeconds ?? 120}
                onChange={(event) => saveMobile.mutate({ notifications: { leadSeconds: Number(event.target.value) } })}
                className="h-12 rounded-lg border border-border bg-card px-2 text-caption text-foreground"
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
                className="mt-2 h-12 w-full rounded-full border border-border bg-card text-caption font-medium text-foreground"
              >
                Allow notifications
              </button>
            ) : null}
            <div className="mt-2 flex min-h-12 items-center justify-between gap-2 rounded-lg border border-border-subtle bg-card px-3 py-2">
              <span className="min-w-0 flex-1 text-body text-foreground">Quiet hours</span>
              <button
                type="button"
                role="switch"
                aria-label="Quiet hours"
                aria-checked={quietHours.enabled}
                onClick={() => saveMobile.mutate({ notifications: { quietHours: { enabled: !quietHours.enabled } } })}
                className="flex h-12 w-14 shrink-0 items-center justify-center"
              >
                <span
                  className={cn(
                    'flex h-7 w-12 items-center rounded-full p-0.5 transition-colors',
                    quietHours.enabled ? 'justify-end bg-primary' : 'justify-start bg-secondary',
                  )}
                >
                  <span className="size-6 rounded-full bg-card shadow-sm" />
                </span>
              </button>
            </div>
            {quietHours.enabled ? (
              <div className="mt-2 grid grid-cols-2 gap-2">
                <label className="flex min-h-12 flex-col justify-center gap-0.5 rounded-lg border border-border-subtle bg-card px-3 py-1.5 text-caption text-muted-foreground">
                  Quiet from
                  <input
                    type="time"
                    aria-label="Quiet hours start"
                    value={formatMinutesInput(quietHours.startMinutes)}
                    onChange={(event) => {
                      const minutes = parseMinutesInput(event.target.value);
                      if (minutes !== null) {
                        saveMobile.mutate({ notifications: { quietHours: { startMinutes: minutes } } });
                      }
                    }}
                    className="h-9 rounded-lg border border-border bg-card px-2 text-body text-foreground"
                  />
                </label>
                <label className="flex min-h-12 flex-col justify-center gap-0.5 rounded-lg border border-border-subtle bg-card px-3 py-1.5 text-caption text-muted-foreground">
                  Quiet until
                  <input
                    type="time"
                    aria-label="Quiet hours end"
                    value={formatMinutesInput(quietHours.endMinutes)}
                    onChange={(event) => {
                      const minutes = parseMinutesInput(event.target.value);
                      if (minutes !== null) {
                        saveMobile.mutate({ notifications: { quietHours: { endMinutes: minutes } } });
                      }
                    }}
                    className="h-9 rounded-lg border border-border bg-card px-2 text-body text-foreground"
                  />
                </label>
              </div>
            ) : null}
            <p className="mt-1 text-caption text-muted-foreground">
              Reminders that would arrive during quiet hours are skipped.
            </p>
            <div className="mt-2 flex min-h-12 items-center justify-between gap-2 rounded-lg border border-border-subtle bg-card px-3 py-2">
              <span className="min-w-0 flex-1">
                <span className="block text-body text-foreground">Hide block details in notifications</span>
                <span className="block text-caption text-muted-foreground">
                  Reminders say only that a block is starting, so titles stay off your lock screen.
                </span>
              </span>
              <button
                type="button"
                role="switch"
                aria-label="Hide block details in notifications"
                aria-checked={notifications?.hideDetails ?? true}
                onClick={() => saveMobile.mutate({ notifications: { hideDetails: !(notifications?.hideDetails ?? true) } })}
                className="flex h-12 w-14 shrink-0 items-center justify-center"
              >
                <span
                  className={cn(
                    'flex h-7 w-12 items-center rounded-full p-0.5 transition-colors',
                    (notifications?.hideDetails ?? true) ? 'justify-end bg-primary' : 'justify-start bg-secondary',
                  )}
                >
                  <span className="size-6 rounded-full bg-card shadow-sm" />
                </span>
              </button>
            </div>
            <div className="mt-2 flex min-h-12 items-center justify-between gap-2 rounded-lg border border-border-subtle bg-card px-3 py-2">
              <span className="min-w-0 flex-1">
                <span className="block text-body text-foreground">Report notifications</span>
                <span className="block text-caption text-muted-foreground">
                  Get notified when a weekly, season, meeting or writing report is ready.
                </span>
              </span>
              <button
                type="button"
                role="switch"
                aria-label="Report notifications"
                aria-checked={notifications?.reportNotifications ?? false}
                onClick={() => void toggleReportNotifications()}
                className="flex h-12 w-14 shrink-0 items-center justify-center"
              >
                <span
                  className={cn(
                    'flex h-7 w-12 items-center rounded-full p-0.5 transition-colors',
                    (notifications?.reportNotifications ?? false) ? 'justify-end bg-primary' : 'justify-start bg-secondary',
                  )}
                >
                  <span className="size-6 rounded-full bg-card shadow-sm" />
                </span>
              </button>
            </div>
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
                className="ml-auto flex h-12 w-14 shrink-0 items-center justify-center"
              >
                <span
                  className={cn(
                    'flex h-7 w-12 items-center rounded-full p-0.5 transition-colors',
                    (widgets?.enabled ?? true) ? 'justify-end bg-primary' : 'justify-start bg-secondary',
                  )}
                >
                  <span className="size-6 rounded-full bg-card shadow-sm" />
                </span>
              </button>
            </div>
            <p className="mt-2 text-caption text-muted-foreground">
              {isIOS
                ? 'Schedule, Progress today, Habit, Habit grid and Quick actions widgets are available from your iPhone or iPad home screen. They update when your data changes and refresh the next block on the home screen.'
                : 'Schedule, Progress today, Habit and Habit grid widgets are available from your Android home screen. They update when your data changes and refresh the next block on the home screen.'}
            </p>
          </section>

          <section aria-label="Data" className="rounded-xl border border-border bg-surface-1 p-3">
            <div className="flex items-center gap-2">
              <Download className="size-4 text-foreground" aria-hidden="true" />
              <h2 className="text-body font-semibold text-foreground">Data & backup</h2>
            </div>
            <p className="mt-2 text-caption text-muted-foreground">
              Your data lives only on this device. Export a JSON backup before switching phones or uninstalling; import it to
              restore everything.
            </p>
            <div className="mt-3 flex flex-col gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void exportData()}
                className="inline-flex h-12 items-center justify-center gap-2 rounded-full border border-border bg-card text-body font-medium text-foreground disabled:opacity-40"
              >
                <Download className="size-4" aria-hidden="true" />
                Export JSON
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => importInputRef.current?.click()}
                className="inline-flex h-12 items-center justify-center gap-2 rounded-full border border-border bg-card text-body font-medium text-foreground disabled:opacity-40"
              >
                <Upload className="size-4" aria-hidden="true" />
                Import JSON
              </button>
              <input
                ref={importInputRef}
                type="file"
                accept="application/json,.json"
                aria-label="Import data file"
                className="hidden"
                onChange={(event) => void importData(event.target.files?.[0] ?? null)}
              />
            </div>
          </section>

          <section aria-label="Help" className="rounded-xl border border-border bg-surface-1 p-3">
            <button
              type="button"
              onClick={() => setHelpOpen(true)}
              className="flex w-full items-center gap-3 text-left"
            >
              <span className="flex size-12 items-center justify-center rounded-full bg-secondary text-foreground">
                <HelpCircle className="size-4" aria-hidden="true" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-body font-medium text-foreground">Help & walkthrough</span>
                <span className="block text-caption text-muted-foreground">Quick capture, blocking setup, widgets and backup</span>
              </span>
              <ChevronRight className="size-4 text-muted-foreground" aria-hidden="true" />
            </button>
          </section>

          <section aria-label="About" className="rounded-xl border border-border bg-surface-1 p-3">
            <h2 className="text-body font-semibold text-foreground">About</h2>
            <p className="mt-1 text-caption text-muted-foreground">
              Superfocus Clone · local-first {isIOS ? 'iPhone and iPad' : 'Android'} companion. No account, no servers, no
              analytics; your data stays on this device. Season planning, coaching kickoff, calendar connections and website
              blocking stay on desktop/web.
            </p>
            {appInfo ? (
              <p className="mt-1 text-caption text-muted-foreground">
                Version {appInfo.versionName || 'unknown'} ({appInfo.versionCode})
              </p>
            ) : null}
            <a
              href="https://github.com/jerrison/hyperfocus/blob/main/apps/mobile/README.md#privacy-and-data"
              target="_blank"
              rel="noreferrer"
              className="mt-2 inline-flex min-h-12 items-center text-caption font-medium text-foreground underline"
            >
              Privacy and data notes
            </a>
          </section>
        </div>
      </div>

      <HelpSheet open={helpOpen} onClose={() => setHelpOpen(false)} />

      <Sheet
        open={pendingImport !== null}
        onClose={() => setPendingImport(null)}
        title="Replace all data?"
        testId="import-confirm-sheet"
      >
        <div className="flex flex-col gap-3 p-4 pb-6">
          <p className="text-body text-foreground">
            Importing “{pendingImport?.file.name}” replaces everything currently in this app. Export a backup first if you
            are unsure.
          </p>
          <button
            type="button"
            disabled={busy}
            onClick={() => void confirmImport()}
            className="h-12 rounded-full bg-primary text-body font-medium text-primary-foreground disabled:opacity-40"
          >
            Import and replace
          </button>
          <button
            type="button"
            onClick={() => setPendingImport(null)}
            className="h-12 rounded-full border border-border bg-card text-body font-medium text-foreground"
          >
            Cancel
          </button>
        </div>
      </Sheet>
    </section>
  );
}
