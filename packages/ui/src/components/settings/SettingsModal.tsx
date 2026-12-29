import { useEffect, useRef, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { useQueryClient } from '@tanstack/react-query';
import {
  BookOpen,
  Download,
  Gauge,
  HelpCircle,
  Laptop,
  MessageSquare,
  Scale,
  Settings,
  Shield,
  Sparkles,
  Target,
  Upload,
  UserPlus,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  activeSeason,
  defaultCalendarSettings,
  exportAllData,
  importAllData,
  serializeDataExport,
  startFresh,
  type AppSettings,
  type CalendarSettings,
  type Season,
} from '@superfocus/core';
import { useLocalStore } from '../../data/LocalStoreContext';
import {
  queryKeys,
  useAppSettings,
  useCalendarSettings,
  useFocusSettings,
  useSaveAppSettings,
  useSaveCalendarSettings,
  useSaveFocusSettings,
  useSeasons,
} from '../../data/queries';
import { useAppEnvironment } from '../../environment';
import { cn } from '../../lib/cn';
import { exportTimestamp, readFileText, saveExportFile } from '../../lib/exportFile';
import { formatDateRange } from '../../lib/format';
import { useUiStore, type SettingsTab } from '../../state/uiStore';
import { Modal } from '../ui/Modal';
import { BlockingSettingsTab } from './BlockingSettingsTab';
import { BudgetSettingsTab } from './BudgetSettingsTab';
import { CoachSettingsTab } from './CoachSettingsTab';
import { DesktopSettingsTab } from './DesktopSettingsTab';
import { ImportTasksTab } from './ImportTasksTab';
import { JournalSettingsTab } from './JournalSettingsTab';
import { TopThingSettingsTab } from './TopThingSettingsTab';

const TIMEZONES = [
  'America/Los_Angeles',
  'America/Denver',
  'America/Chicago',
  'America/New_York',
  'Europe/London',
  'Europe/Paris',
  'Europe/Berlin',
  'Asia/Tokyo',
  'Asia/Singapore',
  'Australia/Sydney',
  'UTC',
] as const;

function initials(name: string): string {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() ?? '')
      .join('') || 'F'
  );
}

