import { useMemo } from 'react';
import {
  buildRealityLane,
  type Block,
  type DateKey,
  type FocusSession,
  type RealityLaneResult,
  type Task,
  type TrackingCard,
  type TrackingChunk,
  type TrackingIdleSpan,
  type TrackingPrefs,
} from '@superfocus/core';
import {
  useBlocks,
  useFocusSessions,
  useTasks,
  useTrackingCards,
  useTrackingChunks,
  useTrackingIdleSpans,
} from '../data/queries';
import { useNow } from './useNow';
import { useTrackingPrefs } from './useTrackingPrefs';

const EMPTY_CHUNKS: TrackingChunk[] = [];
const EMPTY_IDLE_SPANS: TrackingIdleSpan[] = [];
const EMPTY_CARDS: TrackingCard[] = [];
const EMPTY_BLOCKS: Block[] = [];
const EMPTY_TASKS: Task[] = [];
const EMPTY_SESSIONS: FocusSession[] = [];

export interface TrackingInputs {
  chunks: TrackingChunk[];
  idleSpans: TrackingIdleSpan[];
  cards: TrackingCard[];
  blocks: Block[];
  tasks: Task[];
  focusSessions: FocusSession[];
  prefs: TrackingPrefs | null;
  nowMs: number;
}

export function useTrackingInputs(): TrackingInputs {
  const chunks = useTrackingChunks().data ?? EMPTY_CHUNKS;
  const idleSpans = useTrackingIdleSpans().data ?? EMPTY_IDLE_SPANS;
  const cards = useTrackingCards().data ?? EMPTY_CARDS;
  const blocks = useBlocks().data ?? EMPTY_BLOCKS;
  const tasks = useTasks().data ?? EMPTY_TASKS;
  const focusSessions = useFocusSessions().data ?? EMPTY_SESSIONS;
  const prefs = useTrackingPrefs().data ?? null;
  const nowMs = Math.max(useNow(30_000).getTime(), Date.now());
  return useMemo(
    () => ({ chunks, idleSpans, cards, blocks, tasks, focusSessions, prefs, nowMs }),
    [chunks, idleSpans, cards, blocks, tasks, focusSessions, prefs, nowMs],
  );
}

export function realityLaneFor(
  inputs: TrackingInputs,
  dateKey: DateKey,
  window?: { startedAtMs: number; endedAtMs: number } | null,
): RealityLaneResult {
  return buildRealityLane({
    dateKey,
    nowMs: inputs.nowMs,
    chunks: inputs.chunks,
    idleSpans: inputs.idleSpans,
    cards: inputs.cards,
    blocks: inputs.blocks,
    tasks: inputs.tasks,
    focusSessions: inputs.focusSessions,
    trackingSinceMs: inputs.prefs?.captureStartedMs ?? null,
    window: window ?? null,
  });
}

export function trackingSinceFor(inputs: TrackingInputs, lane: RealityLaneResult): number | null {
  return inputs.prefs?.captureStartedMs ?? lane.trackingSinceMs;
}
