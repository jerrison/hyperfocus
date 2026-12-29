import { useEffect, useState } from 'react';
import { useNavigate, useRouterState } from '@tanstack/react-router';
import { Mic01Icon, Sparkles } from '@hugeicons/core-free-icons';
import { startSync, syncPromptDue, weeklyReviewCta } from '@superfocus/core';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { useLocalStore } from '../../data/LocalStoreContext';
import { useCoachSyncs, useSyncSessions } from '../../data/queries';
import { Icon } from '../../lib/icons';
import { useUiStore } from '../../state/uiStore';
import { IconButton } from '../ui/IconButton';

export function CoachBar() {
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const store = useLocalStore();
  const queryClient = useQueryClient();
  const requestCoachFocus = useUiStore((state) => state.requestCoachFocus);
  const requestCoachVoice = useUiStore((state) => state.requestCoachVoice);
  const setSelectedCoachThreadId = useUiStore((state) => state.setSelectedCoachThreadId);
  const syncs = useCoachSyncs().data ?? [];
  const syncSessions = useSyncSessions().data ?? [];
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(timer);
  }, []);
  const dueSync = syncPromptDue(syncs, syncSessions, now);
  const syncDue = Boolean(dueSync) && pathname !== '/coach';
  const weeklyCta = pathname !== '/coach' ? weeklyReviewCta(syncs, syncSessions, now) : null;

  const openCoach = () => {
    void navigate({ to: '/coach' });
    requestCoachFocus();
  };

  const openVoice = () => {
    void navigate({ to: '/coach' });
    requestCoachVoice();
  };

  const startWeeklyReview = async () => {
    if (!weeklyCta) return;
    try {
      const started = await startSync(store, 'weekly', new Date(), weeklyCta.syncId);
      setSelectedCoachThreadId(started.thread.id);
      await queryClient.invalidateQueries();
      void navigate({ to: '/coach' });
    } catch {
      toast("Couldn't start that sync.");
    }
  };

  return (
    <div
      data-coach-dock
      data-tour="rail-coach"
      className="relative flex h-[38px] shrink-0 items-center justify-center gap-1 border-t border-border bg-surface-1 px-2"
    >
      <button
        type="button"
        aria-label="Chat with Coach /"
        onClick={openCoach}
        className="inline-flex h-7 min-w-0 shrink items-center gap-2.5 rounded-full px-2.5 text-body-lg font-semibold text-foreground transition-colors hover:bg-hover"
      >
        <Icon icon={Sparkles} size={18} style={{ color: 'var(--coach-brand)' }} />
        <span className="truncate">Chat with Coach</span>
        <kbd className="flex h-5 min-w-5 items-center justify-center rounded-full bg-muted px-1.5 font-sans text-caption font-medium text-muted-foreground">
          /
        </kbd>
      </button>
      {syncDue ? (
        <>
          <span aria-hidden="true" className="h-4 w-px shrink-0 bg-border" />
          <button
            type="button"
            onClick={openCoach}
            className="inline-flex h-7 items-center gap-1.5 rounded-full border border-border bg-coach-surface px-2.5 text-caption font-medium text-coach-text transition-colors hover:bg-hover"
          >
            <Icon icon={Sparkles} size={13} />
            Ready for our sync?
          </button>
        </>
      ) : null}
      {weeklyCta ? (
        <>
          <span aria-hidden="true" className="h-4 w-px shrink-0 bg-border" />
          <button
            type="button"
            data-testid="weekly-review-cta-bar"
            onClick={() => void startWeeklyReview()}
            className="inline-flex h-7 items-center gap-1.5 rounded-full border border-border bg-coach-surface px-2.5 text-caption font-medium text-coach-text transition-colors hover:bg-hover"
          >
            {weeklyCta.label}
          </button>
        </>
      ) : null}
      <span aria-hidden="true" className="h-4 w-px shrink-0 bg-border" />
      <IconButton label="Talk to Coach" onClick={openVoice}>
        <Icon icon={Mic01Icon} size={16} />
      </IconButton>
    </div>
  );
}
