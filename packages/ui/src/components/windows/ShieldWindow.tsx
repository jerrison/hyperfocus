import { Shield } from 'lucide-react';

export function ShieldWindow() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-background px-6 py-8 text-center font-sans text-foreground antialiased">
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
    </div>
  );
}
