const COLOR_TOKENS = [
  { name: 'background', value: 'var(--background)' },
  { name: 'foreground', value: 'var(--foreground)' },
  { name: 'card', value: 'var(--card)' },
  { name: 'primary', value: 'var(--primary)' },
  { name: 'secondary', value: 'var(--secondary)' },
  { name: 'muted', value: 'var(--muted)' },
  { name: 'accent', value: 'var(--accent)' },
  { name: 'border', value: 'var(--border)' },
  { name: 'goal', value: 'var(--goal)' },
  { name: 'success', value: 'var(--success)' },
  { name: 'warning', value: 'var(--warning)' },
  { name: 'destructive', value: 'var(--destructive)' },
  { name: 'coach', value: 'var(--coach)' },
  { name: 'calendar-grid', value: 'var(--calendar-grid)' },
];

const TYPE_SAMPLES = [
  { label: 'Public Sans · UI', className: 'font-sans', sample: 'Turn intention into a week you actually live.' },
  { label: 'Geist Mono · timer', className: 'font-mono tabular-nums', sample: '25:00 · 1:30:00' },
  { label: 'Stack Sans Headline', className: 'font-display', sample: 'Season planning' },
  { label: 'Stack Sans Text', className: 'font-body', sample: 'A calm, structured workspace.' },
  { label: 'IBM Plex Serif', className: 'font-serif', sample: 'Daily sync' },
  { label: 'Instrument Serif', className: 'font-editorial italic', sample: 'Manifesto' },
  { label: 'Caveat', className: 'font-handwriting text-2xl', sample: 'Journal note' },
];

const RADIUS_TOKENS = ['var(--sf-radius-sm)', 'var(--sf-radius-md)', 'var(--sf-radius-lg)', 'var(--sf-radius-xl)', 'var(--sf-radius-2xl)'];

const LAYOUT_TOKENS = [
  { name: '--sf-sidebar-width', value: '240px' },
  { name: '--sf-focus-bar-height', value: '44px' },
  { name: '--sf-calendar-hour-height', value: '72px' },
  { name: '--sf-calendar-time-column-width', value: '64px' },
  { name: '--sf-window-min-width', value: '800px' },
  { name: '--sf-window-min-height', value: '600px' },
  { name: '--sf-shield-width', value: '420px' },
  { name: '--sf-spotlight-width', value: '480px' },
  { name: '--sf-floating-timer-min-width', value: '320px' },
  { name: '--sf-floating-timer-max-width', value: '600px' },
];

export function DesignPage() {
  return (
    <section className="flex min-w-0 flex-1 flex-col overflow-auto rounded-xl border border-border bg-card p-6">
      <div className="mx-auto w-full max-w-5xl space-y-8">
      <header className="space-y-1">
        <h1 className="text-display font-semibold tracking-tight">Design tokens</h1>
        <p className="max-w-2xl text-sm text-muted-foreground">
          oklch CSS custom properties extracted from Superfocus 1.11.2, exposed to Tailwind v4 through <code className="font-mono text-xs">@theme inline</code>.
        </p>
      </header>

      <section className="space-y-3">
        <h2 className="text-sm font-semibold">Color</h2>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
          {COLOR_TOKENS.map((token) => (
            <div key={token.name} className="overflow-hidden rounded-lg border border-border bg-card">
              <div className="h-14 border-b border-border" style={{ backgroundColor: token.value }} />
              <p className="px-2 py-1.5 font-mono text-caption text-muted-foreground">{token.name}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="text-sm font-semibold">Typography</h2>
        <div className="divide-y divide-border rounded-xl border border-border bg-card">
          {TYPE_SAMPLES.map((type) => (
            <div key={type.label} className="flex flex-col gap-1 px-4 py-3 sm:flex-row sm:items-baseline sm:justify-between">
              <span className="text-caption uppercase tracking-wide text-muted-foreground">{type.label}</span>
              <span className={type.className}>{type.sample}</span>
            </div>
          ))}
        </div>
      </section>

      <section className="grid gap-6 md:grid-cols-2">
        <div className="space-y-3">
          <h2 className="text-sm font-semibold">Radii</h2>
          <div className="flex flex-wrap items-end gap-3 rounded-xl border border-border bg-card p-4">
            {RADIUS_TOKENS.map((radius) => (
              <div key={radius} className="flex flex-col items-center gap-1.5">
                <div className="size-12 border border-border-strong bg-muted" style={{ borderRadius: radius }} />
                <span className="font-mono text-caption text-muted-foreground">{radius.replace('var(--sf-radius-', '').replace(')', '')}</span>
              </div>
            ))}
          </div>
        </div>
        <div className="space-y-3">
          <h2 className="text-sm font-semibold">Layout</h2>
          <dl className="grid grid-cols-1 gap-x-4 gap-y-1.5 rounded-xl border border-border bg-card p-4 font-mono text-caption">
            {LAYOUT_TOKENS.map((token) => (
              <div key={token.name} className="flex justify-between gap-3">
                <dt className="text-muted-foreground">{token.name}</dt>
                <dd>{token.value}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>
      </div>
    </section>
  );
}
