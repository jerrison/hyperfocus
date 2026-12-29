import { useEffect, useRef, useState } from 'react';
import { Compass, Plus } from '@hugeicons/core-free-icons';
import { useQueryClient } from '@tanstack/react-query';
import {
  activeSeason,
  applyGoalHandoff,
  createSeasonPlan,
  createSeasonReportFromRecap,
  goalProgress,
  milestonesForGoal,
  seasonDayInfo,
  seasonRecap,
  sortGoals,
  toDateKey,
  type Goal,
  type GoalHandoffEntry,
  type GoalId,
  type Season,
  type SeasonPlan,
  type SeasonPlanStep,
} from '@superfocus/core';
import { toast } from 'sonner';
import {
  DeleteGoalDialog,
  DuplicateGoalDialog,
  GoalDialog,
  GoalMenu,
  type GoalDialogState,
} from '../components/goals/GoalDialogs';
import { useGoalActions } from '../components/goals/useGoalActions';
import { MilestoneList } from '../components/tasks/MilestoneList';
import { PlanSeasonFlow } from '../components/season/PlanSeasonFlow';
import { RestartSeasonDialog } from '../components/season/RestartSeasonDialog';
import { SeasonWrapFlow } from '../components/season/SeasonWrapFlow';
import { IconButton } from '../components/ui/IconButton';
import { ProgressBar } from '../components/ui/ProgressBar';
import { useLocalStore } from '../data/LocalStoreContext';
import { queryKeys, useGoals, useMilestones, useSeasonPlans, useSeasons, useTasks } from '../data/queries';
import { formatDateRange, formatSignedDate } from '../lib/format';
import { resolveGoalColors } from '../lib/goalColors';
import { Icon, goalIcon } from '../lib/icons';
import { useUiStore } from '../state/uiStore';

function PastSeasons({ seasons }: { seasons: Season[] }) {
  return (
    <section aria-label="Past seasons" className="flex flex-col gap-2">
      <h2 className="text-caption font-medium text-muted-foreground">Past seasons</h2>
      {seasons.map((season) => (
        <div key={season.id} className="rounded-xl border border-border-subtle bg-surface-1 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-body font-medium text-foreground">{season.name}</p>
            <span className="text-caption text-muted-foreground">
              {formatDateRange(season.startDate, season.endDate)}
            </span>
          </div>
          {season.manifesto ? (
            <p className="mt-1 line-clamp-2 font-serif text-caption text-muted-foreground">{season.manifesto}</p>
          ) : null}
          {season.wrappedAt ? (
            <p className="mt-1 text-caption text-muted-foreground">Wrapped {formatSignedDate(season.wrappedAt)}</p>
          ) : null}
        </div>
      ))}
    </section>
  );
}

