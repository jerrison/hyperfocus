import { useFocus } from '../../focus/FocusContext';
import { Modal } from '../ui/Modal';
import { FocusSummary } from './FocusSummary';

export function FocusSummaryDialog() {
  const { snapshot, command } = useFocus();
  const summary = snapshot.summary;
  if (!summary || snapshot.summaryOwner === 'widget') return null;
  const close = () => void command({ type: 'dismissSummary', sessionId: summary.sessionId });
  return (
    <Modal open onClose={close} label="Focus session complete">
      <FocusSummary
        key={summary.sessionId}
        summary={summary}
        remainingBlocks={snapshot.remainingBlocks}
        plannedTasks={snapshot.plannedTasks}
        onCommand={command}
        onClose={close}
      />
    </Modal>
  );
}
