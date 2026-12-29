import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { createCoachTarget, type CoachTarget, type CoachTargetSource } from '@superfocus/core';
import { useLocalStore } from '../../data/LocalStoreContext';
import { Modal } from '../ui/Modal';

export interface CoachingLoopDialogProps {
  open: boolean;
  onClose: () => void;
  defaultSource?: CoachTargetSource | null;
  onCreated?: (target: CoachTarget) => Promise<void> | void;
}

export function CoachingLoopDialog({ open, onClose, defaultSource, onCreated }: CoachingLoopDialogProps) {
  const store = useLocalStore();
  const queryClient = useQueryClient();
  const [source, setSource] = useState<CoachTargetSource>(defaultSource ?? 'writing_report');
  const [label, setLabel] = useState('');
  const [detail, setDetail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setSource(defaultSource ?? 'writing_report');
    setLabel('');
    setDetail('');
    setError(null);
  }, [open, defaultSource]);

  const submit = async () => {
    if (busy) return;
    setError(null);
    if (!label.trim()) {
      setError('Give your coaching loop something to work on.');
      return;
    }
    setBusy(true);
    try {
      const target = await createCoachTarget(store, {
        label,
        detail,
        source,
        now: new Date(),
      });
      await queryClient.invalidateQueries();
      await onCreated?.(target);
      toast('Coaching loop started');
      onClose();
    } catch {
      setError("Couldn't start that coaching loop.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} label="New coaching loop" className="max-w-lg">
      <div className="flex flex-col gap-3">
        <div>
          <h2 className="text-heading font-semibold text-foreground">New coaching loop</h2>
          <p className="text-caption text-muted-foreground">
            Pick one thing to work on and your coach will grade it on every matching report.
          </p>
        </div>

        <label className="flex flex-col gap-1 text-caption text-muted-foreground">
          Coaching loop source
          <select
            aria-label="Coaching loop source"
            value={source}
            onChange={(event) => setSource(event.target.value as CoachTargetSource)}
            className="h-9 rounded-lg border border-border bg-card px-2 text-body text-foreground outline-none focus-visible:border-focus"
          >
            <option value="meeting_report">Meeting reports</option>
            <option value="writing_report">Writing reports</option>
          </select>
        </label>

        <label className="flex flex-col gap-1 text-caption text-muted-foreground">
          What to work on
          <input
            aria-label="What to work on"
            value={label}
            onChange={(event) => {
              setLabel(event.target.value);
              setError(null);
            }}
            placeholder="e.g. Lead with the ask"
            className="h-9 rounded-lg border border-border bg-card px-2 text-body text-foreground outline-none focus-visible:border-focus"
          />
        </label>

        <label className="flex flex-col gap-1 text-caption text-muted-foreground">
          What counts as doing it
          <textarea
            aria-label="What counts as doing it"
            value={detail}
            rows={3}
            onChange={(event) => setDetail(event.target.value)}
            placeholder="e.g. Put the ask in the first two sentences"
            className="resize-y rounded-lg border border-border bg-card px-2 py-1.5 text-body text-foreground outline-none focus-visible:border-focus"
          />
        </label>

        {error ? (
          <p role="alert" className="text-caption text-destructive">
            {error}
          </p>
        ) : null}

        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="h-8 rounded-full border border-border bg-card px-3 text-body font-medium text-foreground hover:bg-hover"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void submit()}
            className="h-8 rounded-full bg-primary px-3.5 text-body font-medium text-primary-foreground hover:bg-primary-hover disabled:opacity-40"
          >
            {busy ? 'Starting…' : 'Start coaching loop'}
          </button>
        </div>
      </div>
    </Modal>
  );
}
