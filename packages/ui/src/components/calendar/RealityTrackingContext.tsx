import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { newTrackingCardId } from '@superfocus/core';
import { toast } from 'sonner';
import { useLocalStore } from '../../data/LocalStoreContext';
import { FillIdleDialog, type FillIdleSpan } from './FillIdleDialog';

interface RealityTrackingContextValue {
  openFillIdle: (span: FillIdleSpan) => void;
}

const RealityTrackingContext = createContext<RealityTrackingContextValue>({ openFillIdle: () => undefined });

export function useRealityTracking(): RealityTrackingContextValue {
  return useContext(RealityTrackingContext);
}

export function RealityTrackingProvider({ children }: { children: ReactNode }) {
  const store = useLocalStore();
  const queryClient = useQueryClient();
  const [span, setSpan] = useState<FillIdleSpan | null>(null);

  const openFillIdle = useCallback((next: FillIdleSpan) => setSpan(next), []);

  const save = async (label: string, target: FillIdleSpan) => {
    const nowIso = new Date().toISOString();
    await store.trackingCards.save({
      id: newTrackingCardId(),
      startedAtMs: target.startedAtMs,
      endedAtMs: target.endedAtMs,
      label,
      kind: 'idle-fill',
      taskId: null,
      blockId: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    });
    setSpan(null);
    await queryClient.invalidateQueries({ queryKey: ['trackingCards'] });
    toast(`Filled in: ${label}`);
  };

  return (
    <RealityTrackingContext.Provider value={{ openFillIdle }}>
      {children}
      <FillIdleDialog open={span !== null} span={span} onClose={() => setSpan(null)} onSave={save} />
    </RealityTrackingContext.Provider>
  );
}
