import { useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ArrowLeft01Icon, ArrowRight01Icon, Cancel01Icon } from '@hugeicons/core-free-icons';
import { createSeasonReportFromRecap, seasonRecap, type Season } from '@superfocus/core';
import { useLocalStore } from '../../data/LocalStoreContext';
import {
  useBlocks,
  useFocusSessions,
  useGoals,
  useMilestones,
  useSaveSeason,
  useTasks,
} from '../../data/queries';
import { formatLongDate, formatMinutes, formatSignedDate, timeOfDayPhrase } from '../../lib/format';
import { resolveGoalColors } from '../../lib/goalColors';
import { Icon, goalIcon } from '../../lib/icons';
import { useUiStore } from '../../state/uiStore';
import { IconButton } from '../ui/IconButton';

export interface SeasonWrapFlowProps {
  season: Season;
  onClose: () => void;
  onPlanNext: () => void;
}

export function SeasonWrapFlow({ season, onClose, onPlanNext }: SeasonWrapFlowProps) {
  const goals = useGoals().data ?? [];
  const tasks = useTasks().data ?? [];
  const milestones = useMilestones().data ?? [];
  const blocks = useBlocks().data ?? [];
  const focusSessions = useFocusSessions().data ?? [];
  const store = useLocalStore();
  const queryClient = useQueryClient();
  const saveSeason = useSaveSeason();
  const finishedRef = useRef(false);
  const theme = useUiStore((state) => state.theme);
  const isDark = theme === 'dark';
  const [index, setIndex] = useState(0);

  const recap = seasonRecap({ season, goals, tasks, milestones, blocks, focusSessions });

  const finish = async (action: 'close' | 'plan') => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    const now = new Date();
    try {
      if (!season.wrappedAt) {
        await createSeasonReportFromRecap(store, recap, now);
      }
      await saveSeason.mutateAsync({
        ...season,
        status: 'completed',
        wrappedAt: season.wrappedAt ?? now.toISOString(),
      });
      await queryClient.invalidateQueries();
    } catch {
      finishedRef.current = false;
      toast("Couldn't save the season report.");
      return;
    }
    if (action === 'plan') onPlanNext();
    else onClose();
  };

  const cards: { label: string; content: ReactNode }[] = [
    {
      label: 'Your manifesto, signed',
      content: (
        <div className="flex flex-col gap-3">
          <p className="font-serif text-heading leading-relaxed text-foreground">
            {recap.manifesto ?? 'No manifesto was signed this season.'}
          </p>
          {recap.signerName || recap.signedAt ? (
            <p className="text-caption text-muted-foreground">
              {recap.signerName ? `Signed by ${recap.signerName}` : 'Signed'}
              {recap.signedAt ? ` · ${formatSignedDate(recap.signedAt)}` : ''}
            </p>
          ) : null}
        </div>
      ),
    },
    {
      label: 'Where your time went.',
      content: (
        <div className="flex flex-col gap-3">
          {recap.topGoal ? (
            <p className="text-body text-muted-foreground">
              Most of your time went to <span className="font-medium text-foreground">{recap.topGoal.goal.name}</span>.
            </p>
          ) : (
            <p className="text-body text-muted-foreground">No focused time recorded yet.</p>
          )}
          <ul aria-label="Time by goal" className="flex flex-col gap-2">
            {recap.goals.map((entry) => {
              const colors = resolveGoalColors(entry.goal.color, isDark);
              return (
                <li key={entry.goal.id} className="flex items-center gap-2.5">
                  <span
                    className="flex size-6 shrink-0 items-center justify-center rounded-md"
                    style={{ backgroundColor: colors.eventColor, color: colors.textColor }}
                  >
                    <Icon icon={goalIcon(entry.goal.icon)} size={14} />
                  </span>
                  <span className="min-w-0 flex-1 truncate text-body text-foreground">{entry.goal.name}</span>
                  <span className="w-24 shrink-0">
                    <span className="block h-2 overflow-hidden rounded-full bg-track">
                      <span
                        className="block h-full rounded-full"
                        style={{ width: `${Math.round(entry.share * 100)}%`, backgroundColor: colors.lineColor }}
                      />
                    </span>
                  </span>
                  <span className="w-14 shrink-0 text-right text-caption text-muted-foreground tabular-nums">
                    {formatMinutes(entry.minutes)}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      ),
    },
    {
      label: `You closed ${recap.tasksCompleted} ${recap.tasksCompleted === 1 ? 'task' : 'tasks'}.`,
      content: (
        <div className="grid grid-cols-3 gap-2">
          <div className="rounded-xl border border-border-subtle bg-surface-1 p-3">
            <p className="text-heading-lg font-semibold tabular-nums text-foreground">{recap.tasksCompleted}</p>
            <p className="text-caption text-muted-foreground">tasks closed</p>
          </div>
          <div className="rounded-xl border border-border-subtle bg-surface-1 p-3">
            <p className="text-heading-lg font-semibold tabular-nums text-foreground">{recap.blocksCompleted}</p>
            <p className="text-caption text-muted-foreground">blocks completed</p>
          </div>
          <div className="rounded-xl border border-border-subtle bg-surface-1 p-3">
            <p className="text-heading-lg font-semibold tabular-nums text-foreground">{recap.focusSessions}</p>
            <p className="text-caption text-muted-foreground">focus sessions</p>
          </div>
        </div>
      ),
    },
    {
      label: 'Focus is saying no to everything else.',
      content: (
        <div className="flex flex-col gap-2">
          {recap.focusMinutes > 0 ? (
            <>
              <p className="text-body text-muted-foreground">
                You focused for <span className="font-medium text-foreground">{formatMinutes(recap.focusMinutes)}</span>{' '}
                across {recap.focusSessions} {recap.focusSessions === 1 ? 'session' : 'sessions'}.
              </p>
              {recap.timeOfDay ? (
                <p className="text-body text-muted-foreground">
                  Most of your focus happened {timeOfDayPhrase(recap.timeOfDay)}.
                </p>
              ) : null}
              {recap.bestDay ? (
                <p className="text-body text-muted-foreground">
                  Your best day was {formatLongDate(recap.bestDay.dateKey)} ({formatMinutes(recap.bestDay.minutes)}).
                </p>
              ) : null}
            </>
          ) : (
            <p className="text-body text-muted-foreground">No focus sessions recorded this season.</p>
          )}
        </div>
      ),
    },
    {
      label: 'Every one of them moved something forward.',
      content: (
        <div className="flex flex-col gap-2">
          {recap.goals.length === 0 ? (
            <p className="text-body text-muted-foreground">No season goals were set.</p>
          ) : (
            <ul aria-label="Season goals recap" className="flex flex-col gap-2">
              {recap.goals.map((entry) => {
                const colors = resolveGoalColors(entry.goal.color, isDark);
                return (
                  <li
                    key={entry.goal.id}
                    className="flex items-center gap-2.5 rounded-lg border border-border-subtle bg-surface-1 px-2.5 py-2"
                  >
                    <span
                      className="flex size-6 shrink-0 items-center justify-center rounded-md"
                      style={{ backgroundColor: colors.eventColor, color: colors.textColor }}
                    >
                      <Icon icon={goalIcon(entry.goal.icon)} size={14} />
                    </span>
                    <span className="min-w-0 flex-1 truncate text-body text-foreground">{entry.goal.name}</span>
                    <span className="shrink-0 text-caption text-muted-foreground tabular-nums">
                      {entry.completedTasks}/{entry.totalTasks} tasks · {entry.completedMilestones}/
                      {entry.totalMilestones} milestones
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
          <p className="text-caption text-muted-foreground">Season {season.number} · Wrapped</p>
        </div>
      ),
    },
  ];

  const card = cards[index] ?? cards[0];
  const isLast = index === cards.length - 1;

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-scrim p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Season wrap"
        className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-border bg-card text-foreground shadow-lg"
      >
        <header className="flex shrink-0 items-center justify-between gap-3 border-b border-border-subtle px-5 py-3">
          <div>
            <p className="text-caption font-medium text-muted-foreground">
              Season {season.number} · Wrapped · Card {index + 1} of {cards.length}
            </p>
            <h2 className="text-heading font-semibold">{card?.label}</h2>
          </div>
          <IconButton label="Close season wrap" size="sm" onClick={onClose}>
            <Icon icon={Cancel01Icon} size={14} />
          </IconButton>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5">{card?.content}</div>

        <footer className="flex shrink-0 items-center justify-between gap-2 border-t border-border-subtle px-5 py-3">
          <button
            type="button"
            disabled={index === 0}
            onClick={() => setIndex((current) => Math.max(0, current - 1))}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border bg-card px-3 text-body text-foreground transition-colors hover:bg-hover disabled:pointer-events-none disabled:opacity-40"
          >
            <Icon icon={ArrowLeft01Icon} size={14} />
            Previous card
          </button>
          {isLast ? (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void finish('close')}
                className="inline-flex h-9 items-center rounded-lg border border-border bg-card px-3 text-body text-foreground transition-colors hover:bg-hover"
              >
                Close
              </button>
              <button
                type="button"
                onClick={() => void finish('plan')}
                className="inline-flex h-9 items-center rounded-lg bg-primary px-4 text-body font-medium text-primary-foreground transition-colors hover:bg-primary-hover"
              >
                Plan my next season
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setIndex((current) => Math.min(cards.length - 1, current + 1))}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-primary px-4 text-body font-medium text-primary-foreground transition-colors hover:bg-primary-hover"
            >
              Next card
              <Icon icon={ArrowRight01Icon} size={14} />
            </button>
          )}
        </footer>
      </div>
    </div>
  );
}
