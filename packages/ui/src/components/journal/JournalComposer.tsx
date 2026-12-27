import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import {
  createJournalEntry,
  toDateKey,
  updateJournalEntry,
  type DateKey,
  type JournalEntry,
  type JournalEntryKind,
} from '@superfocus/core';
import { useSaveJournalEntry } from '../../data/queries';
import { RichTextEditor } from './RichTextEditor';

export interface JournalComposerProps {
  editing: JournalEntry | null;
  onSaved: (entry: JournalEntry) => void;
  onCancelEdit: () => void;
  autoFocusNonce?: number;
}

export function JournalComposer({ editing, onSaved, onCancelEdit, autoFocusNonce = 0 }: JournalComposerProps) {
  const saveEntry = useSaveJournalEntry();
  const todayKey = toDateKey(new Date());
  const [body, setBody] = useState('');
  const [date, setDate] = useState<DateKey>(todayKey);
  const [kind, setKind] = useState<JournalEntryKind>('note');
  const [showOnCalendar, setShowOnCalendar] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (editing) {
      setBody(editing.body);
      setDate(editing.date);
      setKind(editing.kind);
      setShowOnCalendar(editing.showOnCalendar);
    }
  }, [editing]);

  const reset = () => {
    setBody('');
    setDate(todayKey);
    setKind('note');
    setShowOnCalendar(false);
  };

  const submit = async () => {
    const trimmed = body.trim();
    if (!trimmed || saving) return;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      toast('Pick a date for this entry.');
      return;
    }
    setSaving(true);
    try {
      if (editing) {
        const updated = updateJournalEntry(editing, {
          body: trimmed,
          date,
          kind,
          showOnCalendar,
          format: editing.format,
        });
        await saveEntry.mutateAsync(updated);
        toast('Entry updated');
        reset();
        onSaved(updated);
        onCancelEdit();
        return;
      }
      const entry = createJournalEntry({
        body: trimmed,
        date,
        kind,
        format: 'markdown',
        showOnCalendar,
      });
      await saveEntry.mutateAsync(entry);
      toast('Added to your journal');
      reset();
      onSaved(entry);
    } catch {
      toast("Couldn't save that entry.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <section
      aria-label={editing ? 'Edit journal entry' : 'New journal entry'}
      className="rounded-xl border border-border bg-card p-4 shadow-sm"
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 className="text-body font-semibold text-foreground">{editing ? 'Edit entry' : 'New journal entry'}</h2>
        {editing ? (
          <button
            type="button"
            onClick={() => {
              reset();
              onCancelEdit();
            }}
            className="rounded-full px-2.5 py-1 text-caption font-medium text-muted-foreground transition-colors hover:bg-hover hover:text-foreground"
          >
            Cancel edit
          </button>
        ) : null}
      </div>
      <RichTextEditor
        key={`${editing?.id ?? 'new'}-${autoFocusNonce}`}
        value={body}
        onChange={setBody}
        label="Journal entry"
        placeholder="What happened, what you decided, how it felt."
        rows={4}
        autoFocus={autoFocusNonce > 0 || Boolean(editing)}
        onSubmitShortcut={() => void submit()}
      />
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-1.5 text-caption text-muted-foreground">
          Date
          <input
            type="date"
            aria-label="Entry date"
            value={date}
            onChange={(event) => setDate(event.target.value as DateKey)}
            className="h-8 rounded-lg border border-border bg-card px-2 text-body text-foreground outline-none focus-visible:border-focus"
          />
        </label>
        <label className="flex items-center gap-1.5 text-caption text-muted-foreground">
          Kind
          <select
            aria-label="Entry kind"
            value={kind}
            onChange={(event) => setKind(event.target.value as JournalEntryKind)}
            className="h-8 rounded-lg border border-border bg-card px-2 text-body text-foreground outline-none focus-visible:border-focus"
          >
            <option value="note">Note</option>
            <option value="reflection">Reflection</option>
            {editing?.kind === 'imported' ? <option value="imported">Imported</option> : null}
            {editing?.kind === 'unlockReason' ? <option value="unlockReason">Unlock reason</option> : null}
          </select>
        </label>
        <label className="flex items-center gap-1.5 text-caption text-muted-foreground">
          <input
            type="checkbox"
            aria-label="Show on calendar"
            checked={showOnCalendar}
            onChange={(event) => setShowOnCalendar(event.target.checked)}
            className="size-4 accent-primary"
          />
          Show on calendar
        </label>
        <button
          type="button"
          disabled={!body.trim() || saving}
          onClick={() => void submit()}
          className="ml-auto inline-flex h-8 items-center rounded-full bg-primary px-4 text-body font-medium text-primary-foreground transition-colors hover:bg-primary-hover disabled:pointer-events-none disabled:opacity-40"
        >
          {editing ? 'Save changes' : 'Add note'}
        </button>
      </div>
    </section>
  );
}
