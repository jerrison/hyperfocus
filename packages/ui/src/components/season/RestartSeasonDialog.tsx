import { useRef, useState } from 'react';
import { sortGoals, type Goal, type GoalHandoffAction, type GoalHandoffEntry, type GoalId } from '@superfocus/core';
import { useGoals } from '../../data/queries';
import { cn } from '../../lib/cn';
import { resolveGoalColors } from '../../lib/goalColors';
import { Icon, goalIcon } from '../../lib/icons';
import { useUiStore } from '../../state/uiStore';
import { Modal } from '../ui/Modal';

const ACTIONS: readonly { value: GoalHandoffAction; label: string }[] = [
  { value: 'keep', label: 'Keep' },
  { value: 'retarget', label: 'New target' },
  { value: 'archive', label: 'Archive' },
];

export interface RestartSeasonDialogProps {
  onClose: () => void;
  onContinue: (input: { handoff: GoalHandoffEntry[]; keepCoachMemory: boolean }) => void | Promise<void>;
}

export function RestartSeasonDialog({ onClose, onContinue }: RestartSeasonDialogProps) {
  const goals = useGoals().data ?? [];
  const theme = useUiStore((state) => state.theme);
  const isDark = theme === 'dark';
  const [completedIds, setCompletedIds] = useState<Set<GoalId>>(new Set());
  const [actions, setActions] = useState<Map<GoalId, GoalHandoffAction>>(new Map());
  const [keepCoachMemory, setKeepCoachMemory] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);

  const seasonGoals = sortGoals(goals.filter((goal) => goal.kind === 'season' && !goal.archived));

  const toggleCompleted = (goalId: GoalId) => {
    setCompletedIds((current) => {
      const next = new Set(current);
      if (next.has(goalId)) next.delete(goalId);
      else next.add(goalId);
      return next;
    });
  };

  const setAction = (goalId: GoalId, action: GoalHandoffAction) => {
    setActions((current) => {
      const next = new Map(current);
      next.set(goalId, action);
      return next;
    });
  };

  const submit = async () => {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    try {
      const handoff: GoalHandoffEntry[] = seasonGoals.map((goal) => ({
        goalId: goal.id,
        completed: completedIds.has(goal.id),
        action: actions.get(goal.id) ?? 'keep',
      }));
      await onContinue({ handoff, keepCoachMemory });
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <Modal open onClose={onClose} label="Restart season" className="max-w-xl">
      <div className="flex flex-col gap-4">
        <div className="space-y-1.5">
          <h2 className="text-heading font-semibold">Restart season?</h2>
          <p className="text-body text-muted-foreground">
            This ends your current season and builds the next one on top of what you already have. You decide what comes
            with you.
          </p>
        </div>

        <div className="rounded-xl border border-border-subtle bg-surface-1 p-3">
          <p className="text-body font-medium text-foreground">Goals</p>
          <p className="mt-0.5 text-caption text-muted-foreground">
            Next, you&apos;ll keep, retarget or archive each goal. Archiving a goal also puts away its tasks, milestones
            and upcoming time.
          </p>
        </div>

        <div className="flex flex-col gap-2">
          {seasonGoals.length === 0 ? (
            <p className="text-caption text-muted-foreground">No season goals to carry over.</p>
          ) : (
            seasonGoals.map((goal: Goal) => {
              const colors = resolveGoalColors(goal.color, isDark);
              const completed = completedIds.has(goal.id);
              const action = actions.get(goal.id) ?? 'keep';
              return (
                <div
                  key={goal.id}
                  className="flex flex-col gap-2 rounded-xl border border-border-subtle bg-card p-2.5"
                >
                  <div className="flex items-center gap-2">
                    <span
                      className="flex size-6 shrink-0 items-center justify-center rounded-md"
                      style={{ backgroundColor: colors.eventColor, color: colors.textColor }}
                    >
                      <Icon icon={goalIcon(goal.icon)} size={14} />
                    </span>
                    <span className="min-w-0 flex-1 truncate text-body font-medium text-foreground">{goal.name}</span>
                    <button
                      type="button"
                      aria-label={`Completed this season: ${goal.name}`}
                      aria-pressed={completed}
                      onClick={() => toggleCompleted(goal.id)}
                      className={cn(
                        'h-7 shrink-0 rounded-full border px-2.5 text-caption font-medium transition-colors',
                        completed
                          ? 'border-success-strong bg-success-surface text-success-text'
                          : 'border-border bg-card text-muted-foreground hover:bg-hover',
                      )}
                    >
                      {completed ? 'Completed' : 'Not yet'}
                    </button>
                  </div>
                  <div role="group" aria-label={`Action for ${goal.name}`} className="grid grid-cols-3 gap-1">
                    {ACTIONS.map((option) => (
                      <button
                        key={option.value}
                        type="button"
                        aria-pressed={action === option.value}
                        onClick={() => setAction(goal.id, option.value)}
                        className={cn(
                          'h-7 rounded-md border text-caption transition-colors',
                          action === option.value
                            ? 'border-primary bg-primary font-medium text-primary-foreground'
                            : 'border-border bg-card text-foreground hover:bg-hover',
                        )}
                      >
                        {option.label}
                      </button>
                    ))}
                  </div>
                </div>
              );
            })
          )}
        </div>

        <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-border-subtle bg-surface-1 p-3">
          <input
            type="checkbox"
            aria-label="Coach keeps what it knows about you"
            checked={keepCoachMemory}
            onChange={(event) => setKeepCoachMemory(event.target.checked)}
            className="mt-0.5 size-4 shrink-0 accent-[var(--primary)]"
          />
          <span className="min-w-0 flex-1">
            <span className="block text-body font-medium text-foreground">Coach keeps what it knows about you</span>
            <span className="block text-caption text-muted-foreground">
              How you work, the people around you and your preferences. Turn off to have the coach start learning from
              scratch.
            </span>
          </span>
        </label>

        <div className="flex flex-wrap justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-9 items-center rounded-lg border border-border bg-card px-3 text-body text-foreground transition-colors hover:bg-hover"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={() => void submit()}
            className="inline-flex h-9 items-center rounded-lg bg-primary px-4 text-body font-medium text-primary-foreground transition-colors hover:bg-primary-hover disabled:pointer-events-none disabled:opacity-50"
          >
            Continue to season planning
          </button>
        </div>
      </div>
    </Modal>
  );
}
