import { useCallback, useEffect } from 'react';
import { Outlet, useNavigate } from '@tanstack/react-router';
import { dateKeyOfTimestamp, toDateKey, type BlockId, type NavigatePayload } from '@superfocus/core';
import { useLocalStore } from '../data/LocalStoreContext';
import { useAppEnvironment } from '../environment';
import { useFocus } from '../focus/FocusContext';
import { useUiStore } from '../state/uiStore';
import { FocusBar } from './focus/FocusBar';
import { FocusSummaryDialog } from './focus/FocusSummaryDialog';
import { NavRail } from './shell/NavRail';
import { Toaster } from './shell/Toaster';
import { TopBar } from './shell/TopBar';
import { Modal } from './ui/Modal';
import { SpotlightWindow } from './windows/SpotlightWindow';

export function AppShell() {
  const navigate = useNavigate();
  const store = useLocalStore();
  const { bridge } = useAppEnvironment();
  const { openSpotlight, command, localSpotlight, closeLocalSpotlight } = useFocus();
  const selectBlock = useUiStore((state) => state.selectBlock);
  const setCoachHandoff = useUiStore((state) => state.setCoachHandoff);

  const applyNavigation = useCallback(
    async (payload: NavigatePayload) => {
      if (payload.handoff?.prompt) setCoachHandoff(payload.handoff.prompt);
      const syncMatch = /^\/\?sync=([^&]+)/.exec(payload.route);
      if (syncMatch?.[1]) {
        const blockId = decodeURIComponent(syncMatch[1]) as BlockId;
        const block = await store.blocks.get(blockId);
        selectBlock(blockId, block ? dateKeyOfTimestamp(block.startTime) : toDateKey(new Date()));
        void navigate({ to: '/' });
        return;
      }
      const route = payload.route.split('?')[0] ?? '/';
      void navigate({ to: route as '/' });
    },
    [navigate, selectBlock, setCoachHandoff, store],
  );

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
      if (!(event.metaKey || event.ctrlKey) || !event.shiftKey || event.altKey) return;
      const key = event.key.toLowerCase();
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
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [command, openSpotlight]);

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
