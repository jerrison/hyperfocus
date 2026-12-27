import { useEffect, useState } from 'react';
import { Cancel01Icon, Delete01Icon } from '@hugeicons/core-free-icons';
import { Play } from 'lucide-react';
import {
  addDays,
  dateKeyOfTimestamp,
  defaultCalendarSettings,
  timestampFor,
  type Block,
  type BlockOccurrence,
  type BlockType,
} from '@superfocus/core';
import { toast } from 'sonner';
import {
  useCalendarSettings,
  useDeleteBlock,
  useGoals,
  useSaveBlock,
  useSaveTask,
  useTasks,
} from '../../data/queries';
import { useFocus } from '../../focus/FocusContext';
import { setBlockOccurrenceCompleted } from '../../lib/blockActions';
import { formatTimeRange } from '../../lib/calendar';
import { Icon } from '../../lib/icons';
import { useUiStore } from '../../state/uiStore';
import { IconButton } from '../ui/IconButton';
import { ToggleRow } from '../ui/ToggleRow';

const BLOCK_TYPES: readonly { value: BlockType; label: string }[] = [
  { value: 'task', label: 'Task' },
  { value: 'event', label: 'Event' },
  { value: 'protected', label: 'Protected' },
];

function minutesToInput(minutes: number): string {
  const clamped = Math.max(0, Math.min(1439, Math.round(minutes)));
  const hours = Math.floor(clamped / 60);
  const mins = clamped % 60;
  return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}`;
}

function inputToMinutes(value: string): number | null {
  const [hours, mins] = value.split(':').map(Number);
  if (hours === undefined || mins === undefined || !Number.isFinite(hours) || !Number.isFinite(mins)) return null;
  return hours * 60 + mins;
}

export function BlockDetail({ block, occurrence }: { block: Block; occurrence: BlockOccurrence }) {
  const goals = useGoals().data ?? [];
  const tasks = useTasks().data ?? [];
  const settings = useCalendarSettings().data ?? defaultCalendarSettings;
  const saveBlock = useSaveBlock();
  const saveTask = useSaveTask();
  const deleteBlock = useDeleteBlock();
  const clearSelection = useUiStore((state) => state.clearSelection);
  const selectBlock = useUiStore((state) => state.selectBlock);
  const { snapshot, command } = useFocus();
  const clock24 = settings.timeFormat === '24h';

  const [title, setTitle] = useState(block.title);
  const [notes, setNotes] = useState(block.notes);

  useEffect(() => {
    setTitle(block.title);
    setNotes(block.notes);
  }, [block.id, block.title, block.notes]);

  const save = (changes: Partial<Block>) => {
    saveBlock.mutate({ ...block, ...changes });
  };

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
    const baseDate = block.recurrence ? dateKeyOfTimestamp(block.startTime) : occurrence.dateKey;
    save({
      startTime: timestampFor(baseDate, start),
      endTime: timestampFor(baseDate, end),
    });
  };

  const toggleAllDay = (checked: boolean) => {
    if (checked) {
      save({
        isAllDay: true,
        startTime: timestampFor(occurrence.dateKey, 0),
        endTime: timestampFor(addDays(occurrence.dateKey, 1), 0),
      });
    } else {
      save({
        isAllDay: false,
        startTime: timestampFor(occurrence.dateKey, 9 * 60),
        endTime: timestampFor(occurrence.dateKey, 10 * 60),
      });
    }
  };

  const deleteOccurrence = () => {
    save({ recurrenceExceptions: [...new Set([...block.recurrenceExceptions, occurrence.dateKey])] });
    clearSelection();
    toast('Removed this occurrence.');
  };

  const deleteSeries = () => {
    deleteBlock.mutate(block.id);
    clearSelection();
    toast('Deleted block.');
  };

  return (
    <section
      aria-label="Block detail"
      className="flex w-full flex-col gap-3 rounded-xl border border-border bg-card p-4"
    >
      <div className="flex items-center justify-between gap-2">
        <p className="text-caption font-medium text-muted-foreground">Block detail</p>
        <IconButton label="Close block detail" size="sm" onClick={clearSelection}>
          <Icon icon={Cancel01Icon} size={14} />
        </IconButton>
      </div>

      <input
        aria-label="Block title"
        value={title}
        onChange={(event) => setTitle(event.target.value)}
        onBlur={commitTitle}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            event.currentTarget.blur();
          } else if (event.key === 'Escape') {
            event.preventDefault();
            setTitle(block.title);
            event.currentTarget.blur();
          }
        }}
        className="h-8 w-full rounded-lg border border-border bg-card px-2.5 text-body font-medium text-foreground outline-none focus-visible:border-focus"
      />

      {!block.isAllDay && block.type !== 'protected' && !block.isCompleted ? (
        <button
          type="button"
          disabled={snapshot.status !== 'idle'}
          onClick={() => void command({ type: 'startBlock', blockId: block.id, occurrenceDate: occurrence.dateKey })}
          className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-border bg-card text-caption font-medium text-foreground transition-colors hover:bg-hover disabled:opacity-50"
        >
          <Play className="size-3.5" aria-hidden="true" />
          {snapshot.status === 'idle' ? 'Start focus' : 'Focus in progress'}
        </button>
      ) : null}

      <div className="grid grid-cols-3 gap-1" role="group" aria-label="Block type">
        {BLOCK_TYPES.map((type) => (
          <button
            key={type.value}
            type="button"
            aria-pressed={block.type === type.value}
            onClick={() => save({ type: type.value })}
            className={
              block.type === type.value
                ? 'h-7 rounded-md border border-primary bg-primary text-caption font-medium text-primary-foreground'
                : 'h-7 rounded-md border border-border bg-card text-caption text-foreground transition-colors hover:bg-hover'
            }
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
          className="h-8 w-full rounded-lg border border-border bg-card px-2 text-body text-foreground outline-none focus-visible:border-focus"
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
        <p className="text-caption text-muted-foreground">All-day · {occurrence.dateKey}</p>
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
              className="h-8 rounded-lg border border-border bg-card px-2 text-body text-foreground outline-none focus-visible:border-focus"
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
              className="h-8 rounded-lg border border-border bg-card px-2 text-body text-foreground outline-none focus-visible:border-focus"
            />
          </label>
        </div>
      )}

      <p className="text-caption text-muted-foreground">
        {block.isAllDay ? 'All day' : formatTimeRange(occurrence.startMinutes, occurrence.endMinutes, clock24)}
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
          className="w-full resize-none rounded-lg border border-border bg-card px-2.5 py-2 text-body text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-focus"
        />
      </label>

      <div className="flex flex-col gap-0.5">
        <ToggleRow
          label="Completed"
          checked={block.isCompleted}
          onCheckedChange={(checked) => {
            void setBlockOccurrenceCompleted(block, occurrence.dateKey, checked, saveBlock).then((updated) => {
              if (updated.id !== block.id) selectBlock(updated.id, occurrence.dateKey);
              if (block.taskId) {
                const task = tasks.find((item) => item.id === block.taskId);
                if (task) saveTask.mutate({ ...task, completedAt: checked ? new Date().toISOString() : null });
              }
            });
          }}
        />
        {block.recurrence ? null : (
          <ToggleRow label="All-day" checked={block.isAllDay} onCheckedChange={toggleAllDay} />
        )}
      </div>

      <div className="flex flex-col gap-1.5">
        {block.recurrence ? (
          <button
            type="button"
            onClick={deleteOccurrence}
            className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-border bg-card text-caption font-medium text-foreground transition-colors hover:bg-hover"
          >
            <Icon icon={Delete01Icon} size={14} />
            Delete this occurrence
          </button>
        ) : null}
        <button
          type="button"
          onClick={deleteSeries}
          className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg bg-destructive-surface text-caption font-medium text-destructive-text transition-colors hover:bg-destructive-surface-hover"
        >
          <Icon icon={Delete01Icon} size={14} />
          {block.recurrence ? 'Delete series' : 'Delete block'}
        </button>
      </div>
    </section>
  );
}
