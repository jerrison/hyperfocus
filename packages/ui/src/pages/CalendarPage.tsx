import { CalendarPanel } from '../components/calendar/CalendarPanel';
import { RealityTrackingProvider } from '../components/calendar/RealityTrackingContext';
import { RightPanel } from '../components/shell/RightPanel';
import { useUiStore } from '../state/uiStore';

export function CalendarPage() {
  const view = useUiStore((state) => state.view);
  const rightPanelVisible = useUiStore((state) => state.rightPanelVisible);
  const showRightPanel = view === 'day' && rightPanelVisible;

  return (
    <RealityTrackingProvider>
      <CalendarPanel />
      {showRightPanel ? <RightPanel /> : null}
    </RealityTrackingProvider>
  );
}
