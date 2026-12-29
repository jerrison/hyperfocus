import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { toast } from 'sonner';
import {
  SHORTCUT_ACTIONS,
  acceleratorFromKeyEvent,
  defaultPrivacyBlocklist,
  defaultShortcuts,
  TRACKING_DEFAULT_HINTS,
  effectiveShortcuts,
  findShortcutConflict,
  formatAccelerator,
  normalizeIdentifier,
  resolveBlockedIdentifiers,
  saveAppSettings,
  shortcutActionLabel,
  type PrivacyBlocklist,
  type RunningAppInfo,
  type ShortcutAction,
} from '@superfocus/core';
import { useLocalStore } from '../../data/LocalStoreContext';
import {
  queryKeys,
  useAppSettings,
  useFocusSettings,
  useReminderSettings,
  useSaveAppSettings,
  useSaveFocusSettings,
  useSaveReminderSettings,
  useSaveToolkitSettings,
  useToolkitSettings,
  useTrackingCards,
  useTrackingChunks,
} from '../../data/queries';
import { isMacPlatform, useAppEnvironment } from '../../environment';
import { cn } from '../../lib/cn';
import { pluralize } from '../../lib/format';
import { useTrackingPrefs } from '../../lib/useTrackingPrefs';
import type { DesktopAppInfo } from '../../lib/windows';
import { Modal } from '../ui/Modal';

function Switch({
  label,
  checked,
  onChange,
  disabled,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-label={label}
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        'relative h-5 w-9 shrink-0 rounded-full transition-colors disabled:opacity-50',
        checked ? 'bg-primary' : 'bg-muted',
      )}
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

