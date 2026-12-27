import { QueryClientContext } from '@tanstack/react-query';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  breakChimeKey,
  buildDesktopSnapshot,
  dismissSessionSummaryInStore,
  displayedElapsedMs,
  emptyDesktopSnapshot,
  executeFocusCommand,
  formatClock,
  getFocusSettings,
  tickFocusInStore,
  type ChimePhase,
  type ChimeStyle,
  type DesktopCommand,
  type DesktopSnapshot,
  type FocusSessionId,
  type LocalStore,
  type SpotlightMode,
} from '@superfocus/core';
import type { DesktopBridge } from '../lib/windows';
import { useUiStore } from '../state/uiStore';

export interface FocusChime {
  style: ChimeStyle;
  phase: ChimePhase;
}

export interface FocusContextValue {
  snapshot: DesktopSnapshot;
  receivedAt: number;
  now: number;
  isDesktop: boolean;
  bridge?: DesktopBridge;
  command: (command: DesktopCommand) => Promise<void>;
  openSpotlight: (mode: SpotlightMode) => Promise<void>;
  localSpotlight: SpotlightMode | null;
  closeLocalSpotlight: () => void;
  subscribeChime: (listener: (chime: FocusChime) => void) => () => void;
}

const FocusContext = createContext<FocusContextValue | null>(null);

export interface FocusProviderProps {
  bridge?: DesktopBridge;
  store?: LocalStore;
  children: ReactNode;
}

export function FocusProvider({ bridge, store, children }: FocusProviderProps) {
  const theme = useUiStore((state) => state.theme);
  const queryClient = useContext(QueryClientContext);
  const isDesktop = Boolean(bridge?.getSnapshot && bridge?.command);
  const [snapshot, setSnapshot] = useState<DesktopSnapshot>(() => emptyDesktopSnapshot(theme));
  const [receivedAt, setReceivedAt] = useState(() => Date.now());
  const [now, setNow] = useState(() => Date.now());
  const [localSpotlight, setLocalSpotlight] = useState<SpotlightMode | null>(null);
  const summarySessionRef = useRef<FocusSessionId | null>(null);
  const lastBreakChimeRef = useRef<string | null>(null);
  const chimeInitializedRef = useRef(false);
  const chimeListeners = useRef(new Set<(chime: FocusChime) => void>());
  const themeRef = useRef(theme);
  themeRef.current = theme;

  const emitChime = useCallback((chime: FocusChime) => {
    for (const listener of chimeListeners.current) listener(chime);
  }, []);

  const subscribeChime = useCallback((listener: (chime: FocusChime) => void) => {
    chimeListeners.current.add(listener);
    return () => {
      chimeListeners.current.delete(listener);
    };
  }, []);

  const refreshLocal = useCallback(
    async (nowMs: number) => {
      if (!store) return;
      const [blocks, tasks, subtasks, goals, sessions, musicSettings] = await Promise.all([
        store.blocks.list(),
        store.tasks.list(),
        store.subtasks.list(),
        store.goals.list(),
        store.focusSessions.list(),
        store.musicSettings.get('music'),
      ]);
      const open = sessions
        .filter((session) => session.status === 'active' || session.status === 'paused')
        .sort((a, b) => b.startedAt.localeCompare(a.startedAt) || a.id.localeCompare(b.id))[0] ?? null;
      let summarySession = summarySessionRef.current
        ? (sessions.find((session) => session.id === summarySessionRef.current) ?? null)
        : null;
      if (summarySession && summarySession.summaryDismissedAt !== null) {
        summarySessionRef.current = null;
        summarySession = null;
      }
      const next = buildDesktopSnapshot({
        session: open,
        summarySession,
        blocks,
        tasks,
        subtasks,
        goals,
        theme: themeRef.current,
        music: {
          isPlaying: musicSettings?.playing ?? false,
          station: musicSettings?.station ?? null,
          track: musicSettings?.track ?? null,
          volume: musicSettings?.volume ?? 30,
        },
        nowMs,
        widgetVisible: false,
      });
      setSnapshot(next);
      setReceivedAt(Date.now());
    },
    [store],
  );

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (isDesktop && bridge) {
      let cancelled = false;
      void bridge.getSnapshot?.().then((value) => {
        if (cancelled || !value) return;
        setSnapshot(value);
        setReceivedAt(Date.now());
      });
      const unsubscribe = bridge.onSnapshot?.((value) => {
        setSnapshot(value);
        setReceivedAt(Date.now());
      });
      return () => {
        cancelled = true;
        unsubscribe?.();
      };
    }
    if (!store) return;
    let cancelled = false;
    const tick = async () => {
      const current = new Date();
      const result = await tickFocusInStore(store, current);
      if (cancelled) return;
      const key = breakChimeKey(result.session, current.getTime());
      if (result.transition === 'break-started') {
        const settings = await getFocusSettings(store);
        emitChime({ style: settings.chimeStyle, phase: 'focus-end' });
        if (key) lastBreakChimeRef.current = key;
      } else if (!chimeInitializedRef.current) {
        lastBreakChimeRef.current = key;
      } else if (key && key !== lastBreakChimeRef.current) {
        lastBreakChimeRef.current = key;
        const settings = await getFocusSettings(store);
        emitChime({ style: settings.chimeStyle, phase: 'break-end' });
      }
      chimeInitializedRef.current = true;
      await refreshLocal(current.getTime());
    };
    void tick();
    const timer = setInterval(() => void tick(), 1000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [bridge, emitChime, isDesktop, refreshLocal, store]);

  const command = useCallback(
    async (next: DesktopCommand) => {
      if (isDesktop && bridge?.command) {
        await bridge.command(next);
        return;
      }
      if (!store) return;
      const previousSummary = summarySessionRef.current;
      const result = await executeFocusCommand(store, next);
      if (result.events.some((event) => event.type === 'session-started') && previousSummary) {
        await dismissSessionSummaryInStore(store, previousSummary);
      }
      if (result.summarySessionId) summarySessionRef.current = result.summarySessionId;
      if (result.events.some((event) => event.type === 'summary-dismissed')) summarySessionRef.current = null;
      if (result.events.some((event) => event.type === 'session-started')) summarySessionRef.current = null;
      await refreshLocal(Date.now());
      void queryClient?.invalidateQueries();
    },
    [bridge, isDesktop, queryClient, refreshLocal, store],
  );

  const openSpotlight = useCallback(
    async (mode: SpotlightMode) => {
      if (bridge?.openSpotlight) {
        await bridge.openSpotlight(mode);
        return;
      }
      setLocalSpotlight(mode);
    },
    [bridge],
  );

  const closeLocalSpotlight = useCallback(() => setLocalSpotlight(null), []);

  const value = useMemo<FocusContextValue>(
    () => ({
      snapshot,
      receivedAt,
      now,
      isDesktop,
      bridge,
      command,
      openSpotlight,
      localSpotlight,
      closeLocalSpotlight,
      subscribeChime,
    }),
    [bridge, closeLocalSpotlight, command, isDesktop, localSpotlight, now, openSpotlight, receivedAt, snapshot, subscribeChime],
  );

  return <FocusContext.Provider value={value}>{children}</FocusContext.Provider>;
}

