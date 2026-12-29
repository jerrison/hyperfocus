import { useCallback, useMemo, useState } from 'react';
import { BarChart3, CalendarDays, CheckSquare, MessageCircle, NotebookPen } from 'lucide-react';
import { toast } from 'sonner';
import {
  dateKeyOfTimestamp,
  defaultCalendarSettings,
  defaultMobileSettings,
  expandBlocks,
  isTaskCompletedOn,
  setTaskCompletion,
  toDateKey,
  type Block,
  type BlockId,
  type FocusSession,
  type Goal,
  type JournalEntryId,
  type MobileIntentResult,
  type MobileTab,
  type Notice,
  type Task,
  type TaskId,
} from '@superfocus/core';
import { FocusSummaryDialog } from '../components/focus/FocusSummaryDialog';
import { Toaster } from '../components/shell/Toaster';
import {
  useAppSettings,
  useBlocks,
  useCalendarSettings,
  useFocusSessions,
  useGoals,
  useMobileSettings,
  useNotices,
  useSaveTask,
  useTasks,
} from '../data/queries';
import { useFocus, useFocusClock } from '../focus/FocusContext';
import { cn } from '../lib/cn';
import { useUiStore } from '../state/uiStore';
import { useBackHandler } from './backHandler';
import { BlockingScreen } from './BlockingScreen';
import { BraindumpScreen } from './BraindumpScreen';
import { CalendarScreen } from './CalendarScreen';
import { CoachScreen } from './CoachScreen';
import { FocusScreen } from './FocusScreen';
import { JournalScreen } from './JournalScreen';
import { MobileBlockDetail } from './MobileBlockDetail';
import { MobileOnboarding } from './MobileOnboarding';
import { QuickAddSheet } from './QuickAddSheet';
import { SettingsScreen } from './SettingsScreen';
import { StatsScreen } from './StatsScreen';
import { TasksScreen } from './TasksScreen';
import { Sheet } from './ui';
import { haptic } from './native';
import { useApplySystemBars, useMobileSync } from './useMobileNative';

type BottomTab = Extract<MobileTab, 'calendar' | 'tasks' | 'coach' | 'journal' | 'stats'>;

type Overlay =
  | { kind: 'focus' }
  | { kind: 'settings' }
  | { kind: 'blocking'; returnTo?: 'settings' | 'focus' }
  | { kind: 'braindump'; initialText: string | null; initialImage: string | null; key: number };

let overlayKey = 0;
const nextOverlayKey = () => {
  overlayKey += 1;
  return overlayKey;
};

const TABS: readonly { value: BottomTab; label: string; icon: typeof CalendarDays }[] = [
  { value: 'calendar', label: 'Calendar', icon: CalendarDays },
  { value: 'tasks', label: 'Tasks', icon: CheckSquare },
  { value: 'coach', label: 'Coach', icon: MessageCircle },
  { value: 'journal', label: 'Journal', icon: NotebookPen },
  { value: 'stats', label: 'Stats', icon: BarChart3 },
];

const EMPTY_BLOCKS: Block[] = [];
const EMPTY_TASKS: Task[] = [];
const EMPTY_GOALS: Goal[] = [];
const EMPTY_FOCUS_SESSIONS: FocusSession[] = [];
const EMPTY_NOTICES: Notice[] = [];

