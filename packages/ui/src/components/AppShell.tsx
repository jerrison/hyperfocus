import { Link, Outlet, useRouterState } from '@tanstack/react-router';
import { motion } from 'framer-motion';
import {
  BookOpen,
  Calendar,
  ListTodo,
  Moon,
  Palette,
  Sparkles,
  Sun,
  Timer,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import { Switch } from 'radix-ui';
import { useAppEnvironment } from '../environment';
import { cn } from '../lib/cn';
import { useUiStore } from '../state/uiStore';

type NavPath = '/' | '/tasks' | '/focus' | '/journal' | '/coach' | '/toolkit' | '/design';

interface NavItem {
  to: NavPath;
  label: string;
  icon: LucideIcon;
}

const NAV_ITEMS: readonly NavItem[] = [
  { to: '/', label: 'Today', icon: Calendar },
  { to: '/tasks', label: 'Tasks', icon: ListTodo },
  { to: '/focus', label: 'Focus', icon: Timer },
  { to: '/journal', label: 'Journal', icon: BookOpen },
  { to: '/coach', label: 'Coach', icon: Sparkles },
  { to: '/toolkit', label: 'Toolkit', icon: Wrench },
  { to: '/design', label: 'Design', icon: Palette },
];

function isActivePath(pathname: string, to: NavPath): boolean {
  return to === '/' ? pathname === '/' : pathname === to || pathname.startsWith(`${to}/`);
}

export function AppShell() {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const { platform } = useAppEnvironment();
  const theme = useUiStore((state) => state.theme);
  const setTheme = useUiStore((state) => state.setTheme);
  const activeItem = NAV_ITEMS.find((item) => isActivePath(pathname, item.to)) ?? NAV_ITEMS[0];

  return (
    <div className="flex min-h-screen bg-background font-sans text-foreground antialiased">
      <aside className="flex w-60 shrink-0 flex-col border-r border-sidebar-border bg-sidebar">
        <div className="flex items-center gap-2.5 px-4 py-4">
          <span className="flex size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
            <Sparkles className="size-4" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold tracking-tight">Superfocus</p>
            <p className="text-caption text-muted-foreground">clone · local-first</p>
          </div>
        </div>
        <nav aria-label="Primary" className="flex-1 space-y-0.5 px-2 py-2">
          {NAV_ITEMS.map((item) => {
            const active = isActivePath(pathname, item.to);
            const Icon = item.icon;
            return (
              <Link
                key={item.to}
                to={item.to}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'flex items-center gap-2.5 rounded-md px-2.5 py-2 text-sm text-sidebar-foreground transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground',
                  active && 'bg-sidebar-accent font-medium text-sidebar-accent-foreground',
                )}
              >
                <Icon className="size-4 shrink-0" aria-hidden="true" />
                {item.label}
              </Link>
            );
          })}
        </nav>
        <div className="space-y-3 border-t border-sidebar-border px-4 py-4">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
              {theme === 'dark' ? (
                <Moon className="size-3.5" aria-hidden="true" />
              ) : (
                <Sun className="size-3.5" aria-hidden="true" />
              )}
              Dark theme
            </span>
            <Switch.Root
              checked={theme === 'dark'}
              onCheckedChange={(checked) => setTheme(checked ? 'dark' : 'light')}
              aria-label="Dark theme"
              className="relative h-5 w-9 rounded-full bg-muted transition-colors data-[state=checked]:bg-primary"
            >
              <Switch.Thumb className="block size-4 translate-x-0.5 rounded-full bg-card shadow-sm transition-transform data-[state=checked]:translate-x-[18px]" />
            </Switch.Root>
          </div>
          <p className="text-caption text-muted-foreground">Platform: {platform}</p>
        </div>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-12 shrink-0 items-center justify-between border-b border-border px-6">
          <p className="text-sm font-medium">{activeItem?.label ?? 'Superfocus'}</p>
          <div className="flex items-center gap-2">
            <span className="rounded-full border border-border px-2 py-0.5 text-caption text-muted-foreground">
              local-first
            </span>
            <span className="rounded-full border border-border px-2 py-0.5 text-caption text-muted-foreground">
              {platform}
            </span>
          </div>
        </header>
        <main className="min-w-0 flex-1 overflow-auto px-6 py-6">
          <motion.div
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.15, ease: 'easeOut' }}
            className="mx-auto w-full max-w-5xl"
          >
            <Outlet />
          </motion.div>
        </main>
      </div>
    </div>
  );
}
