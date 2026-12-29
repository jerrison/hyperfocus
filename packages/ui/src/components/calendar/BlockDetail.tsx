import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { Cancel01Icon, Delete01Icon } from '@hugeicons/core-free-icons';
import { Play } from 'lucide-react';
import {
  applyBlockDelete,
  defaultCalendarSettings,
  mergeBlockMutations,
  startSync,
  timestampFor,
  type Block,
  type BlockId,
  type BlockOccurrence,
  type BlockType,
  type RecurrenceScope,
} from '@superfocus/core';
import { toast } from 'sonner';
import { useLocalStore } from '../../data/LocalStoreContext';
import { useCalendarSettings, useGoals, useTasks } from '../../data/queries';
import { useFocus } from '../../focus/FocusContext';
import { formatTimeRange } from '../../lib/calendar';
import { Icon } from '../../lib/icons';
import { useBlockEditing } from '../../lib/useBlockEditing';
import { useUiStore } from '../../state/uiStore';
import { IconButton } from '../ui/IconButton';
import { ToggleRow } from '../ui/ToggleRow';
import { RecurrenceScopeDialog } from './RecurrenceScopeDialog';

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

interface BlockScopePrompt {
  mode: 'edit' | 'delete' | 'allDay';
  block: Block;
  occurrenceDate: string;
  apply: (scope: RecurrenceScope) => Promise<void>;
}

