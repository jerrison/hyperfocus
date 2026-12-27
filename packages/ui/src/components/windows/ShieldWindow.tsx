import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Shield, Timer } from 'lucide-react';
import {
  REASON_MAX_LENGTH,
  SHIELD_COPY,
  formatUnlockUntil,
  shieldMinutesLeft,
  shieldTimeLeftCopy,
  type ShieldBudgetData,
  type ShieldCommand,
  type ShieldLockData,
  type ShieldWindowData,
} from '@superfocus/core';
import type { DesktopBridge } from '../../lib/windows';

export interface ShieldWindowProps {
  bridge?: DesktopBridge;
  data?: ShieldWindowData | null;
  onCommand?: (command: ShieldCommand) => void | Promise<void>;
}

type Stage = 'locked' | 'reason' | 'offline';

function lockTitle(data: ShieldLockData): string {
  if (data.window.kind === 'top-thing') return SHIELD_COPY.topThingTitle(data.window.title);
  return data.window.title;
}

function lockSubline(data: ShieldLockData, nowMs: number): string | null {
  if (data.window.kind === 'focus') return SHIELD_COPY.focusLockedNote;
  if (data.window.kind === 'top-thing') return SHIELD_COPY.topThingSubline(data.appName);
  if (data.window.mode === 'allow') return SHIELD_COPY.allowOnlyNote(data.window.presetName);
  const minutes = shieldMinutesLeft(data.window.endMs, nowMs);
  if (minutes !== null) return shieldTimeLeftCopy(minutes);
  return data.holdSeconds !== null ? SHIELD_COPY.holdHint(data.holdSeconds) : null;
}

