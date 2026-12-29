import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  KICKOFF_DAILY_SYNC,
  KICKOFF_STEPS,
  KICKOFF_WELCOME,
  KICKOFF_WEEKLY_SYNC,
  answerKickoffQuestion,
  completeKickoff,
  computeDailyPlan,
  loadCoachContext,
  planTodayKickoff,
  scheduleKickoffLater,
  startKickoff,
  type DailyPlan,
} from '@superfocus/core';
import { useLocalStore } from '../../data/LocalStoreContext';
import { useCoachKickoff, useCompassAssessments } from '../../data/queries';
import { Modal } from '../ui/Modal';

export function KickoffDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const store = useLocalStore();
  const queryClient = useQueryClient();
  const kickoff = useCoachKickoff().data;
  const assessments = useCompassAssessments().data ?? [];
  const [seasonFocus, setSeasonFocus] = useState('');
  const [focusTime, setFocusTime] = useState('');
  const [includeDaily, setIncludeDaily] = useState(true);
  const [includeWeekly, setIncludeWeekly] = useState(true);
  const [busy, setBusy] = useState(false);
  const [plan, setPlan] = useState<DailyPlan | null>(null);

  const status = kickoff?.status ?? 'not_started';
  const step = kickoff?.step ?? 0;

  useEffect(() => {
    if (!open || status !== 'in_progress' || step !== 3) return;
    let cancelled = false;
    void loadCoachContext(store, new Date()).then((context) => {
      if (!cancelled) setPlan(computeDailyPlan(context));
    });
    return () => {
      cancelled = true;
    };
  }, [open, status, step, store]);

  useEffect(() => {
    if (!open) {
      setSeasonFocus('');
      setFocusTime('');
      setPlan(null);
    }
  }, [open]);

  const refresh = async () => {
    await queryClient.invalidateQueries();
  };

  const run = async (action: () => Promise<void>, errorMessage: string) => {
    if (busy) return;
    setBusy(true);
    try {
      await action();
      await refresh();
    } catch {
      toast(errorMessage);
    } finally {
      setBusy(false);
    }
  };

  const begin = () =>
    run(async () => {
      await startKickoff(store, new Date());
    }, "Couldn't start the kickoff.");

  const scheduleLater = () =>
    run(async () => {
      await scheduleKickoffLater(store, new Date());
      toast('Kickoff scheduled for tomorrow');
      onClose();
    }, "Couldn't schedule the kickoff.");

  const answer = (questionStep: number, skip: boolean) =>
    run(async () => {
      const value = questionStep === 1 ? seasonFocus : focusTime;
      await answerKickoffQuestion(store, { step: questionStep, answer: value, skip, now: new Date() });
      if (questionStep === 1) setSeasonFocus('');
      else setFocusTime('');
    }, "Couldn't save that answer.");

  const planStep = (scheduleTaskId?: string) =>
    run(async () => {
      await planTodayKickoff(store, { scheduleTaskId: scheduleTaskId ?? null, now: new Date() });
    }, "Couldn't plan today.");

  const finish = () =>
    run(async () => {
      await completeKickoff(store, { includeDailySync: includeDaily, includeWeeklySync: includeWeekly, now: new Date() });
      toast('Kickoff complete');
      onClose();
    }, "Couldn't finish the kickoff.");

  const finishLater = () =>
    run(async () => {
      await scheduleKickoffLater(store, new Date());
      toast('Kickoff scheduled for tomorrow');
      onClose();
    }, "Couldn't schedule the kickoff.");

  const candidateTask = plan?.openTasks[0] ?? plan?.plannedTasks[0] ?? null;

  return (
    <Modal open={open} onClose={onClose} label="Season kickoff" className="max-w-xl">
      <div className="flex flex-col gap-4" data-testid="kickoff-dialog">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-heading font-semibold text-foreground">Season kickoff</h2>
            <p className="text-caption text-muted-foreground">A 5–10 minute conversation to set up your season.</p>
          </div>
          <button
            type="button"
            aria-label="Close kickoff"
            onClick={onClose}
            className="h-7 shrink-0 rounded-full border border-border bg-card px-2.5 text-caption font-medium text-foreground hover:bg-hover"
          >
            Close
          </button>
        </div>

        {!kickoff ? (
          <p className="text-body text-muted-foreground">Loading…</p>
        ) : status === 'completed' ? (
          <div className="flex flex-col gap-2">
            <p className="text-body text-foreground">You’re set up. Your Coach syncs and first Compass check-in are ready.</p>
            {assessments[0] ? <p className="text-caption text-muted-foreground">{assessments[0].summary}</p> : null}
            <div className="flex justify-end">
              <button
                type="button"
                onClick={onClose}
                className="h-8 rounded-full bg-primary px-3.5 text-body font-medium text-primary-foreground hover:bg-primary-hover"
              >
                Done
              </button>
            </div>
          </div>
        ) : status === 'not_started' || status === 'later' ? (
          <div className="flex flex-col gap-3">
            <p className="text-body text-foreground">{KICKOFF_WELCOME}</p>
            {status === 'later' ? (
              <p className="text-caption text-muted-foreground">
                {kickoff.threadId
                  ? 'You scheduled the kickoff for later — pick up where you left off.'
                  : 'You scheduled the kickoff for later — start whenever you’re ready.'}
              </p>
            ) : null}
            <div className="flex flex-wrap justify-end gap-2">
              {status === 'not_started' ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void scheduleLater()}
                  className="h-8 rounded-full border border-border bg-card px-3 text-body font-medium text-foreground hover:bg-hover disabled:opacity-40"
                >
                  Later
                </button>
              ) : null}
              <button
                type="button"
                disabled={busy}
                onClick={() => void begin()}
                className="h-8 rounded-full bg-primary px-3.5 text-body font-medium text-primary-foreground hover:bg-primary-hover disabled:opacity-40"
              >
                {kickoff.threadId ? 'Continue kickoff' : 'Start kickoff'}
              </button>
            </div>
          </div>
        ) : step === 1 ? (
          <div className="flex flex-col gap-3">
            <p className="text-body text-foreground">{KICKOFF_STEPS[1].question}</p>
            <input
              aria-label="Season focus"
              value={seasonFocus}
              onChange={(event) => setSeasonFocus(event.target.value)}
              placeholder={KICKOFF_STEPS[1].placeholder}
              className="h-9 rounded-lg border border-border bg-card px-2 text-body text-foreground outline-none focus-visible:border-focus"
            />
            <div className="flex flex-wrap justify-between gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void finishLater()}
                className="h-8 rounded-full px-2 text-caption font-medium text-muted-foreground hover:bg-hover hover:text-foreground"
              >
                Finish later
              </button>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void answer(1, true)}
                  className="h-8 rounded-full border border-border bg-card px-3 text-body font-medium text-foreground hover:bg-hover disabled:opacity-40"
                >
                  Skip
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void answer(1, false)}
                  className="h-8 rounded-full bg-primary px-3.5 text-body font-medium text-primary-foreground hover:bg-primary-hover disabled:opacity-40"
                >
                  Continue
                </button>
              </div>
            </div>
          </div>
        ) : step === 2 ? (
          <div className="flex flex-col gap-3">
            <p className="text-body text-foreground">{KICKOFF_STEPS[2].question}</p>
            <input
              aria-label="Focus time"
              value={focusTime}
              onChange={(event) => setFocusTime(event.target.value)}
              placeholder={KICKOFF_STEPS[2].placeholder}
              className="h-9 rounded-lg border border-border bg-card px-2 text-body text-foreground outline-none focus-visible:border-focus"
            />
            <div className="flex flex-wrap justify-between gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void finishLater()}
                className="h-8 rounded-full px-2 text-caption font-medium text-muted-foreground hover:bg-hover hover:text-foreground"
              >
                Finish later
              </button>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void answer(2, true)}
                  className="h-8 rounded-full border border-border bg-card px-3 text-body font-medium text-foreground hover:bg-hover disabled:opacity-40"
                >
                  Skip
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void answer(2, false)}
                  className="h-8 rounded-full bg-primary px-3.5 text-body font-medium text-primary-foreground hover:bg-primary-hover disabled:opacity-40"
                >
                  Continue
                </button>
              </div>
            </div>
          </div>
        ) : step === 3 ? (
          <div className="flex flex-col gap-3">
            <p className="text-body text-foreground">
              Let’s plan the rest of today.
              {plan?.nextUp ? ` Next up: “${plan.nextUp.title}”${plan.nextUp.timeLabel ? ` at ${plan.nextUp.timeLabel}` : ''}.` : ' Nothing is scheduled yet today — that’s okay.'}
            </p>
            {candidateTask ? (
              <p className="text-caption text-muted-foreground">
                I can hold a block tomorrow for “{candidateTask.title}”.
              </p>
            ) : null}
            <div className="flex flex-wrap justify-between gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void finishLater()}
                className="h-8 rounded-full px-2 text-caption font-medium text-muted-foreground hover:bg-hover hover:text-foreground"
              >
                Finish later
              </button>
              <div className="flex flex-wrap gap-2">
                {candidateTask ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void planStep(candidateTask.id)}
                    className="h-8 rounded-full border border-border bg-card px-3 text-body font-medium text-foreground hover:bg-hover disabled:opacity-40"
                  >
                    Hold a block for “{candidateTask.title}”
                  </button>
                ) : null}
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void planStep()}
                  className="h-8 rounded-full bg-primary px-3.5 text-body font-medium text-primary-foreground hover:bg-primary-hover disabled:opacity-40"
                >
                  {candidateTask ? 'Skip blocking' : 'Continue'}
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <p className="text-body text-foreground">
              Last thing: let’s put your Coach syncs on the calendar. I suggest a Daily Coach sync on weekdays at 17:30 for 15 minutes and a Weekly Coach sync on Sunday at 20:00 for 30 minutes.
            </p>
            <label className="flex items-start gap-2 rounded-lg border border-border bg-surface-1 p-3 text-body text-foreground">
              <input
                type="checkbox"
                aria-label={KICKOFF_DAILY_SYNC.title}
                checked={includeDaily}
                onChange={(event) => setIncludeDaily(event.target.checked)}
                className="mt-1 size-4 accent-primary"
              />
              <span>
                <span className="block font-medium">{KICKOFF_DAILY_SYNC.title}</span>
                <span className="block text-caption text-muted-foreground">Weekdays at {KICKOFF_DAILY_SYNC.time} · 15 minutes</span>
              </span>
            </label>
            <label className="flex items-start gap-2 rounded-lg border border-border bg-surface-1 p-3 text-body text-foreground">
              <input
                type="checkbox"
                aria-label={KICKOFF_WEEKLY_SYNC.title}
                checked={includeWeekly}
                onChange={(event) => setIncludeWeekly(event.target.checked)}
                className="mt-1 size-4 accent-primary"
              />
              <span>
                <span className="block font-medium">{KICKOFF_WEEKLY_SYNC.title}</span>
                <span className="block text-caption text-muted-foreground">Sunday at {KICKOFF_WEEKLY_SYNC.time} · 30 minutes</span>
              </span>
            </label>
            <div className="flex flex-wrap justify-between gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void finishLater()}
                className="h-8 rounded-full px-2 text-caption font-medium text-muted-foreground hover:bg-hover hover:text-foreground"
              >
                Finish later
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void finish()}
                className="h-8 rounded-full bg-primary px-3.5 text-body font-medium text-primary-foreground hover:bg-primary-hover disabled:opacity-40"
              >
                Finish kickoff
              </button>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
