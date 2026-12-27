import { Outlet } from '@tanstack/react-router';
import { NavRail } from './shell/NavRail';
import { Toaster } from './shell/Toaster';
import { TopBar } from './shell/TopBar';

export function AppShell() {
  return (
    <div className="flex h-screen flex-col overflow-hidden bg-background font-sans text-foreground antialiased">
      <TopBar />
      <div className="flex min-h-0 flex-1">
        <NavRail />
        <div className="flex min-w-0 flex-1 gap-2 py-2 pr-2 pl-2">
          <Outlet />
        </div>
      </div>
      <Toaster />
    </div>
  );
}
