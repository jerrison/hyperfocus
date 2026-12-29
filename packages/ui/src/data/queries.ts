import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  budgetStatusForDay,
  defaultAppSettings,
  defaultCalendarSettings,
  defaultDesktopSettings,
  defaultFocusSettings,
  defaultMusicSettings,
  defaultReminderSettings,
  defaultToolkitSettings,
  deleteLoop,
  getAttentionBudgetDay,
  getAttentionBudgetSettings,
  getBlockingSettings,
  getCoachKickoff,
  getMobileSettings,
  getTopThingSettings,
  listCoachTargets,
  listCompassAssessments,
  listReports,
  listBlockingPresets,
  loadBlockingState,
  saveLoop,
  saveMobileSettings,
  toDateKey,
  type AppSettings,
  type Block,
  type CalendarSettings,
  type CoachMemoryEntry,
  type CoachMessage,
  type CoachSync,
  type CoachThread,
  type DateKey,
  type DesktopSettings,
  type FocusSettings,
  type Goal,
  type JournalEntry,
  type Loop,
  type LoopRun,
  type Milestone,
  type MobileSettings,
  type MobileSettingsPatch,
  type MusicSettings,
  type Notice,
  type ReminderSettings,
  type Season,
  type SeasonPlan,
  type Subtask,
  type SyncSession,
  type Task,
  type ToolkitSettings,
  type TrackingCard,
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
  coachThreads: ['coachThreads'] as const,
  coachMessages: ['coachMessages'] as const,
  coachMemory: ['coachMemory'] as const,
  coachSyncs: ['coachSyncs'] as const,
  syncSessions: ['syncSessions'] as const,
  coachReports: ['coachReports'] as const,
  coachTargets: ['coachTargets'] as const,
  compassAssessments: ['compassAssessments'] as const,
  coachKickoff: ['coachKickoff'] as const,
  loops: ['loops'] as const,
  loopRuns: ['loopRuns'] as const,
  toolkitSettings: ['toolkitSettings'] as const,
  appSettings: ['appSettings'] as const,
  blockingPresets: ['blockingPresets'] as const,
  blockingSettings: ['blockingSettings'] as const,
  blockingUnlocks: ['blockingUnlocks'] as const,
  blockingState: ['blockingState'] as const,
  attentionBudgetSettings: ['attentionBudgetSettings'] as const,
  attentionBudgetDays: ['attentionBudgetDays'] as const,
  budgetSnapshot: ['budgetSnapshot'] as const,
  topThingSettings: ['topThingSettings'] as const,
  topThingDays: ['topThingDays'] as const,
  mobileSettings: ['mobileSettings'] as const,
  trackingChunks: ['trackingChunks'] as const,
  trackingIdleSpans: ['trackingIdleSpans'] as const,
  trackingCards: ['trackingCards'] as const,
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
    onMutate: (settings) => {
      queryClient.setQueryData<CalendarSettings>(queryKeys.settings, settings);
    },
    onError: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.settings });
    },
  });
}

export function useJournalEntries() {
  const store = useLocalStore();
  return useQuery({ queryKey: queryKeys.journalEntries, queryFn: () => store.journalEntries.list() });
}

export function useSaveJournalEntry() {
  const store = useLocalStore();
  return useSaveEntity<JournalEntry>(queryKeys.journalEntries, (entry) => store.journalEntries.save(entry));
}

export function useDeleteJournalEntry() {
  const store = useLocalStore();
  return useDeleteEntity<JournalEntry>(queryKeys.journalEntries, (id) => store.journalEntries.delete(id));
}

export function useCoachThreads() {
  const store = useLocalStore();
  return useQuery({
    queryKey: queryKeys.coachThreads,
    queryFn: async () => {
      const threads = await store.coachThreads.list();
      return threads.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id));
    },
  });
}

export function useCoachMessages() {
  const store = useLocalStore();
  return useQuery({
    queryKey: queryKeys.coachMessages,
    queryFn: async () => {
      const messages = await store.coachMessages.list();
      return messages.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
    },
  });
}

export function useSaveCoachThread() {
  const store = useLocalStore();
  return useSaveEntity<CoachThread>(queryKeys.coachThreads, (thread) => store.coachThreads.save(thread));
}

export function useSaveCoachMessage() {
  const store = useLocalStore();
  return useSaveEntity<CoachMessage>(queryKeys.coachMessages, (message) => store.coachMessages.save(message));
}

