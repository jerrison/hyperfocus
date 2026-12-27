import { CalendarPanel } from '../components/calendar/CalendarPanel';
import { RightPanel } from '../components/shell/RightPanel';
import { useUiStore } from '../state/uiStore';

export function CalendarPage() {
  const view = useUiStore((state) => state.view);
  const rightPanelVisible = useUiStore((state) => state.rightPanelVisible);
  const showRightPanel = view === 'day' && rightPanelVisible;

  return (
    <>
      <CalendarPanel />
      {showRightPanel ? <RightPanel /> : null}
    </>
  );
}
