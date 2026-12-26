import type { ReactNode } from 'react';
import { Bell, Command, Shield, Timer } from 'lucide-react';
import { cn } from '../lib/cn';

function WindowFrame({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn('min-h-screen bg-background font-sans text-foreground antialiased', className)}>
      {children}
    </div>
  );
}

export function MiniWindow() {
  return (
    <WindowFrame className="flex items-center justify-between gap-4 px-4 py-3">
      <div className="flex items-center gap-3">
        <span className="flex size-9 items-center justify-center rounded-full bg-primary text-primary-foreground">
          <Timer className="size-4" aria-hidden="true" />
        </span>
        <div>
          <p className="text-caption uppercase tracking-wide text-muted-foreground">Focus timer</p>
          <p className="font-mono text-xl font-semibold tabular-nums">25:00</p>
        </div>
      </div>
      <div className="text-right">
        <p className="text-sm font-medium">No task in focus</p>
        <p className="text-caption text-muted-foreground">Floating timer placeholder</p>
      </div>
    </WindowFrame>
  );
}

export function ReminderWindow() {
  return (
    <WindowFrame className="flex items-center gap-3 px-4 py-3">
      <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-warning-surface text-warning-text">
        <Bell className="size-4" aria-hidden="true" />
      </span>
      <div className="min-w-0">
        <p className="text-caption uppercase tracking-wide text-muted-foreground">Up next</p>
        <p className="truncate text-sm font-medium">Block reminder placeholder</p>
        <p className="text-caption text-muted-foreground">10:00 – 11:00</p>
      </div>
    </WindowFrame>
  );
}

export function ShieldWindow() {
  return (
    <WindowFrame className="flex flex-col items-center justify-center gap-4 px-6 py-8 text-center">
      <span className="flex size-12 items-center justify-center rounded-full bg-primary text-primary-foreground">
        <Shield className="size-5" aria-hidden="true" />
      </span>
      <div className="space-y-1">
        <p className="text-heading font-semibold">Distractions blocked</p>
        <p className="text-sm text-muted-foreground">
          Shield placeholder for focus sessions, protected time, sleep, and Top Thing.
        </p>
      </div>
      <span className="rounded-full border border-border px-3 py-1 text-xs text-muted-foreground">Hold to unlock</span>
    </WindowFrame>
  );
}

export function SpotlightWindow() {
  return (
    <WindowFrame className="flex flex-col gap-3 px-4 py-4">
      <div className="flex items-center gap-2.5 rounded-lg border border-border bg-card px-3 py-2.5 shadow-sm">
        <Command className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <span className="text-sm text-muted-foreground">Add a task…</span>
      </div>
      <p className="text-caption text-muted-foreground">Quick Schedule placeholder · Task · Journal · Coach</p>
    </WindowFrame>
  );
}
