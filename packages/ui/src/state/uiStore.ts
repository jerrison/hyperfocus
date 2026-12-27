import { useEffect } from 'react';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { toDateKey, type BlockId, type DateKey, type GoalId, type TaskId } from '@superfocus/core';

export type Theme = 'light' | 'dark';
export type CalendarView = 'day' | 'week' | 'month';
export type SeasonFlow = 'plan' | 'wrap' | 'restart';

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
  selectBlock: (blockId: BlockId, occurrenceDate: DateKey) => void;
  clearSelection: () => void;
  selectedGoalId: GoalId | null;
  toggleGoalFilter: (goalId: GoalId) => void;
  clearGoalFilter: () => void;
  allDayCollapsed: boolean;
  toggleAllDay: () => void;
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
}

export const useUiStore = create<UiState>()(
  persist(
    (set) => ({
      theme: 'light',
      setTheme: (theme) => set({ theme }),
      toggleTheme: () => set((state) => ({ theme: state.theme === 'light' ? 'dark' : 'light' })),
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
    }),
    {
      name: 'superfocus-clone:ui',
      partialize: (state) => ({
        theme: state.theme,
        view: state.view,
        railCollapsed: state.railCollapsed,
        railWidth: state.railWidth,
        rightPanelVisible: state.rightPanelVisible,
      }),
    },
  ),
);

export function useApplyTheme(): void {
  const theme = useUiStore((state) => state.theme);

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dark', theme === 'dark');
    root.setAttribute('data-theme', theme);
    root.style.colorScheme = theme;
  }, [theme]);
}
