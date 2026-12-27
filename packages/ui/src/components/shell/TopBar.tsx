import { useNavigate } from '@tanstack/react-router';
import { PanelLeftClose, PanelLeftOpen } from '@hugeicons/core-free-icons';
import { toDateKey } from '@superfocus/core';
import { toast } from 'sonner';
import { useAppEnvironment } from '../../environment';
import { cn } from '../../lib/cn';
import { Icon } from '../../lib/icons';
import { useUiStore, type CalendarView } from '../../state/uiStore';
import { IconButton } from '../ui/IconButton';
import { DownloadMobilePopover, FocusScorePopover, HelpPopover } from './popovers';

const VIEWS: readonly { value: CalendarView; label: string }[] = [
  { value: 'day', label: 'Day' },
  { value: 'week', label: 'Week' },
  { value: 'month', label: 'Month' },
];

export function TopBar() {
  const { platform } = useAppEnvironment();
  const isMac = platform === 'darwin';
  const railCollapsed = useUiStore((state) => state.railCollapsed);
  const toggleRail = useUiStore((state) => state.toggleRail);
  const view = useUiStore((state) => state.view);
  const setView = useUiStore((state) => state.setView);
  const setCurrentDate = useUiStore((state) => state.setCurrentDate);
  const navigate = useNavigate();

  const changeView = (next: CalendarView) => {
    setView(next);
    setCurrentDate(toDateKey(new Date()));
    void navigate({ to: '/' });
  };

  return (
    <header className="app-drag shrink-0 bg-background">
      <div
        className={cn(
          'grid h-11 w-full grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 pr-2',
          isMac ? 'pl-[84px]' : 'pl-4',
        )}
      >
        <div className="app-no-drag flex items-center gap-2">
          <IconButton
            label={railCollapsed ? 'Expand navigation' : 'Collapse navigation'}
            aria-expanded={!railCollapsed}
            onClick={toggleRail}
          >
            <Icon icon={railCollapsed ? PanelLeftOpen : PanelLeftClose} size={18} />
          </IconButton>
        </div>
        <div className="app-no-drag flex items-center justify-center">
          <div role="group" aria-label="Calendar view" className="inline-flex h-8 items-center rounded-full bg-secondary p-0.5">
            {VIEWS.map((item) => (
              <button
                key={item.value}
                type="button"
                aria-pressed={view === item.value}
                onClick={() => changeView(item.value)}
                className={cn(
                  'h-7 rounded-full px-3 text-body transition-colors',
                  view === item.value
                    ? 'bg-card font-medium text-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>
        <div className="app-no-drag flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={() => toast('Season planning lands in GTD-285.')}
            className="inline-flex h-8 items-center rounded-full bg-primary px-3.5 text-body font-medium text-primary-foreground transition-colors hover:bg-primary-hover"
          >
            Kick off your Season
          </button>
          <HelpPopover />
          <DownloadMobilePopover />
          <FocusScorePopover />
        </div>
      </div>
    </header>
  );
}
