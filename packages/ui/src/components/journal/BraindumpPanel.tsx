import { useEffect, useRef, useState } from 'react';
import { ImagePlus, Mic, Sparkles, Square, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import {
  applyBraindump,
  createJournalEntry,
  isTranscriptionConfigured,
  parseBraindump,
  toDateKey,
  transcribeAudio,
  updateJournalEntry,
  type BraindumpDraft,
  type DateKey,
  type GoalId,
  type JournalAttachment,
  type JournalEntry,
  type Task,
} from '@superfocus/core';
import { useLocalStore } from '../../data/LocalStoreContext';
import { useAppSettings, useGoals, useSaveJournalEntry } from '../../data/queries';
import { cn } from '../../lib/cn';
import { fileToPhotoAttachment } from '../../lib/attachments';
import { useVoiceRecorder } from '../../lib/voiceRecorder';

export interface BraindumpPanelProps {
  onCreated?: (tasks: Task[]) => void;
  onClose?: () => void;
}

type Phase = 'idle' | 'reading' | 'ready';

const DESKTOP_MAX_RECORDING_MS = 120_000;

function formatDuration(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

export function BraindumpPanel({ onCreated, onClose }: BraindumpPanelProps) {
  const store = useLocalStore();
  const goals = useGoals().data ?? [];
  const appSettings = useAppSettings().data;
  const saveEntry = useSaveJournalEntry();
  const transcription = appSettings?.journal.transcription;
  const dictationReady = isTranscriptionConfigured(transcription);
  const [text, setText] = useState('');
  const [phase, setPhase] = useState<Phase>('idle');
  const [drafts, setDrafts] = useState<BraindumpDraft[]>([]);
  const [skippedLines, setSkippedLines] = useState(0);
  const [attachments, setAttachments] = useState<JournalAttachment[]>([]);
  const [saving, setSaving] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const savedEntryRef = useRef<JournalEntry | null>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const recorder = useVoiceRecorder({ maxDurationMs: DESKTOP_MAX_RECORDING_MS });

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const turnIntoTasks = () => {
    if ((!text.trim() && attachments.length === 0) || phase === 'reading') return;
    if (!text.trim()) {
      setDrafts([]);
      setSkippedLines(0);
      setPhase('ready');
      return;
    }
    setPhase('reading');
    const parsed = parseBraindump(text, {
      goals,
      todayKey: toDateKey(new Date()),
      autoAssignGoals: appSettings?.time.autoAssignGoals ?? true,
    });
    timerRef.current = setTimeout(() => {
      setDrafts(parsed.drafts);
      setSkippedLines(parsed.skippedLines);
      setPhase('ready');
    }, 120);
  };

  const updateDraft = (key: string, patch: Partial<BraindumpDraft>) => {
    setDrafts((current) => current.map((draft) => (draft.key === key ? { ...draft, ...patch } : draft)));
  };

  const removeDraft = (key: string) => {
    setDrafts((current) => current.filter((draft) => draft.key !== key));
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
    if (added.length > 0) {
      setAttachments((current) => [...current, ...added]);
    }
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
        const dictated = await transcribeAudio({
          audio: recording.blob,
          fileName: recording.fileName,
          mimeType: recording.mimeType,
          settings: transcription,
        });
        setText((current) => (current.trim() ? `${current.trim()} ${dictated}` : dictated));
        setPhase('idle');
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

  const reset = () => {
    setText('');
    setDrafts([]);
    setSkippedLines(0);
    setAttachments([]);
    setPhase('idle');
    savedEntryRef.current = null;
  };

  const persistEntry = async (body: string) => {
    const date = toDateKey(new Date());
    const entry = savedEntryRef.current
      ? updateJournalEntry(savedEntryRef.current, { body, date, kind: 'note', title: 'Brain dump', attachments })
      : createJournalEntry({ body, date, kind: 'note', title: 'Brain dump', attachments, now: new Date() });
    await saveEntry.mutateAsync(entry);
    savedEntryRef.current = entry;
  };

  const saveToJournal = async () => {
    if (attachments.length === 0 || saving || transcribing || recorder.recording) return;
    setSaving(true);
    try {
      await persistEntry(text.trim() || 'Brain dump');
      toast('Saved to Journal');
      reset();
      onCreated?.([]);
    } catch {
      toast("Couldn't save that brain dump.");
    } finally {
      setSaving(false);
    }
  };

  const addTasks = async () => {
    const ready = drafts.filter((draft) => draft.title.trim().length > 0);
    if ((ready.length === 0 && attachments.length === 0) || saving || transcribing || recorder.recording) return;
    setSaving(true);
    try {
      if (attachments.length > 0 || savedEntryRef.current) {
        await persistEntry(text.trim() || 'Brain dump');
      }
      const created = ready.length > 0 ? await applyBraindump(store, ready) : [];
      if (created.length > 0) {
        toast(
          attachments.length > 0
            ? `Added ${created.length} ${created.length === 1 ? 'task' : 'tasks'} and saved the photo to Journal`
            : `Added ${created.length} ${created.length === 1 ? 'task' : 'tasks'} from your brain dump`,
        );
      } else {
        toast('Saved to Journal');
      }
      reset();
      onCreated?.(created);
    } catch {
      toast(attachments.length > 0 ? "Couldn't save that brain dump." : "Couldn't add those tasks.");
    } finally {
      setSaving(false);
    }
  };

  const goalOptions = goals.filter((goal) => !goal.archived);
  const hasPhotos = attachments.some((attachment) => attachment.kind === 'photo');

  return (
    <section aria-label="Brain dump" data-tour="braindump" className="rounded-xl border border-border bg-card p-4 shadow-sm">
      <div className="mb-2 flex items-start justify-between gap-2">
        <div>
          <h2 className="flex items-center gap-1.5 text-body font-semibold text-foreground">
            <Sparkles className="size-4 text-coach" aria-hidden="true" />
            Brain dump
          </h2>
          <p className="text-caption text-muted-foreground">Say what&apos;s on your plate. Your coach turns it into tasks.</p>
        </div>
        {onClose ? (
          <button
            type="button"
            onClick={onClose}
            className="rounded-full px-2.5 py-1 text-caption font-medium text-muted-foreground transition-colors hover:bg-hover hover:text-foreground"
          >
            Close
          </button>
        ) : null}
      </div>
      <textarea
        aria-label="Brain dump text"
        value={text}
        rows={4}
        placeholder="e.g. Backtest PMT strategy v4 for 90 min by friday, email Sam about the invoice tomorrow"
        onChange={(event) => {
          setText(event.target.value);
          if (phase === 'ready') setPhase('idle');
        }}
        className="w-full resize-y rounded-lg border border-border bg-card px-3 py-2 text-body text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-focus"
      />
      {attachments.length > 0 ? (
        <div className="mt-2 flex flex-col gap-2" aria-label="Brain dump attachments">
          {hasPhotos ? (
            <div className="flex flex-wrap gap-2">
              {attachments
                .filter((attachment) => attachment.kind === 'photo')
                .map((attachment) => (
                  <div key={attachment.id} className="relative">
                    <img
                      src={attachment.dataUrl}
                      alt={attachment.name || 'Brain dump photo'}
                      className="size-16 rounded-lg border border-border object-cover"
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
              <div key={attachment.id} className="flex items-center gap-2 rounded-lg border border-border-subtle bg-surface-1 p-2">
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
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <input
          ref={photoInputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp,image/gif"
          multiple
          className="hidden"
          aria-label="Brain dump image"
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
          Add screenshot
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
          {transcribing ? 'Transcribing…' : recorder.recording ? `Stop ${formatDuration(recorder.elapsedMs)}` : 'Dictate'}
        </button>
        <button
          type="button"
          disabled={(!text.trim() && attachments.length === 0) || phase === 'reading'}
          onClick={turnIntoTasks}
          className="inline-flex h-8 items-center gap-1.5 rounded-full bg-primary px-3.5 text-body font-medium text-primary-foreground transition-colors hover:bg-primary-hover disabled:pointer-events-none disabled:opacity-40"
        >
          {phase === 'reading' ? 'Reading your dump…' : 'Turn into tasks'}
        </button>
        {attachments.length > 0 ? (
          <button
            type="button"
            disabled={saving || transcribing || recorder.recording}
            onClick={() => void saveToJournal()}
            className="inline-flex h-8 items-center rounded-full border border-border bg-card px-3.5 text-body font-medium text-foreground transition-colors hover:bg-hover disabled:pointer-events-none disabled:opacity-40"
          >
            Save to Journal
          </button>
        ) : null}
        {phase === 'ready' && drafts.length === 0 ? (
          <span className="text-caption text-muted-foreground">
            {text.trim() ? 'No tasks found.' : 'Saved with your Journal entry when you save it.'}
          </span>
        ) : null}
        {phase === 'ready' && drafts.length > 0 && skippedLines > 0 ? (
          <span className="text-caption text-muted-foreground">Some tasks may be missing.</span>
        ) : null}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <span className="text-caption text-muted-foreground">
          {dictationReady
            ? 'Dictation is on: recordings are transcribed by your provider.'
            : 'Screenshots and voice notes save with a Journal entry. Set up dictation in Settings → Journal to turn speech into text.'}
        </span>
        {recorder.error ? (
          <span role="alert" className="text-caption text-destructive-text">
            {recorder.error}
          </span>
        ) : null}
      </div>
      {phase === 'ready' && drafts.length > 0 ? (
        <div className="mt-3 flex flex-col gap-2">
          <ul className="flex flex-col gap-2" aria-label="Brain dump drafts">
            {drafts.map((draft) => (
              <li key={draft.key} className="rounded-lg border border-border-subtle bg-surface-1 p-2.5">
                <div className="flex items-center gap-2">
                  <input
                    aria-label="Draft task title"
                    value={draft.title}
                    onChange={(event) => updateDraft(draft.key, { title: event.target.value })}
                    className="h-8 min-w-0 flex-1 rounded-lg border border-border bg-card px-2 text-body text-foreground outline-none focus-visible:border-focus"
                  />
                  <button
                    type="button"
                    aria-label={`Remove draft ${draft.title}`}
                    onClick={() => removeDraft(draft.key)}
                    className="flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-hover hover:text-foreground"
                  >
                    <Trash2 className="size-3.5" aria-hidden="true" />
                  </button>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <select
                    aria-label="Draft goal"
                    value={draft.goalId ?? ''}
                    onChange={(event) => {
                      const goalId = (event.target.value || null) as GoalId | null;
                      const goal = goalOptions.find((item) => item.id === goalId);
                      updateDraft(draft.key, { goalId, goalName: goal?.name ?? null });
                    }}
                    className="h-7 max-w-[180px] rounded-lg border border-border bg-card px-2 text-caption text-foreground outline-none focus-visible:border-focus"
                  >
                    <option value="">No goal</option>
                    {goalOptions.map((goal) => (
                      <option key={goal.id} value={goal.id}>
                        {goal.name}
                      </option>
                    ))}
                  </select>
                  <label className="flex items-center gap-1 text-caption text-muted-foreground">
                    Est.
                    <input
                      type="number"
                      min={5}
                      step={5}
                      aria-label="Draft estimate"
                      value={draft.estimatedMinutes ?? ''}
                      onChange={(event) =>
                        updateDraft(draft.key, {
                          estimatedMinutes: event.target.value ? Number(event.target.value) : null,
                        })
                      }
                      className="h-7 w-16 rounded-lg border border-border bg-card px-2 text-caption text-foreground outline-none focus-visible:border-focus"
                    />
                    min
                  </label>
                  <label className="flex items-center gap-1 text-caption text-muted-foreground">
                    Due
                    <input
                      type="date"
                      aria-label="Draft deadline"
                      value={draft.deadline ?? ''}
                      onChange={(event) =>
                        updateDraft(draft.key, { deadline: (event.target.value || null) as DateKey | null })
                      }
                      className="h-7 rounded-lg border border-border bg-card px-2 text-caption text-foreground outline-none focus-visible:border-focus"
                    />
                  </label>
                </div>
              </li>
            ))}
          </ul>
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              disabled={saving || transcribing || recorder.recording || drafts.every((draft) => !draft.title.trim())}
              onClick={() => void addTasks()}
              className={cn(
                'inline-flex h-8 items-center rounded-full bg-primary px-4 text-body font-medium text-primary-foreground transition-colors hover:bg-primary-hover disabled:pointer-events-none disabled:opacity-40',
              )}
            >
              Add {drafts.filter((draft) => draft.title.trim()).length}{' '}
              {drafts.filter((draft) => draft.title.trim()).length === 1 ? 'task' : 'tasks'}
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
