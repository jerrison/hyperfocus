import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  defaultCalendarSettings,
  defaultDesktopSettings,
  defaultFocusSettings,
  defaultMusicSettings,
  defaultReminderSettings,
  type Block,
  type CalendarSettings,
  type DesktopSettings,
  type FocusSettings,
  type Goal,
  type Milestone,
  type MusicSettings,
  type Notice,
  type ReminderSettings,
  type Season,
  type SeasonPlan,
  type Subtask,
  type Task,
} from '@superfocus/core';
import { useLocalStore } from './LocalStoreContext';

export const queryKeys = {
  seasons: ['seasons'] as const,
  seasonPlans: ['seasonPlans'] as const,
  goals: ['goals'] as const,
  milestones: ['milestones'] as const,
  tasks: ['tasks'] as const,
  subtasks: ['subtasks'] as const,
  blocks: ['blocks'] as const,
  focusSessions: ['focusSessions'] as const,
  journalEntries: ['journalEntries'] as const,
  settings: ['settings'] as const,
  focusSettings: ['focusSettings'] as const,
  reminderSettings: ['reminderSettings'] as const,
  musicSettings: ['musicSettings'] as const,
  desktopSettings: ['desktopSettings'] as const,
  notices: ['notices'] as const,
};

export function useSeasons() {
  const store = useLocalStore();
  return useQuery({ queryKey: queryKeys.seasons, queryFn: () => store.seasons.list() });
}

export function useSeasonPlans() {
  const store = useLocalStore();
  return useQuery({ queryKey: queryKeys.seasonPlans, queryFn: () => store.seasonPlans.list() });
}

export function useGoals() {
  const store = useLocalStore();
  return useQuery({ queryKey: queryKeys.goals, queryFn: () => store.goals.list() });
}

export function useMilestones() {
  const store = useLocalStore();
  return useQuery({ queryKey: queryKeys.milestones, queryFn: () => store.milestones.list() });
}

export function useTasks() {
  const store = useLocalStore();
  return useQuery({ queryKey: queryKeys.tasks, queryFn: () => store.tasks.list() });
}

export function useSubtasks() {
  const store = useLocalStore();
  return useQuery({ queryKey: queryKeys.subtasks, queryFn: () => store.subtasks.list() });
}

export function useBlocks() {
  const store = useLocalStore();
  return useQuery({ queryKey: queryKeys.blocks, queryFn: () => store.blocks.list() });
}

export function useFocusSessions() {
  const store = useLocalStore();
  return useQuery({ queryKey: queryKeys.focusSessions, queryFn: () => store.focusSessions.list() });
}

export function useCalendarSettings() {
  const store = useLocalStore();
  return useQuery({
    queryKey: queryKeys.settings,
    queryFn: async () => (await store.settings.get('calendar')) ?? defaultCalendarSettings,
  });
}

export function useFocusSettings() {
  const store = useLocalStore();
  return useQuery({
    queryKey: queryKeys.focusSettings,
    queryFn: async () => (await store.focusSettings.get('focus')) ?? defaultFocusSettings,
  });
}

export function useReminderSettings() {
  const store = useLocalStore();
  return useQuery({
    queryKey: queryKeys.reminderSettings,
    queryFn: async () => (await store.reminderSettings.get('reminders')) ?? defaultReminderSettings,
  });
}

export function useMusicSettings() {
  const store = useLocalStore();
  return useQuery({
    queryKey: queryKeys.musicSettings,
    queryFn: async () => (await store.musicSettings.get('music')) ?? defaultMusicSettings,
  });
}

export function useDesktopSettings() {
  const store = useLocalStore();
  return useQuery({
    queryKey: queryKeys.desktopSettings,
    queryFn: async () => (await store.desktopSettings.get('desktop')) ?? defaultDesktopSettings,
  });
}

export function useNotices() {
  const store = useLocalStore();
  return useQuery({ queryKey: queryKeys.notices, queryFn: () => store.notices.list() });
}

function useSaveSingleton<T extends { id: string }>(queryKey: readonly unknown[], persist: (entity: T) => Promise<void>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: persist,
    onMutate: (entity) => {
      queryClient.setQueryData<T>(queryKey, entity);
    },
    onError: () => {
      void queryClient.invalidateQueries({ queryKey });
    },
  });
}

export function useSaveFocusSettings() {
  const store = useLocalStore();
  return useSaveSingleton<FocusSettings>(queryKeys.focusSettings, (settings) => store.focusSettings.save(settings));
}

export function useSaveReminderSettings() {
  const store = useLocalStore();
  return useSaveSingleton<ReminderSettings>(queryKeys.reminderSettings, (settings) =>
    store.reminderSettings.save(settings),
  );
}

export function useSaveMusicSettings() {
  const store = useLocalStore();
  return useSaveSingleton<MusicSettings>(queryKeys.musicSettings, (settings) => store.musicSettings.save(settings));
}

export function useSaveDesktopSettings() {
  const store = useLocalStore();
  return useSaveSingleton<DesktopSettings>(queryKeys.desktopSettings, (settings) =>
    store.desktopSettings.save(settings),
  );
}

export function useSaveNotice() {
  const store = useLocalStore();
  return useSaveEntity<Notice>(queryKeys.notices, (notice) => store.notices.save(notice));
}

function upsertEntity<T extends { id: string }>(current: T[] | undefined, entity: T): T[] | undefined {
  if (!current) return current;
  return current.some((item) => item.id === entity.id)
    ? current.map((item) => (item.id === entity.id ? entity : item))
    : [...current, entity];
}