function minutesToTimeInput(minutes: number): string {
  const total = ((Math.round(minutes) % 1440) + 1440) % 1440;
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

function timeInputToMinutes(value: string): number {
  const [hours, minutes] = value.split(':').map(Number);
  return Math.max(0, Math.min(1439, (hours ?? 0) * 60 + (minutes ?? 0)));
}

function localTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

function SettingsCard({ title, children }: { title?: string; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-border bg-card">
      {title ? <h3 className="border-b border-border-subtle px-4 py-2.5 text-body font-medium text-foreground">{title}</h3> : null}
      <div className="divide-y divide-border-subtle">{children}</div>
    </section>
  );
}

function SettingsRow({
  label,
  description,
  children,
}: {
  label: string;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-4 px-4 py-3">
      <div className="min-w-0">
        <p className="text-body text-foreground">{label}</p>
        {description ? <p className="mt-0.5 text-caption text-muted-foreground">{description}</p> : null}
      </div>
      <div className="flex shrink-0 items-center gap-2">{children}</div>
    </div>
  );
}

function Switch({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-label={label}
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={cn('relative h-5 w-9 shrink-0 rounded-full transition-colors', checked ? 'bg-primary' : 'bg-muted')}
    >
      <span
        className={cn(
          'block size-4 rounded-full bg-card shadow-sm transition-transform',
          checked ? 'translate-x-[18px]' : 'translate-x-0.5',
        )}
      />
    </button>
  );
}

function GeneralTab() {
  const store = useLocalStore();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { bridge } = useAppEnvironment();
  const appSettings = useAppSettings().data;
  const saveAppSettingsMutation = useSaveAppSettings();
  const calendarSettings = useCalendarSettings().data ?? defaultCalendarSettings;
  const saveCalendarSettings = useSaveCalendarSettings();
  const focusSettings = useFocusSettings().data;
  const saveFocusSettings = useSaveFocusSettings();
  const seasons = useSeasons().data ?? [];
  const active = activeSeason(seasons);

  const showCompletedGoals = useUiStore((state) => state.showCompletedGoals);
  const toggleShowCompletedGoals = useUiStore((state) => state.toggleShowCompletedGoals);
  const showArchivedGoals = useUiStore((state) => state.showArchivedGoals);
  const toggleShowArchivedGoals = useUiStore((state) => state.toggleShowArchivedGoals);
  const closeSettings = useUiStore((state) => state.closeSettings);
  const openSeasonFlow = useUiStore((state) => state.openSeasonFlow);

  const [displayName, setDisplayName] = useState(appSettings?.profile.displayName ?? 'Friend');
  const [email, setEmail] = useState(appSettings?.profile.email ?? '');
  const [confirmFresh, setConfirmFresh] = useState(false);
  const [confirmDeleteProfile, setConfirmDeleteProfile] = useState(false);
  const [pendingImport, setPendingImport] = useState<{ file: File; text: string } | null>(null);
  const [manifestoOpen, setManifestoOpen] = useState(false);
  const [manifestoText, setManifestoText] = useState(active?.manifesto ?? '');
  const [signerName, setSignerName] = useState(active?.manifestoSignerName ?? appSettings?.profile.displayName ?? '');
  const importInputRef = useRef<HTMLInputElement>(null);

  const savedDisplayName = appSettings?.profile.displayName;
  const savedEmail = appSettings?.profile.email;

  useEffect(() => {
    if (savedDisplayName === undefined) return;
    setDisplayName(savedDisplayName);
    setEmail(savedEmail ?? '');
  }, [savedDisplayName, savedEmail]);

  useEffect(() => {
    if (!active) return;
    setManifestoText(active.manifesto ?? '');
    setSignerName(active.manifestoSignerName ?? appSettings?.profile.displayName ?? '');
  }, [active, appSettings?.profile.displayName]);

  if (!appSettings) return null;

  const updateCalendar = (patch: Partial<CalendarSettings>) => {
    const current = queryClient.getQueryData<CalendarSettings>(queryKeys.settings) ?? calendarSettings;
    saveCalendarSettings.mutate({ ...current, ...patch });
  };

  const updateApp = (
    patch:
      | Partial<Omit<AppSettings, 'id'>>
      | ((current: AppSettings) => Partial<Omit<AppSettings, 'id'>>),
  ) => {
    const current = queryClient.getQueryData<AppSettings>(queryKeys.appSettings) ?? appSettings;
    const resolved = typeof patch === 'function' ? patch(current) : patch;
    const next: AppSettings = { ...current, ...resolved, id: 'app' };
    queryClient.setQueryData(queryKeys.appSettings, next);
    saveAppSettingsMutation.mutate(next);
  };

  const saveProfile = async () => {
    const name = displayName.trim() || 'Friend';
    const current = queryClient.getQueryData<AppSettings>(queryKeys.appSettings) ?? appSettings;
    const next: AppSettings = { ...current, profile: { displayName: name, email: email.trim() }, id: 'app' };
    queryClient.setQueryData(queryKeys.appSettings, next);
    try {
      await saveAppSettingsMutation.mutateAsync(next);
      toast('Profile saved');
    } catch {
      toast("Couldn't save your profile.");
    }
  };

  const saveManifesto = async () => {
    if (!active) return;
    const text = manifestoText.trim();
    if (!text) return;
    const updated: Season = {
      ...active,
      manifesto: text,
      manifestoSignerName: signerName.trim() || appSettings.profile.displayName || 'Friend',
      manifestoSignedAt: new Date().toISOString(),
    };
    await store.seasons.save(updated);
    await queryClient.invalidateQueries({ queryKey: ['seasons'] });
    setManifestoOpen(false);
    toast('Manifesto updated');
  };

  const doStartFresh = async () => {
    if (bridge?.blocking) {
      try {
        await bridge.blocking.removeHosts();
      } catch {
        // The hosts file may not be editable; Start fresh still clears local data.
      }
    }
    await startFresh(store);
    await queryClient.invalidateQueries();
    setConfirmFresh(false);
    closeSettings();
    void navigate({ to: '/' });
    toast('Started fresh — welcome back');
  };

  const deleteLocalProfile = async () => {
    await updateApp({ profile: { displayName: 'Friend', email: '' } });
    setDisplayName('Friend');
    setEmail('');
    setConfirmDeleteProfile(false);
    toast('Local profile cleared');
  };

  const exportData = async () => {
    const data = await exportAllData(store, new Date());
    const path = await saveExportFile(bridge, `superfocus-data-${exportTimestamp()}.json`, serializeDataExport(data));
    toast(`Exported your data to ${path}`);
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
    if (!pendingImport) return;
    const { file, text } = pendingImport;
    setPendingImport(null);
    try {
      const result = await importAllData(store, text);
      await queryClient.invalidateQueries();
      toast(`Imported ${result.total} ${result.total === 1 ? 'item' : 'items'} from ${file.name}`);
    } catch (error) {
      toast(error instanceof Error ? error.message : "Couldn't import that file.");
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h2 className="text-heading-lg font-semibold text-foreground">General settings</h2>
        <div className="mt-2 flex items-center gap-2">
          <span className="flex size-7 items-center justify-center rounded-full bg-muted text-caption font-medium text-foreground">
            {initials(appSettings.profile.displayName)}
          </span>
          <p className="text-body text-foreground">
            {appSettings.profile.displayName}
            {appSettings.profile.email ? <span className="text-muted-foreground"> · {appSettings.profile.email}</span> : null}
          </p>
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <h3 className="text-body font-semibold text-foreground">Your day</h3>
        <SettingsCard>
          <SettingsRow label="Sleep">
            <label className="flex items-center gap-1.5 text-caption text-muted-foreground">
              Go to sleep at
              <input
                type="time"
                aria-label="Go to sleep at"
                value={minutesToTimeInput(calendarSettings.sleepWindDownMinutes)}
                onChange={(event) => {
                  if (event.target.value) updateCalendar({ sleepWindDownMinutes: timeInputToMinutes(event.target.value) });
                }}
                className="h-8 rounded-full border border-border bg-card px-2.5 text-body text-foreground outline-none focus-visible:border-focus"
              />
            </label>
            <span className="text-muted-foreground">–</span>
            <label className="flex items-center gap-1.5 text-caption text-muted-foreground">
              Wake up at
              <input
                type="time"
                aria-label="Wake up at"
                value={minutesToTimeInput(calendarSettings.sleepWakeUpMinutes)}
                onChange={(event) => {
                  if (event.target.value) updateCalendar({ sleepWakeUpMinutes: timeInputToMinutes(event.target.value) });
                }}
                className="h-8 rounded-full border border-border bg-card px-2.5 text-body text-foreground outline-none focus-visible:border-focus"
              />
            </label>
          </SettingsRow>
        </SettingsCard>
      </div>

      <div className="flex flex-col gap-2">
        <h3 className="text-body font-semibold text-foreground">Time</h3>
        <SettingsCard>
          <SettingsRow label="Timezone">
            <select
              aria-label="Timezone"
              value={appSettings.time.timezone}
              onChange={(event) =>
                updateApp((current) => ({ time: { ...current.time, timezone: event.target.value } }))
              }
              className="h-8 rounded-full border border-border bg-card px-3 text-body text-foreground outline-none focus-visible:border-focus"
            >
              <option value="local">{localTimezone()} AUTO</option>
              {TIMEZONES.map((zone) => (
                <option key={zone} value={zone}>
                  {zone}
                </option>
              ))}
            </select>
          </SettingsRow>
          <SettingsRow label="Clock">
            <select
              aria-label="Clock"
              value={calendarSettings.timeFormat}
              onChange={(event) => updateCalendar({ timeFormat: event.target.value as CalendarSettings['timeFormat'] })}
              className="h-8 rounded-full border border-border bg-card px-3 text-body text-foreground outline-none focus-visible:border-focus"
            >
              <option value="24h">24-hour</option>
              <option value="12h">12-hour</option>
            </select>
          </SettingsRow>
          <SettingsRow label="Week starts">
            <select
              aria-label="Week starts"
              value={appSettings.time.weekStartsOn}
              onChange={(event) =>
                updateApp((current) => ({
                  time: { ...current.time, weekStartsOn: event.target.value as 'monday' | 'sunday' },
                }))
              }
              className="h-8 rounded-full border border-border bg-card px-3 text-body text-foreground outline-none focus-visible:border-focus"
            >
              <option value="monday">Monday</option>
              <option value="sunday">Sunday</option>
            </select>
          </SettingsRow>
          <SettingsRow
            label="Calendar imports"
            description="Meetings with other people already complete when they end. This does the same for every import."
          >
            <Switch
              label="Calendar imports"
              checked={appSettings.time.treatAllImportsAsEvents}
              onChange={(checked) =>
                updateApp((current) => ({ time: { ...current.time, treatAllImportsAsEvents: checked } }))
              }
            />
          </SettingsRow>
          <SettingsRow
            label="Assign goals automatically"
            description="New tasks and events get a goal or support area when one clearly fits."
          >
            <Switch
              label="Assign goals automatically"
              checked={appSettings.time.autoAssignGoals}
              onChange={(checked) =>
                updateApp((current) => ({ time: { ...current.time, autoAssignGoals: checked } }))
              }
            />
          </SettingsRow>
        </SettingsCard>
      </div>

      <div className="flex flex-col gap-2">
        <h3 className="text-body font-semibold text-foreground">Focus</h3>
        <SettingsCard>
          <SettingsRow label="Update block times after focus" description="Blocks move to the time you actually focused.">
            <Switch
              label="Update block times after focus"
              checked={focusSettings?.updateBlockTimes ?? true}
              onChange={(checked) => {
                if (!focusSettings) return;
                saveFocusSettings.mutate({ ...focusSettings, updateBlockTimes: checked });
              }}
            />
          </SettingsRow>
        </SettingsCard>
      </div>

      <div className="flex flex-col gap-2">
        <h3 className="text-body font-semibold text-foreground">Sidebar</h3>
        <SettingsCard>
          <SettingsRow label="Tasks shortcut" description="Show the Tasks shortcut in the left sidebar.">
            <Switch
              label="Tasks shortcut"
              checked={appSettings.sidebarTasksShortcut}
              onChange={(checked) => updateApp({ sidebarTasksShortcut: checked })}
            />
          </SettingsRow>
        </SettingsCard>
      </div>

      <div className="flex flex-col gap-2">
        <h3 className="text-body font-semibold text-foreground">Goals</h3>
        <SettingsCard>
          <SettingsRow label="Show completed goals" description="Completed goals stay visible so you can reopen them.">
            <Switch label="Show completed goals" checked={showCompletedGoals} onChange={toggleShowCompletedGoals} />
          </SettingsRow>
          <SettingsRow label="Show archived goals" description="Archived goals stay visible so you can unarchive them.">
            <Switch label="Show archived goals" checked={showArchivedGoals} onChange={toggleShowArchivedGoals} />
          </SettingsRow>
        </SettingsCard>
      </div>

      <div className="flex flex-col gap-2">
        <h3 className="text-body font-semibold text-foreground">Season</h3>
        <SettingsCard>
          <SettingsRow label="Manifesto" description={active?.manifesto ?? 'No manifesto signed yet.'}>
            {active ? (
              <button
                type="button"
                onClick={() => setManifestoOpen(true)}
                className="h-8 rounded-full border border-border bg-card px-3 text-caption font-medium text-foreground transition-colors hover:bg-hover"
              >
                Edit
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  closeSettings();
                  void navigate({ to: '/season' });
                  openSeasonFlow('plan');
                }}
                className="h-8 rounded-full border border-border bg-card px-3 text-caption font-medium text-foreground transition-colors hover:bg-hover"
              >
                Plan a season
              </button>
            )}
          </SettingsRow>
          <SettingsRow label="Timeline" description={active ? formatDateRange(active.startDate, active.endDate) : 'No active season'}>
            {active ? (
              <button
                type="button"
                onClick={() => {
                  closeSettings();
                  void navigate({ to: '/season' });
                  openSeasonFlow('restart');
                }}
                className="h-8 rounded-full border border-border bg-card px-3 text-caption font-medium text-foreground transition-colors hover:bg-hover"
              >
                Restart season
              </button>
            ) : null}
          </SettingsRow>
        </SettingsCard>
      </div>

      <div className="flex flex-col gap-2">
        <h3 className="text-body font-semibold text-foreground">Account</h3>
        <SettingsCard>
          <div className="flex flex-col gap-3 px-4 py-3">
            <p className="text-caption text-muted-foreground">
              Your account is a local profile stored only on this device. There is no sign-in and nothing is sent anywhere.
            </p>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <label className="flex flex-col gap-1 text-caption text-muted-foreground">
                Display name
                <input
                  aria-label="Display name"
                  value={displayName}
                  onChange={(event) => setDisplayName(event.target.value)}
                  className="h-9 rounded-lg border border-border bg-card px-2.5 text-body text-foreground outline-none focus-visible:border-focus"
                />
              </label>
              <label className="flex flex-col gap-1 text-caption text-muted-foreground">
                Email (local only)
                <input
                  aria-label="Email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder="you@example.com"
                  className="h-9 rounded-lg border border-border bg-card px-2.5 text-body text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-focus"
                />
              </label>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void saveProfile()}
                className="h-8 rounded-full bg-primary px-3.5 text-caption font-medium text-primary-foreground transition-colors hover:bg-primary-hover"
              >
                Save profile
              </button>
              {confirmDeleteProfile ? (
                <span className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void deleteLocalProfile()}
                    className="h-8 rounded-full bg-destructive px-3 text-caption font-medium text-destructive-foreground"
                  >
                    Clear profile
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteProfile(false)}
                    className="h-8 rounded-full border border-border bg-card px-3 text-caption font-medium text-foreground"
                  >
                    Cancel
                  </button>
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmDeleteProfile(true)}
                  className="h-8 rounded-full border border-border bg-card px-3 text-caption font-medium text-destructive-text transition-colors hover:bg-hover"
                >
                  Delete local profile
                </button>
              )}
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
            <div>
              <p className="text-body text-foreground">Start fresh</p>
              <p className="text-caption text-muted-foreground">
                Clears tasks, blocks, goals, journal and coach data on this device and returns to the welcome screen.
              </p>
            </div>
            {confirmFresh ? (
              <span className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void doStartFresh()}
                  className="h-8 rounded-full bg-destructive px-3 text-caption font-medium text-destructive-foreground"
                >
                  Start fresh
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmFresh(false)}
                  className="h-8 rounded-full border border-border bg-card px-3 text-caption font-medium text-foreground"
                >
                  Cancel
                </button>
              </span>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmFresh(true)}
                className="h-8 rounded-full border border-border bg-card px-3 text-caption font-medium text-foreground transition-colors hover:bg-hover"
              >
                Start fresh
              </button>
            )}
          </div>
        </SettingsCard>
      </div>

      <div className="flex flex-col gap-2">
        <h3 className="text-body font-semibold text-foreground">Your data</h3>
        <SettingsCard>
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
            <div>
              <p className="text-body text-foreground">Export data</p>
              <p className="text-caption text-muted-foreground">Download every collection as one JSON file.</p>
            </div>
            <button
              type="button"
              onClick={() => void exportData()}
              className="inline-flex h-8 items-center gap-1.5 rounded-full border border-border bg-card px-3 text-caption font-medium text-foreground transition-colors hover:bg-hover"
            >
              <Download className="size-3.5" aria-hidden="true" />
              Export JSON
            </button>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
            <div>
              <p className="text-body text-foreground">Import data</p>
              <p className="text-caption text-muted-foreground">Importing replaces everything currently in this app.</p>
            </div>
            <button
              type="button"
              onClick={() => importInputRef.current?.click()}
              className="inline-flex h-8 items-center gap-1.5 rounded-full border border-border bg-card px-3 text-caption font-medium text-foreground transition-colors hover:bg-hover"
            >
              <Upload className="size-3.5" aria-hidden="true" />
              Import JSON
            </button>
            <input
              ref={importInputRef}
              type="file"
              aria-label="Import data file"
              accept=".json,application/json"
              className="sr-only"
              onChange={(event) => void importData(event.target.files?.[0] ?? null)}
            />
          </div>
        </SettingsCard>
      </div>

      {pendingImport ? (
        <Modal open onClose={() => setPendingImport(null)} label="Replace all data" className="max-w-md">
          <div className="flex flex-col gap-3">
            <h2 className="text-heading font-semibold text-foreground">Replace all data?</h2>
            <p className="text-body text-muted-foreground">
              Importing “{pendingImport.file.name}” replaces everything currently in this app. Export a backup first if you
              want to keep it.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingImport(null)}
                className="h-8 rounded-full border border-border bg-card px-3.5 text-body font-medium text-foreground transition-colors hover:bg-hover"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void confirmImport()}
                className="h-8 rounded-full bg-primary px-4 text-body font-medium text-primary-foreground transition-colors hover:bg-primary-hover"
              >
                Replace data
              </button>
            </div>
          </div>
        </Modal>
      ) : null}

      {manifestoOpen && active ? (
        <Modal open onClose={() => setManifestoOpen(false)} label="Edit manifesto" className="max-w-lg">
          <div className="flex flex-col gap-3">
            <h2 className="text-heading font-semibold text-foreground">Edit manifesto</h2>
            <textarea
              aria-label="Manifesto"
              value={manifestoText}
              rows={4}
              onChange={(event) => setManifestoText(event.target.value)}
              className="rounded-lg border border-border bg-card px-3 py-2 text-body text-foreground outline-none focus-visible:border-focus"
            />
            <label className="flex flex-col gap-1 text-caption text-muted-foreground">
              Signed by
              <input
                aria-label="Manifesto signer"
                value={signerName}
                onChange={(event) => setSignerName(event.target.value)}
                className="h-9 rounded-lg border border-border bg-card px-2.5 text-body text-foreground outline-none focus-visible:border-focus"
              />
            </label>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setManifestoOpen(false)}
                className="h-8 rounded-full border border-border bg-card px-3.5 text-body font-medium text-foreground transition-colors hover:bg-hover"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!manifestoText.trim()}
                onClick={() => void saveManifesto()}
                className="h-8 rounded-full bg-primary px-4 text-body font-medium text-primary-foreground transition-colors hover:bg-primary-hover disabled:pointer-events-none disabled:opacity-40"
              >
                Save manifesto
              </button>
            </div>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}

