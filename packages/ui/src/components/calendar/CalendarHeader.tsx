import { ArrowLeft, ArrowRight, Refresh01Icon } from '@hugeicons/core-free-icons';
import type { CalendarSettings, DateKey, WeekStart } from '@superfocus/core';
import { toast } from 'sonner';
import { viewTitle } from '../../lib/calendar';
import { Icon } from '../../lib/icons';
import type { CalendarView } from '../../state/uiStore';
import { IconButton } from '../ui/IconButton';
import { DisplaySettingsPopover, ProtectedTimePopover, RealityTrackingPopover } from './CalendarPopovers';

export interface CalendarHeaderProps {
  view: CalendarView;
  currentDate: DateKey;
  showTodayButton: boolean;
  settings: CalendarSettings;
  weekStartsOn?: WeekStart;
  onPrev: () => void;
  onNext: () => void;
  onToday: () => void;
  onUpdateSettings: (settings: CalendarSettings) => void;
}

const PERIOD_LABELS: Record<CalendarView, string> = {
  day: 'day',
  threeDays: '3 days',
  week: 'week',
  month: 'month',
};

export function CalendarHeader({
  view,
  currentDate,
  showTodayButton,
  settings,
  weekStartsOn = 'monday',
  onPrev,
  onNext,
  onToday,
  onUpdateSettings,
}: CalendarHeaderProps) {
  const period = PERIOD_LABELS[view];
  return (
    <div className="flex h-12 shrink-0 items-center gap-0.5 border-b border-border px-2">
      <IconButton label={`Previous ${period}`} onClick={onPrev}>
        <Icon icon={ArrowLeft} size={16} />
      </IconButton>
      <IconButton label={`Next ${period}`} onClick={onNext}>
        <Icon icon={ArrowRight} size={16} />
      </IconButton>
      <h2 className="ml-1.5 text-body font-semibold text-foreground">{viewTitle(view, currentDate, weekStartsOn)}</h2>
      {showTodayButton ? (
        <button
          type="button"
          onClick={onToday}
          className="ml-2 h-6 rounded-full border border-border bg-card px-2.5 text-caption font-medium text-foreground transition-colors hover:bg-hover"
        >
          Today
        </button>
      ) : null}
      <div className="flex-1" />
      <div className="flex items-center gap-2">
        <IconButton
          label="Sync calendars"
          variant="outline"
          onClick={() => toast('Calendars are local in the clone — sample data is already in sync.')}
        >
          <Icon icon={Refresh01Icon} size={16} />
        </IconButton>
        {view !== 'month' ? (
          <>
            <ProtectedTimePopover settings={settings} onUpdate={onUpdateSettings} />
            <RealityTrackingPopover settings={settings} onUpdate={onUpdateSettings} />
          </>
        ) : null}
        <DisplaySettingsPopover settings={settings} onUpdate={onUpdateSettings} />
      </div>
    </div>
  );
}
