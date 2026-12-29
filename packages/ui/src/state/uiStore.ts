import { useEffect, useState } from 'react';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import {
  normalizeHabitSummaryDays,
  toDateKey,
  type Block,
  type BlockId,
  type CoachThreadId,
  type DateKey,
  type GoalId,
  type HabitSummaryDays,
  type JournalEntryId,
  type TaskId,
} from '@superfocus/core';
import { isStatsSectionId, type StatsSectionId } from '../lib/statsSections';

export type Theme = 'light' | 'dark' | 'system';
export type ResolvedTheme = 'light' | 'dark';
export type CalendarView = 'day' | 'threeDays' | 'week' | 'month';
export type SeasonFlow = 'plan' | 'wrap' | 'restart';
export type SettingsTab =
  | 'general'
  | 'journal'
  | 'coach'
  | 'blocking'
  | 'budget'
  | 'top-thing'
  | 'import-tasks'
  | 'desktop'
  | 'download-apps'
  | 'refer'
  | 'legal';
export type JournalIntentKind = 'compose' | 'braindump';
export type ToolkitSection = 'integrations' | 'extensions' | 'loops';

export const DEFAULT_RAIL_WIDTH = 224;
export const MIN_RAIL_WIDTH = 180;
export const MAX_RAIL_WIDTH = 360;

interface UiState {
  theme: Theme;
  setTheme: (theme: Theme) => void;
  toggleTheme: () => void;
  view: CalendarView;
  setView: (view: CalendarView) => void;
  currentDate: DateKey;
  setCurrentDate: (date: DateKey) => void;
  railCollapsed: boolean;
  toggleRail: () => void;
  setRailCollapsed: (collapsed: boolean) => void;
  railWidth: number;
  setRailWidth: (width: number) => void;
  resetRailWidth: () => void;
  rightPanelVisible: boolean;
  toggleRightPanel: () => void;
  selectedBlockId: BlockId | null;
  selectedOccurrenceDate: DateKey | null;
  selectBlock: (blockId: BlockId, occurrenceDate: DateKey | null) => void;
  clearSelection: () => void;
  selectedGoalId: GoalId | null;
  toggleGoalFilter: (goalId: GoalId) => void;
  clearGoalFilter: () => void;
  allDayCollapsed: boolean;
  toggleAllDay: () => void;
  stackRowCollapsed: boolean;
  toggleStackRow: () => void;
  blockClipboard: Block | null;
  copyBlock: (block: Block) => void;
  clearBlockClipboard: () => void;
  hoveredSlot: { dateKey: DateKey; minutes: number } | null;
  setHoveredSlot: (slot: { dateKey: DateKey; minutes: number } | null) => void;
  hoveredBlock: { blockId: BlockId; occurrenceDate: DateKey } | null;
  setHoveredBlock: (block: { blockId: BlockId; occurrenceDate: DateKey } | null) => void;
  hoveredStackTaskId: TaskId | null;
  setHoveredStackTaskId: (taskId: TaskId | null) => void;
  selectedTaskId: TaskId | null;
  selectTask: (taskId: TaskId | null) => void;
  tasksShowCompleted: boolean;
  toggleTasksShowCompleted: () => void;
  showArchivedGoals: boolean;
  toggleShowArchivedGoals: () => void;
  seasonFlow: SeasonFlow | null;
  openSeasonFlow: (flow: SeasonFlow) => void;
  closeSeasonFlow: () => void;
  coachHandoff: string | null;
  setCoachHandoff: (prompt: string | null) => void;
  showCompletedGoals: boolean;
  toggleShowCompletedGoals: () => void;
  settingsOpen: boolean;
  settingsTab: SettingsTab;
  openSettings: (tab?: SettingsTab) => void;
  closeSettings: () => void;
  setSettingsTab: (tab: SettingsTab) => void;
  walkthroughActive: boolean;
  walkthroughStep: number;
  startWalkthrough: () => void;
  stopWalkthrough: () => void;
  setWalkthroughStep: (step: number) => void;
  shortcutsHelpOpen: boolean;
  toggleShortcutsHelp: () => void;
  closeShortcutsHelp: () => void;
  journalIntent: { kind: JournalIntentKind; nonce: number } | null;
  requestJournalIntent: (kind: JournalIntentKind) => void;
  clearJournalIntent: () => void;
  journalHighlightId: JournalEntryId | null;
  setJournalHighlightId: (id: JournalEntryId | null) => void;
  coachFocusNonce: number;
  requestCoachFocus: () => void;
  selectedCoachThreadId: CoachThreadId | null;
  setSelectedCoachThreadId: (id: CoachThreadId | null) => void;
  coachReportId: string | null;
  setCoachReportId: (id: string | null) => void;
  coachKickoffOpen: boolean;
  openCoachKickoff: () => void;
  closeCoachKickoff: () => void;
  coachVoiceNonce: number;
  requestCoachVoice: () => void;
  clearCoachVoice: () => void;
  toolkitSection: ToolkitSection | null;
  requestToolkitSection: (section: ToolkitSection) => void;
  clearToolkitSection: () => void;
  statsHiddenItems: StatsSectionId[];
  toggleStatsHiddenItem: (id: StatsSectionId) => void;
  setStatsHiddenItems: (ids: StatsSectionId[]) => void;
  habitSummaryDays: HabitSummaryDays;
  setHabitSummaryDays: (days: number) => void;
}

