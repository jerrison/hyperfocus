import { useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { useNavigate, useRouterState } from '@tanstack/react-router';
import {
  BookOpen,
  ChartColumnIcon,
  ChevronDown,
  Compass,
  Moon,
  Plus,
  Settings01Icon,
  Sun,
  Task01Icon,
  Timer01Icon,
  ToolboxIcon,
} from '@hugeicons/core-free-icons';
import { createGoal, nextOrder, sortGoals, type Goal, type GoalKind } from '@superfocus/core';
import { toast } from 'sonner';
import { useAppSettings, useGoals, useSaveGoal } from '../../data/queries';
import { cn } from '../../lib/cn';
import { resolveGoalColors } from '../../lib/goalColors';
import { goalIcon, Icon, type IconSvgElement } from '../../lib/icons';
import { useResolvedTheme, useUiStore } from '../../state/uiStore';
import { IconButton } from '../ui/IconButton';
import { Popover, PopoverHeading, PopoverItem } from '../ui/Popover';
import { HelpPopover } from './popovers';

const NAV_ITEMS: readonly {
  to: '/season' | '/toolkit' | '/tasks' | '/journal' | '/focus' | '/stats';
  label: string;
  icon: IconSvgElement;
  tourId: string;
}[] = [
  { to: '/season', label: 'Season', icon: Compass, tourId: 'nav-season' },
  { to: '/toolkit', label: 'Toolkit', icon: ToolboxIcon, tourId: 'nav-toolkit' },
  { to: '/tasks', label: 'Tasks', icon: Task01Icon, tourId: 'nav-tasks' },
  { to: '/journal', label: 'Journal', icon: BookOpen, tourId: 'nav-journal' },
  { to: '/focus', label: 'Focus', icon: Timer01Icon, tourId: 'nav-focus' },
  { to: '/stats', label: 'Stats', icon: ChartColumnIcon, tourId: 'nav-stats' },
];

const NEW_GOAL_COLORS = ['blue', 'green', 'teal', 'purple', 'pink', 'orange', 'indigo', 'yellow', 'red'];

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');
}

function NavItem({
  label,
  icon,
  active,
  collapsed,
  badge,
  tourId,
  onClick,
}: {
  label: string;
  icon: IconSvgElement;
  active: boolean;
  collapsed: boolean;
  badge?: boolean;
  tourId?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      data-tour={tourId}
      title={collapsed ? label : undefined}
      aria-current={active ? 'page' : undefined}
      onClick={onClick}
      className={cn(
        'flex h-8 w-full items-center gap-2.5 rounded-lg px-2 text-body font-medium text-sidebar-foreground transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground',
        active && 'bg-sidebar-accent text-sidebar-accent-foreground',
        collapsed && 'justify-center px-0',
      )}
    >
      <span className="relative flex size-4 shrink-0 items-center justify-center">
        <Icon icon={icon} size={16} />
        {badge ? (
          <span className="absolute -top-0.5 -right-0.5 size-2 rounded-full bg-coach-brand ring-1 ring-sidebar" />
        ) : null}
      </span>
      {collapsed ? null : <span className="min-w-0 flex-1 truncate text-left">{label}</span>}
    </button>
  );
}

function GoalRow({
  goal,
  active,
  collapsed,
  isDark,
  onClick,
}: {
  goal: Goal;
  active: boolean;
  collapsed: boolean;
  isDark: boolean;
  onClick: () => void;
}) {
  const colors = resolveGoalColors(goal.color, isDark);
  return (
    <button
      type="button"
      title={collapsed ? goal.name : undefined}
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        'flex h-8 w-full items-center gap-2.5 rounded-lg px-2 text-body font-medium text-sidebar-foreground transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground',
        active && 'bg-sidebar-accent text-sidebar-accent-foreground',
        collapsed && 'justify-center px-0',
      )}
    >
      <span className="flex size-4 shrink-0 items-center justify-center" style={{ color: colors.lineColor }}>
        <Icon icon={goalIcon(goal.icon)} size={16} />
      </span>
      {collapsed ? null : <span className="min-w-0 flex-1 truncate text-left">{goal.name}</span>}
    </button>
  );
}

