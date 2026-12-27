import { useState } from 'react';
import {
  ArrowDown01Icon,
  ArrowUp01Icon,
  CheckIcon,
  Delete01Icon,
  Plus,
} from '@hugeicons/core-free-icons';
import type { DateKey, Milestone } from '@superfocus/core';
import { cn } from '../../lib/cn';
import { Icon } from '../../lib/icons';
import { IconButton } from '../ui/IconButton';

export interface MilestoneListProps {
  goalName: string;
  milestones: Milestone[];
  onAdd: (title: string) => void;
  onToggle: (milestone: Milestone) => void;
  onMove: (milestone: Milestone, direction: 'up' | 'down') => void;
  onDelete: (milestone: Milestone) => void;
  onUpdate: (milestone: Milestone, changes: Partial<Pick<Milestone, 'title' | 'dueDate'>>) => void;
}

function MilestoneRow({
  milestone,
  index,
  total,
  onToggle,
  onMove,
  onDelete,
  onUpdate,
}: {
  milestone: Milestone;
  index: number;
  total: number;
  onToggle: (milestone: Milestone) => void;
  onMove: (milestone: Milestone, direction: 'up' | 'down') => void;
  onDelete: (milestone: Milestone) => void;
  onUpdate: (milestone: Milestone, changes: Partial<Pick<Milestone, 'title' | 'dueDate'>>) => void;
}) {
  const [title, setTitle] = useState(milestone.title);
  const completed = milestone.completedAt !== null;

  const commitTitle = () => {
    const next = title.trim();
    if (!next) {
      setTitle(milestone.title);
      return;
    }
    if (next !== milestone.title) onUpdate(milestone, { title: next });
  };

  return (
    <li className="flex items-center gap-1.5 rounded-lg px-1 py-0.5 hover:bg-hover">
      <button
        type="button"
        aria-label={completed ? `Reopen milestone ${milestone.title}` : `Complete milestone ${milestone.title}`}
        aria-pressed={completed}
        onClick={() => onToggle(milestone)}
        className={cn(
          'flex size-4 shrink-0 items-center justify-center rounded border transition-colors',
          completed
            ? 'border-success-strong bg-success-strong text-white'
            : 'border-border-strong bg-card text-transparent hover:border-foreground',
        )}
      >
        <Icon icon={CheckIcon} size={11} />
      </button>
      <input
        aria-label={`Milestone title: ${milestone.title}`}
        value={title}
        onChange={(event) => setTitle(event.target.value)}
        onBlur={commitTitle}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            event.currentTarget.blur();
          } else if (event.key === 'Escape') {
            event.preventDefault();
            setTitle(milestone.title);
            event.currentTarget.blur();
          }
        }}
        className={cn(
          'min-w-0 flex-1 rounded-md border border-transparent bg-transparent px-1 py-0.5 text-body text-foreground outline-none focus-visible:border-focus',
          completed && 'text-muted-foreground line-through',
        )}
      />
      <input
        type="date"
        aria-label={`Milestone due date: ${milestone.title}`}
        value={milestone.dueDate ?? ''}
        onChange={(event) => onUpdate(milestone, { dueDate: (event.target.value || null) as DateKey | null })}
        className="h-7 w-[7.25rem] shrink-0 rounded-md border border-border bg-card px-1.5 text-caption text-muted-foreground outline-none focus-visible:border-focus"
      />
      <IconButton
        label={`Move milestone up: ${milestone.title}`}
        size="sm"
        disabled={index === 0}
        onClick={() => onMove(milestone, 'up')}
      >
        <Icon icon={ArrowUp01Icon} size={13} />
      </IconButton>
      <IconButton
        label={`Move milestone down: ${milestone.title}`}
        size="sm"
        disabled={index === total - 1}
        onClick={() => onMove(milestone, 'down')}
      >
        <Icon icon={ArrowDown01Icon} size={13} />
      </IconButton>
      <IconButton label={`Delete milestone: ${milestone.title}`} size="sm" onClick={() => onDelete(milestone)}>
        <Icon icon={Delete01Icon} size={13} />
      </IconButton>
    </li>
  );
}

export function MilestoneList({
  goalName,
  milestones,
  onAdd,
  onToggle,
  onMove,
  onDelete,
  onUpdate,
}: MilestoneListProps) {
  const [draft, setDraft] = useState('');

  const submit = () => {
    const title = draft.trim();
    if (!title) return;
    onAdd(title);
    setDraft('');
  };

  return (
    <div className="flex flex-col gap-0.5">
      {milestones.length > 0 ? (
        <ul aria-label={`Milestones for ${goalName}`} className="flex flex-col">
          {milestones.map((milestone, index) => (
            <MilestoneRow
              key={milestone.id}
              milestone={milestone}
              index={index}
              total={milestones.length}
              onToggle={onToggle}
              onMove={onMove}
              onDelete={onDelete}
              onUpdate={onUpdate}
            />
          ))}
        </ul>
      ) : null}
      <div className="flex items-center gap-1.5 px-1">
        <Icon icon={Plus} size={13} className="shrink-0 text-muted-foreground" />
        <input
          aria-label={`Add milestone for ${goalName}`}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              submit();
            } else if (event.key === 'Escape') {
              event.preventDefault();
              setDraft('');
            }
          }}
          placeholder="Add milestone..."
          className="h-7 min-w-0 flex-1 rounded-md border border-transparent bg-transparent px-1 text-caption text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-focus"
        />
      </div>
    </div>
  );
}
