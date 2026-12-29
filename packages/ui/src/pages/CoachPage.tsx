import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { useQueryClient } from '@tanstack/react-query';
import { Compass, FileText, ImagePlus, Mic, Plus, Send, Settings, Sparkles, Square, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import {
  COACH_SUGGESTIONS,
  activeSeason,
  answerSync,
  appendCoachMessage,
  applyCoachProposal,
  archiveCoachTarget,
  askCoach,
  coachGreeting,
  coachUnderstanding,
  computeCoachRead,
  computeEnergyInsights,
  deleteCoachThread,
  ensureCoachSyncs,
  isTranscriptionConfigured,
  markReportNoticeRead,
  reportKindLabel,
  startSync,
  targetSummary,
  toDateKey,
  transcribeAudio,
  weeklyReviewCta,
  type Block,
  type CoachContext,
  type CoachTarget,
  type CoachMemoryEntry,
  type CoachMessage,
  type CoachProposal,
  type CoachSync,
  type CoachThread,
  type CompassAssessment,
  type CoachReport,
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
  useCoachKickoff,
  useCoachMemory,
  useCoachMessages,
  useCoachReports,
  useCoachSyncs,
  useCoachTargets,
  useCoachThreads,
  useCompassAssessments,
  useFocusSessions,
  useGoals,
  useMilestones,
  useSeasons,
  useSyncSessions,
  useTasks,
} from '../data/queries';
import { cn } from '../lib/cn';
import { coachReadTone } from '../lib/coachTone';
import { useNow } from '../lib/useNow';
import { useUiStore } from '../state/uiStore';
import { ProgressBar } from '../components/ui/ProgressBar';
import { fileToPhotoAttachment } from '../lib/attachments';
import { useVoiceRecorder } from '../lib/voiceRecorder';
import { CoachingLoopDialog } from '../components/coach/CoachingLoopDialog';
import { CompassDialog } from '../components/coach/CompassDialog';
import { KickoffDialog } from '../components/coach/KickoffDialog';
import { NewReportDialog, ReportDetailDialog } from '../components/coach/ReportsDialogs';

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
const EMPTY_REPORTS: CoachReport[] = [];
const EMPTY_TARGETS: CoachTarget[] = [];
const EMPTY_ASSESSMENTS: CompassAssessment[] = [];
const DESKTOP_MAX_RECORDING_MS = 120_000;
const MAX_PHOTOS = 4;

function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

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
  const reportsQuery = useCoachReports();
  const reports = reportsQuery.data ?? EMPTY_REPORTS;
  const targets = useCoachTargets().data ?? EMPTY_TARGETS;
  const assessments = useCompassAssessments().data ?? EMPTY_ASSESSMENTS;
  const kickoff = useCoachKickoff().data;

  const coachHandoff = useUiStore((state) => state.coachHandoff);
  const setCoachHandoff = useUiStore((state) => state.setCoachHandoff);
  const selectedThreadId = useUiStore((state) => state.selectedCoachThreadId);
  const setSelectedThreadId = useUiStore((state) => state.setSelectedCoachThreadId);
  const coachFocusNonce = useUiStore((state) => state.coachFocusNonce);
  const openSettings = useUiStore((state) => state.openSettings);
  const requestToolkitSection = useUiStore((state) => state.requestToolkitSection);
  const coachReportId = useUiStore((state) => state.coachReportId);
  const setCoachReportId = useUiStore((state) => state.setCoachReportId);
  const coachVoiceNonce = useUiStore((state) => state.coachVoiceNonce);
  const clearCoachVoice = useUiStore((state) => state.clearCoachVoice);

  const [input, setInput] = useState('');
  const [attachments, setAttachments] = useState<JournalAttachment[]>([]);
  const [sending, setSending] = useState(false);
  const [syncStarting, setSyncStarting] = useState(false);
  const [settlingProposalId, setSettlingProposalId] = useState<string | null>(null);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [newReportOpen, setNewReportOpen] = useState(false);
  const [newLoopOpen, setNewLoopOpen] = useState(false);
  const [compassOpen, setCompassOpen] = useState(false);
  const [kickoffOpen, setKickoffOpen] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const now = useNow();
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const recordingRef = useRef(false);
  const recorder = useVoiceRecorder({ maxDurationMs: DESKTOP_MAX_RECORDING_MS });
  recordingRef.current = recorder.recording;
  const transcription = appSettings?.journal.transcription;
  const dictationReady = isTranscriptionConfigured(transcription);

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
  const weeklyCta = useMemo(() => weeklyReviewCta(syncs, syncSessions, now), [syncs, syncSessions, now]);
  const energy = useMemo(
    () =>
      computeEnergyInsights({
        blocks,
        focusSessions,
        goals,
        tasks,
        todayKey,
      }),
    [blocks, focusSessions, goals, tasks, todayKey],
  );
  const selectedReport = reports.find((report) => report.id === coachReportId) ?? null;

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
    if (coachReportId && reportsQuery.isSuccess && !reportsQuery.isFetching && !selectedReport) setCoachReportId(null);
  }, [coachReportId, reportsQuery.isSuccess, reportsQuery.isFetching, selectedReport, setCoachReportId]);

  useEffect(() => {
    if (coachVoiceNonce <= 0) return;
    clearCoachVoice();
    if (!recordingRef.current) void recorder.start();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [coachVoiceNonce, clearCoachVoice]);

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

  useEffect(() => {
    if (recorder.error) toast(recorder.error);
  }, [recorder.error]);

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
    setAttachments([]);
    inputRef.current?.focus();
  };

  const addPhotos = async (files: File[]) => {
    if (files.length === 0) return;
    let photoCount = attachments.filter((attachment) => attachment.kind === 'photo').length;
    const added: JournalAttachment[] = [];
    for (const file of files) {
      if (photoCount >= MAX_PHOTOS) {
        toast('You can attach up to 4 photos.');
        break;
      }
      try {
        added.push(await fileToPhotoAttachment(file));
        photoCount += 1;
      } catch {
        toast("Couldn't read that photo.");
      }
    }
    if (added.length > 0) setAttachments((current) => [...current, ...added]);
  };

  const toggleRecording = async () => {
    if (transcribing) return;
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
        setInput((current) => (current.trim() ? `${current.trim()} ${text}` : text));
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
      toast('That recording is too large to save as a voice note.');
    }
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
        setCoachHandoff(null);
        await refresh();
        if (result.completed) toast('Sync complete');
        return;
      }
      const result = await askCoach(store, {
        threadId: selectedThread?.id ?? null,
        prompt,
        attachments,
        now: new Date(),
      });
      setInput('');
      setAttachments([]);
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

  const archiveLoop = async (target: CoachTarget) => {
    try {
      await archiveCoachTarget(store, target.id, new Date());
      await refresh();
      toast('Coaching loop archived');
    } catch {
      toast("Couldn't archive that coaching loop.");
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

          {weeklyCta ? (
            <section
              aria-label="Weekly review"
              data-testid="weekly-review-cta"
              className="flex flex-col gap-2 rounded-lg border border-border bg-coach-surface p-2.5"
            >
              <p className="text-caption text-coach-text">{weeklyCta.detail}</p>
              <button
                type="button"
                disabled={syncStarting}
                onClick={() => void runSync('weekly', weeklyCta.syncId)}
                className="h-7 w-fit rounded-full bg-primary px-3 text-caption font-medium text-primary-foreground transition-colors hover:bg-primary-hover disabled:opacity-40"
              >
                {weeklyCta.label}
              </button>
            </section>
          ) : null}

          {kickoff && kickoff.status !== 'completed' ? (
            <section aria-label="Coaching kickoff" className="flex flex-col gap-2 rounded-lg border border-border-subtle bg-surface-1 p-2.5">
              <p className="text-caption font-medium text-foreground">Coaching kickoff</p>
              <p className="text-caption text-muted-foreground">Set up your season and Coach syncs in 5–10 minutes.</p>
              <button
                type="button"
                onClick={() => setKickoffOpen(true)}
                className="h-7 w-fit rounded-full border border-border bg-card px-3 text-caption font-medium text-foreground transition-colors hover:bg-hover"
              >
                {kickoff.status === 'not_started' ? 'Start kickoff' : 'Continue kickoff'}
              </button>
            </section>
          ) : null}

          <section aria-label="Reports" className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-caption font-medium text-muted-foreground">Reports</h2>
              <button
                type="button"
                onClick={() => setNewReportOpen(true)}
                className="inline-flex h-7 items-center gap-1 rounded-full border border-border bg-card px-2.5 text-caption font-medium text-foreground transition-colors hover:bg-hover"
              >
                <FileText className="size-3" aria-hidden="true" />
                New report
              </button>
            </div>
            {reports.length === 0 ? (
              <p className="text-caption text-muted-foreground">
                No reports yet. Paste a meeting transcript or writing draft to get a coach read.
              </p>
            ) : (
              <ul className="flex flex-col gap-1">
                {reports.slice(0, 6).map((report) => (
                  <li key={report.id}>
                    <button
                      type="button"
                      onClick={() => setCoachReportId(report.id)}
                      className="flex w-full flex-col items-start rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-hover"
                    >
                      <span className="w-full truncate text-caption font-medium text-foreground">{report.title}</span>
                      <span className="text-caption text-muted-foreground">{reportKindLabel(report.kind)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section aria-label="Coaching loops" className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-caption font-medium text-muted-foreground">Coaching loops</h2>
              <button
                type="button"
                onClick={() => setNewLoopOpen(true)}
                className="inline-flex h-7 items-center gap-1 rounded-full border border-border bg-card px-2.5 text-caption font-medium text-foreground transition-colors hover:bg-hover"
              >
                New coaching loop
              </button>
            </div>
            {targets.filter((target) => target.status === 'active').length === 0 ? (
              <p className="text-caption text-muted-foreground">
                No coaching loops yet. Create one or start from a report.
              </p>
            ) : (
              <ul className="flex flex-col gap-1.5">
                {targets
                  .filter((target) => target.status === 'active')
                  .map((target) => (
                    <li
                      key={target.id}
                      className="flex items-start gap-2 rounded-lg border border-border-subtle bg-surface-1 px-2.5 py-2"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-caption font-medium text-foreground">{target.label}</p>
                        <p className="text-caption text-muted-foreground">{targetSummary(target)}</p>
                        {target.detail ? (
                          <p className="mt-0.5 line-clamp-2 text-caption text-muted-foreground">{target.detail}</p>
                        ) : null}
                      </div>
                      <button
                        type="button"
                        aria-label={`Archive coaching loop ${target.label}`}
                        onClick={() => void archiveLoop(target)}
                        className="h-7 shrink-0 rounded-full border border-border bg-card px-2 text-caption font-medium text-foreground transition-colors hover:bg-hover"
                      >
                        Archive
                      </button>
                    </li>
                  ))}
              </ul>
            )}
          </section>

          <section aria-label="Compass" className="flex flex-col gap-2 rounded-lg border border-border-subtle bg-surface-1 p-2.5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-caption font-medium text-muted-foreground">Compass</h2>
              <button
                type="button"
                onClick={() => setCompassOpen(true)}
                className="inline-flex h-7 items-center gap-1 rounded-full border border-border bg-card px-2.5 text-caption font-medium text-foreground transition-colors hover:bg-hover"
              >
                <Compass className="size-3" aria-hidden="true" />
                Open Compass
              </button>
            </div>
            {energy.hasData ? (
              <div className="flex flex-col gap-1 text-caption text-foreground">
                {energy.energizers.length > 0 ? (
                  <p>
                    <span className="font-medium">Gives you energy:</span> {energy.energizers.slice(0, 2).join(', ')}
                  </p>
                ) : null}
                {energy.drainers.length > 0 ? (
                  <p>
                    <span className="font-medium">Drains your energy:</span> {energy.drainers.slice(0, 2).join(', ')}
                  </p>
                ) : null}
              </div>
            ) : (
              <p className="text-caption text-muted-foreground">Rate focus sessions to unlock energy insights.</p>
            )}
            {assessments[0] ? (
              <p className="text-caption text-muted-foreground">{assessments[0].summary}</p>
            ) : (
              <p className="text-caption text-muted-foreground">No Compass check-in yet.</p>
            )}
          </section>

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
                  coachReadTone(read.status, 'soft'),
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
                      {message.attachments.length > 0 ? (
                        <div className="mb-2 flex flex-col gap-1.5">
                          {message.attachments.map((attachment) =>
                            attachment.kind === 'photo' ? (
                              <img
                                key={attachment.id}
                                src={attachment.dataUrl}
                                alt={attachment.name || 'Shared photo'}
                                className="max-h-48 w-full rounded-xl object-cover"
                              />
                            ) : (
                              <div key={attachment.id} className="flex flex-col gap-1">
                                <audio controls src={attachment.dataUrl} className="w-full" />
                                {attachment.transcript ? (
                                  <p className="text-caption opacity-80">{attachment.transcript}</p>
                                ) : null}
                              </div>
                            ),
                          )}
                        </div>
                      ) : null}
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
            {attachments.length > 0 ? (
              <div className="mb-2 flex flex-wrap gap-2">
                {attachments.map((attachment) => (
                  <div key={attachment.id} className="relative">
                    {attachment.kind === 'photo' ? (
                      <img
                        src={attachment.dataUrl}
                        alt={attachment.name || 'Attached photo'}
                        className="size-14 rounded-lg object-cover"
                      />
                    ) : (
                      <span className="flex h-14 items-center rounded-lg border border-border px-2 text-caption text-foreground">
                        Voice note
                      </span>
                    )}
                    <button
                      type="button"
                      aria-label={`Remove attachment ${attachment.name || 'voice note'}`}
                      onClick={() => setAttachments((current) => current.filter((item) => item.id !== attachment.id))}
                      className="absolute -top-1.5 -right-1.5 flex size-5 items-center justify-center rounded-full bg-primary text-primary-foreground"
                    >
                      <X className="size-3" aria-hidden="true" />
                    </button>
                  </div>
                ))}
              </div>
            ) : null}
            {recorder.recording ? (
              <p role="status" className="mb-1.5 flex items-center gap-1.5 text-caption text-destructive">
                <span className="size-2 animate-pulse rounded-full bg-destructive" />
                Recording voice note… {formatElapsed(recorder.elapsedMs)}
              </p>
            ) : null}
            {transcribing ? <p className="mb-1.5 text-caption text-muted-foreground">Transcribing…</p> : null}
            <div className="flex items-end gap-2 rounded-2xl border border-border bg-surface-1 p-2">
              <input
                ref={photoInputRef}
                type="file"
                accept="image/*"
                multiple
                aria-label="Photo file"
                className="hidden"
                onChange={(event) => {
                  void addPhotos(Array.from(event.target.files ?? []));
                  event.target.value = '';
                }}
              />
              <button
                type="button"
                aria-label="Attach photo"
                disabled={sending || recorder.recording || transcribing || Boolean(activeSync)}
                onClick={() => photoInputRef.current?.click()}
                className="flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-hover hover:text-foreground disabled:opacity-40"
              >
                <ImagePlus className="size-4" aria-hidden="true" />
              </button>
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
                aria-label={recorder.recording ? 'Stop voice input' : 'Talk to Coach'}
                disabled={transcribing || sending || (Boolean(activeSync) && !recorder.recording)}
                onClick={() => void toggleRecording()}
                className={
                  recorder.recording
                    ? 'flex size-8 shrink-0 items-center justify-center rounded-full bg-destructive text-destructive-foreground transition-colors disabled:opacity-40'
                    : 'flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-hover hover:text-foreground disabled:opacity-40'
                }
              >
                {recorder.recording ? (
                  <Square className="size-3.5" aria-hidden="true" />
                ) : (
                  <Mic className="size-4" aria-hidden="true" />
                )}
              </button>
              <button
                type="button"
                aria-label="Send"
                disabled={(!input.trim() && attachments.length === 0) || sending || recorder.recording || transcribing}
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
      <NewReportDialog
        open={newReportOpen}
        onClose={() => setNewReportOpen(false)}
        onCreated={(report) => {
          setNewReportOpen(false);
          setCoachReportId(report.id);
        }}
      />
      <CoachingLoopDialog open={newLoopOpen} onClose={() => setNewLoopOpen(false)} />
      <ReportDetailDialog report={selectedReport} onClose={() => setCoachReportId(null)} onChanged={() => void refresh()} />
      <CompassDialog open={compassOpen} onClose={() => setCompassOpen(false)} />
      <KickoffDialog open={kickoffOpen} onClose={() => setKickoffOpen(false)} />
    </section>
  );
}
