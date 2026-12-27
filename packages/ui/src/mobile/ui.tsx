import { useEffect, useState, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { format, getISOWeek, getISOWeekYear } from 'date-fns';
import { fromDateKey, type DateKey } from '@superfocus/core';
import { cn } from '../lib/cn';

export function useNow(intervalMs = 30_000): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), intervalMs);
    return () => window.clearInterval(timer);
  }, [intervalMs]);
  return now;
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'F';
  return parts
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');
}

export function isoWeekLabel(dateKey: DateKey): string {
  const date = fromDateKey(dateKey);
  const week = getISOWeek(date);
  const year = getISOWeekYear(date);
  return `W${String(week).padStart(2, '0')}${year === new Date().getFullYear() ? '' : ` ${year}`}`;
}

export function dayHeading(dateKey: DateKey): string {
  return format(fromDateKey(dateKey), 'EEE – d MMM');
}

export function monthHeading(dateKey: DateKey): string {
  return format(fromDateKey(dateKey), 'MMM yyyy');
}

export function formatMinutesShort(minutes: number | null | undefined): string {
  if (minutes === null || minutes === undefined || minutes <= 0) return '';
  const rounded = Math.round(minutes);
  const hours = Math.floor(rounded / 60);
  const mins = rounded % 60;
  if (hours === 0) return `${mins}m`;
  if (mins === 0) return `${hours}h`;
  return `${hours}h ${mins}m`;
}

export function formatFocusedTime(minutes: number): string {
  const rounded = Math.max(0, Math.round(minutes));
  const hours = Math.floor(rounded / 60);
  const mins = rounded % 60;
  if (hours === 0) return `${mins}m`;
  return `${hours}h ${String(mins).padStart(2, '0')}m`;
}

export function formatClockTime(minutes: number, clock24 = true): string {
  const total = ((Math.round(minutes) % 1440) + 1440) % 1440;
  const hours = Math.floor(total / 60);
  const mins = total % 60;
  if (clock24) return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}`;
  const suffix = hours < 12 ? 'AM' : 'PM';
  const hour12 = hours % 12 === 0 ? 12 : hours % 12;
  return `${hour12}:${String(mins).padStart(2, '0')} ${suffix}`;
}

export function formatDateChip(dateKey: DateKey | null, todayKey: DateKey): string {
  if (!dateKey) return '';
  if (dateKey === todayKey) return 'Today';
  const tomorrow = new Date(fromDateKey(todayKey));
  tomorrow.setDate(tomorrow.getDate() + 1);
  if (format(tomorrow, 'yyyy-MM-dd') === dateKey) return 'Tomorrow';
  return format(fromDateKey(dateKey), 'EEE d MMM');
}

export function Sheet({
  open,
  onClose,
  title,
  children,
  fullScreen = false,
  testId,
}: {
  open: boolean;
  onClose: () => void;
  title?: string;
  children: ReactNode;
  fullScreen?: boolean;
  testId?: string;
}) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex flex-col justify-end" role="dialog" aria-modal="true" aria-label={title ?? 'Sheet'} data-testid={testId}>
      <button type="button" aria-label="Close sheet" onClick={onClose} className="absolute inset-0 bg-scrim" />
      <div
        className={cn(
          'relative flex max-h-[90vh] flex-col overflow-hidden bg-card text-foreground shadow-lg',
          fullScreen ? 'h-full max-h-none rounded-none' : 'rounded-t-2xl border-t border-border',
        )}
      >
        {title ? (
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border-subtle px-4 py-3">
            <h2 className="text-heading font-semibold text-foreground">{title}</h2>
            <button
              type="button"
              aria-label="Close"
              onClick={onClose}
              className="flex size-8 items-center justify-center rounded-full bg-secondary text-foreground"
            >
              <X className="size-4" aria-hidden="true" />
            </button>
          </div>
        ) : null}
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">{children}</div>
      </div>
    </div>
  );
}

export function MobileTopBar({
  left,
  title,
  right,
}: {
  left?: ReactNode;
  title?: ReactNode;
  right?: ReactNode;
}) {
  return (
    <header className="flex h-12 shrink-0 items-center justify-between gap-2 px-4">
      <div className="flex min-w-0 items-center gap-2">{left}</div>
      <div className="min-w-0 flex-1 text-center text-body font-semibold text-foreground">{title}</div>
      <div className="flex shrink-0 items-center gap-1">{right}</div>
    </header>
  );
}

export function AvatarButton({ name, onClick }: { name: string; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label="Open settings"
      onClick={onClick}
      className="flex size-8 items-center justify-center rounded-full bg-primary text-caption font-semibold text-primary-foreground"
    >
      {initials(name)}
    </button>
  );
}

export function Segmented<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  className,
}: {
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  ariaLabel: string;
  className?: string;
}) {
  return (
    <div role="group" aria-label={ariaLabel} className={cn('inline-flex items-center rounded-full bg-secondary p-0.5', className)}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={value === option.value}
          onClick={() => onChange(option.value)}
          className={cn(
            'h-7 shrink-0 rounded-full px-3 text-caption whitespace-nowrap transition-colors',
            value === option.value
              ? 'bg-card font-medium text-foreground shadow-sm'
              : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function EmptyState({ children }: { children: ReactNode }) {
  return (
    <p className="rounded-xl border border-dashed border-border px-4 py-8 text-center text-body text-muted-foreground">
      {children}
    </p>
  );
}

export function SectionLabel({ children }: { children: ReactNode }) {
  return <p className="px-1 text-caption font-medium tracking-wide text-muted-foreground uppercase">{children}</p>;
}
