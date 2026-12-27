import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Target } from 'lucide-react';
import { toast } from 'sonner';
import {
  clearTopThing,
  completeTopThing,
  setTopThing,
  toDateKey,
  type TaskId,
} from '@superfocus/core';
import { useLocalStore } from '../../data/LocalStoreContext';
import {
  useBlockingState,
  useTasks,
  useToolkitSettings,
  useTopThingDays,
  useTopThingSettings,
} from '../../data/queries';
import { TopThingDoneDialog } from '../top-thing/TopThingDoneDialog';

export function TopThingCard() {
  const store = useLocalStore();
  const queryClient = useQueryClient();
  const toolkit = useToolkitSettings().data;
  const settings = useTopThingSettings().data;
  const days = useTopThingDays().data ?? [];
  const tasks = useTasks().data ?? [];
  const blockingState = useBlockingState().data;
  const [selectedTaskId, setSelectedTaskId] = useState('');
  const [lockUntilDone, setLockUntilDone] = useState(true);
  const [dialogOpen, setDialogOpen] = useState(false);

  if (!toolkit?.extensions.topThing || !settings) return null;

  const todayKey = toDateKey(new Date());
  const today = days.find((day) => day.date === todayKey) ?? null;
  const task = today ? tasks.find((item) => item.id === today.taskId) ?? null : null;
  const lockedNow = blockingState?.activeWindows.some((window) => window.kind === 'top-thing') ?? false;
  const openTasks = tasks
    .filter((item) => item.completedAt === null && !item.isHabit)
    .sort((a, b) => a.order - b.order || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));

  const refresh = async () => {
    await queryClient.invalidateQueries();
  };

  const setTop = async () => {
    if (!selectedTaskId) return;
    const now = new Date();
    const day = await setTopThing(store, { date: todayKey, taskId: selectedTaskId as TaskId, now });
    if (!lockUntilDone) {
      await store.topThingDays.save({ ...day, lockOff: true, updatedAt: now.toISOString() });
    }
    setSelectedTaskId('');
    await refresh();
    toast('Top Thing set');
  };

  const removeTop = async () => {
    await clearTopThing(store, todayKey);
    await refresh();
    toast('Removed as top thing');
  };

  const markDone = async (input: { note: string; keepTaskOpen: boolean }) => {
    const result = await completeTopThing(store, {
      date: todayKey,
      doneNote: input.note,
      keepTaskOpen: input.keepTaskOpen,
      now: new Date(),
    });
    setDialogOpen(false);
    await refresh();
    toast(result.journalEntry ? 'Saved to your Journal too' : 'Top Thing done');
  };

  const stateCopy = today
    ? today.state === 'done'
      ? 'Done for today'
      : today.lockOff
        ? 'Not locking distractions'
        : lockedNow
          ? 'Locking distractions until it’s done'
          : 'Lock distractions until it’s done'
    : null;

  return (
    <section aria-label="Top Thing" className="flex flex-col gap-3 rounded-xl border border-border bg-surface-1 p-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-1.5 text-body font-semibold text-foreground">
          <Target className="size-4" aria-hidden="true" />
          Top Thing
        </h2>
        {lockedNow ? (
          <span className="rounded-full bg-primary px-2 py-0.5 text-caption font-medium text-primary-foreground">
            Locking distractions
          </span>
        ) : null}
      </div>

      {today && task ? (
        <div className="flex flex-col gap-2">
          <div>
            <p className="text-body font-medium text-foreground">{task.title}</p>
            <p className="text-caption text-muted-foreground">{stateCopy}</p>
          </div>
          {today.doneNote ? (
            <p className="rounded-lg border border-border-subtle bg-card px-3 py-2 text-caption text-foreground">
              {today.doneNote}
            </p>
          ) : null}
          {today.state === 'planned' ? (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setDialogOpen(true)}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-primary px-3 text-caption font-medium text-primary-foreground hover:bg-primary-hover"
              >
                Mark done
              </button>
              <button
                type="button"
                onClick={() => void removeTop()}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-card px-3 text-caption font-medium text-foreground hover:bg-hover"
              >
                Remove as top thing
              </button>
            </div>
          ) : null}
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <div>
            <p className="text-body text-foreground">No top thing yet</p>
            <p className="text-caption text-muted-foreground">
              Right-click a block or task to set it as the top thing, or pick one here.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Top Thing task"
              value={selectedTaskId}
              onChange={(event) => setSelectedTaskId(event.target.value)}
              className="h-8 min-w-0 flex-1 rounded-lg border border-border bg-card px-2 text-caption text-foreground outline-none focus-visible:border-focus"
            >
              <option value="">Choose a task…</option>
              {openTasks.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.title}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={!selectedTaskId}
              onClick={() => void setTop()}
              className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-primary px-3 text-caption font-medium text-primary-foreground hover:bg-primary-hover disabled:opacity-40"
            >
              Set as top thing
            </button>
          </div>
          <label className="flex items-center gap-2 text-caption text-foreground">
            <input
              type="checkbox"
              checked={lockUntilDone}
              onChange={(event) => setLockUntilDone(event.target.checked)}
              className="size-3.5 accent-[var(--primary)]"
            />
            Lock distractions until it&apos;s done
          </label>
        </div>
      )}

      <TopThingDoneDialog
        open={dialogOpen}
        taskTitle={task?.title ?? ''}
        doneNoteRequired={settings.doneNote}
        onClose={() => setDialogOpen(false)}
        onDone={markDone}
      />
    </section>
  );
}
