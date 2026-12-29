import { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import {
  answerCompassRecommendation,
  applyCompassRecommendation,
  computeEnergyInsights,
  dismissCompassRecommendation,
  generateCompassAssessment,
  toDateKey,
  type Block,
  type CompassAssessment,
  type FocusSession,
  type Goal,
  type Task,
} from '@superfocus/core';
import { useLocalStore } from '../../data/LocalStoreContext';
import {
  useAppSettings,
  useBlocks,
  useCompassAssessments,
  useFocusSessions,
  useGoals,
  useTasks,
} from '../../data/queries';
import { formatMinutes } from '../../lib/format';
import { useNow } from '../../lib/useNow';
import { Modal } from '../ui/Modal';
import { ProgressBar } from '../ui/ProgressBar';

const EMPTY_BLOCKS: Block[] = [];
const EMPTY_FOCUS_SESSIONS: FocusSession[] = [];
const EMPTY_GOALS: Goal[] = [];
const EMPTY_TASKS: Task[] = [];

export function CompassDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const store = useLocalStore();
  const queryClient = useQueryClient();
  const now = useNow(60_000);
  const todayKey = toDateKey(now);
  const blocks = useBlocks().data ?? EMPTY_BLOCKS;
  const focusSessions = useFocusSessions().data ?? EMPTY_FOCUS_SESSIONS;
  const goals = useGoals().data ?? EMPTY_GOALS;
  const tasks = useTasks().data ?? EMPTY_TASKS;
  const appSettings = useAppSettings().data;
  const assessments = useCompassAssessments().data ?? [];
  const latest: CompassAssessment | null = assessments[0] ?? null;
  const [busy, setBusy] = useState(false);
  const [busyRecId, setBusyRecId] = useState<string | null>(null);
  const [reflections, setReflections] = useState<Record<string, string>>({});

  const insights = useMemo(
    () =>
      computeEnergyInsights({
        blocks,
        focusSessions,
        goals,
        tasks,
        todayKey,
        weekStartsOn: appSettings?.time.weekStartsOn ?? 'monday',
        now,
      }),
    [blocks, focusSessions, goals, tasks, todayKey, appSettings?.time.weekStartsOn, now],
  );
  const maxGoalMinutes = Math.max(1, ...insights.timeDistribution.map((entry) => entry.minutes));

  const refresh = async () => {
    await queryClient.invalidateQueries();
  };

  const runAssessment = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await generateCompassAssessment(store, new Date());
      await refresh();
      toast('Compass assessment ready');
    } catch {
      toast("Couldn't run a Compass assessment.");
    } finally {
      setBusy(false);
    }
  };

  const applyRecommendation = async (assessmentId: string, recommendationId: string) => {
    if (busyRecId) return;
    setBusyRecId(recommendationId);
    try {
      const result = await applyCompassRecommendation(store, assessmentId, recommendationId, new Date());
      toast(result.message);
      await refresh();
    } catch {
      toast("Couldn't apply that step.");
    } finally {
      setBusyRecId(null);
    }
  };

  const dismissRecommendation = async (assessmentId: string, recommendationId: string) => {
    if (busyRecId) return;
    setBusyRecId(recommendationId);
    try {
      await dismissCompassRecommendation(store, assessmentId, recommendationId, undefined, new Date());
      toast('Dismissed');
      await refresh();
    } catch {
      toast("Couldn't dismiss that step.");
    } finally {
      setBusyRecId(null);
    }
  };

  const saveReflection = async (assessmentId: string, recommendationId: string) => {
    if (busyRecId) return;
    setBusyRecId(recommendationId);
    try {
      const result = await answerCompassRecommendation(
        store,
        assessmentId,
        recommendationId,
        reflections[recommendationId] ?? '',
        new Date(),
      );
      toast(result.message);
      if (result.applied) {
        setReflections((current) => ({ ...current, [recommendationId]: '' }));
      }
      await refresh();
    } catch {
      toast("Couldn't save that reflection.");
    } finally {
      setBusyRecId(null);
    }
  };

  return (
    <Modal open={open} onClose={onClose} label="Compass" className="max-w-2xl">
      <div className="flex flex-col gap-4" data-testid="compass-dialog">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-heading font-semibold text-foreground">Compass</h2>
            <p className="text-caption text-muted-foreground">
              Energy insights from your ratings, plus a local check-in with next steps.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="h-7 shrink-0 rounded-full border border-border bg-card px-2.5 text-caption font-medium text-foreground hover:bg-hover"
          >
            Close Compass
          </button>
        </div>

        <section aria-label="Energy insights" className="flex flex-col gap-3 rounded-xl border border-border bg-surface-1 p-3">
          <h3 className="text-body font-semibold text-foreground">Energy insights</h3>
          {!insights.hasData ? (
            <p className="text-body text-muted-foreground">
              Rate your focus sessions or blocks to see what gives and drains your energy.
            </p>
          ) : (
            <>
              <div className="flex flex-col gap-3 sm:flex-row">
                {insights.energizers.length > 0 ? (
                  <div className="min-w-0 flex-1">
                    <h4 className="text-caption font-semibold text-success-text">Gives you energy</h4>
                    <ul className="mt-1.5 flex flex-col gap-1" aria-label="Gives you energy">
                      {insights.energizers.map((title) => (
                        <li key={title} className="rounded-lg border border-border-subtle bg-card px-2.5 py-1.5 text-body text-foreground">
                          {title}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
                {insights.drainers.length > 0 ? (
                  <div className="min-w-0 flex-1">
                    <h4 className="text-caption font-semibold text-destructive">Drains your energy</h4>
                    <ul className="mt-1.5 flex flex-col gap-1" aria-label="Drains your energy">
                      {insights.drainers.map((title) => (
                        <li key={title} className="rounded-lg border border-border-subtle bg-card px-2.5 py-1.5 text-body text-foreground">
                          {title}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </div>

              {insights.patterns.length > 0 ? (
                <div className="flex flex-col gap-1.5">
                  <h4 className="text-caption font-semibold text-muted-foreground">Patterns</h4>
                  <ul className="flex flex-col gap-1.5" aria-label="Energy patterns">
                    {insights.patterns.map((pattern) => (
                      <li
                        key={`${pattern.kind}-${pattern.claim}`}
                        data-testid="compass-pattern"
                        className="rounded-lg border border-border-subtle bg-card px-3 py-2"
                      >
                        <p className="text-body font-medium text-foreground">{pattern.claim}</p>
                        <p className="text-caption text-muted-foreground">{pattern.receipt}</p>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {insights.timeDistribution.length > 0 ? (
                <div className="flex flex-col gap-1.5">
                  <h4 className="text-caption font-semibold text-muted-foreground">Time distribution across goals</h4>
                  <ul className="flex flex-col gap-2" aria-label="Time distribution across goals">
                    {insights.timeDistribution.map((entry) => (
                      <li key={entry.goalId ?? 'none'} className="flex items-center gap-2">
                        <span className="w-32 shrink-0 truncate text-caption text-foreground">{entry.goalName}</span>
                        <ProgressBar fraction={entry.minutes / maxGoalMinutes} className="flex-1" />
                        <span className="w-14 shrink-0 text-right text-caption tabular-nums text-muted-foreground">
                          {formatMinutes(entry.minutes)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </>
          )}
        </section>

        <section aria-label="Compass assessment" className="flex flex-col gap-3 rounded-xl border border-border bg-surface-1 p-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-body font-semibold text-foreground">Compass check-in</h3>
            <button
              type="button"
              disabled={busy}
              onClick={() => void runAssessment()}
              className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full bg-primary px-3 text-body font-medium text-primary-foreground transition-colors hover:bg-primary-hover disabled:opacity-40"
            >
              <Sparkles className="size-3.5" aria-hidden="true" />
              {busy ? 'Reading…' : latest ? 'Run new assessment' : 'Run assessment'}
            </button>
          </div>

          {!latest ? (
            <p className="text-body text-muted-foreground">
              Run a Compass check-in to see where your week is going and what to protect next.
            </p>
          ) : (
            <div className="flex flex-col gap-3">
              <div>
                <p className="text-caption text-muted-foreground">{latest.date}</p>
                <p className="mt-0.5 text-body text-foreground">{latest.summary}</p>
              </div>

              <ul aria-label="Assessment answers" className="flex flex-col gap-2">
                {latest.answers.map((entry) => (
                  <li key={entry.question} className="rounded-lg border border-border-subtle bg-card px-3 py-2">
                    <p className="text-caption font-medium text-muted-foreground">{entry.question}</p>
                    <p className="text-body text-foreground">{entry.answer}</p>
                  </li>
                ))}
              </ul>

              {latest.recommendations.length > 0 ? (
                <div className="flex flex-col gap-2">
                  <h4 className="text-caption font-semibold text-muted-foreground">Recommendations</h4>
                  <ul aria-label="Compass recommendations" className="flex flex-col gap-2">
                    {latest.recommendations.map((rec) => (
                      <li key={rec.id} className="rounded-lg border border-border-subtle bg-card p-3">
                        <p className="text-body font-medium text-foreground">{rec.title}</p>
                        <p className="mt-0.5 text-caption text-muted-foreground">{rec.detail}</p>
                        {rec.status === 'pending' ? (
                          rec.actionType === 'capture_reflection' ? (
                            <div className="mt-2 flex flex-col gap-2">
                              <textarea
                                aria-label={`Reflection answer for ${rec.title}`}
                                rows={2}
                                value={reflections[rec.id] ?? ''}
                                onChange={(event) =>
                                  setReflections((current) => ({ ...current, [rec.id]: event.target.value }))
                                }
                                placeholder="Two sentences on what gave and drained your energy this week."
                                className="rounded-lg border border-border bg-card px-2 py-1.5 text-body text-foreground outline-none focus-visible:border-focus"
                              />
                              <div className="flex flex-wrap gap-2">
                                <button
                                  type="button"
                                  disabled={busyRecId === rec.id}
                                  onClick={() => void saveReflection(latest.id, rec.id)}
                                  className="h-7 rounded-full bg-primary px-3 text-caption font-medium text-primary-foreground hover:bg-primary-hover disabled:opacity-40"
                                >
                                  Save reflection
                                </button>
                                <button
                                  type="button"
                                  disabled={busyRecId === rec.id}
                                  onClick={() => void dismissRecommendation(latest.id, rec.id)}
                                  className="h-7 rounded-full border border-border bg-card px-3 text-caption font-medium text-foreground hover:bg-hover disabled:opacity-40"
                                >
                                  Dismiss
                                </button>
                              </div>
                            </div>
                          ) : (
                            <div className="mt-2 flex flex-wrap gap-2">
                              <button
                                type="button"
                                disabled={busyRecId === rec.id}
                                onClick={() => void applyRecommendation(latest.id, rec.id)}
                                className="h-7 rounded-full bg-primary px-3 text-caption font-medium text-primary-foreground hover:bg-primary-hover disabled:opacity-40"
                              >
                                Apply
                              </button>
                              <button
                                type="button"
                                disabled={busyRecId === rec.id}
                                onClick={() => void dismissRecommendation(latest.id, rec.id)}
                                className="h-7 rounded-full border border-border bg-card px-3 text-caption font-medium text-foreground hover:bg-hover disabled:opacity-40"
                              >
                                Dismiss
                              </button>
                            </div>
                          )
                        ) : (
                          <p className="mt-2 text-caption font-medium text-muted-foreground">
                            {rec.status === 'applied' ? 'Applied' : 'Dismissed'}
                            {rec.response ? ` · ${rec.response}` : ''}
                          </p>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>
          )}
        </section>
      </div>
    </Modal>
  );
}
