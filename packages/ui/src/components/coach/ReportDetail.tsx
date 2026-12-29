import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Check, Plus, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import {
  addReportActionItemAsTask,
  coachingLoopSourceFor,
  gradeReportWithTarget,
  reportKindLabel,
  toDateKey,
  type CoachReport,
} from '@superfocus/core';
import { useLocalStore } from '../../data/LocalStoreContext';
import { cn } from '../../lib/cn';
import { CoachingLoopDialog } from './CoachingLoopDialog';

function Section({ title, items, testId }: { title: string; items: readonly string[]; testId: string }) {
  if (items.length === 0) return null;
  return (
    <section aria-label={title} data-testid={testId} className="flex flex-col gap-1.5">
      <h3 className="text-caption font-semibold uppercase tracking-wide text-muted-foreground">{title}</h3>
      <ul className="flex flex-col gap-1.5">
        {items.map((item, index) => (
          <li key={`${title}-${index}`} className="rounded-lg border border-border-subtle bg-surface-1 px-3 py-2 text-body text-foreground">
            {item}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function ReportDetail({ report, onChanged }: { report: CoachReport; onChanged?: () => void }) {
  const store = useLocalStore();
  const queryClient = useQueryClient();
  const [busyItemId, setBusyItemId] = useState<string | null>(null);
  const [loopDialogOpen, setLoopDialogOpen] = useState(false);
  const loopSource = coachingLoopSourceFor(report.kind);

  const addActionItem = async (actionItemId: string) => {
    if (busyItemId) return;
    setBusyItemId(actionItemId);
    try {
      const result = await addReportActionItemAsTask(store, report.id, actionItemId, new Date());
      await queryClient.invalidateQueries();
      toast(`Added “${result.task.title}” to your tasks`);
      onChanged?.();
    } catch {
      toast("Couldn't add that action item.");
    } finally {
      setBusyItemId(null);
    }
  };

  return (
    <div className="flex flex-col gap-4" data-testid="report-detail">
      <div className="flex flex-wrap items-center gap-2 text-caption text-muted-foreground">
        <span className="rounded-full bg-secondary px-2 py-0.5 font-medium text-foreground">{reportKindLabel(report.kind)}</span>
        <span>{report.sourceLabel}</span>
        <span aria-hidden="true">·</span>
        <span>{toDateKey(new Date(report.occurredAt))}</span>
      </div>
      <p className="text-body text-foreground">{report.summary}</p>

      <Section title="What worked well" items={report.wentWell} testId="report-went-well" />
      <Section title="What didn't work so well" items={report.notWell} testId="report-not-well" />
      <Section title="Coach's recommendations" items={report.recommendations} testId="report-recommendations" />

      {report.actionItems.length > 0 ? (
        <section aria-label="Action items" data-testid="report-action-items" className="flex flex-col gap-1.5">
          <h3 className="text-caption font-semibold uppercase tracking-wide text-muted-foreground">Action items</h3>
          <ul className="flex flex-col gap-1.5">
            {report.actionItems.map((item) => (
              <li
                key={item.id}
                className="flex items-center gap-2 rounded-lg border border-border-subtle bg-surface-1 px-3 py-2"
              >
                <span className="min-w-0 flex-1 text-body text-foreground">{item.text}</span>
                {item.taskId ? (
                  <span className="inline-flex shrink-0 items-center gap-1 text-caption font-medium text-muted-foreground">
                    <Check className="size-3.5" aria-hidden="true" />
                    Added to tasks
                  </span>
                ) : (
                  <button
                    type="button"
                    disabled={busyItemId === item.id}
                    aria-label={`Add “${item.text}” as a task`}
                    onClick={() => void addActionItem(item.id)}
                    className="inline-flex h-7 shrink-0 items-center gap-1 rounded-full border border-border bg-card px-2.5 text-caption font-medium text-foreground transition-colors hover:bg-hover disabled:opacity-40"
                  >
                    <Plus className="size-3" aria-hidden="true" />
                    Add to tasks
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {report.targetGrades.length > 0 ? (
        <section aria-label="Coaching loops" data-testid="report-target-grades" className="flex flex-col gap-1.5">
          <h3 className="text-caption font-semibold uppercase tracking-wide text-muted-foreground">Coaching loops</h3>
          <ul className="flex flex-col gap-1.5">
            {report.targetGrades.map((grade) => (
              <li
                key={grade.targetId}
                className="flex items-start gap-2 rounded-lg border border-border-subtle bg-surface-1 px-3 py-2"
              >
                <span
                  className={cn(
                    'mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full text-caption font-semibold tabular-nums',
                    grade.score >= 4
                      ? 'bg-success-surface text-success-text'
                      : grade.score >= 3
                        ? 'bg-warning-surface text-warning-text'
                        : 'bg-destructive/10 text-destructive',
                  )}
                >
                  {grade.score}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-body font-medium text-foreground">{grade.label}</p>
                  <p className="text-caption text-muted-foreground">{grade.note}</p>
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {loopSource && report.targetGrades.length === 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-subtle bg-surface-1 px-3 py-2">
          <p className="text-caption text-muted-foreground">Want this kind of feedback on every report?</p>
          <button
            type="button"
            onClick={() => setLoopDialogOpen(true)}
            className="inline-flex h-7 shrink-0 items-center gap-1 rounded-full border border-border bg-card px-2.5 text-caption font-medium text-foreground transition-colors hover:bg-hover"
          >
            <Sparkles className="size-3" aria-hidden="true" />
            Make this my coaching loop
          </button>
        </div>
      ) : null}

      {report.why.length > 0 ? (
        <section aria-label="Why this read" className="flex flex-col gap-1">
          <h3 className="text-caption font-semibold uppercase tracking-wide text-muted-foreground">Why this read</h3>
          <ul className="flex list-disc flex-col gap-1 pl-5 text-caption text-muted-foreground">
            {report.why.map((line, index) => (
              <li key={`why-${index}`}>{line}</li>
            ))}
          </ul>
        </section>
      ) : null}
      <CoachingLoopDialog
        open={loopDialogOpen}
        onClose={() => setLoopDialogOpen(false)}
        defaultSource={loopSource}
        onCreated={async (target) => {
          const result = await gradeReportWithTarget(store, report.id, target.id, new Date());
          if (!result) throw new Error('Could not grade that report.');
          await queryClient.invalidateQueries();
          onChanged?.();
        }}
      />
    </div>
  );
}
