import { useEffect, useRef, useState } from 'react';
import { Sparkles, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import {
  applyBraindump,
  parseBraindump,
  toDateKey,
  type BraindumpDraft,
  type DateKey,
  type GoalId,
  type Task,
} from '@superfocus/core';
import { useLocalStore } from '../../data/LocalStoreContext';
import { useAppSettings, useGoals } from '../../data/queries';
import { cn } from '../../lib/cn';

export interface BraindumpPanelProps {
  onCreated?: (tasks: Task[]) => void;
  onClose?: () => void;
}

type Phase = 'idle' | 'reading' | 'ready';

export function BraindumpPanel({ onCreated, onClose }: BraindumpPanelProps) {
  const store = useLocalStore();
  const goals = useGoals().data ?? [];
  const appSettings = useAppSettings().data;
  const [text, setText] = useState('');
  const [phase, setPhase] = useState<Phase>('idle');
  const [drafts, setDrafts] = useState<BraindumpDraft[]>([]);
  const [skippedLines, setSkippedLines] = useState(0);
  const [saving, setSaving] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const turnIntoTasks = () => {
    if (!text.trim() || phase === 'reading') return;
    setPhase('reading');
    const parsed = parseBraindump(text, {
      goals,
      todayKey: toDateKey(new Date()),
      autoAssignGoals: appSettings?.time.autoAssignGoals ?? true,
    });
    timerRef.current = setTimeout(() => {
      setDrafts(parsed.drafts);
      setSkippedLines(parsed.skippedLines);
      setPhase('ready');
    }, 120);
  };

  const updateDraft = (key: string, patch: Partial<BraindumpDraft>) => {
    setDrafts((current) => current.map((draft) => (draft.key === key ? { ...draft, ...patch } : draft)));
  };

  const removeDraft = (key: string) => {
    setDrafts((current) => current.filter((draft) => draft.key !== key));
  };

  const addTasks = async () => {
    const ready = drafts.filter((draft) => draft.title.trim().length > 0);
    if (ready.length === 0 || saving) return;
    setSaving(true);
    try {
      const created = await applyBraindump(store, ready);
      toast(`Added ${created.length} ${created.length === 1 ? 'task' : 'tasks'} from your brain dump`);
      setText('');
      setDrafts([]);
      setSkippedLines(0);
      setPhase('idle');
      onCreated?.(created);
    } catch {
      toast("Couldn't add those tasks.");
    } finally {
      setSaving(false);
    }
  };

  const goalOptions = goals.filter((goal) => !goal.archived);

  return (
    <section aria-label="Brain dump" data-tour="braindump" className="rounded-xl border border-border bg-card p-4 shadow-sm">
      <div className="mb-2 flex items-start justify-between gap-2">
        <div>
          <h2 className="flex items-center gap-1.5 text-body font-semibold text-foreground">
            <Sparkles className="size-4 text-coach" aria-hidden="true" />
            Brain dump
          </h2>
          <p className="text-caption text-muted-foreground">Say what&apos;s on your plate. Your coach turns it into tasks.</p>
        </div>
        {onClose ? (
          <button
            type="button"
            onClick={onClose}
            className="rounded-full px-2.5 py-1 text-caption font-medium text-muted-foreground transition-colors hover:bg-hover hover:text-foreground"
          >
            Close
          </button>
        ) : null}
      </div>
      <textarea
        aria-label="Brain dump text"
        value={text}
        rows={4}
        placeholder="e.g. Backtest PMT strategy v4 for 90 min by friday, email Sam about the invoice tomorrow"
        onChange={(event) => {
          setText(event.target.value);
          if (phase === 'ready') setPhase('idle');
        }}
        className="w-full resize-y rounded-lg border border-border bg-card px-3 py-2 text-body text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-focus"
      />
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={!text.trim() || phase === 'reading'}
          onClick={turnIntoTasks}
          className="inline-flex h-8 items-center gap-1.5 rounded-full bg-primary px-3.5 text-body font-medium text-primary-foreground transition-colors hover:bg-primary-hover disabled:pointer-events-none disabled:opacity-40"
        >
          {phase === 'reading' ? 'Reading your dump…' : 'Turn into tasks'}
        </button>
        {phase === 'ready' && drafts.length === 0 ? (
          <span className="text-caption text-muted-foreground">No tasks found.</span>
        ) : null}
        {phase === 'ready' && drafts.length > 0 && skippedLines > 0 ? (
          <span className="text-caption text-muted-foreground">Some tasks may be missing.</span>
        ) : null}
      </div>
      {phase === 'ready' && drafts.length > 0 ? (
        <div className="mt-3 flex flex-col gap-2">
          <ul className="flex flex-col gap-2" aria-label="Brain dump drafts">
            {drafts.map((draft) => (
              <li key={draft.key} className="rounded-lg border border-border-subtle bg-surface-1 p-2.5">
                <div className="flex items-center gap-2">
                  <input
                    aria-label="Draft task title"
                    value={draft.title}
                    onChange={(event) => updateDraft(draft.key, { title: event.target.value })}
                    className="h-8 min-w-0 flex-1 rounded-lg border border-border bg-card px-2 text-body text-foreground outline-none focus-visible:border-focus"
                  />
                  <button
                    type="button"
                    aria-label={`Remove draft ${draft.title}`}
                    onClick={() => removeDraft(draft.key)}
                    className="flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-hover hover:text-foreground"
                  >
                    <Trash2 className="size-3.5" aria-hidden="true" />
                  </button>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <select
                    aria-label="Draft goal"
                    value={draft.goalId ?? ''}
                    onChange={(event) => {
                      const goalId = (event.target.value || null) as GoalId | null;
                      const goal = goalOptions.find((item) => item.id === goalId);
                      updateDraft(draft.key, { goalId, goalName: goal?.name ?? null });
                    }}
                    className="h-7 max-w-[180px] rounded-lg border border-border bg-card px-2 text-caption text-foreground outline-none focus-visible:border-focus"
                  >
                    <option value="">No goal</option>
                    {goalOptions.map((goal) => (
                      <option key={goal.id} value={goal.id}>
                        {goal.name}
                      </option>
                    ))}
                  </select>
                  <label className="flex items-center gap-1 text-caption text-muted-foreground">
                    Est.
                    <input
                      type="number"
                      min={5}
                      step={5}
                      aria-label="Draft estimate"
                      value={draft.estimatedMinutes ?? ''}
                      onChange={(event) =>
                        updateDraft(draft.key, {
                          estimatedMinutes: event.target.value ? Number(event.target.value) : null,
                        })
                      }
                      className="h-7 w-16 rounded-lg border border-border bg-card px-2 text-caption text-foreground outline-none focus-visible:border-focus"
                    />
                    min
                  </label>
                  <label className="flex items-center gap-1 text-caption text-muted-foreground">
                    Due
                    <input
                      type="date"
                      aria-label="Draft deadline"
                      value={draft.deadline ?? ''}
                      onChange={(event) =>
                        updateDraft(draft.key, { deadline: (event.target.value || null) as DateKey | null })
                      }
                      className="h-7 rounded-lg border border-border bg-card px-2 text-caption text-foreground outline-none focus-visible:border-focus"
                    />
                  </label>
                </div>
              </li>
            ))}
          </ul>
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              disabled={saving || drafts.every((draft) => !draft.title.trim())}
              onClick={() => void addTasks()}
              className={cn(
                'inline-flex h-8 items-center rounded-full bg-primary px-4 text-body font-medium text-primary-foreground transition-colors hover:bg-primary-hover disabled:pointer-events-none disabled:opacity-40',
              )}
            >
              Add {drafts.filter((draft) => draft.title.trim()).length}{' '}
              {drafts.filter((draft) => draft.title.trim()).length === 1 ? 'task' : 'tasks'}
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
