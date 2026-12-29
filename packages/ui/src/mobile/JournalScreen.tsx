import { useEffect, useMemo, useRef, useState } from 'react';
import { Camera, Image as ImageIcon, Mic, Plus, Sparkles, Square, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import {
  createJournalEntry,
  filterJournalEntries,
  renderJournalHtml,
  sortJournalEntries,
  toDateKey,
  updateJournalEntry,
  type DateKey,
  type JournalAttachment,
  type JournalEntry,
  type JournalEntryKind,
} from '@superfocus/core';
import { useDeleteJournalEntry, useJournalEntries, useSaveJournalEntry } from '../data/queries';
import { cn } from '../lib/cn';
import { fileToPhotoAttachment } from './attachments';
import { AvatarButton, EmptyState, Segmented, Sheet, useNow } from './ui';
import { useSpeechInput } from './useMobileNative';
import { useVoiceRecorder } from './useVoiceRecorder';

type KindFilter = JournalEntryKind | 'all';

const KIND_FILTERS: readonly { value: KindFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'note', label: 'Notes' },
  { value: 'reflection', label: 'Reflections' },
  { value: 'unlockReason', label: 'Unlock reasons' },
  { value: 'imported', label: 'Imported' },
];

const KIND_LABELS: Record<JournalEntryKind, string> = {
  note: 'Note',
  reflection: 'Reflection',
  unlockReason: 'Unlock reason',
  imported: 'Imported',
};