export function BlockDetail({ block, occurrence }: { block: Block; occurrence: BlockOccurrence }) {
  const goals = useGoals().data ?? [];
  const tasks = useTasks().data ?? [];
  const settings = useCalendarSettings().data;
  const store = useLocalStore();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const editing = useBlockEditing();
  const clearSelection = useUiStore((state) => state.clearSelection);
  const selectBlock = useUiStore((state) => state.selectBlock);
  const { snapshot, command } = useFocus();
  const clock24 = (settings ?? defaultCalendarSettings).timeFormat === '24h';

  const [title, setTitle] = useState(block.title);
  const [notes, setNotes] = useState(block.notes);
  const [scopePrompt, setScopePrompt] = useState<BlockScopePrompt | null>(null);

  const blockRef = useRef(block);
  const occurrenceRef = useRef(occurrence);
  const saveQueueRef = useRef<Promise<void>>(Promise.resolve());
  const startRef = useRef(occurrence.startMinutes);
  const endRef = useRef(occurrence.endMinutes);
  const pendingSavesRef = useRef(0);
  const splitIdsRef = useRef<BlockId[]>([]);
  const lastIdsRef = useRef<{ blockId: string; dateKey: string }>({
    blockId: block.id,
    dateKey: occurrence.dateKey,
  });
  const [syncTick, setSyncTick] = useState(0);
  const [startValue, setStartValue] = useState(() => minutesToInput(occurrence.startMinutes));
  const [endValue, setEndValue] = useState(() => minutesToInput(occurrence.endMinutes));

  useEffect(() => {
    blockRef.current = block;
  }, [block]);

  useEffect(() => {
    occurrenceRef.current = occurrence;
  }, [occurrence]);

  useEffect(() => {
    setTitle(block.title);
    setNotes(block.notes);
  }, [block.id, block.title, block.notes]);

  useEffect(() => {
    if (block.id !== lastIdsRef.current.blockId || occurrence.dateKey !== lastIdsRef.current.dateKey) {
      if (block.id !== lastIdsRef.current.blockId && !splitIdsRef.current.includes(block.id)) {
        splitIdsRef.current = [];
      }
      if (occurrence.dateKey !== lastIdsRef.current.dateKey) splitIdsRef.current = [];
      lastIdsRef.current = { blockId: block.id, dateKey: occurrence.dateKey };
      startRef.current = occurrence.startMinutes;
      endRef.current = occurrence.endMinutes;
      setStartValue(minutesToInput(occurrence.startMinutes));
      setEndValue(minutesToInput(occurrence.endMinutes));
      return;
    }
    if (pendingSavesRef.current > 0) return;
    startRef.current = occurrence.startMinutes;
    endRef.current = occurrence.endMinutes;
    setStartValue(minutesToInput(occurrence.startMinutes));
    setEndValue(minutesToInput(occurrence.endMinutes));
  }, [block.id, occurrence.dateKey, occurrence.startMinutes, occurrence.endMinutes, syncTick]);

  const enqueueSave = <T,>(task: () => Promise<T>): Promise<T> => {
    pendingSavesRef.current += 1;
    const run = saveQueueRef.current.then(() => task());
    saveQueueRef.current = run
      .then(
        () => undefined,
        () => undefined,
      )
      .finally(() => {
        pendingSavesRef.current = Math.max(0, pendingSavesRef.current - 1);
        if (pendingSavesRef.current === 0) setSyncTick((tick) => tick + 1);
      });
    return run;
  };

  const runEdit = async (changes: Partial<Block>, description: string, scope: RecurrenceScope) => {
    const currentBlock = blockRef.current;
    const currentOccurrence = occurrenceRef.current;
    const mutation = await editing.editBlock(currentBlock, currentOccurrence.dateKey, changes, scope, description);
    const updated = mutation.save.find((item) => item.id !== currentBlock.id) ?? mutation.save[0];
    if (updated) {
      blockRef.current = updated;
      if (updated.id !== currentBlock.id) {
        if (!splitIdsRef.current.includes(updated.id)) splitIdsRef.current.push(updated.id);
        selectBlock(updated.id, currentOccurrence.dateKey);
      }
    }
  };

  const queueEdit = (changes: Partial<Block>, description = 'Edited block') => {
    if (blockRef.current.recurrence) {
      setScopePrompt({
        mode: 'edit',
        block: blockRef.current,
        occurrenceDate: occurrenceRef.current.dateKey,
        apply: (scope) => enqueueSave(() => runEdit(changes, description, scope)),
      });
      return;
    }
    void enqueueSave(() => runEdit(changes, description, 'occurrence')).catch(() => undefined);
  };

  const commitTitle = () => {
    const next = title.trim();
    if (!next) {
      setTitle(block.title);
      return;
    }
    if (next !== block.title) queueEdit({ title: next });
  };

  const applyTime = (startMinutes: number, endMinutes: number) => {
    const start = Math.max(0, Math.min(1439, startMinutes));
    let end = Math.max(0, Math.min(1440, endMinutes));
    if (end <= start) end = Math.min(1440, start + 15);
    const baseDate = occurrenceRef.current.dateKey;
    const changes = {
      startTime: timestampFor(baseDate, start),
      endTime: timestampFor(baseDate, end),
    };
    const commit = () => {
      startRef.current = start;
      endRef.current = end;
      setStartValue(minutesToInput(start));
      setEndValue(minutesToInput(end));
    };
    if (blockRef.current.recurrence) {
      setScopePrompt({
        mode: 'edit',
        block: blockRef.current,
        occurrenceDate: baseDate,
        apply: async (scope) => {
          commit();
          await enqueueSave(() => runEdit(changes, 'Edited block', scope));
        },
      });
      return;
    }
    commit();
    void enqueueSave(() => runEdit(changes, 'Edited block', 'occurrence')).catch(() => undefined);
  };

  const toggleAllDay = (checked: boolean) => {
    const run = async (scope: RecurrenceScope) => {
      const currentBlock = blockRef.current;
      const currentOccurrence = occurrenceRef.current;
      const mutation = await editing.convertAllDay(currentBlock, currentOccurrence.dateKey, checked, scope);
      const updated = mutation.save.find((item) => item.id !== currentBlock.id) ?? mutation.save[0];
      if (updated) {
        blockRef.current = updated;
        if (updated.id !== currentBlock.id) selectBlock(updated.id, currentOccurrence.dateKey);
      }
    };
    if (blockRef.current.recurrence) {
      setScopePrompt({
        mode: 'allDay',
        block: blockRef.current,
        occurrenceDate: occurrenceRef.current.dateKey,
        apply: (scope) => enqueueSave(() => run(scope)),
      });
      return;
    }
    void enqueueSave(() => run('occurrence')).catch(() => undefined);
  };

  const toggleCompleted = async (checked: boolean) => {
    await enqueueSave(async () => {
      const currentBlock = blockRef.current;
      const currentOccurrence = occurrenceRef.current;
      const task = currentBlock.taskId ? (tasks.find((item) => item.id === currentBlock.taskId) ?? null) : null;
      const updated = await editing.completeBlock(currentBlock, currentOccurrence.dateKey, checked, task);
      blockRef.current = updated;
      if (updated.id !== currentBlock.id) selectBlock(updated.id, currentOccurrence.dateKey);
    });
  };

  const deleteWithScope = async (scope: RecurrenceScope) => {
    const targetBlock = blockRef.current;
    const targetOccurrence = occurrenceRef.current;
    clearSelection();
    await enqueueSave(async () => {
      const extraIds = splitIdsRef.current.filter((id) => id !== targetBlock.id);
      const description =
        scope === 'occurrence'
          ? 'Removed this occurrence.'
          : scope === 'following'
            ? 'Removed this & following.'
            : 'Deleted block.';
      const mutation = applyBlockDelete(targetBlock, targetOccurrence.dateKey, scope);
      const merged =
        extraIds.length > 0 ? mergeBlockMutations(mutation, { save: [], delete: extraIds }) : mutation;
      await editing.applyMutations(merged, description);
      clearSelection();
    });
  };

  const startRitualSync = async () => {
    if (!block.ritual) return;
    const kind = block.ritual === 'dailySync' ? 'daily' : 'weekly';
    try {
      await startSync(store, kind, new Date());
      await queryClient.invalidateQueries();
      void navigate({ to: '/coach' });
    } catch {
      toast("Couldn't start that sync.");
    }
  };

  const isRitual = block.type === 'ritual' && block.ritual !== null;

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

      {isRitual ? (
        <button
          type="button"
          onClick={() => void startRitualSync()}
          className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-border bg-card text-caption font-medium text-foreground transition-colors hover:bg-hover"
        >
          <Play className="size-3.5" aria-hidden="true" />
          {block.ritual === 'dailySync' ? 'Start daily sync' : 'Start weekly sync'}
        </button>
      ) : !block.isAllDay && block.type !== 'protected' && !block.isCompleted ? (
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
            onClick={() => queueEdit({ type: type.value })}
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
          onChange={(event) =>
            queueEdit({ goalId: event.target.value ? (event.target.value as Block['goalId']) : null })
          }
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
              value={startValue}
              onChange={(event) => {
                const minutes = inputToMinutes(event.target.value);
                if (minutes !== null) applyTime(minutes, endRef.current);
              }}
              className="h-8 rounded-lg border border-border bg-card px-2 text-body text-foreground outline-none focus-visible:border-focus"
            />
          </label>
          <label className="flex flex-col gap-1 text-caption text-muted-foreground">
            End
            <input
              type="time"
              aria-label="End time"
              value={endValue}
              onChange={(event) => {
                const minutes = inputToMinutes(event.target.value);
                if (minutes !== null) applyTime(startRef.current, minutes);
              }}
              className="h-8 rounded-lg border border-border bg-card px-2 text-body text-foreground outline-none focus-visible:border-focus"
            />
          </label>
        </div>
      )}

      <p className="text-caption text-muted-foreground">
        {block.isAllDay ? 'All day' : formatTimeRange(occurrence.startMinutes, occurrence.endMinutes, clock24)}
        {block.recurrence ? ` · Repeats (${block.recurrence})` : ''}
        {isRitual ? ` · ${block.ritual === 'dailySync' ? 'Daily sync' : 'Weekly sync'}` : ''}
      </p>

      <label className="flex flex-col gap-1 text-caption text-muted-foreground">
        Notes
        <textarea
          aria-label="Block notes"
          rows={3}
          value={notes}
          onChange={(event) => setNotes(event.target.value)}
          onBlur={() => {
            if (notes !== block.notes) queueEdit({ notes });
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
            void toggleCompleted(checked);
          }}
        />
        <ToggleRow label="All-day" checked={block.isAllDay} onCheckedChange={toggleAllDay} />
      </div>

      <div className="flex flex-col gap-1.5">
        {block.recurrence ? (
          <>
            <button
              type="button"
              onClick={() => void deleteWithScope('occurrence')}
              className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-border bg-card text-caption font-medium text-foreground transition-colors hover:bg-hover"
            >
              <Icon icon={Delete01Icon} size={14} />
              Delete this occurrence
            </button>
            <button
              type="button"
              onClick={() => void deleteWithScope('following')}
              className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-border bg-card text-caption font-medium text-foreground transition-colors hover:bg-hover"
            >
              <Icon icon={Delete01Icon} size={14} />
              Delete this &amp; following
            </button>
          </>
        ) : null}
        <button
          type="button"
          onClick={() => void deleteWithScope('series')}
          className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg bg-destructive-surface text-caption font-medium text-destructive-text transition-colors hover:bg-destructive-surface-hover"
        >
          <Icon icon={Delete01Icon} size={14} />
          {block.recurrence ? 'Delete series' : 'Delete block'}
        </button>
      </div>

      <RecurrenceScopeDialog
        open={scopePrompt !== null}
        mode={scopePrompt?.mode ?? 'edit'}
        blockTitle={scopePrompt?.block.title ?? ''}
        occurrenceDate={scopePrompt?.occurrenceDate ?? ''}
        onChoose={(scope) => {
          const prompt = scopePrompt;
          setScopePrompt(null);
          if (prompt) void prompt.apply(scope);
        }}
        onCancel={() => {
          setScopePrompt(null);
          setTitle(blockRef.current.title);
          setNotes(blockRef.current.notes);
        }}
      />
    </section>
  );
}
