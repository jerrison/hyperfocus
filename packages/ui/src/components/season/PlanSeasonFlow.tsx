import { useRef, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { Cancel01Icon, Plus } from '@hugeicons/core-free-icons';
import { useQueryClient } from '@tanstack/react-query';
import {
  addDays,
  applySeasonPlan,
  draftGoalsFromRamble,
  draftManifesto,
  followupQuestionsFor,
  sortGoals,
  toDateKey,
  type Goal,
  type GoalId,
  type Season,
  type SeasonPlan,
  type SeasonPlanDraftGoal,
  type SeasonPlanFollowup,
  type SeasonPlanStep,
} from '@superfocus/core';
import { toast } from 'sonner';
import { useLocalStore } from '../../data/LocalStoreContext';
import { queryKeys, useGoals, useSaveSeasonPlan, useSeasons } from '../../data/queries';
import { cn } from '../../lib/cn';
import { formatDateRange, formatLongDate } from '../../lib/format';
import { resolveGoalColors } from '../../lib/goalColors';
import { Icon, goalIcon } from '../../lib/icons';
import { useUiStore } from '../../state/uiStore';
import { IconButton } from '../ui/IconButton';
import { ProgressBar } from '../ui/ProgressBar';

const STEPS: readonly SeasonPlanStep[] = [
  'intro',
  'duration',
  'select-goals',
  'ramble',
  'followups',
  'review',
  'manifesto',
];

const DURATION_OPTIONS = [
  { id: '12w', label: '12 weeks', description: 'A balanced timeframe for meaningful progress', badge: 'Recommended', weeks: 12 },
  { id: '4w', label: '4 weeks', description: 'A shorter sprint for immediate focus', weeks: 4 },
  { id: 'custom', label: 'Set your own', description: 'Choose a custom season length that adapts to you' },
] as const;

function GoalBadge({ goal }: { goal: Goal }) {
  const theme = useUiStore((state) => state.theme);
  const colors = resolveGoalColors(goal.color, theme === 'dark');
  return (
    <span
      className="flex size-6 shrink-0 items-center justify-center rounded-md"
      style={{ backgroundColor: colors.eventColor, color: colors.textColor }}
    >
      <Icon icon={goalIcon(goal.icon)} size={14} />
    </span>
  );
}

function DraftBadge({ draft }: { draft: SeasonPlanDraftGoal }) {
  const theme = useUiStore((state) => state.theme);
  const colors = resolveGoalColors(draft.color, theme === 'dark');
  return (
    <span
      className="flex size-6 shrink-0 items-center justify-center rounded-md"
      style={{ backgroundColor: colors.eventColor, color: colors.textColor }}
    >
      <Icon icon={goalIcon(draft.icon)} size={14} />
    </span>
  );
}

export function PlanSeasonFlow({ plan, onClose }: { plan: SeasonPlan; onClose: () => void }) {
  const navigate = useNavigate();
  const store = useLocalStore();
  const queryClient = useQueryClient();
  const goals = useGoals().data ?? [];
  const seasons = useSeasons().data ?? [];
  const saveSeasonPlan = useSaveSeasonPlan();

  const [customDuration, setCustomDuration] = useState(plan.durationWeeks !== 12 && plan.durationWeeks !== 4);
  const [newGoalName, setNewGoalName] = useState('');
  const [signed, setSigned] = useState<{ season: Season; goalCount: number } | null>(null);
  const [signing, setSigning] = useState(false);
  const signingRef = useRef(false);

  const latestPlan = (): SeasonPlan =>
    queryClient.getQueryData<SeasonPlan[]>(queryKeys.seasonPlans)?.find((item) => item.id === plan.id) ?? plan;

  const updatePlan = (changes: Partial<SeasonPlan>, nextStep?: SeasonPlanStep) => {
    const current = latestPlan();
    saveSeasonPlan.mutate({
      ...current,
      ...changes,
      ...(nextStep ? { step: nextStep } : {}),
      updatedAt: new Date().toISOString(),
    });
  };

  const goTo = (step: SeasonPlanStep) => updatePlan({}, step);

  const existingGoals = sortGoals(goals.filter((goal) => goal.kind !== 'inbox' && !goal.archived));
  const selectedExisting = existingGoals.filter((goal) => plan.selectedGoalIds.includes(goal.id));
  const hasPreviousSeason = seasons.length > 0;

  const toggleExistingGoal = (goalId: GoalId) => {
    const current = latestPlan();
    const selected = current.selectedGoalIds.includes(goalId)
      ? current.selectedGoalIds.filter((id) => id !== goalId)
      : [...current.selectedGoalIds, goalId];
    updatePlan({ selectedGoalIds: selected });
  };

  const addDraftGoal = () => {
    const name = newGoalName.trim();
    if (!name) return;
    const current = latestPlan();
    const taken = new Set([
      ...existingGoals.filter((goal) => current.selectedGoalIds.includes(goal.id)).map((goal) => goal.name.toLowerCase()),
      ...current.draftGoals.map((goal) => goal.name.trim().toLowerCase()),
    ]);
    if (taken.has(name.toLowerCase())) {
      setNewGoalName('');
      return;
    }
    const suggestion = draftGoalsFromRamble(name)[0];
    const draft: SeasonPlanDraftGoal = {
      key: `draft-${Date.now()}-${current.draftGoals.length}`,
      name,
      kind: 'season',
      color: suggestion?.color ?? 'blue',
      icon: suggestion?.icon ?? 'target',
    };
    updatePlan({ draftGoals: [...current.draftGoals, draft] });
    setNewGoalName('');
  };

  const removeDraftGoal = (key: string) => {
    const current = latestPlan();
    updatePlan({ draftGoals: current.draftGoals.filter((goal) => goal.key !== key) });
  };

  const updateDraftGoal = (key: string, changes: Partial<SeasonPlanDraftGoal>) => {
    const current = latestPlan();
    updatePlan({
      draftGoals: current.draftGoals.map((goal) => (goal.key === key ? { ...goal, ...changes } : goal)),
    });
  };

  const shapeGoals = () => {
    const current = latestPlan();
    const ramble = current.rambleText.trim();
    if (!ramble) return;
    const existingNames = [
      ...existingGoals.filter((goal) => current.selectedGoalIds.includes(goal.id)).map((goal) => goal.name),
      ...current.draftGoals.map((goal) => goal.name),
    ];
    const suggested = draftGoalsFromRamble(ramble, existingNames).map((draft, index) => ({
      ...draft,
      key: `ramble-${Date.now()}-${index}`,
    }));
    const questions = followupQuestionsFor(ramble);
    const followups: SeasonPlanFollowup[] = questions.map((question) => ({
      question,
      answer: current.followups.find((item) => item.question === question)?.answer ?? '',
    }));
    updatePlan({ followups, draftGoals: [...current.draftGoals, ...suggested] }, 'followups');
  };

  const updateFollowup = (index: number, answer: string) => {
    const current = latestPlan();
    updatePlan({
      followups: current.followups.map((followup, position) =>
        position === index ? { ...followup, answer } : followup,
      ),
    });
  };

  const goalNamesForReview = (current: SeasonPlan): string[] => [
    ...existingGoals.filter((goal) => current.selectedGoalIds.includes(goal.id)).map((goal) => goal.name),
    ...current.draftGoals.map((goal) => goal.name.trim()).filter(Boolean),
  ];

  const continueToManifesto = () => {
    const current = latestPlan();
    const names = goalNamesForReview(current);
    if (names.length === 0) return;
    const manifestoText = current.manifestoText.trim()
      ? current.manifestoText
      : draftManifesto({ goalNames: names, followups: current.followups });
    const signerName = current.signerName.trim() ? current.signerName : 'Jerrison Li';
    updatePlan({ manifestoText, signerName }, 'manifesto');
  };

  const sign = async () => {
    if (signingRef.current) return;
    const current = latestPlan();
    if (!current.manifestoText.trim() || !current.signerName.trim()) return;
    signingRef.current = true;
    setSigning(true);
    try {
      const now = new Date();
      const todayKey = toDateKey(now);
      const startDate = current.startDate < todayKey ? todayKey : current.startDate;
      const result = applySeasonPlan({ plan: { ...current, startDate }, seasons, goals, now });
      for (const season of result.seasons) await store.seasons.save(season);
      for (const goal of result.goals) await store.goals.save(goal);
      await queryClient.invalidateQueries();
      setSigned({
        season: result.season,
        goalCount: result.goals.filter((goal) => goal.kind === 'season' && !goal.archived).length,
      });
      toast(`${result.season.name} is live.`);
    } finally {
      signingRef.current = false;
      setSigning(false);
    }
  };

  const closeSigned = async () => {
    await store.seasonPlans.delete(plan.id);
    await queryClient.invalidateQueries();
    onClose();
  };

  if (signed) {
    return (
      <div className="fixed inset-0 z-40 flex items-center justify-center bg-scrim p-4">
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Season ready"
          className="w-full max-w-xl rounded-2xl border border-border bg-card p-6 text-foreground shadow-lg"
        >
          <div className="flex flex-col gap-4">
            <span className="inline-flex size-10 items-center justify-center rounded-xl bg-coach-surface text-coach-text">
              <Icon icon={goalIcon('compass')} size={20} />
            </span>
            <div className="space-y-1.5">
              <h2 className="text-heading-lg font-semibold">Your season is live</h2>
              <p className="text-body text-muted-foreground">
                {signed.season.name} · {formatDateRange(signed.season.startDate, signed.season.endDate)} ·{' '}
                {signed.goalCount} {signed.goalCount === 1 ? 'goal' : 'goals'}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void closeSigned()}
                className="inline-flex h-9 items-center rounded-lg bg-primary px-4 text-body font-medium text-primary-foreground transition-colors hover:bg-primary-hover"
              >
                Open my season
              </button>
              <button
                type="button"
                onClick={() => {
                  void closeSigned().then(() => navigate({ to: '/' }));
                }}
                className="inline-flex h-9 items-center rounded-lg border border-border bg-card px-4 text-body text-foreground transition-colors hover:bg-hover"
              >
                Open calendar
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const stepIndex = Math.max(0, STEPS.indexOf(plan.step));
  const todayKey = toDateKey(new Date());
  const startDate = plan.startDate < todayKey ? todayKey : plan.startDate;
  const endDate = addDays(startDate, plan.durationWeeks * 7 - 1);
  const selectedDuration = customDuration ? 'custom' : plan.durationWeeks === 4 ? '4w' : '12w';
  const totalGoals = selectedExisting.length + plan.draftGoals.length;

  const footerButton = (label: string, onClick: () => void, options: { disabled?: boolean; primary?: boolean } = {}) => (
    <button
      type="button"
      onClick={onClick}
      disabled={options.disabled}
      className={cn(
        'inline-flex h-9 items-center justify-center rounded-lg px-4 text-body font-medium transition-colors disabled:pointer-events-none disabled:opacity-50',
        options.primary === false
          ? 'border border-border bg-card text-foreground hover:bg-hover'
          : 'bg-primary text-primary-foreground hover:bg-primary-hover',
      )}
    >
      {label}
    </button>
  );

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-scrim p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Plan your season"
        className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-border bg-card text-foreground shadow-lg"
      >
        <header className="flex shrink-0 items-center justify-between gap-3 border-b border-border-subtle px-5 py-3">
          <div className="min-w-0 flex-1">
            <p className="text-caption font-medium text-muted-foreground">
              Step {stepIndex + 1} of {STEPS.length}
            </p>
            <ProgressBar fraction={(stepIndex + 1) / STEPS.length} className="mt-1 h-3" />
          </div>
          <IconButton label="Exit season planning" size="sm" onClick={onClose}>
            <Icon icon={Cancel01Icon} size={14} />
          </IconButton>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5">
          {plan.step === 'intro' ? (
            <div className="flex flex-col gap-4">
              <span className="inline-flex size-10 items-center justify-center rounded-xl bg-coach-surface text-coach-text">
                <Icon icon={goalIcon('compass')} size={20} />
              </span>
              <div className="space-y-2">
                <h2 className="text-heading-lg font-semibold">Let&apos;s kick off your Season</h2>
                <p className="text-body text-muted-foreground">
                  We&apos;ll build a plan that fits your life, choose your goals and plan your first day.
                </p>
                <p className="text-body text-muted-foreground">
                  Nothing has to be perfect today. We&apos;ll refine it as the Season goes on.
                </p>
              </div>
            </div>
          ) : null}

          {plan.step === 'duration' ? (
            <div className="flex flex-col gap-4">
              <div className="space-y-2">
                <h2 className="text-heading-lg font-semibold">
                  {hasPreviousSeason ? 'How long should your next season be?' : 'How long should your first season be?'}
                </h2>
                <p className="text-body text-muted-foreground">
                  Most people start with a 12 week season. Short enough to stay intentional. Long enough to make real
                  progress.
                </p>
              </div>
              <div role="group" aria-label="Season length" className="flex flex-col gap-2">
                {DURATION_OPTIONS.map((option) => {
                  const active = selectedDuration === option.id;
                  return (
                    <button
                      key={option.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => {
                        if (option.id === 'custom') {
                          setCustomDuration(true);
                          return;
                        }
                        setCustomDuration(false);
                        updatePlan({ durationWeeks: option.weeks });
                      }}
                      className={cn(
                        'flex items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors',
                        active ? 'border-primary bg-selected' : 'border-border bg-card hover:bg-hover',
                      )}
                    >
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-2 text-body font-medium text-foreground">
                          {option.label}
                          {'badge' in option && option.badge ? (
                            <span className="rounded-full bg-coach-surface px-1.5 py-0.5 text-caption font-medium text-coach-text">
                              {option.badge}
                            </span>
                          ) : null}
                        </span>
                        <span className="block text-caption text-muted-foreground">{option.description}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
              {customDuration ? (
                <label className="flex flex-col gap-1 text-caption text-muted-foreground">
                  Season length in weeks
                  <input
                    type="number"
                    min={1}
                    max={52}
                    aria-label="Season length in weeks"
                    value={plan.durationWeeks}
                    onChange={(event) => {
                      const parsed = Number(event.target.value);
                      if (!Number.isFinite(parsed) || parsed < 1) return;
                      updatePlan({ durationWeeks: Math.min(52, Math.round(parsed)) });
                    }}
                    className="h-9 w-32 rounded-lg border border-border bg-card px-2.5 text-body text-foreground outline-none focus-visible:border-focus"
                  />
                </label>
              ) : null}
              <p className="text-caption text-muted-foreground">
                Starts {formatLongDate(startDate)} · Ends {formatLongDate(endDate)}
              </p>
            </div>
          ) : null}

          {plan.step === 'select-goals' ? (
            <div className="flex flex-col gap-4">
              <div className="space-y-2">
                <h2 className="text-heading-lg font-semibold">
                  Which of your existing goals and areas would you like to make progress on
                </h2>
                <p className="text-body text-muted-foreground">
                  Selected goals become this season&apos;s Season goals. The rest become support areas.
                </p>
              </div>
              {existingGoals.length > 0 ? (
                <div className="flex flex-col gap-1.5">
                  {existingGoals.map((goal) => (
                    <label
                      key={goal.id}
                      className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-border-subtle bg-card px-2.5 py-2 hover:bg-hover"
                    >
                      <input
                        type="checkbox"
                        aria-label={`Select goal ${goal.name}`}
                        checked={plan.selectedGoalIds.includes(goal.id)}
                        onChange={() => toggleExistingGoal(goal.id)}
                        className="size-4 shrink-0 accent-[var(--primary)]"
                      />
                      <GoalBadge goal={goal} />
                      <span className="min-w-0 flex-1 truncate text-body text-foreground">{goal.name}</span>
                      <span className="shrink-0 text-caption text-muted-foreground">
                        {goal.kind === 'season' ? 'Season goal' : 'Support area'}
                      </span>
                    </label>
                  ))}
                </div>
              ) : (
                <p className="text-caption text-muted-foreground">No existing goals yet. Add a goal below.</p>
              )}
              {plan.draftGoals.length > 0 ? (
                <div className="flex flex-col gap-1.5">
                  <p className="text-caption font-medium text-muted-foreground">New goals</p>
                  {plan.draftGoals.map((draft) => (
                    <div
                      key={draft.key}
                      className="flex items-center gap-2.5 rounded-lg border border-border-subtle bg-surface-1 px-2.5 py-2"
                    >
                      <DraftBadge draft={draft} />
                      <span className="min-w-0 flex-1 truncate text-body text-foreground">{draft.name}</span>
                      <IconButton label={`Remove new goal ${draft.name}`} size="sm" onClick={() => removeDraftGoal(draft.key)}>
                        <Icon icon={Cancel01Icon} size={13} />
                      </IconButton>
                    </div>
                  ))}
                </div>
              ) : null}
              <div className="flex items-center gap-2">
                <input
                  aria-label="Add goal"
                  value={newGoalName}
                  onChange={(event) => setNewGoalName(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      addDraftGoal();
                    }
                  }}
                  placeholder="Add a goal..."
                  className="h-9 min-w-0 flex-1 rounded-lg border border-border bg-card px-2.5 text-body text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-focus"
                />
                <button
                  type="button"
                  onClick={addDraftGoal}
                  disabled={!newGoalName.trim()}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border bg-card px-3 text-body text-foreground transition-colors hover:bg-hover disabled:pointer-events-none disabled:opacity-50"
                >
                  <Icon icon={Plus} size={14} />
                  Add goal
                </button>
              </div>
            </div>
          ) : null}

          {plan.step === 'ramble' ? (
            <div className="flex flex-col gap-4">
              <div className="space-y-2">
                <h2 className="text-heading-lg font-semibold">
                  Imagine it&apos;s {formatLongDate(endDate)}. What would you like to have achieved or experienced by
                  then?
                </h2>
                <p className="text-body text-muted-foreground">
                  The more you share, the sharper the goals we suggest.
                </p>
              </div>
              <textarea
                autoFocus
                aria-label="Season ramble"
                rows={7}
                value={plan.rambleText}
                onChange={(event) => updatePlan({ rambleText: event.target.value })}
                placeholder="Projects, habits, how you want to feel by then."
                className="w-full resize-none rounded-xl border border-border bg-card px-3 py-2.5 text-body text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-focus"
              />
            </div>
          ) : null}

          {plan.step === 'followups' ? (
            <div className="flex flex-col gap-4">
              <div className="space-y-2">
                <h2 className="text-heading-lg font-semibold">Follow up questions</h2>
                <p className="text-body text-muted-foreground">Your answers shape the plan.</p>
              </div>
              <div className="flex flex-col gap-3">
                {plan.followups.map((followup, index) => (
                  <label key={followup.question} className="flex flex-col gap-1.5 text-body text-foreground">
                    {followup.question}
                    <textarea
                      aria-label={`Answer: ${followup.question}`}
                      rows={2}
                      value={followup.answer}
                      onChange={(event) => updateFollowup(index, event.target.value)}
                      placeholder="Type your answer..."
                      className="w-full resize-none rounded-lg border border-border bg-card px-2.5 py-2 text-body text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-focus"
                    />
                  </label>
                ))}
              </div>
            </div>
          ) : null}

          {plan.step === 'review' ? (
            <div className="flex flex-col gap-4">
              <div className="space-y-2">
                <h2 className="text-heading-lg font-semibold">Your plan for this season</h2>
                <p className="text-body text-muted-foreground">Based on everything we&apos;ve heard so far.</p>
              </div>
              <div className="flex flex-col gap-1.5">
                {selectedExisting.map((goal) => (
                  <div
                    key={goal.id}
                    className="flex items-center gap-2.5 rounded-lg border border-border-subtle bg-card px-2.5 py-2"
                  >
                    <GoalBadge goal={goal} />
                    <span className="min-w-0 flex-1 truncate text-body text-foreground">{goal.name}</span>
                    <span className="shrink-0 text-caption text-muted-foreground">Season goal</span>
                    <IconButton label={`Remove goal ${goal.name}`} size="sm" onClick={() => toggleExistingGoal(goal.id)}>
                      <Icon icon={Cancel01Icon} size={13} />
                    </IconButton>
                  </div>
                ))}
                {plan.draftGoals.map((draft, index) => (
                  <div
                    key={draft.key}
                    className="flex items-center gap-2 rounded-lg border border-border-subtle bg-card px-2.5 py-2"
                  >
                    <DraftBadge draft={draft} />
                    <input
                      aria-label={`Draft goal ${index + 1} name`}
                      value={draft.name}
                      onChange={(event) => updateDraftGoal(draft.key, { name: event.target.value })}
                      className="min-w-0 flex-1 rounded-md border border-transparent bg-transparent px-1 py-0.5 text-body text-foreground outline-none focus-visible:border-focus"
                    />
                    <select
                      aria-label={`Draft goal ${index + 1} kind`}
                      value={draft.kind}
                      onChange={(event) =>
                        updateDraftGoal(draft.key, { kind: event.target.value === 'support' ? 'support' : 'season' })
                      }
                      className="h-8 shrink-0 rounded-lg border border-border bg-card px-2 text-caption text-foreground outline-none focus-visible:border-focus"
                    >
                      <option value="season">Season goal</option>
                      <option value="support">Support area</option>
                    </select>
                    <IconButton label={`Remove draft goal ${draft.name}`} size="sm" onClick={() => removeDraftGoal(draft.key)}>
                      <Icon icon={Cancel01Icon} size={13} />
                    </IconButton>
                  </div>
                ))}
              </div>
              {totalGoals === 0 ? (
                <p className="text-caption text-muted-foreground">Add at least one goal to continue.</p>
              ) : null}
              <div className="flex items-center gap-2">
                <input
                  aria-label="Add goal"
                  value={newGoalName}
                  onChange={(event) => setNewGoalName(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      addDraftGoal();
                    }
                  }}
                  placeholder="Add a goal..."
                  className="h-9 min-w-0 flex-1 rounded-lg border border-border bg-card px-2.5 text-body text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-focus"
                />
                <button
                  type="button"
                  onClick={addDraftGoal}
                  disabled={!newGoalName.trim()}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border bg-card px-3 text-body text-foreground transition-colors hover:bg-hover disabled:pointer-events-none disabled:opacity-50"
                >
                  <Icon icon={Plus} size={14} />
                  Add goal
                </button>
              </div>
            </div>
          ) : null}

          {plan.step === 'manifesto' ? (
            <div className="flex flex-col gap-4">
              <div className="space-y-2">
                <h2 className="text-heading-lg font-semibold">A commitment to yourself</h2>
                <p className="text-body text-muted-foreground">
                  This is your promise to focus on what matters. Edit the commitment until it feels true, then sign as a
                  timestamped reflection for the future.
                </p>
              </div>
              <textarea
                aria-label="Manifesto"
                rows={7}
                value={plan.manifestoText}
                onChange={(event) => updatePlan({ manifestoText: event.target.value })}
                className="w-full resize-none rounded-xl border border-border bg-card px-3 py-2.5 text-body text-foreground outline-none focus-visible:border-focus"
              />
              <label className="flex flex-col gap-1 text-caption text-muted-foreground">
                Signer name
                <input
                  aria-label="Signer name"
                  value={plan.signerName}
                  onChange={(event) => updatePlan({ signerName: event.target.value })}
                  placeholder="Your name"
                  className="h-9 w-full rounded-lg border border-border bg-card px-2.5 text-body text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-focus"
                />
              </label>
            </div>
          ) : null}
        </div>

        <footer className="flex shrink-0 items-center justify-between gap-2 border-t border-border-subtle px-5 py-3">
          <div>
            {stepIndex > 0 ? (
              footerButton('Back', () => goTo(STEPS[stepIndex - 1] ?? 'intro'), { primary: false })
            ) : null}
          </div>
          <div className="flex items-center gap-2">
            {plan.step === 'intro' ? footerButton('Continue', () => goTo('duration')) : null}
            {plan.step === 'duration' ? footerButton('Continue', () => goTo('select-goals')) : null}
            {plan.step === 'select-goals' ? footerButton('Continue', () => goTo('ramble')) : null}
            {plan.step === 'ramble'
              ? footerButton('Shape my goals', shapeGoals, { disabled: !plan.rambleText.trim() })
              : null}
            {plan.step === 'followups' ? (
              <>
                {footerButton('Skip the questions', () => goTo('review'), { primary: false })}
                {footerButton('Continue', () => goTo('review'))}
              </>
            ) : null}
            {plan.step === 'review' ? footerButton('Continue', continueToManifesto, { disabled: totalGoals === 0 }) : null}
            {plan.step === 'manifesto'
              ? footerButton('Sign my commitment', () => void sign(), {
                  disabled: signing || !plan.manifestoText.trim() || !plan.signerName.trim(),
                })
              : null}
          </div>
        </footer>
      </div>
    </div>
  );
}
