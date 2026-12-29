import { useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { TrackingPrefs } from '@superfocus/core';
import { useAppEnvironment } from '../environment';

export const trackingPrefsKey = ['trackingPrefs'] as const;

export function useTrackingPrefs() {
  const { bridge } = useAppEnvironment();
  const queryClient = useQueryClient();
  const tracking = bridge?.tracking;
  useEffect(() => {
    if (!tracking?.onUpdated) return;
    return tracking.onUpdated(() => {
      void queryClient.invalidateQueries({ queryKey: trackingPrefsKey });
    });
  }, [tracking, queryClient]);
  return useQuery<TrackingPrefs | null>({
    queryKey: trackingPrefsKey,
    enabled: Boolean(tracking),
    queryFn: async () => (tracking ? tracking.getPrefs() : null),
    refetchInterval: 15_000,
  });
}
