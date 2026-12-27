import { Mic01Icon, Sparkles } from '@hugeicons/core-free-icons';
import { toast } from 'sonner';
import { Icon } from '../../lib/icons';
import { IconButton } from '../ui/IconButton';

export function CoachBar() {
  return (
    <div
      data-coach-dock
      className="relative flex h-[38px] shrink-0 items-center justify-center gap-1 border-t border-border bg-surface-1 px-2"
    >
      <button
        type="button"
        aria-label="Chat with Coach /"
        onClick={() => toast('The coach lands in GTD-283.')}
        className="inline-flex h-7 min-w-0 shrink items-center gap-2.5 rounded-full px-2.5 text-body-lg font-semibold text-foreground transition-colors hover:bg-hover"
      >
        <Icon icon={Sparkles} size={18} style={{ color: 'var(--coach-brand)' }} />
        <span className="truncate">Chat with Coach</span>
        <kbd className="flex h-5 min-w-5 items-center justify-center rounded-full bg-muted px-1.5 font-sans text-caption font-medium text-muted-foreground">
          /
        </kbd>
      </button>
      <span aria-hidden="true" className="h-4 w-px shrink-0 bg-border" />
      <IconButton label="Talk to Coach" onClick={() => toast('Voice coach lands in GTD-283.')}>
        <Icon icon={Mic01Icon} size={16} />
      </IconButton>
    </div>
  );
}