function formatDuration(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

export interface JournalScreenProps {
  displayName: string;
  onOpenSettings: () => void;
  onOpenBraindump: () => void;
  highlightEntryId: string | null;
  onHighlightConsumed: () => void;
}

export function JournalScreen({
  displayName,
  onOpenSettings,
  onOpenBraindump,
  highlightEntryId,
  onHighlightConsumed,
}: JournalScreenProps) {
  const now = useNow(60_000);
  const todayKey = toDateKey(now);
  const entriesQuery = useJournalEntries();
  const saveEntry = useSaveJournalEntry();
  const deleteEntry = useDeleteJournalEntry();
  const entries = useMemo(() => sortJournalEntries(entriesQuery.data ?? []), [entriesQuery.data]);

  const [kindFilter, setKindFilter] = useState<KindFilter>('all');
  const [search, setSearch] = useState('');
  const [quickNote, setQuickNote] = useState('');
  const [composerOpen, setComposerOpen] = useState(false);
  const [composerDirty, setComposerDirty] = useState(false);
  const [editing, setEditing] = useState<JournalEntry | null>(null);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const entryRefs = useRef(new Map<string, HTMLElement>());

  const filtered = useMemo(
    () => filterJournalEntries(entries, { kind: kindFilter, search }),
    [entries, kindFilter, search],
  );

  useEffect(() => {
    if (!highlightEntryId) return;
    const node = entryRefs.current.get(highlightEntryId);
    node?.scrollIntoView({ block: 'nearest' });
    onHighlightConsumed();
  }, [highlightEntryId, entries, onHighlightConsumed]);

  const addQuickNote = async () => {
    const body = quickNote.trim();
    if (!body) return;
    const entry = createJournalEntry({ body, date: todayKey, kind: 'note', format: 'plain', now });
    await saveEntry.mutateAsync(entry);
    setQuickNote('');
    toast('Quick note added');
  };

  const toggleCalendar = async (entry: JournalEntry) => {
    const updated = updateJournalEntry(entry, { showOnCalendar: !entry.showOnCalendar });
    await saveEntry.mutateAsync(updated);
    toast(updated.showOnCalendar ? 'Shown on calendar' : 'Removed from calendar');
  };

  const removeEntry = async (entry: JournalEntry) => {
    await deleteEntry.mutateAsync(entry.id);
    if (editing?.id === entry.id) setEditing(null);
    setPendingDeleteId(null);
    toast('Entry deleted');
  };

  return (
    <section aria-label="Journal" className="relative flex min-h-0 flex-1 flex-col bg-card">
      <div className="flex h-12 shrink-0 items-center justify-between gap-2 px-4">
        <AvatarButton name={displayName} onClick={onOpenSettings} />
        <h1 className="text-body font-semibold text-foreground">Journal</h1>
        <div className="flex items-center gap-2">
          <button
            type="button"
            aria-label="Brain dump"
            onClick={onOpenBraindump}
            className="flex size-8 items-center justify-center rounded-full bg-secondary text-coach"
          >
            <Sparkles className="size-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label="New journal entry"
            onClick={() => {
              setEditing(null);
              setComposerDirty(false);
              setComposerOpen(true);
            }}
            className="flex size-8 items-center justify-center rounded-full bg-primary text-primary-foreground"
          >
            <Plus className="size-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className="flex shrink-0 flex-col gap-2 px-4 pb-2">
        <div className="flex items-center gap-1.5 rounded-xl border border-border bg-surface-1 p-1.5">
          <input
            aria-label="Quick note"
            value={quickNote}
            onChange={(event) => setQuickNote(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                void addQuickNote();
              }
            }}
            placeholder="Add a quick note for today…"
            className="h-9 min-w-0 flex-1 rounded-lg border border-border bg-card px-3 text-body text-foreground outline-none placeholder:text-muted-foreground"
          />
          <button
            type="button"
            disabled={!quickNote.trim()}
            onClick={() => void addQuickNote()}
            className="h-9 shrink-0 rounded-full bg-primary px-3 text-caption font-medium text-primary-foreground disabled:opacity-40"
          >
            Add
          </button>
        </div>
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1 overflow-x-auto">
            <Segmented options={KIND_FILTERS} value={kindFilter} onChange={setKindFilter} ariaLabel="Filter by kind" className="shrink-0" />
          </div>
          <input
            aria-label="Search journal"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search…"
            className="h-8 w-24 shrink-0 rounded-full border border-border bg-card px-3 text-caption text-foreground outline-none placeholder:text-muted-foreground"
          />
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-24">
        {filtered.length === 0 ? (
          <EmptyState>
            {kindFilter !== 'all' || search.trim() ? 'No entries match your filters.' : 'No entries yet. Tap the compose button to write a note, or use Brain dump on Calendar.'}
          </EmptyState>
        ) : (
          <ul aria-label="Journal entries" className="flex flex-col gap-3">
            {filtered.map((entry) => {
              const highlighted = highlightEntryId === entry.id;
              return (
                <li
                  key={entry.id}
                  ref={(node) => {
                    if (node) entryRefs.current.set(entry.id, node);
                    else entryRefs.current.delete(entry.id);
                  }}
                >
                  <article
                    aria-label={`Journal entry ${entry.date}`}
                    data-entry-id={entry.id}
                    className={cn(
                      'rounded-xl border bg-card p-3.5 shadow-sm',
                      highlighted ? 'border-primary ring-2 ring-ring' : 'border-border',
                    )}
                  >
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-caption font-medium text-muted-foreground">{entry.date}</span>
                      <span className="rounded-full bg-muted px-2 py-0.5 text-micro font-medium text-muted-foreground">
                        {KIND_LABELS[entry.kind]}
                      </span>
                      {entry.showOnCalendar ? (
                        <span className="rounded-full border border-border px-2 py-0.5 text-micro text-muted-foreground">
                          On calendar
                        </span>
                      ) : null}
                      <div className="ml-auto flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void toggleCalendar(entry)}
                          className="rounded-full px-2 py-1 text-micro font-medium text-muted-foreground"
                        >
                          {entry.showOnCalendar ? 'Hide from calendar' : 'Show on calendar'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditing(entry);
                            setComposerDirty(false);
                            setComposerOpen(true);
                          }}
                          className="rounded-full px-2 py-1 text-micro font-medium text-muted-foreground"
                        >
                          Edit
                        </button>
                        {pendingDeleteId === entry.id ? (
                          <button
                            type="button"
                            onClick={() => void removeEntry(entry)}
                            className="rounded-full bg-destructive-surface px-2 py-1 text-micro font-medium text-destructive-text"
                          >
                            Confirm delete
                          </button>
                        ) : (
                          <button
                            type="button"
                            aria-label={`Delete entry ${entry.date}`}
                            onClick={() => setPendingDeleteId(entry.id)}
                            className="flex size-7 items-center justify-center rounded-full text-muted-foreground"
                          >
                            <Trash2 className="size-3.5" aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    </div>
                    {entry.title ? <h2 className="mt-1.5 text-body font-semibold text-foreground">{entry.title}</h2> : null}
                    {entry.format === 'markdown' ? (
                      <div
                        className="journal-body mt-1.5 text-body text-foreground"
                        dangerouslySetInnerHTML={{ __html: renderJournalHtml(entry.body, 'markdown') }}
                      />
                    ) : (
                      <p className="mt-1.5 text-body whitespace-pre-wrap text-foreground">{entry.body}</p>
                    )}
                    {entry.attachments.length > 0 ? (
                      <div className="mt-2 flex flex-col gap-2">
                        {entry.attachments.some((attachment) => attachment.kind === 'photo') ? (
                          <div className="grid grid-cols-2 gap-2">
                            {entry.attachments
                              .filter((attachment) => attachment.kind === 'photo')
                              .map((attachment) => (
                                <img
                                  key={attachment.id}
                                  src={attachment.dataUrl}
                                  alt={attachment.name || 'Journal photo'}
                                  className="aspect-square w-full rounded-lg object-cover"
                                />
                              ))}
                          </div>
                        ) : null}
                        {entry.attachments
                          .filter((attachment) => attachment.kind === 'voice')
                          .map((attachment) => (
                            <div key={attachment.id} className="rounded-lg border border-border-subtle bg-surface-1 p-2">
                              <audio controls src={attachment.dataUrl} className="w-full" />
                              {attachment.transcript ? (
                                <p className="mt-1 text-caption text-muted-foreground">{attachment.transcript}</p>
                              ) : null}
                            </div>
                          ))}
                      </div>
                    ) : null}
                  </article>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <Sheet
        open={composerOpen}
        onClose={() => {
          setComposerOpen(false);
          setComposerDirty(false);
          setEditing(null);
        }}
        title={editing ? 'Edit entry' : 'New entry'}
        fullScreen
        testId="journal-composer"
        dirty={composerDirty}
      >
        <JournalComposerSheet
          entry={editing}
          todayKey={todayKey}
          onClose={() => {
            setComposerOpen(false);
            setComposerDirty(false);
            setEditing(null);
          }}
          onDirtyChange={setComposerDirty}
        />
      </Sheet>
    </section>
  );
}

function JournalComposerSheet({
  entry,
  todayKey,
  onClose,
  onDirtyChange,
}: {
  entry: JournalEntry | null;
  todayKey: DateKey;
  onClose: () => void;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const saveEntry = useSaveJournalEntry();
  const [body, setBody] = useState(entry?.body ?? '');
  const [date, setDate] = useState<DateKey>(entry?.date ?? todayKey);
  const [kind, setKind] = useState<JournalEntryKind>(entry?.kind ?? 'note');
  const [showOnCalendar, setShowOnCalendar] = useState(entry?.showOnCalendar ?? false);
  const [attachments, setAttachments] = useState<JournalAttachment[]>(entry?.attachments ?? []);
  const initialRef = useRef({
    body: entry?.body ?? '',
    date: entry?.date ?? todayKey,
    kind: entry?.kind ?? 'note',
    showOnCalendar: entry?.showOnCalendar ?? false,
    attachments: entry?.attachments ?? [],
  });
  useEffect(() => {
    const initial = initialRef.current;
    onDirtyChange(
      body !== initial.body ||
        date !== initial.date ||
        kind !== initial.kind ||
        showOnCalendar !== initial.showOnCalendar ||
        attachments.length !== initial.attachments.length,
    );
  }, [attachments.length, body, date, kind, onDirtyChange, showOnCalendar]);
  const [saving, setSaving] = useState(false);
  const [speechError, setSpeechError] = useState<string | null>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const recorder = useVoiceRecorder();
  const speech = useSpeechInput({
    onFinal: (text) => setBody((current) => (current.trim() ? `${current.trim()} ${text}` : text)),
    onError: (message) => {
      setSpeechError(message);
      toast(message);
    },
  });

  const addPhoto = async (file: File | undefined) => {
    if (!file) return;
    try {
      const attachment = await fileToPhotoAttachment(file);
      setAttachments((current) => [...current, attachment]);
    } catch {
      toast("Couldn't read that photo.");
    }
  };

  const toggleRecording = async () => {
    if (recorder.recording) {
      const recording = await recorder.stop();
      const attachment = recording?.attachment ?? null;
      if (attachment) setAttachments((current) => [...current, attachment]);
      else if (recording) toast('That voice note is too large to save.');
    } else {
      await recorder.start();
    }
  };

  const save = async () => {
    const trimmed = body.trim();
    if (!trimmed && attachments.length === 0) return;
    setSaving(true);
    try {
      if (entry) {
        const updated = updateJournalEntry(entry, { body: trimmed, date, kind, showOnCalendar, attachments });
        await saveEntry.mutateAsync(updated);
        toast('Entry updated');
      } else {
        const created = createJournalEntry({ body: trimmed, date, kind, showOnCalendar, attachments, format: 'plain' });
        await saveEntry.mutateAsync(created);
        toast('Entry saved');
      }
      onClose();
    } catch {
      toast("Couldn't save that entry.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex min-h-full flex-col gap-3 p-4 pb-[calc(1.5rem+env(safe-area-inset-bottom))]">
      <textarea
        aria-label="Journal entry body"
        value={body}
        rows={6}
        onChange={(event) => setBody(event.target.value)}
        placeholder="What happened, what you decided, how it felt…"
        className="w-full resize-y rounded-xl border border-border bg-card px-3 py-2.5 text-body text-foreground outline-none placeholder:text-muted-foreground"
      />

      <div className="flex flex-wrap items-center gap-2">
        <input
          ref={photoInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          aria-label="Add photo"
          onChange={(event) => {
            void addPhoto(event.target.files?.[0]);
            event.target.value = '';
          }}
        />
        <input
          ref={cameraInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          aria-label="Take photo"
          onChange={(event) => {
            void addPhoto(event.target.files?.[0]);
            event.target.value = '';
          }}
        />
        <button
          type="button"
          onClick={() => photoInputRef.current?.click()}
          className="inline-flex h-9 items-center gap-1.5 rounded-full border border-border bg-card px-3 text-caption font-medium text-foreground"
        >
          <ImageIcon className="size-4" aria-hidden="true" />
          Photo
        </button>
        <button
          type="button"
          onClick={() => cameraInputRef.current?.click()}
          className="inline-flex h-9 items-center gap-1.5 rounded-full border border-border bg-card px-3 text-caption font-medium text-foreground"
        >
          <Camera className="size-4" aria-hidden="true" />
          Camera
        </button>
        <button
          type="button"
          onClick={() => void toggleRecording()}
          className={cn(
            'inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-caption font-medium',
            recorder.recording
              ? 'bg-destructive text-destructive-foreground'
              : 'border border-border bg-card text-foreground',
          )}
        >
          {recorder.recording ? <Square className="size-3.5" aria-hidden="true" /> : <Mic className="size-4" aria-hidden="true" />}
          {recorder.recording ? `Stop ${formatDuration(recorder.elapsedMs)}` : 'Voice note'}
        </button>
        <button
          type="button"
          aria-label={speech.listening ? 'Stop dictation' : 'Dictate'}
          onClick={() => {
            setSpeechError(null);
            void speech.toggle();
          }}
          className={cn(
            'inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-caption font-medium',
            speech.listening ? 'bg-destructive text-destructive-foreground' : 'border border-border bg-card text-foreground',
          )}
        >
          <Mic className="size-4" aria-hidden="true" />
          {speech.listening ? 'Listening…' : 'Dictate'}
        </button>
      </div>
      {recorder.error ? <p className="text-caption text-destructive-text">{recorder.error}</p> : null}
      {speechError ? <p className="text-caption text-muted-foreground">{speechError}</p> : null}

      {attachments.length > 0 ? (
        <div className="flex flex-col gap-2">
          {attachments.map((attachment) => (
            <div key={attachment.id} className="flex items-center gap-2 rounded-xl border border-border bg-surface-1 p-2">
              {attachment.kind === 'photo' ? (
                <img src={attachment.dataUrl} alt={attachment.name} className="size-14 rounded-lg object-cover" />
              ) : (
                <audio controls src={attachment.dataUrl} className="min-w-0 flex-1" />
              )}
              <span className="min-w-0 flex-1 truncate text-caption text-muted-foreground">
                {attachment.kind === 'photo' ? attachment.name : `Voice note · ${formatDuration(attachment.durationMs ?? 0)}`}
              </span>
              <button
                type="button"
                aria-label="Remove attachment"
                onClick={() => setAttachments((current) => current.filter((item) => item.id !== attachment.id))}
                className="flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground"
              >
                <X className="size-4" aria-hidden="true" />
              </button>
            </div>
          ))}
        </div>
      ) : null}

      <div className="grid grid-cols-2 gap-2">
        <label className="flex flex-col gap-1 text-caption text-muted-foreground">
          Date
          <input
            type="date"
            aria-label="Entry date"
            value={date}
            onChange={(event) => setDate((event.target.value || todayKey) as DateKey)}
            className="h-10 rounded-xl border border-border bg-card px-3 text-body text-foreground"
          />
        </label>
        <label className="flex flex-col gap-1 text-caption text-muted-foreground">
          Kind
          <select
            aria-label="Entry kind"
            value={kind}
            onChange={(event) => setKind(event.target.value as JournalEntryKind)}
            className="h-10 rounded-xl border border-border bg-card px-3 text-body text-foreground"
          >
            <option value="note">Note</option>
            <option value="reflection">Reflection</option>
          </select>
        </label>
      </div>

      <div className="flex items-center justify-between rounded-xl border border-border bg-surface-1 px-3 py-2">
        <span className="text-body text-foreground">Show on calendar</span>
        <button
          type="button"
          role="switch"
          aria-label="Show on calendar"
          aria-checked={showOnCalendar}
          onClick={() => setShowOnCalendar((value) => !value)}
          className="flex h-12 w-14 shrink-0 items-center justify-center"
        >
          <span
            className={cn(
              'flex h-7 w-12 items-center rounded-full p-0.5 transition-colors',
              showOnCalendar ? 'justify-end bg-primary' : 'justify-start bg-secondary',
            )}
          >
            <span className="size-6 rounded-full bg-card shadow-sm" />
          </span>
        </button>
      </div>

      <div className="mt-auto flex items-center gap-2 pt-2">
        <button
          type="button"
          onClick={onClose}
          className="h-11 flex-1 rounded-full border border-border bg-card text-body font-medium text-foreground"
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={saving || (!body.trim() && attachments.length === 0)}
          onClick={() => void save()}
          className="h-11 flex-1 rounded-full bg-primary text-body font-medium text-primary-foreground disabled:opacity-40"
        >
          {entry ? 'Save changes' : 'Save entry'}
        </button>
      </div>
    </div>
  );
}
