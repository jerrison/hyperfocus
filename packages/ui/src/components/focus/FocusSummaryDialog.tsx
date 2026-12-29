import { useMemo } from 'react';
import { buildRealityLane, toDateKey, type Block, type FocusSession, type Goal, type Task, type TrackingCard, type TrackingChunk, type TrackingIdleSpan } from '@superfocus/core';
import {
  useBlocks,
  useFocusSessions,
  useGoals,
  useTasks,
  useTrackingCards,
  useTrackingChunks,
  useTrackingIdleSpans,
} from '../../data/queries';
import { useFocus } from '../../focus/FocusContext';
import { useNow } from '../../lib/useNow';
import { useTrackingPrefs } from '../../lib/useTrackingPrefs';
import { useResolvedTheme } from '../../state/uiStore';
import { Modal } from '../ui/Modal';
import { hasBreakdownContent } from '../calendar/FocusQualityBreakdown';
import { FocusSummary } from './FocusSummary';

const EMPTY_CHUNKS: TrackingChunk[] = [];
const EMPTY_IDLE_SPANS: TrackingIdleSpan[] = [];
const EMPTY_CARDS: TrackingCard[] = [];
const EMPTY_BLOCKS: Block[] = [];
const EMPTY_TASKS: Task[] = [];
const EMPTY_SESSIONS: FocusSession[] = [];
const EMPTY_GOALS: Goal[] = [];

export function FocusSummaryDialog() {
  const { snapshot, command } = useFocus();
  const summary = snapshot.summary;
  const sessions = useFocusSessions().data ?? EMPTY_SESSIONS;
  const chunks = useTrackingChunks().data ?? EMPTY_CHUNKS;
  const idleSpans = useTrackingIdleSpans().data ?? EMPTY_IDLE_SPANS;
  const cards = useTrackingCards().data ?? EMPTY_CARDS;
  const blocks = useBlocks().data ?? EMPTY_BLOCKS;
  const tasks = useTasks().data ?? EMPTY_TASKS;
  const goals = useGoals().data ?? EMPTY_GOALS;
  const prefs = useTrackingPrefs().data ?? null;
  const nowMs = Math.max(useNow(30_000).getTime(), Date.now());
  const isDark = useResolvedTheme() === 'dark';

  const breakdown = useMemo(() => {
    if (!summary) return null;
    const session = sessions.find((item) => item.id === summary.sessionId);
    if (!session) return null;
    const startedAtMs = new Date(session.startedAt).getTime();
    const endedAtMs = session.endedAt ? new Date(session.endedAt).getTime() : nowMs;
    if (!Number.isFinite(startedAtMs) || !Number.isFinite(endedAtMs) || endedAtMs <= startedAtMs) return null;
    const dateKey = toDateKey(new Date(startedAtMs));
    const sessionEndIso = session.endedAt ?? new Date(endedAtMs).toISOString();
    const excludeSpans = session.pauses
      .map((pause) => {
        const pauseStart = new Date(pause.pausedAt).getTime();
        const pauseEnd = new Date(pause.resumedAt ?? sessionEndIso).getTime();
        return { startedAtMs: pauseStart, endedAtMs: pauseEnd };
      })
      .filter(
        (span) =>
          Number.isFinite(span.startedAtMs) &&
          Number.isFinite(span.endedAtMs) &&
          span.endedAtMs > span.startedAtMs,
      );
    const result = buildRealityLane({
      dateKey,
      nowMs,
      chunks,
      idleSpans,
      cards,
      blocks,
      tasks,
      focusSessions: sessions,
      trackingSinceMs: prefs?.captureStartedMs ?? null,
      window: { startedAtMs, endedAtMs },
      excludeSpans,
    });
    return hasBreakdownContent(result.breakdown) ? result.breakdown : null;
  }, [summary, sessions, chunks, idleSpans, cards, blocks, tasks, prefs, nowMs]);

  if (!summary || snapshot.summaryOwner === 'widget') return null;
  const close = () => void command({ type: 'dismissSummary', sessionId: summary.sessionId });
  return (
    <Modal open onClose={close} label="Focus session complete">
      <FocusSummary
        key={summary.sessionId}
        summary={summary}
        remainingBlocks={snapshot.remainingBlocks}
        plannedTasks={snapshot.plannedTasks}
        onCommand={command}
        onClose={close}
        breakdown={breakdown}
        goals={goals}
        isDark={isDark}
      />
    </Modal>
  );
}