export function DesktopSettingsTab() {
  const store = useLocalStore();
  const queryClient = useQueryClient();
  const { platform, bridge } = useAppEnvironment();
  const isMac = isMacPlatform(platform);
  const appSettings = useAppSettings().data;
  const saveAppSettingsMutation = useSaveAppSettings();
  const reminderSettings = useReminderSettings().data;
  const saveReminderSettings = useSaveReminderSettings();
  const focusSettings = useFocusSettings().data;
  const saveFocusSettings = useSaveFocusSettings();
  const toolkit = useToolkitSettings().data;
  const saveToolkit = useSaveToolkitSettings();

  const [appInfo, setAppInfo] = useState<DesktopAppInfo | null>(null);
  const [recording, setRecording] = useState<ShortcutAction | null>(null);
  const trackingPrefs = useTrackingPrefs().data ?? null;
  const trackingChunks = useTrackingChunks().data ?? [];
  const trackingCards = useTrackingCards().data ?? [];
  const [runningApps, setRunningApps] = useState<RunningAppInfo[]>([]);
  const [selectedApp, setSelectedApp] = useState('');
  const [confirmDeleteTracking, setConfirmDeleteTracking] = useState(false);

  useEffect(() => {
    if (!bridge?.getAppInfo) return;
    let cancelled = false;
    void bridge
      .getAppInfo()
      .then((info) => {
        if (!cancelled) setAppInfo(info);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [bridge]);

  useEffect(() => {
    if (!bridge?.tracking) return;
    let cancelled = false;
    void bridge.tracking
      .listApps()
      .then((apps) => {
        if (!cancelled) setRunningApps(apps);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [bridge]);

  useEffect(() => {
    if (!recording || !appSettings) return;
    const onKeyDown = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();
      if (event.key === 'Escape') {
        setRecording(null);
        return;
      }
      const accelerator = acceleratorFromKeyEvent(
        { key: event.key, metaKey: event.metaKey, ctrlKey: event.ctrlKey, altKey: event.altKey, shiftKey: event.shiftKey },
        isMac,
      );
      if (!accelerator) return;
      const current = effectiveShortcuts(appSettings, isMac);
      const conflict = findShortcutConflict(current, recording, accelerator);
      if (conflict) {
        toast(`Already used by ${shortcutActionLabel(conflict)}`);
        return;
      }
      const overrides = { ...appSettings.desktop.shortcuts, [recording]: accelerator };
      void (async () => {
        let registered: Record<string, boolean> | null = null;
        if (bridge?.setShortcuts) {
          try {
            registered = await bridge.setShortcuts(overrides);
          } catch {
            toast("Couldn't register that shortcut.");
            setRecording(null);
            return;
          }
        }
        const next = await saveAppSettings(store, { desktop: { ...appSettings.desktop, shortcuts: overrides } });
        saveAppSettingsMutation.mutate(next);
        if (registered) setAppInfo((info) => (info ? { ...info, shortcutsRegistered: registered } : info));
        setRecording(null);
        const label = formatAccelerator(accelerator, isMac);
        toast(
          registered && registered[recording] === false
            ? `Shortcut updated to ${label} — the system didn't register it.`
            : `Shortcut updated to ${label}`,
        );
      })();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [recording, appSettings, isMac, bridge, store, saveAppSettingsMutation]);

  const permissionLabel = (value: string | undefined): string => {
    if (!value) return 'Unknown';
    if (value === 'granted') return 'Granted';
    if (value === 'denied') return 'Denied';
    if (value === 'restricted') return 'Restricted';
    if (value === 'not-determined') return 'Not asked yet';
    return value;
  };

  if (!appSettings || !reminderSettings || !focusSettings || !toolkit) return null;

  const shortcuts = effectiveShortcuts(appSettings, isMac);
  const defaults = defaultShortcuts(isMac);
  const hasOverrides = Object.keys(appSettings.desktop.shortcuts).length > 0;

  const setReminders = async (patch: Partial<typeof reminderSettings>) => {
    const current = queryClient.getQueryData<typeof reminderSettings>(queryKeys.reminderSettings) ?? reminderSettings;
    const next = { ...current, ...patch };
    await saveReminderSettings.mutateAsync(next);
  };

  const setFocus = async (patch: Partial<typeof focusSettings>) => {
    const current = queryClient.getQueryData<typeof focusSettings>(queryKeys.focusSettings) ?? focusSettings;
    const next = { ...current, ...patch };
    await saveFocusSettings.mutateAsync(next);
  };

  const invalidateTracking = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['trackingPrefs'] }),
      queryClient.invalidateQueries({ queryKey: ['trackingChunks'] }),
      queryClient.invalidateQueries({ queryKey: ['trackingIdleSpans'] }),
      queryClient.invalidateQueries({ queryKey: ['trackingCards'] }),
    ]);
  };

  const toggleRealityTracking = async (enabled: boolean) => {
    if (bridge?.tracking) {
      try {
        const actual = await bridge.tracking.toggleAutoTracking();
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ['toolkitSettings'] }),
          queryClient.invalidateQueries({ queryKey: ['trackingPrefs'] }),
        ]);
        toast(actual ? 'Reality Tracking turned on' : 'Reality Tracking turned off');
      } catch {
        toast("Couldn't update Reality Tracking.");
      }
      return;
    }
    const current = queryClient.getQueryData<typeof toolkit>(queryKeys.toolkitSettings) ?? toolkit;
    await saveToolkit.mutateAsync({ ...current, extensions: { ...current.extensions, realityTracking: enabled } });
    await queryClient.invalidateQueries({ queryKey: ['trackingPrefs'] });
    toast(enabled ? 'Reality Tracking turned on' : 'Reality Tracking turned off');
  };

  const blocklist: PrivacyBlocklist = trackingPrefs?.blocklist ?? defaultPrivacyBlocklist;
  const blocklistReady = !bridge?.tracking || trackingPrefs !== null;
  const defaultHints: readonly string[] = TRACKING_DEFAULT_HINTS;
  const visibleBlockedIdentifiers = resolveBlockedIdentifiers(blocklist).filter((identifier) => {
    if (!blocklist.useDefaults) return true;
    if (defaultHints.includes(identifier)) return true;
    const custom = blocklist.blockedIdentifiers.some((item) => normalizeIdentifier(item) === identifier);
    return !custom || !defaultHints.some((hint) => identifier.includes(hint));
  });
  const screenStatus = trackingPrefs
    ? trackingPrefs.screenGranted
      ? 'Granted'
      : 'Denied'
    : permissionLabel(appInfo?.screenPermission);
  const accessibilityStatus = trackingPrefs
    ? trackingPrefs.axGranted
      ? 'Granted'
      : 'Not granted'
    : appInfo
      ? appInfo.accessibilityPermission
        ? 'Granted'
        : 'Not granted'
      : 'Unknown';

  const saveBlocklist = async (next: PrivacyBlocklist) => {
    if (!bridge?.tracking) {
      toast('Privacy blocklist is editable in the desktop app.');
      return;
    }
    try {
      await bridge.tracking.setPrivacyBlocklist(next);
      await invalidateTracking();
      toast('Privacy blocklist updated');
    } catch {
      toast("Couldn't update the privacy blocklist.");
    }
  };

  const addBlockedApp = async () => {
    const app = runningApps.find((item) => item.bundleId === selectedApp);
    if (!app) return;
    const alreadyBlocked = resolveBlockedIdentifiers(blocklist).some(
      (identifier) =>
        normalizeIdentifier(app.bundleId).includes(identifier) || normalizeIdentifier(app.name).includes(identifier),
    );
    if (alreadyBlocked) {
      toast(`${app.name} is already blocked`);
      setSelectedApp('');
      return;
    }
    await saveBlocklist({ ...blocklist, blockedIdentifiers: [...blocklist.blockedIdentifiers, app.bundleId] });
    setSelectedApp('');
  };

  const removeBlocked = async (identifier: string) => {
    const normalized = normalizeIdentifier(identifier);
    await saveBlocklist({
      ...blocklist,
      blockedIdentifiers: blocklist.blockedIdentifiers.filter((item) => normalizeIdentifier(item) !== normalized),
    });
  };

  const requestScreen = async () => {
    if (!bridge?.tracking) return;
    try {
      const granted = await bridge.tracking.requestScreenRecording();
      setAppInfo((info) => (info ? { ...info, screenPermission: granted ? 'granted' : info.screenPermission } : info));
      await invalidateTracking();
      toast(granted ? 'Screen Recording granted' : 'Screen Recording still needed');
    } catch {
      toast("Couldn't request Screen Recording.");
    }
  };

  const requestAccessibility = async () => {
    if (!bridge?.tracking) return;
    try {
      const granted = await bridge.tracking.requestAccessibility();
      setAppInfo((info) => (info ? { ...info, accessibilityPermission: granted } : info));
      await invalidateTracking();
      toast(granted ? 'Accessibility granted' : 'Accessibility still needed');
    } catch {
      toast("Couldn't request Accessibility.");
    }
  };

  const deleteStoredTracking = async () => {
    try {
      if (bridge?.tracking) {
        await bridge.tracking.deleteData();
      } else {
        await store.trackingChunks.clear();
        await store.trackingIdleSpans.clear();
        await store.trackingCards.clear();
      }
      setConfirmDeleteTracking(false);
      await invalidateTracking();
      toast('Stored tracking data deleted');
    } catch {
      toast("Couldn't delete stored tracking data.");
    }
  };

  const toggleOpenAtLogin = async (enabled: boolean) => {
    if (!bridge?.setOpenAtLogin) {
      toast('Open at login is only available in the desktop app.');
      return;
    }
    try {
      await bridge.setOpenAtLogin(enabled);
    } catch {
      toast("Couldn't update open at login.");
      return;
    }
    const next = await saveAppSettings(store, { desktop: { ...appSettings.desktop, openAtLogin: enabled } });
    saveAppSettingsMutation.mutate(next);
    toast(enabled ? 'Superfocus will open at login' : 'Superfocus won’t open at login');
  };

  const resetShortcuts = async () => {
    const next = await saveAppSettings(store, { desktop: { ...appSettings.desktop, shortcuts: {} } });
    saveAppSettingsMutation.mutate(next);
    if (bridge?.setShortcuts) {
      try {
        const registered = await bridge.setShortcuts({});
        setAppInfo((info) => (info ? { ...info, shortcutsRegistered: registered } : info));
      } catch {
        // The defaults still apply locally.
      }
    }
    void queryClient.invalidateQueries({ queryKey: ['appSettings'] });
    toast('Shortcuts reset to defaults');
  };

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h2 className="text-heading-lg font-semibold text-foreground">Desktop app</h2>
        <p className="mt-1 text-body text-muted-foreground">Reminders, floating timer and shortcuts on this computer</p>
      </div>

      <div className="flex flex-col gap-2">
        <h3 className="text-body font-semibold text-foreground">Block reminders</h3>
        <div className="rounded-xl border border-border bg-card">
          <div className="flex items-center justify-between gap-4 px-4 py-3">
            <div>
              <p className="text-body text-foreground">Remind me before blocks start</p>
              <p className="text-caption text-muted-foreground">A small card in the top right and in the menu bar</p>
            </div>
            <Switch
              label="Remind me before blocks start"
              checked={reminderSettings.enabled}
              onChange={(checked) => void setReminders({ enabled: checked })}
            />
          </div>
          <div className="flex items-center justify-between gap-4 border-t border-border-subtle px-4 py-3">
            <p className="text-body text-foreground">Remind me</p>
            <div role="group" aria-label="Reminder lead time" className="inline-flex h-8 items-center rounded-full bg-secondary p-0.5">
              {[
                { value: 120, label: '2 min before' },
                { value: 0, label: 'When it starts' },
              ].map((option) => (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={reminderSettings.leadSeconds === option.value}
                  onClick={() => void setReminders({ leadSeconds: option.value })}
                  className={cn(
                    'h-7 rounded-full px-3 text-caption transition-colors',
                    reminderSettings.leadSeconds === option.value
                      ? 'bg-card font-medium text-foreground shadow-sm'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <h3 className="text-body font-semibold text-foreground">Floating timer</h3>
        <div className="rounded-xl border border-border bg-card">
          <div className="flex items-center justify-between gap-4 px-4 py-3">
            <p className="text-body text-foreground">Show when focus starts</p>
            <Switch
              label="Show when focus starts"
              checked={focusSettings.autoShowWidget}
              onChange={(checked) => void setFocus({ autoShowWidget: checked })}
            />
          </div>
          <div className="flex items-center justify-between gap-4 border-t border-border-subtle px-4 py-3">
            <p className="text-body text-foreground">Minimise to bubble</p>
            <Switch
              label="Minimise to bubble"
              checked={focusSettings.widgetMini}
              onChange={(checked) => void setFocus({ widgetMini: checked })}
            />
          </div>
        </div>
      </div>

      <div className="flex flex-col gap-2" data-tour="automatic-tracking">
        <h3 className="text-body font-semibold text-foreground">Reality Tracking</h3>
        <div className="rounded-xl border border-border bg-card px-4 py-3">
          <div className="flex items-center justify-between gap-4">
            <div>
              <p className="text-body text-foreground">Track what you work on during focus</p>
              <p className="text-caption text-muted-foreground">Needs Screen Recording and Accessibility permissions.</p>
            </div>
            <Switch
              label="Track what you work on during focus"
              checked={toolkit.extensions.realityTracking}
              onChange={(checked) => void toggleRealityTracking(checked)}
            />
          </div>
          <p className="mt-2 text-caption text-muted-foreground">
            {bridge
              ? `Screen Recording: ${screenStatus} · Accessibility: ${accessibilityStatus}`
              : 'Available in the desktop app.'}
          </p>
          {bridge?.tracking && trackingPrefs && (!trackingPrefs.screenGranted || !trackingPrefs.axGranted) ? (
            <div className="mt-2 flex flex-wrap gap-2">
              {!trackingPrefs.screenGranted ? (
                <button
                  type="button"
                  onClick={() => void requestScreen()}
                  className="h-7 rounded-full border border-border bg-card px-2.5 text-caption font-medium text-foreground transition-colors hover:bg-hover"
                >
                  Request Screen Recording
                </button>
              ) : null}
              {!trackingPrefs.axGranted ? (
                <button
                  type="button"
                  onClick={() => void requestAccessibility()}
                  className="h-7 rounded-full border border-border bg-card px-2.5 text-caption font-medium text-foreground transition-colors hover:bg-hover"
                >
                  Request Accessibility
                </button>
              ) : null}
            </div>
          ) : null}
          <div className="mt-3 border-t border-border-subtle pt-3">
            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="text-body text-foreground">Privacy blocklist</p>
                <p className="text-caption text-muted-foreground">Window titles are hidden for these apps.</p>
              </div>
              <Switch
                label="Use default privacy list"
                checked={blocklist.useDefaults}
                disabled={!blocklistReady}
                onChange={(checked) => void saveBlocklist({ ...blocklist, useDefaults: checked })}
              />
            </div>
            {blocklistReady ? (
              <div className="mt-2 flex flex-wrap gap-1.5" aria-label="Blocked apps">
                {visibleBlockedIdentifiers.map((identifier) => {
                  const custom =
                    blocklist.blockedIdentifiers.some(
                      (item) => normalizeIdentifier(item) === identifier,
                    ) &&
                    !(
                      blocklist.useDefaults &&
                      defaultHints.some((hint) => identifier === hint || identifier.includes(hint))
                    );
                  const app = runningApps.find(
                    (item) =>
                      normalizeIdentifier(item.bundleId) === identifier ||
                      normalizeIdentifier(item.name) === identifier,
                  );
                  const label = app?.name ?? identifier;
                  return custom ? (
                    <button
                      key={identifier}
                      type="button"
                      aria-label={`Remove ${label} from privacy blocklist`}
                      onClick={() => void removeBlocked(identifier)}
                      className="inline-flex items-center gap-1 rounded-full border border-border bg-surface-1 px-2 py-0.5 text-caption text-foreground transition-colors hover:bg-hover"
                    >
                      {label}
                      <X className="size-3" aria-hidden="true" />
                    </button>
                  ) : (
                    <span
                      key={identifier}
                      className="rounded-full bg-surface-2 px-2 py-0.5 text-caption text-muted-foreground"
                    >
                      {label}
                    </span>
                  );
                })}
              </div>
            ) : (
              <p className="mt-2 text-caption text-muted-foreground">Loading privacy blocklist…</p>
            )}
            {bridge?.tracking && blocklistReady ? (
              <div className="mt-2 flex items-center gap-2">
                <select
                  aria-label="Add blocked app"
                  value={selectedApp}
                  onChange={(event) => setSelectedApp(event.target.value)}
                  className="h-8 min-w-0 flex-1 rounded-lg border border-border bg-card px-2 text-caption text-foreground"
                >
                  <option value="">Choose an app…</option>
                  {runningApps
                    .filter(
                      (app) =>
                        !resolveBlockedIdentifiers(blocklist).some(
                          (identifier) =>
                            normalizeIdentifier(app.bundleId).includes(identifier) ||
                            normalizeIdentifier(app.name).includes(identifier),
                        ),
                    )
                    .map((app) => (
                      <option key={app.bundleId} value={app.bundleId}>
                        {app.name}
                      </option>
                    ))}
                </select>
                <button
                  type="button"
                  disabled={!selectedApp}
                  onClick={() => void addBlockedApp()}
                  className="h-8 rounded-lg border border-border bg-card px-2.5 text-caption font-medium text-foreground transition-colors hover:bg-hover disabled:opacity-50"
                >
                  Add app
                </button>
              </div>
            ) : bridge?.tracking ? null : (
              <p className="mt-2 text-caption text-muted-foreground">
                Editing the privacy blocklist is available in the desktop app.
              </p>
            )}
          </div>
          <div className="mt-3 border-t border-border-subtle pt-3" data-testid="stored-tracking-data">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-body text-foreground">Stored tracking data</p>
                <p className="text-caption text-muted-foreground">
                  Everything Reality Tracking has stored about your activity. Deleting is permanent.
                </p>
                <p className="mt-1 text-caption text-muted-foreground">
                  {pluralize(trackingChunks.length, 'chunk')} · {pluralize(trackingCards.length, 'card')}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setConfirmDeleteTracking(true)}
                className="h-8 shrink-0 rounded-lg border border-border bg-card px-2.5 text-caption font-medium text-destructive-text transition-colors hover:bg-destructive-surface"
              >
                Delete stored tracking data
              </button>
            </div>
          </div>
        </div>
        <Modal
          open={confirmDeleteTracking}
          onClose={() => setConfirmDeleteTracking(false)}
          label="Delete stored tracking data"
          className="max-w-md"
        >
          <h2 className="text-heading font-semibold text-foreground">Delete stored tracking data?</h2>
          <p className="mt-1 text-body text-muted-foreground">
            Everything Reality Tracking has stored about your activity. Deleting is permanent.
          </p>
          <div className="mt-4 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setConfirmDeleteTracking(false)}
              className="h-8 rounded-lg border border-border bg-card px-3 text-caption font-medium text-foreground transition-colors hover:bg-hover"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void deleteStoredTracking()}
              className="h-8 rounded-lg bg-destructive px-3 text-caption font-medium text-destructive-foreground"
            >
              Delete tracking data
            </button>
          </div>
        </Modal>
      </div>

      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-body font-semibold text-foreground">Keyboard shortcuts</h3>
          {hasOverrides ? (
            <button
              type="button"
              onClick={() => void resetShortcuts()}
              className="h-7 rounded-full border border-border bg-card px-2.5 text-caption font-medium text-foreground transition-colors hover:bg-hover"
            >
              Reset shortcuts
            </button>
          ) : null}
        </div>
        <div className="rounded-xl border border-border bg-card">
          {SHORTCUT_ACTIONS.map((action, index) => {
            const accelerator = shortcuts[action];
            const isRecording = recording === action;
            const registered = appInfo?.shortcutsRegistered?.[action];
            return (
              <div
                key={action}
                className={cn(
                  'flex items-center justify-between gap-3 px-4 py-3',
                  index > 0 && 'border-t border-border-subtle',
                )}
              >
                <div className="min-w-0">
                  <p className="text-body text-foreground">{shortcutActionLabel(action)}</p>
                  {registered === false && !isRecording ? (
                    <p className="text-caption text-destructive-text">Couldn&apos;t register — in use by another app</p>
                  ) : null}
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {isRecording ? (
                    <span className="text-caption font-medium text-foreground">Press keys… (Esc to cancel)</span>
                  ) : (
                    <span className="rounded-md border border-border bg-surface-1 px-2 py-1 font-mono text-caption text-foreground">
                      {formatAccelerator(accelerator, isMac)}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => setRecording(isRecording ? null : action)}
                    className="h-7 rounded-full border border-border bg-card px-2.5 text-caption font-medium text-foreground transition-colors hover:bg-hover"
                  >
                    {isRecording ? 'Cancel' : 'Change shortcut'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
        {hasOverrides ? (
          <p className="text-caption text-muted-foreground">
            Defaults: {SHORTCUT_ACTIONS.map((action) => `${shortcutActionLabel(action)} ${formatAccelerator(defaults[action], isMac)}`).join(' · ')}
          </p>
        ) : null}
      </div>

      <div className="flex flex-col gap-2">
        <h3 className="text-body font-semibold text-foreground">Launch</h3>
        <div className="flex items-center justify-between gap-4 rounded-xl border border-border bg-card px-4 py-3">
          <div>
            <p className="text-body text-foreground">Open at login</p>
            {!bridge ? <p className="text-caption text-muted-foreground">Available in the desktop app.</p> : null}
          </div>
          <Switch
            label="Open at login"
            checked={appSettings.desktop.openAtLogin}
            onChange={(checked) => void toggleOpenAtLogin(checked)}
          />
        </div>
      </div>
    </div>
  );
}
