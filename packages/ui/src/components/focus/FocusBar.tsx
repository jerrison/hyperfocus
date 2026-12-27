import { useNavigate } from '@tanstack/react-router';
import { Check, Pause, Play } from 'lucide-react';
import { resumeLabel, toDateKey } from '@superfocus/core';
import { useFocus, useFocusClock } from '../../focus/FocusContext';
import { cn } from '../../lib/cn';
import { resolveGoalColors } from '../../lib/goalColors';
import { useUiStore } from '../../state/uiStore';
import { IconButton } from '../ui/IconButton';

export function FocusBar() {
  const { snapshot, command } = useFocus();
  const clock = useFocusClock();
  const theme = useUiStore((state) => state.theme);
  const selectBlock = useUiStore((state) => state.selectBlock);
  const navigate = useNavigate();

  if (snapshot.status === 'idle') return null;

  const isDark = theme === 'dark';
  const colors = resolveGoalColors(snapshot.currentTask?.goalColor, isDark);
  const title = snapshot.currentTask?.title ?? 'Focus';
  const paused = snapshot.status === 'paused';
  const resume = resumeLabel(snapshot);
  const clockText = clock.isBreak ? `Break · ${clock.clock}` : clock.clock;

  const openBlock = () => {
    if (snapshot.currentTask?.blockId) {
      selectBlock(snapshot.currentTask.blockId, toDateKey(new Date()));
    }
    void navigate({ to: '/' });
  };

  return (
    <div
      role="region"
      aria-label="Focus timer"
      data-testid="focus-bar"
      data-status={snapshot.status}
      className="flex h-11 shrink-0 items-center gap-2 px-3 text-body"
      style={{ backgroundColor: colors.eventColor, color: colors.textColor }}
    >
      <button
        type="button"
        onClick={openBlock}
        className="flex min-w-0 flex-1 items-center gap-2 text-left"
        aria-label={`Open ${title}`}
      >
        <span
          className={cn('size-2 shrink-0 rounded-full', snapshot.status === 'active' && 'animate-pulse')}
          style={{ backgroundColor: colors.lineColor }}
          aria-hidden="true"
        />
        <span className="truncate font-medium">{title}</span>
        {paused ? <span className="shrink-0 text-caption opacity-80">Paused</span> : null}
      </button>
      <span className="shrink-0 font-mono text-body font-semibold tabular-nums" aria-label="Focus clock">
        {clockText}
      </span>
      <div className="flex shrink-0 items-center gap-1">
        {paused ? (
          <IconButton
            label={resume}
            size="sm"
            onClick={() => void command({ type: 'resume' })}
            className="text-current hover:bg-black/10"
          >
            <Play className="size-3.5" aria-hidden="true" />
          </IconButton>
        ) : (
          <IconButton
            label="Pause focus"
            size="sm"
            onClick={() => void command({ type: 'pause' })}
            className="text-current hover:bg-black/10"
          >
            <Pause className="size-3.5" aria-hidden="true" />
          </IconButton>
        )}
        <IconButton
          label="Finish focus"
          size="sm"
          onClick={() => void command({ type: 'finish', origin: 'main' })}
          className="text-current hover:bg-black/10"
        >
          <Check className="size-3.5" aria-hidden="true" />
        </IconButton>
      </div>
    </div>
  );
}
