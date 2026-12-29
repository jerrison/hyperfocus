import { useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { FileText, History, Image as ImageIcon, Mic, Plus, Send, Sparkles, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import {
  COACH_SUGGESTIONS,
  activeSeason,
  answerSync,
  appendCoachMessage,
  applyCoachProposal,
  askCoach,
  computeCoachRead,
  deleteCoachThread,
  ensureCoachSyncs,
  markReportNoticeRead,
  reportKindLabel,
  startSync,
  toDateKey,
  type Block,
  type CoachContext,
  type CoachMemoryEntry,
  type CoachMessage,
  type CoachProposal,
  type CoachSync,
  type CoachThread,
  type FocusSession,
  type Goal,
  type JournalAttachment,
  type Milestone,
  type Season,
  type SyncSession,
  type Task,
} from '@superfocus/core';
import { useLocalStore } from '../data/LocalStoreContext';
import {
  useAppSettings,
  useBlocks,
  useCoachMemory,
  useCoachMessages,
  useCoachReports,
  useCoachSyncs,
  useCoachThreads,
  useFocusSessions,
  useGoals,
  useMilestones,
  useSeasons,
  useSyncSessions,
  useTasks,
} from '../data/queries';
import { cn } from '../lib/cn';
import { coachGoalTone, coachReadTone } from '../lib/coachTone';
import { useUiStore } from '../state/uiStore';
import { fileToPhotoAttachment } from './attachments';
import { ReportDetail } from '../components/coach/ReportDetail';
import { AvatarButton, Sheet, useNow } from './ui';
import { useSpeechInput } from './useMobileNative';

const EMPTY_THREADS: CoachThread[] = [];
const EMPTY_MESSAGES: CoachMessage[] = [];
const EMPTY_MEMORY: CoachMemoryEntry[] = [];
const EMPTY_SYNCS: CoachSync[] = [];
const EMPTY_SESSIONS: SyncSession[] = [];
const EMPTY_SEASONS: Season[] = [];
const EMPTY_GOALS: Goal[] = [];
const EMPTY_MILESTONES: Milestone[] = [];
const EMPTY_TASKS: Task[] = [];
const EMPTY_BLOCKS: Block[] = [];
const EMPTY_FOCUS_SESSIONS: FocusSession[] = [];

function threadKindLabel(thread: CoachThread): string | null {
  if (thread.kind === 'dailySync') return 'Daily sync';
  if (thread.kind === 'weeklySync') return 'Weekly sync';
  if (thread.kind === 'loop') return 'Loop';
  if (thread.kind === 'kickoff') return 'Kickoff';
  return null;
}

function ProposalCard({
  proposal,
  busy,
  onKeep,
  onSkip,
}: {
  proposal: CoachProposal;
  busy: boolean;
  onKeep: () => void;
  onSkip: () => void;
}) {
  return (
    <div className="mt-2 rounded-xl border border-border bg-card p-3" data-testid="coach-proposal">
      <p className="text-body font-medium text-foreground">{proposal.title}</p>
      <p className="mt-0.5 text-caption text-muted-foreground">{proposal.detail}</p>
      {proposal.status === 'pending' ? (
        <div className="mt-2 flex gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={onKeep}
            className="h-9 flex-1 rounded-full bg-primary text-caption font-medium text-primary-foreground disabled:opacity-40"
          >
            Accept
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onSkip}
            className="h-9 flex-1 rounded-full border border-border bg-card text-caption font-medium text-foreground disabled:opacity-40"
          >
            Reject
          </button>
        </div>
      ) : (
        <p className="mt-2 text-caption font-medium text-muted-foreground">
          {proposal.status === 'kept' ? 'Accepted' : 'Rejected'}
        </p>
      )}
    </div>
  );
}

function AttachmentView({ attachment }: { attachment: JournalAttachment }) {
  if (attachment.kind === 'photo') {
    return (
      <img
        src={attachment.dataUrl}
        alt={attachment.name || 'Shared photo'}
        className="max-h-48 w-full rounded-xl object-cover"
      />
    );
  }
  return (
    <div className="flex flex-col gap-1">
      <audio controls src={attachment.dataUrl} className="w-full" />
      {attachment.transcript ? <p className="text-caption text-muted-foreground">{attachment.transcript}</p> : null}
    </div>
  );
}

export interface CoachScreenProps {
  displayName: string;
  onOpenSettings: () => void;
}

export function CoachScreen({ displayName, onOpenSettings }: CoachScreenProps) {
  const store = useLocalStore();
  const queryClient = useQueryClient();
  const now = useNow(60_000);
  const todayKey = toDateKey(now);
  const threads = useCoachThreads().data ?? EMPTY_THREADS;
  const allMessages = useCoachMessages().data ?? EMPTY_MESSAGES;
  const memory = useCoachMemory().data ?? EMPTY_MEMORY;
  const syncs = useCoachSyncs().data ?? EMPTY_SYNCS;
  const syncSessions = useSyncSessions().data ?? EMPTY_SESSIONS;
  const appSettings = useAppSettings().data;
  const seasons = useSeasons().data ?? EMPTY_SEASONS;
  const goals = useGoals().data ?? EMPTY_GOALS;
  const milestones = useMilestones().data ?? EMPTY_MILESTONES;
  const tasks = useTasks().data ?? EMPTY_TASKS;
  const blocks = useBlocks().data ?? EMPTY_BLOCKS;
  const focusSessions = useFocusSessions().data ?? EMPTY_FOCUS_SESSIONS;
  const reports = useCoachReports().data ?? [];
  const selectedThreadId = useUiStore((state) => state.selectedCoachThreadId);
  const setSelectedThreadId = useUiStore((state) => state.setSelectedCoachThreadId);
  const coachReportId = useUiStore((state) => state.coachReportId);
  const setCoachReportId = useUiStore((state) => state.setCoachReportId);
  const selectedReport = reports.find((report) => report.id === coachReportId) ?? null;

  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [syncStarting, setSyncStarting] = useState(false);
  const [settlingProposalId, setSettlingProposalId] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [reportsOpen, setReportsOpen] = useState(false);
  const [attachments, setAttachments] = useState<JournalAttachment[]>([]);
  const [speechError, setSpeechError] = useState<string | null>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  const speech = useSpeechInput({
    onPartial: () => undefined,
    onFinal: (text) => setInput((current) => (current.trim() ? `${current.trim()} ${text}` : text)),
    onError: (message) => {
      setSpeechError(message);
      toast(message);
    },
  });

  useEffect(() => {
    if (syncs.length > 0) return;
    void ensureCoachSyncs(store).then(() => queryClient.invalidateQueries({ queryKey: ['coachSyncs'] }));
  }, [syncs.length, store, queryClient]);

  const selectedThread = threads.find((thread) => thread.id === selectedThreadId) ?? null;
  const messages = useMemo(
    () =>
      (selectedThread ? allMessages.filter((message) => message.threadId === selectedThread.id) : []).sort((a, b) =>
        a.createdAt.localeCompare(b.createdAt),
      ),
    [allMessages, selectedThread],
  );
  const activeSync = useMemo(
    () => syncSessions.find((session) => session.threadId === selectedThread?.id && session.status === 'in_progress') ?? null,
    [syncSessions, selectedThread],
  );

  const profileName = appSettings?.profile.displayName.trim() || 'Friend';
  const context: CoachContext = useMemo(
    () => ({
      todayKey,
      now,
      profileName,
      season: activeSeason(seasons),
      goals,
      milestones,
      tasks,
      blocks,
      focusSessions,
      memory,
      syncs,
      language: appSettings?.coach.language ?? 'auto',
      weekStartsOn: appSettings?.time.weekStartsOn ?? 'monday',
    }),
    [todayKey, now, profileName, seasons, goals, milestones, tasks, blocks, focusSessions, memory, syncs, appSettings?.coach.language, appSettings?.time.weekStartsOn],
  );
  const read = useMemo(() => computeCoachRead(context), [context]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ block: 'end' });
  }, [messages.length, selectedThreadId]);

  const selectedReportId = selectedReport?.id ?? null;
  useEffect(() => {
    if (!selectedReportId) return;
    let cancelled = false;
    void markReportNoticeRead(store, selectedReportId, new Date()).then(async (updated) => {
      if (updated && !cancelled) await queryClient.invalidateQueries({ queryKey: ['notices'] });
    });
    return () => {
      cancelled = true;
    };
  }, [selectedReportId, store, queryClient]);

  const refresh = async () => {
    await queryClient.invalidateQueries();
  };

  const startNewConversation = () => {
    setSelectedThreadId(null);
    setInput('');
    setAttachments([]);
    setHistoryOpen(false);
  };

  const runSync = async (kind: 'daily' | 'weekly', syncId?: string) => {
    if (syncStarting) return;
    setSyncStarting(true);
    try {
      const started = await startSync(store, kind, new Date(), syncId);
      setSelectedThreadId(started.thread.id);
      setHistoryOpen(false);
      await refresh();
    } catch {
      toast("Couldn't start that sync.");
    } finally {
      setSyncStarting(false);
    }
  };

  const sendPrompt = async (raw: string) => {
    const prompt = raw.trim();
    if ((!prompt && attachments.length === 0) || sending) return;
    if (activeSync && attachments.length > 0) {
      toast('Photos and voice notes can be sent after this sync.');
      return;
    }
    setSending(true);
    try {
      if (activeSync) {
        const result = await answerSync(store, activeSync.id, prompt, new Date());
        setInput('');
        setAttachments([]);
        await refresh();
        if (result.completed) toast('Sync complete');
        return;
      }
      const result = await askCoach(store, {
        threadId: selectedThread?.id ?? null,
        prompt,
        attachments,
        now: new Date(),
        localOnly: true,
      });
      setInput('');
      setAttachments([]);
      if (result.reply.action === 'startDailySync' || result.reply.action === 'startWeeklySync') {
        const kind = result.reply.action === 'startDailySync' ? 'daily' : 'weekly';
        const started = await startSync(store, kind, new Date());
        setSelectedThreadId(started.thread.id);
        await refresh();
        return;
      }
      if (result.thread) setSelectedThreadId(result.thread.id);
      await refresh();
    } catch {
      toast("The coach couldn't answer that.");
    } finally {
      setSending(false);
    }
  };

  const settleProposal = async (message: CoachMessage, keep: boolean) => {
    const proposal = message.proposal;
    if (!proposal || proposal.status !== 'pending' || settlingProposalId) return;
    setSettlingProposalId(proposal.id);
    try {
      if (keep) {
        const result = await applyCoachProposal(store, proposal, new Date());
        if (!result.applied && result.message === 'This change was already settled.') {
          await refresh();
          return;
        }
        await store.coachMessages.save({ ...message, proposal: { ...proposal, status: result.applied ? 'kept' : 'skipped' } });
        if (message.threadId) {
          await appendCoachMessage(store, { threadId: message.threadId, role: 'coach', body: result.message, now: new Date() });
        }
        toast(result.message);
      } else {
        await store.coachMessages.save({ ...message, proposal: { ...proposal, status: 'skipped' } });
        if (message.threadId) {
          await appendCoachMessage(store, { threadId: message.threadId, role: 'coach', body: 'Skipped — nothing changed.', now: new Date() });
        }
      }
      await refresh();
    } catch {
      toast("Couldn't settle that change.");
    } finally {
      setSettlingProposalId(null);
    }
  };

  const deleteThread = async (thread: CoachThread) => {
    await deleteCoachThread(store, thread.id);
    if (selectedThreadId === thread.id) setSelectedThreadId(null);
    await refresh();
    toast('Conversation deleted');
  };

  const attachPhoto = async (file: File | undefined) => {
    if (!file) return;
    try {
      const attachment = await fileToPhotoAttachment(file);
      setAttachments((current) => [...current, attachment]);
    } catch {
      toast("Couldn't read that photo.");
    }
  };

  const syncStatus = (sync: CoachSync): { label: string; action: 'start' | 'continue' | 'done' | 'paused' } => {
    if (!sync.enabled) return { label: 'Paused', action: 'paused' };
    const today = syncSessions.find(
      (session) =>
        session.kind === sync.kind &&
        session.date === todayKey &&
        (session.syncId === sync.id || (session.syncId === null && sync.id === sync.kind)),
    );
    if (today?.status === 'completed') return { label: 'Done today', action: 'done' };
    if (today?.status === 'in_progress') return { label: 'In progress', action: 'continue' };
    return { label: 'Ready', action: 'start' };
  };

  const latestSync = [...syncs].sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'daily' ? -1 : 1))[0];

  return (
    <section aria-label="Coach" className="relative flex min-h-0 flex-1 flex-col bg-card">
      <div className="flex h-12 shrink-0 items-center justify-between gap-2 px-4">
        <AvatarButton name={displayName} onClick={onOpenSettings} />
        <h1 className="text-body font-semibold text-foreground">Coach</h1>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            aria-label="Coach reports"
            onClick={() => setReportsOpen(true)}
            className="flex size-8 items-center justify-center rounded-full bg-secondary text-foreground"
          >
            <FileText className="size-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label="Coach history"
            onClick={() => setHistoryOpen(true)}
            className="flex size-8 items-center justify-center rounded-full bg-secondary text-foreground"
          >
            <History className="size-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
        {selectedThread ? (
          <div className="flex flex-col gap-3">
            {threadKindLabel(selectedThread) ? (
              <span className="self-center rounded-full bg-secondary px-2.5 py-0.5 text-caption font-medium text-muted-foreground">
                {threadKindLabel(selectedThread)}
              </span>
            ) : null}
            <ul aria-label="Conversation" className="flex flex-col gap-3">
              {messages.map((message) => (
                <li key={message.id} className={cn('flex flex-col', message.role === 'user' ? 'items-end' : 'items-start')}>
                  <div
                    className={cn(
                      'max-w-[88%] rounded-2xl px-3.5 py-2.5 text-body whitespace-pre-wrap',
                      message.role === 'user'
                        ? 'bg-secondary text-foreground'
                        : 'bg-transparent px-0 text-foreground',
                    )}
                  >
                    {message.attachments.length > 0 ? (
                      <div className="mb-2 flex flex-col gap-1.5">
                        {message.attachments.map((attachment) => (
                          <AttachmentView key={attachment.id} attachment={attachment} />
                        ))}
                      </div>
                    ) : null}
                    {message.body}
                    {message.proposal ? (
                      <ProposalCard
                        proposal={message.proposal}
                        busy={settlingProposalId === message.proposal.id}
                        onKeep={() => void settleProposal(message, true)}
                        onSkip={() => void settleProposal(message, false)}
                      />
                    ) : null}
                  </div>
                  {message.role === 'coach' && message.suggestions.length > 0 ? (
                    <div className="mt-2 flex flex-wrap gap-2">
                      {message.suggestions.map((suggestion) => (
                        <button
                          key={suggestion}
                          type="button"
                          onClick={() => void sendPrompt(suggestion)}
                          className="rounded-full border border-border bg-card px-3 py-1.5 text-caption text-foreground"
                        >
                          {suggestion}
                        </button>
                      ))}
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
            <div ref={messagesEndRef} />
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            <div className="rounded-2xl border border-border bg-surface-1 p-4">
              <div className="flex items-center gap-2">
                <Sparkles className="size-4 text-coach" aria-hidden="true" />
                <h2 className="text-body font-semibold text-foreground">Coach read</h2>
                <span
                  className={cn(
                    'ml-auto rounded-full px-2 py-0.5 text-caption font-medium',
                    coachReadTone(read.status),
                  )}
                >
                  {read.label}
                </span>
              </div>
              <p className="mt-2 text-caption text-muted-foreground">{read.summary}</p>
              <ul className="mt-3 flex flex-col gap-1.5">
                {read.goalLines.map((line) => (
                  <li key={line.goalId} className="flex items-center gap-2 text-caption">
                    <span className={cn('size-2 rounded-full', coachGoalTone(line.status))} />
                    <span className="min-w-0 flex-1 truncate text-foreground">{line.goalName}</span>
                    <span className="text-muted-foreground">{line.progress}%</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="flex flex-col gap-2">
              <p className="text-caption font-medium text-muted-foreground">Coach syncs</p>
              {syncs.map((sync) => {
                const status = syncStatus(sync);
                return (
                  <div key={sync.id} className="flex items-center gap-2 rounded-xl border border-border bg-card p-3">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-body font-medium text-foreground">{sync.name}</p>
                      <p className="text-caption text-muted-foreground">{status.label}</p>
                    </div>
                    {status.action === 'start' || status.action === 'continue' ? (
                      <button
                        type="button"
                        disabled={syncStarting}
                        onClick={() => void runSync(sync.kind, sync.id)}
                        className="h-8 shrink-0 rounded-full border border-border bg-card px-3 text-caption font-medium text-foreground disabled:opacity-40"
                      >
                        {status.action === 'continue' ? 'Continue' : 'Start'}
                      </button>
                    ) : null}
                  </div>
                );
              })}
            </div>

            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-caption font-medium text-muted-foreground">Reports</p>
                <button
                  type="button"
                  onClick={() => setReportsOpen(true)}
                  className="text-caption font-medium text-coach-text"
                >
                  All reports
                </button>
              </div>
              {reports.length === 0 ? (
                <p className="text-caption text-muted-foreground">
                  Weekly, season, meeting and writing reports will show up here.
                </p>
              ) : (
                <div className="flex flex-col gap-1.5">
                  {reports.slice(0, 3).map((report) => (
                    <button
                      key={report.id}
                      type="button"
                      onClick={() => setCoachReportId(report.id)}
                      className="flex flex-col items-start rounded-xl border border-border bg-card px-3 py-2 text-left"
                    >
                      <span className="w-full truncate text-body font-medium text-foreground">{report.title}</span>
                      <span className="text-caption text-muted-foreground">{reportKindLabel(report.kind)}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="flex flex-col gap-2">
              <p className="text-caption font-medium text-muted-foreground">Try asking</p>
              <div className="flex flex-wrap gap-2">
                {COACH_SUGGESTIONS.map((suggestion) => (
                  <button
                    key={suggestion.id}
                    type="button"
                    title={suggestion.subtitle}
                    onClick={() => void sendPrompt(suggestion.prompt)}
                    className="rounded-full border border-border bg-card px-3 py-1.5 text-caption text-foreground"
                  >
                    {suggestion.title}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>

      {!activeSync && latestSync ? (
        <div className="flex shrink-0 items-center gap-2 overflow-x-auto px-4 pb-1">
          {syncs.map((sync) => {
            const status = syncStatus(sync);
            if (status.action !== 'start' && status.action !== 'continue') return null;
            return (
              <button
                key={sync.id}
                type="button"
                disabled={syncStarting}
                onClick={() => void runSync(sync.kind, sync.id)}
                className="shrink-0 rounded-full border border-border bg-card px-3 py-1 text-caption text-foreground disabled:opacity-40"
              >
                {status.action === 'continue' ? `Continue ${sync.name}` : `Start ${sync.name}`}
              </button>
            );
          })}
        </div>
      ) : null}

      <div className="shrink-0 border-t border-border-subtle bg-card px-4 pt-2 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
        {attachments.length > 0 ? (
          <div className="mb-2 flex flex-wrap gap-2">
            {attachments.map((attachment) => (
              <div key={attachment.id} className="relative">
                {attachment.kind === 'photo' ? (
                  <img src={attachment.dataUrl} alt={attachment.name} className="size-14 rounded-lg object-cover" />
                ) : (
                  <span className="flex h-14 items-center rounded-lg border border-border px-2 text-caption">Voice note</span>
                )}
                <button
                  type="button"
                  aria-label="Remove attachment"
                  onClick={() => setAttachments((current) => current.filter((item) => item.id !== attachment.id))}
                  className="absolute -top-1.5 -right-1.5 flex size-5 items-center justify-center rounded-full bg-primary text-primary-foreground"
                >
                  <X className="size-3" aria-hidden="true" />
                </button>
              </div>
            ))}
          </div>
        ) : null}
        {speech.listening ? (
          <p className="mb-1 flex items-center gap-1.5 text-caption text-destructive">
            <span className="size-2 animate-pulse rounded-full bg-destructive" />
            Listening…
          </p>
        ) : null}
        {speechError ? <p className="mb-1 text-caption text-muted-foreground">{speechError}</p> : null}
        <div className="flex items-end gap-2">
          <input
            ref={photoInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            aria-label="Attach photo"
            onChange={(event) => {
              void attachPhoto(event.target.files?.[0]);
              event.target.value = '';
            }}
          />
          <button
            type="button"
            aria-label="Attach photo"
            disabled={Boolean(activeSync)}
            onClick={() => photoInputRef.current?.click()}
            className="flex size-9 shrink-0 items-center justify-center rounded-full bg-secondary text-foreground disabled:opacity-40"
          >
            <ImageIcon className="size-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label={speech.listening ? 'Stop voice input' : 'Voice input'}
            disabled={Boolean(activeSync) && !speech.listening}
            onClick={() => {
              setSpeechError(null);
              void speech.toggle();
            }}
            className={cn(
              'flex size-9 shrink-0 items-center justify-center rounded-full disabled:opacity-40',
              speech.listening ? 'bg-destructive text-destructive-foreground' : 'bg-secondary text-foreground',
            )}
          >
            <Mic className="size-4" aria-hidden="true" />
          </button>
          <textarea
            aria-label="Talk to your coach"
            value={input}
            rows={1}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault();
                void sendPrompt(input);
              }
            }}
            placeholder="Ask your coach…"
            className="max-h-24 min-h-9 min-w-0 flex-1 resize-none rounded-2xl border border-border bg-card px-3 py-2 text-body text-foreground outline-none placeholder:text-muted-foreground"
          />
          <button
            type="button"
            aria-label="Send message"
            disabled={sending || (!input.trim() && attachments.length === 0)}
            onClick={() => void sendPrompt(input)}
            className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground disabled:opacity-40"
          >
            <Send className="size-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      <Sheet open={historyOpen} onClose={() => setHistoryOpen(false)} title="Conversations">
        <div className="flex flex-col gap-2 p-4 pb-6">
          <button
            type="button"
            onClick={startNewConversation}
            className="inline-flex h-10 items-center justify-center gap-1.5 rounded-full bg-primary text-body font-medium text-primary-foreground"
          >
            <Plus className="size-4" aria-hidden="true" />
            New conversation
          </button>
          {threads.length === 0 ? (
            <p className="py-4 text-center text-body text-muted-foreground">No conversations yet. Ask a question below or tap a suggestion.</p>
          ) : (
            <ul className="flex flex-col gap-1.5">
              {[...threads]
                .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
                .map((thread) => (
                  <li key={thread.id} className="flex items-center gap-2 rounded-xl border border-border bg-card p-2.5">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedThreadId(thread.id);
                        setHistoryOpen(false);
                      }}
                      className="min-w-0 flex-1 text-left"
                    >
                      <span className="block truncate text-body text-foreground">{thread.title}</span>
                      <span className="block text-caption text-muted-foreground">
                        {threadKindLabel(thread) ?? 'Chat'} · {thread.updatedAt.slice(0, 10)}
                      </span>
                    </button>
                    <button
                      type="button"
                      aria-label={`Delete conversation ${thread.title}`}
                      onClick={() => void deleteThread(thread)}
                      className="flex size-8 items-center justify-center rounded-full text-muted-foreground"
                    >
                      <Trash2 className="size-4" aria-hidden="true" />
                    </button>
                  </li>
                ))}
            </ul>
          )}
        </div>
      </Sheet>

      <Sheet open={reportsOpen} onClose={() => setReportsOpen(false)} title="Reports">
        <div className="flex flex-col gap-2 p-4 pb-6">
          {reports.length === 0 ? (
            <p className="py-4 text-center text-body text-muted-foreground">
              No reports yet. Weekly and season reports will show up here.
            </p>
          ) : (
            <ul className="flex flex-col gap-1.5">
              {reports.map((report) => (
                <li key={report.id}>
                  <button
                    type="button"
                    onClick={() => {
                      setReportsOpen(false);
                      setCoachReportId(report.id);
                    }}
                    className="flex w-full flex-col items-start rounded-xl border border-border bg-card p-3 text-left"
                  >
                    <span className="w-full truncate text-body font-medium text-foreground">{report.title}</span>
                    <span className="text-caption text-muted-foreground">
                      {reportKindLabel(report.kind)} · {toDateKey(new Date(report.occurredAt))}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </Sheet>

      <Sheet open={Boolean(selectedReport)} onClose={() => setCoachReportId(null)} title="Report">
        <div className="flex flex-col gap-3 p-4 pb-6">
          {selectedReport ? (
            <>
              <h2 className="text-heading font-semibold text-foreground">{selectedReport.title}</h2>
              <ReportDetail report={selectedReport} onChanged={() => void refresh()} />
            </>
          ) : null}
        </div>
      </Sheet>
    </section>
  );
}
