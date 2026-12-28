import { useEffect, useState } from 'react';
import { Check, Play, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import {
  addDays,
  canCompleteTask,
  dateKeyOfTimestamp,
  defaultCalendarSettings,
  expandBlocks,
  timestampFor,
  type Block,
  type BlockType,
  type DateKey,
} from '@superfocus/core';
import { useBlocks, useCalendarSettings, useDeleteBlock, useGoals, useSaveBlock, useSaveTask, useTasks } from '../data/queries';
import { useFocus } from '../focus/FocusContext';
import { setBlockOccurrenceCompleted, setTaskCompleted } from '../lib/blockActions';
import { cn } from '../lib/cn';
import { formatClockTime } from './ui';
import { haptic } from './native';

const BLOCK_TYPES: readonly { value: BlockType; label: string }[] = [
  { value: 'task', label: 'Task' },
  { value: 'event', label: 'Event' },
  { value: 'protected', label: 'Protected' },
];

function minutesToInput(minutes: number): string {
  const clamped = Math.max(0, Math.min(1439, Math.round(minutes)));
  return `${String(Math.floor(clamped / 60)).padStart(2, '0')}:${String(clamped % 60).padStart(2, '0')}`;
}

function inputToMinutes(value: string): number | null {
  const [hours, mins] = value.split(':').map(Number);
  if (hours === undefined || mins === undefined || !Number.isFinite(hours) || !Number.isFinite(mins)) return null;
  return hours * 60 + mins;
}

export interface MobileBlockDetailProps {
  blockId: string;
  occurrenceDate: DateKey | null;
  onClose: () => void;
  onStartFocus: () => void;
  onOpenTask: (taskId: string) => void;
}

export function MobileBlockDetail({ blockId, occurrenceDate, onClose, onStartFocus, onOpenTask }: MobileBlockDetailProps) {
  const blocks = useBlocks().data ?? [];
  const tasks = useTasks().data ?? [];
  const goals = useGoals().data ?? [];
  const settings = useCalendarSettings().data ?? defaultCalendarSettings;
  const saveBlock = useSaveBlock();
  const saveTask = useSaveTask();
  const deleteBlock = useDeleteBlock();
  const { snapshot, command } = useFocus();
  const block = blocks.find((item) => item.id === blockId) ?? null;
  const date = occurrenceDate ?? (block ? dateKeyOfTimestamp(block.startTime) : null);
  const occurrence =
    block && date
      ? (expandBlocks([block], date, date).find((item) => item.block.id === block.id) ?? null)
      : null;
  const [title, setTitle] = useState(block?.title ?? '');
  const [notes, setNotes] = useState(block?.notes ?? '');
  const clock24 = settings.timeFormat === '24h';

  useEffect(() => {
    setTitle(block?.title ?? '');
    setNotes(block?.notes ?? '');
  }, [block?.id, block?.title, block?.notes]);

  if (!block || !occurrence || !date) {
    return (
      <div className="p-4">
        <p className="text-body text-muted-foreground">That block is no longer on the calendar.</p>
        <button type="button" onClick={onClose} className="mt-3 h-9 rounded-full bg-primary px-4 text-body text-primary-foreground">
          Close
        </button>
      </div>
    );
  }

  const save = (changes: Partial<Block>) => saveBlock.mutate({ ...block, ...changes });

  const commitTitle = () => {
    const next = title.trim();
    if (!next) {
      setTitle(block.title);
      return;
    }
    if (next !== block.title) save({ title: next });
  };

  const applyTime = (startMinutes: number, endMinutes: number) => {
    const start = Math.max(0, Math.min(1439, startMinutes));
    let end = Math.max(0, Math.min(1440, endMinutes));
    if (end <= start) end = Math.min(1440, start + 15);
    const baseDate = block.recurrence ? dateKeyOfTimestamp(block.startTime) : date;
    save({ startTime: timestampFor(baseDate, start), endTime: timestampFor(baseDate, end) });
  };

  const toggleAllDay = (checked: boolean) => {
    if (checked) {
      save({ isAllDay: true, startTime: timestampFor(date, 0), endTime: timestampFor(addDays(date, 1), 0) });
    } else {
      save({ isAllDay: false, startTime: timestampFor(date, 9 * 60), endTime: timestampFor(date, 10 * 60) });
    }
  };

  const toggleCompleted = async (checked: boolean) => {
    const updated = await setBlockOccurrenceCompleted(block, date, checked, saveBlock);
    haptic();
    if (block.taskId) {
      const task = tasks.find((item) => item.id === block.taskId);
      if (task && canCompleteTask(task)) await setTaskCompleted(task, checked, saveTask, date);
    }
    if (updated.id !== block.id) {
      onClose();
    }
  };

  const startFocus = async () => {
    if (snapshot.status !== 'idle') {
      onStartFocus();
      return;
    }
    await command({ type: 'startBlock', blockId: block.id, occurrenceDate: date });
    onStartFocus();
  };

  const remove = async () => {
    if (block.recurrence) {
      save({ recurrenceExceptions: [...new Set([...block.recurrenceExceptions, date])] });
      toast('Removed this occurrence.');
    } else {
      await deleteBlock.mutateAsync(block.id);
      toast('Deleted block.');
    }
    onClose();
  };

  return (
    <div className="flex flex-col gap-3 p-4 pb-6">
      <input
        aria-label="Block title"
        value={title}
        onChange={(event) => setTitle(event.target.value)}
        onBlur={commitTitle}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            event.currentTarget.blur();
          }
        }}
        className="h-10 w-full rounded-xl border border-border bg-card px-3 text-heading font-semibold text-foreground outline-none focus-visible:border-focus"
      />

      {!block.isAllDay && block.type !== 'protected' && !block.isCompleted ? (
        <button
          type="button"
          onClick={() => void startFocus()}
          className="inline-flex h-14 items-center justify-center gap-2 rounded-full bg-primary text-body font-medium text-primary-foreground"
        >
          <Play className="size-4" aria-hidden="true" />
          {snapshot.status === 'idle' ? 'Start focus' : 'Open focus session'}
        </button>
      ) : null}

      <div className="grid grid-cols-3 gap-2" role="group" aria-label="Block type">
        {BLOCK_TYPES.map((type) => (
          <button
            key={type.value}
            type="button"
            aria-pressed={block.type === type.value}
            onClick={() => save({ type: type.value })}
            className={cn(
              'h-9 rounded-lg border text-caption font-medium',
              block.type === type.value
                ? 'border-primary bg-primary text-primary-foreground'
                : 'border-border bg-card text-foreground',
            )}
          >
            {type.label}
          </button>
        ))}
      </div>

      <label className="flex flex-col gap-1 text-caption text-muted-foreground">
        Goal
        <select
          aria-label="Block goal"
          value={block.goalId ?? ''}
          onChange={(event) => save({ goalId: event.target.value ? (event.target.value as Block['goalId']) : null })}
          className="h-10 w-full rounded-xl border border-border bg-card px-3 text-body text-foreground outline-none"
        >
          <option value="">No goal</option>
          {goals
            .filter((goal) => !goal.archived)
            .map((goal) => (
              <option key={goal.id} value={goal.id}>
                {goal.name}
              </option>
            ))}
        </select>
      </label>

      {block.isAllDay ? (
        <p className="text-caption text-muted-foreground">All-day · {date}</p>
      ) : (
        <div className="grid grid-cols-2 gap-2">
          <label className="flex flex-col gap-1 text-caption text-muted-foreground">
            Start
            <input
              type="time"
              aria-label="Start time"
              value={minutesToInput(occurrence.startMinutes)}
              onChange={(event) => {
                const minutes = inputToMinutes(event.target.value);
                if (minutes !== null) applyTime(minutes, occurrence.endMinutes);
              }}
              className="h-10 rounded-xl border border-border bg-card px-3 text-body text-foreground outline-none"
            />
          </label>
          <label className="flex flex-col gap-1 text-caption text-muted-foreground">
            End
            <input
              type="time"
              aria-label="End time"
              value={minutesToInput(occurrence.endMinutes)}
              onChange={(event) => {
                const minutes = inputToMinutes(event.target.value);
                if (minutes !== null) applyTime(occurrence.startMinutes, minutes);
              }}
              className="h-10 rounded-xl border border-border bg-card px-3 text-body text-foreground outline-none"
            />
          </label>
        </div>
      )}

      <p className="text-caption text-muted-foreground">
        {block.isAllDay
          ? 'All day'
          : `${formatClockTime(occurrence.startMinutes, clock24)} – ${formatClockTime(occurrence.endMinutes, clock24)}`}
        {block.recurrence ? ` · Repeats (${block.recurrence})` : ''}
      </p>

      <label className="flex flex-col gap-1 text-caption text-muted-foreground">
        Notes
        <textarea
          aria-label="Block notes"
          rows={3}
          value={notes}
          onChange={(event) => setNotes(event.target.value)}
          onBlur={() => {
            if (notes !== block.notes) save({ notes });
          }}
          placeholder="Add a note…"
          className="w-full resize-none rounded-xl border border-border bg-card px-3 py-2 text-body text-foreground outline-none placeholder:text-muted-foreground"
        />
      </label>

      <div className="flex items-center justify-between rounded-xl border border-border bg-surface-1 px-3 py-2">
        <span className="text-body text-foreground">Completed</span>
        <button
          type="button"
          role="switch"
          aria-label="Completed"
          aria-checked={block.isCompleted}
          onClick={() => void toggleCompleted(!block.isCompleted)}
          className="flex h-12 w-14 shrink-0 items-center justify-center"
        >
          <span
            className={cn(
              'flex h-7 w-12 items-center rounded-full p-0.5 transition-colors',
              block.isCompleted ? 'justify-end bg-success-strong' : 'justify-start bg-secondary',
            )}
          >
            <span className="flex size-6 items-center justify-center rounded-full bg-card text-foreground shadow-sm">
              {block.isCompleted ? <Check className="size-3.5" aria-hidden="true" /> : null}
            </span>
          </span>
        </button>
      </div>

      {!block.recurrence ? (
        <div className="flex items-center justify-between rounded-xl border border-border bg-surface-1 px-3 py-2">
          <span className="text-body text-foreground">All-day</span>
          <button
            type="button"
            role="switch"
            aria-label="All-day"
            aria-checked={block.isAllDay}
            onClick={() => toggleAllDay(!block.isAllDay)}
            className="flex h-12 w-14 shrink-0 items-center justify-center"
          >
            <span
              className={cn(
                'flex h-7 w-12 items-center rounded-full p-0.5 transition-colors',
                block.isAllDay ? 'justify-end bg-primary' : 'justify-start bg-secondary',
              )}
            >
              <span className="size-6 rounded-full bg-card shadow-sm" />
            </span>
          </button>
        </div>
      ) : null}

      {block.taskId ? (
        <button
          type="button"
          onClick={() => onOpenTask(block.taskId as string)}
          className="h-12 rounded-full border border-border bg-card text-body font-medium text-foreground"
        >
          Open task
        </button>
      ) : null}

      <button
        type="button"
        onClick={() => void remove()}
        className="inline-flex h-12 items-center justify-center gap-2 rounded-full bg-destructive-surface text-body font-medium text-destructive-text"
      >
        <Trash2 className="size-4" aria-hidden="true" />
        {block.recurrence ? 'Delete this occurrence' : 'Delete block'}
      </button>
    </div>
  );
}
