import { cn } from '../../lib/cn';

export function ProgressBar({ fraction, className }: { fraction: number; className?: string }) {
  const clamped = Math.max(0, Math.min(1, fraction));
  return (
    <div className={cn('relative h-5 w-full', className)} aria-hidden="true">
      <div className="absolute inset-x-0 top-1/2 flex -translate-y-1/2 items-center">
        <div className="h-2.5 w-full overflow-hidden rounded-full bg-track">
          <div
            className="h-full rounded-full bg-success transition-[width] duration-300"
            style={{ width: `${clamped * 100}%` }}
          />
        </div>
      </div>
    </div>
  );
}
