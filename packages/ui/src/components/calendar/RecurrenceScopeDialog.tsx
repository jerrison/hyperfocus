import type { RecurrenceScope } from '@superfocus/core';
import { Modal } from '../ui/Modal';

export interface RecurrenceScopeDialogProps {
  open: boolean;
  mode: 'edit' | 'delete' | 'move' | 'allDay';
  blockTitle: string;
  occurrenceDate: string;
  onChoose: (scope: RecurrenceScope) => void;
  onCancel: () => void;
}

const TITLES: Record<RecurrenceScopeDialogProps['mode'], string> = {
  edit: 'Edit repeating block',
  delete: 'Delete repeating block',
  move: 'Move repeating block',
  allDay: 'Change repeating block',
};

const VERBS: Record<RecurrenceScopeDialogProps['mode'], string> = {
  edit: 'Apply this change to',
  delete: 'Delete',
  move: 'Move',
  allDay: 'Change',
};

export function RecurrenceScopeDialog({
  open,
  mode,
  blockTitle,
  occurrenceDate,
  onChoose,
  onCancel,
}: RecurrenceScopeDialogProps) {
  const title = TITLES[mode];
  const verb = VERBS[mode];
  return (
    <Modal open={open} onClose={onCancel} label={title} className="max-w-sm">
      <div data-testid="recurrence-scope-dialog" className="flex flex-col gap-3">
        <div>
          <h2 className="text-heading font-semibold tracking-tight text-foreground">{title}</h2>
          <p className="mt-1 text-caption text-muted-foreground">
            “{blockTitle}” repeats. {verb} which instances?
          </p>
        </div>
        <div className="flex flex-col gap-1.5">
          <button
            type="button"
            data-scope="occurrence"
            onClick={() => onChoose('occurrence')}
            className="h-9 rounded-lg border border-border bg-card px-3 text-left text-body text-foreground transition-colors hover:bg-hover"
          >
            This occurrence
            <span className="ml-2 text-caption text-muted-foreground">{occurrenceDate}</span>
          </button>
          <button
            type="button"
            data-scope="following"
            onClick={() => onChoose('following')}
            className="h-9 rounded-lg border border-border bg-card px-3 text-left text-body text-foreground transition-colors hover:bg-hover"
          >
            This &amp; following
          </button>
          <button
            type="button"
            data-scope="series"
            onClick={() => onChoose('series')}
            className="h-9 rounded-lg border border-border bg-card px-3 text-left text-body text-foreground transition-colors hover:bg-hover"
          >
            All instances
          </button>
        </div>
        <button
          type="button"
          onClick={onCancel}
          className="h-8 rounded-full border border-border bg-card px-4 text-caption font-medium text-foreground transition-colors hover:bg-hover"
        >
          Cancel
        </button>
      </div>
    </Modal>
  );
}
