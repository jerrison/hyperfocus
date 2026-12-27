import { useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  clearTopThing,
  forceUnlockTopThing,
  saveTopThingSettings,
  toDateKey,
  topThingHistory,
  topThingHistorySummary,
  topThingLockPreset,
  type BlockingPresetId,
  type TopThingDay,
} from '@superfocus/core';
import { useLocalStore } from '../../data/LocalStoreContext';
import {
  useBlockingPresets,
  useBlockingState,
  useSaveToolkitSettings,
  useTasks,
  useToolkitSettings,
  useTopThingDays,
  useTopThingSettings,
} from '../../data/queries';
import { formatShortDate } from '../../lib/format';
import { Switch } from '../ui/Switch';

const HISTORY_LABELS: Record<string, string> = {
  done: 'Done',
  planned: 'Planned',
  missed: 'Missed',
  notPlanned: '—',
};

export function TopThingSettingsTab() {
  const store = useLocalStore();
  const queryClient = useQueryClient();
  const settings = useTopThingSettings().data;
  const days = useTopThingDays().data ?? [];
  const presets = useBlockingPresets().data ?? [];
  const tasks = useTasks().data ?? [];
  const blockingState = useBlockingState().data;
  const toolkit = useToolkitSettings().data;
  const saveToolkit = useSaveToolkitSettings();

  const queue = useRef<Promise<void>>(Promise.resolve());
  const todayKey = toDateKey(new Date());

  const refresh = async () => {
    await queryClient.invalidateQueries();
  };

  const enqueue = (task: () => Promise<void>): Promise<void> => {
    const next = queue.current.then(task, task);
    queue.current = next.catch(() => undefined);
    return next;
  };

  if (!settings || !toolkit) return null;

  const enabled = toolkit.extensions.topThing;
  const today = days.find((day) => day.date === todayKey) ?? null;
  const task = today ? tasks.find((item) => item.id === today.taskId) ?? null : null;
  const history = topThingHistory(days, todayKey);
  const summary = topThingHistorySummary(history);
  const lockedNow = blockingState?.activeWindows.some((window) => window.kind === 'top-thing') ?? false;

  const toggleExtension = async (next: boolean) => {
    const current = queryClient.getQueryData<typeof toolkit>(['toolkitSettings']) ?? toolkit;
    await saveToolkit.mutateAsync({ ...current, extensions: { ...current.extensions, topThing: next } });
    toast(next ? 'Top Thing turned on' : 'Top Thing turned off');
  };

  const patchSettings = (patch: Partial<Omit<typeof settings, 'id'>>) =>
    enqueue(async () => {
      await saveTopThingSettings(store, patch);
      await refresh();
    });

  const clearToday = async () => {
    await clearTopThing(store, todayKey);
    await refresh();
    toast('Today’s top thing is cleared');
  };

  const forceUnlock = async () => {
    await forceUnlockTopThing(store, todayKey);
    await refresh();
    toast('Today’s top thing is cleared and your apps and sites open now.');
  };

  const stateLabel = (day: TopThingDay): string => {
    if (day.state === 'done') return 'Done';
    if (!topThingLockPreset(day, settings, presets)) return 'Planned · not locking';
    return 'Planned · locking';
  };

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h2 className="text-heading-lg font-semibold text-foreground">Top Thing</h2>
        <p className="mt-1 text-body text-muted-foreground">
          Promise your coach one task a day and lock distractions until it is done.
        </p>
      </div>

      <div className="flex items-center justify-between gap-4 rounded-xl border border-border bg-card px-4 py-3">
        <div>
          <p className="text-body text-foreground">Turn on Top Thing</p>
          <p className="text-caption text-muted-foreground">Adds the Top Thing card on the Focus page and locks distractions until it is done.</p>
        </div>
        <Switch label="Turn on Top Thing" checked={enabled} onChange={(next) => void toggleExtension(next)} />
      </div>

      <div className="flex flex-col gap-2">
        <h3 className="text-body font-semibold text-foreground">Today&apos;s top thing</h3>
        <div className="flex flex-col gap-2 rounded-xl border border-border bg-card px-4 py-3">
          {today && task ? (
            <>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate text-body font-medium text-foreground">{task.title}</p>
                  <p className="text-caption text-muted-foreground">{stateLabel(today)}</p>
                </div>
                <button
                  type="button"
                  onClick={() => void clearToday()}
                  className="h-8 shrink-0 rounded-full border border-border bg-card px-3 text-caption font-medium text-foreground hover:bg-hover"
                >
                  Remove as top thing
                </button>
              </div>
              {today.doneNote ? (
                <p className="rounded-lg bg-surface-1 px-3 py-2 text-caption text-foreground">{today.doneNote}</p>
              ) : null}
            </>
          ) : (
            <p className="text-caption text-muted-foreground">
              No top thing yet. Pick one on the Focus page.
            </p>
          )}
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <h3 className="text-body font-semibold text-foreground">Settings</h3>
        <div className="rounded-xl border border-border bg-card">
          <div className="flex items-center justify-between gap-4 px-4 py-3">
            <div>
              <p className="text-body text-foreground">Ask what you got done</p>
              <p className="text-caption text-muted-foreground">Share a line when you mark the Top Thing done. It is saved in your Journal too.</p>
            </div>
            <Switch
              label="Ask what you got done"
              checked={settings.doneNote}
              onChange={(next) => void patchSettings({ doneNote: next })}
            />
          </div>
          <div className="flex items-center justify-between gap-4 border-t border-border-subtle px-4 py-3">
            <div>
              <p className="text-body text-foreground">Lock distractions until it&apos;s done</p>
              <p className="text-caption text-muted-foreground">
                Uses the preset below, or the first preset that locks during Top Thing. Nothing locks if no preset is
                marked for Top Thing.
              </p>
            </div>
            <Switch
              label="Lock distractions until it's done"
              checked={settings.keepClosed}
              onChange={(next) => void patchSettings({ keepClosed: next })}
            />
          </div>
          <div className="flex items-center justify-between gap-4 border-t border-border-subtle px-4 py-3">
            <label htmlFor="top-thing-preset" className="text-body text-foreground">
              Preset
            </label>
            <select
              id="top-thing-preset"
              aria-label="Top Thing preset"
              value={settings.presetId ?? ''}
              onChange={(event) =>
                void patchSettings({ presetId: (event.target.value || null) as BlockingPresetId | null })
              }
              className="h-8 max-w-56 rounded-lg border border-border bg-card px-2 text-caption text-foreground outline-none focus-visible:border-focus"
            >
              <option value="">First preset that locks during Top Thing</option>
              {presets.map((preset) => (
                <option key={preset.id} value={preset.id}>
                  {preset.name}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <h3 className="text-body font-semibold text-foreground">Last 7 days</h3>
        <div className="rounded-xl border border-border bg-card px-4 py-3">
          <p className="text-caption text-muted-foreground">
            Last 7 days · set on {summary.setOn}, done on {summary.doneOn}
          </p>
          <ul aria-label="Top Thing history" className="mt-2 flex flex-col gap-1">
            {history.map((entry) => (
              <li key={entry.date} className="flex items-center justify-between gap-2 text-caption">
                <span className="text-muted-foreground">{formatShortDate(entry.date)}</span>
                <span
                  className={
                    entry.state === 'done'
                      ? 'font-medium text-success-text'
                      : entry.state === 'missed'
                        ? 'text-destructive-text'
                        : 'text-foreground'
                  }
                >
                  {HISTORY_LABELS[entry.state] ?? entry.state}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <h3 className="text-body font-semibold text-foreground">Force unlock?</h3>
        <div className="flex flex-col gap-2 rounded-xl border border-border bg-card px-4 py-3">
          <p className="text-body text-foreground">
            {lockedNow ? "Stuck behind today's lock? Open your apps and sites now." : 'Nothing is locked right now.'}
          </p>
          <p className="text-caption text-muted-foreground">
            Today&apos;s top thing is cleared and your apps and sites open now.
          </p>
          <div>
            <button
              type="button"
              disabled={!today}
              onClick={() => void forceUnlock()}
              className="h-8 rounded-full border border-border bg-card px-3 text-caption font-medium text-foreground hover:bg-hover disabled:opacity-40"
            >
              Clear today&apos;s top thing
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
