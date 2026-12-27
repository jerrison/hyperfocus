import { useEffect, useState } from 'react';
import {
  Archive01Icon,
  ArrowDown01Icon,
  CheckmarkCircle02Icon,
  RefreshIcon,
  ArrowUp01Icon,
  Copy01Icon,
  Delete01Icon,
  MoreHorizontalIcon,
  PencilEdit01Icon,
} from '@hugeicons/core-free-icons';
import type { Goal } from '@superfocus/core';
import { GOAL_COLOR_IDS, resolveGoalColors } from '../../lib/goalColors';
import { GOAL_ICON_IDS, Icon, goalIcon } from '../../lib/icons';
import { cn } from '../../lib/cn';
import { IconButton } from '../ui/IconButton';
import { Modal } from '../ui/Modal';
import { Popover, PopoverItem } from '../ui/Popover';

export interface GoalDraft {
  name: string;
  kind: 'season' | 'support';
  color: string;
  icon: string;
}

export type GoalDialogState =
  | { mode: 'create'; kind: 'season' | 'support' }
  | { mode: 'edit'; goal: Goal }
  | null;

function goalNoun(goal: Goal | null | undefined, fallbackKind: 'season' | 'support'): string {
  const kind = goal?.kind ?? fallbackKind;
  return kind === 'support' ? 'support area' : 'goal';
}

export interface GoalDialogProps {
  open: boolean;
  onClose: () => void;
  goal?: Goal | null;
  defaultKind?: 'season' | 'support';
  onSave: (draft: GoalDraft) => void;
}

