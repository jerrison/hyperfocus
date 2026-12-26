import type { LucideIcon } from 'lucide-react';

export interface PlaceholderPageProps {
  title: string;
  description: string;
  icon: LucideIcon;
  items: readonly string[];
}

export function PlaceholderPage({ title, description, icon: Icon, items }: PlaceholderPageProps) {
  return (
    <div className="space-y-6">
      <header className="space-y-2">
        <span className="inline-flex size-10 items-center justify-center rounded-xl bg-muted text-foreground">
          <Icon className="size-5" aria-hidden="true" />
        </span>
        <h1 className="text-display font-semibold tracking-tight">{title}</h1>
        <p className="max-w-2xl text-sm text-muted-foreground">{description}</p>
      </header>
      <section className="rounded-xl border border-border bg-card p-5">
        <h2 className="text-sm font-semibold">Scaffold placeholder</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          This surface is wired into the shared router and design tokens. Feature work lands in GTD-275–278.
        </p>
        <ul className="mt-4 space-y-2 text-sm text-muted-foreground">
          {items.map((item) => (
            <li key={item} className="flex gap-2">
              <span className="mt-2 size-1.5 shrink-0 rounded-full bg-muted-foreground" aria-hidden="true" />
              {item}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
