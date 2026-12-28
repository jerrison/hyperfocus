import {
  createHashHistory,
  createRootRoute,
  createRoute,
  createRouter,
  type RouterHistory,
} from '@tanstack/react-router';
import { AppShell } from './components/AppShell';
import { CalendarPage } from './pages/CalendarPage';
import { CoachPage } from './pages/CoachPage';
import { DesignPage } from './pages/DesignPage';
import { FocusPage } from './pages/FocusPage';
import { JournalPage } from './pages/JournalPage';
import { SeasonPage } from './pages/SeasonPage';
import { StatsPage } from './pages/StatsPage';
import { TasksPage } from './pages/TasksPage';
import { ToolkitPage } from './pages/ToolkitPage';

const rootRoute = createRootRoute({ component: AppShell });
const calendarRoute = createRoute({ getParentRoute: () => rootRoute, path: '/', component: CalendarPage });
const seasonRoute = createRoute({ getParentRoute: () => rootRoute, path: '/season', component: SeasonPage });
const tasksRoute = createRoute({ getParentRoute: () => rootRoute, path: '/tasks', component: TasksPage });
const focusRoute = createRoute({ getParentRoute: () => rootRoute, path: '/focus', component: FocusPage });
const journalRoute = createRoute({ getParentRoute: () => rootRoute, path: '/journal', component: JournalPage });
const coachRoute = createRoute({ getParentRoute: () => rootRoute, path: '/coach', component: CoachPage });
const statsRoute = createRoute({ getParentRoute: () => rootRoute, path: '/stats', component: StatsPage });
const toolkitRoute = createRoute({ getParentRoute: () => rootRoute, path: '/toolkit', component: ToolkitPage });
const designRoute = createRoute({ getParentRoute: () => rootRoute, path: '/design', component: DesignPage });

const routeTree = rootRoute.addChildren([
  calendarRoute,
  seasonRoute,
  tasksRoute,
  focusRoute,
  journalRoute,
  coachRoute,
  statsRoute,
  toolkitRoute,
  designRoute,
]);

function defaultHistory(): RouterHistory | undefined {
  if (typeof window === 'undefined') return undefined;
  const isFileProtocol = window.location.protocol === 'file:';
  const isNativeShell = 'superfocus' in window || 'Capacitor' in window;
  return isFileProtocol || isNativeShell ? createHashHistory() : undefined;
}

export function createAppRouter(options: { history?: RouterHistory } = {}) {
  const history = options.history ?? defaultHistory();
  return createRouter({ routeTree, ...(history ? { history } : {}) });
}

export type AppRouter = ReturnType<typeof createAppRouter>;

declare module '@tanstack/react-router' {
  interface Register {
    router: AppRouter;
  }
}
