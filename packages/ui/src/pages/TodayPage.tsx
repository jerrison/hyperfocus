import { useQuery } from '@tanstack/react-query';
import { format } from 'date-fns';
import {
  BookOpen,
  Calendar,
  ListTodo,
  Monitor,
  Sparkles,
  Timer,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import { Bar, BarChart, CartesianGrid, XAxis } from 'recharts';
import { useLocalStore } from '../data/LocalStoreContext';
import { useAppEnvironment } from '../environment';
import { desktopWindowKinds, type DesktopWindowKind } from '../lib/windows';

const FOCUS_SAMPLE = [
  { day: 'Mon', score: 72 },
  { day: 'Tue', score: 84 },
  { day: 'Wed', score: 68 },
  { day: 'Thu', score: 91 },
  { day: 'Fri', score: 78 },
];

const WINDOW_LABELS: Record<DesktopWindowKind, string> = {
  main: 'Main',
  mini: 'Mini timer',
  reminder: 'Reminder',
  shield: 'Shield',
  spotlight: 'Spotlight',
};

interface Surface {
  title: string;
  description: string;
  icon: LucideIcon;
}

const SURFACES: readonly Surface[] = [
  {
    title: 'Calendar & time blocking',
    description: 'Day, week, and month views with blocks, protected time, and the Stack.',
    icon: Calendar,
  },
  {
    title: 'Tasks & goals',
    description: 'Tasks, subtasks, habits, season goals, support areas, and milestones.',
    icon: ListTodo,
  },
  {
    title: 'Focus sessions',
    description: 'Timer, break rhythms, floating timer, and focus score.',
    icon: Timer,
  },
  {
    title: 'Journal',
    description: 'Dated notes, reflections, and imported entries.',
    icon: BookOpen,
  },
  {
    title: 'Coach',
    description: 'Daily syncs, loops, and plan suggestions.',
    icon: Sparkles,
  },
  {
    title: 'Toolkit',
    description: 'Distraction Blocking, Attention Budget, Top Thing, and Reality Tracking.',
    icon: Wrench,
  },
];

export function TodayPage() {
  const store = useLocalStore();
  const { bridge } = useAppEnvironment();
  const tasksQuery = useQuery({ queryKey: ['tasks'], queryFn: () => store.tasks.list() });
  const taskCount = tasksQuery.data?.length ?? 0;
  const today = format(new Date(), 'EEEE, MMMM d');

  return (
    <div className="space-y-6">
      <header className="space-y-1">
        <p className="text-caption uppercase tracking-wide text-muted-foreground">{today}</p>
        <h1 className="text-display font-semibold tracking-tight">Today</h1>
        <p className="max-w-2xl text-sm text-muted-foreground">
          The shared React shell every platform renders. Feature screens land in GTD-275–278.
        </p>
      </header>

      <div className="grid gap-4 md:grid-cols-3">
        <section className="rounded-xl border border-border bg-card p-5">
          <h2 className="text-sm font-semibold">Local data layer</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {tasksQuery.isPending ? 'Loading local store…' : `${taskCount} task${taskCount === 1 ? '' : 's'} stored locally`}
          </p>
          <p className="mt-3 text-caption text-muted-foreground">
            In-memory adapter wired through TanStack Query. SQLite and IndexedDB adapters land next.
          </p>
        </section>

        <section className="rounded-xl border border-border bg-card p-5">
          <h2 className="text-sm font-semibold">Focus score (sample)</h2>
          <p className="mt-1 text-caption text-muted-foreground">Placeholder chart · Recharts</p>
          <div className="mt-3 overflow-hidden">
            <BarChart width={280} height={120} data={FOCUS_SAMPLE} margin={{ top: 8, right: 4, left: -28, bottom: 0 }}>
              <CartesianGrid vertical={false} stroke="var(--border)" />
              <XAxis dataKey="day" tickLine={false} axisLine={false} fontSize={11} stroke="var(--muted-foreground)" />
              <Bar dataKey="score" fill="var(--primary)" radius={[4, 4, 0, 0]} barSize={22} />
            </BarChart>
          </div>
        </section>

        <section className="rounded-xl border border-border bg-card p-5">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <Monitor className="size-4" aria-hidden="true" />
            Desktop windows
          </h2>
          {bridge ? (
            <div className="mt-3 flex flex-wrap gap-2">
              {desktopWindowKinds.map((kind) => (
                <button
                  key={kind}
                  type="button"
                  onClick={() => void bridge.openWindow(kind)}
                  className="rounded-md border border-border bg-secondary px-2.5 py-1.5 text-xs font-medium text-secondary-foreground transition-colors hover:bg-secondary-hover"
                >
                  {WINDOW_LABELS[kind]}
                </button>
              ))}
            </div>
          ) : (
            <p className="mt-1 text-sm text-muted-foreground">
              Open the desktop app to launch the floating timer, reminder, shield, and spotlight windows.
            </p>
          )}
        </section>
      </div>

      <section className="space-y-3">
        <h2 className="text-sm font-semibold">Surfaces</h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {SURFACES.map((surface) => {
            const Icon = surface.icon;
            return (
              <article key={surface.title} className="rounded-xl border border-border bg-card p-4">
                <span className="inline-flex size-8 items-center justify-center rounded-lg bg-muted text-foreground">
                  <Icon className="size-4" aria-hidden="true" />
                </span>
                <h3 className="mt-3 text-sm font-semibold">{surface.title}</h3>
                <p className="mt-1 text-sm text-muted-foreground">{surface.description}</p>
              </article>
            );
          })}
        </div>
      </section>
    </div>
  );
}