export function NavRail() {
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const railCollapsed = useUiStore((state) => state.railCollapsed);
  const railWidth = useUiStore((state) => state.railWidth);
  const setRailWidth = useUiStore((state) => state.setRailWidth);
  const resetRailWidth = useUiStore((state) => state.resetRailWidth);
  const selectedGoalId = useUiStore((state) => state.selectedGoalId);
  const toggleGoalFilter = useUiStore((state) => state.toggleGoalFilter);
  const toggleTheme = useUiStore((state) => state.toggleTheme);
  const openSettings = useUiStore((state) => state.openSettings);
  const showCompletedGoals = useUiStore((state) => state.showCompletedGoals);
  const startWalkthrough = useUiStore((state) => state.startWalkthrough);
  const toggleShortcutsHelp = useUiStore((state) => state.toggleShortcutsHelp);
  const requestJournalIntent = useUiStore((state) => state.requestJournalIntent);
  const goalsQuery = useGoals();
  const saveGoal = useSaveGoal();
  const appSettings = useAppSettings().data;
  const isDark = useResolvedTheme() === 'dark';
  const displayName = appSettings?.profile.displayName.trim() || 'Friend';
  const showTasksShortcut = appSettings?.sidebarTasksShortcut ?? true;

  const [adding, setAdding] = useState<'season' | 'support' | null>(null);
  const [draftName, setDraftName] = useState('');
  const [collapsedGroups, setCollapsedGroups] = useState<{ season: boolean; support: boolean }>({
    season: false,
    support: false,
  });
  const dragRef = useRef<{ startX: number; startWidth: number } | null>(null);

  const goals = goalsQuery.data ?? [];
  const visibleGoals = goals.filter((goal) => !goal.archived && (showCompletedGoals || !goal.completedAt));
  const seasonGoals = sortGoals(visibleGoals.filter((goal) => goal.kind === 'season'));
  const supportAreas = sortGoals(visibleGoals.filter((goal) => goal.kind === 'support' || goal.kind === 'inbox'));
  const navItems = NAV_ITEMS.filter((item) => item.to !== '/tasks' || showTasksShortcut);

  const onResizePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    const handle = event.currentTarget;
    handle.setPointerCapture?.(event.pointerId);
    dragRef.current = { startX: event.clientX, startWidth: railWidth };
    document.body.style.cursor = 'ew-resize';
    document.body.style.userSelect = 'none';
    const onMove = (moveEvent: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      setRailWidth(drag.startWidth + (moveEvent.clientX - drag.startX));
    };
    const onEnd = () => {
      dragRef.current = null;
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onEnd);
      window.removeEventListener('pointercancel', onEnd);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onEnd);
    window.addEventListener('pointercancel', onEnd);
  };

  const startAdding = (kind: 'season' | 'support') => {
    setAdding(kind);
    setDraftName('');
    setCollapsedGroups((current) => ({ ...current, [kind]: false }));
  };

  const commitNewGoal = async (kind: 'season' | 'support') => {
    const name = draftName.trim();
    setAdding(null);
    setDraftName('');
    if (!name) return;
    const goalKind: GoalKind = kind === 'season' ? 'season' : 'support';
    const color = NEW_GOAL_COLORS[goals.length % NEW_GOAL_COLORS.length] ?? 'blue';
    await saveGoal.mutateAsync(
      createGoal({
        name,
        kind: goalKind,
        color,
        icon: kind === 'season' ? 'target' : 'flag',
        order: nextOrder(goals.filter((goal) => goal.kind === goalKind)),
      }),
    );
    toast(`Added ${kind === 'season' ? 'season goal' : 'support area'} “${name}”`);
  };

  const selectGoal = (goalId: Goal['id']) => {
    toggleGoalFilter(goalId);
    void navigate({ to: '/' });
  };

  const renderGroup = (
    key: 'season' | 'support',
    label: string,
    addLabel: string,
    items: Goal[],
  ) => {
    const groupCollapsed = collapsedGroups[key];
    return (
      <div role="group" aria-label={label} className="flex flex-col gap-0.5">
        {railCollapsed ? (
          <div className="mx-auto my-1 h-px w-6 bg-border" />
        ) : (
          <div className="sticky top-0 z-10 flex items-center bg-sidebar px-2 pt-2 pb-1">
            <button
              type="button"
              aria-expanded={!groupCollapsed}
              onClick={() => setCollapsedGroups((current) => ({ ...current, [key]: !current[key] }))}
              className="flex items-center gap-1 text-caption font-medium text-muted-foreground transition-colors hover:text-foreground"
            >
              <span>{label}</span>
              <Icon
                icon={ChevronDown}
                size={12}
                className={cn('transition-transform', groupCollapsed && '-rotate-90')}
              />
            </button>
            <div className="ml-auto flex items-center gap-1">
              {groupCollapsed ? (
                <span className="text-caption text-muted-foreground tabular-nums">{items.length}</span>
              ) : null}
              <IconButton label={addLabel} size="sm" onClick={() => startAdding(key)}>
                <Icon icon={Plus} size={14} />
              </IconButton>
            </div>
          </div>
        )}
        {!groupCollapsed || railCollapsed
          ? items.map((goal) => (
              <GoalRow
                key={goal.id}
                goal={goal}
                active={selectedGoalId === goal.id}
                collapsed={railCollapsed}
                isDark={isDark}
                onClick={() => selectGoal(goal.id)}
              />
            ))
          : null}
        {adding === key && !railCollapsed ? (
          <div className="px-1 py-0.5">
            <input
              autoFocus
              value={draftName}
              onChange={(event) => setDraftName(event.target.value)}
              onBlur={() => void commitNewGoal(key)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  void commitNewGoal(key);
                } else if (event.key === 'Escape') {
                  event.preventDefault();
                  setAdding(null);
                  setDraftName('');
                }
              }}
              placeholder={addLabel}
              aria-label={addLabel}
              className="h-8 w-full rounded-lg border border-border bg-card px-2 text-body text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-focus"
            />
          </div>
        ) : null}
      </div>
    );
  };

  return (
    <div className="relative z-20 flex shrink-0 bg-background py-2 pl-2">
      <nav
        aria-label="Main"
        style={{ width: railCollapsed ? 56 : railWidth }}
        className={cn(
          'flex flex-col gap-0.5 overflow-hidden rounded-xl border border-sidebar-border bg-sidebar p-2 shadow-sm',
          !railCollapsed && 'transition-[width] duration-200 ease-out motion-reduce:transition-none',
        )}
      >
        {navItems.map((item) => (
          <NavItem
            key={item.to}
            label={item.label}
            icon={item.icon}
            tourId={item.tourId}
            active={pathname === item.to || pathname.startsWith(`${item.to}/`)}
            collapsed={railCollapsed}
            badge={item.to === '/season'}
            onClick={() => void navigate({ to: item.to })}
          />
        ))}
        <div className="mt-1.5 flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto pb-4">
          {renderGroup('season', 'Season goals', 'New goal', seasonGoals)}
          {renderGroup('support', 'Support areas', 'New support area', supportAreas)}
        </div>
        <div className="flex shrink-0 flex-col gap-2 pt-2">
          <div className={cn('flex items-center gap-2', railCollapsed && 'flex-col-reverse gap-2')}>
            <Popover
              align="start"
              side="top"
              trigger={
                <button
                  type="button"
                  aria-label="Menu"
                  className={cn(
                    'flex h-8 min-w-0 items-center gap-2 rounded-full outline-none transition-opacity hover:opacity-80 focus-visible:bg-selected',
                    railCollapsed ? 'w-8 justify-center' : 'flex-1 pr-2 text-left',
                  )}
                >
                  <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-muted text-caption font-medium text-foreground">
                    {initials(displayName)}
                  </span>
                  {railCollapsed ? null : (
                    <span className="min-w-0 flex-1 truncate text-body font-medium text-foreground">{displayName}</span>
                  )}
                </button>
              }
            >
              <div className="px-2 py-1.5">
                <p className="truncate text-body font-medium">{displayName}</p>
                <p className="truncate text-caption text-muted-foreground">
                  {appSettings?.profile.email.trim() || 'Local-first · no account'}
                </p>
              </div>
              <div className="my-1 h-px bg-border" />
              <PopoverItem
                icon={<Icon icon={BookOpen} size={15} />}
                label="Brain dump"
                onSelect={() => {
                  void navigate({ to: '/journal' });
                  requestJournalIntent('braindump');
                }}
              />
              {!showTasksShortcut ? (
                <PopoverItem
                  icon={<Icon icon={Task01Icon} size={15} />}
                  label="Tasks"
                  onSelect={() => void navigate({ to: '/tasks' })}
                />
              ) : null}
              <PopoverItem
                icon={<Icon icon={Task01Icon} size={15} />}
                label="Import tasks"
                onSelect={() => openSettings('import-tasks')}
              />
              <PopoverItem
                icon={<Icon icon={Compass} size={15} />}
                label="Replay walkthrough"
                onSelect={startWalkthrough}
              />
              <PopoverItem
                icon={<Icon icon={Settings01Icon} size={15} />}
                label="Keyboard shortcuts"
                onSelect={toggleShortcutsHelp}
              />
              <div className="my-1 h-px bg-border" />
              <PopoverHeading>Appearance</PopoverHeading>
              <PopoverItem
                icon={<Icon icon={isDark ? Sun : Moon} size={15} />}
                label={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
                onSelect={toggleTheme}
              />
              <PopoverItem
                icon={<Icon icon={Settings01Icon} size={15} />}
                label="Settings"
                onSelect={() => openSettings()}
              />
            </Popover>
            <div className={cn('flex shrink-0 items-center', railCollapsed && 'flex-col-reverse gap-2')}>
              <HelpPopover variant="icon" />
              <IconButton label="Settings" data-tour="nav-settings" onClick={() => openSettings()}>
                <Icon icon={Settings01Icon} size={16} />
              </IconButton>
            </div>
          </div>
        </div>
      </nav>
      {railCollapsed ? null : (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize navigation rail"
          onPointerDown={onResizePointerDown}
          onDoubleClick={resetRailWidth}
          className="absolute inset-y-2 right-0 z-30 hidden w-2 translate-x-1/2 cursor-ew-resize sm:flex"
        />
      )}
    </div>
  );
}
