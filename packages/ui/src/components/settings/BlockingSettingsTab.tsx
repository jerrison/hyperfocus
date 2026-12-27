import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Copy, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import {
  HOLD_DURATIONS,
  SHIELD_COPY,
  createBlockingPreset,
  deleteBlockingPreset,
  duplicateBlockingPreset,
  forceUnlockBlocking,
  normalizeWebsite,
  presetLocksDuringLabels,
  presetModeLabel,
  presetSummary,
  saveBlockingSettings,
  updateBlockingPreset,
  type BlockingLocksDuring,
  type BlockingPreset,
  type BlockingPresetId,
  type BlockingPresetMode,
  type BlockingStatusInfo,
  type HoldSeconds,
  type InstalledAppInfo,
  type WebsiteBlockerStatus,
} from '@superfocus/core';
import { useLocalStore } from '../../data/LocalStoreContext';
import {
  useBlockingPresets,
  useBlockingSettings,
  useBlockingState,
  useSaveToolkitSettings,
  useToolkitSettings,
} from '../../data/queries';
import { useAppEnvironment } from '../../environment';
import { cn } from '../../lib/cn';
import { Switch } from '../ui/Switch';

const LOCK_DURING_OPTIONS: readonly { key: keyof BlockingLocksDuring; label: string }[] = [
  { key: 'focus', label: 'Focus sessions' },
  { key: 'sleep', label: 'Sleep' },
  { key: 'protectedTime', label: 'Protected time' },
  { key: 'topThing', label: 'Top Thing' },
];

