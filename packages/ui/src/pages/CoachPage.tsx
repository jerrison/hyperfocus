import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { useQueryClient } from '@tanstack/react-query';
import { Mic, Plus, Send, Settings, Sparkles, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import {
  COACH_SUGGESTIONS,
  activeSeason,
  answerSync,
  appendCoachMessage,
  applyCoachProposal,
  askCoach,
  coachGreeting,
  coachUnderstanding,
  computeCoachRead,
  deleteCoachThread,
  ensureCoachSyncs,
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
import { useUiStore } from '../state/uiStore';
import { ProgressBar } from '../components/ui/ProgressBar';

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
    <div className="mt-2 rounded-lg border border-border bg-card p-3" data-testid="coach-proposal">
      <p className="text-body font-medium text-foreground">{proposal.title}</p>
      <p className="mt-0.5 text-caption text-muted-foreground">{proposal.detail}</p>
      {proposal.status === 'pending' ? (
        <div className="mt-2 flex flex-wrap gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={onKeep}
            className="h-7 rounded-full bg-primary px-3 text-caption font-medium text-primary-foreground transition-colors hover:bg-primary-hover disabled:pointer-events-none disabled:opacity-40"
          >
            Keep this change
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onSkip}
            className="h-7 rounded-full border border-border bg-card px-3 text-caption font-medium text-foreground transition-colors hover:bg-hover disabled:pointer-events-none disabled:opacity-40"
          >
            Skip this change
          </button>
        </div>
      ) : (
        <p className="mt-2 text-caption font-medium text-muted-foreground">
          {proposal.status === 'kept' ? 'Kept' : 'Skipped'}
        </p>
      )}
    </div>
  );
}

