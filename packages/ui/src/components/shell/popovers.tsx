import { toast } from 'sonner';
import {
  AndroidIcon,
  Bug01Icon,
  BulbIcon,
  CustomerService01Icon,
  Flash,
  Message01Icon,
  Mobile,
  SmartPhone01Icon,
} from '@hugeicons/core-free-icons';
import { computeFocusScore } from '@superfocus/core';
import { useBlocks, useTasks } from '../../data/queries';
import { Icon } from '../../lib/icons';
import { useUiStore } from '../../state/uiStore';
import { IconButton } from '../ui/IconButton';
import { Popover, PopoverHeading, PopoverItem } from '../ui/Popover';
import { ProgressBar } from '../ui/ProgressBar';

export function HelpPopover({ variant = 'pill' }: { variant?: 'pill' | 'icon' }) {
  const startWalkthrough = useUiStore((state) => state.startWalkthrough);
  const toggleShortcutsHelp = useUiStore((state) => state.toggleShortcutsHelp);
  return (
    <Popover
      trigger={
        variant === 'icon' ? (
          <IconButton label="Help us improve">
            <Icon icon={CustomerService01Icon} size={16} />
          </IconButton>
        ) : (
          <button
            type="button"
            aria-label="Help us improve"
            className="inline-flex h-8 items-center gap-1.5 rounded-full border border-border bg-card px-3 text-body font-medium text-foreground transition-colors hover:bg-hover"
          >
            <Icon icon={CustomerService01Icon} size={16} />
            <span>Help us improve</span>
          </button>
        )
      }
    >
      <PopoverHeading>Help us improve</PopoverHeading>
      <PopoverItem
        icon={<Icon icon={BulbIcon} size={15} />}
        label="Replay walkthrough"
        onSelect={startWalkthrough}
      />
      <PopoverItem
        icon={<Icon icon={BulbIcon} size={15} />}
        label="Keyboard shortcuts"
        onSelect={toggleShortcutsHelp}
      />
      <PopoverItem
        icon={<Icon icon={BulbIcon} size={15} />}
        label="Request a feature"
        onSelect={() => toast('Thanks — feedback stays local in the clone.')}
      />
      <PopoverItem
        icon={<Icon icon={Bug01Icon} size={15} />}
        label="Report a bug"
        onSelect={() => toast('Thanks — feedback stays local in the clone.')}
      />
      <PopoverItem
        icon={<Icon icon={Message01Icon} size={15} />}
        label="Ask a question"
        onSelect={() => toast('Thanks — feedback stays local in the clone.')}
      />
    </Popover>
  );
}

export function DownloadMobilePopover() {
  return (
    <Popover
      trigger={
        <IconButton label="Download mobile app" variant="outline">
          <Icon icon={Mobile} size={16} />
        </IconButton>
      }
    >
      <PopoverHeading>Download mobile app</PopoverHeading>
      <PopoverItem
        icon={<Icon icon={SmartPhone01Icon} size={15} />}
        label="iPhone"
        onSelect={() => toast('The iOS companion lands in GTD-276.')}
      />
      <PopoverItem
        icon={<Icon icon={AndroidIcon} size={15} />}
        label="Android"
        onSelect={() => toast('The Android companion lands in GTD-278.')}
      />
    </Popover>
  );
}

export function FocusScorePopover() {
  const currentDate = useUiStore((state) => state.currentDate);
  const blocksQuery = useBlocks();
  const tasksQuery = useTasks();
  const score = computeFocusScore({
    dateKey: currentDate,
    blocks: blocksQuery.data ?? [],
    tasks: tasksQuery.data ?? [],
  });
  const remaining = score.detail.totalBlocks - score.detail.completedBlocks;

  return (
    <Popover
      trigger={
        <IconButton label="Focus score" variant="outline">
          <Icon icon={Flash} size={16} />
        </IconButton>
      }
      className="w-72 p-4"
    >
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-body font-medium text-foreground">Focus score</p>
        <p className="text-heading-lg font-semibold tracking-tight tabular-nums text-foreground">{score.score}%</p>
      </div>
      <ProgressBar fraction={score.fraction} className="mt-2" />
      <p className="mt-2 text-caption text-muted-foreground">
        {score.detail.completedMinutes} of {score.detail.totalMinutes} planned minutes done
      </p>
      <p className="mt-1 text-caption text-muted-foreground">
        {score.detail.completedBlocks} tasks completed · {remaining} remaining
      </p>
    </Popover>
  );
}
