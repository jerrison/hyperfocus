import { Check, Pause, Play } from 'lucide-react';
import {
  computeFocusQuality,
  focusHistory,
  focusQualityCopy,
  formatDurationMs,
  resumeLabel,
  toDateKey,
} from '@superfocus/core';
import { useFocusSessions } from '../../data/queries';
import { useFocus, useFocusClock } from '../../focus/FocusContext';
import { resolveGoalColors } from '../../lib/goalColors';
import { useUiStore } from '../../state/uiStore';
import { IconButton } from '../ui/IconButton';
import { FocusRing } from './FocusRing';

export function FocusSessionCard() {
  const { snapshot, command } = useFocus();
  const clock = useFocusClock();
  const theme = useUiStore((state) => state.theme);
  const sessions = useFocusSessions().data ?? [];

  if (snapshot.status === 'idle') return null;

  const isDark = theme === 'dark';
  const colors = resolveGoalColors(snapshot.currentTask?.goalColor, isDark);
  const paused = snapshot.status === 'paused';
  const resume = resumeLabel(snapshot);
  const liveQuality = computeFocusQuality({
    focusedMs: clock.elapsedMs,
    plannedMs: snapshot.plannedMs,
    pausedMs: snapshot.distractionPausedMs,
  });
  const todayKey = toDateKey(new Date());
  const startedToday = snapshot.sessionStartedAt ? toDateKey(new Date(snapshot.sessionStartedAt)) === todayKey : false;
  const todayMs = focusHistory(sessions, todayKey).todayMs + (startedToday ? clock.elapsedMs : 0);
  const title = snapshot.currentTask?.title ?? 'Focus session';
  const clockText = clock.isBreak ? `Break · ${clock.clock}` : clock.clock;

  return (
    <section
      aria-label="Focus session"
      data-testid="focus-session-card"
      className="flex w-full flex-col gap-3 rounded-xl border border-border bg-card p-4"
    >
      <div className="flex items-center gap-3">
        <FocusRing
          progress={clock.progress}
          size={56}
          stroke={5}
          color={colors.lineColor}
          label="Session progress"
        >
          <span className="font-mono text-caption font-semibold tabular-nums text-foreground">{clock.clock}</span>
        </FocusRing>
        <div className="min-w-0 flex-1">
          <p className="text-caption font-medium text-muted-foreground">
            {paused ? 'Paused' : clock.isBreak ? 'On break' : 'Focusing'}
          </p>
          <p className="truncate text-body font-semibold text-foreground">{title}</p>
          <p className="text-caption text-muted-foreground" aria-label="Focus clock">
            {clockText}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {paused ? (
            <IconButton label={resume} variant="outline" size="sm" onClick={() => void command({ type: 'resume' })}>
              <Play className="size-3.5" aria-hidden="true" />
            </IconButton>
          ) : (
            <IconButton label="Pause focus" variant="outline" size="sm" onClick={() => void command({ type: 'pause' })}>
              <Pause className="size-3.5" aria-hidden="true" />
            </IconButton>
          )}
          <IconButton
            label="Finish focus"
            variant="outline"
            size="sm"
            onClick={() => void command({ type: 'finish', origin: 'main' })}
          >
            <Check className="size-3.5" aria-hidden="true" />
          </IconButton>
        </div>
      </div>

      <div className="flex items-center gap-3 rounded-lg border border-border-subtle bg-surface-2 p-2.5">
        <FocusRing progress={liveQuality / 100} size={40} stroke={4} color={colors.lineColor} label="Focus quality">
          <span className="text-caption font-semibold tabular-nums text-foreground">{liveQuality}</span>
        </FocusRing>
        <div className="min-w-0 flex-1">
          <p className="text-caption font-medium text-muted-foreground">Focus quality</p>
          <p className="text-caption text-foreground">{focusQualityCopy(liveQuality)}</p>
        </div>
      </div>

      <p className="text-caption text-muted-foreground">Today · {formatDurationMs(todayMs)} focused</p>
    </section>
  );
}
