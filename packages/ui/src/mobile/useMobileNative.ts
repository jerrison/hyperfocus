import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  buildReminderSchedule,
  buildWidgetSnapshot,
  mobileReportNotifications,
  resolveMobileIntent,
  toDateKey,
  type Block,
  type FocusSession,
  type Goal,
  type MobileIntent,
  type MobileIntentResult,
  type MobileSettings,
  type Notice,
  type Task,
} from '@superfocus/core';
import type { DesktopSnapshot } from '@superfocus/core';
import { useResolvedTheme } from '../state/uiStore';
import { dispatchBack } from './backHandler';
import { getNative, type MobileNative, type NativePermissionStatus } from './native';

export function focusChronometerBase(
  status: DesktopSnapshot['status'],
  elapsedMs: number,
  nowMs = Date.now(),
): number | null {
  if (status === 'idle') return null;
  return nowMs - Math.max(0, elapsedMs);
}

export function useNative(): MobileNative {
  return useMemo(() => getNative(), []);
}

export function useApplySystemBars(): void {
  const native = useNative();
  const resolved = useResolvedTheme();
  useEffect(() => {
    void native.setSystemBars({ dark: resolved === 'dark' }).catch(() => undefined);
  }, [native, resolved]);
}

export function useNativeStatus(): {
  status: NativePermissionStatus;
  refresh: () => Promise<void>;
  native: MobileNative;
} {
  const native = useNative();
  const [status, setStatus] = useState<NativePermissionStatus>({
    accessibility: false,
    overlay: false,
    notifications: false,
    exactAlarm: false,
    microphone: false,
    camera: false,
    batteryUnrestricted: false,
    screenTime: false,
    screenTimeAvailable: false,
  });
  const refresh = useCallback(async () => {
    try {
      setStatus(await native.getStatus());
    } catch {
      // Native status is best effort; keep the last known values.
    }
  }, [native]);
  useEffect(() => {
    void refresh();
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
    };
  }, [refresh]);
  return { status, refresh, native };
}

export interface MobileSyncInput {
  snapshot: DesktopSnapshot;
  blocks: readonly Block[];
  tasks: readonly Task[];
  goals: readonly Goal[];
  focusSessions: readonly FocusSession[];
  mobileSettings: MobileSettings;
  notices: readonly Notice[];
  clock24: boolean;
  ready: boolean;
  onIntent: (result: MobileIntentResult) => void;
}

