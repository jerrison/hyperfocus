import { useMemo } from 'react';
import { format } from 'date-fns';
import {
  TRACKING_FILLED_IN_LABEL,
  toDateKey,
  type DateKey,
  type FocusQualityBreakdown,
  type FocusQualityRow,
  type Goal,
  type GoalId,
} from '@superfocus/core';
import { useGoals } from '../../data/queries';
import { cn } from '../../lib/cn';
import { formatMinutes } from '../../lib/format';
import { resolveGoalColors } from '../../lib/goalColors';
import { realityLaneFor, trackingSinceFor, useTrackingInputs } from '../../lib/useRealityLane';
import { useResolvedTheme } from '../../state/uiStore';
import { ProgressBar } from '../ui/ProgressBar';
import { useRealityTracking } from './RealityTrackingContext';

const EMPTY_GOALS: Goal[] = [];

function minutesLabel(minutes: number): string {
  return minutes >= 1 ? formatMinutes(minutes) : '<1m';
}

function formatSince(ms: number, dateKey: DateKey): string {
  return toDateKey(new Date(ms)) === dateKey ? format(new Date(ms), 'h:mm a') : format(new Date(ms), 'MMM d, h:mm a');
}

export interface FocusQualityBreakdownRowsProps {
  breakdown: FocusQualityBreakdown;
  goals: readonly Goal[];
  isDark: boolean;
  onFillIdle?: (span: { startedAtMs: number; endedAtMs: number }) => void;
}

export function hasBreakdownContent(breakdown: FocusQualityBreakdown | null | undefined): boolean {
  if (!breakdown) return false;
  return (
    breakdown.totalMinutes > 0 ||
    breakdown.untrackedMinutes > 0 ||
    breakdown.taskWork.length > 0 ||
    breakdown.blockWork.length > 0 ||
    breakdown.otherWork.length > 0 ||
    breakdown.pulledAway.length > 0
  );
}

export function FocusQualityBreakdownRows({
  breakdown,
  goals,
  isDark,
  onFillIdle,
}: FocusQualityBreakdownRowsProps) {
  const total = breakdown.totalMinutes;
  const rows = [...breakdown.taskWork, ...breakdown.blockWork, ...breakdown.otherWork, ...breakdown.pulledAway];
  const totalMs = rows.reduce((sum, row) => sum + row.durationMs, 0);
  const percent = (row: FocusQualityRow) => {
    if (total > 0) return Math.min(100, Math.round((row.minutes / total) * 100));
    if (totalMs > 0) return Math.min(100, Math.round((row.durationMs / totalMs) * 100));
    return 0;
  };
  const goalColor = (goalId: GoalId | null) => {
    const goal = goalId ? goals.find((item) => item.id === goalId) : undefined;
    return resolveGoalColors(goal?.color, isDark).lineColor;
  };
  const workRows = [...breakdown.taskWork, ...breakdown.blockWork];
  const fillable = breakdown.fillableSpans[0];

  return (
    <div className="flex flex-col gap-1.5" data-testid="focus-quality-rows">
      {workRows.map((row) => (
        <div key={row.key} className="flex items-start gap-1.5 text-body" data-breakdown-row="work">
          <span
            className="mt-1 size-2 shrink-0 rounded-full"
            style={{ backgroundColor: goalColor(row.goalId) }}
            aria-hidden="true"
          />
          <span className="min-w-0 flex-1 font-medium break-words text-foreground">{row.label}</span>
          <span className="shrink-0 tabular-nums text-muted-foreground">
            {minutesLabel(row.minutes)} · {percent(row)}%
          </span>
        </div>
      ))}
      {breakdown.otherWork.map((row) => (
        <div
          key={row.key}
          className={cn('flex items-start gap-1.5 text-body opacity-70', row.filled && 'text-success-text opacity-100')}
          data-breakdown-row={row.filled ? 'filled' : 'other'}
        >
          <span className="mt-1 size-2 shrink-0 rounded-full bg-muted-foreground/30" aria-hidden="true" />
          <span className="min-w-0 flex-1 break-words">
            {row.filled ? (
              <>
                <span className="font-medium">{TRACKING_FILLED_IN_LABEL}</span>
                {`: ${row.title ?? row.label}`}
              </>
            ) : row.title && row.title !== row.app ? (
              <>
                <span className="font-medium">{row.app}</span>
                {`: ${row.title}`}
              </>
            ) : (
              row.app ?? row.label
            )}
          </span>
          <span className="shrink-0 tabular-nums text-muted-foreground">
            {minutesLabel(row.minutes)} · {percent(row)}%
          </span>
        </div>
      ))}
      {breakdown.pulledAway.map((row) => (
        <div
          key={row.key}
          className="flex items-start gap-1.5 text-body text-warning-text"
          data-breakdown-row="distraction"
        >
          <span className="mt-1 size-2 shrink-0 rounded-full bg-warning-strong" aria-hidden="true" />
          <span className="min-w-0 flex-1 break-words">
            <span className="font-medium">Distraction</span>
            {` · ${row.app ?? 'Unknown'}`}
            {row.title ? `: ${row.title}` : ''}
          </span>
          <span className="shrink-0 tabular-nums text-muted-foreground">
            {minutesLabel(row.minutes)} · {percent(row)}%
          </span>
        </div>
      ))}
      {fillable && onFillIdle ? (
        <button
          type="button"
          onClick={() => onFillIdle({ startedAtMs: fillable.startedAtMs, endedAtMs: fillable.endedAtMs })}
          className="flex items-center gap-1.5 text-left text-body text-muted-foreground transition-colors hover:text-foreground"
        >
          <span className="size-2 shrink-0 rounded-full bg-muted-foreground/20" aria-hidden="true" />
          <span className="min-w-0 flex-1 font-medium">Fill in idle time</span>
          <span className="shrink-0 tabular-nums">{fillable.minutes} min</span>
        </button>
      ) : null}
      {breakdown.untrackedMinutes >= 1 ? (
        <div
          className="flex items-start gap-1.5 text-body opacity-60"
          data-breakdown-row="not-tracked"
        >
          <span className="mt-1 size-2 shrink-0 rounded-full bg-muted-foreground/20" aria-hidden="true" />
          <span className="min-w-0 flex-1">Not tracked</span>
          <span className="shrink-0 tabular-nums">{breakdown.untrackedMinutes} min</span>
        </div>
      ) : null}
    </div>
  );
}

