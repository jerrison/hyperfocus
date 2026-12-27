import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import {
  budgetLimitApps,
  budgetLimitTitle,
  budgetLimitWebsites,
  budgetStatusForDay,
  budgetWeekdaysLabel,
  createBudgetLimit,
  deleteBudgetLimit,
  forceUnlockBudgetToday,
  formatBudgetMinutes,
  getAttentionBudgetDay,
  getAttentionBudgetSettings,
  normalizeWebsite,
  saveAttentionBudgetDay,
  toDateKey,
  updateBudgetLimit,
  type AttentionBudgetItem,
  type AttentionBudgetLimit,
  type AttentionBudgetLimitId,
  type InstalledAppInfo,
} from '@superfocus/core';
import { useLocalStore } from '../../data/LocalStoreContext';
import {
  useAttentionBudgetDay,
  useAttentionBudgetSettings,
  useBudgetSnapshot,
  useSaveToolkitSettings,
  useToolkitSettings,
} from '../../data/queries';
import { useAppEnvironment } from '../../environment';
import { cn } from '../../lib/cn';
import { Switch } from '../ui/Switch';

const WEEKDAYS: readonly { value: number; short: string; label: string }[] = [
  { value: 0, short: 'S', label: 'Sunday' },
  { value: 1, short: 'M', label: 'Monday' },
  { value: 2, short: 'T', label: 'Tuesday' },
  { value: 3, short: 'W', label: 'Wednesday' },
  { value: 4, short: 'T', label: 'Thursday' },
  { value: 5, short: 'F', label: 'Friday' },
  { value: 6, short: 'S', label: 'Saturday' },
];

const STATE_LABELS: Record<string, string> = {
  open: 'Open',
  reached: 'Closed for today',
  unlocked_for_today: 'Open for the rest of today',
  not_today: 'Not scheduled today',
};

