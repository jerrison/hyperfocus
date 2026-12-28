import { useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Camera, Image as ImageIcon, Mic, Square, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import {
  applyBraindump,
  createJournalEntry,
  parseBraindump,
  toDateKey,
  updateJournalEntry,
  type BraindumpDraft,
  type DateKey,
  type Goal,
  type GoalId,
  type JournalAttachment,
  type JournalEntry,
} from '@superfocus/core';
import { useLocalStore } from '../data/LocalStoreContext';
import { useAppSettings, useGoals } from '../data/queries';
import { cn } from '../lib/cn';
import { resolveGoalColors } from '../lib/goalColors';
import { goalIcon, Icon } from '../lib/icons';
import { useResolvedTheme } from '../state/uiStore';
import { dataUrlToPhotoAttachment, fileToPhotoAttachment } from './attachments';
import { formatDateChip, formatMinutesShort, useNow } from './ui';
import { useSpeechInput } from './useMobileNative';

const EMPTY_GOALS: Goal[] = [];

export interface BraindumpScreenProps {
  initialText?: string | null;
  initialImage?: string | null;
  onClose: () => void;
}

export function BraindumpScreen({ initialText, initialImage, onClose }: BraindumpScreenProps) {
  const store = useLocalStore();
  const queryClient = useQueryClient();
  const now = useNow(60_000);
  const todayKey = toDateKey(now);
  const goals = useGoals().data ?? EMPTY_GOALS;
  const appSettings = useAppSettings().data;
  const isDark = useResolvedTheme() === 'dark';

  const [text, setText] = useState(initialText ?? '');
  const [partial, setPartial] = useState('');
  const [drafts, setDrafts] = useState<BraindumpDraft[]>([]);
  const [skippedLines, setSkippedLines] = useState(0);
  const [attachments, setAttachments] = useState<JournalAttachment[]>([]);
  const [saving, setSaving] = useState(false);
  const [speechError, setSpeechError] = useState<string | null>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const screenshotInputRef = useRef<HTMLInputElement>(null);
  const savedEntryRef = useRef<JournalEntry | null>(null);

  useEffect(() => {
    if (initialText) setText(initialText);
  }, [initialText]);

  useEffect(() => {
    if (!initialImage) return;
    const attachment = dataUrlToPhotoAttachment(initialImage);
    if (!attachment) {
      toast("Couldn't read that shared image.");
      return;
    }
    setAttachments((current) =>
      current.some((item) => item.dataUrl === attachment.dataUrl) ? current : [...current, attachment],
    );
  }, [initialImage]);

  const speech = useSpeechInput({
    onPartial: (value) => setPartial(value),
    onFinal: (value) => {
      setText((current) => (current.trim() ? `${current.trim()} ${value}` : value));
      setPartial('');
    },
    onError: (message) => {
      setSpeechError(message);
      toast(message);
    },
    onEnd: () => setPartial(''),
  });

  const combinedText = partial ? (text.trim() ? `${text.trim()} ${partial}` : partial) : text;

  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (!combinedText.trim()) {
        setDrafts([]);
        setSkippedLines(0);
        return;
      }
      const parsed = parseBraindump(combinedText, {
        goals,
        todayKey,
        autoAssignGoals: appSettings?.time.autoAssignGoals ?? true,
      });
      setDrafts(parsed.drafts);
      setSkippedLines(parsed.skippedLines);
    }, 120);
    return () => window.clearTimeout(timer);
  }, [combinedText, goals, todayKey, appSettings?.time.autoAssignGoals]);

  const updateDraft = (key: string, patch: Partial<BraindumpDraft>) => {
    setDrafts((current) => current.map((draft) => (draft.key === key ? { ...draft, ...patch } : draft)));
  };

  const removeDraft = (key: string) => {
    setDrafts((current) => current.filter((draft) => draft.key !== key));
  };

  const addPhoto = async (file: File | undefined) => {
    if (!file) return;
    try {
      const attachment = await fileToPhotoAttachment(file);
      setAttachments((current) => [...current, attachment]);
    } catch {
      toast("Couldn't read that image.");
    }
  };

  const addTasks = async () => {
    const ready = drafts.filter((draft) => draft.title.trim().length > 0);
    if ((ready.length === 0 && attachments.length === 0) || saving) return;
    setSaving(true);
    try {
      if (attachments.length > 0 || savedEntryRef.current) {
        const body = combinedText.trim() || 'Brain dump';
        const entry = savedEntryRef.current
          ? updateJournalEntry(savedEntryRef.current, { body, date: todayKey, kind: 'note', title: 'Brain dump', attachments })
          : createJournalEntry({ body, date: todayKey, kind: 'note', title: 'Brain dump', attachments, now: new Date() });
        await store.journalEntries.save(entry);
        savedEntryRef.current = entry;
      }
      const created = ready.length > 0 ? await applyBraindump(store, ready) : [];
      await queryClient.invalidateQueries();
      if (created.length > 0) {
        toast(
          attachments.length > 0
            ? `Added ${created.length} ${created.length === 1 ? 'task' : 'tasks'} and saved the photo to Journal`
            : `Added ${created.length} ${created.length === 1 ? 'task' : 'tasks'} from your brain dump`,
        );
      } else {
        toast('Saved to Journal');
      }
      onClose();
    } catch {
      toast(attachments.length > 0 ? "Couldn't save that brain dump." : "Couldn't add those tasks.");
    } finally {
      setSaving(false);
    }
  };

  const goalOptions = useMemo(() => goals.filter((goal) => !goal.archived), [goals]);
  const goalById = new Map(goals.map((goal) => [goal.id, goal]));
  const readyCount = drafts.filter((draft) => draft.title.trim().length > 0).length;

  return (
    <section aria-label="Brain dump" className="flex h-full min-h-0 flex-1 flex-col bg-card">
      <header className="flex h-12 shrink-0 items-center justify-between gap-2 px-4">
        <button
          type="button"
          aria-label={speech.listening ? 'Stop listening' : 'Start listening'}
          onClick={() => {
            setSpeechError(null);
            void speech.toggle();
          }}
          className={cn(
            'flex size-9 items-center justify-center rounded-full',
            speech.listening ? 'bg-destructive text-destructive-foreground' : 'bg-secondary text-foreground',
          )}
        >
          {speech.listening ? <Square className="size-4" aria-hidden="true" /> : <Mic className="size-4" aria-hidden="true" />}
        </button>
        <h1 className="text-body font-semibold text-foreground">Brain dump</h1>
        <button
          type="button"
          aria-label="Close brain dump"
          onClick={onClose}
          className="flex size-9 items-center justify-center rounded-full bg-secondary text-foreground"
        >
          <X className="size-4" aria-hidden="true" />
        </button>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
        <textarea
          aria-label="Brain dump text"
          value={combinedText}
          rows={4}
          onChange={(event) => {
            setPartial('');
            setText(event.target.value);
          }}
          placeholder="Say what's on your plate… e.g. two hours on the brand guidelines tomorrow morning, then call Mom on Sunday"
          className="w-full resize-none rounded-xl border border-border bg-card px-3 py-2.5 text-body text-foreground outline-none placeholder:text-muted-foreground"
        />
        {speech.listening ? (
          <p className="mt-1.5 flex items-center gap-1.5 text-caption text-muted-foreground">
            <span className="size-2 animate-pulse rounded-full bg-destructive" />
            Listening…
          </p>
        ) : null}
        {speechError ? <p className="mt-1.5 text-caption text-muted-foreground">{speechError}</p> : null}

        <div className="mt-2 flex flex-wrap items-center gap-2">
          <input
            ref={photoInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            aria-label="Brain dump photo"
            onChange={(event) => {
              void addPhoto(event.target.files?.[0]);
              event.target.value = '';
            }}
          />
          <input
            ref={screenshotInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            aria-label="Brain dump screenshot"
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
            <Camera className="size-4" aria-hidden="true" />
            Photo
          </button>
          <button
            type="button"
            onClick={() => screenshotInputRef.current?.click()}
            className="inline-flex h-9 items-center gap-1.5 rounded-full border border-border bg-card px-3 text-caption font-medium text-foreground"
          >
            <ImageIcon className="size-4" aria-hidden="true" />
            Screenshot
          </button>
        </div>
        {attachments.length > 0 ? (
          <div className="mt-2 flex flex-wrap gap-2">
            {attachments.map((attachment) => (
              <div key={attachment.id} className="relative">
                <img src={attachment.dataUrl} alt={attachment.name} className="size-16 rounded-lg object-cover" />
                <button
                  type="button"
                  aria-label="Remove image"
                  onClick={() => setAttachments((current) => current.filter((item) => item.id !== attachment.id))}
                  className="absolute -top-1.5 -right-1.5 flex size-5 items-center justify-center rounded-full bg-primary text-primary-foreground"
                >
                  <X className="size-3" aria-hidden="true" />
                </button>
              </div>
            ))}
          </div>
        ) : null}

        <div className="mt-4 flex items-center justify-between">
          <p className="text-caption font-medium tracking-wide text-muted-foreground uppercase">
            {drafts.length} {drafts.length === 1 ? 'task' : 'tasks'}
          </p>
          {skippedLines > 0 ? <p className="text-caption text-muted-foreground">Some lines may be missing.</p> : null}
        </div>
        {drafts.length === 0 ? (
          <p className="mt-2 rounded-xl border border-dashed border-border px-4 py-6 text-center text-body text-muted-foreground">
            Talk or type. Tasks appear here as you go.
          </p>
        ) : (
          <ul aria-label="Brain dump drafts" className="mt-2 flex flex-col gap-2">
            {drafts.map((draft) => {
              const goal = draft.goalId ? goalById.get(draft.goalId) : undefined;
              const colors = resolveGoalColors(goal?.color, isDark);
              return (
                <li key={draft.key} className="rounded-xl border border-border bg-card p-2.5 shadow-sm">
                  <div className="flex items-center gap-2">
                    <span
                      className="flex size-8 shrink-0 items-center justify-center rounded-lg"
                      style={{ backgroundColor: colors.eventColor, color: colors.textColor }}
                    >
                      <Icon icon={goalIcon(goal?.icon ?? 'inbox')} size={15} />
                    </span>
                    <input
                      aria-label="Draft task title"
                      value={draft.title}
                      onChange={(event) => updateDraft(draft.key, { title: event.target.value })}
                      className="h-9 min-w-0 flex-1 rounded-lg border border-transparent bg-transparent px-1 text-body font-medium text-foreground outline-none focus-visible:border-border"
                    />
                    <button
                      type="button"
                      aria-label={`Remove draft ${draft.title}`}
                      onClick={() => removeDraft(draft.key)}
                      className="flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground"
                    >
                      <Trash2 className="size-4" aria-hidden="true" />
                    </button>
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-2 pl-10">
                    {draft.deadline ? (
                      <span className="rounded-md bg-secondary px-2 py-1 text-caption text-muted-foreground">
                        {formatDateChip(draft.deadline, todayKey)}
                      </span>
                    ) : null}
                    {draft.estimatedMinutes ? (
                      <span className="rounded-md bg-secondary px-2 py-1 text-caption text-muted-foreground">
                        {formatMinutesShort(draft.estimatedMinutes)}
                      </span>
                    ) : null}
                    <select
                      aria-label="Draft goal"
                      value={draft.goalId ?? ''}
                      onChange={(event) => {
                        const goalId = (event.target.value || null) as GoalId | null;
                        const nextGoal = goalOptions.find((item) => item.id === goalId);
                        updateDraft(draft.key, { goalId, goalName: nextGoal?.name ?? null });
                      }}
                      className="h-7 rounded-md border border-border bg-card px-1.5 text-caption text-foreground"
                    >
                      <option value="">No goal</option>
                      {goalOptions.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.name}
                        </option>
                      ))}
                    </select>
                    <input
                      type="number"
                      min={5}
                      step={5}
                      aria-label="Draft estimate"
                      value={draft.estimatedMinutes ?? ''}
                      onChange={(event) =>
                        updateDraft(draft.key, { estimatedMinutes: event.target.value ? Number(event.target.value) : null })
                      }
                      placeholder="min"
                      className="h-7 w-16 rounded-md border border-border bg-card px-1.5 text-caption text-foreground"
                    />
                    <input
                      type="date"
                      aria-label="Draft deadline"
                      value={draft.deadline ?? ''}
                      onChange={(event) =>
                        updateDraft(draft.key, { deadline: (event.target.value || null) as DateKey | null })
                      }
                      className="h-7 rounded-md border border-border bg-card px-1.5 text-caption text-foreground"
                    />
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-2 border-t border-border-subtle px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
        <button
          type="button"
          aria-label={speech.listening ? 'Stop listening' : 'Start listening'}
          onClick={() => {
            setSpeechError(null);
            void speech.toggle();
          }}
          className={cn(
            'flex size-11 items-center justify-center rounded-full',
            speech.listening ? 'bg-destructive text-destructive-foreground' : 'bg-secondary text-foreground',
          )}
        >
          {speech.listening ? <Square className="size-4" aria-hidden="true" /> : <Mic className="size-5" aria-hidden="true" />}
        </button>
        <button
          type="button"
          disabled={saving || (readyCount === 0 && attachments.length === 0)}
          onClick={() => void addTasks()}
          className="h-11 flex-1 rounded-full bg-primary text-body font-medium text-primary-foreground disabled:opacity-40"
        >
          {readyCount > 0 ? `Add ${readyCount} ${readyCount === 1 ? 'task' : 'tasks'}` : attachments.length > 0 ? 'Save to Journal' : 'Add 0 tasks'}
        </button>
      </div>
    </section>
  );
}
