import { dateKeyOfTimestamp, expandBlocks } from '@superfocus/core';
import { useBlocks } from '../../data/queries';
import { useUiStore } from '../../state/uiStore';
import { BlockDetail } from '../calendar/BlockDetail';
import { FocusQualityBreakdownCard } from '../calendar/FocusQualityBreakdown';
import { FocusScoreCard } from '../calendar/FocusScoreCard';
import { FocusSessionCard } from '../focus/FocusSessionCard';

export function RightPanel() {
  const currentDate = useUiStore((state) => state.currentDate);
  const selectedBlockId = useUiStore((state) => state.selectedBlockId);
  const selectedOccurrenceDate = useUiStore((state) => state.selectedOccurrenceDate);
  const blocks = useBlocks().data ?? [];

  const selectedBlock = selectedBlockId ? (blocks.find((block) => block.id === selectedBlockId) ?? null) : null;
  const occurrenceDate = selectedOccurrenceDate ?? (selectedBlock ? dateKeyOfTimestamp(selectedBlock.startTime) : currentDate);
  const occurrence = selectedBlock
    ? (expandBlocks([selectedBlock], occurrenceDate, occurrenceDate).find(
        (item) => item.block.id === selectedBlock.id,
      ) ?? null)
    : null;

  return (
    <aside aria-label="Right panel" className="flex w-[364px] shrink-0 flex-col gap-2 overflow-y-auto">
      <FocusSessionCard />
      <FocusScoreCard dateKey={currentDate} />
      <FocusQualityBreakdownCard dateKey={currentDate} />
      {selectedBlock && occurrence ? <BlockDetail block={selectedBlock} occurrence={occurrence} /> : null}
    </aside>
  );
}
