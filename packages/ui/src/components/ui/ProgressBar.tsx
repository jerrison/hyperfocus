import { cn } from '../../lib/cn';

export function ProgressBar({
  fraction,
  className,
  barClassName = 'bg-success',
}: {
  fraction: number;
  className?: string;
  barClassName?: string;
}) {
  const clamped = Math.max(0, Math.min(1, fraction));
  return (
    <div className={cn('relative h-5 w-full', className)} aria-hidden="true">
      <div className="absolute inset-x-0 top-1/2 flex -translate-y-1/2 items-center">
        <div className="h-2.5 w-full overflow-hidden rounded-full bg-track">
          <div
            className={cn('h-full rounded-full transition-[width] duration-300', barClassName)}
            style={{ width: `${clamped * 100}%` }}
          />
        </div>
      </div>
    </div>
  );
}
