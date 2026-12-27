import { useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { useQueryClient } from '@tanstack/react-query';
import { BookOpen, Calendar, Check, Compass, Sparkles, Wrench } from 'lucide-react';
import {
  clearUserData,
  completeOnboarding,
  ensureCoachSyncs,
  saveOnboardingState,
  saveProfileSettings,
  seedSampleData,
  toDateKey,
} from '@superfocus/core';
import { useLocalStore } from '../../data/LocalStoreContext';
import { useAppSettings } from '../../data/queries';
import { cn } from '../../lib/cn';
import { useUiStore } from '../../state/uiStore';

type Step = 'welcome' | 'profile' | 'plan' | 'tour';

const TOUR_SLIDES = [
  {
    id: 'calendar',
    title: 'Your calendar',
    body: 'Blocks, tasks and your focus score live here. Drag to move, double-click to add, and switch between Day, Week and Month.',
    icon: Calendar,
  },
  {
    id: 'tasks',
    title: 'Tasks by goal',
    body: 'Group tasks by season goal and support area, add milestones, and build today’s Stack.',
    icon: Check,
  },
  {
    id: 'journal',
    title: 'Journal & Brain dump',
    body: 'Capture notes and reflections, or dump what’s on your plate and turn it into tasks.',
    icon: BookOpen,
  },
  {
    id: 'coach',
    title: 'Your coach',
    body: 'Ask your coach, run daily and weekly syncs, and set up loops. Local rules work offline with no key.',
    icon: Sparkles,
  },
  {
    id: 'toolkit',
    title: 'Toolkit & Settings',
    body: 'Turn on extensions, read your system calendar, manage loops, and tune reminders, shortcuts and your data.',
    icon: Wrench,
  },
] as const;

export function OnboardingFlow() {
  const store = useLocalStore();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const appSettings = useAppSettings().data;
  const openSeasonFlow = useUiStore((state) => state.openSeasonFlow);

  const [step, setStep] = useState<Step>('welcome');
  const [choice, setChoice] = useState<'sample' | 'fresh'>('sample');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [tourIndex, setTourIndex] = useState(0);
  const [busy, setBusy] = useState(false);

  if (!appSettings) return null;
  const todayKey = toDateKey(new Date());

  const refresh = async () => {
    await queryClient.invalidateQueries();
  };

  const pickSample = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const seasons = await store.seasons.list();
      if (seasons.length === 0) await seedSampleData(store, todayKey, new Date());
      await saveOnboardingState(store, { sampleDataChoice: 'sample' });
      setChoice('sample');
      setDisplayName(appSettings.profile.displayName === 'Friend' ? '' : appSettings.profile.displayName);
      setEmail(appSettings.profile.email);
      await refresh();
      setStep('profile');
    } finally {
      setBusy(false);
    }
  };

  const pickFresh = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await clearUserData(store);
      await saveOnboardingState(store, { sampleDataChoice: 'fresh' });
      setChoice('fresh');
      setDisplayName(appSettings.profile.displayName === 'Friend' ? '' : appSettings.profile.displayName);
      setEmail(appSettings.profile.email);
      await refresh();
      setStep('profile');
    } finally {
      setBusy(false);
    }
  };

  const saveProfile = async () => {
    const name = displayName.trim() || 'Friend';
    await saveProfileSettings(store, { displayName: name, email: email.trim() });
    await refresh();
    setStep('plan');
  };

  const finish = async (options: { planNow?: boolean } = {}) => {
    if (busy) return;
    setBusy(true);
    try {
      await completeOnboarding(store, choice, new Date());
      await ensureCoachSyncs(store);
      await refresh();
      if (options.planNow) {
        void navigate({ to: '/season' });
        openSeasonFlow('plan');
      }
    } finally {
      setBusy(false);
    }
  };

  const skip = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const current = await store.appSettings.get('app');
      const existingChoice = current?.onboarding.sampleDataChoice;
      const finalChoice = existingChoice === 'fresh' ? 'fresh' : 'sample';
      await completeOnboarding(store, finalChoice, new Date());
      await ensureCoachSyncs(store);
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  const slide = TOUR_SLIDES[tourIndex] ?? TOUR_SLIDES[0];
  const SlideIcon = slide.icon;

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-scrim p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Welcome to Superfocus"
        className="flex max-h-[90vh] w-full max-w-xl flex-col overflow-y-auto rounded-2xl border border-border bg-card p-6 text-foreground shadow-lg"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-caption font-medium text-muted-foreground">
            <Compass className="size-4 text-coach" aria-hidden="true" />
            Superfocus · local-first
          </span>
          <button
            type="button"
            onClick={() => void skip()}
            className="rounded-full px-2.5 py-1 text-caption font-medium text-muted-foreground transition-colors hover:bg-hover hover:text-foreground"
          >
            Skip for now
          </button>
        </div>

        {step === 'welcome' ? (
          <div className="mt-4 flex flex-col gap-4">
            <div>
              <h1 className="text-display font-semibold tracking-tight">Welcome to Superfocus</h1>
              <p className="mt-2 text-body text-muted-foreground">
                Your season, your calendar, your focus — all on this device. No account, no sign-in, and nothing leaves your
                computer.
              </p>
            </div>
            <ul className="flex flex-col gap-1.5 text-body text-foreground">
              <li>• Plan a Season around a small set of goals.</li>
              <li>• Time-block your week and start focus sessions.</li>
              <li>• Journal, brain dump into tasks, and talk to a coach that works offline.</li>
            </ul>
            <div className="flex flex-col gap-2 sm:flex-row">
              <button
                type="button"
                disabled={busy}
                onClick={() => void pickSample()}
                className="h-10 flex-1 rounded-full bg-primary px-4 text-body font-medium text-primary-foreground transition-colors hover:bg-primary-hover disabled:opacity-50"
              >
                Continue with sample data
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void pickFresh()}
                className="h-10 flex-1 rounded-full border border-border bg-card px-4 text-body font-medium text-foreground transition-colors hover:bg-hover disabled:opacity-50"
              >
                Start fresh
              </button>
            </div>
            <p className="text-caption text-muted-foreground">
              Sample data loads a Winter 2026 season with goals, tasks, blocks and a journal entry. You can start fresh instead
              and plan your own Season.
            </p>
          </div>
        ) : null}

        {step === 'profile' ? (
          <div className="mt-4 flex flex-col gap-4">
            <div>
              <h1 className="text-heading-lg font-semibold tracking-tight">What should we call you?</h1>
              <p className="mt-1 text-body text-muted-foreground">
                This is a local profile stored only on this device. No account is created.
              </p>
            </div>
            <label className="flex flex-col gap-1 text-caption text-muted-foreground">
              Display name
              <input
                autoFocus
                aria-label="Your name"
                value={displayName}
                onChange={(event) => setDisplayName(event.target.value)}
                placeholder="Friend"
                className="h-10 rounded-lg border border-border bg-card px-3 text-body text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-focus"
              />
            </label>
            <label className="flex flex-col gap-1 text-caption text-muted-foreground">
              Email (optional, local only)
              <input
                aria-label="Your email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="you@example.com"
                className="h-10 rounded-lg border border-border bg-card px-3 text-body text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-focus"
              />
            </label>
            <div className="flex justify-between gap-2">
              <button
                type="button"
                onClick={() => setStep('welcome')}
                className="h-10 rounded-full border border-border bg-card px-4 text-body font-medium text-foreground transition-colors hover:bg-hover"
              >
                Back
              </button>
              <button
                type="button"
                onClick={() => void saveProfile()}
                className="h-10 rounded-full bg-primary px-5 text-body font-medium text-primary-foreground transition-colors hover:bg-primary-hover"
              >
                Continue
              </button>
            </div>
          </div>
        ) : null}

        {step === 'plan' ? (
          <div className="mt-4 flex flex-col gap-4">
            <div>
              <h1 className="text-heading-lg font-semibold tracking-tight">Plan your Season</h1>
              <p className="mt-1 text-body text-muted-foreground">
                A Season is a named stretch of weeks with a manifesto and a few goals. You can plan it now or come back any time
                from the Season page.
              </p>
            </div>
            <div className="flex flex-col gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void finish({ planNow: true })}
                className="h-10 rounded-full bg-primary px-4 text-body font-medium text-primary-foreground transition-colors hover:bg-primary-hover disabled:opacity-50"
              >
                Plan my Season now
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setTourIndex(0);
                  setStep('tour');
                }}
                className="h-10 rounded-full border border-border bg-card px-4 text-body font-medium text-foreground transition-colors hover:bg-hover disabled:opacity-50"
              >
                I&apos;ll plan later — show me around
              </button>
            </div>
            <button
              type="button"
              onClick={() => setStep('profile')}
              className="self-start text-caption font-medium text-muted-foreground underline-offset-2 hover:underline"
            >
              Back
            </button>
          </div>
        ) : null}

        {step === 'tour' ? (
          <div className="mt-4 flex flex-col gap-4">
            <div className="flex items-center gap-2 text-caption font-medium text-muted-foreground">
              <SlideIcon className="size-4 text-coach" aria-hidden="true" />
              Step {tourIndex + 1} of {TOUR_SLIDES.length}
            </div>
            <div>
              <h1 className="text-heading-lg font-semibold tracking-tight">{slide.title}</h1>
              <p className="mt-2 text-body text-muted-foreground">{slide.body}</p>
            </div>
            <div className="flex items-center gap-1.5">
              {TOUR_SLIDES.map((item, index) => (
                <span
                  key={item.id}
                  className={cn('h-1.5 flex-1 rounded-full', index === tourIndex ? 'bg-primary' : 'bg-muted')}
                />
              ))}
            </div>
            <div className="flex justify-between gap-2">
              <button
                type="button"
                onClick={() => (tourIndex === 0 ? setStep('plan') : setTourIndex(tourIndex - 1))}
                className="h-10 rounded-full border border-border bg-card px-4 text-body font-medium text-foreground transition-colors hover:bg-hover"
              >
                Back
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void finish()}
                  className="h-10 rounded-full px-3 text-body font-medium text-muted-foreground transition-colors hover:bg-hover hover:text-foreground"
                >
                  Skip tour
                </button>
                {tourIndex < TOUR_SLIDES.length - 1 ? (
                  <button
                    type="button"
                    onClick={() => setTourIndex(tourIndex + 1)}
                    className="h-10 rounded-full bg-primary px-5 text-body font-medium text-primary-foreground transition-colors hover:bg-primary-hover"
                  >
                    Next
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void finish()}
                    className="h-10 rounded-full bg-primary px-5 text-body font-medium text-primary-foreground transition-colors hover:bg-primary-hover disabled:opacity-50"
                  >
                    Finish tour
                  </button>
                )}
              </div>
            </div>
          </div>
        ) : null}

      </div>
    </div>
  );
}
