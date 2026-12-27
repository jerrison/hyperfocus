import { useQueryClient } from '@tanstack/react-query';
import {
  createGoal,
  createMilestone,
  deleteGoal,
  duplicateGoal,
  milestonesForGoal,
  moveOrdered,
  nextOrder,
  sortGoals,
  type Goal,
  type GoalId,
  type Milestone,
} from '@superfocus/core';
import { toast } from 'sonner';
import { useLocalStore } from '../../data/LocalStoreContext';
import {
  useBlocks,
  useDeleteMilestone,
  useGoals,
  useMilestones,
  useSaveGoal,
  useSaveGoals,
  useSaveMilestone,
  useSaveMilestones,
  useSaveSubtasks,
  useSaveTasks,
  useSubtasks,
  useTasks,
} from '../../data/queries';
import type { GoalDialogState, GoalDraft } from './GoalDialogs';

export function useGoalActions() {
  const store = useLocalStore();
  const queryClient = useQueryClient();
  const goals = useGoals().data ?? [];
  const tasks = useTasks().data ?? [];
  const milestones = useMilestones().data ?? [];
  const subtasks = useSubtasks().data ?? [];
  const blocks = useBlocks().data ?? [];
  const saveGoal = useSaveGoal();
  const saveGoals = useSaveGoals();
  const saveMilestone = useSaveMilestone();
  const saveMilestones = useSaveMilestones();
  const deleteMilestoneMutation = useDeleteMilestone();
  const saveTasks = useSaveTasks();
  const saveSubtasks = useSaveSubtasks();

  const saveGoalDraft = (dialog: GoalDialogState, draft: GoalDraft) => {
    if (dialog?.mode === 'edit') {
      saveGoal.mutate({
        ...dialog.goal,
        name: draft.name,
        kind: draft.kind,
        color: draft.color,
        icon: draft.icon,
      });
      toast(`Updated “${draft.name}”`);
      return;
    }
    const order = nextOrder(goals.filter((goal) => goal.kind === draft.kind));
    saveGoal.mutate(createGoal({ ...draft, order, now: new Date() }));
    toast(`Added ${draft.kind === 'season' ? 'season goal' : 'support area'} “${draft.name}”`);
  };

  const duplicate = (goal: Goal, includeMilestones: boolean, includeTasks: boolean) => {
    const order = nextOrder(goals.filter((item) => item.kind === goal.kind));
    const result = duplicateGoal({
      goal,
      milestones,
      tasks,
      subtasks,
      includeMilestones,
      includeTasks,
      order,
      now: new Date(),
    });
    saveGoal.mutate(result.goal);
    if (result.milestones.length > 0) saveMilestones.mutate(result.milestones);
    if (result.tasks.length > 0) saveTasks.mutate(result.tasks);
    if (result.subtasks.length > 0) saveSubtasks.mutate(result.subtasks);
    toast(`Duplicated “${goal.name}”`);
  };

  const archive = (goal: Goal) => {
    saveGoal.mutate({ ...goal, archived: true });
    toast(`Archived “${goal.name}”`);
  };

  const restore = (goal: Goal) => {
    saveGoal.mutate({ ...goal, archived: false });
    toast(`Restored “${goal.name}”`);
  };

  const complete = (goal: Goal) => {
    saveGoal.mutate({ ...goal, completedAt: new Date().toISOString() });
    toast(`Completed “${goal.name}”`);
  };

  const reopen = (goal: Goal) => {
    saveGoal.mutate({ ...goal, completedAt: null });
    toast(`Reopened “${goal.name}”`);
  };

  const remove = async (goal: Goal) => {
    const result = deleteGoal({ goal, goals, tasks, milestones, blocks, now: new Date() });
    await store.goals.delete(goal.id);
    for (const milestone of milestones.filter((item) => item.goalId === goal.id)) {
      await store.milestones.delete(milestone.id);
    }
    for (const task of result.tasks) await store.tasks.save(task);
    for (const block of result.blocks) {
      const original = blocks.find((item) => item.id === block.id);
      if (original && original.goalId !== block.goalId) await store.blocks.save(block);
    }
    if (!goals.some((item) => item.kind === 'inbox')) await store.goals.save(result.inbox);
    await queryClient.invalidateQueries();
    toast(`Deleted “${goal.name}”`);
  };

  const move = (goal: Goal, direction: 'up' | 'down') => {
    if (goal.kind === 'inbox') return;
    const group = sortGoals(goals.filter((item) => item.kind === goal.kind && !item.archived && item.kind !== 'inbox'));
    saveGoals.mutate(moveOrdered(group, goal.id, direction));
  };

  const addMilestone = (goalId: GoalId, title: string) => {
    const order = nextOrder(milestones.filter((milestone) => milestone.goalId === goalId));
    saveMilestone.mutate(createMilestone({ goalId, title, order, now: new Date() }));
  };

  const toggleMilestone = (milestone: Milestone) => {
    saveMilestone.mutate({
      ...milestone,
      completedAt: milestone.completedAt ? null : new Date().toISOString(),
    });
  };

  const moveMilestone = (milestone: Milestone, direction: 'up' | 'down') => {
    const list = milestonesForGoal(milestones, milestone.goalId);
    saveMilestones.mutate(moveOrdered(list, milestone.id, direction));
  };

  const updateMilestone = (milestone: Milestone, changes: Partial<Pick<Milestone, 'title' | 'dueDate'>>) => {
    saveMilestone.mutate({ ...milestone, ...changes });
  };

  const deleteMilestone = (milestone: Milestone) => {
    const affected = tasks.filter((task) => task.milestoneId === milestone.id);
    deleteMilestoneMutation.mutate(milestone.id);
    if (affected.length > 0) {
      saveTasks.mutate(affected.map((task) => ({ ...task, milestoneId: null })));
    }
  };

  return {
    goals,
    tasks,
    milestones,
    subtasks,
    saveGoalDraft,
    duplicate,
    archive,
    restore,
    complete,
    reopen,
    remove,
    move,
    addMilestone,
    toggleMilestone,
    moveMilestone,
    updateMilestone,
    deleteMilestone,
  };
}