function DownloadAppsTab() {
  const { bridge } = useAppEnvironment();
  const apps = [
    { id: 'mac', name: 'Superfocus for Mac', note: 'Unsigned desktop build · tracked in GTD-275', icon: Laptop },
    { id: 'windows', name: 'Superfocus for Windows', note: 'Unsigned desktop build · tracked in GTD-277', icon: Laptop },
    { id: 'iphone', name: 'Superfocus for iPhone', note: 'Companion app · tracked in GTD-276', icon: BookOpen },
    { id: 'android', name: 'Superfocus for Android', note: 'Companion app · tracked in GTD-278', icon: BookOpen },
  ];
  return (
    <div className="flex flex-col gap-5">
      <div>
        <h2 className="text-heading-lg font-semibold text-foreground">Download apps</h2>
        <p className="mt-1 text-body text-muted-foreground">
          Superfocus on every device. Builds are produced by CI and stay unsigned until signing credentials exist.
        </p>
      </div>
      <SettingsCard>
        {apps.map((app) => {
          const IconComponent = app.icon;
          return (
            <div key={app.id} className="flex items-center gap-3 px-4 py-3">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-foreground">
                <IconComponent className="size-4" aria-hidden="true" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-body font-medium text-foreground">{app.name}</p>
                <p className="text-caption text-muted-foreground">{app.note}</p>
              </div>
              <button
                type="button"
                onClick={() =>
                  toast(
                    app.id === 'mac'
                      ? 'macOS builds are tracked in GTD-275.'
                      : app.id === 'windows'
                        ? 'Windows builds are tracked in GTD-277.'
                        : app.id === 'iphone'
                          ? 'The iOS companion lands in GTD-276.'
                          : 'The Android companion lands in GTD-278.',
                  )
                }
                className="h-8 shrink-0 rounded-full border border-border bg-card px-3 text-caption font-medium text-foreground transition-colors hover:bg-hover"
              >
                Build info
              </button>
            </div>
          );
        })}
      </SettingsCard>
      <p className="text-caption text-muted-foreground">
        {bridge ? `Running desktop version ${bridge.platform}` : 'Web build — desktop builds are separate.'}
      </p>
    </div>
  );
}

