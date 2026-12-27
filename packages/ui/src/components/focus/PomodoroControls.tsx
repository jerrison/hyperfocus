import { POMODORO_PRESETS, defaultPomodoroPreference } from '@superfocus/core';
import { useFocusSettings } from '../../data/queries';
import { useFocus } from '../../focus/FocusContext';
import { cn } from '../../lib/cn';

export function PomodoroControls() {
  const { snapshot, command } = useFocus();
  const settings = useFocusSettings().data;
  const pref = settings?.pomodoro ?? defaultPomodoroPreference;
  const phase = snapshot.pomodoro?.phase ?? null;

  const setEnabled = (enabled: boolean, workMinutes = pref.workMinutes, breakMinutes = pref.breakMinutes) => {
    void command({ type: 'setPomodoro', pref: { enabled, workMinutes, breakMinutes } });
  };

  return (
    <section
      aria-label="Pomodoro"
      data-testid="pomodoro-controls"
      data-phase={phase ?? 'off'}
      className="flex flex-col gap-2 rounded-xl border border-border bg-card p-4"
    >
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-body font-semibold text-foreground">Pomodoro</h2>
        {phase ? (
          <span className="text-caption text-muted-foreground">
            {phase === 'work' ? 'Work' : phase === 'break' ? 'Break' : 'Overtime'}
          </span>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Pomodoro rhythm">
        <button
          type="button"
          aria-pressed={!pref.enabled}
          onClick={() => setEnabled(false)}
          className={cn(
            'inline-flex h-7 items-center rounded-lg border px-2.5 text-caption transition-colors',
            !pref.enabled
              ? 'border-primary bg-primary/10 font-medium text-foreground'
              : 'border-border bg-card text-foreground hover:bg-hover',
          )}
        >
          Off
        </button>
        {POMODORO_PRESETS.map((preset) => {
          const active =
            pref.enabled && pref.workMinutes === preset.workMinutes && pref.breakMinutes === preset.breakMinutes;
          return (
            <button
              key={`${preset.workMinutes}-${preset.breakMinutes}`}
              type="button"
              aria-pressed={active}
              onClick={() => setEnabled(true, preset.workMinutes, preset.breakMinutes)}
              className={cn(
                'inline-flex h-7 items-center rounded-lg border px-2.5 text-caption tabular-nums transition-colors',
                active
                  ? 'border-primary bg-primary/10 font-medium text-foreground'
                  : 'border-border bg-card text-foreground hover:bg-hover',
              )}
            >
              {preset.workMinutes} / {preset.breakMinutes}
            </button>
          );
        })}
      </div>
    </section>
  );
}