export function SeasonPage() {
  const store = useLocalStore();
  const queryClient = useQueryClient();
  const seasonsQuery = useSeasons();
  const plansQuery = useSeasonPlans();
  const goals = useGoals().data ?? [];
  const milestones = useMilestones().data ?? [];
  const tasks = useTasks().data ?? [];

  const seasons = seasonsQuery.data ?? [];
  const plans = plansQuery.data ?? [];
  const plan = plans[0] ?? null;
  const active = activeSeason(seasons);
  const todayKey = toDateKey(new Date());

  const seasonFlow = useUiStore((state) => state.seasonFlow);
  const openSeasonFlow = useUiStore((state) => state.openSeasonFlow);
  const closeSeasonFlow = useUiStore((state) => state.closeSeasonFlow);
  const showArchivedGoals = useUiStore((state) => state.showArchivedGoals);
  const toggleShowArchivedGoals = useUiStore((state) => state.toggleShowArchivedGoals);
  const showCompletedGoals = useUiStore((state) => state.showCompletedGoals);
  const toggleShowCompletedGoals = useUiStore((state) => state.toggleShowCompletedGoals);
  const theme = useUiStore((state) => state.theme);
  const isDark = theme === 'dark';

  const {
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
  } = useGoalActions();

  const [goalDialog, setGoalDialog] = useState<GoalDialogState>(null);
  const [duplicateTarget, setDuplicateTarget] = useState<Goal | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Goal | null>(null);
  const creatingPlanRef = useRef(false);

  useEffect(() => {
    if (seasonFlow !== 'plan' || !plansQuery.isSuccess || plan || creatingPlanRef.current) return;
    creatingPlanRef.current = true;
    void (async () => {
      try {
        await store.seasonPlans.save(createSeasonPlan({ now: new Date() }));
        await queryClient.invalidateQueries({ queryKey: queryKeys.seasonPlans });
      } finally {
        creatingPlanRef.current = false;
      }
    })();
  }, [seasonFlow, plansQuery.isSuccess, plan, store, queryClient]);

  const replacePlan = async (input: {
    step: SeasonPlanStep;
    selectedGoalIds?: GoalId[];
    keepCoachMemory?: boolean;
  }) => {
    if (creatingPlanRef.current) return;
    creatingPlanRef.current = true;
    try {
      const existingPlans = queryClient.getQueryData<SeasonPlan[]>(queryKeys.seasonPlans) ?? [];
      for (const existing of existingPlans) await store.seasonPlans.delete(existing.id);
      const created = createSeasonPlan({
        now: new Date(),
        step: input.step,
        selectedGoalIds: input.selectedGoalIds ?? [],
        keepCoachMemory: input.keepCoachMemory ?? true,
      });
      await store.seasonPlans.save(created);
      await queryClient.invalidateQueries({ queryKey: queryKeys.seasonPlans });
      openSeasonFlow('plan');
    } finally {
      creatingPlanRef.current = false;
    }
  };

  const startKickoff = async () => {
    if (plan) {
      openSeasonFlow('plan');
      return;
    }
    if (creatingPlanRef.current) return;
    creatingPlanRef.current = true;
    try {
      await store.seasonPlans.save(createSeasonPlan({ now: new Date() }));
      await queryClient.invalidateQueries({ queryKey: queryKeys.seasonPlans });
      openSeasonFlow('plan');
    } finally {
      creatingPlanRef.current = false;
    }
  };

  const handlePlanNext = async () => {
    const currentGoalIds = goals
      .filter((goal) => goal.kind === 'season' && !goal.archived)
      .map((goal) => goal.id);
    await replacePlan({ step: 'duration', selectedGoalIds: currentGoalIds });
  };

  const handleRestartContinue = async (input: { handoff: GoalHandoffEntry[]; keepCoachMemory: boolean }) => {
    const now = new Date();
    const updatedGoals = applyGoalHandoff(goals, input.handoff, now);
    for (const goal of updatedGoals) await store.goals.save(goal);
    if (active) {
      if (!active.wrappedAt) {
        const [blocks, focusSessions] = await Promise.all([store.blocks.list(), store.focusSessions.list()]);
        const recap = seasonRecap({ season: active, goals: updatedGoals, tasks, milestones, blocks, focusSessions });
        await createSeasonReportFromRecap(store, recap, now);
      }
      await store.seasons.save({
        ...active,
        status: 'completed',
        wrappedAt: active.wrappedAt ?? now.toISOString(),
      });
    }
    await queryClient.invalidateQueries();
    const keptIds = input.handoff.filter((entry) => entry.action !== 'archive').map((entry) => entry.goalId);
    await replacePlan({ step: 'duration', selectedGoalIds: keptIds, keepCoachMemory: input.keepCoachMemory });
  };

  const dayInfo = active ? seasonDayInfo(active, todayKey) : null;
  const activeGoals = goals.filter((goal) => !goal.archived && (showCompletedGoals || !goal.completedAt));
  const seasonGoals = sortGoals(activeGoals.filter((goal) => goal.kind === 'season'));
  const supportAreas = sortGoals(activeGoals.filter((goal) => goal.kind === 'support' || goal.kind === 'inbox'));
  const completedGoals = sortGoals(goals.filter((goal) => !goal.archived && goal.completedAt !== null));
  const archivedGoals = sortGoals(goals.filter((goal) => goal.archived));
  const pastSeasons = [...seasons]
    .filter((season) => season.status === 'completed')
    .sort((a, b) => b.startDate.localeCompare(a.startDate));

  const renderGoalCard = (goal: Goal, group: Goal[]) => {
    const movable = group.filter((item) => item.kind !== 'inbox');
    const index = movable.findIndex((item) => item.id === goal.id);
    const progress = goalProgress(goal.id, tasks, milestones, todayKey);
    const colors = resolveGoalColors(goal.color, isDark);
    return (
      <div
        key={goal.id}
        role="group"
        aria-label={goal.name}
        className="flex flex-col gap-1.5 rounded-xl border border-border-subtle bg-card p-3"
      >
        <div className="flex items-center gap-2">
          <span
            className="flex size-7 shrink-0 items-center justify-center rounded-lg"
            style={{ backgroundColor: colors.eventColor, color: colors.textColor }}
          >
            <Icon icon={goalIcon(goal.icon)} size={16} />
          </span>
          <div className="min-w-0 flex-1">
            <h3 className="truncate text-body font-semibold text-foreground">{goal.name}</h3>
            <p className="text-caption text-muted-foreground">
              {progress.completedTasks}/{progress.totalTasks} tasks · {progress.completedMilestones}/
              {progress.totalMilestones} milestones
            </p>
          </div>
          <GoalMenu
            goal={goal}
            canMoveUp={index > 0}
            canMoveDown={index !== -1 && index < movable.length - 1}
            onEdit={() => setGoalDialog({ mode: 'edit', goal })}
            onDuplicate={() => setDuplicateTarget(goal)}
            onMoveUp={() => move(goal, 'up')}
            onMoveDown={() => move(goal, 'down')}
            onArchive={() => archive(goal)}
            onComplete={() => complete(goal)}
            onReopen={() => reopen(goal)}
            onDelete={() => setDeleteTarget(goal)}
          />
        </div>
        {goal.kind !== 'inbox' ? (
          <MilestoneList
            goalName={goal.name}
            milestones={milestonesForGoal(milestones, goal.id)}
            onAdd={(title) => addMilestone(goal.id, title)}
            onToggle={toggleMilestone}
            onMove={moveMilestone}
            onDelete={deleteMilestone}
            onUpdate={updateMilestone}
          />
        ) : null}
      </div>
    );
  };

  const completedToggle =
    completedGoals.length > 0 ? (
      <button
        type="button"
        aria-pressed={showCompletedGoals}
        onClick={toggleShowCompletedGoals}
        className="inline-flex h-8 items-center self-start rounded-full border border-border bg-card px-3 text-caption font-medium text-foreground transition-colors hover:bg-hover"
      >
        {showCompletedGoals ? 'Hide completed' : `Show completed (${completedGoals.length})`}
      </button>
    ) : null;

  const archivedSection =
    archivedGoals.length > 0 ? (
      <section aria-label="Archived goals" className="flex flex-col gap-2">
        <button
          type="button"
          aria-pressed={showArchivedGoals}
          onClick={toggleShowArchivedGoals}
          className="inline-flex h-8 items-center self-start rounded-full border border-border bg-card px-3 text-caption font-medium text-foreground transition-colors hover:bg-hover"
        >
          Show archived ({archivedGoals.length})
        </button>
        {showArchivedGoals
          ? archivedGoals.map((goal) => {
              const colors = resolveGoalColors(goal.color, isDark);
              return (
                <div
                  key={goal.id}
                  role="group"
                  aria-label={goal.name}
                  className="flex items-center gap-2 rounded-xl border border-border-subtle bg-surface-1 p-2.5"
                >
                  <span
                    className="flex size-6 shrink-0 items-center justify-center rounded-md"
                    style={{ backgroundColor: colors.eventColor, color: colors.textColor }}
                  >
                    <Icon icon={goalIcon(goal.icon)} size={14} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-body text-foreground">{goal.name}</p>
                    <p className="text-caption text-muted-foreground">Archived</p>
                  </div>
                  <button
                    type="button"
                    aria-label={`Restore ${goal.name}`}
                    onClick={() => restore(goal)}
                    className="h-7 rounded-md border border-border bg-card px-2 text-caption font-medium text-foreground transition-colors hover:bg-hover"
                  >
                    Restore
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete archived ${goal.name}`}
                    onClick={() => setDeleteTarget(goal)}
                    className="h-7 rounded-md bg-destructive-surface px-2 text-caption font-medium text-destructive-text transition-colors hover:bg-destructive-surface-hover"
                  >
                    Delete
                  </button>
                </div>
              );
            })
          : null}
      </section>
    ) : null;

  const deleteTaskCount = deleteTarget ? tasks.filter((task) => task.goalId === deleteTarget.id).length : 0;
  const deleteMilestoneCount = deleteTarget
    ? milestones.filter((milestone) => milestone.goalId === deleteTarget.id).length
    : 0;

  return (
    <>
      <section
        aria-label="Season"
        className="flex min-w-0 flex-1 flex-col overflow-hidden rounded-xl border border-border bg-card"
      >
        <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-border-subtle px-4 py-3">
          <div className="min-w-0">
            <h1 className="text-heading-lg font-semibold tracking-tight text-foreground">Season</h1>
            {active ? (
              <p className="text-caption text-muted-foreground">
                {active.name} · {formatDateRange(active.startDate, active.endDate)}
              </p>
            ) : null}
          </div>
          {active ? (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => openSeasonFlow('wrap')}
                className="inline-flex h-8 items-center rounded-lg border border-border bg-card px-3 text-caption font-medium text-foreground transition-colors hover:bg-hover"
              >
                Wrap season
              </button>
              <button
                type="button"
                onClick={() => openSeasonFlow('restart')}
                className="inline-flex h-8 items-center rounded-lg border border-border bg-card px-3 text-caption font-medium text-foreground transition-colors hover:bg-hover"
              >
                Restart season
              </button>
            </div>
          ) : null}
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          {active && dayInfo ? (
            <div className="flex flex-col gap-4">
              <div className="rounded-xl border border-border-subtle bg-surface-1 p-4">
                <div className="flex items-baseline justify-between gap-2">
                  <p className="text-body font-medium text-foreground">
                    Day {dayInfo.dayNumber} of {dayInfo.totalDays}
                  </p>
                  <p className="text-caption text-muted-foreground">{dayInfo.daysLeft} days left</p>
                </div>
                <ProgressBar fraction={dayInfo.progress} className="mt-2" />
                {dayInfo.isEnded ? (
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warning bg-warning-surface px-3 py-2 text-caption text-warning-text">
                    <span>This season has ended. Wrap it up to plan the next one.</span>
                    <button
                      type="button"
                      onClick={() => openSeasonFlow('wrap')}
                      className="rounded-md border border-warning-strong bg-card px-2 py-1 font-medium text-foreground"
                    >
                      Wrap season
                    </button>
                  </div>
                ) : null}
              </div>

              <section aria-label="Manifesto" className="rounded-xl border border-border-subtle bg-card p-4">
                <h2 className="text-caption font-medium text-muted-foreground">Your manifesto, signed</h2>
                {active.manifesto ? (
                  <>
                    <p className="mt-2 font-serif text-body leading-relaxed whitespace-pre-line text-foreground">
                      {active.manifesto}
                    </p>
                    <p className="mt-2 text-caption text-muted-foreground">
                      {active.manifestoSignerName ? `Signed by ${active.manifestoSignerName}` : 'Signed'}
                      {active.manifestoSignedAt ? ` · ${formatSignedDate(active.manifestoSignedAt)}` : ''}
                    </p>
                  </>
                ) : (
                  <p className="mt-2 text-body text-muted-foreground">No manifesto signed yet.</p>
                )}
              </section>

              <section aria-label="Season goals" className="flex flex-col gap-2">
                <div className="flex items-center justify-between">
                  <h2 className="text-caption font-medium text-muted-foreground">Season goals</h2>
                  <IconButton
                    label="New goal"
                    size="sm"
                    onClick={() => setGoalDialog({ mode: 'create', kind: 'season' })}
                  >
                    <Icon icon={Plus} size={14} />
                  </IconButton>
                </div>
                {seasonGoals.length === 0 ? (
                  <p className="text-caption text-muted-foreground">No season goals yet.</p>
                ) : (
                  seasonGoals.map((goal) => renderGoalCard(goal, seasonGoals))
                )}
              </section>

              <section aria-label="Support areas" className="flex flex-col gap-2">
                <div className="flex items-center justify-between">
                  <h2 className="text-caption font-medium text-muted-foreground">Support areas</h2>
                  <IconButton
                    label="New support area"
                    size="sm"
                    onClick={() => setGoalDialog({ mode: 'create', kind: 'support' })}
                  >
                    <Icon icon={Plus} size={14} />
                  </IconButton>
                </div>
                {supportAreas.length === 0 ? (
                  <p className="text-caption text-muted-foreground">No support areas yet.</p>
                ) : (
                  supportAreas.map((goal) => renderGoalCard(goal, supportAreas))
                )}
              </section>

              {completedToggle}
              {archivedSection}

              {pastSeasons.length > 0 ? <PastSeasons seasons={pastSeasons} /> : null}
            </div>
          ) : (
            <div className="flex flex-col gap-4">
              <div className="rounded-xl border border-border-subtle bg-card p-5">
                <span className="inline-flex size-10 items-center justify-center rounded-xl bg-coach-surface text-coach-text">
                  <Icon icon={Compass} size={20} />
                </span>
                <h2 className="mt-3 text-heading font-semibold text-foreground">Let&apos;s kick off your Season</h2>
                <p className="mt-2 text-body text-muted-foreground">
                  We&apos;ll build a plan that fits your life, choose your goals and plan your first day.
                </p>
                <p className="mt-1 text-body text-muted-foreground">
                  Nothing has to be perfect today. We&apos;ll refine it as the Season goes on.
                </p>
                <div className="mt-4 flex flex-col gap-2">
                  <button
                    type="button"
                    onClick={() => void startKickoff()}
                    className="inline-flex h-9 items-center justify-center rounded-lg bg-primary px-4 text-body font-medium text-primary-foreground transition-colors hover:bg-primary-hover"
                  >
                    Kick off your Season
                  </button>
                  <button
                    type="button"
                    onClick={() => toast('You can kick off your Season anytime.')}
                    className="inline-flex h-9 items-center justify-center rounded-lg border border-border bg-card px-4 text-body text-foreground transition-colors hover:bg-hover"
                  >
                    Schedule for later
                  </button>
                </div>
              </div>
              {completedToggle}
              {archivedSection}
              {pastSeasons.length > 0 ? <PastSeasons seasons={pastSeasons} /> : null}
            </div>
          )}
        </div>
      </section>

      {seasonFlow === 'plan' && plan ? <PlanSeasonFlow plan={plan} onClose={closeSeasonFlow} /> : null}
      {seasonFlow === 'wrap' && active ? (
        <SeasonWrapFlow season={active} onClose={closeSeasonFlow} onPlanNext={() => void handlePlanNext()} />
      ) : null}
      {seasonFlow === 'restart' && active ? (
        <RestartSeasonDialog onClose={closeSeasonFlow} onContinue={(input) => handleRestartContinue(input)} />
      ) : null}

      <GoalDialog
        open={goalDialog !== null}
        onClose={() => setGoalDialog(null)}
        goal={goalDialog?.mode === 'edit' ? goalDialog.goal : null}
        defaultKind={goalDialog?.mode === 'create' ? goalDialog.kind : 'season'}
        onSave={(draft) => saveGoalDraft(goalDialog, draft)}
      />
      <DuplicateGoalDialog goal={duplicateTarget} onClose={() => setDuplicateTarget(null)} onDuplicate={duplicate} />
      <DeleteGoalDialog
        goal={deleteTarget}
        taskCount={deleteTaskCount}
        milestoneCount={deleteMilestoneCount}
        onClose={() => setDeleteTarget(null)}
        onDelete={(goal) => void remove(goal)}
        onArchive={archive}
      />
    </>
  );
}