export function GoalDialog({ open, onClose, goal = null, defaultKind = 'season', onSave }: GoalDialogProps) {
  const [name, setName] = useState('');
  const [kind, setKind] = useState<'season' | 'support'>(defaultKind);
  const [color, setColor] = useState('blue');
  const [icon, setIcon] = useState('target');

  useEffect(() => {
    if (!open) return;
    setName(goal?.name ?? '');
    setKind(goal && goal.kind !== 'inbox' ? goal.kind : defaultKind);
    setColor(goal?.color ?? 'blue');
    setIcon(goal?.icon ?? (defaultKind === 'season' ? 'target' : 'flag'));
  }, [open, goal, defaultKind]);

  const noun = goalNoun(goal, defaultKind);
  const title = goal ? `Edit ${noun}` : `New ${noun}`;
  const trimmed = name.trim();

  const submit = () => {
    if (!trimmed) return;
    onSave({ name: trimmed, kind, color, icon });
    onClose();
  };

  return (
    <Modal open={open} onClose={onClose} label={title}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <h2 className="text-heading font-semibold">{title}</h2>

        <label className="flex flex-col gap-1 text-caption text-muted-foreground">
          Name
          <input
            autoFocus
            aria-label="Goal name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder={kind === 'season' ? 'Goal name' : 'Support area name'}
            className="h-9 w-full rounded-lg border border-border bg-card px-2.5 text-body text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-focus"
          />
        </label>

        <div className="flex flex-col gap-1.5">
          <span className="text-caption text-muted-foreground">Kind</span>
          <div role="group" aria-label="Goal kind" className="grid grid-cols-2 gap-1.5">
            {(['season', 'support'] as const).map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={kind === value}
                onClick={() => setKind(value)}
                className={cn(
                  'h-8 rounded-lg border text-body transition-colors',
                  kind === value
                    ? 'border-primary bg-primary font-medium text-primary-foreground'
                    : 'border-border bg-card text-foreground hover:bg-hover',
                )}
              >
                {value === 'season' ? 'Season goal' : 'Support area'}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <span className="text-caption text-muted-foreground">Color</span>
          <div role="group" aria-label="Goal color" className="flex flex-wrap gap-2">
            {GOAL_COLOR_IDS.map((colorId) => {
              const colors = resolveGoalColors(colorId, false);
              return (
                <button
                  key={colorId}
                  type="button"
                  aria-label={`Color ${colorId}`}
                  aria-pressed={color === colorId}
                  onClick={() => setColor(colorId)}
                  className={cn(
                    'size-7 rounded-full border-2 transition-transform',
                    color === colorId ? 'scale-110 border-foreground' : 'border-transparent hover:scale-105',
                  )}
                  style={{ backgroundColor: colors.lineColor }}
                />
              );
            })}
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <span className="text-caption text-muted-foreground">Icon</span>
          <div role="group" aria-label="Goal icon" className="grid grid-cols-7 gap-1.5">
            {GOAL_ICON_IDS.map((iconId) => (
              <button
                key={iconId}
                type="button"
                aria-label={`Icon ${iconId}`}
                aria-pressed={icon === iconId}
                onClick={() => setIcon(iconId)}
                className={cn(
                  'flex size-8 items-center justify-center rounded-lg border transition-colors',
                  icon === iconId
                    ? 'border-primary bg-selected text-foreground'
                    : 'border-border bg-card text-muted-foreground hover:bg-hover hover:text-foreground',
                )}
              >
                <Icon icon={goalIcon(iconId)} size={16} />
              </button>
            ))}
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-8 items-center rounded-lg border border-border bg-card px-3 text-body text-foreground transition-colors hover:bg-hover"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={!trimmed}
            className="inline-flex h-8 items-center rounded-lg bg-primary px-3 text-body font-medium text-primary-foreground transition-colors hover:bg-primary-hover disabled:pointer-events-none disabled:opacity-50"
          >
            Save
          </button>
        </div>
      </form>
    </Modal>
  );
}

export interface DuplicateGoalDialogProps {
  goal: Goal | null;
  onClose: () => void;
  onDuplicate: (goal: Goal, includeMilestones: boolean, includeTasks: boolean) => void;
}

export function DuplicateGoalDialog({ goal, onClose, onDuplicate }: DuplicateGoalDialogProps) {
  const [includeMilestones, setIncludeMilestones] = useState(true);
  const [includeTasks, setIncludeTasks] = useState(true);

  useEffect(() => {
    if (goal) {
      setIncludeMilestones(true);
      setIncludeTasks(true);
    }
  }, [goal]);

  if (!goal) return null;
  const noun = goalNoun(goal, 'season');
  return (
    <Modal open onClose={onClose} label={`Duplicate ${noun}`}>
      <div className="flex flex-col gap-4">
        <div className="space-y-1.5">
          <h2 className="text-heading font-semibold">Duplicate {noun}?</h2>
          <p className="text-body text-muted-foreground">
            Creates “{goal.name} copy”. Completed tasks and dates don&apos;t carry over.
          </p>
        </div>
        <label className="flex cursor-pointer items-center gap-2 text-body">
          <input
            type="checkbox"
            checked={includeMilestones}
            onChange={(event) => setIncludeMilestones(event.target.checked)}
            className="size-4 accent-[var(--primary)]"
          />
          Include milestones
        </label>
        <label className="flex cursor-pointer items-center gap-2 text-body">
          <input
            type="checkbox"
            checked={includeTasks}
            onChange={(event) => setIncludeTasks(event.target.checked)}
            className="size-4 accent-[var(--primary)]"
          />
          Include tasks
        </label>
        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-8 items-center rounded-lg border border-border bg-card px-3 text-body text-foreground transition-colors hover:bg-hover"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => {
              onDuplicate(goal, includeMilestones, includeTasks);
              onClose();
            }}
            className="inline-flex h-8 items-center rounded-lg bg-primary px-3 text-body font-medium text-primary-foreground transition-colors hover:bg-primary-hover"
          >
            Duplicate
          </button>
        </div>
      </div>
    </Modal>
  );
}

export interface DeleteGoalDialogProps {
  goal: Goal | null;
  taskCount: number;
  milestoneCount: number;
  onClose: () => void;
  onDelete: (goal: Goal) => void;
  onArchive: (goal: Goal) => void;
}