export function BudgetSettingsTab() {
  const store = useLocalStore();
  const queryClient = useQueryClient();
  const { bridge } = useAppEnvironment();
  const settings = useAttentionBudgetSettings().data;
  const snapshot = useBudgetSnapshot().data;
  const toolkit = useToolkitSettings().data;
  const saveToolkit = useSaveToolkitSettings();
  const todayKey = snapshot?.dateKey ?? toDateKey(new Date());
  const day = useAttentionBudgetDay(todayKey).data ?? snapshot?.day ?? null;

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [websiteInput, setWebsiteInput] = useState('');
  const [installedApps, setInstalledApps] = useState<InstalledAppInfo[]>([]);
  const [appSelection, setAppSelection] = useState('');
  const [manualAppName, setManualAppName] = useState('');
  const [manualBundleId, setManualBundleId] = useState('');
  const queue = useRef<Promise<void>>(Promise.resolve());

  const limits = settings?.limits ?? [];
  const selected = limits.find((limit) => limit.id === selectedId) ?? limits[0] ?? null;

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
    return () => {
      cancelled = true;
    };
  }, [bridge]);

  if (!settings || !toolkit || !snapshot) return null;

  const enabled = toolkit.extensions.attentionBudget;
  const statuses = budgetStatusForDay(settings, day ?? snapshot.day, snapshot.dateKey);
  const closedCount = statuses.filter((status) => status.state === 'reached').length;

  const toggleExtension = async (next: boolean) => {
    const current = queryClient.getQueryData<typeof toolkit>(['toolkitSettings']) ?? toolkit;
    await saveToolkit.mutateAsync({ ...current, extensions: { ...current.extensions, attentionBudget: next } });
    toast(next ? 'Attention Budget turned on' : 'Attention Budget turned off');
  };

  const addLimit = () =>
    enqueue(async () => {
      const limit = await createBudgetLimit(store, { limitMinutes: 30, items: [] }, new Date());
      setSelectedId(limit.id);
      await refresh();
    });

  const patchLimit = (
    limitId: AttentionBudgetLimitId,
    update: (current: AttentionBudgetLimit) => Partial<Omit<AttentionBudgetLimit, 'id' | 'createdAt'>>,
  ) =>
    enqueue(async () => {
      const currentSettings = await getAttentionBudgetSettings(store);
      const current = currentSettings.limits.find((limit) => limit.id === limitId);
      if (!current) return;
      await updateBudgetLimit(store, limitId, update(current), new Date());
      await refresh();
    });

  const removeLimit = (limit: AttentionBudgetLimit) =>
    enqueue(async () => {
      await deleteBudgetLimit(store, limit.id);
      if (selectedId === limit.id) setSelectedId(null);
      await refresh();
      toast('Limit deleted');
    });

  const toggleWeekday = async (limit: AttentionBudgetLimit, weekday: number) => {
    await patchLimit(limit.id, (current) => ({
      weekdays: current.weekdays.includes(weekday)
        ? current.weekdays.filter((dayValue) => dayValue !== weekday)
        : [...current.weekdays, weekday].sort((a, b) => a - b),
    }));
  };

  const addWebsite = async () => {
    if (!selected) return;
    const normalized = normalizeWebsite(websiteInput);
    if (!normalized) {
      toast('Enter a website like x.com');
      return;
    }
    if (budgetLimitWebsites(selected).includes(normalized)) {
      setWebsiteInput('');
      return;
    }
    await patchLimit(selected.id, (current) => ({
      items: current.items.some((item) => item.kind === 'website' && item.urlPattern === normalized)
        ? current.items
        : [...current.items, { kind: 'website', urlPattern: normalized }],
    }));
    setWebsiteInput('');
  };

  const removeWebsite = async (website: string) => {
    if (!selected) return;
    await patchLimit(selected.id, (current) => ({
      items: current.items.filter((item) => !(item.kind === 'website' && item.urlPattern === website)),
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
    if (budgetLimitApps(selected).some((app) => app.bundleId.toLowerCase() === bundleId.toLowerCase())) return;
    const item: AttentionBudgetItem = { kind: 'desktop_app', bundleId, name, icon: fromList?.icon ?? null };
    await patchLimit(selected.id, (current) => ({
      items: [
        ...current.items.filter(
          (existing) => !(existing.kind === 'desktop_app' && existing.bundleId.toLowerCase() === bundleId.toLowerCase()),
        ),
        item,
      ],
    }));
    setAppSelection('');
    setManualAppName('');
    setManualBundleId('');
  };

  const removeDesktopApp = async (bundleId: string) => {
    if (!selected) return;
    await patchLimit(selected.id, (current) => ({
      items: current.items.filter((item) => !(item.kind === 'desktop_app' && item.bundleId === bundleId)),
    }));
  };

  const forceUnlock = () =>
    enqueue(async () => {
      if (bridge?.blocking) {
        await bridge.blocking.forceUnlockBudget();
      } else {
        const currentSettings = await getAttentionBudgetSettings(store);
        const currentDay = await getAttentionBudgetDay(store, snapshot.dateKey);
        const next = forceUnlockBudgetToday(currentSettings, currentDay, snapshot.dateKey, new Date());
        await saveAttentionBudgetDay(store, next);
      }
      await refresh();
      toast('Your closed apps and sites open again for the rest of today.');
    });

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h2 className="text-heading-lg font-semibold text-foreground">Attention Budget</h2>
        <p className="mt-1 text-body text-muted-foreground">
          A daily allowance of minutes for distracting apps and websites.
        </p>
      </div>

      <div className="flex items-center justify-between gap-4 rounded-xl border border-border bg-card px-4 py-3">
        <div>
          <p className="text-body text-foreground">Turn on Attention Budget</p>
          <p className="text-caption text-muted-foreground">Tracks usage and closes apps and sites when a limit runs out.</p>
        </div>
        <Switch label="Turn on Attention Budget" checked={enabled} onChange={(next) => void toggleExtension(next)} />
      </div>

      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-body font-semibold text-foreground">Daily limits</h3>
          <button
            type="button"
            onClick={() => void addLimit()}
            className="inline-flex h-8 items-center gap-1.5 rounded-full bg-primary px-3 text-caption font-medium text-primary-foreground hover:bg-primary-hover"
          >
            <Plus className="size-3.5" aria-hidden="true" />
            Add limit
          </button>
        </div>
        {limits.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-caption text-muted-foreground">
            No limits yet. Add the apps and sites you want a daily allowance for.
          </p>
        ) : (
          <ul aria-label="Budget limits" className="flex flex-col gap-2">
            {limits.map((limit) => {
              const status = statuses.find((item) => item.limit.id === limit.id);
              const isSelected = selected?.id === limit.id;
              return (
                <li
                  key={limit.id}
                  data-limit-id={limit.id}
                  className={cn(
                    'rounded-xl border bg-card px-4 py-3 transition-colors',
                    isSelected ? 'border-primary' : 'border-border',
                  )}
                >
                  <div className="flex items-start justify-between gap-3">
                    <button type="button" onClick={() => setSelectedId(limit.id)} className="min-w-0 flex-1 text-left">
                      <p className="truncate text-body font-medium text-foreground">{budgetLimitTitle(limit)}</p>
                      <p className="text-caption text-muted-foreground">
                        {formatBudgetMinutes(limit.limitMinutes * 60)} · {budgetWeekdaysLabel(limit.weekdays)}
                        {status ? ` · ${STATE_LABELS[status.state] ?? status.state}` : ''}
                      </p>
                    </button>
                    <div className="flex shrink-0 items-center gap-2">
                      <Switch
                        label={`Enable ${budgetLimitTitle(limit)}`}
                        checked={limit.enabled}
                        onChange={(next) => void patchLimit(limit.id, () => ({ enabled: next }))}
                      />
                      <button
                        type="button"
                        aria-label={`Delete ${budgetLimitTitle(limit)}`}
                        onClick={() => void removeLimit(limit)}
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
        <section aria-label="Limit editor" className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="budget-limit-name" className="text-caption font-medium text-muted-foreground">
              Name
            </label>
            <input
              key={selected.id}
              id="budget-limit-name"
              aria-label="Limit name"
              defaultValue={selected.name}
              placeholder="e.g. Social"
              onChange={(event) => void patchLimit(selected.id, () => ({ name: event.target.value }))}
              className="h-8 rounded-lg border border-border bg-card px-2.5 text-body text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-focus"
            />
          </div>

          <div className="flex items-center justify-between gap-4">
            <label htmlFor="budget-limit-minutes" className="text-body text-foreground">
              Minutes per day
            </label>
            <input
              key={selected.id}
              id="budget-limit-minutes"
              aria-label="Minutes per day"
              type="number"
              min={1}
              max={1440}
              defaultValue={selected.limitMinutes}
              onChange={(event) => {
                const value = Number.parseInt(event.target.value, 10);
                if (!Number.isFinite(value)) return;
                const clamped = Math.min(1440, Math.max(1, value));
                if (String(clamped) !== event.target.value) event.target.value = String(clamped);
                void patchLimit(selected.id, () => ({ limitMinutes: clamped }));
              }}
              className="h-8 w-24 rounded-lg border border-border bg-card px-2.5 text-right text-body tabular-nums text-foreground outline-none focus-visible:border-focus"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-caption font-medium text-muted-foreground">Days</span>
            <div role="group" aria-label="Days" className="flex items-center gap-1">
              {WEEKDAYS.map((weekday) => (
                <button
                  key={weekday.value}
                  type="button"
                  aria-label={weekday.label}
                  aria-pressed={selected.weekdays.includes(weekday.value)}
                  onClick={() => void toggleWeekday(selected, weekday.value)}
                  className={cn(
                    'size-8 rounded-full text-caption font-medium transition-colors',
                    selected.weekdays.includes(weekday.value)
                      ? 'bg-primary text-primary-foreground'
                      : 'bg-secondary text-muted-foreground hover:text-foreground',
                  )}
                >
                  {weekday.short}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-caption font-medium text-muted-foreground">Websites</span>
            {budgetLimitWebsites(selected).length === 0 ? (
              <p className="text-caption text-muted-foreground">No websites yet.</p>
            ) : (
              <ul aria-label="Limit websites" className="flex flex-wrap gap-1.5">
                {budgetLimitWebsites(selected).map((website) => (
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
            {budgetLimitApps(selected).length === 0 ? (
              <p className="text-caption text-muted-foreground">No desktop apps yet.</p>
            ) : (
              <ul aria-label="Limit desktop apps" className="flex flex-col gap-1">
                {budgetLimitApps(selected).map((app) => (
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
                    .filter((app) => !budgetLimitApps(selected).some((item) => item.bundleId === app.bundleId))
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
        <h3 className="text-body font-semibold text-foreground">Today</h3>
        <div className="rounded-xl border border-border bg-card">
          {statuses.length === 0 ? (
            <p className="px-4 py-3 text-caption text-muted-foreground">No limits yet.</p>
          ) : (
            statuses.map((status, index) => (
              <div
                key={status.limit.id}
                className={cn('flex items-center justify-between gap-3 px-4 py-3', index > 0 && 'border-t border-border-subtle')}
              >
                <div className="min-w-0">
                  <p className="truncate text-body text-foreground">{status.title}</p>
                  <p className="text-caption text-muted-foreground">
                    {formatBudgetMinutes(status.usedSeconds)} of {formatBudgetMinutes(status.allowedSeconds)} used ·{' '}
                    {STATE_LABELS[status.state] ?? status.state}
                  </p>
                </div>
                <span className="shrink-0 text-caption tabular-nums text-muted-foreground">
                  {status.activeToday ? `${formatBudgetMinutes(status.remainingSeconds)} left` : '—'}
                </span>
              </div>
            ))
          )}
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <h3 className="text-body font-semibold text-foreground">Force unlock?</h3>
        <div className="flex flex-col gap-2 rounded-xl border border-border bg-card px-4 py-3">
          <p className="text-body text-foreground">
            {closedCount > 0
              ? 'Stuck behind a closed budget? Reopen your apps and sites for today.'
              : 'Nothing is closed right now.'}
          </p>
          <p className="text-caption text-muted-foreground">
            Your closed apps and sites open again for the rest of today.
          </p>
          <div>
            <button
              type="button"
              disabled={closedCount === 0}
              onClick={() => void forceUnlock()}
              className="h-8 rounded-full border border-border bg-card px-3 text-caption font-medium text-foreground hover:bg-hover disabled:opacity-40"
            >
              Reopen apps and sites today
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