export function BlockingSettingsTab() {
  const store = useLocalStore();
  const queryClient = useQueryClient();
  const { bridge, platform } = useAppEnvironment();
  const presets = useBlockingPresets().data ?? [];
  const settings = useBlockingSettings().data;
  const blockingState = useBlockingState().data;
  const toolkit = useToolkitSettings().data;
  const saveToolkit = useSaveToolkitSettings();

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [websiteInput, setWebsiteInput] = useState('');
  const [installedApps, setInstalledApps] = useState<InstalledAppInfo[]>([]);
  const [appSelection, setAppSelection] = useState('');
  const [manualAppName, setManualAppName] = useState('');
  const [manualBundleId, setManualBundleId] = useState('');
  const [websiteStatus, setWebsiteStatus] = useState<WebsiteBlockerStatus | null>(null);
  const [blockingStatus, setBlockingStatus] = useState<BlockingStatusInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const queue = useRef<Promise<void>>(Promise.resolve());

  const selected = presets.find((preset) => preset.id === selectedId) ?? presets[0] ?? null;

  const refresh = async () => {
    await queryClient.invalidateQueries();
  };

  const enqueue = (task: () => Promise<void>): Promise<void> => {
    const next = queue.current.then(task, task);
    queue.current = next.catch(() => undefined);
    return next;
  };

  useEffect(() => {
    if (!bridge?.blocking) return;
    let cancelled = false;
    void bridge.blocking
      .listInstalledApps()
      .then((apps) => {
        if (!cancelled) setInstalledApps(apps);
      })
      .catch(() => undefined);
    void bridge.blocking
      .getWebsiteStatus()
      .then((status) => {
        if (!cancelled) setWebsiteStatus(status);
      })
      .catch(() => undefined);
    void bridge.blocking
      .getStatus()
      .then((status) => {
        if (!cancelled) setBlockingStatus(status);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [bridge]);

  if (!settings || !toolkit) return null;

  const enabled = toolkit.extensions.distractionBlocking;
  const activeWindows = blockingState?.activeWindows ?? [];
  const activeCount = activeWindows.filter((window) => window.kind !== 'focus').length;
  const focusCount = activeWindows.filter((window) => window.kind === 'focus').length;
  const hostsSupported = platform === 'darwin';
  const helperLabel = platform === 'win32' ? 'Windows helper' : platform === 'darwin' ? 'macOS helper' : 'desktop helper';

  const toggleExtension = async (next: boolean) => {
    const current = queryClient.getQueryData<typeof toolkit>(['toolkitSettings']) ?? toolkit;
    await saveToolkit.mutateAsync({ ...current, extensions: { ...current.extensions, distractionBlocking: next } });
    toast(next ? 'Distraction Blocking turned on' : 'Distraction Blocking turned off');
  };

  const setHoldSeconds = (holdSeconds: HoldSeconds | null) =>
    enqueue(async () => {
      await saveBlockingSettings(store, { holdSeconds });
      await refresh();
    });

  const addPreset = () =>
    enqueue(async () => {
      const preset = await createBlockingPreset(store, {}, new Date());
      setSelectedId(preset.id);
      await refresh();
    });

  const patchPreset = (
    presetId: BlockingPresetId,
    update: (current: BlockingPreset) => Partial<Omit<BlockingPreset, 'id' | 'createdAt'>>,
  ) =>
    enqueue(async () => {
      const current = await store.blockingPresets.get(presetId);
      if (!current) return;
      await updateBlockingPreset(store, presetId, update(current), new Date());
      await refresh();
    });

  const duplicatePreset = (preset: BlockingPreset) =>
    enqueue(async () => {
      const copy = await duplicateBlockingPreset(store, preset.id, new Date());
      if (copy) setSelectedId(copy.id);
      await refresh();
      toast('Preset duplicated');
    });

  const removePreset = (preset: BlockingPreset) =>
    enqueue(async () => {
      await deleteBlockingPreset(store, preset.id);
      if (selectedId === preset.id) setSelectedId(null);
      await refresh();
      toast('Preset deleted');
    });

  const addWebsite = async () => {
    if (!selected) return;
    const normalized = normalizeWebsite(websiteInput);
    if (!normalized) {
      toast('Enter a website like x.com');
      return;
    }
    if (selected.websites.includes(normalized)) {
      setWebsiteInput('');
      return;
    }
    await patchPreset(selected.id, (current) => ({
      websites: current.websites.includes(normalized) ? current.websites : [...current.websites, normalized],
    }));
    setWebsiteInput('');
  };

  const removeWebsite = async (website: string) => {
    if (!selected) return;
    await patchPreset(selected.id, (current) => ({
      websites: current.websites.filter((item) => item !== website),
    }));
  };

  const addDesktopApp = async () => {
    if (!selected) return;
    const fromList = installedApps.find((app) => app.bundleId === appSelection);
    const bundleId = fromList?.bundleId ?? manualBundleId.trim();
    const name = fromList?.name ?? manualAppName.trim();
    if (!bundleId || !name) {
      toast('Pick an app or enter its name and bundle id');
      return;
    }
    if (selected.desktopApps.some((app) => app.bundleId.toLowerCase() === bundleId.toLowerCase())) return;
    await patchPreset(selected.id, (current) => ({
      desktopApps: [
        ...current.desktopApps.filter((app) => app.bundleId.toLowerCase() !== bundleId.toLowerCase()),
        { bundleId, name, icon: fromList?.icon ?? null },
      ],
    }));
    setAppSelection('');
    setManualAppName('');
    setManualBundleId('');
  };

  const removeDesktopApp = async (bundleId: string) => {
    if (!selected) return;
    await patchPreset(selected.id, (current) => ({
      desktopApps: current.desktopApps.filter((app) => app.bundleId !== bundleId),
    }));
  };

  const toggleLockDuring = async (key: keyof BlockingLocksDuring, value: boolean) => {
    if (!selected) return;
    await patchPreset(selected.id, (current) => ({
      locksDuring: { ...current.locksDuring, [key]: value },
    }));
  };

  const setMode = async (mode: BlockingPresetMode) => {
    if (!selected) return;
    await patchPreset(selected.id, () => ({ mode }));
  };

  const applyHosts = async () => {
    if (!bridge?.blocking) return;
    setBusy(true);
    try {
      const result = await bridge.blocking.applyHosts();
      toast(
        result.applied
          ? `Blocked ${result.websites.length} ${result.websites.length === 1 ? 'site' : 'sites'} in the hosts file`
          : 'Nothing to block yet',
      );
      setWebsiteStatus(await bridge.blocking.getWebsiteStatus());
      await refresh();
    } catch {
      toast("Couldn't update the hosts file.");
    } finally {
      setBusy(false);
    }
  };

  const removeHosts = async () => {
    if (!bridge?.blocking) return;
    setBusy(true);
    try {
      await bridge.blocking.removeHosts();
      toast('Removed website blocking from the hosts file');
      setWebsiteStatus(await bridge.blocking.getWebsiteStatus());
      await refresh();
    } catch {
      toast("Couldn't update the hosts file.");
    } finally {
      setBusy(false);
    }
  };

  const generateExtension = async () => {
    if (!bridge?.blocking) return;
    setBusy(true);
    try {
      await bridge.blocking.generateExtension();
      toast('Browser extension saved');
      setWebsiteStatus(await bridge.blocking.getWebsiteStatus());
      await refresh();
    } catch {
      toast("Couldn't save the browser extension.");
    } finally {
      setBusy(false);
    }
  };

  const forceUnlock = async () => {
    const count = await forceUnlockBlocking(store, new Date());
    await refresh();
    toast(count > 0 ? 'Unblocked every app now' : 'Nothing is blocked right now.');
  };

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h2 className="text-heading-lg font-semibold text-foreground">Distraction Blocking</h2>
        <p className="mt-1 text-body text-muted-foreground">
          Close chosen apps and websites during focus, sleep, protected time and Top Thing.
        </p>
      </div>

      <div className="flex items-center justify-between gap-4 rounded-xl border border-border bg-card px-4 py-3">
        <div>
          <p className="text-body text-foreground">Turn on Distraction Blocking</p>
          <p className="text-caption text-muted-foreground">The Shield and presets only run while this is on.</p>
        </div>
        <Switch label="Turn on Distraction Blocking" checked={enabled} onChange={(next) => void toggleExtension(next)} />
      </div>

      {blockingStatus && !blockingStatus.helperAvailable ? (
        <p className="rounded-xl border border-border bg-card px-4 py-3 text-caption text-muted-foreground">
          App blocking needs the {helperLabel}, which is not available on this computer. Presets can still block
          websites through the browser extension.
        </p>
      ) : null}

      <div className="flex flex-col gap-2">
        <h3 className="text-body font-semibold text-foreground">Unlocking</h3>
        <div className="flex flex-col gap-3 rounded-xl border border-border bg-card px-4 py-3">
          <div className="flex items-center justify-between gap-4">
            <div>
              <p className="text-body text-foreground">Hold to unlock</p>
              <p className="text-caption text-muted-foreground">Press and hold a button before you tell your coach why.</p>
            </div>
            <Switch
              label="Hold to unlock"
              checked={settings.holdSeconds !== null}
              onChange={(next) => void setHoldSeconds(next ? 10 : null)}
            />
          </div>
          {settings.holdSeconds !== null ? (
            <div className="flex items-center justify-between gap-4">
              <p className="text-body text-foreground">Hold for</p>
              <div role="group" aria-label="Hold duration" className="inline-flex h-8 shrink-0 items-center rounded-full bg-secondary p-0.5">
                {HOLD_DURATIONS.map((seconds) => (
                  <button
                    key={seconds}
                    type="button"
                    aria-pressed={settings.holdSeconds === seconds}
                    onClick={() => void setHoldSeconds(seconds)}
                    className={cn(
                      'h-7 rounded-full px-2.5 text-caption transition-colors',
                      settings.holdSeconds === seconds
                        ? 'bg-card font-medium text-foreground shadow-sm'
                        : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {SHIELD_COPY.holdDurations[seconds]}
                  </button>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-body font-semibold text-foreground">Presets</h3>
          <button
            type="button"
            onClick={() => void addPreset()}
            className="inline-flex h-8 items-center gap-1.5 rounded-full bg-primary px-3 text-caption font-medium text-primary-foreground hover:bg-primary-hover"
          >
            <Plus className="size-3.5" aria-hidden="true" />
            Add preset
          </button>
        </div>
        {presets.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-caption text-muted-foreground">
            No presets yet. Add the apps and sites you want to block.
          </p>
        ) : (
          <ul aria-label="Blocking presets" className="flex flex-col gap-2">
            {presets.map((preset) => {
              const isSelected = selected?.id === preset.id;
              const lockLabels = presetLocksDuringLabels(preset.locksDuring);
              return (
                <li
                  key={preset.id}
                  data-preset-id={preset.id}
                  className={cn(
                    'rounded-xl border bg-card px-4 py-3 transition-colors',
                    isSelected ? 'border-primary' : 'border-border',
                  )}
                >
                  <div className="flex items-start justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => setSelectedId(preset.id)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <p className="truncate text-body font-medium text-foreground">{preset.name}</p>
                      <p className="text-caption text-muted-foreground">
                        {presetModeLabel(preset.mode)} · {presetSummary(preset)}
                        {lockLabels.length > 0 ? ` · ${lockLabels.join(', ')}` : ' · Not scheduled yet'}
                      </p>
                    </button>
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        aria-label={`Duplicate ${preset.name}`}
                        onClick={() => void duplicatePreset(preset)}
                        className="flex size-7 items-center justify-center rounded-full text-muted-foreground hover:bg-hover hover:text-foreground"
                      >
                        <Copy className="size-3.5" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Delete ${preset.name}`}
                        onClick={() => void removePreset(preset)}
                        className="flex size-7 items-center justify-center rounded-full text-muted-foreground hover:bg-hover hover:text-destructive-text"
                      >
                        <Trash2 className="size-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {selected ? (
        <section aria-label="Preset editor" className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="blocking-preset-name" className="text-caption font-medium text-muted-foreground">
              Preset name
            </label>
            <input
              key={selected.id}
              id="blocking-preset-name"
              aria-label="Preset name"
              defaultValue={selected.name}
              onChange={(event) =>
                void patchPreset(selected.id, () => ({ name: event.target.value || 'Untitled preset' }))
              }
              className="h-8 rounded-lg border border-border bg-card px-2.5 text-body text-foreground outline-none focus-visible:border-focus"
            />
          </div>

          <div className="flex items-center justify-between gap-4">
            <span className="text-body text-foreground">Mode</span>
            <div role="group" aria-label="Preset mode" className="inline-flex h-8 items-center rounded-full bg-secondary p-0.5">
              {(['block', 'allow'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={selected.mode === mode}
                  onClick={() => void setMode(mode)}
                  className={cn(
                    'h-7 rounded-full px-3 text-caption transition-colors',
                    selected.mode === mode
                      ? 'bg-card font-medium text-foreground shadow-sm'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {presetModeLabel(mode)}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-caption font-medium text-muted-foreground">Locks during</span>
            <div className="grid grid-cols-2 gap-1">
              {LOCK_DURING_OPTIONS.map((option) => (
                <label key={option.key} className="flex items-center gap-2 rounded-lg px-1.5 py-1 text-body text-foreground hover:bg-hover">
                  <input
                    type="checkbox"
                    aria-label={option.label}
                    checked={selected.locksDuring[option.key]}
                    onChange={(event) => void toggleLockDuring(option.key, event.target.checked)}
                    className="size-3.5 accent-[var(--primary)]"
                  />
                  {option.label}
                </label>
              ))}
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-caption font-medium text-muted-foreground">Websites</span>
            {selected.websites.length === 0 ? (
              <p className="text-caption text-muted-foreground">No websites yet.</p>
            ) : (
              <ul aria-label="Preset websites" className="flex flex-wrap gap-1.5">
                {selected.websites.map((website) => (
                  <li key={website} className="inline-flex items-center gap-1 rounded-full border border-border bg-surface-1 px-2.5 py-1 text-caption text-foreground">
                    {website}
                    <button
                      type="button"
                      aria-label={`Remove ${website}`}
                      onClick={() => void removeWebsite(website)}
                      className="text-muted-foreground hover:text-foreground"
                    >
                      ×
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <div className="flex items-center gap-2">
              <input
                aria-label="Add website"
                placeholder="e.g. x.com"
                value={websiteInput}
                onChange={(event) => setWebsiteInput(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    void addWebsite();
                  }
                }}
                className="h-8 min-w-0 flex-1 rounded-lg border border-border bg-card px-2.5 text-caption text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-focus"
              />
              <button
                type="button"
                onClick={() => void addWebsite()}
                className="h-8 shrink-0 rounded-full border border-border bg-card px-3 text-caption font-medium text-foreground hover:bg-hover"
              >
                Add website
              </button>
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-caption font-medium text-muted-foreground">Desktop apps</span>
            {selected.desktopApps.length === 0 ? (
              <p className="text-caption text-muted-foreground">No desktop apps yet.</p>
            ) : (
              <ul aria-label="Preset desktop apps" className="flex flex-col gap-1">
                {selected.desktopApps.map((app) => (
                  <li key={app.bundleId} className="flex items-center justify-between gap-2 rounded-lg border border-border-subtle bg-surface-1 px-2.5 py-1.5 text-caption">
                    <span className="min-w-0 truncate text-foreground">
                      {app.name} <span className="text-muted-foreground">({app.bundleId})</span>
                    </span>
                    <button
                      type="button"
                      aria-label={`Remove ${app.name}`}
                      onClick={() => void removeDesktopApp(app.bundleId)}
                      className="shrink-0 text-muted-foreground hover:text-foreground"
                    >
                      ×
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {installedApps.length > 0 ? (
              <div className="flex items-center gap-2">
                <select
                  aria-label="Installed app"
                  value={appSelection}
                  onChange={(event) => setAppSelection(event.target.value)}
                  className="h-8 min-w-0 flex-1 rounded-lg border border-border bg-card px-2 text-caption text-foreground outline-none focus-visible:border-focus"
                >
                  <option value="">Choose an app…</option>
                  {installedApps
                    .filter((app) => !selected.desktopApps.some((item) => item.bundleId === app.bundleId))
                    .map((app) => (
                      <option key={app.bundleId} value={app.bundleId}>
                        {app.name}
                      </option>
                    ))}
                </select>
                <button
                  type="button"
                  onClick={() => void addDesktopApp()}
                  className="h-8 shrink-0 rounded-full border border-border bg-card px-3 text-caption font-medium text-foreground hover:bg-hover"
                >
                  Add desktop app
                </button>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <input
                  aria-label="App name"
                  placeholder="App name"
                  value={manualAppName}
                  onChange={(event) => setManualAppName(event.target.value)}
                  className="h-8 min-w-0 flex-1 rounded-lg border border-border bg-card px-2.5 text-caption text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-focus"
                />
                <input
                  aria-label="Bundle id"
                  placeholder="Bundle id"
                  value={manualBundleId}
                  onChange={(event) => setManualBundleId(event.target.value)}
                  className="h-8 min-w-0 flex-1 rounded-lg border border-border bg-card px-2.5 text-caption text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-focus"
                />
                <button
                  type="button"
                  onClick={() => void addDesktopApp()}
                  className="h-8 shrink-0 rounded-full border border-border bg-card px-3 text-caption font-medium text-foreground hover:bg-hover"
                >
                  Add desktop app
                </button>
              </div>
            )}
          </div>
        </section>
      ) : null}

      <div className="flex flex-col gap-2">
        <h3 className="text-body font-semibold text-foreground">Website blocking</h3>
        <div className="flex flex-col gap-3 rounded-xl border border-border bg-card px-4 py-3">
          <p className="text-caption text-muted-foreground">
            {websiteStatus?.hostsApplied
              ? `Websites are blocked in ${websiteStatus.hostsFilePath} until you remove them.`
              : "Websites aren't closed yet."}
          </p>
          {!hostsSupported ? (
            <p className="text-caption text-muted-foreground">
              Hosts file blocking is available on macOS. On this computer, use the browser extension.
            </p>
          ) : null}
          <p className="text-caption text-muted-foreground">
            Apps running as administrator may stay open during a lock. Website blocking is best effort: the hosts file
            blocks listed sites until you remove it, and the browser extension follows your current locks and budget.
          </p>
          {websiteStatus ? (
            <p className="text-caption text-muted-foreground">
              Extension folder: <span className="font-mono text-foreground">{websiteStatus.extensionDir}</span>
              {websiteStatus.extensionGeneratedAt
                ? ` · saved ${new Date(websiteStatus.extensionGeneratedAt).toLocaleString()}`
                : ''}
            </p>
          ) : null}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={!bridge?.blocking || busy || !hostsSupported}
              onClick={() => void applyHosts()}
              className="h-8 rounded-full bg-foreground px-3 text-caption font-medium text-background hover:opacity-90 disabled:opacity-40"
            >
              Block websites in hosts file
            </button>
            <button
              type="button"
              disabled={!bridge?.blocking || busy || !hostsSupported || !websiteStatus?.hostsApplied}
              onClick={() => void removeHosts()}
              className="h-8 rounded-full border border-border bg-card px-3 text-caption font-medium text-foreground hover:bg-hover disabled:opacity-40"
            >
              Remove from hosts file
            </button>
            <button
              type="button"
              disabled={!bridge?.blocking || busy}
              onClick={() => void generateExtension()}
              className="h-8 rounded-full border border-border bg-card px-3 text-caption font-medium text-foreground hover:bg-hover disabled:opacity-40"
            >
              Save browser extension
            </button>
          </div>
          {!bridge?.blocking ? (
            <p className="text-caption text-muted-foreground">Hosts and browser extension controls are available in the desktop app.</p>
          ) : null}
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <h3 className="text-body font-semibold text-foreground">Force unlock?</h3>
        <div className="flex flex-col gap-2 rounded-xl border border-border bg-card px-4 py-3">
          <p className="text-body text-foreground">
            {activeCount > 0
              ? 'Stuck behind a block? Unblock every app now. Your next locked times block as usual.'
              : focusCount > 0
                ? 'A focus session is locking distractions. Pause the session to unlock them.'
                : 'Nothing is blocked right now.'}
          </p>
          <p className="text-caption text-muted-foreground">
            This unblocks every app on this computer now and sets your next locked times up again. Focus sessions stay
            locked; pause the session to unlock them.
          </p>
          <div>
            <button
              type="button"
              disabled={activeCount === 0}
              onClick={() => void forceUnlock()}
              className="h-8 rounded-full border border-border bg-card px-3 text-caption font-medium text-foreground hover:bg-hover disabled:opacity-40"
            >
              Unlock everything now
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
