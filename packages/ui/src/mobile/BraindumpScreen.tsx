import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { CalendarDays, Camera, Clock, Image as ImageIcon, Mic, Square, Target, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import {
  addDays,
  applyBraindump,
  createJournalEntry,
  parseBraindump,
  toDateKey,
  updateJournalEntry,
  type BraindumpDraft,
  type BraindumpHighlight,
  type BraindumpHighlightKind,
  type DateKey,
  type Goal,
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
import { useNative, useSpeechInput } from './useMobileNative';

const EMPTY_GOALS: Goal[] = [];

const ESTIMATE_OPTIONS = [15, 30, 45, 60, 90, 120] as const;

type DraftField = 'goal' | 'estimate' | 'deadline';

const HIGHLIGHT_CLASSES: Record<BraindumpHighlightKind, string> = {
  title: 'rounded-sm bg-muted/70',
  date: 'rounded-sm bg-primary/20',
  duration: 'rounded-sm bg-warning/25',
  goal: 'rounded-sm bg-success/20',
};

function chipClass(active: boolean): string {
  return cn(
    'inline-flex items-center rounded-full border px-3 text-caption font-medium transition-colors',
    active ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-card text-foreground',
  );
}

function TranscriptHighlights({ text, highlights }: { text: string; highlights: readonly BraindumpHighlight[] }) {
  const ordered = [...highlights].sort((left, right) => left.start - right.start || left.end - right.end);
  const parts: ReactNode[] = [];
  let cursor = 0;
  for (const item of ordered) {
    const start = Math.max(cursor, Math.min(item.start, text.length));
    const end = Math.max(start, Math.min(item.end, text.length));
    if (end <= start) continue;
    if (start > cursor) parts.push(text.slice(cursor, start));
    parts.push(
      <mark
        key={`${item.draftKey}:${item.kind}:${item.start}`}
        data-highlight-kind={item.kind}
        className={cn('text-foreground', HIGHLIGHT_CLASSES[item.kind])}
      >
        {text.slice(start, end)}
      </mark>,
    );
    cursor = end;
  }
  if (cursor < text.length) parts.push(text.slice(cursor));
  return <>{parts}</>;
}

export interface BraindumpScreenProps {
  initialText?: string | null;
  initialImage?: string | null;
  onClose: () => void;
}

export function BraindumpScreen({ initialText, initialImage, onClose }: BraindumpScreenProps) {
  const store = useLocalStore();
  const queryClient = useQueryClient();
  const native = useNative();
  const now = useNow(60_000);
  const todayKey = toDateKey(now);
  const goals = useGoals().data ?? EMPTY_GOALS;
  const appSettings = useAppSettings().data;
  const isDark = useResolvedTheme() === 'dark';

  const [text, setText] = useState(initialText ?? '');
  const [partial, setPartial] = useState('');
  const [drafts, setDrafts] = useState<BraindumpDraft[]>([]);
  const [highlights, setHighlights] = useState<BraindumpHighlight[]>([]);
  const [skippedLines, setSkippedLines] = useState(0);
  const [attachments, setAttachmentsState] = useState<JournalAttachment[]>([]);
  const [saving, setSaving] = useState(false);
  const [speechError, setSpeechError] = useState<string | null>(null);
  const [ocrBusy, setOcrBusy] = useState(false);
  const [ocrNote, setOcrNote] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ key: string; field: DraftField } | null>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const screenshotInputRef = useRef<HTMLInputElement>(null);
  const savedEntryRef = useRef<JournalEntry | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const ocrQueueRef = useRef<Promise<void>>(Promise.resolve());
  const ocrSeenRef = useRef(new Set<string>());
  const ocrPendingRef = useRef(0);
  const attachmentsRef = useRef<JournalAttachment[]>([]);
  const setAttachments = (updater: JournalAttachment[] | ((current: JournalAttachment[]) => JournalAttachment[])) => {
    const next = typeof updater === 'function' ? updater(attachmentsRef.current) : updater;
    attachmentsRef.current = next;
    setAttachmentsState(next);
  };
  const draftOverridesRef = useRef(new Map<string, Partial<BraindumpDraft>>());
  const removedDraftKeysRef = useRef(new Set<string>());
  const lastCombinedTextRef = useRef<string | null>(null);

  useEffect(() => {
    if (initialText) setText(initialText);
  }, [initialText]);

  const runOcr = useCallback(
    (dataUrl: string) => {
      if (ocrSeenRef.current.has(dataUrl)) return;
      ocrSeenRef.current.add(dataUrl);
      ocrPendingRef.current += 1;
      setOcrBusy(true);
      ocrQueueRef.current = ocrQueueRef.current.then(async () => {
        setOcrNote('Reading text from the image…');
        try {
          const result = await native.recognizeText(dataUrl);
          if (!attachmentsRef.current.some((item) => item.dataUrl === dataUrl)) {
            ocrSeenRef.current.delete(dataUrl);
            setOcrNote(null);
            return;
          }
          if (!result.available) {
            ocrSeenRef.current.delete(dataUrl);
            setOcrNote("Text recognition isn't available here. The image will be saved with your Journal entry.");
            return;
          }
          const recognized = result.text.replace(/\r\n/g, '\n').trim();
          if (!recognized) {
            setOcrNote('No text found in that image. It will be saved with your Journal entry.');
            return;
          }
          setText((current) => (current.trim() ? `${current.trim()}\n${recognized}` : recognized));
          setOcrNote('Text added from the image. Edit it above before adding tasks.');
        } catch {
          ocrSeenRef.current.delete(dataUrl);
          setOcrNote("Couldn't read text from that image. It will be saved with your Journal entry.");
        } finally {
          ocrPendingRef.current -= 1;
          setOcrBusy(ocrPendingRef.current > 0);
        }
      });
    },
    [native],
  );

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
    runOcr(attachment.dataUrl);
  }, [initialImage, runOcr]);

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
        lastCombinedTextRef.current = combinedText;
        draftOverridesRef.current.clear();
        removedDraftKeysRef.current.clear();
        setDrafts([]);
        setHighlights([]);
        setSkippedLines(0);
        return;
      }
      if (lastCombinedTextRef.current !== combinedText) {
        lastCombinedTextRef.current = combinedText;
        draftOverridesRef.current.clear();
        removedDraftKeysRef.current.clear();
      }
      const parsed = parseBraindump(combinedText, {
        goals,
        todayKey,
        autoAssignGoals: appSettings?.time.autoAssignGoals ?? true,
      });
      const nextDrafts = parsed.drafts
        .filter((draft) => !removedDraftKeysRef.current.has(draft.key))
        .map((draft) => {
          const override = draftOverridesRef.current.get(draft.key);
          return override ? { ...draft, ...override } : draft;
        });
      setDrafts(nextDrafts);
      setHighlights(parsed.highlights);
      setSkippedLines(parsed.skippedLines);
    }, 120);
    return () => window.clearTimeout(timer);
  }, [combinedText, goals, todayKey, appSettings?.time.autoAssignGoals]);

  useEffect(() => {
    if (overlayRef.current && textareaRef.current) {
      overlayRef.current.scrollTop = textareaRef.current.scrollTop;
    }
  }, [combinedText]);

  const updateDraft = (key: string, patch: Partial<BraindumpDraft>) => {
    draftOverridesRef.current.set(key, { ...(draftOverridesRef.current.get(key) ?? {}), ...patch });
    setDrafts((current) => current.map((draft) => (draft.key === key ? { ...draft, ...patch } : draft)));
  };

  const removeDraft = (key: string) => {
    removedDraftKeysRef.current.add(key);
    draftOverridesRef.current.delete(key);
    setDrafts((current) => current.filter((draft) => draft.key !== key));
    setEditing((current) => (current?.key === key ? null : current));
  };

  const addPhoto = async (file: File | undefined) => {
    if (!file) return;
    try {
      const attachment = await fileToPhotoAttachment(file);
      setAttachments((current) => [...current, attachment]);
      runOcr(attachment.dataUrl);
    } catch {
      toast("Couldn't read that image.");
    }
  };

  const addTasks = async () => {
    const ready = drafts.filter((draft) => draft.title.trim().length > 0);
    if ((ready.length === 0 && attachments.length === 0) || saving || ocrBusy) return;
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
  const draftKeys = useMemo(() => new Set(drafts.map((draft) => draft.key)), [drafts]);
  const visibleHighlights = useMemo(
    () => highlights.filter((item) => draftKeys.has(item.draftKey)),
    [draftKeys, highlights],
  );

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
        <div className="relative">
          <div
            ref={overlayRef}
            aria-hidden="true"
            data-testid="brain-dump-highlights"
            className={cn(
              'pointer-events-none absolute inset-0 overflow-hidden rounded-xl border border-transparent px-3 py-2.5 text-body break-words whitespace-pre-wrap text-foreground',
              !combinedText && 'invisible',
            )}
          >
            {combinedText ? <TranscriptHighlights text={combinedText} highlights={visibleHighlights} /> : null}
            {'\n'}
          </div>
          <textarea
            ref={textareaRef}
            aria-label="Brain dump text"
            value={combinedText}
            rows={4}
            onChange={(event) => {
              setPartial('');
              setText(event.target.value);
            }}
            onScroll={(event) => {
              if (overlayRef.current) overlayRef.current.scrollTop = event.currentTarget.scrollTop;
            }}
            placeholder="Say what's on your plate… e.g. two hours on the brand guidelines tomorrow morning, then call Mom on Sunday"
            className={cn(
              'relative w-full resize-none rounded-xl border border-border bg-transparent px-3 py-2.5 text-body text-foreground outline-none placeholder:text-muted-foreground',
              combinedText && 'text-transparent [caret-color:var(--foreground)] selection:bg-primary/25',
            )}
          />
        </div>
        {speech.listening ? (
          <p className="mt-1.5 flex items-center gap-1.5 text-caption text-muted-foreground">
            <span className="size-2 animate-pulse rounded-full bg-destructive" />
            Listening…
          </p>
        ) : null}
        {speechError ? <p className="mt-1.5 text-caption text-muted-foreground">{speechError}</p> : null}
        {ocrBusy || ocrNote ? (
          <p role="status" aria-live="polite" className="mt-1.5 text-caption text-muted-foreground">
            {ocrBusy ? 'Reading text from the image…' : ocrNote}
          </p>
        ) : null}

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
              const editingField = editing?.key === draft.key ? editing.field : null;
              const goalLabel = goal?.name ?? 'No goal';
              const estimateLabel = draft.estimatedMinutes ? formatMinutesShort(draft.estimatedMinutes) : '';
              const deadlineLabel = draft.deadline ? formatDateChip(draft.deadline, todayKey) : '';
              const toggleField = (field: DraftField) =>
                setEditing((current) => (current?.key === draft.key && current.field === field ? null : { key: draft.key, field }));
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
                    <button
                      type="button"
                      aria-label={`Draft goal: ${goalLabel}`}
                      aria-expanded={editingField === 'goal'}
                      onClick={() => toggleField('goal')}
                      className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface-2 px-2.5 text-caption font-medium text-foreground"
                    >
                      <Target className="size-3.5 text-muted-foreground" aria-hidden="true" />
                      {goalLabel}
                    </button>
                    <button
                      type="button"
                      aria-label={`Draft estimate: ${estimateLabel || 'None'}`}
                      aria-expanded={editingField === 'estimate'}
                      onClick={() => toggleField('estimate')}
                      className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface-2 px-2.5 text-caption font-medium text-foreground"
                    >
                      <Clock className="size-3.5 text-muted-foreground" aria-hidden="true" />
                      {estimateLabel || 'No estimate'}
                    </button>
                    <button
                      type="button"
                      aria-label={`Draft deadline: ${deadlineLabel || 'None'}`}
                      aria-expanded={editingField === 'deadline'}
                      onClick={() => toggleField('deadline')}
                      className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface-2 px-2.5 text-caption font-medium text-foreground"
                    >
                      <CalendarDays className="size-3.5 text-muted-foreground" aria-hidden="true" />
                      {deadlineLabel || 'No deadline'}
                    </button>
                  </div>
                  {editingField === 'goal' ? (
                    <div
                      role="group"
                      aria-label="Choose draft goal"
                      className="mt-2 flex flex-wrap gap-2 rounded-lg border border-border bg-surface-1 p-2"
                    >
                      <button
                        type="button"
                        aria-pressed={!draft.goalId}
                        onClick={() => {
                          updateDraft(draft.key, { goalId: null, goalName: null });
                          setEditing(null);
                        }}
                        className={chipClass(!draft.goalId)}
                      >
                        No goal
                      </button>
                      {goalOptions.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          aria-pressed={draft.goalId === item.id}
                          onClick={() => {
                            updateDraft(draft.key, { goalId: item.id, goalName: item.name });
                            setEditing(null);
                          }}
                          className={chipClass(draft.goalId === item.id)}
                        >
                          {item.name}
                        </button>
                      ))}
                    </div>
                  ) : null}
                  {editingField === 'estimate' ? (
                    <div
                      role="group"
                      aria-label="Edit draft estimate"
                      className="mt-2 flex flex-col gap-2 rounded-lg border border-border bg-surface-1 p-2"
                    >
                      <div className="flex flex-wrap gap-2">
                        {ESTIMATE_OPTIONS.map((minutes) => (
                          <button
                            key={minutes}
                            type="button"
                            aria-pressed={draft.estimatedMinutes === minutes}
                            onClick={() => {
                              updateDraft(draft.key, { estimatedMinutes: minutes });
                              setEditing(null);
                            }}
                            className={chipClass(draft.estimatedMinutes === minutes)}
                          >
                            {formatMinutesShort(minutes)}
                          </button>
                        ))}
                        <button
                          type="button"
                          aria-pressed={!draft.estimatedMinutes}
                          onClick={() => {
                            updateDraft(draft.key, { estimatedMinutes: null });
                            setEditing(null);
                          }}
                          className={chipClass(!draft.estimatedMinutes)}
                        >
                          No estimate
                        </button>
                      </div>
                      <div className="flex items-center gap-2">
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
                          placeholder="Minutes"
                          className="h-11 w-24 rounded-lg border border-border bg-card px-2 text-body text-foreground"
                        />
                        <button
                          type="button"
                          onClick={() => setEditing(null)}
                          className="h-11 rounded-full bg-secondary px-3 text-caption font-medium text-foreground"
                        >
                          Done
                        </button>
                      </div>
                    </div>
                  ) : null}
                  {editingField === 'deadline' ? (
                    <div
                      role="group"
                      aria-label="Edit draft deadline"
                      className="mt-2 flex flex-col gap-2 rounded-lg border border-border bg-surface-1 p-2"
                    >
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          aria-pressed={draft.deadline === todayKey}
                          onClick={() => {
                            updateDraft(draft.key, { deadline: todayKey });
                            setEditing(null);
                          }}
                          className={chipClass(draft.deadline === todayKey)}
                        >
                          Today
                        </button>
                        <button
                          type="button"
                          aria-pressed={draft.deadline === addDays(todayKey, 1)}
                          onClick={() => {
                            updateDraft(draft.key, { deadline: addDays(todayKey, 1) });
                            setEditing(null);
                          }}
                          className={chipClass(draft.deadline === addDays(todayKey, 1))}
                        >
                          Tomorrow
                        </button>
                        <button
                          type="button"
                          aria-pressed={draft.deadline === addDays(todayKey, 7)}
                          onClick={() => {
                            updateDraft(draft.key, { deadline: addDays(todayKey, 7) });
                            setEditing(null);
                          }}
                          className={chipClass(draft.deadline === addDays(todayKey, 7))}
                        >
                          Next week
                        </button>
                        <button
                          type="button"
                          aria-pressed={!draft.deadline}
                          onClick={() => {
                            updateDraft(draft.key, { deadline: null });
                            setEditing(null);
                          }}
                          className={chipClass(!draft.deadline)}
                        >
                          No deadline
                        </button>
                      </div>
                      <div className="flex items-center gap-2">
                        <input
                          type="date"
                          aria-label="Draft deadline"
                          value={draft.deadline ?? ''}
                          onChange={(event) =>
                            updateDraft(draft.key, { deadline: (event.target.value || null) as DateKey | null })
                          }
                          className="h-11 rounded-lg border border-border bg-card px-2 text-body text-foreground"
                        />
                        <button
                          type="button"
                          onClick={() => setEditing(null)}
                          className="h-11 rounded-full bg-secondary px-3 text-caption font-medium text-foreground"
                        >
                          Done
                        </button>
                      </div>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-2 border-t border-border-subtle px-4 pt-3 pb-3">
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
          disabled={saving || ocrBusy || (readyCount === 0 && attachments.length === 0)}
          onClick={() => void addTasks()}
          className="h-11 flex-1 rounded-full bg-primary text-body font-medium text-primary-foreground disabled:opacity-40"
        >
          {readyCount > 0 ? `Add ${readyCount} ${readyCount === 1 ? 'task' : 'tasks'}` : attachments.length > 0 ? 'Save to Journal' : 'Add 0 tasks'}
        </button>
      </div>
    </section>
  );
}