export function DeleteGoalDialog({ goal, taskCount, milestoneCount, onClose, onDelete, onArchive }: DeleteGoalDialogProps) {
  if (!goal) return null;
  const noun = goalNoun(goal, 'season');
  const hasChildren = taskCount > 0 || milestoneCount > 0;
  return (
    <Modal open onClose={onClose} label={`Delete ${noun}`}>
      <div className="flex flex-col gap-4">
        <div className="space-y-1.5">
          <h2 className="text-heading font-semibold">Delete {noun}?</h2>
          {hasChildren ? (
            <p className="text-body text-muted-foreground">
              “{goal.name}” has {taskCount} {taskCount === 1 ? 'task' : 'tasks'} and {milestoneCount}{' '}
              {milestoneCount === 1 ? 'milestone' : 'milestones'}. Its tasks move to Inbox and its milestones are
              deleted.
            </p>
          ) : (
            <p className="text-body text-muted-foreground">Delete “{goal.name}”? This cannot be undone.</p>
          )}
        </div>
        <div className="flex flex-wrap justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-8 items-center rounded-lg border border-border bg-card px-3 text-body text-foreground transition-colors hover:bg-hover"
          >
            Cancel
          </button>
          {goal.archived ? null : (
            <button
              type="button"
              onClick={() => {
                onArchive(goal);
                onClose();
              }}
              className="inline-flex h-8 items-center rounded-lg border border-border bg-card px-3 text-body text-foreground transition-colors hover:bg-hover"
            >
              Archive
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              onDelete(goal);
              onClose();
            }}
            className="inline-flex h-8 items-center rounded-lg bg-destructive-surface px-3 text-body font-medium text-destructive-text transition-colors hover:bg-destructive-surface-hover"
          >
            {hasChildren ? 'Delete anyway' : 'Delete'}
          </button>
        </div>
      </div>
    </Modal>
  );
}

export interface GoalMenuProps {
  goal: Goal;
  canMoveUp: boolean;
  canMoveDown: boolean;
  onEdit: () => void;
  onDuplicate: () => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onArchive: () => void;
  onComplete: () => void;
  onReopen: () => void;
  onDelete: () => void;
}

export function GoalMenu({
  goal,
  canMoveUp,
  canMoveDown,
  onEdit,
  onDuplicate,
  onMoveUp,
  onMoveDown,
  onArchive,
  onComplete,
  onReopen,
  onDelete,
}: GoalMenuProps) {
  if (goal.kind === 'inbox') return null;
  const noun = goalNoun(goal, 'season');
  return (
    <Popover
      trigger={
        <IconButton label={`Goal actions: ${goal.name}`} size="sm">
          <Icon icon={MoreHorizontalIcon} size={16} />
        </IconButton>
      }
    >
      <PopoverItem icon={<Icon icon={PencilEdit01Icon} size={15} />} label={`Edit ${noun}`} onSelect={onEdit} />
      <PopoverItem icon={<Icon icon={Copy01Icon} size={15} />} label={`Duplicate ${noun}`} onSelect={onDuplicate} />
      <PopoverItem
        icon={<Icon icon={ArrowUp01Icon} size={15} />}
        label="Move up"
        disabled={!canMoveUp}
        onSelect={onMoveUp}
      />
      <PopoverItem
        icon={<Icon icon={ArrowDown01Icon} size={15} />}
        label="Move down"
        disabled={!canMoveDown}
        onSelect={onMoveDown}
      />
      {goal.completedAt ? (
        <PopoverItem icon={<Icon icon={RefreshIcon} size={15} />} label={`Reopen ${noun}`} onSelect={onReopen} />
      ) : (
        <PopoverItem
          icon={<Icon icon={CheckmarkCircle02Icon} size={15} />}
          label={`Complete ${noun}`}
          onSelect={onComplete}
        />
      )}
      <PopoverItem icon={<Icon icon={Archive01Icon} size={15} />} label={`Archive ${noun}`} onSelect={onArchive} />
      <PopoverItem
        icon={<Icon icon={Delete01Icon} size={15} />}
        label={`Delete ${noun}`}
        destructive
        onSelect={onDelete}
      />
    </Popover>
  );
}
