import { useEffect, useState } from 'react';
import { Modal } from '../ui/Modal';

export interface TopThingDoneInput {
  note: string;
  keepTaskOpen: boolean;
}

export interface TopThingDoneDialogProps {
  open: boolean;
  taskTitle: string;
  doneNoteRequired: boolean;
  onClose: () => void;
  onDone: (input: TopThingDoneInput) => void | Promise<void>;
}

export function TopThingDoneDialog({ open, taskTitle, doneNoteRequired, onClose, onDone }: TopThingDoneDialogProps) {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setNote('');
      setBusy(false);
    }
  }, [open]);

  const trimmed = note.trim();
  const blocked = doneNoteRequired && trimmed.length === 0;

  const submit = async (keepTaskOpen: boolean) => {
    if (blocked || busy) return;
    setBusy(true);
    try {
      await onDone({ note: trimmed, keepTaskOpen });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} label="What did you get done?">
      <div className="flex flex-col gap-4">
        <div>
          <h2 className="text-heading font-semibold text-foreground">What did you get done?</h2>
          <p className="mt-1 text-caption text-muted-foreground">
            Your coach will see it. It&apos;s saved in your Journal too.
          </p>
          <p className="mt-2 text-caption font-medium text-foreground">{taskTitle}</p>
        </div>
        <textarea
          autoFocus
          aria-label="What did you get done?"
          value={note}
          onChange={(event) => setNote(event.target.value)}
          placeholder="A line is plenty. Add a photo if you like."
          rows={4}
          className="w-full resize-none rounded-xl border border-border bg-card px-3 py-2 text-body text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-focus"
        />
        {blocked ? (
          <p className="text-caption text-muted-foreground">
            This is your top thing. Share what you got done to mark it done.
          </p>
        ) : null}
        <div className="flex flex-col gap-2">
          <button
            type="button"
            disabled={blocked || busy}
            onClick={() => void submit(false)}
            className="w-full rounded-xl bg-foreground px-4 py-2.5 text-body font-semibold text-background hover:opacity-90 disabled:opacity-40"
          >
            Mark done
          </button>
          <button
            type="button"
            disabled={blocked || busy}
            onClick={() => void submit(true)}
            className="w-full rounded-xl border border-border bg-card px-4 py-2.5 text-body font-medium text-foreground hover:bg-hover disabled:opacity-40"
          >
            Done for today, keep task open
          </button>
          <button
            type="button"
            onClick={onClose}
            className="w-full rounded-xl px-4 py-2 text-caption font-medium text-muted-foreground hover:bg-hover hover:text-foreground"
          >
            Not yet
          </button>
        </div>
      </div>
    </Modal>
  );
}
