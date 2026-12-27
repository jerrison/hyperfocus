import type { ReactNode } from 'react';
import { Popover as RadixPopover } from 'radix-ui';
import { cn } from '../../lib/cn';

export interface PopoverProps {
  trigger: ReactNode;
  children: ReactNode;
  align?: 'start' | 'center' | 'end';
  side?: 'top' | 'right' | 'bottom' | 'left';
  sideOffset?: number;
  className?: string;
}

export function Popover({ trigger, children, align = 'end', side = 'bottom', sideOffset = 8, className }: PopoverProps) {
  return (
    <RadixPopover.Root>
      <RadixPopover.Trigger asChild>{trigger}</RadixPopover.Trigger>
      <RadixPopover.Portal>
        <RadixPopover.Content
          align={align}
          side={side}
          sideOffset={sideOffset}
          className={cn(
            'z-50 w-64 rounded-xl border border-overlay-border bg-popover p-1.5 text-popover-foreground shadow-lg outline-none',
            className,
          )}
        >
          {children}
        </RadixPopover.Content>
      </RadixPopover.Portal>
    </RadixPopover.Root>
  );
}

export function PopoverItem({
  icon,
  label,
  onSelect,
  disabled = false,
  destructive = false,
}: {
  icon?: ReactNode;
  label: string;
  onSelect: () => void;
  disabled?: boolean;
  destructive?: boolean;
}) {
  return (
    <RadixPopover.Close asChild>
      <button
        type="button"
        disabled={disabled}
        onClick={onSelect}
        className={cn(
          'flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-body transition-colors hover:bg-overlay-hover focus-visible:bg-overlay-hover focus-visible:outline-none disabled:pointer-events-none disabled:opacity-40',
          destructive ? 'text-destructive-text' : 'text-popover-foreground',
        )}
      >
        {icon ? <span className="flex size-4 shrink-0 items-center justify-center text-muted-foreground">{icon}</span> : null}
        <span className="min-w-0 flex-1 truncate">{label}</span>
      </button>
    </RadixPopover.Close>
  );
}

export function PopoverHeading({ children }: { children: ReactNode }) {
  return <p className="px-2 pt-1.5 pb-1 text-caption font-medium text-muted-foreground">{children}</p>;
}
