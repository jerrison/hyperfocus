import { useCallback, useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Outlet, useNavigate, useRouterState } from '@tanstack/react-router';
import { dateKeyOfTimestamp, startSync, toDateKey, type BlockId, type NavigatePayload } from '@superfocus/core';
import { toast } from 'sonner';
import { useLocalStore } from '../data/LocalStoreContext';
import { useAppSettings } from '../data/queries';
import { useAppEnvironment } from '../environment';
import { useFocus } from '../focus/FocusContext';
import { useUiStore } from '../state/uiStore';
import { useUndo } from '../undo/UndoContext';
import { FocusBar } from './focus/FocusBar';
import { FocusSummaryDialog } from './focus/FocusSummaryDialog';
import { OnboardingFlow } from './onboarding/OnboardingFlow';
import { Walkthrough } from './onboarding/Walkthrough';
import { SettingsModal } from './settings/SettingsModal';
import { KickoffDialog } from './coach/KickoffDialog';
import { NavRail } from './shell/NavRail';
import { ShortcutsHelp } from './shell/ShortcutsHelp';
import { Toaster } from './shell/Toaster';
import { TopBar } from './shell/TopBar';
import { Modal } from './ui/Modal';
import { SpotlightWindow } from './windows/SpotlightWindow';

export function AppShell() {
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const store = useLocalStore();
  const queryClient = useQueryClient();
  const { undo, redo } = useUndo();
  const { bridge } = useAppEnvironment();
  const { openSpotlight, command, localSpotlight, closeLocalSpotlight } = useFocus();
  const appSettings = useAppSettings().data;
  const onboardingPending = appSettings?.onboarding.completedAt === null;
  const selectBlock = useUiStore((state) => state.selectBlock);
  const setCoachHandoff = useUiStore((state) => state.setCoachHandoff);
  const setView = useUiStore((state) => state.setView);
  const setCurrentDate = useUiStore((state) => state.setCurrentDate);
  const toggleRightPanel = useUiStore((state) => state.toggleRightPanel);
  const openSettings = useUiStore((state) => state.openSettings);
  const toggleShortcutsHelp = useUiStore((state) => state.toggleShortcutsHelp);
  const requestJournalIntent = useUiStore((state) => state.requestJournalIntent);
  const requestCoachFocus = useUiStore((state) => state.requestCoachFocus);
  const settingsOpen = useUiStore((state) => state.settingsOpen);
  const walkthroughActive = useUiStore((state) => state.walkthroughActive);
  const shortcutsHelpOpen = useUiStore((state) => state.shortcutsHelpOpen);
  const setJournalHighlightId = useUiStore((state) => state.setJournalHighlightId);
  const setCoachReportId = useUiStore((state) => state.setCoachReportId);
  const coachKickoffOpen = useUiStore((state) => state.coachKickoffOpen);
  const closeCoachKickoff = useUiStore((state) => state.closeCoachKickoff);

  const applyNavigation = useCallback(
    async (payload: NavigatePayload) => {
      if (payload.handoff?.prompt) setCoachHandoff(payload.handoff.prompt);
      const syncMatch = /^\/\?sync=([^&]+)/.exec(payload.route);
      if (syncMatch?.[1]) {
        const blockId = decodeURIComponent(syncMatch[1]) as BlockId;
        const block = await store.blocks.get(blockId);
        if (block?.type === 'ritual' && block.ritual) {
          const kind = block.ritual === 'dailySync' ? 'daily' : 'weekly';
          try {
            await startSync(store, kind, new Date());
            await queryClient.invalidateQueries();
            void navigate({ to: '/coach' });
          } catch {
            toast("Couldn't start that sync.");
          }
          return;
        }
        selectBlock(blockId, block ? dateKeyOfTimestamp(block.startTime) : toDateKey(new Date()));
        void navigate({ to: '/' });
        return;
      }
      const [routePart = '/', queryPart = ''] = payload.route.split('?');
      if (routePart === '/coach' && queryPart) {
        const reportId = new URLSearchParams(queryPart).get('report');
        if (reportId) setCoachReportId(reportId);
      }
      void navigate({ to: routePart as '/' });
    },
    [navigate, queryClient, selectBlock, setCoachHandoff, setCoachReportId, store],
  );

  useEffect(() => {
    if (pathname !== '/journal') setJournalHighlightId(null);
  }, [pathname, setJournalHighlightId]);

  useEffect(() => {
    const unsubscribe = bridge?.onNavigate?.((payload) => void applyNavigation(payload));
    void Promise.resolve(bridge?.rendererReady?.())
      .then(() => bridge?.takePendingNavigation?.())
      .then((payload) => {
        if (payload) void applyNavigation(payload);
      });
    return () => unsubscribe?.();
  }, [applyNavigation, bridge]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing =
        !!target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      const mod = event.metaKey || event.ctrlKey;
      if (mod && !event.altKey) {
        const key = event.key.toLowerCase();
        if (
          key === 'z' &&
          !typing &&
          !settingsOpen &&
          !walkthroughActive &&
          !shortcutsHelpOpen &&
          !onboardingPending &&
          !document.querySelector('[role="dialog"][aria-modal="true"]')
        ) {
          event.preventDefault();
          if (event.shiftKey) void redo();
          else void undo();
          return;
        }
        if (event.shiftKey) {
          if (key === 'a') {
            event.preventDefault();
            void openSpotlight('task');
          } else if (key === 'j') {
            event.preventDefault();
            void openSpotlight('journal');
          } else if (key === 'c') {
            event.preventDefault();
            void openSpotlight('coach');
          } else if (key === 'f') {
            event.preventDefault();
            void command({ type: 'toggleWidget' });
          } else if (key === 'd') {
            event.preventDefault();
            void navigate({ to: '/journal' });
            requestJournalIntent('braindump');
          }
          return;
        }
        if (key === 'j') {
          event.preventDefault();
          void navigate({ to: '/journal' });
        } else if (key === ',') {
          event.preventDefault();
          openSettings();
        } else if (key === 'b') {
          event.preventDefault();
          toggleRightPanel();
        }
        return;
      }
      if (mod || event.altKey || typing) return;
      if (settingsOpen || walkthroughActive || shortcutsHelpOpen || onboardingPending) return;
      if (event.key === '?') {
        if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
        event.preventDefault();
        toggleShortcutsHelp();
        return;
      }
      const key = event.key.toLowerCase();
      if (key === 'j') {
        event.preventDefault();
        void navigate({ to: '/journal' });
        requestJournalIntent('compose');
      } else if (key === '/') {
        event.preventDefault();
        void navigate({ to: '/coach' });
        requestCoachFocus();
      } else if (key === 'c') {
        event.preventDefault();
        void navigate({ to: '/season' });
      } else if (pathname !== '/' && (key === 'd' || key === 'w' || key === 'm')) {
        setView(key === 'd' ? 'day' : key === 'w' ? 'week' : 'month');
        void navigate({ to: '/' });
      } else if (pathname !== '/' && key === 't') {
        setCurrentDate(toDateKey(new Date()));
        void navigate({ to: '/' });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    command,
    openSpotlight,
    navigate,
    undo,
    redo,
    openSettings,
    toggleRightPanel,
    toggleShortcutsHelp,
    requestJournalIntent,
    requestCoachFocus,
    setView,
    setCurrentDate,
    pathname,
    settingsOpen,
    walkthroughActive,
    shortcutsHelpOpen,
    onboardingPending,
  ]);

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-background font-sans text-foreground antialiased">
      <FocusBar />
      <TopBar />
      <div className="flex min-h-0 flex-1">
        <NavRail />
        <div className="flex min-w-0 flex-1 gap-2 py-2 pr-2 pl-2">
          <Outlet />
        </div>
      </div>
      <FocusSummaryDialog />
      <Toaster />
      <SettingsModal />
      <KickoffDialog open={coachKickoffOpen} onClose={closeCoachKickoff} />
      <ShortcutsHelp />
      <Walkthrough />
      {onboardingPending ? <OnboardingFlow /> : null}
      {localSpotlight ? (
        <Modal open onClose={closeLocalSpotlight} label="Spotlight" className="max-w-2xl p-0">
          <SpotlightWindow
            mode={localSpotlight}
            onClose={closeLocalSpotlight}
            onNavigate={(route) => {
              closeLocalSpotlight();
              void applyNavigation({ route });
            }}
            onCoachHandoff={(prompt) => {
              closeLocalSpotlight();
              setCoachHandoff(prompt);
              void navigate({ to: '/coach' });
            }}
          />
        </Modal>
      ) : null}
    </div>
  );
}
