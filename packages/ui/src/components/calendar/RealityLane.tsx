import type { CSSProperties } from 'react';
import { format } from 'date-fns';
import { Lock } from 'lucide-react';
import { fromDateKey, type DateKey, type GoalId, type RealitySegment } from '@superfocus/core';
import { cn } from '../../lib/cn';
import type { GoalColors } from '../../lib/goalColors';
import { useRealityTracking } from './RealityTrackingContext';

export interface RealityLaneProps {
  dateKey: DateKey;
  segments: readonly RealitySegment[];
  hourHeight: number;
  goalColors: (goalId: GoalId | null) => GoalColors;
  trackingSinceMs?: number | null;
}

export function segmentTitle(segment: RealitySegment): string {
  switch (segment.kind) {
    case 'distraction':
      return segment.title && segment.title !== segment.app
        ? `Distraction · ${segment.app}: ${segment.title}`
        : `Distraction · ${segment.app ?? 'Unknown'}`;
    case 'private':
      return 'Hidden by your privacy settings';
    case 'filled':
      return segment.fillLabel ?? segment.label;
    case 'idle':
      return 'Idle';
    case 'notTracked':
      return 'Not tracked';
    case 'otherWork':
      return segment.title && segment.title !== segment.app
        ? `${segment.app ?? 'Unknown'}: ${segment.title}`
        : (segment.app ?? segment.label);
    default:
      return segment.label || segment.app || 'Tracked';
  }
}

export function segmentDurationLabel(segment: RealitySegment): string {
  if (segment.minutes >= 1) return `${segment.minutes} min`;
  return `${Math.max(1, Math.round(segment.durationMs / 1000))} s`;
}

export function RealityLane({ dateKey, segments, hourHeight, goalColors, trackingSinceMs }: RealityLaneProps) {
  const { openFillIdle } = useRealityTracking();
  const dayStartMs = fromDateKey(dateKey).getTime();
  const dayEndMs = dayStartMs + 24 * 60 * 60_000;
  const minutesOfDay = (ms: number) => Math.max(0, Math.min(1440, (ms - dayStartMs) / 60_000));
  const topFor = (ms: number) => (minutesOfDay(ms) / 60) * hourHeight;
  const sinceMs =
    trackingSinceMs !== null && trackingSinceMs !== undefined && trackingSinceMs >= dayStartMs && trackingSinceMs < dayEndMs
      ? trackingSinceMs
      : null;

  return (
    <div
      className="pointer-events-none absolute inset-y-0"
      style={{ left: '50.3%', width: '49.7%' }}
      data-testid={`reality-lane-${dateKey}`}
    >
      {sinceMs !== null ? (
        <div
          className="pointer-events-none absolute inset-x-2 z-10 flex items-center gap-1"
          style={{ top: Math.max(0, topFor(sinceMs) - 9) }}
          data-testid="tracking-since-marker"
        >
          <span className="h-px flex-1 bg-success-strong/60" />
          <span className="rounded-full bg-success-surface px-1.5 py-0.5 text-micro font-medium text-success-text">
            Tracking since {format(new Date(sinceMs), 'h:mm a')}
          </span>
        </div>
      ) : null}
      {segments.map((segment) => {
        const top = topFor(segment.startedAtMs);
        const height = Math.max(22, ((segment.endedAtMs - segment.startedAtMs) / 3_600_000) * hourHeight - 2);
        const colors = segment.goalId ? goalColors(segment.goalId) : null;
        const title = segmentTitle(segment);
        const duration = segmentDurationLabel(segment);
        const style: CSSProperties = { top, height };
        if (colors && (segment.kind === 'taskWork' || segment.kind === 'blockWork')) {
          style.borderColor = colors.lineColor;
          style.backgroundColor = colors.eventColor;
          style.color = colors.textColor;
        }
        const kindClass =
          segment.kind === 'taskWork' || segment.kind === 'blockWork'
            ? 'border-border'
            : segment.kind === 'distraction'
              ? 'border-warning-strong/50 bg-warning-surface text-warning-text'
              : segment.kind === 'private'
                ? 'border-border bg-surface-2 text-muted-foreground'
                : segment.kind === 'filled'
                  ? 'border-success-strong/40 bg-success-surface text-success-text'
                  : segment.kind === 'idle'
                    ? 'border-dashed border-border-strong bg-surface-2 text-muted-foreground'
                    : segment.kind === 'notTracked'
                      ? 'border-dashed border-border-subtle bg-transparent text-muted-foreground'
                      : 'border-border bg-card text-foreground';
        return (
          <div
            key={segment.id}
            data-testid="reality-segment"
            data-reality-kind={segment.kind}
            data-segment-start={segment.startedAtMs}
            aria-label={`Reality segment: ${title}, ${format(new Date(segment.startedAtMs), 'h:mm a')} to ${format(
              new Date(segment.endedAtMs),
              'h:mm a',
            )}, ${duration}`}
            title={`${title} · ${format(new Date(segment.startedAtMs), 'h:mm a')}–${format(new Date(segment.endedAtMs), 'h:mm a')}`}
            className={cn(
              'pointer-events-auto absolute inset-x-2 overflow-hidden rounded-lg border px-2 py-0.5 text-caption shadow-sm',
              kindClass,
            )}
            style={style}
          >
            <div className="flex items-center gap-1">
              {segment.kind === 'private' ? <Lock className="size-3 shrink-0" aria-hidden="true" /> : null}
              <span className="min-w-0 flex-1 truncate font-medium">{title}</span>
              <span className="shrink-0 text-micro tabular-nums opacity-70">{duration}</span>
            </div>
            {segment.kind === 'filled' ? (
              <span className="text-micro font-medium uppercase opacity-70">Filled in</span>
            ) : null}
            {segment.kind === 'idle' ? (
              <button
                type="button"
                onClick={(event) => {
                  event.stopPropagation();
                  openFillIdle({ startedAtMs: segment.startedAtMs, endedAtMs: segment.endedAtMs });
                }}
                className="pointer-events-auto text-caption font-medium underline decoration-dotted underline-offset-2 hover:opacity-80"
              >
                Fill in idle time
              </button>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
