import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { useQueryClient } from '@tanstack/react-query';
import { completeWalkthrough } from '@superfocus/core';
import { useLocalStore } from '../../data/LocalStoreContext';
import { useUiStore } from '../../state/uiStore';

export interface WalkthroughStep {
  id: string;
  title: string;
  body: string;
  route: '/' | '/tasks' | '/journal' | '/toolkit';
  target: string;
}

export const WALKTHROUGH_STEPS: readonly WalkthroughStep[] = [
  {
    id: 'calendar',
    title: 'Your calendar',
    body: 'Blocks, tasks and your focus score live here. Drag to move, double-click to add, and switch between Day, Week and Month.',
    route: '/',
    target: 'calendar',
  },
  {
    id: 'tasks',
    title: 'Tasks by goal',
    body: 'Group tasks by season goal and support area, add milestones, and build today’s Stack.',
    route: '/tasks',
    target: 'nav-tasks',
  },
  {
    id: 'journal',
    title: 'Journal & Brain dump',
    body: 'Capture notes and reflections, or dump what’s on your plate and turn it into tasks.',
    route: '/journal',
    target: 'nav-journal',
  },
  {
    id: 'coach',
    title: 'Your coach',
    body: 'Ask your coach, run daily and weekly syncs, and set up loops. Local rules work offline with no key.',
    route: '/',
    target: 'rail-coach',
  },
  {
    id: 'toolkit',
    title: 'Toolkit',
    body: 'Turn on extensions, read your system calendar, and manage loops.',
    route: '/toolkit',
    target: 'nav-toolkit',
  },
  {
    id: 'settings',
    title: 'Settings',
    body: 'Reminders, floating timer, shortcuts, your data and privacy.',
    route: '/',
    target: 'nav-settings',
  },
];

const CARD_WIDTH = 320;
const CARD_HEIGHT = 210;
const GAP = 12;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function Walkthrough() {
  const navigate = useNavigate();
  const store = useLocalStore();
  const queryClient = useQueryClient();
  const active = useUiStore((state) => state.walkthroughActive);
  const stepIndex = useUiStore((state) => state.walkthroughStep);
  const setWalkthroughStep = useUiStore((state) => state.setWalkthroughStep);
  const stopWalkthrough = useUiStore((state) => state.stopWalkthrough);
  const [rect, setRect] = useState<DOMRect | null>(null);

  const step = WALKTHROUGH_STEPS[clamp(stepIndex, 0, WALKTHROUGH_STEPS.length - 1)] ?? WALKTHROUGH_STEPS[0];

  useEffect(() => {
    if (!active || !step) return;
    void navigate({ to: step.route });
    let frame = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const measure = () => {
      const target = document.querySelector(`[data-tour="${step.target}"]`);
      setRect(target ? target.getBoundingClientRect() : null);
    };
    frame = requestAnimationFrame(measure);
    timer = setTimeout(measure, 80);
    window.addEventListener('resize', measure);
    return () => {
      cancelAnimationFrame(frame);
      if (timer) clearTimeout(timer);
      window.removeEventListener('resize', measure);
    };
  }, [active, step, navigate]);

  const finish = useCallback(async () => {
    try {
      await completeWalkthrough(store);
      await queryClient.invalidateQueries({ queryKey: ['appSettings'] });
    } finally {
      stopWalkthrough();
    }
  }, [store, queryClient, stopWalkthrough]);

  if (!active || !step) return null;

  const index = clamp(stepIndex, 0, WALKTHROUGH_STEPS.length - 1);
  const isLast = index === WALKTHROUGH_STEPS.length - 1;
  const viewportWidth = typeof window === 'undefined' ? 1024 : window.innerWidth;
  const viewportHeight = typeof window === 'undefined' ? 768 : window.innerHeight;

  let cardLeft = (viewportWidth - CARD_WIDTH) / 2;
  let cardTop = (viewportHeight - CARD_HEIGHT) / 2;
  if (rect) {
    cardLeft = clamp(rect.left + rect.width / 2 - CARD_WIDTH / 2, GAP, Math.max(GAP, viewportWidth - CARD_WIDTH - GAP));
    const below = rect.bottom + GAP;
    cardTop = below + CARD_HEIGHT <= viewportHeight - GAP ? below : Math.max(GAP, rect.top - GAP - CARD_HEIGHT);
  }

  return (
    <div className="pointer-events-none fixed inset-0 z-[70]">
      {rect ? (
        <div
          aria-hidden="true"
          data-testid="walkthrough-highlight"
          className="fixed rounded-lg ring-2 ring-primary"
          style={{
            left: rect.left - 4,
            top: rect.top - 4,
            width: rect.width + 8,
            height: rect.height + 8,
            boxShadow: '0 0 0 9999px rgba(15, 23, 42, 0.45)',
          }}
        />
      ) : (
        <div aria-hidden="true" className="fixed inset-0 bg-scrim" />
      )}
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Product walkthrough"
        data-testid="walkthrough-card"
        className="pointer-events-auto fixed flex flex-col gap-2 rounded-xl border border-border bg-card p-4 text-foreground shadow-lg"
        style={{ left: cardLeft, top: cardTop, width: CARD_WIDTH }}
      >
        <p className="text-caption font-medium text-muted-foreground">
          Step {index + 1} of {WALKTHROUGH_STEPS.length}
        </p>
        <h2 className="text-heading font-semibold tracking-tight">{step.title}</h2>
        <p className="text-body text-muted-foreground">{step.body}</p>
        <div className="mt-2 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setWalkthroughStep(Math.max(0, index - 1))}
            disabled={index === 0}
            className="h-8 rounded-full border border-border bg-card px-3 text-caption font-medium text-foreground transition-colors hover:bg-hover disabled:pointer-events-none disabled:opacity-40"
          >
            Back
          </button>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void finish()}
              className="h-8 rounded-full px-2.5 text-caption font-medium text-muted-foreground transition-colors hover:bg-hover hover:text-foreground"
            >
              Skip
            </button>
            <button
              type="button"
              onClick={() => {
                if (isLast) void finish();
                else setWalkthroughStep(index + 1);
              }}
              className="h-8 rounded-full bg-primary px-3.5 text-caption font-medium text-primary-foreground transition-colors hover:bg-primary-hover"
            >
              {isLast ? 'Finish' : 'Next'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
