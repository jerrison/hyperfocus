import { useEffect, useState } from 'react';
import { Sheet } from './ui';

const STEPS: readonly { title: string; body: string }[] = [
  {
    title: 'Welcome to your companion',
    body: 'Calendar, tasks, coach, journal, stats and focus live on this phone with no account. Season planning, coaching kickoff, calendar connections and website blocking stay on desktop/web.',
  },
  {
    title: 'Capture in seconds',
    body: 'Tap + on Calendar for quick add. Type plain language like “Write report Friday 2pm for 1h #Work” and check the parsed chips before saving. Use Brain dump for text, voice or a photo.',
  },
  {
    title: 'Focus and block distractions',
    body: 'Open a block or task and tap Start focus. In Settings → App blocking, enable the Accessibility service and Display over other apps so chosen apps show the blocking screen only while focus is active. Pause or end from the overlay.',
  },
  {
    title: 'Widgets and backup',
    body: 'Add Schedule, Progress today, Habit and Habit grid widgets from your home screen. Your data stays on this device, so export a JSON backup in Settings before switching phones or uninstalling.',
  },
];

export function HelpSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [step, setStep] = useState(0);
  useEffect(() => {
    if (open) setStep(0);
  }, [open]);
  const current = STEPS[step] ?? STEPS[0];
  const last = step >= STEPS.length - 1;
  return (
    <Sheet open={open} onClose={onClose} title="Help & walkthrough" testId="help-sheet">
      <div className="flex flex-col gap-4 p-4 pb-6">
        <div className="flex items-center justify-between gap-2">
          <p className="text-caption font-medium text-muted-foreground">
            Step {step + 1} of {STEPS.length}
          </p>
          <button type="button" onClick={onClose} className="h-12 rounded-full px-3 text-caption font-medium text-muted-foreground">
            Skip
          </button>
        </div>
        <section aria-label={current?.title} className="rounded-xl border border-border bg-surface-1 p-4">
          <h3 className="text-heading font-semibold text-foreground">{current?.title}</h3>
          <p className="mt-2 text-body text-muted-foreground">{current?.body}</p>
        </section>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={step === 0}
            onClick={() => setStep((value) => Math.max(0, value - 1))}
            className="h-12 flex-1 rounded-full border border-border bg-card text-body font-medium text-foreground disabled:opacity-40"
          >
            Back
          </button>
          <button
            type="button"
            onClick={() => {
              if (last) onClose();
              else setStep((value) => value + 1);
            }}
            className="h-12 flex-1 rounded-full bg-primary text-body font-medium text-primary-foreground"
          >
            {last ? 'Done' : 'Next'}
          </button>
        </div>
        <section aria-label="Quick help" className="rounded-xl border border-border bg-card p-3">
          <h3 className="text-body font-semibold text-foreground">Quick help</h3>
          <ul className="mt-2 flex list-disc flex-col gap-1 pl-5 text-caption text-muted-foreground">
            <li>Blocking setup: Settings → App blocking → enable Accessibility and Display over other apps.</li>
            <li>Widgets: long-press your home screen → Widgets → Superfocus Clone.</li>
            <li>Brain dump: Calendar → + → Brain dump instead; text becomes editable drafts, photos save to Journal.</li>
            <li>Backup: Settings → Data → Export JSON; import it on a new phone.</li>
          </ul>
        </section>
      </div>
    </Sheet>
  );
}
