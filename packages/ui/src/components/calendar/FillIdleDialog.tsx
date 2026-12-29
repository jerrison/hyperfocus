import { useEffect, useState } from 'react';
import { format } from 'date-fns';
import { Modal } from '../ui/Modal';

export interface FillIdleSpan {
  startedAtMs: number;
  endedAtMs: number;
}

export interface FillIdleDialogProps {
  open: boolean;
  span: FillIdleSpan | null;
  onClose: () => void;
  onSave: (label: string, span: FillIdleSpan) => void | Promise<void>;
}

export function FillIdleDialog({ open, span, onClose, onSave }: FillIdleDialogProps) {
  const [text, setText] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (open) {
      setText('');
      setSubmitting(false);
    }
  }, [open, span?.startedAtMs]);

  if (!open || !span) return null;
  const minutes = Math.max(1, Math.round((span.endedAtMs - span.startedAtMs) / 60_000));
  const submit = () => {
    const label = text.trim();
    if (!label || submitting) return;
    setSubmitting(true);
    Promise.resolve(onSave(label, span)).catch(() => setSubmitting(false));
  };

  return (
    <Modal open onClose={onClose} label="Fill in idle time" className="max-w-md">
      <h2 className="text-heading font-semibold text-foreground">Fill in idle time</h2>
      <p className="mt-1 text-caption text-muted-foreground">
        {format(new Date(span.startedAtMs), 'h:mm a')} – {format(new Date(span.endedAtMs), 'h:mm a')} · {minutes} min
      </p>
      <input
        autoFocus
        value={text}
        placeholder="What were you doing?"
        aria-label="What were you doing?"
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            submit();
          } else if (event.key === 'Escape') {
            event.preventDefault();
            onClose();
          }
        }}
        className="mt-3 h-9 w-full rounded-lg border border-border bg-card px-3 text-body text-foreground outline-none focus:border-primary"
      />
      <div className="mt-4 flex items-center justify-end gap-2">
        <button
          type="button"
          onClick={onClose}
          className="h-8 rounded-lg border border-border bg-card px-3 text-caption font-medium text-foreground transition-colors hover:bg-hover"
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={text.trim().length === 0 || submitting}
          onClick={submit}
          className="h-8 rounded-lg bg-primary px-3 text-caption font-medium text-primary-foreground transition-opacity disabled:opacity-50"
        >
          Save
        </button>
      </div>
    </Modal>
  );
}