export function ShieldWindow({ bridge, data: initialData = null, onCommand }: ShieldWindowProps) {
  const [data, setData] = useState<ShieldWindowData | null>(initialData);
  const [stage, setStage] = useState<Stage>(initialData?.unlockState === 'offline' ? 'offline' : 'locked');
  const [reason, setReason] = useState('');
  const [holdProgress, setHoldProgress] = useState(0);
  const [holdRemaining, setHoldRemaining] = useState(0);
  const [announcement, setAnnouncement] = useState('');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const contentRef = useRef<HTMLDivElement>(null);
  const holdTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  const holdStartedAt = useRef<number | null>(null);
  const lastCommand = useRef<ShieldCommand | null>(null);

  const resetFor = useCallback((next: ShieldWindowData | null) => {
    if (holdTimer.current) clearInterval(holdTimer.current);
    holdTimer.current = null;
    holdStartedAt.current = null;
    setData(next);
    setReason('');
    setHoldProgress(0);
    setHoldRemaining(0);
    setAnnouncement('');
    if (next?.unlockState === 'offline' || next?.unlockState === 'failed') {
      setStage('offline');
    } else {
      setStage('locked');
      lastCommand.current = null;
    }
  }, []);

  useEffect(() => {
    if (initialData !== undefined) resetFor(initialData);
  }, [initialData, resetFor]);

  useEffect(() => {
    const unsubscribe = bridge?.shield?.onData?.((next) => resetFor(next));
    void bridge?.shield?.ready?.();
    return () => unsubscribe?.();
  }, [bridge, resetFor]);

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (data?.theme) {
      const root = document.documentElement;
      root.classList.toggle('dark', data.theme === 'dark');
      root.setAttribute('data-theme', data.theme);
      root.style.colorScheme = data.theme;
    }
  }, [data?.theme]);

  const stopHold = useCallback(() => {
    if (holdTimer.current) clearInterval(holdTimer.current);
    holdTimer.current = null;
    holdStartedAt.current = null;
    setHoldProgress(0);
    setHoldRemaining(0);
  }, []);

  useEffect(() => stopHold, [stopHold]);

  useEffect(() => {
    const node = contentRef.current;
    if (!node || !bridge?.shield) return;
    const report = () => {
      const height = Math.max(140, Math.ceil(node.scrollHeight));
      void bridge.shield?.resize(height);
    };
    report();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(report);
    observer.observe(node);
    return () => observer.disconnect();
  }, [bridge, data, stage]);

  const send = useCallback(
    (command: ShieldCommand) => {
      lastCommand.current = command;
      if (onCommand) {
        void onCommand(command);
        return;
      }
      void bridge?.shield?.sendCommand(command);
    },
    [bridge, onCommand],
  );

  const holdSeconds = data?.holdSeconds ?? null;

  const startHold = useCallback(() => {
    if (!data || holdSeconds === null || holdTimer.current) return;
    const totalMs = holdSeconds * 1000;
    holdStartedAt.current = Date.now();
    setAnnouncement(SHIELD_COPY.holdAnnounceStart);
    setHoldRemaining(holdSeconds);
    holdTimer.current = setInterval(() => {
      const startedAt = holdStartedAt.current;
      if (startedAt === null) return;
      const elapsed = Date.now() - startedAt;
      const progress = Math.min(1, elapsed / totalMs);
      const remaining = Math.max(0, Math.ceil((totalMs - elapsed) / 1000));
      setHoldProgress(progress);
      setHoldRemaining(remaining);
      if (remaining === 5 && progress < 1) setAnnouncement(SHIELD_COPY.holdAnnounceHalf);
      if (elapsed >= totalMs) {
        stopHold();
        setAnnouncement('');
        setStage('reason');
      }
    }, 50);
  }, [data, holdSeconds, stopHold]);

  const cancelHold = useCallback(() => {
    if (!holdTimer.current) return;
    stopHold();
    setAnnouncement(SHIELD_COPY.holdAnnounceCancel);
  }, [stopHold]);

  const holdButton = useMemo(() => {
    const holding = holdProgress > 0;
    return (
      <button
        type="button"
        data-testid="shield-hold-button"
        aria-label={holding ? SHIELD_COPY.holdButtonActive(holdRemaining) : SHIELD_COPY.holdButton}
        onPointerDown={(event) => {
          event.preventDefault();
          startHold();
        }}
        onPointerUp={cancelHold}
        onPointerLeave={cancelHold}
        onPointerCancel={cancelHold}
        onKeyDown={(event) => {
          if (event.key === ' ' || event.key === 'Enter') {
            event.preventDefault();
            startHold();
          }
        }}
        onKeyUp={(event) => {
          if (event.key === ' ' || event.key === 'Enter') cancelHold();
        }}
        className="relative w-full overflow-hidden rounded-xl bg-foreground px-4 py-2.5 text-body font-semibold text-background transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span
          className="absolute inset-y-0 left-0 bg-primary/40 transition-[width] duration-75 ease-linear"
          style={{ width: `${Math.round(holdProgress * 100)}%` }}
          aria-hidden="true"
        />
        <span className="relative">
          {holdProgress > 0 ? SHIELD_COPY.holdButtonActive(holdRemaining) : SHIELD_COPY.holdButton}
        </span>
      </button>
    );
  }, [cancelHold, holdProgress, holdRemaining, startHold]);

  if (!data) {
    return <div data-testid="shield-window" data-kind="empty" className="min-h-0" />;
  }

  const appBadge = (
    <div className="flex items-center justify-center gap-2">
      {data.appIcon ? (
        <img src={data.appIcon} alt="" className="size-8 rounded-lg" />
      ) : (
        <span className="flex size-8 items-center justify-center rounded-lg bg-secondary text-foreground">
          <Shield className="size-4" aria-hidden="true" />
        </span>
      )}
      <span className="max-w-[240px] truncate text-caption font-medium text-muted-foreground">{data.appName}</span>
    </div>
  );

  const offlineView = (
    <div className="flex flex-col gap-3 text-center">
      <h1 className="text-heading font-semibold text-foreground">{SHIELD_COPY.couldNotUnlock}</h1>
      <p className="text-caption text-muted-foreground">{SHIELD_COPY.unlockAnywayMac}</p>
      <div className="flex flex-col gap-2">
        <button
          type="button"
          onClick={() => {
            if (lastCommand.current) send(lastCommand.current);
          }}
          className="w-full rounded-xl bg-foreground px-4 py-2.5 text-body font-semibold text-background hover:opacity-90"
        >
          {SHIELD_COPY.retry}
        </button>
        <button
          type="button"
          onClick={() => send({ type: 'unlockLocal' })}
          className="w-full rounded-xl border border-border bg-card px-4 py-2.5 text-body font-medium text-foreground hover:bg-hover"
        >
          {SHIELD_COPY.unlockAnyway}
        </button>
        <button
          type="button"
          onClick={() => send({ type: 'dismiss' })}
          className="w-full rounded-xl px-4 py-2 text-caption font-medium text-muted-foreground hover:bg-hover hover:text-foreground"
        >
          {SHIELD_COPY.keepBlocking}
        </button>
      </div>
    </div>
  );

  const reasonView = (kind: 'lock' | 'budget') => {
    const trimmed = reason.trim();
    const submit = () => {
      if (!trimmed) return;
      if (kind === 'lock') send({ type: 'unlock', reason: trimmed });
      else send({ type: 'unlockBudgetToday', reason: trimmed });
    };
    return (
      <div className="flex flex-col gap-3">
        <label className="flex flex-col gap-1.5 text-left">
          <span className="text-caption font-medium text-foreground">
            {kind === 'lock' ? SHIELD_COPY.reasonLabel : SHIELD_COPY.budgetReasonLabel}
          </span>
          <textarea
            autoFocus
            aria-label={kind === 'lock' ? SHIELD_COPY.reasonLabel : SHIELD_COPY.budgetReasonLabel}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            placeholder={kind === 'lock' ? SHIELD_COPY.reasonPlaceholder : SHIELD_COPY.budgetReasonPlaceholder}
            rows={3}
            maxLength={REASON_MAX_LENGTH}
            className="w-full resize-none rounded-xl border border-border bg-card px-3 py-2 text-body text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-focus"
          />
        </label>
        <p className="text-caption text-muted-foreground">
          {kind === 'lock' ? SHIELD_COPY.reasonCaption : SHIELD_COPY.budgetReasonCaption}
        </p>
        <div className="flex flex-col gap-2">
          <button
            type="button"
            disabled={trimmed.length === 0}
            onClick={submit}
            className="w-full rounded-xl bg-foreground px-4 py-2.5 text-body font-semibold text-background hover:opacity-90 disabled:opacity-40"
          >
            {kind === 'lock' ? SHIELD_COPY.unlock : SHIELD_COPY.budgetRestOfToday}
          </button>
          {kind === 'lock' ? (
            <button
              type="button"
              onClick={() => send({ type: 'unlockTimed' })}
              className="w-full rounded-xl border border-border bg-card px-4 py-2.5 text-body font-medium text-foreground hover:bg-hover"
            >
              {SHIELD_COPY.timedUnlock}
            </button>
          ) : null}
          <div className="flex items-center justify-end gap-2">
            {holdSeconds !== null ? (
              <button
                type="button"
                onClick={() => setStage('locked')}
                className="mr-auto rounded-lg px-3 py-1.5 text-caption font-medium text-muted-foreground hover:bg-hover hover:text-foreground"
              >
                {SHIELD_COPY.back}
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => send({ type: 'dismiss' })}
              className="rounded-lg px-3 py-1.5 text-caption font-medium text-muted-foreground hover:bg-hover hover:text-foreground"
            >
              {kind === 'lock' ? SHIELD_COPY.keepLocked : SHIELD_COPY.keepBlocking}
            </button>
          </div>
        </div>
      </div>
    );
  };

  if (data.kind === 'budget') {
    const budget: ShieldBudgetData = data;
    const minutes = Math.max(1, Math.round(budget.budget.allowedSeconds / 60));
    return (
      <div
        ref={contentRef}
        data-testid="shield-window"
        data-kind="budget"
        data-stage={stage}
        className="flex min-h-[140px] flex-col gap-4 rounded-2xl border border-border bg-card p-5 text-foreground shadow-lg"
      >
        {stage === 'offline' ? (
          offlineView
        ) : stage === 'reason' ? (
          reasonView('budget')
        ) : (
          <div className="flex flex-col gap-4 text-center">
            {appBadge}
            <div className="space-y-1">
              <h1 className="text-heading font-semibold text-foreground">
                {SHIELD_COPY.budgetTitle(minutes, budget.appName)}
              </h1>
              <p className="text-caption text-muted-foreground">{SHIELD_COPY.budgetSubline}</p>
            </div>
            <div className="flex flex-col gap-2">
              <button
                type="button"
                onClick={() => send({ type: 'extendBudget' })}
                className="w-full rounded-xl bg-foreground px-4 py-2.5 text-body font-semibold text-background hover:opacity-90"
              >
                {SHIELD_COPY.budgetMoreMinutes}
              </button>
              {holdSeconds !== null ? (
                <>
                  {holdButton}
                  <p className="text-caption text-muted-foreground">{SHIELD_COPY.holdHintTimed(holdSeconds)}</p>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => setStage('reason')}
                  className="w-full rounded-xl border border-border bg-card px-4 py-2.5 text-body font-medium text-foreground hover:bg-hover"
                >
                  {SHIELD_COPY.budgetRestOfToday}
                </button>
              )}
              <button
                type="button"
                onClick={() => send({ type: 'dismiss' })}
                className="w-full rounded-xl px-4 py-2 text-caption font-medium text-muted-foreground hover:bg-hover hover:text-foreground"
              >
                {SHIELD_COPY.budgetGotIt}
              </button>
            </div>
          </div>
        )}
        <span className="sr-only" aria-live="polite">
          {announcement}
        </span>
      </div>
    );
  }

  const lock: ShieldLockData = data;
  const isFocus = lock.window.kind === 'focus';
  const title = lockTitle(lock);
  const subline = lockSubline(lock, nowMs);
  const minutesLeft = shieldMinutesLeft(lock.window.endMs, nowMs);

  return (
    <div
      ref={contentRef}
      data-testid="shield-window"
      data-kind="lock"
      data-window-kind={lock.window.kind}
      data-stage={stage}
      className="flex min-h-[140px] flex-col gap-4 rounded-2xl border border-border bg-card p-5 text-foreground shadow-lg"
    >
      {stage === 'offline' ? (
        offlineView
      ) : stage === 'reason' || (!isFocus && holdSeconds === null) ? (
        <>
          <div className="space-y-1 text-center">
            {appBadge}
            <h1 className="text-heading font-semibold text-foreground">{title}</h1>
            {subline ? <p className="text-caption text-muted-foreground">{subline}</p> : null}
            {lock.window.endMs !== null && minutesLeft !== null && !isFocus ? (
              <p className="inline-flex items-center gap-1 text-caption text-muted-foreground">
                <Timer className="size-3" aria-hidden="true" />
                {SHIELD_COPY.unlockUntil(formatUnlockUntil(lock.window.endMs))}
              </p>
            ) : null}
          </div>
          {reasonView('lock')}
        </>
      ) : (
        <div className="flex flex-col gap-4 text-center">
          {appBadge}
          <div className="space-y-1">
            <h1 className="text-heading font-semibold text-foreground">{title}</h1>
            {subline ? <p className="text-caption text-muted-foreground">{subline}</p> : null}
            {lock.window.endMs !== null && minutesLeft !== null && !isFocus ? (
              <p className="inline-flex items-center gap-1 text-caption text-muted-foreground">
                <Timer className="size-3" aria-hidden="true" />
                {SHIELD_COPY.unlockUntil(formatUnlockUntil(lock.window.endMs))}
              </p>
            ) : null}
          </div>
          {isFocus ? (
            <div className="flex flex-col gap-2">
              <button
                type="button"
                onClick={() => send({ type: 'pauseSession' })}
                className="w-full rounded-xl bg-foreground px-4 py-2.5 text-body font-semibold text-background hover:opacity-90"
              >
                {SHIELD_COPY.pauseSession}
              </button>
              <button
                type="button"
                onClick={() => send({ type: 'dismiss' })}
                className="w-full rounded-xl px-4 py-2 text-caption font-medium text-muted-foreground hover:bg-hover hover:text-foreground"
              >
                {SHIELD_COPY.keepLocked}
              </button>
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              {holdButton}
              <p className="text-caption text-muted-foreground">{SHIELD_COPY.holdHint(holdSeconds ?? 10)}</p>
              <button
                type="button"
                onClick={() => send({ type: 'dismiss' })}
                className="w-full rounded-xl px-4 py-2 text-caption font-medium text-muted-foreground hover:bg-hover hover:text-foreground"
              >
                {SHIELD_COPY.keepLocked}
              </button>
            </div>
          )}
        </div>
      )}
      <span className="sr-only" aria-live="polite">
        {announcement}
      </span>
    </div>
  );
}
