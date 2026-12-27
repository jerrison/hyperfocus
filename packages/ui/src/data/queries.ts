import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  defaultCalendarSettings,
  type Block,
  type CalendarSettings,
  type Goal,
  type Task,
} from '@superfocus/core';
import { useLocalStore } from './LocalStoreContext';

export const queryKeys = {
  seasons: ['seasons'] as const,
  goals: ['goals'] as const,
  tasks: ['tasks'] as const,
  blocks: ['blocks'] as const,
  focusSessions: ['focusSessions'] as const,
  journalEntries: ['journalEntries'] as const,
  settings: ['settings'] as const,
};

export function useSeasons() {
  const store = useLocalStore();
  return useQuery({ queryKey: queryKeys.seasons, queryFn: () => store.seasons.list() });
}

export function useGoals() {
  const store = useLocalStore();
  return useQuery({ queryKey: queryKeys.goals, queryFn: () => store.goals.list() });
}

export function useTasks() {
  const store = useLocalStore();
  return useQuery({ queryKey: queryKeys.tasks, queryFn: () => store.tasks.list() });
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

export function useSaveBlock() {
  const store = useLocalStore();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (block: Block) => store.blocks.save(block),
    onSuccess: (_result, block) => {
      queryClient.setQueryData<Block[]>(queryKeys.blocks, (current) => {
        if (!current) return current;
        return current.some((item) => item.id === block.id)
          ? current.map((item) => (item.id === block.id ? block : item))
          : [...current, block];
      });
      void queryClient.invalidateQueries({ queryKey: queryKeys.blocks });
    },
  });
}

export function useDeleteBlock() {
  const store = useLocalStore();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: Block['id']) => store.blocks.delete(id),
    onSuccess: (_result, id) => {
      queryClient.setQueryData<Block[]>(queryKeys.blocks, (current) =>
        current ? current.filter((item) => item.id !== id) : current,
      );
      void queryClient.invalidateQueries({ queryKey: queryKeys.blocks });
    },
  });
}

export function useSaveTask() {
  const store = useLocalStore();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (task: Task) => store.tasks.save(task),
    onSuccess: (_result, task) => {
      queryClient.setQueryData<Task[]>(queryKeys.tasks, (current) => {
        if (!current) return current;
        return current.some((item) => item.id === task.id)
          ? current.map((item) => (item.id === task.id ? task : item))
          : [...current, task];
      });
      void queryClient.invalidateQueries({ queryKey: queryKeys.tasks });
    },
  });
}

export function useSaveGoal() {
  const store = useLocalStore();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (goal: Goal) => store.goals.save(goal),
    onSuccess: (_result, goal) => {
      queryClient.setQueryData<Goal[]>(queryKeys.goals, (current) => {
        if (!current) return current;
        return current.some((item) => item.id === goal.id)
          ? current.map((item) => (item.id === goal.id ? goal : item))
          : [...current, goal];
      });
      void queryClient.invalidateQueries({ queryKey: queryKeys.goals });
    },
  });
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