export function useCoachMemory() {
  const store = useLocalStore();
  return useQuery({
    queryKey: queryKeys.coachMemory,
    queryFn: async () => {
      const entries = await store.coachMemory.list();
      return entries.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
    },
  });
}

export function useSaveCoachMemory() {
  const store = useLocalStore();
  return useSaveEntity<CoachMemoryEntry>(queryKeys.coachMemory, (entry) => store.coachMemory.save(entry));
}

export function useDeleteCoachMemory() {
  const store = useLocalStore();
  return useDeleteEntity<CoachMemoryEntry>(queryKeys.coachMemory, (id) => store.coachMemory.delete(id));
}

export function useCoachReports() {
  const store = useLocalStore();
  return useQuery({ queryKey: queryKeys.coachReports, queryFn: () => listReports(store) });
}

export function useCoachTargets() {
  const store = useLocalStore();
  return useQuery({ queryKey: queryKeys.coachTargets, queryFn: () => listCoachTargets(store) });
}

export function useCompassAssessments() {
  const store = useLocalStore();
  return useQuery({ queryKey: queryKeys.compassAssessments, queryFn: () => listCompassAssessments(store) });
}

export function useCoachKickoff() {
  const store = useLocalStore();
  return useQuery({ queryKey: queryKeys.coachKickoff, queryFn: () => getCoachKickoff(store) });
}

export function useCoachSyncs() {
  const store = useLocalStore();
  return useQuery({
    queryKey: queryKeys.coachSyncs,
    queryFn: async () => {
      const syncs = await store.coachSyncs.list();
      if (syncs.length > 0) {
        return syncs.sort((a, b) => {
          const rank = (sync: CoachSync) => (sync.id === 'daily' ? 0 : sync.id === 'weekly' ? 1 : 2);
          return rank(a) - rank(b) || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);
        });
      }
      return [];
    },
  });
}

export function useSaveCoachSync() {
  const store = useLocalStore();
  return useSaveEntity<CoachSync>(queryKeys.coachSyncs, (sync) => store.coachSyncs.save(sync));
}

export function useDeleteCoachSync() {
  const store = useLocalStore();
  return useDeleteEntity<CoachSync>(queryKeys.coachSyncs, (id) => store.coachSyncs.delete(id));
}

export function useSyncSessions() {
  const store = useLocalStore();
  return useQuery({
    queryKey: queryKeys.syncSessions,
    queryFn: async () => {
      const sessions = await store.syncSessions.list();
      return sessions.sort((a, b) => b.startedAt.localeCompare(a.startedAt) || a.id.localeCompare(b.id));
    },
  });
}

export function useSaveSyncSession() {
  const store = useLocalStore();
  return useSaveEntity<SyncSession>(queryKeys.syncSessions, (session) => store.syncSessions.save(session));
}

export function useLoops() {
  const store = useLocalStore();
  return useQuery({
    queryKey: queryKeys.loops,
    queryFn: async () => {
      const loops = await store.loops.list();
      return loops.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
    },
  });
}

export function useSaveLoop() {
  const store = useLocalStore();
  return useSaveEntity<Loop>(queryKeys.loops, async (loop) => {
    await saveLoop(store, loop);
  });
}

export function useDeleteLoop() {
  const store = useLocalStore();
  return useDeleteEntity<Loop>(queryKeys.loops, (id) => deleteLoop(store, id));
}

export function useLoopRuns() {
  const store = useLocalStore();
  return useQuery({
    queryKey: queryKeys.loopRuns,
    queryFn: async () => {
      const runs = await store.loopRuns.list();
      return runs.sort((a, b) => b.startedAt.localeCompare(a.startedAt) || a.id.localeCompare(b.id));
    },
  });
}

export function useSaveLoopRun() {
  const store = useLocalStore();
  return useSaveEntity<LoopRun>(queryKeys.loopRuns, (run) => store.loopRuns.save(run));
}

export function useToolkitSettings() {
  const store = useLocalStore();
  return useQuery({
    queryKey: queryKeys.toolkitSettings,
    queryFn: async () => (await store.toolkitSettings.get('toolkit')) ?? defaultToolkitSettings,
  });
}

export function useSaveToolkitSettings() {
  const store = useLocalStore();
  return useSaveSingleton<ToolkitSettings>(queryKeys.toolkitSettings, (settings) =>
    store.toolkitSettings.save(settings),
  );
}

export function useAppSettings() {
  const store = useLocalStore();
  return useQuery({
    queryKey: queryKeys.appSettings,
    queryFn: async () => (await store.appSettings.get('app')) ?? defaultAppSettings,
  });
}

