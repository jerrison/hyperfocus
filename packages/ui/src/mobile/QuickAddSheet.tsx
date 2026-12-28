import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import {
  createJournalEntry,
  createTask,
  formatQuickTaskWhen,
  goalTasks,
  newBlockId,
  nextOrder,
  parseQuickTask,
  quickTaskDateKey,
  timestampFor,
  toDateKey,
  type Block,
  type DateKey,
} from '@superfocus/core';
import { useGoals, useSaveBlock, useSaveJournalEntry, useSaveTask, useTasks } from '../data/queries';
import { cn } from '../lib/cn';
import { haptic } from './native';
import { Sheet, formatDateChip, formatMinutesShort, useNow } from './ui';

type QuickMode = 'task' | 'block' | 'note';

export interface QuickAddSheetProps {
  open: boolean;
  onClose: () => void;
  defaultDate: DateKey;
  onOpenBraindump: () => void;
}

export function QuickAddSheet({ open, onClose, defaultDate, onOpenBraindump }: QuickAddSheetProps) {
  const now = useNow(60_000);
  const todayKey = toDateKey(now);
  const goals = useGoals().data ?? [];
  const tasks = useTasks().data ?? [];
  const saveTask = useSaveTask();
  const saveBlock = useSaveBlock();
  const saveEntry = useSaveJournalEntry();
  const [mode, setMode] = useState<QuickMode>('task');
  const [title, setTitle] = useState('');
  const [goalId, setGoalId] = useState('');
  const [planToday, setPlanToday] = useState(true);
  const [blockDate, setBlockDate] = useState(defaultDate);
  const [startTime, setStartTime] = useState('09:00');
  const [duration, setDuration] = useState(60);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setMode('task');
    setTitle('');
    setGoalId(goals.find((goal) => goal.kind === 'inbox')?.id ?? goals[0]?.id ?? '');
    setPlanToday(true);
    setBlockDate(defaultDate);
    setStartTime('09:00');
    setDuration(60);
    setNote('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, defaultDate]);

  const goalOptions = goals.filter((goal) => !goal.archived);
  const defaultGoalId = goalOptions.find((goal) => goal.kind === 'inbox')?.id ?? goalOptions[0]?.id ?? '';
  const defaultGoalName = goalOptions.find((goal) => goal.id === defaultGoalId)?.name ?? 'Inbox';
  const parserGoals = useMemo(() => goalOptions.map((goal) => ({ id: goal.id, name: goal.name })), [goalOptions]);
  const parsed = useMemo(() => parseQuickTask(title, { now, goals: parserGoals }), [title, now, parserGoals]);
  const parsedDateKey = quickTaskDateKey(parsed) as DateKey | null;
  const parsedIsDeadline = parsed.dateKind === 'deadline';
  const parsedGoalId = (parsed.goalId ?? defaultGoalId) as Block['goalId'];
  const parsedGoalName = parsed.goalTitle ?? defaultGoalName;
  const plannedFor: DateKey | null = parsedIsDeadline
    ? null
    : parsedDateKey
      ? parsedDateKey
      : planToday
        ? todayKey
        : null;
  const taskDeadline: DateKey | null = parsedIsDeadline ? parsedDateKey : null;
  const taskEstimate = parsed.durationMinutes;
  const parsedChips: string[] = [];
  if (title.trim()) {
    parsedChips.push(`Task: ${parsed.title}`);
    if (parsedIsDeadline && parsedDateKey) parsedChips.push(`Due ${formatDateChip(parsedDateKey, todayKey)}`);
    else {
      const when = formatQuickTaskWhen(parsed);
      if (when) parsedChips.push(when);
    }
    if (taskEstimate) parsedChips.push(formatMinutesShort(taskEstimate) || `${taskEstimate} min`);
    parsedChips.push(`Goal: ${parsedGoalName}`);
    if (plannedFor) parsedChips.push(plannedFor === todayKey ? 'In Stack today' : `Planned ${formatDateChip(plannedFor, todayKey)}`);
    else if (parsedIsDeadline) parsedChips.push('Deadline only');
    else parsedChips.push('Not in Stack');
  }

  const addTask = async () => {
    const trimmed = parsed.title.trim();
    if (!trimmed || saving) return;
    setSaving(true);
    try {
      const order = nextOrder(goalTasks(tasks, parsedGoalId as never));
      const plannedOrder =
        plannedFor === todayKey
          ? nextOrder(tasks.filter((task) => task.plannedFor === todayKey).map((task) => ({ order: task.plannedOrder ?? 0 })))
          : null;
      const task = createTask({
        title: trimmed,
        goalId: parsedGoalId,
        estimatedMinutes: taskEstimate,
        deadline: taskDeadline,
        plannedFor,
        plannedOrder,
        order,
        now,
      });
      await saveTask.mutateAsync(task);
      haptic();
      toast('Task added');
      onClose();
    } catch {
      toast("Couldn't add that task.");
    } finally {
      setSaving(false);
    }
  };

  const addBlock = async () => {
    const trimmed = title.trim();
    if (!trimmed || saving) return;
    setSaving(true);
    try {
      const [hours, minutes] = startTime.split(':').map(Number);
      const startMinutes = (hours ?? 9) * 60 + (minutes ?? 0);
      const block: Block = {
        id: newBlockId(),
        title: trimmed,
        notes: '',
        type: 'task',
        startTime: timestampFor(blockDate, startMinutes),
        endTime: timestampFor(blockDate, Math.min(1440, startMinutes + duration)),
        goalId: (goalId || null) as Block['goalId'],
        taskId: null,
        isCompleted: false,
        isAllDay: false,
        ritual: null,
        recurrence: null,
        recurrenceExceptions: [],
        excludedFromFocusScore: false,
        energyRating: null,
        reflection: null,
        source: 'local',
        externalId: null,
      };
      await saveBlock.mutateAsync(block);
      haptic();
      toast('Block added');
      onClose();
    } catch {
      toast("Couldn't add that block.");
    } finally {
      setSaving(false);
    }
  };

  const addNote = async () => {
    const trimmed = note.trim();
    if (!trimmed || saving) return;
    setSaving(true);
    try {
      const entry = createJournalEntry({ body: trimmed, date: todayKey, kind: 'note', format: 'plain', now });
      await saveEntry.mutateAsync(entry);
      haptic();
      toast('Journal note added');
      onClose();
    } catch {
      toast("Couldn't save that note.");
    } finally {
      setSaving(false);
    }
  };

  const dirty = mode === 'task' ? title.trim().length > 0 : mode === 'block' ? title.trim().length > 0 : note.trim().length > 0;

  return (
    <Sheet open={open} onClose={onClose} title="Quick add" testId="quick-add-sheet" dirty={dirty}>
      <div className="flex flex-col gap-3 p-4 pb-6">
        <div className="grid grid-cols-3 gap-2" role="group" aria-label="Quick add type">
          {(
            [
              { value: 'task', label: 'Task' },
              { value: 'block', label: 'Block' },
              { value: 'note', label: 'Journal note' },
            ] as const
          ).map((item) => (
            <button
              key={item.value}
              type="button"
              aria-pressed={mode === item.value}
              onClick={() => setMode(item.value)}
              className={cn(
                'h-12 rounded-full border text-caption font-medium',
                mode === item.value ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-card text-foreground',
              )}
            >
              {item.label}
            </button>
          ))}
        </div>

        {mode === 'task' ? (
          <>
            <input
              aria-label="Task title"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') void addTask();
              }}
              placeholder='Try "Write report Friday 2pm for 1h #Work"'
              className="h-12 rounded-xl border border-border bg-card px-3 text-body text-foreground outline-none"
            />
            {title.trim() ? (
              <div
                aria-label="Parsed task details"
                data-testid="parsed-task-chips"
                className="flex flex-wrap gap-2"
              >
                {parsedChips.map((chip, index) => (
                  <span
                    key={`${index}:${chip}`}
                    className="inline-flex min-h-8 items-center rounded-full border border-border bg-surface-2 px-3 text-caption font-medium text-foreground"
                  >
                    {chip}
                  </span>
                ))}
              </div>
            ) : (
              <p className="text-caption text-muted-foreground">
                Plain language works: “Write report Friday”, “Write report due Friday”, or “Write report Friday 2pm for 1h #Work”.
              </p>
            )}
            {!parsed.startTime ? (
              <button
                type="button"
                role="switch"
                aria-label="Add to today's Stack"
                aria-checked={planToday}
                onClick={() => setPlanToday((value) => !value)}
                className={cn(
                  'flex h-12 w-full items-center justify-between rounded-xl border px-3 text-caption font-medium',
                  planToday ? 'border-primary bg-selected text-foreground' : 'border-border bg-card text-muted-foreground',
                )}
              >
                In Stack today
                <span className={cn('size-4 rounded-full border', planToday ? 'border-primary bg-primary' : 'border-border-strong')} />
              </button>
            ) : null}
            <button
              type="button"
              disabled={!title.trim() || saving}
              onClick={() => void addTask()}
              className="h-14 rounded-full bg-primary text-body font-medium text-primary-foreground disabled:opacity-40"
            >
              Add task
            </button>
          </>
        ) : null}

        {mode === 'block' ? (
          <>
            <input
              aria-label="Block title"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder="Block title"
              className="h-12 rounded-xl border border-border bg-card px-3 text-body text-foreground outline-none"
            />
            <div className="grid grid-cols-2 gap-2">
              <label className="flex flex-col gap-1 text-caption text-muted-foreground">
                Date
                <input
                  type="date"
                  aria-label="Block date"
                  value={blockDate}
                  onChange={(event) => setBlockDate((event.target.value || defaultDate) as DateKey)}
                  className="h-12 rounded-xl border border-border bg-card px-3 text-body text-foreground"
                />
              </label>
              <label className="flex flex-col gap-1 text-caption text-muted-foreground">
                Start
                <input
                  type="time"
                  aria-label="Block start"
                  value={startTime}
                  onChange={(event) => setStartTime(event.target.value || '09:00')}
                  className="h-12 rounded-xl border border-border bg-card px-3 text-body text-foreground"
                />
              </label>
            </div>
            <div className="flex items-center gap-2">
              {[30, 60, 90, 120].map((minutes) => (
                <button
                  key={minutes}
                  type="button"
                  aria-pressed={duration === minutes}
                  onClick={() => setDuration(minutes)}
                  className={cn(
                    'h-12 flex-1 rounded-full border text-caption font-medium',
                    duration === minutes ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-card text-foreground',
                  )}
                >
                  {minutes}m
                </button>
              ))}
            </div>
            <label className="flex flex-col gap-1 text-caption text-muted-foreground">
              Goal
              <select
                aria-label="Block goal"
                value={goalId}
                onChange={(event) => setGoalId(event.target.value)}
                className="h-12 rounded-xl border border-border bg-card px-2 text-body text-foreground"
              >
                <option value="">No goal</option>
                {goalOptions.map((goal) => (
                  <option key={goal.id} value={goal.id}>
                    {goal.name}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              disabled={!title.trim() || saving}
              onClick={() => void addBlock()}
              className="h-14 rounded-full bg-primary text-body font-medium text-primary-foreground disabled:opacity-40"
            >
              Add block
            </button>
          </>
        ) : null}

        {mode === 'note' ? (
          <>
            <textarea
              aria-label="Journal note"
              value={note}
              rows={4}
              onChange={(event) => setNote(event.target.value)}
              placeholder="What happened, what you decided, how it felt…"
              className="w-full resize-none rounded-xl border border-border bg-card px-3 py-2.5 text-body text-foreground outline-none"
            />
            <button
              type="button"
              disabled={!note.trim() || saving}
              onClick={() => void addNote()}
              className="h-14 rounded-full bg-primary text-body font-medium text-primary-foreground disabled:opacity-40"
            >
              Save journal note
            </button>
          </>
        ) : null}

        <button
          type="button"
          onClick={() => {
            onClose();
            onOpenBraindump();
          }}
          className="h-12 rounded-full border border-border bg-card text-caption font-medium text-foreground"
        >
          Brain dump instead
        </button>
      </div>
    </Sheet>
  );
}