export function useFocus(): FocusContextValue {
  const value = useContext(FocusContext);
  if (!value) throw new Error('useFocus must be used inside FocusProvider');
  return value;
}

export interface FocusClock {
  elapsedMs: number;
  phaseRemainingMs: number;
  overtimeMs: number;
  clock: string;
  progress: number;
  isBreak: boolean;
  isOvertime: boolean;
}

export function useFocusClock(): FocusClock {
  const { snapshot, receivedAt, now } = useFocus();
  const elapsedMs = displayedElapsedMs(snapshot, now, receivedAt);
  const pomodoro = snapshot.pomodoro;
  if (!pomodoro) {
    const progress = snapshot.plannedMs && snapshot.plannedMs > 0 ? Math.min(1, elapsedMs / snapshot.plannedMs) : 0;
    return {
      elapsedMs,
      phaseRemainingMs: 0,
      overtimeMs: 0,
      clock: formatClock(elapsedMs),
      progress,
      isBreak: false,
      isOvertime: false,
    };
  }
  const tickMs = pomodoro.counting ? Math.max(0, now - receivedAt) : 0;
  const phaseRemainingMs = Math.max(0, pomodoro.phaseRemainingMs - tickMs);
  const overtimeMs = pomodoro.overtimeMs + (pomodoro.phase === 'overtime' ? tickMs : 0);
  const isBreak = pomodoro.phase === 'break';
  const isOvertime = pomodoro.phase === 'overtime';
  const progress = isOvertime ? 1 : Math.min(1, Math.max(0, 1 - phaseRemainingMs / Math.max(1, pomodoro.phaseTotalMs)));
  return {
    elapsedMs,
    phaseRemainingMs,
    overtimeMs,
    clock: isOvertime ? `+${formatClock(overtimeMs)}` : formatClock(phaseRemainingMs),
    progress,
    isBreak,
    isOvertime,
  };
}