function ReferFriendTab() {
  const [note, setNote] = useState(
    'I use Superfocus to plan my season and protect focus time. It keeps everything on your own device — no account needed.',
  );
  const copy = async () => {
    if (!navigator.clipboard) {
      toast('Invite note ready — select and copy it.');
      return;
    }
    try {
      await navigator.clipboard.writeText(note);
      toast('Invite note copied');
    } catch {
      toast('Invite note ready — select and copy it.');
    }
  };
  return (
    <div className="flex flex-col gap-5">
      <div>
        <h2 className="text-heading-lg font-semibold text-foreground">Refer a friend</h2>
        <p className="mt-1 text-body text-muted-foreground">
          Share Superfocus with someone who plans their season the same way.
        </p>
      </div>
      <div className="rounded-xl border border-border bg-surface-1 p-4">
        <p className="text-body text-foreground">No referral program in the local-first clone.</p>
        <p className="mt-1 text-caption text-muted-foreground">
          Referrals need a server and an account, and the clone has neither. There is no referral code and no tracking — share
          the app with a friend when builds are ready.
        </p>
      </div>
      <label className="flex flex-col gap-1 text-caption text-muted-foreground">
        Invite note
        <textarea
          aria-label="Invite note"
          value={note}
          rows={3}
          onChange={(event) => setNote(event.target.value)}
          className="rounded-lg border border-border bg-card px-3 py-2 text-body text-foreground outline-none focus-visible:border-focus"
        />
      </label>
      <div>
        <button
          type="button"
          onClick={() => void copy()}
          className="h-8 rounded-full bg-primary px-4 text-body font-medium text-primary-foreground transition-colors hover:bg-primary-hover"
        >
          Copy invite note
        </button>
      </div>
    </div>
  );
}

