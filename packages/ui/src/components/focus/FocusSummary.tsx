import { useState } from 'react';
import { Check, ThumbsDown, ThumbsUp, X } from 'lucide-react';
import {
  formatDurationMs,
  type DesktopCommand,
  type DesktopPlannedTask,
  type DesktopRemainingBlock,
  type DesktopSummary,
  type EnergyRating,
  type FocusQualityBreakdown,
  type Goal,
} from '@superfocus/core';
import { cn } from '../../lib/cn';
import { FocusQualityBreakdownRows } from '../calendar/FocusQualityBreakdown';
import { IconButton } from '../ui/IconButton';
import { FocusRing } from './FocusRing';

export interface FocusSummaryProps {
  summary: DesktopSummary;
  remainingBlocks: readonly DesktopRemainingBlock[];
  plannedTasks: readonly DesktopPlannedTask[];
  onCommand: (command: DesktopCommand) => void | Promise<void>;
  onClose: () => void;
  compact?: boolean;
  breakdown?: FocusQualityBreakdown | null;
  goals?: readonly Goal[];
  isDark?: boolean;
}

function formatBlockTime(ms: number): string {
  return new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

export function FocusSummary({
  summary,
  remainingBlocks,
  plannedTasks,
  onCommand,
  onClose,
  compact = false,
  breakdown = null,
  goals = [],
  isDark = false,
}: FocusSummaryProps) {
  const [taskFinished, setTaskFinished] = useState<boolean | null>(summary.taskFinished);
  const [energy, setEnergy] = useState<EnergyRating | null>(summary.energyRating);
  const [reflection, setReflection] = useState(summary.reflection ?? '');
  const [reflectionSaved, setReflectionSaved] = useState(false);
  const [assessment, setAssessment] = useState<'up' | 'down' | null>(summary.assessment?.rating ?? null);
  const [assessmentDone, setAssessmentDone] = useState(
    summary.assessment !== null && (summary.assessment.rating === 'up' || summary.assessment.feedback !== null),
  );
  const [feedback, setFeedback] = useState(summary.assessment?.feedback ?? '');
  const [feedbackOpen, setFeedbackOpen] = useState(
    summary.assessment?.rating === 'down' && summary.assessment.feedback === null,
  );

  const finishTask = (finished: boolean) => {
    setTaskFinished(finished);
    void onCommand({ type: 'setTaskFinished', sessionId: summary.sessionId, finished });
  };

  const toggleEnergy = (next: EnergyRating) => {
    setEnergy((current) => (current === next ? null : next));
    setReflectionSaved(false);
  };

  const submitReflection = () => {
    void onCommand({
      type: 'submitReflection',
      sessionId: summary.sessionId,
      energyRating: energy,
      reflection: reflection.trim() || null,
    });
    setReflectionSaved(true);
  };

  const rateUp = () => {
    setAssessment('up');
    setAssessmentDone(true);
    setFeedbackOpen(false);
    void onCommand({ type: 'submitAssessment', sessionId: summary.sessionId, rating: 'up', feedback: null });
  };

  const rateDown = () => {
    setAssessment('down');
    setAssessmentDone(false);
    setFeedbackOpen(true);
  };

  const submitFeedback = () => {
    const text = feedback.trim();
    if (!text) return;
    void onCommand({ type: 'submitAssessment', sessionId: summary.sessionId, rating: 'down', feedback: text });
    setAssessmentDone(true);
    setFeedbackOpen(false);
  };

  const assessmentText = assessmentDone
    ? assessment === 'down'
      ? "Thanks, we'll use this to assess your next session better."
      : 'Thanks for the feedback.'
    : 'Was your focus well assessed?';

  const hasNext = remainingBlocks.length > 0 || plannedTasks.length > 0;
  const totalMs = summary.focusedMs + summary.pausedMs;
  const focusedFraction = totalMs > 0 ? summary.focusedMs / totalMs : 1;

  return (
    <div className={cn('flex flex-col gap-4', compact && 'gap-3')} data-testid="focus-summary">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-caption font-medium text-muted-foreground">Session complete</p>
          <h2 className="text-heading-lg font-semibold tracking-tight text-foreground">Focus session complete</h2>
          {summary.label ? <p className="truncate text-body text-muted-foreground">{summary.label}</p> : null}
        </div>
        <IconButton label="Close" size="sm" onClick={onClose}>
          <X className="size-4" aria-hidden="true" />
        </IconButton>
      </div>

      <div className="flex items-center gap-4 rounded-xl border border-border-subtle bg-surface-2 p-3">
        <FocusRing progress={summary.quality / 100} size={64} stroke={5} label="Focus quality">
          <span className="text-body font-semibold tabular-nums text-foreground">{summary.quality}</span>
        </FocusRing>
        <div className="min-w-0 flex-1">
          <p className="text-caption font-medium text-muted-foreground">Focus quality</p>
          <p className="text-body font-medium text-foreground">{summary.qualityCopy}</p>
          <p className="text-caption text-muted-foreground">
            Focused {formatDurationMs(summary.focusedMs)}
            {summary.pausedMs > 0 ? ` · Paused ${formatDurationMs(summary.pausedMs)}` : ''}
          </p>
        </div>
      </div>

      <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-track" aria-hidden="true">
        <span className="h-full bg-success-strong" style={{ width: `${focusedFraction * 100}%` }} />
      </div>

      {breakdown && (breakdown.totalMinutes > 0 || breakdown.untrackedMinutes > 0) ? (
        <div
          className="flex flex-col gap-1.5 rounded-xl border border-border-subtle bg-surface-2 p-3"
          data-testid="session-focus-breakdown"
        >
          <p className="text-caption font-medium text-muted-foreground">Focus quality breakdown</p>
          <FocusQualityBreakdownRows breakdown={breakdown} goals={goals} isDark={isDark} />
        </div>
      ) : null}

      {summary.taskTitle && summary.finishable ? (
        <div className="flex flex-col gap-1.5">
          <p className="text-caption font-medium text-muted-foreground">Finished this task?</p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              aria-pressed={taskFinished === true}
              onClick={() => finishTask(true)}
              className={cn(
                'inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-caption font-medium transition-colors',
                taskFinished === true
                  ? 'border-success-strong bg-success-surface text-success-text'
                  : 'border-border bg-card text-foreground hover:bg-hover',
              )}
            >
              <Check className="size-3.5" aria-hidden="true" />
              Yes
            </button>
            <button
              type="button"
              aria-pressed={taskFinished === false}
              onClick={() => finishTask(false)}
              className={cn(
                'inline-flex h-8 items-center rounded-lg border px-3 text-caption font-medium transition-colors',
                taskFinished === false
                  ? 'border-border-strong bg-secondary text-foreground'
                  : 'border-border bg-card text-foreground hover:bg-hover',
              )}
            >
              Not yet
            </button>
          </div>
        </div>
      ) : null}

      <div className="flex flex-col gap-1.5">
        <p className="text-caption font-medium text-muted-foreground">How did it feel?</p>
        <div className="flex items-center gap-2">
          <button
            type="button"
            aria-pressed={energy === 'energizing'}
            onClick={() => toggleEnergy('energizing')}
            className={cn(
              'inline-flex h-8 items-center rounded-lg border px-3 text-caption font-medium transition-colors',
              energy === 'energizing'
                ? 'border-primary bg-primary/10 text-foreground'
                : 'border-border bg-card text-foreground hover:bg-hover',
            )}
          >
            Energizing
          </button>
          <button
            type="button"
            aria-pressed={energy === 'draining'}
            onClick={() => toggleEnergy('draining')}
            className={cn(
              'inline-flex h-8 items-center rounded-lg border px-3 text-caption font-medium transition-colors',
              energy === 'draining'
                ? 'border-primary bg-primary/10 text-foreground'
                : 'border-border bg-card text-foreground hover:bg-hover',
            )}
          >
            Draining
          </button>
        </div>
        <textarea
          aria-label="Reflection"
          value={reflection}
          onChange={(event) => {
            setReflection(event.target.value);
            setReflectionSaved(false);
          }}
          placeholder="Add a reflection…"
          className="min-h-16 w-full resize-y rounded-lg border border-border bg-card px-2.5 py-2 text-body text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-focus"
        />
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={submitReflection}
            disabled={reflectionSaved}
            className="inline-flex h-8 items-center rounded-lg bg-primary px-3 text-caption font-medium text-primary-foreground transition-colors hover:bg-primary-hover disabled:opacity-50"
          >
            Submit
          </button>
          {reflectionSaved ? <span className="text-caption text-muted-foreground">Reflection saved.</span> : null}
        </div>
      </div>

      <div className="flex flex-col gap-1.5">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            aria-label="Well assessed"
            aria-pressed={assessment === 'up'}
            disabled={assessmentDone && assessment === 'up'}
            onClick={rateUp}
            className={cn(
              'inline-flex size-7 items-center justify-center rounded-full transition-colors disabled:opacity-60',
              assessment === 'up' ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            <ThumbsUp className="size-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label="Poorly assessed"
            aria-pressed={assessment === 'down'}
            disabled={assessmentDone && assessment === 'down'}
            onClick={rateDown}
            className={cn(
              'inline-flex size-7 items-center justify-center rounded-full transition-colors disabled:opacity-60',
              assessment === 'down' ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            <ThumbsDown className="size-4" aria-hidden="true" />
          </button>
          <p className="text-caption text-muted-foreground">{assessmentText}</p>
        </div>
        {feedbackOpen && !assessmentDone ? (
          <div className="flex flex-col gap-1.5">
            <textarea
              aria-label="What did we get wrong?"
              value={feedback}
              onChange={(event) => setFeedback(event.target.value)}
              placeholder="What did we get wrong?"
              className="min-h-14 w-full resize-y rounded-lg border border-border bg-card px-2.5 py-2 text-body text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-focus"
            />
            <button
              type="button"
              onClick={submitFeedback}
              disabled={!feedback.trim()}
              className="inline-flex h-8 w-fit items-center rounded-lg bg-primary px-3 text-caption font-medium text-primary-foreground transition-colors hover:bg-primary-hover disabled:opacity-50"
            >
              Submit
            </button>
          </div>
        ) : null}
      </div>

      <div className="flex flex-col gap-1.5 border-t border-border-subtle pt-3">
        <p className="text-caption font-medium text-muted-foreground">Start next</p>
        {hasNext ? (
          <div className="flex max-h-48 flex-col gap-0.5 overflow-y-auto">
            {remainingBlocks.map((block) => (
              <button
                key={block.blockId}
                type="button"
                onClick={() =>
                  void onCommand({ type: 'startBlock', blockId: block.blockId, occurrenceDate: block.occurrenceDate })
                }
                className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-body text-foreground hover:bg-hover"
              >
                <span className="truncate">{block.taskTitle}</span>
                <span className="shrink-0 text-caption text-muted-foreground">
                  {formatBlockTime(block.startMs)} – {formatBlockTime(block.endMs)}
                </span>
              </button>
            ))}
            {plannedTasks.map((task) => (
              <button
                key={task.taskId}
                type="button"
                onClick={() => void onCommand({ type: 'startTask', taskId: task.taskId })}
                className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-body text-foreground hover:bg-hover"
              >
                <span className="truncate">{task.taskTitle}</span>
                <span className="shrink-0 text-caption text-muted-foreground">Planned</span>
              </button>
            ))}
          </div>
        ) : (
          <p className="text-caption text-muted-foreground">Nothing left scheduled today.</p>
        )}
      </div>
    </div>
  );
}
