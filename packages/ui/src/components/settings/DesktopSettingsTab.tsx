import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  SHORTCUT_ACTIONS,
  acceleratorFromKeyEvent,
  defaultShortcuts,
  effectiveShortcuts,
  findShortcutConflict,
  formatAccelerator,
  saveAppSettings,
  shortcutActionLabel,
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
} from '../../data/queries';
import { isMacPlatform, useAppEnvironment } from '../../environment';
import { cn } from '../../lib/cn';
import type { DesktopAppInfo } from '../../lib/windows';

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

  const toggleRealityTracking = async (enabled: boolean) => {
    const current = queryClient.getQueryData<typeof toolkit>(queryKeys.toolkitSettings) ?? toolkit;
    await saveToolkit.mutateAsync({ ...current, extensions: { ...current.extensions, realityTracking: enabled } });
    toast(enabled ? 'Reality Tracking turned on' : 'Reality Tracking turned off');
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

  const permissionLabel = (value: string | undefined): string => {
    if (!value) return 'Unknown';
    if (value === 'granted') return 'Granted';
    if (value === 'denied') return 'Denied';
    if (value === 'restricted') return 'Restricted';
    if (value === 'not-determined') return 'Not asked yet';
    return value;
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
              <p className="text-caption text-muted-foreground">
                {isMac ? 'A small card in the top right and in the menu bar' : 'A small card in the top right and in the system tray'}
              </p>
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
              <p className="text-caption text-muted-foreground">
                {isMac
                  ? 'Needs Screen Recording and Accessibility permissions.'
                  : platform === 'win32'
                    ? 'Uses screen capture on Windows; no extra permissions needed.'
                    : 'Needs screen capture permissions.'}
              </p>
            </div>
            <Switch
              label="Track what you work on during focus"
              checked={toolkit.extensions.realityTracking}
              onChange={(checked) => void toggleRealityTracking(checked)}
            />
          </div>
          <p className="mt-2 text-caption text-muted-foreground">
            {bridge
              ? platform === 'win32'
                ? 'No extra permissions needed on Windows.'
                : `Screen Recording: ${permissionLabel(appInfo?.screenPermission)} · Accessibility: ${
                    appInfo ? (appInfo.accessibilityPermission ? 'Granted' : 'Not granted') : 'Unknown'
                  }`
              : 'Available in the desktop app.'}
          </p>
        </div>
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
