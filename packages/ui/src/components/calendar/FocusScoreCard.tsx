import { computeFocusScore, type DateKey } from '@superfocus/core';
import { useBlocks, useTasks } from '../../data/queries';
import { ProgressBar } from '../ui/ProgressBar';

export function FocusScoreCard({ dateKey }: { dateKey: DateKey }) {
  const blocks = useBlocks().data ?? [];
  const tasks = useTasks().data ?? [];
  const score = computeFocusScore({ dateKey, blocks, tasks });
  const remaining = score.detail.totalBlocks - score.detail.completedBlocks;

  return (
    <section
      aria-label="Focus score"
      data-testid="focus-score-card"
      className="flex w-full flex-col gap-2 rounded-xl border border-border bg-card p-4"
    >
      <p className="text-heading-lg font-semibold tracking-tight tabular-nums text-foreground">{score.score}%</p>
      <ProgressBar fraction={score.fraction} />
      <div className="flex items-center justify-between text-caption text-muted-foreground">
        {score.detail.totalBlocks === 0 ? (
          <>
            <span>No tasks planned</span>
            <span>Add tasks to your day</span>
          </>
        ) : score.fraction >= 1 ? (
          <span>Day complete</span>
        ) : (
          <>
            <span>{score.detail.completedBlocks} tasks completed</span>
            <span>{remaining} remaining</span>
          </>
        )}
      </div>
    </section>
  );
}