export function FocusQualityBreakdownCard({ dateKey }: { dateKey: DateKey }) {
  const inputs = useTrackingInputs();
  const goals = useGoals().data ?? EMPTY_GOALS;
  const isDark = useResolvedTheme() === 'dark';
  const { openFillIdle } = useRealityTracking();
  const lane = useMemo(() => realityLaneFor(inputs, dateKey), [inputs, dateKey]);
  const trackingSinceMs = trackingSinceFor(inputs, lane);
  const hasData = lane.segments.length > 0 || lane.breakdown.totalMinutes > 0 || lane.breakdown.untrackedMinutes > 0;
  const { breakdown } = lane;

  return (
    <section
      aria-label="Focus quality breakdown"
      data-testid="focus-quality-breakdown"
      className="flex w-full flex-col gap-2 rounded-xl border border-border bg-card p-4"
    >
      <div className="flex items-center justify-between gap-2">
        <p className="text-body font-semibold text-foreground">Focus quality breakdown</p>
        {trackingSinceMs !== null ? (
          <span className="text-caption text-muted-foreground" data-testid="breakdown-tracking-since">
            Tracking since {formatSince(trackingSinceMs, dateKey)}
          </span>
        ) : null}
      </div>
      {hasData ? (
        <>
          {breakdown.focusScore !== null ? (
            <>
              <div className="flex items-baseline gap-2">
                <p
                  className="text-heading-lg font-semibold tabular-nums tracking-tight text-foreground"
                  data-testid="focus-quality-score"
                >
                  {breakdown.focusScore}%
                </p>
                <p className="text-caption text-muted-foreground">Focus quality from tracked time</p>
              </div>
              <ProgressBar fraction={breakdown.focusScore / 100} />
            </>
          ) : null}
          <FocusQualityBreakdownRows
            breakdown={breakdown}
            goals={goals}
            isDark={isDark}
            onFillIdle={openFillIdle}
          />
        </>
      ) : (
        <p className="text-caption text-muted-foreground">
          No tracking yet. Turn on Reality Tracking to see what you actually did next to your plan.
        </p>
      )}
    </section>
  );
}
