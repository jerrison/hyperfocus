import { useEffect, useRef, useState } from 'react';
import { ImagePlus, Mic, Square, X } from 'lucide-react';
import { toast } from 'sonner';
import {
  createJournalEntry,
  isTranscriptionConfigured,
  toDateKey,
  transcribeAudio,
  updateJournalEntry,
  type DateKey,
  type JournalAttachment,
  type JournalEntry,
  type JournalEntryKind,
} from '@superfocus/core';
import { useAppSettings, useSaveJournalEntry } from '../../data/queries';
import { fileToPhotoAttachment } from '../../lib/attachments';
import { cn } from '../../lib/cn';
import { useVoiceRecorder } from '../../lib/voiceRecorder';
import { RichTextEditor } from './RichTextEditor';

const DESKTOP_MAX_RECORDING_MS = 120_000;

function formatDuration(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

export interface JournalComposerProps {
  editing: JournalEntry | null;
  onSaved: (entry: JournalEntry) => void;
  onCancelEdit: () => void;
  autoFocusNonce?: number;
}

export function JournalComposer({ editing, onSaved, onCancelEdit, autoFocusNonce = 0 }: JournalComposerProps) {
  const saveEntry = useSaveJournalEntry();
  const appSettings = useAppSettings().data;
  const transcription = appSettings?.journal.transcription;
  const dictationReady = isTranscriptionConfigured(transcription);
  const todayKey = toDateKey(new Date());
  const [body, setBody] = useState('');
  const [date, setDate] = useState<DateKey>(todayKey);
  const [kind, setKind] = useState<JournalEntryKind>('note');
  const [showOnCalendar, setShowOnCalendar] = useState(false);
  const [attachments, setAttachments] = useState<JournalAttachment[]>([]);
  const [saving, setSaving] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const recorder = useVoiceRecorder({ maxDurationMs: DESKTOP_MAX_RECORDING_MS });

  useEffect(() => {
    if (editing) {
      setBody(editing.body);
      setDate(editing.date);
      setKind(editing.kind);
      setShowOnCalendar(editing.showOnCalendar);
      setAttachments(editing.attachments);
    }
  }, [editing]);

  const reset = () => {
    setBody('');
    setDate(todayKey);
    setKind('note');
    setShowOnCalendar(false);
    setAttachments([]);
  };

  const addPhotos = async (files: File[]) => {
    if (files.length === 0) return;
    const added: JournalAttachment[] = [];
    for (const file of files) {
      try {
        added.push(await fileToPhotoAttachment(file));
      } catch {
        toast("Couldn't read that photo.");
      }
    }
    if (added.length > 0) setAttachments((current) => [...current, ...added]);
  };

  const toggleRecording = async () => {
    if (!recorder.recording) {
      await recorder.start();
      return;
    }
    const recording = await recorder.stop();
    if (!recording) return;
    if (dictationReady && transcription) {
      setTranscribing(true);
      try {
        const text = await transcribeAudio({
          audio: recording.blob,
          fileName: recording.fileName,
          mimeType: recording.mimeType,
          settings: transcription,
        });
        setBody((current) => (current.trim() ? `${current.trim()} ${text}` : text));
        toast('Dictation added');
      } catch (error) {
        const message = error instanceof Error ? error.message : "Couldn't transcribe that recording.";
        if (recording.attachment) {
          setAttachments((current) => [...current, recording.attachment as JournalAttachment]);
          toast(`${message} Saved as a voice note instead.`);
        } else {
          toast(message);
        }
      } finally {
        setTranscribing(false);
      }
      return;
    }
    if (recording.attachment) {
      setAttachments((current) => [...current, recording.attachment as JournalAttachment]);
      toast('Saved as a voice note');
    } else {
      toast('That recording is too large to save as a voice note. Set up dictation in Settings → Journal.');
    }
  };

  const submit = async () => {
    const trimmed = body.trim();
    if ((!trimmed && attachments.length === 0) || saving || transcribing || recorder.recording) return;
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
          format: 'markdown',
          attachments,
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
        attachments,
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

  const hasPhotos = attachments.some((attachment) => attachment.kind === 'photo');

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
        onAddPhotos={(files) => void addPhotos(files)}
      />
      {attachments.length > 0 ? (
        <div className="mt-3 flex flex-col gap-2" aria-label="Entry attachments">
          {hasPhotos ? (
            <div className="flex flex-wrap gap-2">
              {attachments
                .filter((attachment) => attachment.kind === 'photo')
                .map((attachment) => (
                  <div key={attachment.id} className="relative">
                    <img
                      src={attachment.dataUrl}
                      alt={attachment.name || 'Journal photo'}
                      className="size-20 rounded-lg border border-border object-cover"
                    />
                    <button
                      type="button"
                      aria-label="Remove photo"
                      onClick={() => setAttachments((current) => current.filter((item) => item.id !== attachment.id))}
                      className="absolute -top-1.5 -right-1.5 flex size-5 items-center justify-center rounded-full bg-primary text-primary-foreground"
                    >
                      <X className="size-3" aria-hidden="true" />
                    </button>
                  </div>
                ))}
            </div>
          ) : null}
          {attachments
            .filter((attachment) => attachment.kind === 'voice')
            .map((attachment) => (
              <div
                key={attachment.id}
                className="flex items-center gap-2 rounded-lg border border-border-subtle bg-surface-1 p-2"
              >
                <audio controls src={attachment.dataUrl} className="min-w-0 flex-1" />
                <span className="shrink-0 text-caption text-muted-foreground">
                  Voice note · {formatDuration(attachment.durationMs ?? 0)}
                </span>
                <button
                  type="button"
                  aria-label="Remove voice note"
                  onClick={() => setAttachments((current) => current.filter((item) => item.id !== attachment.id))}
                  className="flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-hover hover:text-foreground"
                >
                  <X className="size-3.5" aria-hidden="true" />
                </button>
              </div>
            ))}
        </div>
      ) : null}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <input
          ref={photoInputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp,image/gif"
          multiple
          className="hidden"
          aria-label="Photo file"
          onChange={(event) => {
            void addPhotos([...(event.target.files ?? [])]);
            event.target.value = '';
          }}
        />
        <button
          type="button"
          onClick={() => photoInputRef.current?.click()}
          className="inline-flex h-8 items-center gap-1.5 rounded-full border border-border bg-card px-3 text-caption font-medium text-foreground transition-colors hover:bg-hover"
        >
          <ImagePlus className="size-3.5" aria-hidden="true" />
          Add photo
        </button>
        <button
          type="button"
          disabled={transcribing}
          aria-label={recorder.recording ? 'Stop recording' : 'Start recording'}
          onClick={() => void toggleRecording()}
          className={cn(
            'inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-caption font-medium transition-colors disabled:opacity-40',
            recorder.recording
              ? 'bg-destructive text-destructive-foreground'
              : 'border border-border bg-card text-foreground hover:bg-hover',
          )}
        >
          {recorder.recording ? (
            <Square className="size-3" aria-hidden="true" />
          ) : (
            <Mic className="size-3.5" aria-hidden="true" />
          )}
          {transcribing
            ? 'Transcribing…'
            : recorder.recording
              ? `Stop ${formatDuration(recorder.elapsedMs)}`
              : 'Record'}
        </button>
        <span className="text-caption text-muted-foreground">
          {dictationReady
            ? 'Dictation is on: recordings are transcribed by your provider.'
            : 'Voice notes save with the entry. Set up dictation in Settings → Journal to turn speech into text.'}
        </span>
        {recorder.error ? (
          <span role="alert" className="text-caption text-destructive-text">
            {recorder.error}
          </span>
        ) : null}
      </div>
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
          disabled={(!body.trim() && attachments.length === 0) || saving || transcribing || recorder.recording}
          onClick={() => void submit()}
          className="ml-auto inline-flex h-8 items-center rounded-full bg-primary px-4 text-body font-medium text-primary-foreground transition-colors hover:bg-primary-hover disabled:pointer-events-none disabled:opacity-40"
        >
          {editing ? 'Save changes' : 'Add note'}
        </button>
      </div>
    </section>
  );
}