export function useMobileSync(input: MobileSyncInput): void {
  const native = useNative();
  const { snapshot, blocks, tasks, goals, focusSessions, mobileSettings, notices, clock24, ready, onIntent } = input;
  const noticesRef = useRef(notices);
  noticesRef.current = notices;
  const mobileSettingsRef = useRef(mobileSettings);
  mobileSettingsRef.current = mobileSettings;
  const onIntentRef = useRef(onIntent);
  onIntentRef.current = onIntent;
  const snapshotRef = useRef(snapshot);
  snapshotRef.current = snapshot;
  const readyRef = useRef(ready);
  readyRef.current = ready;

  const blockingKey = JSON.stringify({
    enabled: mobileSettings.blocking.enabled,
    lockDuringFocus: mobileSettings.blocking.lockDuringFocus,
    mode: mobileSettings.blocking.mode,
    packages: mobileSettings.blocking.apps.map((app) => app.packageName),
    status: snapshot.status,
    label: snapshot.currentTask?.title ?? null,
    goalColor: snapshot.currentTask?.goalColor ?? null,
    startedAt: snapshot.sessionStartedAt ?? null,
  });

  useEffect(() => {
    if (!ready) return;
    const config = JSON.parse(blockingKey) as {
      enabled: boolean;
      lockDuringFocus: boolean;
      mode: 'block' | 'allow';
      packages: string[];
      status: DesktopSnapshot['status'];
      label: string | null;
      goalColor: string | null;
      startedAt: string | null;
    };
    void native
      .setBlockingConfig({
        enabled: config.enabled && config.lockDuringFocus,
        mode: config.mode,
        packages: config.packages,
        focusActive: config.status !== 'idle',
        focusLabel: config.label,
        focusGoalColor: config.goalColor,
        sessionStartedAt: focusChronometerBase(config.status, snapshotRef.current.elapsedMs),
        paused: config.status === 'paused',
      })
      .catch(() => undefined);
  }, [blockingKey, native, ready]);

  const widgetKey = JSON.stringify({
    todayKey: toDateKey(new Date()),
    blocks: blocks.map((block) => [
      block.id,
      block.title,
      block.startTime,
      block.endTime,
      block.isCompleted,
      block.isAllDay,
      block.type,
      block.goalId,
      block.recurrence,
      block.recurrenceExceptions,
    ]),
    tasks: tasks.map((task) => [
      task.id,
      task.title,
      task.isHabit,
      task.completedAt,
      task.completionDates,
      task.goalId,
      task.order,
      task.plannedFor,
      task.estimatedMinutes,
      task.deadline,
    ]),
    goals: goals.map((goal) => [goal.id, goal.name, goal.color, goal.archived]),
    sessions: focusSessions.map((session) => [session.id, session.status, session.endedAt, session.actualFocusDurationMs]),
    enabled: mobileSettings.widgets.enabled,
  });

  useEffect(() => {
    if (!ready) return;
    const timer = window.setTimeout(() => {
      const snapshotData = buildWidgetSnapshot({
        todayKey: toDateKey(new Date()),
        now: new Date(),
        blocks: [...blocks],
        tasks: [...tasks],
        goals: [...goals],
        focusSessions: [...focusSessions],
        clock24,
        enabled: mobileSettings.widgets.enabled,
      });
      void native.updateWidgets(snapshotData).catch(() => undefined);
    }, 250);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [widgetKey, native, clock24, ready]);

  const liveActivityKey = JSON.stringify({
    status: snapshot.status,
    title: snapshot.currentTask?.title ?? null,
    goalColor: snapshot.currentTask?.goalColor ?? null,
    startedAt: snapshot.sessionStartedAt ?? null,
    paused: snapshot.status === 'paused',
    elapsed: snapshot.status === 'paused' ? Math.round(snapshot.elapsedMs / 1000) : null,
  });

  useEffect(() => {
    if (!ready) return;
    const status = snapshot.status;
    const paused = status === 'paused';
    void native
      .updateLiveActivity({
        status: status === 'idle' ? 'idle' : paused ? 'paused' : 'running',
        title: snapshot.currentTask?.title ?? null,
        goalColor: snapshot.currentTask?.goalColor ?? null,
        elapsedMs: Math.max(0, snapshot.elapsedMs),
        chronometerBase: focusChronometerBase(status, snapshotRef.current.elapsedMs),
        paused,
      })
      .catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveActivityKey, native, ready]);

  const reminderKey = JSON.stringify({
    blocks: blocks.map((block) => [block.id, block.title, block.startTime, block.endTime, block.isCompleted, block.isAllDay, block.type, block.recurrence, block.recurrenceExceptions]),
    enabled: mobileSettings.notifications.enabled,
    leadSeconds: mobileSettings.notifications.leadSeconds,
    quietHours: mobileSettings.notifications.quietHours,
    hideDetails: mobileSettings.notifications.hideDetails,
    clock24,
  });
  const [reminderTick, setReminderTick] = useState(0);

  useEffect(() => {
    const timer = window.setInterval(() => setReminderTick((value) => value + 1), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void (async () => {
        let allowed = true;
        try {
          allowed = (await native.getStatus()).notifications;
        } catch {
          // Keep the previous behavior when the native status is unavailable.
        }
        if (cancelled) return;
        const reminders = buildReminderSchedule({
          blocks: [...blocks],
          from: new Date(),
          leadSeconds: mobileSettings.notifications.leadSeconds,
          enabled: mobileSettings.notifications.enabled && allowed,
          clock24,
          quietHours: mobileSettings.notifications.quietHours,
        });
        await native
          .scheduleReminders(reminders, blocks.map((block) => block.id), {
            hideDetails: mobileSettings.notifications.hideDetails,
          })
          .catch(() => undefined);
      })();
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reminderKey, reminderTick, native, clock24, ready]);

  const reportNotificationsKey = JSON.stringify({
    enabled: mobileSettings.notifications.enabled,
    reportNotifications: mobileSettings.notifications.reportNotifications,
    hideDetails: mobileSettings.notifications.hideDetails,
    notices: notices.map((notice) => [notice.id, notice.type, notice.title, notice.body, notice.readAt, notice.reportId ?? null]),
  });

  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void (async () => {
        let allowed = true;
        try {
          allowed = (await native.getStatus()).notifications;
        } catch {
          // Keep the previous behavior when the native status is unavailable.
        }
        if (cancelled) return;
        const settings = mobileSettingsRef.current;
        const items = mobileReportNotifications(noticesRef.current, {
          reportNotifications: settings.notifications.enabled && allowed && settings.notifications.reportNotifications,
          hideDetails: settings.notifications.hideDetails,
        });
        await native.scheduleReportNotifications(items).catch(() => undefined);
      })();
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [reportNotificationsKey, native, ready]);

  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    const consume = async () => {
      try {
        const intent: MobileIntent | null = await native.getLaunchIntent();
        if (cancelled || !intent) return;
        const resolved = resolveMobileIntent(intent);
        if (
          resolved.tab ||
          resolved.openBlock ||
          resolved.brainDumpText ||
          resolved.toggleHabitId ||
          resolved.startFocusBlockId ||
          resolved.openTaskId ||
          resolved.openReportId ||
          resolved.focusAction ||
          resolved.quickAdd
        ) {
          onIntentRef.current(resolved);
        }
      } catch {
        // Ignore intent failures.
      }
    };
    void consume();
    const onVisible = () => {
      if (document.visibilityState === 'visible') void consume();
    };
    const onIntentEvent = () => void consume();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    window.addEventListener('superfocus-intent', onIntentEvent);
    let handle: { remove: () => Promise<void> | void } | null = null;
    void Promise.resolve(native.addListener('intent', () => void consume()))
      .then((value) => {
        if (cancelled) void value.remove();
        else handle = value;
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
      window.removeEventListener('superfocus-intent', onIntentEvent);
      void handle?.remove();
    };
  }, [native, ready]);

  useEffect(() => {
    let cancelled = false;
    let backHandle: { remove: () => Promise<void> | void } | null = null;
    void Promise.resolve(
      native.addListener('backButton', () => {
        if (!readyRef.current || !dispatchBack()) void native.exitApp().catch(() => undefined);
      }),
    )
      .then((value) => {
        if (cancelled) void value.remove();
        else backHandle = value;
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      void backHandle?.remove();
    };
  }, [native]);
}

export interface SpeechInputOptions {
  onPartial?: (text: string) => void;
  onFinal?: (text: string) => void;
  onError?: (message: string) => void;
  onEnd?: () => void;
}

export function useSpeechInput(options: SpeechInputOptions): {
  listening: boolean;
  available: boolean | null;
  start: () => Promise<void>;
  stop: () => Promise<void>;
  toggle: () => Promise<void>;
} {
  const native = useNative();
  const [listening, setListening] = useState(false);
  const [available, setAvailable] = useState<boolean | null>(null);
  const optionsRef = useRef(options);
  optionsRef.current = options;

  useEffect(() => {
    let cancelled = false;
    void native
      .speechAvailable()
      .then((value) => {
        if (!cancelled) setAvailable(value);
      })
      .catch(() => {
        if (!cancelled) setAvailable(false);
      });
    return () => {
      cancelled = true;
    };
  }, [native]);

  useEffect(() => {
    const handles: { remove: () => Promise<void> | void }[] = [];
    let cancelled = false;
    const register = async () => {
      const add = async (event: string, listener: (data: unknown) => void) => {
        const handle = await native.addListener(event, listener);
        if (cancelled) {
          void handle.remove();
          return;
        }
        handles.push(handle);
      };
      await add('speechPartial', (data) => {
        const text = (data as { text?: string } | null)?.text ?? '';
        if (text) optionsRef.current.onPartial?.(text);
      });
      await add('speechResult', (data) => {
        const text = (data as { text?: string } | null)?.text ?? '';
        if (text) optionsRef.current.onFinal?.(text);
      });
      await add('speechError', (data) => {
        const message = (data as { message?: string } | null)?.message ?? 'Speech recognition failed.';
        setListening(false);
        optionsRef.current.onError?.(message);
      });
      await add('speechEnd', () => {
        setListening(false);
        optionsRef.current.onEnd?.();
      });
    };
    void register().catch(() => undefined);
    return () => {
      cancelled = true;
      for (const handle of handles) void handle.remove();
    };
  }, [native]);

  const start = useCallback(async () => {
    setListening(true);
    try {
      if (native.isNative) {
        const status = await native.requestPermissions({ microphone: true });
        if (!status.microphone) {
          setListening(false);
          optionsRef.current.onError?.('Microphone permission is needed for voice input.');
          return;
        }
      }
      await native.startSpeech({ language: 'auto' });
    } catch {
      setListening(false);
      optionsRef.current.onError?.('Speech recognition could not start.');
    }
  }, [native]);

  const stop = useCallback(async () => {
    try {
      await native.stopSpeech();
    } catch {
      // Ignore stop failures.
    }
    setListening(false);
  }, [native]);

  const toggle = useCallback(async () => {
    if (listening) await stop();
    else await start();
  }, [listening, start, stop]);

  useEffect(() => {
    return () => {
      void native.stopSpeech().catch(() => undefined);
    };
  }, [native]);

  return { listening, available, start, stop, toggle };
}