function mutationScope(queryKey: readonly unknown[]) {
  return { id: queryKey.join(':') };
}

function useSaveEntity<T extends { id: string }>(queryKey: readonly unknown[], persist: (entity: T) => Promise<void>) {
  const queryClient = useQueryClient();
  return useMutation({
    scope: mutationScope(queryKey),
    mutationFn: persist,
    onMutate: (entity) => {
      queryClient.setQueryData<T[]>(queryKey, (current) => upsertEntity(current, entity));
    },
    onError: () => {
      void queryClient.invalidateQueries({ queryKey });
    },
  });
}

function useDeleteEntity<T extends { id: string }>(queryKey: readonly unknown[], remove: (id: T['id']) => Promise<void>) {
  const queryClient = useQueryClient();
  return useMutation({
    scope: mutationScope(queryKey),
    mutationFn: remove,
    onMutate: (id) => {
      queryClient.setQueryData<T[]>(queryKey, (current) =>
        current ? current.filter((item) => item.id !== id) : current,
      );
    },
    onError: () => {
      void queryClient.invalidateQueries({ queryKey });
    },
  });
}

function useBulkSave<T extends { id: string }>(queryKey: readonly unknown[], persist: (entities: T[]) => Promise<void>) {
  const queryClient = useQueryClient();
  return useMutation({
    scope: mutationScope(queryKey),
    mutationFn: persist,
    onMutate: (entities) => {
      queryClient.setQueryData<T[]>(queryKey, (current) => {
        if (!current) return current;
        let next = current;
        for (const entity of entities) next = upsertEntity(next, entity) ?? next;
        return next;
      });
    },
    onError: () => {
      void queryClient.invalidateQueries({ queryKey });
    },
  });
}

export function useSaveBlock() {
  const store = useLocalStore();
  return useSaveEntity<Block>(queryKeys.blocks, (block) => store.blocks.save(block));
}

export function useDeleteBlock() {
  const store = useLocalStore();
  return useDeleteEntity<Block>(queryKeys.blocks, (id) => store.blocks.delete(id));
}

export function useSaveTask() {
  const store = useLocalStore();
  return useSaveEntity<Task>(queryKeys.tasks, (task) => store.tasks.save(task));
}

export function useSaveTasks() {
  const store = useLocalStore();
  return useBulkSave<Task>(queryKeys.tasks, async (tasks) => {
    for (const task of tasks) await store.tasks.save(task);
  });
}

export function useDeleteTask() {
  const store = useLocalStore();
  return useDeleteEntity<Task>(queryKeys.tasks, (id) => store.tasks.delete(id));
}

export function useSaveSubtask() {
  const store = useLocalStore();
  return useSaveEntity<Subtask>(queryKeys.subtasks, (subtask) => store.subtasks.save(subtask));
}

export function useSaveSubtasks() {
  const store = useLocalStore();
  return useBulkSave<Subtask>(queryKeys.subtasks, async (subtasks) => {
    for (const subtask of subtasks) await store.subtasks.save(subtask);
  });
}

export function useDeleteSubtask() {
  const store = useLocalStore();
  return useDeleteEntity<Subtask>(queryKeys.subtasks, (id) => store.subtasks.delete(id));
}

export function useSaveGoal() {
  const store = useLocalStore();
  return useSaveEntity<Goal>(queryKeys.goals, (goal) => store.goals.save(goal));
}

export function useSaveGoals() {
  const store = useLocalStore();
  return useBulkSave<Goal>(queryKeys.goals, async (goals) => {
    for (const goal of goals) await store.goals.save(goal);
  });
}

export function useDeleteGoal() {
  const store = useLocalStore();
  return useDeleteEntity<Goal>(queryKeys.goals, (id) => store.goals.delete(id));
}

export function useSaveMilestone() {
  const store = useLocalStore();
  return useSaveEntity<Milestone>(queryKeys.milestones, (milestone) => store.milestones.save(milestone));
}

export function useSaveMilestones() {
  const store = useLocalStore();
  return useBulkSave<Milestone>(queryKeys.milestones, async (milestones) => {
    for (const milestone of milestones) await store.milestones.save(milestone);
  });
}

export function useDeleteMilestone() {
  const store = useLocalStore();
  return useDeleteEntity<Milestone>(queryKeys.milestones, (id) => store.milestones.delete(id));
}

export function useSaveSeason() {
  const store = useLocalStore();
  return useSaveEntity<Season>(queryKeys.seasons, (season) => store.seasons.save(season));
}

export function useSaveSeasons() {
  const store = useLocalStore();
  return useBulkSave<Season>(queryKeys.seasons, async (seasons) => {
    for (const season of seasons) await store.seasons.save(season);
  });
}

export function useSaveSeasonPlan() {
  const store = useLocalStore();
  return useSaveEntity<SeasonPlan>(queryKeys.seasonPlans, (plan) => store.seasonPlans.save(plan));
}

export function useDeleteSeasonPlan() {
  const store = useLocalStore();
  return useDeleteEntity<SeasonPlan>(queryKeys.seasonPlans, (id) => store.seasonPlans.delete(id));
}

export function useSaveCalendarSettings() {
  const store = useLocalStore();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (settings: CalendarSettings) => store.settings.save(settings),
    onSuccess: (_result, settings) => {
      queryClient.setQueryData<CalendarSettings>(queryKeys.settings, settings);
      void queryClient.invalidateQueries({ queryKey: queryKeys.settings });
    },
  });
}
