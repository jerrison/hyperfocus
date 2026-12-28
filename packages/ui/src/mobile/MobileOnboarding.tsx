import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  clearUserData,
  completeOnboarding,
  ensureCoachSyncs,
  ensureInbox,
  saveOnboardingState,
  saveProfileSettings,
  seedSampleData,
  toDateKey,
} from '@superfocus/core';
import { useLocalStore } from '../data/LocalStoreContext';
import { useAppSettings } from '../data/queries';
import { cn } from '../lib/cn';
import { HelpSheet } from './HelpSheet';

export function MobileOnboarding() {
  const store = useLocalStore();
  const queryClient = useQueryClient();
  const appSettings = useAppSettings().data;
  const [choice, setChoice] = useState<'sample' | 'fresh'>('sample');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);

  const finish = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const todayKey = toDateKey(new Date());
      if (choice === 'sample') {
        const seasons = await store.seasons.list();
        if (seasons.length === 0) await seedSampleData(store, todayKey, new Date());
        await saveOnboardingState(store, { sampleDataChoice: 'sample' });
      } else {
        await clearUserData(store);
        const { inbox } = ensureInbox([], new Date());
        await store.goals.save(inbox);
        await saveOnboardingState(store, { sampleDataChoice: 'fresh' });
      }
      await saveProfileSettings(store, { displayName: name.trim() || 'Friend' });
      await completeOnboarding(store, choice, new Date());
      await ensureCoachSyncs(store);
      await queryClient.invalidateQueries();
    } catch {
      toast("Couldn't finish setup.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-y-auto bg-background px-5 pt-[calc(2.5rem+env(safe-area-inset-top))] pb-[calc(1.5rem+env(safe-area-inset-bottom))]">
      <div className="mx-auto flex w-full max-w-sm flex-1 flex-col">
        <div className="flex flex-col items-center gap-2 text-center">
          <span className="flex size-12 items-center justify-center rounded-2xl bg-primary text-heading font-bold text-primary-foreground">
            S
          </span>
          <h1 className="text-display font-semibold tracking-tight text-foreground">Make the most of your time.</h1>
          <p className="text-body text-muted-foreground">
            Your Superfocus companion: calendar, tasks, coach, journal and stats. Local-first, no account.
          </p>
        </div>

        <div className="mt-6 flex flex-col gap-2" role="group" aria-label="Starting data">
          <button
            type="button"
            aria-pressed={choice === 'sample'}
            onClick={() => setChoice('sample')}
            className={cn(
              'rounded-2xl border p-3.5 text-left',
              choice === 'sample' ? 'border-primary bg-selected' : 'border-border bg-card',
            )}
          >
            <span className="block text-body font-semibold text-foreground">Continue with sample data</span>
            <span className="block text-caption text-muted-foreground">Explore with a season, goals, tasks and blocks.</span>
          </button>
          <button
            type="button"
            aria-pressed={choice === 'fresh'}
            onClick={() => setChoice('fresh')}
            className={cn(
              'rounded-2xl border p-3.5 text-left',
              choice === 'fresh' ? 'border-primary bg-selected' : 'border-border bg-card',
            )}
          >
            <span className="block text-body font-semibold text-foreground">Start fresh</span>
            <span className="block text-caption text-muted-foreground">Begin with an empty calendar and Inbox.</span>
          </button>
        </div>

        <label className="mt-4 flex flex-col gap-1 text-caption text-muted-foreground">
          Your name
          <input
            aria-label="Your name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder={appSettings?.profile.displayName === 'Friend' ? 'Friend' : (appSettings?.profile.displayName ?? 'Friend')}
            className="h-11 rounded-xl border border-border bg-card px-3 text-body text-foreground outline-none"
          />
        </label>

        <p className="mt-4 text-caption text-muted-foreground">
          This companion keeps your calendar, tasks, journal, focus and blocking on your phone. Season planning, coaching
          kickoff, calendar connections and website blocking stay on desktop/web. No account needed.
        </p>

        <button
          type="button"
          onClick={() => setHelpOpen(true)}
          className="mt-2 h-12 rounded-full border border-border bg-card text-caption font-medium text-foreground"
        >
          How it works
        </button>

        <button
          type="button"
          disabled={busy}
          onClick={() => void finish()}
          className="mt-auto h-14 rounded-full bg-primary text-body font-medium text-primary-foreground disabled:opacity-50"
        >
          {busy ? 'Setting up…' : 'Continue'}
        </button>
      </div>
      <HelpSheet open={helpOpen} onClose={() => setHelpOpen(false)} />
    </div>
  );
}
