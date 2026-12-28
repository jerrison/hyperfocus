import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { format, getISOWeek, getISOWeekYear } from 'date-fns';
import { fromDateKey, type DateKey } from '@superfocus/core';
import { cn } from '../lib/cn';
import { useBackHandler } from './backHandler';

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

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function Sheet({
  open,
  onClose,
  title,
  children,
  fullScreen = false,
  testId,
  dirty = false,
}: {
  open: boolean;
  onClose: () => void;
  title?: string;
  children: ReactNode;
  fullScreen?: boolean;
  testId?: string;
  dirty?: boolean;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const confirmRef = useRef<HTMLDivElement>(null);
  const confirmReturnFocusRef = useRef<HTMLElement | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [dragOffset, setDragOffset] = useState(0);
  const dragRef = useRef<{ pointerId: number; startX: number; startY: number; active: boolean } | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const confirmDiscardRef = useRef(confirmDiscard);
  confirmDiscardRef.current = confirmDiscard;

  const requestClose = useCallback(() => {
    if (dirty) setConfirmDiscard(true);
    else onCloseRef.current();
  }, [dirty]);
  const requestCloseRef = useRef(requestClose);
  requestCloseRef.current = requestClose;

  useEffect(() => {
    if (!open) {
      setConfirmDiscard(false);
      setDragOffset(0);
    }
  }, [open]);

  useEffect(() => {
    if (confirmDiscard) {
      confirmReturnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      const dialog = confirmRef.current;
      const first = dialog?.querySelector<HTMLElement>(FOCUSABLE);
      first?.focus();
      return;
    }
    const target = confirmReturnFocusRef.current;
    confirmReturnFocusRef.current = null;
    if (target?.isConnected) target.focus();
  }, [confirmDiscard]);

  useBackHandler(open ? () => {
    if (confirmDiscard) {
      setConfirmDiscard(false);
      return true;
    }
    requestClose();
    return true;
  } : null);

  useEffect(() => {
    if (!open) return;
    const panel = panelRef.current;
    if (!panel) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const inerted: HTMLElement[] = [];
    for (const child of Array.from(document.body.children)) {
      if (!(child instanceof HTMLElement)) continue;
      if (child === panel || child.contains(panel)) continue;
      if (child.hasAttribute('data-sonner-toaster')) continue;
      if (!child.inert) {
        child.inert = true;
        inerted.push(child);
      }
    }
    const focusFirst = () => {
      const scope = confirmDiscardRef.current && confirmRef.current ? confirmRef.current : panel;
      const items = Array.from(scope.querySelectorAll<HTMLElement>(FOCUSABLE));
      const target = items[0] ?? scope;
      target.focus();
    };
    focusFirst();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        if (confirmDiscardRef.current) setConfirmDiscard(false);
        else requestCloseRef.current();
        return;
      }
      if (event.key !== 'Tab') return;
      const scope = confirmDiscardRef.current && confirmRef.current ? confirmRef.current : panel;
      const items = Array.from(scope.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (items.length === 0) {
        event.preventDefault();
        scope.focus();
        return;
      }
      const first = items[0] as HTMLElement;
      const last = items[items.length - 1] as HTMLElement;
      const active = document.activeElement;
      if (event.shiftKey && (active === first || active === scope)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    };
    const onFocusIn = (event: FocusEvent) => {
      const scope = confirmDiscardRef.current && confirmRef.current ? confirmRef.current : panel;
      if (event.target instanceof Node && !scope.contains(event.target)) focusFirst();
    };
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('focusin', onFocusIn);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('focusin', onFocusIn);
      for (const element of inerted) element.inert = false;
      if (previous && previous.isConnected) previous.focus();
    };
  }, [open]);

  if (!open) return null;

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (fullScreen) return;
    const target = event.target instanceof HTMLElement ? event.target : null;
    if (target?.closest('button, a, input, select, textarea')) return;
    const fromHandle = Boolean(target?.closest('[data-sheet-drag]'));
    if (!fromHandle && scrollRef.current && scrollRef.current.scrollTop > 0) return;
    if (fromHandle) event.currentTarget.setPointerCapture?.(event.pointerId);
    dragRef.current = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, active: true };
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || !drag.active || drag.pointerId !== event.pointerId) return;
    const dy = event.clientY - drag.startY;
    const dx = event.clientX - drag.startX;
    if (dy > 0 && Math.abs(dx) < 80) setDragOffset(Math.min(160, dy));
  };
  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    dragRef.current = null;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const dy = event.clientY - drag.startY;
    const dx = event.clientX - drag.startX;
    setDragOffset(0);
    if (dy > 80 && Math.abs(dx) < 80) requestClose();
  };

  const sheet = (
    <div
      className="fixed inset-0 z-50 flex flex-col justify-end"
      role="dialog"
      aria-modal="true"
      aria-label={title ?? 'Sheet'}
      data-testid={testId}
    >
      <button type="button" aria-label="Close sheet" onClick={requestClose} className="absolute inset-0 bg-scrim" />
      <div
        ref={panelRef}
        data-mobile-sheet=""
        tabIndex={-1}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => {
          dragRef.current = null;
          setDragOffset(0);
        }}
        style={dragOffset > 0 ? { transform: `translateY(${dragOffset}px)` } : undefined}
        className={cn(
          'relative flex max-h-[90vh] flex-col overflow-hidden bg-card pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)] text-foreground shadow-lg outline-none',
          fullScreen ? 'h-full max-h-none rounded-none' : 'rounded-t-2xl border-t border-border',
        )}
      >
        {!fullScreen ? (
          <div
            data-sheet-drag=""
            className="flex shrink-0 justify-center pt-2 pb-1"
            style={{ touchAction: 'none' }}
            aria-hidden="true"
          >
            <span className="h-1.5 w-10 rounded-full bg-border-strong" />
          </div>
        ) : null}
        {title ? (
          <div
            data-sheet-drag=""
            style={{ touchAction: 'none' }}
            className="flex shrink-0 items-center justify-between gap-2 border-b border-border-subtle px-4 py-2"
          >
            <h2 className="text-heading font-semibold text-foreground">{title}</h2>
            <button
              type="button"
              aria-label="Close"
              onClick={requestClose}
              className="flex size-12 items-center justify-center rounded-full bg-secondary text-foreground"
            >
              <X className="size-5" aria-hidden="true" />
            </button>
          </div>
        ) : null}
        <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          {children}
        </div>
        {confirmDiscard ? (
          <div className="absolute inset-0 z-10 flex items-center justify-center bg-scrim p-4">
            <div
              ref={confirmRef}
              role="alertdialog"
              aria-modal="true"
              aria-label="Discard changes?"
              tabIndex={-1}
              className="w-full max-w-sm rounded-2xl border border-border bg-card p-4 text-foreground shadow-lg outline-none"
            >
              <h3 className="text-heading font-semibold text-foreground">Discard changes?</h3>
              <p className="mt-1 text-body text-muted-foreground">Your unsaved changes will be lost.</p>
              <div className="mt-4 flex flex-col gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmDiscard(false)}
                  className="h-12 rounded-full bg-primary text-body font-medium text-primary-foreground"
                >
                  Keep editing
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setConfirmDiscard(false);
                    onCloseRef.current();
                  }}
                  className="h-12 rounded-full border border-border bg-card text-body font-medium text-foreground"
                >
                  Discard
                </button>
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );

  return createPortal(sheet, document.body);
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