export function CoachPage() {
  const store = useLocalStore();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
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

  const coachHandoff = useUiStore((state) => state.coachHandoff);
  const setCoachHandoff = useUiStore((state) => state.setCoachHandoff);
  const selectedThreadId = useUiStore((state) => state.selectedCoachThreadId);
  const setSelectedThreadId = useUiStore((state) => state.setSelectedCoachThreadId);
  const coachFocusNonce = useUiStore((state) => state.coachFocusNonce);
  const openSettings = useUiStore((state) => state.openSettings);
  const requestToolkitSection = useUiStore((state) => state.requestToolkitSection);

  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [syncStarting, setSyncStarting] = useState(false);
  const [settlingProposalId, setSettlingProposalId] = useState<string | null>(null);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [now, setNow] = useState(() => new Date());
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(timer);
  }, []);

  const todayKey = toDateKey(now);
  const profileName = appSettings?.profile.displayName.trim() || 'Friend';
  const selectedThread = threads.find((thread) => thread.id === selectedThreadId) ?? null;
  const messages = useMemo(
    () => (selectedThread ? allMessages.filter((message) => message.threadId === selectedThread.id) : []),
    [allMessages, selectedThread],
  );
  const activeSync = useMemo(
    () => syncSessions.find((session) => session.threadId === selectedThread?.id && session.status === 'in_progress') ?? null,
    [syncSessions, selectedThread],
  );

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
    [
      todayKey,
      now,
      profileName,
      seasons,
      goals,
      milestones,
      tasks,
      blocks,
      focusSessions,
      memory,
      syncs,
      appSettings?.coach.language,
      appSettings?.time.weekStartsOn,
    ],
  );
  const read = useMemo(() => computeCoachRead(context), [context]);
  const understanding = useMemo(() => coachUnderstanding(memory), [memory]);

  useEffect(() => {
    if (syncs.length > 0) return;
    let cancelled = false;
    void ensureCoachSyncs(store).then(() => {
      if (!cancelled) void queryClient.invalidateQueries({ queryKey: ['coachSyncs'] });
    });
    return () => {
      cancelled = true;
    };
  }, [syncs.length, store, queryClient]);

  useEffect(() => {
    if (coachHandoff) setInput(coachHandoff);
  }, [coachHandoff]);

  useEffect(() => {
    if (coachFocusNonce > 0) inputRef.current?.focus();
  }, [coachFocusNonce]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ block: 'end' });
  }, [messages.length, selectedThreadId]);

  const refresh = async () => {
    await queryClient.invalidateQueries();
  };

  const startNewConversation = () => {
    setSelectedThreadId(null);
    setCoachHandoff(null);
    setInput('');
    inputRef.current?.focus();
  };

  const runSync = async (kind: 'daily' | 'weekly', syncId?: string) => {
    if (syncStarting) return;
    setSyncStarting(true);
    try {
      const started = await startSync(store, kind, new Date(), syncId);
      setSelectedThreadId(started.thread.id);
      setCoachHandoff(null);
      await refresh();
    } catch {
      toast("Couldn't start that sync.");
    } finally {
      setSyncStarting(false);
    }
  };

  const sendPrompt = async (raw: string) => {
    const prompt = raw.trim();
    if (!prompt || sending) return;
    setSending(true);
    try {
      if (activeSync) {
        const result = await answerSync(store, activeSync.id, prompt, new Date());
        setInput('');
        setCoachHandoff(null);
        await refresh();
        if (result.completed) toast('Sync complete');
        return;
      }
      const result = await askCoach(store, { threadId: selectedThread?.id ?? null, prompt, now: new Date() });
      setInput('');
      setCoachHandoff(null);
      if (result.reply.action === 'startDailySync' || result.reply.action === 'startWeeklySync') {
        const kind = result.reply.action === 'startDailySync' ? 'daily' : 'weekly';
        const started = await startSync(store, kind, new Date());
        setSelectedThreadId(started.thread.id);
        await refresh();
        return;
      }
      if (result.thread) setSelectedThreadId(result.thread.id);
      await refresh();
      if (result.reply.action === 'openLoops') {
        requestToolkitSection('loops');
        void navigate({ to: '/toolkit' });
      }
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
          await appendCoachMessage(store, {
            threadId: message.threadId,
            role: 'coach',
            body: result.message,
            now: new Date(),
          });
        }
        toast(result.message);
      } else {
        await store.coachMessages.save({ ...message, proposal: { ...proposal, status: 'skipped' } });
        if (message.threadId) {
          await appendCoachMessage(store, {
            threadId: message.threadId,
            role: 'coach',
            body: 'Skipped — nothing changed.',
            now: new Date(),
          });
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
    setPendingDeleteId(null);
    await refresh();
    toast('Conversation deleted');
  };

  const syncStatus = (sync: (typeof syncs)[number]): { label: string; action: 'start' | 'continue' | 'done' | 'paused' } => {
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

  const activeSessionForThread = (thread: CoachThread): SyncSession | null =>
    syncSessions.find((session) => session.threadId === thread.id) ?? null;

  return (
    <section aria-label="Coach" className="flex min-w-0 flex-1 flex-col overflow-hidden rounded-xl border border-border bg-card">
      <div className="flex min-h-0 flex-1">
        <aside className="flex w-72 shrink-0 flex-col gap-4 overflow-y-auto border-r border-border p-4">
          <div>
            <h1 className="text-heading font-semibold tracking-tight">Coach</h1>
            <p className="text-caption text-muted-foreground">Your local-first guide to the season.</p>
          </div>
          <button
            type="button"
            onClick={startNewConversation}
            className="inline-flex h-8 items-center justify-center gap-1.5 rounded-full bg-primary px-3 text-body font-medium text-primary-foreground transition-colors hover:bg-primary-hover"
          >
            <Plus className="size-3.5" aria-hidden="true" />
            New conversation
          </button>

          <section aria-label="Coach syncs" className="flex flex-col gap-2">
            <h2 className="text-caption font-medium text-muted-foreground">Syncs</h2>
            {syncs.map((sync) => {
              const status = syncStatus(sync);
              return (
                <div key={sync.id} className="rounded-lg border border-border-subtle bg-surface-1 p-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <p className="truncate text-body font-medium text-foreground">{sync.name}</p>
                    <span className="shrink-0 text-caption text-muted-foreground">{status.label}</span>
                  </div>
                  <p className="mt-0.5 line-clamp-2 text-caption text-muted-foreground">{sync.instructions}</p>
                  {status.action === 'start' || status.action === 'continue' ? (
                    <button
                      type="button"
                      disabled={syncStarting}
                      onClick={() => void runSync(sync.kind, sync.id)}
                      className="mt-2 h-7 rounded-full border border-border bg-card px-3 text-caption font-medium text-foreground transition-colors hover:bg-hover"
                    >
                      {status.action === 'continue' ? `Continue ${sync.name}` : `Start ${sync.name}`}
                    </button>
                  ) : null}
                </div>
              );
            })}
          </section>

          <section aria-label="Coach read" className="rounded-lg border border-border-subtle bg-surface-1 p-3">
            <div className="flex flex-col items-start gap-1.5">
              <h2 className="text-caption font-medium text-muted-foreground">Coach Read</h2>
              <span
                className={cn(
                  'whitespace-nowrap rounded-full px-2 py-0.5 text-caption font-medium',
                  read.status === 'on_track'
                    ? 'bg-success/15 text-success-text'
                    : read.status === 'needs_some_adjustments'
                      ? 'bg-warning/15 text-warning-text'
                      : 'bg-destructive/15 text-destructive-text',
                )}
              >
                {read.label}
              </span>
            </div>
            <ul className="mt-2 flex flex-col gap-1.5">
              {read.goalLines.map((line) => (
                <li key={line.goalId} className="text-caption text-foreground">
                  <span className="font-medium">{line.goalName}</span> {line.text}
                </li>
              ))}
            </ul>
            <p className="mt-2 text-caption text-muted-foreground">{read.summary}</p>
            <p className="mt-2 text-caption text-muted-foreground">
              Today {read.focusScore}% · {read.weekFocusMinutes} focused min this week
            </p>
          </section>

          <section aria-label="Coach memory" className="rounded-lg border border-border-subtle bg-surface-1 p-3">
            <div className="flex items-baseline justify-between gap-2">
              <h2 className="text-caption font-medium text-muted-foreground">Memory</h2>
              <span className="text-body font-semibold tabular-nums text-foreground">{understanding.percent}%</span>
            </div>
            <p className="mt-0.5 text-caption text-muted-foreground">What your coach has learned about you.</p>
            <ProgressBar fraction={understanding.percent / 100} className="mt-2" />
            <div className="mt-2 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => openSettings('coach')}
                className="h-7 rounded-full border border-border bg-card px-3 text-caption font-medium text-foreground transition-colors hover:bg-hover"
              >
                Manage memory
              </button>
              <button
                type="button"
                onClick={() => openSettings('coach')}
                className="h-7 rounded-full px-2 text-caption font-medium text-muted-foreground transition-colors hover:bg-hover hover:text-foreground"
              >
                Answer more questions
              </button>
            </div>
          </section>

          <section aria-label="Past conversations" className="flex flex-col gap-1.5">
            <h2 className="text-caption font-medium text-muted-foreground">Past conversations</h2>
            {threads.length === 0 ? (
              <p className="text-caption text-muted-foreground">Your chats and loop runs will show up here.</p>
            ) : (
              <ul className="flex flex-col gap-1">
                {threads.map((thread) => {
                  const active = thread.id === selectedThreadId;
                  const kindLabel = threadKindLabel(thread);
                  const session = activeSessionForThread(thread);
                  return (
                    <li key={thread.id} className="group">
                      {pendingDeleteId === thread.id ? (
                        <div className="rounded-lg border border-border bg-surface-1 p-2">
                          <p className="text-caption text-foreground">Delete this conversation?</p>
                          <div className="mt-1.5 flex gap-1.5">
                            <button
                              type="button"
                              onClick={() => void deleteThread(thread)}
                              className="h-6 rounded-full bg-destructive px-2.5 text-caption font-medium text-destructive-foreground"
                            >
                              Delete
                            </button>
                            <button
                              type="button"
                              onClick={() => setPendingDeleteId(null)}
                              className="h-6 rounded-full border border-border bg-card px-2.5 text-caption font-medium text-foreground"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div
                          className={cn(
                            'flex items-center gap-1 rounded-lg pr-1 transition-colors hover:bg-hover',
                            active && 'bg-selected',
                          )}
                        >
                          <button
                            type="button"
                            aria-current={active ? 'true' : undefined}
                            onClick={() => {
                              setSelectedThreadId(thread.id);
                              setCoachHandoff(null);
                            }}
                            className="flex min-w-0 flex-1 flex-col items-start px-2 py-1.5 text-left"
                          >
                            <span className="w-full truncate text-caption font-medium text-foreground">{thread.title}</span>
                            {kindLabel || session ? (
                              <span className="text-caption text-muted-foreground">
                                {kindLabel}
                                {session?.status === 'completed' ? ' · done' : session?.status === 'in_progress' ? ' · in progress' : ''}
                              </span>
                            ) : null}
                          </button>
                          <button
                            type="button"
                            aria-label={`Delete conversation ${thread.title}`}
                            onClick={() => setPendingDeleteId(thread.id)}
                            className="flex size-6 shrink-0 items-center justify-center rounded-full text-muted-foreground opacity-0 transition-opacity hover:bg-hover hover:text-foreground group-hover:opacity-100 focus-visible:opacity-100"
                          >
                            <Trash2 className="size-3" aria-hidden="true" />
                          </button>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-border px-4">
            <p className="truncate text-body font-semibold text-foreground">
              {selectedThread ? selectedThread.title : 'Chat'}
            </p>
            <button
              type="button"
              aria-label="Coach settings"
              onClick={() => openSettings('coach')}
              className="flex size-8 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-hover hover:text-foreground"
            >
              <Settings className="size-4" aria-hidden="true" />
            </button>
          </header>

          <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
            {coachHandoff ? (
              <section
                role="region"
                aria-label="Coach handoff"
                className="flex items-start gap-2.5 rounded-xl border border-border bg-surface-1 px-4 py-3"
              >
                <Sparkles className="mt-0.5 size-4 shrink-0 text-coach" aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <p className="text-caption font-medium text-muted-foreground">Asked from Spotlight</p>
                  <p className="text-body text-foreground">{coachHandoff}</p>
                </div>
                <button
                  type="button"
                  aria-label="Dismiss coach handoff"
                  onClick={() => {
                    setCoachHandoff(null);
                    setInput('');
                  }}
                  className="flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-hover hover:text-foreground"
                >
                  <X className="size-4" aria-hidden="true" />
                </button>
              </section>
            ) : null}

            {!selectedThread ? (
              <div className="flex flex-1 flex-col items-center justify-center gap-4 text-center">
                <Sparkles className="size-8 text-coach" aria-hidden="true" />
                <div>
                  <p className="text-body text-muted-foreground">{coachGreeting(now)}, {profileName}.</p>
                  <h2 className="text-display font-semibold tracking-tight text-foreground">What&apos;s on your mind?</h2>
                </div>
                <div className="grid w-full max-w-md grid-cols-1 gap-2 sm:grid-cols-2">
                  {COACH_SUGGESTIONS.slice(0, 2).map((suggestion) => (
                    <button
                      key={suggestion.id}
                      type="button"
                      onClick={() => void sendPrompt(suggestion.prompt)}
                      className="rounded-xl border border-border bg-card p-3 text-left transition-colors hover:bg-hover"
                    >
                      <p className="text-body font-medium text-foreground">{suggestion.title}</p>
                      <p className="text-caption text-muted-foreground">{suggestion.subtitle}</p>
                    </button>
                  ))}
                </div>
                <div className="flex flex-wrap justify-center gap-2">
                  {COACH_SUGGESTIONS.slice(2).map((suggestion) => (
                    <button
                      key={suggestion.id}
                      type="button"
                      onClick={() => void sendPrompt(suggestion.prompt)}
                      className="h-7 rounded-full border border-border bg-card px-3 text-caption font-medium text-foreground transition-colors hover:bg-hover"
                    >
                      {suggestion.title}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <ul className="flex flex-col gap-3" aria-label="Conversation">
                {messages.map((message) => (
                  <li
                    key={message.id}
                    className={cn('flex flex-col', message.role === 'user' ? 'items-end' : 'items-start')}
                  >
                    <div
                      className={cn(
                        'max-w-[85%] rounded-2xl px-3.5 py-2.5 text-body',
                        message.role === 'user'
                          ? 'bg-primary text-primary-foreground'
                          : 'border border-border bg-surface-1 text-foreground',
                      )}
                    >
                      <p className="whitespace-pre-wrap">{message.body}</p>
                      {message.role === 'coach' ? (
                        <p className="mt-1 text-caption text-muted-foreground">
                          {message.source === 'llm' ? 'Your provider' : 'Local coach'}
                        </p>
                      ) : null}
                      {message.proposal ? (
                        <ProposalCard
                          proposal={message.proposal}
                          busy={settlingProposalId === message.proposal?.id}
                          onKeep={() => void settleProposal(message, true)}
                          onSkip={() => void settleProposal(message, false)}
                        />
                      ) : null}
                    </div>
                    {message.role === 'coach' && message.suggestions.length > 0 ? (
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {message.suggestions.map((suggestion) => (
                          <button
                            key={suggestion}
                            type="button"
                            onClick={() => void sendPrompt(suggestion)}
                            className="h-7 rounded-full border border-border bg-card px-2.5 text-caption font-medium text-foreground transition-colors hover:bg-hover"
                          >
                            {suggestion}
                          </button>
                        ))}
                      </div>
                    ) : null}
                  </li>
                ))}
                <div ref={messagesEndRef} />
              </ul>
            )}
          </div>

          <div className="shrink-0 border-t border-border p-3">
            {activeSync ? (
              <p className="mb-1.5 text-caption text-muted-foreground">
                {activeSync.kind === 'daily' ? 'Daily sync' : 'Weekly sync'} · answer to continue
              </p>
            ) : null}
            <div className="flex items-end gap-2 rounded-2xl border border-border bg-surface-1 p-2">
              <textarea
                ref={inputRef}
                aria-label="Talk to your coach"
                value={input}
                rows={1}
                placeholder={activeSync ? 'Answer the sync…' : 'Type / for loops'}
                onChange={(event) => setInput(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.shiftKey) {
                    event.preventDefault();
                    const prompt = input.trim() === '/' ? 'Set up a loop' : input;
                    void sendPrompt(prompt);
                  }
                }}
                className="max-h-32 min-h-8 min-w-0 flex-1 resize-none bg-transparent px-2 py-1.5 text-body text-foreground outline-none placeholder:text-muted-foreground"
              />
              <button
                type="button"
                aria-label="Talk to Coach"
                onClick={() => toast("Voice input isn't available in the local-first clone yet.")}
                className="flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-hover hover:text-foreground"
              >
                <Mic className="size-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                aria-label="Send"
                disabled={!input.trim() || sending}
                onClick={() => void sendPrompt(input.trim() === '/' ? 'Set up a loop' : input)}
                className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground transition-colors hover:bg-primary-hover disabled:pointer-events-none disabled:opacity-40"
              >
                <Send className="size-4" aria-hidden="true" />
              </button>
            </div>
            {input.trim() === '/' ? (
              <p className="mt-1.5 text-caption text-muted-foreground">Press Enter to set up a loop.</p>
            ) : null}
          </div>
        </div>
      </div>
    </section>
  );
}