export function useSaveAppSettings() {
  const store = useLocalStore();
  return useSaveSingleton<AppSettings>(queryKeys.appSettings, (settings) => store.appSettings.save(settings));
}

export function useBlockingPresets() {
  const store = useLocalStore();
  return useQuery({ queryKey: queryKeys.blockingPresets, queryFn: () => listBlockingPresets(store) });
}

export function useBlockingSettings() {
  const store = useLocalStore();
  return useQuery({ queryKey: queryKeys.blockingSettings, queryFn: () => getBlockingSettings(store) });
}

const LIVE_STATUS_REFETCH_MS = 15_000;

export function useBlockingUnlocks() {
  const store = useLocalStore();
  return useQuery({
    queryKey: queryKeys.blockingUnlocks,
    queryFn: () => store.blockingUnlocks.list(),
    refetchInterval: LIVE_STATUS_REFETCH_MS,
  });
}

export function useBlockingState() {
  const store = useLocalStore();
  return useQuery({
    queryKey: queryKeys.blockingState,
    queryFn: () => loadBlockingState(store, new Date()),
    refetchInterval: LIVE_STATUS_REFETCH_MS,
  });
}

export function useAttentionBudgetSettings() {
  const store = useLocalStore();
  return useQuery({ queryKey: queryKeys.attentionBudgetSettings, queryFn: () => getAttentionBudgetSettings(store) });
}

export function useAttentionBudgetDay(dateKey: DateKey) {
  const store = useLocalStore();
  return useQuery({
    queryKey: [...queryKeys.attentionBudgetDays, dateKey],
    queryFn: () => getAttentionBudgetDay(store, dateKey),
    enabled: dateKey.length > 0,
  });
}

export function useBudgetSnapshot() {
  const store = useLocalStore();
  return useQuery({
    queryKey: queryKeys.budgetSnapshot,
    queryFn: async () => {
      const dateKey = toDateKey(new Date());
      const [settings, day] = await Promise.all([
        getAttentionBudgetSettings(store),
        getAttentionBudgetDay(store, dateKey),
      ]);
      return { dateKey, day, statuses: budgetStatusForDay(settings, day, dateKey) };
    },
    refetchInterval: LIVE_STATUS_REFETCH_MS,
  });
}

export function useTopThingSettings() {
  const store = useLocalStore();
  return useQuery({ queryKey: queryKeys.topThingSettings, queryFn: () => getTopThingSettings(store) });
}

export function useTopThingDays() {
  const store = useLocalStore();
  return useQuery({ queryKey: queryKeys.topThingDays, queryFn: () => store.topThingDays.list() });
}

export function useMobileSettings() {
  const store = useLocalStore();
  return useQuery({ queryKey: queryKeys.mobileSettings, queryFn: () => getMobileSettings(store) });
}

let mobileSettingsSaveQueue: Promise<unknown> = Promise.resolve();

export function useSaveMobileSettings() {
  const store = useLocalStore();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (patch: MobileSettingsPatch) => {
      const next = mobileSettingsSaveQueue.then(() => saveMobileSettings(store, patch));
      mobileSettingsSaveQueue = next.catch(() => undefined);
      return next;
    },
    onSuccess: (settings: MobileSettings) => {
      queryClient.setQueryData(queryKeys.mobileSettings, settings);
      void queryClient.invalidateQueries({ queryKey: queryKeys.mobileSettings });
    },
  });
}

export function useTrackingChunks() {
  const store = useLocalStore();
  return useQuery({ queryKey: queryKeys.trackingChunks, queryFn: () => store.trackingChunks.list() });
}

export function useTrackingIdleSpans() {
  const store = useLocalStore();
  return useQuery({ queryKey: queryKeys.trackingIdleSpans, queryFn: () => store.trackingIdleSpans.list() });
}

export function useTrackingCards() {
  const store = useLocalStore();
  return useQuery({ queryKey: queryKeys.trackingCards, queryFn: () => store.trackingCards.list() });
}

export function useSaveTrackingCard() {
  const store = useLocalStore();
  return useSaveEntity<TrackingCard>(queryKeys.trackingCards, (card) => store.trackingCards.save(card));
}

export function useDeleteTrackingCard() {
  const store = useLocalStore();
  return useDeleteEntity<TrackingCard>(queryKeys.trackingCards, (id) => store.trackingCards.delete(id));
}