export const useUiStore = create<UiState>()(
  persist(
    (set) => ({
      theme: 'system',
      setTheme: (theme) => set({ theme }),
      toggleTheme: () =>
        set((state) => {
          const resolved = resolveTheme(state.theme, systemPrefersDark());
          return { theme: resolved === 'dark' ? 'light' : 'dark' };
        }),
      view: 'week',
      setView: (view) => set({ view }),
      currentDate: toDateKey(new Date()),
      setCurrentDate: (currentDate) => set({ currentDate }),
      railCollapsed: false,
      toggleRail: () => set((state) => ({ railCollapsed: !state.railCollapsed })),
      setRailCollapsed: (railCollapsed) => set({ railCollapsed }),
      railWidth: DEFAULT_RAIL_WIDTH,
      setRailWidth: (railWidth) =>
        set({ railWidth: Math.max(MIN_RAIL_WIDTH, Math.min(MAX_RAIL_WIDTH, Math.round(railWidth))) }),
      resetRailWidth: () => set({ railWidth: DEFAULT_RAIL_WIDTH }),
      rightPanelVisible: true,
      toggleRightPanel: () => set((state) => ({ rightPanelVisible: !state.rightPanelVisible })),
      selectedBlockId: null,
      selectedOccurrenceDate: null,
      selectBlock: (selectedBlockId, selectedOccurrenceDate) => set({ selectedBlockId, selectedOccurrenceDate }),
      clearSelection: () => set({ selectedBlockId: null, selectedOccurrenceDate: null }),
      selectedGoalId: null,
      toggleGoalFilter: (goalId) =>
        set((state) => ({ selectedGoalId: state.selectedGoalId === goalId ? null : goalId })),
      clearGoalFilter: () => set({ selectedGoalId: null }),
      allDayCollapsed: false,
      toggleAllDay: () => set((state) => ({ allDayCollapsed: !state.allDayCollapsed })),
      stackRowCollapsed: false,
      toggleStackRow: () => set((state) => ({ stackRowCollapsed: !state.stackRowCollapsed })),
      blockClipboard: null,
      copyBlock: (blockClipboard) => set({ blockClipboard }),
      clearBlockClipboard: () => set({ blockClipboard: null }),
      hoveredSlot: null,
      setHoveredSlot: (hoveredSlot) => set({ hoveredSlot }),
      hoveredBlock: null,
      setHoveredBlock: (hoveredBlock) => set({ hoveredBlock }),
      hoveredStackTaskId: null,
      setHoveredStackTaskId: (hoveredStackTaskId) => set({ hoveredStackTaskId }),
      selectedTaskId: null,
      selectTask: (selectedTaskId) => set({ selectedTaskId }),
      tasksShowCompleted: false,
      toggleTasksShowCompleted: () => set((state) => ({ tasksShowCompleted: !state.tasksShowCompleted })),
      showArchivedGoals: false,
      toggleShowArchivedGoals: () => set((state) => ({ showArchivedGoals: !state.showArchivedGoals })),
      seasonFlow: null,
      openSeasonFlow: (seasonFlow) => set({ seasonFlow }),
      closeSeasonFlow: () => set({ seasonFlow: null }),
      coachHandoff: null,
      setCoachHandoff: (coachHandoff) => set({ coachHandoff }),
      showCompletedGoals: false,
      toggleShowCompletedGoals: () => set((state) => ({ showCompletedGoals: !state.showCompletedGoals })),
      settingsOpen: false,
      settingsTab: 'general',
      openSettings: (tab) => set({ settingsOpen: true, settingsTab: tab ?? 'general' }),
      closeSettings: () => set({ settingsOpen: false }),
      setSettingsTab: (settingsTab) => set({ settingsTab }),
      walkthroughActive: false,
      walkthroughStep: 0,
      startWalkthrough: () => set({ walkthroughActive: true, walkthroughStep: 0 }),
      stopWalkthrough: () => set({ walkthroughActive: false, walkthroughStep: 0 }),
      setWalkthroughStep: (walkthroughStep) => set({ walkthroughStep }),
      shortcutsHelpOpen: false,
      toggleShortcutsHelp: () => set((state) => ({ shortcutsHelpOpen: !state.shortcutsHelpOpen })),
      closeShortcutsHelp: () => set({ shortcutsHelpOpen: false }),
      journalIntent: null,
      requestJournalIntent: (kind) => set((state) => ({ journalIntent: { kind, nonce: (state.journalIntent?.nonce ?? 0) + 1 } })),
      clearJournalIntent: () => set({ journalIntent: null }),
      journalHighlightId: null,
      setJournalHighlightId: (journalHighlightId) => set({ journalHighlightId }),
      coachFocusNonce: 0,
      requestCoachFocus: () => set((state) => ({ coachFocusNonce: state.coachFocusNonce + 1 })),
      selectedCoachThreadId: null,
      setSelectedCoachThreadId: (selectedCoachThreadId) => set({ selectedCoachThreadId }),
      coachReportId: null,
      setCoachReportId: (coachReportId) => set({ coachReportId }),
      coachKickoffOpen: false,
      openCoachKickoff: () => set({ coachKickoffOpen: true }),
      closeCoachKickoff: () => set({ coachKickoffOpen: false }),
      coachVoiceNonce: 0,
      requestCoachVoice: () => set((state) => ({ coachVoiceNonce: state.coachVoiceNonce + 1 })),
      clearCoachVoice: () => set({ coachVoiceNonce: 0 }),
      toolkitSection: null,
      requestToolkitSection: (toolkitSection) => set({ toolkitSection }),
      clearToolkitSection: () => set({ toolkitSection: null }),
      statsHiddenItems: [],
      toggleStatsHiddenItem: (id) =>
        set((state) => ({
          statsHiddenItems: state.statsHiddenItems.includes(id)
            ? state.statsHiddenItems.filter((item) => item !== id)
            : [...state.statsHiddenItems, id],
        })),
      setStatsHiddenItems: (statsHiddenItems) =>
        set({ statsHiddenItems: [...new Set(statsHiddenItems)].filter(isStatsSectionId) }),
      habitSummaryDays: 7,
      setHabitSummaryDays: (days) => set({ habitSummaryDays: normalizeHabitSummaryDays(days) }),
    }),
    {
      name: 'superfocus-clone:ui',
      partialize: (state) => ({
        theme: state.theme,
        view: state.view,
        railCollapsed: state.railCollapsed,
        railWidth: state.railWidth,
        rightPanelVisible: state.rightPanelVisible,
        showCompletedGoals: state.showCompletedGoals,
        statsHiddenItems: state.statsHiddenItems,
        habitSummaryDays: state.habitSummaryDays,
      }),
      merge: (persisted, current) => {
        const merged = { ...current, ...(persisted as Partial<UiState>) };
        return {
          ...merged,
          statsHiddenItems: Array.isArray(merged.statsHiddenItems)
            ? merged.statsHiddenItems.filter(isStatsSectionId)
            : [],
          habitSummaryDays: normalizeHabitSummaryDays(merged.habitSummaryDays),
        };
      },
    },
  ),
);

function systemPrefersDark(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

export function resolveTheme(theme: Theme, prefersDark: boolean): ResolvedTheme {
  if (theme === 'system') return prefersDark ? 'dark' : 'light';
  return theme;
}

function useSystemPrefersDark(): boolean {
  const [prefersDark, setPrefersDark] = useState(systemPrefersDark);
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const query = window.matchMedia('(prefers-color-scheme: dark)');
    const update = () => setPrefersDark(query.matches);
    update();
    query.addEventListener?.('change', update);
    return () => query.removeEventListener?.('change', update);
  }, []);
  return prefersDark;
}

export function useResolvedTheme(): ResolvedTheme {
  const theme = useUiStore((state) => state.theme);
  const prefersDark = useSystemPrefersDark();
  return resolveTheme(theme, prefersDark);
}

export function useApplyTheme(): void {
  const theme = useUiStore((state) => state.theme);
  const prefersDark = useSystemPrefersDark();
  const resolved = resolveTheme(theme, prefersDark);

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dark', resolved === 'dark');
    root.setAttribute('data-theme', resolved);
    root.style.colorScheme = resolved;
  }, [resolved]);
}