export function MobileApp() {
  useApplySystemBars();
  const appSettingsQuery = useAppSettings();
  const blocksQuery = useBlocks();
  const tasksQuery = useTasks();
  const goalsQuery = useGoals();
  const focusSessionsQuery = useFocusSessions();
  const mobileSettingsQuery = useMobileSettings();
  const calendarSettingsQuery = useCalendarSettings();
  const noticesQuery = useNotices();
  const appSettings = appSettingsQuery.data;
  const blocks = blocksQuery.data ?? EMPTY_BLOCKS;
  const tasks = tasksQuery.data ?? EMPTY_TASKS;
  const goals = goalsQuery.data ?? EMPTY_GOALS;
  const focusSessions = focusSessionsQuery.data ?? EMPTY_FOCUS_SESSIONS;
  const notices = noticesQuery.data ?? EMPTY_NOTICES;
  const mobileSettings = mobileSettingsQuery.data ?? defaultMobileSettings;
  const calendarSettings = calendarSettingsQuery.data ?? defaultCalendarSettings;
  const ready =
    appSettingsQuery.isSuccess &&
    blocksQuery.isSuccess &&
    tasksQuery.isSuccess &&
    goalsQuery.isSuccess &&
    focusSessionsQuery.isSuccess &&
    mobileSettingsQuery.isSuccess &&
    calendarSettingsQuery.isSuccess &&
    noticesQuery.isSuccess;
  const saveTask = useSaveTask();
  const { snapshot, command } = useFocus();
  const clock = useFocusClock();

  const currentDate = useUiStore((state) => state.currentDate);
  const selectedBlockId = useUiStore((state) => state.selectedBlockId);
  const selectedOccurrenceDate = useUiStore((state) => state.selectedOccurrenceDate);
  const selectBlock = useUiStore((state) => state.selectBlock);
  const clearSelection = useUiStore((state) => state.clearSelection);
  const selectedTaskId = useUiStore((state) => state.selectedTaskId);
  const selectTask = useUiStore((state) => state.selectTask);
  const journalHighlightId = useUiStore((state) => state.journalHighlightId);
  const setJournalHighlightId = useUiStore((state) => state.setJournalHighlightId);
  const setCoachReportId = useUiStore((state) => state.setCoachReportId);

  const [tab, setTab] = useState<BottomTab>('calendar');
  const [overlays, setOverlays] = useState<Overlay[]>([]);
  const [quickAddOpen, setQuickAddOpen] = useState(false);

  const pushOverlay = useCallback((overlay: Overlay) => {
    setOverlays([overlay]);
  }, []);
  const popOverlay = useCallback(() => {
    setOverlays((current) => current.slice(0, -1));
  }, []);
  const pushBraindump = useCallback(
    (initialText: string | null, initialImage: string | null = null) =>
      pushOverlay({ kind: 'braindump', initialText, initialImage, key: nextOverlayKey() }),
    [pushOverlay],
  );

  const handleIntent = useCallback(
    (result: MobileIntentResult) => {
      if (result.focusAction === 'pause') {
        void command({ type: 'pause' }).catch(() => toast("Couldn't pause focus."));
        setOverlays((current) =>
          current.some((overlay) => overlay.kind === 'focus') ? current : [...current, { kind: 'focus' }],
        );
        return;
      }
      if (result.focusAction === 'end') {
        void command({ type: 'finish', origin: 'main' }).catch(() => toast("Couldn't end focus."));
        return;
      }
      if (result.quickAdd) {
        clearSelection();
        selectTask(null);
        setOverlays([]);
        setQuickAddOpen(true);
      } else if (
        result.focusAction ||
        result.tab ||
        result.openBlock ||
        result.openTaskId ||
        result.openReportId ||
        result.startFocusBlockId ||
        result.toggleHabitId ||
        result.brainDumpText
      ) {
        setQuickAddOpen(false);
      }
      if (result.tab) {
        clearSelection();
        selectTask(null);
        if (result.tab === 'focus' && !result.startFocusBlockId) pushOverlay({ kind: 'focus' });
        else if (result.tab === 'settings') pushOverlay({ kind: 'settings' });
        else if (result.tab === 'blocking') pushOverlay({ kind: 'blocking' });
        else if (result.tab === 'braindump') pushBraindump(result.brainDumpText, result.brainDumpImage);
        else if (result.tab !== 'focus') {
          setOverlays([]);
          setTab(result.tab);
        }
      }
      if (result.openBlock) {
        setOverlays([]);
        setTab('calendar');
        selectBlock(result.openBlock.blockId as BlockId, result.openBlock.occurrenceDate);
      }
      if (result.openTaskId) {
        setOverlays([]);
        setTab('tasks');
        selectTask(result.openTaskId as TaskId);
      }
      if (result.openReportId) {
        setOverlays([]);
        setTab('coach');
        setCoachReportId(result.openReportId);
      }
      if (result.startFocusBlockId) {
        const block = blocks.find((item) => item.id === result.startFocusBlockId);
        if (block) {
          const todayKey = toDateKey(new Date());
          const occursToday = expandBlocks([block], todayKey, todayKey).length > 0;
          const occurrenceDate = occursToday ? todayKey : dateKeyOfTimestamp(block.startTime);
          void command({ type: 'startBlock', blockId: block.id, occurrenceDate })
            .then(() => pushOverlay({ kind: 'focus' }))
            .catch(() => toast("Couldn't start focus on that block."));
        } else {
          pushOverlay({ kind: 'focus' });
        }
      }
      if (result.toggleHabitId) {
        const task = tasks.find((item) => item.id === result.toggleHabitId);
        if (task) {
          const todayKey = toDateKey(new Date());
          const next = !isTaskCompletedOn(task, todayKey);
          saveTask.mutate(setTaskCompletion(task, next, todayKey));
          haptic();
          toast(next ? 'Habit checked in' : 'Habit unchecked');
        }
      }
    },
    [blocks, tasks, clearSelection, command, pushBraindump, pushOverlay, saveTask, selectBlock, selectTask, setCoachReportId],
  );

  useMobileSync({
    snapshot,
    blocks,
    tasks,
    goals,
    focusSessions,
    mobileSettings,
    notices,
    clock24: calendarSettings.timeFormat === '24h',
    ready,
    onIntent: handleIntent,
  });

  const displayName = appSettings?.profile.displayName ?? 'Friend';
  const topOverlay = overlays[overlays.length - 1] ?? null;
  const focusActive = snapshot.status !== 'idle';

  const openSettings = useCallback(() => pushOverlay({ kind: 'settings' }), [pushOverlay]);
  const openFocus = useCallback(() => pushOverlay({ kind: 'focus' }), [pushOverlay]);
  const openBraindump = useCallback(() => pushBraindump(null), [pushBraindump]);
  const openBlocking = useCallback(
    (returnTo?: 'settings' | 'focus') => pushOverlay({ kind: 'blocking', returnTo }),
    [pushOverlay],
  );

  useBackHandler(() => {
    if (overlays.length > 0) {
      const top = overlays[overlays.length - 1];
      if (top?.kind === 'blocking' && top.returnTo) setOverlays([{ kind: top.returnTo }]);
      else popOverlay();
      return true;
    }
    if (quickAddOpen) {
      setQuickAddOpen(false);
      return true;
    }
    if (selectedBlockId && tab === 'calendar') {
      clearSelection();
      return true;
    }
    if (selectedTaskId) {
      selectTask(null);
      return true;
    }
    if (tab !== 'calendar') {
      clearSelection();
      selectTask(null);
      setTab('calendar');
      return true;
    }
    return false;
  });

  const openTaskFromCalendar = useCallback(
    (taskId: string) => {
      setTab('tasks');
      selectTask(taskId as TaskId);
    },
    [selectTask],
  );

  const openJournalEntry = useCallback(
    (entryId: string) => {
      setTab('journal');
      setJournalHighlightId(entryId as JournalEntryId);
    },
    [setJournalHighlightId],
  );

  const screen = useMemo(() => {
    if (!appSettings) {
      return (
        <div className="flex h-full items-center justify-center text-body text-muted-foreground">Loading…</div>
      );
    }
    if (appSettings.onboarding.completedAt === null) {
      return <MobileOnboarding />;
    }
    if (tab === 'calendar') {
      return (
        <CalendarScreen
          displayName={displayName}
          onOpenSettings={openSettings}
          onOpenBlock={(blockId, occurrenceDate) => selectBlock(blockId as BlockId, occurrenceDate)}
          onOpenTask={openTaskFromCalendar}
          onOpenQuickAdd={() => setQuickAddOpen(true)}
          onOpenJournalEntry={openJournalEntry}
        />
      );
    }
    if (tab === 'tasks') {
      return (
        <TasksScreen
          displayName={displayName}
          onOpenSettings={openSettings}
          selectedTaskId={selectedTaskId}
          onSelectTask={(taskId) => selectTask(taskId as TaskId | null)}
          onStartFocus={() => {
            selectTask(null);
            openFocus();
          }}
        />
      );
    }
    if (tab === 'coach') {
      return <CoachScreen displayName={displayName} onOpenSettings={openSettings} />;
    }
    if (tab === 'journal') {
      return (
        <JournalScreen
          displayName={displayName}
          onOpenSettings={openSettings}
          onOpenBraindump={openBraindump}
          highlightEntryId={journalHighlightId}
          onHighlightConsumed={() => setJournalHighlightId(null)}
        />
      );
    }
    return <StatsScreen displayName={displayName} onOpenSettings={openSettings} />;
  }, [
    appSettings,
    displayName,
    journalHighlightId,
    openBraindump,
    openFocus,
    openJournalEntry,
    openSettings,
    openTaskFromCalendar,
    selectBlock,
    selectTask,
    selectedTaskId,
    setJournalHighlightId,
    tab,
  ]);

  const onboardingPending = !appSettings || appSettings.onboarding.completedAt === null;

  return (
    <div
      data-testid="mobile-app"
      className="flex h-[100dvh] min-h-0 flex-col overflow-hidden bg-background pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)] text-foreground"
    >
      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden pt-[env(safe-area-inset-top)]">
        {screen}
      </div>

      {!onboardingPending && focusActive && !topOverlay ? (
        <button
          type="button"
          data-testid="focus-mini-bar"
          onClick={openFocus}
          className="mx-3 mb-2 flex shrink-0 items-center gap-2 rounded-full border border-border bg-card px-3 py-2 text-left shadow-sm"
        >
          <span className="size-2 shrink-0 rounded-full bg-primary" aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate text-caption font-medium text-foreground">
            {snapshot.currentTask?.title ?? 'Focus session'}
          </span>
          <span className="shrink-0 font-mono text-caption tabular-nums text-muted-foreground">{clock.clock}</span>
        </button>
      ) : null}

      {!onboardingPending ? (
        <nav
          aria-label="Primary"
          className="flex shrink-0 items-stretch border-t border-border bg-card pb-[env(safe-area-inset-bottom)]"
        >
          {TABS.map((item) => {
            const Icon = item.icon;
            const active = tab === item.value;
            return (
              <button
                key={item.value}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => {
                  clearSelection();
                  selectTask(null);
                  setOverlays([]);
                  setTab(item.value);
                }}
                className={cn(
                  'flex min-w-0 flex-1 flex-col items-center gap-0.5 px-1 pt-2 pb-1.5 text-micro font-medium',
                  active ? 'text-primary' : 'text-muted-foreground',
                )}
              >
                <span
                  className={cn(
                    'flex h-7 w-12 items-center justify-center rounded-full transition-colors',
                    active ? 'bg-primary text-primary-foreground' : 'text-muted-foreground',
                  )}
                >
                  <Icon className="size-4.5" aria-hidden="true" />
                </span>
                {item.label}
              </button>
            );
          })}
        </nav>
      ) : null}

      {topOverlay ? (
        <div
          data-testid={`overlay-${topOverlay.kind}`}
          className="fixed inset-0 z-40 flex flex-col overflow-hidden bg-card pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]"
        >
          {topOverlay.kind === 'focus' ? (
            <FocusScreen onClose={popOverlay} onOpenBlocking={() => openBlocking('focus')} />
          ) : null}
          {topOverlay.kind === 'settings' ? (
            <SettingsScreen onClose={popOverlay} onOpenBlocking={() => openBlocking('settings')} />
          ) : null}
          {topOverlay.kind === 'blocking' ? (
            <BlockingScreen
              onBack={() => {
                if (topOverlay.returnTo) setOverlays([{ kind: topOverlay.returnTo }]);
                else popOverlay();
              }}
            />
          ) : null}
          {topOverlay.kind === 'braindump' ? (
            <BraindumpScreen
              key={topOverlay.key}
              initialText={topOverlay.initialText}
              initialImage={topOverlay.initialImage}
              onClose={popOverlay}
            />
          ) : null}
        </div>
      ) : null}

      {!onboardingPending && selectedBlockId && tab === 'calendar' && !topOverlay ? (
        <Sheet open onClose={clearSelection} title="Block" testId="block-detail-sheet">
          <MobileBlockDetail
            blockId={selectedBlockId}
            occurrenceDate={selectedOccurrenceDate}
            onClose={clearSelection}
            onStartFocus={() => {
              clearSelection();
              openFocus();
            }}
            onOpenTask={(taskId) => {
              clearSelection();
              openTaskFromCalendar(taskId);
            }}
          />
        </Sheet>
      ) : null}

      {!onboardingPending ? (
        <QuickAddSheet
          open={quickAddOpen}
          onClose={() => setQuickAddOpen(false)}
          defaultDate={currentDate}
          onOpenBraindump={openBraindump}
        />
      ) : null}

      <FocusSummaryDialog />
      <Toaster position="top-center" passThrough />
    </div>
  );
}
