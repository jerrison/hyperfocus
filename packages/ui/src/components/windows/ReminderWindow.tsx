import { useEffect, useRef, useState } from 'react';
import { Bell, FileText, Sparkles, X } from 'lucide-react';
import {
  reminderCta,
  reminderPhase,
  reminderProgress,
  reminderSubline,
  type ReminderWindowData,
} from '@superfocus/core';
import type { DesktopBridge, ReminderCommand } from '../../lib/windows';

export interface ReminderWindowProps {
  bridge?: DesktopBridge;
  data?: ReminderWindowData | null;
  onCommand?: (command: ReminderCommand) => void | Promise<void>;
}

export function ReminderWindow({ bridge, data: initialData = null, onCommand }: ReminderWindowProps) {
  const [data, setData] = useState<ReminderWindowData | null>(initialData);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const contentRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (initialData !== undefined) setData(initialData);
  }, [initialData]);

  useEffect(() => {
    const unsubscribe = bridge?.reminder?.onData?.((next) => setData(next));
    void bridge?.reminder?.ready?.();
    return () => unsubscribe?.();
  }, [bridge]);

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

  useEffect(() => {
    const node = contentRef.current;
    if (!node || !bridge?.reminder) return;
    const report = () => {
      const height = Math.max(96, Math.ceil(node.scrollHeight));
      void bridge.reminder?.resize({ width: 380, height });
    };
    report();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(report);
    observer.observe(node);
    return () => observer.disconnect();
  }, [bridge, data]);

  const send = (command: ReminderCommand) => {
    if (onCommand) {
      void onCommand(command);
      return;
    }
    void bridge?.reminder?.sendCommand(command);
  };

  if (!data) {
    return <div data-testid="reminder-window" data-kind="empty" className="min-h-0" />;
  }

  if (data.kind === 'notice') {
    const Icon = data.type === 'coach_reminder' ? Sparkles : data.type === 'meeting_report' || data.type === 'writing_report' ? FileText : Bell;
    return (
      <div
        ref={contentRef}
        data-testid="reminder-window"
        data-kind="notice"
        data-notice-type={data.type}
        className="flex min-h-[72px] items-center gap-3 rounded-2xl border border-border bg-card p-3 text-foreground shadow-lg"
      >
        <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-secondary text-foreground">
          <Icon className="size-4" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-body font-semibold text-foreground">{data.title}</p>
          <p className="line-clamp-2 text-caption text-muted-foreground">{data.body}</p>
        </div>
        {data.ctaLabel ? (
          <button
            type="button"
            onClick={() => send({ type: 'openNotice', noticeId: data.id })}
            className="shrink-0 rounded-[10px] bg-foreground px-3 py-1.5 text-caption font-semibold text-background"
          >
            {data.ctaLabel}
          </button>
        ) : null}
        <button
          type="button"
          aria-label="Dismiss"
          onClick={() => send({ type: 'dismissNotice', noticeId: data.id })}
          className="flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-hover hover:text-foreground"
        >
          <X className="size-4" aria-hidden="true" />
        </button>
      </div>
    );
  }

  const phase = reminderPhase(data.startMs, nowMs);
  const subline = reminderSubline(phase, data.startMs, nowMs);
  const progress = reminderProgress(data.startMs, data.leadSeconds, nowMs);
  const cta = reminderCta(data.blockKind, data.sessionRunning);
  const timeLabel = new Date(data.startMs).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

  return (
    <div
      ref={contentRef}
      data-testid="reminder-window"
      data-kind="block"
      data-phase={phase}
      className="relative flex min-h-[72px] items-center gap-3 overflow-hidden rounded-2xl border border-border bg-card p-3 text-foreground shadow-lg"
    >
      <span
        className="flex size-9 shrink-0 items-center justify-center rounded-full bg-secondary text-foreground"
        style={data.color ? { boxShadow: `inset 0 0 0 2px ${data.color}` } : undefined}
      >
        <Bell className="size-4" aria-hidden="true" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="line-clamp-2 text-body font-semibold leading-tight text-foreground">{data.title}</p>
        <p className="truncate text-caption text-muted-foreground">
          {subline} · {timeLabel}
        </p>
      </div>
      {cta ? (
        <button
          type="button"
          onClick={() => send({ type: cta.action, blockId: data.blockId })}
          className="shrink-0 rounded-[10px] bg-foreground px-3 py-1.5 text-caption font-semibold text-background"
        >
          {cta.label}
        </button>
      ) : null}
      <button
        type="button"
        aria-label="Dismiss"
        onClick={() => send({ type: 'dismiss', blockId: data.blockId })}
        className="flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-hover hover:text-foreground"
      >
        <X className="size-4" aria-hidden="true" />
      </button>
      <span className="absolute inset-x-0 bottom-0 h-0.5 bg-track" aria-hidden="true">
        <span
          className="block h-full bg-primary transition-[width] duration-1000 ease-linear"
          style={{ width: `${Math.round(progress * 100)}%` }}
        />
      </span>
    </div>
  );
}