function LegalTab() {
  const queryClient = useQueryClient();
  const appSettings = useAppSettings().data;
  const saveAppSettingsMutation = useSaveAppSettings();
  const { bridge } = useAppEnvironment();
  const [policyOpen, setPolicyOpen] = useState<'privacy' | 'terms' | null>(null);
  if (!appSettings) return null;
  const updatePrivacy = (patch: Partial<typeof appSettings.privacy>) => {
    const current = queryClient.getQueryData<AppSettings>(queryKeys.appSettings) ?? appSettings;
    const next: AppSettings = { ...current, privacy: { ...current.privacy, ...patch }, id: 'app' };
    queryClient.setQueryData(queryKeys.appSettings, next);
    saveAppSettingsMutation.mutate(next);
  };
  const openExternal = (url: string) => {
    if (bridge?.openExternal) void bridge.openExternal(url);
    else toast('Open superfocus.me in your browser for the hosted policy.');
  };
  return (
    <div className="flex flex-col gap-5">
      <div>
        <h2 className="text-heading-lg font-semibold text-foreground">Legal &amp; privacy</h2>
        <p className="mt-1 text-body text-muted-foreground">What stays on this device.</p>
      </div>
      <SettingsCard>
        <SettingsRow label="Product analytics" description="Off by default. The clone sends no analytics anywhere.">
          <Switch
            label="Product analytics"
            checked={appSettings.privacy.productAnalytics}
            onChange={(checked) => updatePrivacy({ productAnalytics: checked })}
          />
        </SettingsRow>
        <SettingsRow
          label="Usage data and ads"
          description="How you use this app and which of our ads brought you here. Nothing is collected in the clone."
        >
          <Switch
            label="Usage data and ads"
            checked={appSettings.privacy.usageDataAndAds}
            onChange={(checked) => updatePrivacy({ usageDataAndAds: checked })}
          />
        </SettingsRow>
      </SettingsCard>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setPolicyOpen('privacy')}
          className="h-8 rounded-full border border-border bg-card px-3.5 text-body font-medium text-foreground transition-colors hover:bg-hover"
        >
          Privacy policy
        </button>
        <button
          type="button"
          onClick={() => setPolicyOpen('terms')}
          className="h-8 rounded-full border border-border bg-card px-3.5 text-body font-medium text-foreground transition-colors hover:bg-hover"
        >
          Terms of service
        </button>
      </div>
      {policyOpen ? (
        <Modal open onClose={() => setPolicyOpen(null)} label={policyOpen === 'privacy' ? 'Privacy policy' : 'Terms of service'}>
          <div className="flex flex-col gap-3">
            <h2 className="text-heading font-semibold text-foreground">
              {policyOpen === 'privacy' ? 'Privacy policy' : 'Terms of service'}
            </h2>
            <p className="text-body text-muted-foreground">
              {policyOpen === 'privacy'
                ? 'Everything you write stays in the local store on this device. The clone has no account, no server, no analytics and no ads. Your coach runs locally unless you configure your own LLM endpoint, in which case prompts go only to that endpoint.'
                : 'The clone is a private, local-first copy of Superfocus for personal use. There is no subscription, no payment and no hosted service. Data you export is yours to keep and back up.'}
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => openExternal(policyOpen === 'privacy' ? 'https://www.superfocus.me/privacy' : 'https://www.superfocus.me/terms')}
                className="h-8 rounded-full border border-border bg-card px-3.5 text-body font-medium text-foreground transition-colors hover:bg-hover"
              >
                Open superfocus.me
              </button>
              <button
                type="button"
                onClick={() => setPolicyOpen(null)}
                className="h-8 rounded-full bg-primary px-4 text-body font-medium text-primary-foreground transition-colors hover:bg-primary-hover"
              >
                Close
              </button>
            </div>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}

const TAB_ITEMS: readonly { id: SettingsTab; label: string; icon: typeof Settings; desktopOnly?: boolean }[] = [
  { id: 'general', label: 'General', icon: Settings },
  { id: 'journal', label: 'Journal', icon: BookOpen },
  { id: 'coach', label: 'Coach', icon: Sparkles },
  { id: 'blocking', label: 'Distraction Blocking', icon: Shield },
  { id: 'budget', label: 'Attention Budget', icon: Gauge },
  { id: 'top-thing', label: 'Top Thing', icon: Target },
  { id: 'import-tasks', label: 'Import tasks', icon: Upload },
  { id: 'desktop', label: 'Desktop app', icon: Laptop, desktopOnly: true },
  { id: 'download-apps', label: 'Download apps', icon: Download },
  { id: 'refer', label: 'Refer a friend', icon: UserPlus },
];

export function SettingsModal() {
  const { platform, bridge } = useAppEnvironment();
  const open = useUiStore((state) => state.settingsOpen);
  const tab = useUiStore((state) => state.settingsTab);
  const setTab = useUiStore((state) => state.setSettingsTab);
  const closeSettings = useUiStore((state) => state.closeSettings);
  const startWalkthrough = useUiStore((state) => state.startWalkthrough);
  const [info, setInfo] = useState<{ title: string; body: string } | null>(null);

  if (!open) return null;
  const isDesktop = platform !== 'web' || Boolean(bridge);
  const tabs = TAB_ITEMS.filter((item) => !item.desktopOnly || isDesktop);
  const activeTab = tab === 'desktop' && !isDesktop ? 'general' : tab;

  const helpItems: { label: string; icon: typeof Settings; action: () => void }[] = [
    {
      label: "What's new",
      icon: Sparkles,
      action: () =>
        setInfo({
          title: "What's new",
          body: 'Journal, Coach, Toolkit, Settings and onboarding are here. Capture notes and brain dumps, chat with a local-first coach, manage loops and extensions, and tune the desktop app.',
        }),
    },
    {
      label: 'Product docs',
      icon: BookOpen,
      action: () =>
        setInfo({
          title: 'Product docs',
          body: 'Superfocus is built around seasons, goals, a calendar of blocks, focus sessions, a journal and a coach. Everything in the clone is stored locally on this device.',
        }),
    },
    { label: 'Watch tutorial', icon: HelpCircle, action: () => { closeSettings(); startWalkthrough(); } },
    { label: 'Product walkthrough', icon: HelpCircle, action: () => { closeSettings(); startWalkthrough(); } },
    { label: 'Send feedback', icon: MessageSquare, action: () => toast('Thanks — feedback stays local in the clone.') },
    { label: 'Join community', icon: MessageSquare, action: () => toast('The clone has no community server — say hi to the person who shared it with you.') },
    { label: 'Contact support', icon: MessageSquare, action: () => toast('Support stays local in the clone.') },
    { label: 'Legal', icon: Scale, action: () => setTab('legal') },
  ];

  return (
    <Modal open onClose={closeSettings} label="Settings" className="max-w-[880px] p-0">
      <div className="flex max-h-[80vh] min-h-[520px]">
        <nav aria-label="Settings sections" className="flex w-56 shrink-0 flex-col gap-0.5 overflow-y-auto border-r border-border p-4">
          <p className="px-2 pb-2 text-caption font-medium text-muted-foreground">Settings</p>
          {tabs.map((item) => {
            const IconComponent = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={activeTab === item.id ? 'page' : undefined}
                onClick={() => setTab(item.id)}
                className={cn(
                  'flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-body font-medium transition-colors',
                  activeTab === item.id
                    ? 'bg-selected text-foreground'
                    : 'text-muted-foreground hover:bg-hover hover:text-foreground',
                )}
              >
                <IconComponent className="size-4 shrink-0" aria-hidden="true" />
                {item.label}
              </button>
            );
          })}
          <p className="mt-4 px-2 pb-1 text-caption font-medium text-muted-foreground">Help &amp; resources</p>
          {helpItems.map((item) => {
            const IconComponent = item.icon;
            return (
              <button
                key={item.label}
                type="button"
                onClick={item.action}
                className="flex h-8 items-center gap-2.5 rounded-lg px-2.5 text-caption font-medium text-muted-foreground transition-colors hover:bg-hover hover:text-foreground"
              >
                <IconComponent className="size-3.5 shrink-0" aria-hidden="true" />
                {item.label}
              </button>
            );
          })}
          <button
            type="button"
            onClick={closeSettings}
            className="mt-auto flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-body font-medium text-muted-foreground transition-colors hover:bg-hover hover:text-foreground"
          >
            Close
          </button>
        </nav>
        <div className="relative min-w-0 flex-1 overflow-y-auto p-6">
          <button
            type="button"
            aria-label="Close settings"
            onClick={closeSettings}
            className="absolute top-4 right-4 flex size-8 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-hover hover:text-foreground"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
          <div className="pr-8">
            {activeTab === 'general' ? <GeneralTab /> : null}
            {activeTab === 'journal' ? <JournalSettingsTab /> : null}
            {activeTab === 'coach' ? <CoachSettingsTab /> : null}
            {activeTab === 'blocking' ? <BlockingSettingsTab /> : null}
            {activeTab === 'budget' ? <BudgetSettingsTab /> : null}
            {activeTab === 'top-thing' ? <TopThingSettingsTab /> : null}
            {activeTab === 'import-tasks' ? <ImportTasksTab /> : null}
            {activeTab === 'desktop' ? <DesktopSettingsTab /> : null}
            {activeTab === 'download-apps' ? <DownloadAppsTab /> : null}
            {activeTab === 'refer' ? <ReferFriendTab /> : null}
            {activeTab === 'legal' ? <LegalTab /> : null}
          </div>
        </div>
      </div>
      {info ? (
        <Modal open onClose={() => setInfo(null)} label={info.title}>
          <div className="flex flex-col gap-3">
            <h2 className="text-heading font-semibold text-foreground">{info.title}</h2>
            <p className="text-body text-muted-foreground">{info.body}</p>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setInfo(null)}
                className="h-8 rounded-full bg-primary px-4 text-body font-medium text-primary-foreground transition-colors hover:bg-primary-hover"
              >
                Close
              </button>
            </div>
          </div>
        </Modal>
      ) : null}
    </Modal>
  );
}
