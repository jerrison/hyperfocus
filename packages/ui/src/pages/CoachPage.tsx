import { Sparkles, X } from 'lucide-react';
import { PlaceholderPage } from '../components/PlaceholderPage';
import { useUiStore } from '../state/uiStore';

export function CoachPage() {
  const coachHandoff = useUiStore((state) => state.coachHandoff);
  const setCoachHandoff = useUiStore((state) => state.setCoachHandoff);

  return (
    <div className="flex min-w-0 flex-1 flex-col gap-2">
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
            onClick={() => setCoachHandoff(null)}
            className="flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-hover hover:text-foreground"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        </section>
      ) : null}
      <PlaceholderPage
        title="Coach"
        description="The in-app guide that reviews progress, runs daily syncs and loops, and proposes plan changes."
        icon={Sparkles}
        items={[
          'Daily and weekly syncs',
          'Coach read and suggestions',
          'Loops and routines',
          'Local-first replacement for hosted coach features',
        ]}
      />
    </div>
  );
}
