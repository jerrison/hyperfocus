import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { cn } from '../../lib/cn';

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  label: string;
  children: ReactNode;
  variant?: 'ghost' | 'outline';
  size?: 'sm' | 'md';
}

export function IconButton({ label, children, className, variant = 'ghost', size = 'md', ...props }: IconButtonProps) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded-full text-foreground transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50',
        size === 'md' ? 'size-8' : 'size-7',
        variant === 'outline' ? 'border border-border bg-card hover:bg-hover' : 'hover:bg-hover',
        className,
      )}
      {...props}
    >
      {children}
    </button>
  );
}
