import { Shield } from 'lucide-react';
import { toast } from 'sonner';
import {
  formatBudgetMinutes,
  shieldMinutesLeft,
  shieldTimeLeftCopy,
  type LockWindow,
} from '@superfocus/core';
import { useBlockingState, useBudgetSnapshot, useToolkitSettings } from '../../data/queries';
import { useAppEnvironment } from '../../environment';
import { useUiStore } from '../../state/uiStore';

const WINDOW_KIND_LABELS: Record<LockWindow['kind'], string> = {
  focus: 'Focus session',
  block: 'Protected time',
  sleep: 'Sleep',
  'top-thing': 'Top Thing',
};

const BUDGET_STATE_LABELS: Record<string, string> = {
  open: 'Open',
  reached: 'Closed for today',
  unlocked_for_today: 'Open for the rest of today',
  not_today: 'Not scheduled today',
};

export function BlockingCard() {
  const { bridge } = useAppEnvironment();
  const openSettings = useUiStore((state) => state.openSettings);
  const toolkit = useToolkitSettings().data;
  const blockingState = useBlockingState().data;
  const budget = useBudgetSnapshot().data;

  const blockingEnabled = toolkit?.extensions.distractionBlocking ?? false;
  const budgetEnabled = toolkit?.extensions.attentionBudget ?? false;
  if (!blockingEnabled && !budgetEnabled) return null;

  const nowMs = Date.now();
  const activeWindows = blockingState?.activeWindows ?? [];
  const activeStatuses = (budget?.statuses ?? []).filter((status) => status.activeToday);
  const closedCount = budgetEnabled ? activeStatuses.filter((status) => status.state === 'reached').length : 0;
  const canUnlockEarly = Boolean(bridge?.blocking) && (activeWindows.length > 0 || closedCount > 0);

  const unlockEarly = async () => {
    if (!bridge?.blocking) return;
    const shown = await bridge.blocking.showShield();
    if (!shown) toast('Nothing is blocked right now.');
  };

  return (
    <section aria-label="Blocking and budget" className="flex flex-col gap-3 rounded-xl border border-border bg-surface-1 p-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-1.5 text-body font-semibold text-foreground">
          <Shield className="size-4" aria-hidden="true" />
          Distraction blocking
        </h2>
        <div className="flex items-center gap-1.5">
          {blockingEnabled ? (
            <button
              type="button"
              onClick={() => openSettings('blocking')}
              className="h-7 rounded-full border border-border bg-card px-2.5 text-caption font-medium text-foreground hover:bg-hover"
            >
              Manage blocking
            </button>
          ) : null}
          {budgetEnabled ? (
            <button
              type="button"
              onClick={() => openSettings('budget')}
              className="h-7 rounded-full border border-border bg-card px-2.5 text-caption font-medium text-foreground hover:bg-hover"
            >
              Manage budget
            </button>
          ) : null}
        </div>
      </div>

      {blockingEnabled ? (
        <div className="flex flex-col gap-1">
          <h3 className="text-caption font-medium text-muted-foreground">Locks right now</h3>
          {activeWindows.length === 0 ? (
            <p className="text-caption text-muted-foreground">Nothing is blocked right now.</p>
          ) : (
            <ul aria-label="Active locks" className="flex flex-col gap-1">
              {activeWindows.map((window) => {
                const minutes = shieldMinutesLeft(window.endMs, nowMs);
                return (
                  <li
                    key={window.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-border-subtle bg-card px-2.5 py-1.5 text-caption"
                  >
                    <span className="min-w-0 truncate text-body text-foreground">{window.title}</span>
                    <span className="shrink-0 text-muted-foreground">
                      {WINDOW_KIND_LABELS[window.kind]}
                      {minutes !== null ? ` · ${shieldTimeLeftCopy(minutes)}` : ''}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      ) : null}

      {budgetEnabled ? (
        <div className="flex flex-col gap-1">
          <h3 className="text-caption font-medium text-muted-foreground">Attention budget today</h3>
          {activeStatuses.length === 0 ? (
            <p className="text-caption text-muted-foreground">No budget limits today.</p>
          ) : (
            <ul aria-label="Budget today" className="flex flex-col gap-1">
              {activeStatuses.map((status) => (
                <li
                  key={status.limit.id}
                  className="flex items-center justify-between gap-2 rounded-lg border border-border-subtle bg-card px-2.5 py-1.5 text-caption"
                >
                  <span className="min-w-0 truncate text-body text-foreground">{status.title}</span>
                  <span className="shrink-0 text-muted-foreground">
                    {formatBudgetMinutes(status.usedSeconds)} of{' '}
                    {formatBudgetMinutes(status.allowedSeconds)} · {BUDGET_STATE_LABELS[status.state] ?? status.state}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={!canUnlockEarly}
          onClick={() => void unlockEarly()}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-card px-3 text-caption font-medium text-foreground hover:bg-hover disabled:opacity-40"
        >
          Unlock distractions early
        </button>
        {!bridge?.blocking ? (
          <span className="text-caption text-muted-foreground">Available in the desktop app.</span>
        ) : null}
      </div>
    </section>
  );
}
