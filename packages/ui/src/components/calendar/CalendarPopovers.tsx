import { Computer, Shield01Icon, SlidersHorizontalIcon } from '@hugeicons/core-free-icons';
import { format } from 'date-fns';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import type { CalendarSettings } from '@superfocus/core';
import { useAppEnvironment } from '../../environment';
import { HOUR_HEIGHT_PRESETS } from '../../lib/calendar';
import { useTrackingPrefs } from '../../lib/useTrackingPrefs';
import { cn } from '../../lib/cn';
import { Icon } from '../../lib/icons';
import { IconButton } from '../ui/IconButton';
import { Popover, PopoverHeading } from '../ui/Popover';
import { ToggleRow } from '../ui/ToggleRow';

export interface CalendarPopoverProps {
  settings: CalendarSettings;
  onUpdate: (settings: CalendarSettings) => void;
}

function minutesToTimeInput(minutes: number): string {
  const hours = Math.floor(minutes / 60) % 24;
  const mins = minutes % 60;
  return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}`;
}

function timeInputToMinutes(value: string): number | null {
  const [hours, mins] = value.split(':').map(Number);
  if (hours === undefined || mins === undefined || !Number.isFinite(hours) || !Number.isFinite(mins)) return null;
  return Math.max(0, Math.min(1440, hours * 60 + mins));
}

const PROTECTED_TIME_SCOPES = [
  { value: 'full-week', label: 'Full week' },
  { value: 'remaining-week', label: 'Remaining week' },
  { value: 'today', label: 'Today' },
] as const;

export function ProtectedTimePopover({ settings, onUpdate }: CalendarPopoverProps) {
  return (
    <Popover
      trigger={
        <IconButton label="Protected time" variant="outline">
          <Icon icon={Shield01Icon} size={16} />
        </IconButton>
      }
      className="w-72 p-1.5"
    >
      <PopoverHeading>Protected time</PopoverHeading>
      <ToggleRow
        label="Show protected time"
        checked={settings.protectedTimeVisible}
        onCheckedChange={(checked) => onUpdate({ ...settings, protectedTimeVisible: checked })}
      />
      <ToggleRow
        label="Move blocks with protected time"
        checked={settings.protectedTimeMovesBlocks}
        onCheckedChange={(checked) => onUpdate({ ...settings, protectedTimeMovesBlocks: checked })}
      />
      <p className="px-2 pt-2 text-caption font-medium text-muted-foreground">Scope</p>
      <div className="mt-1 grid grid-cols-3 gap-1 px-2" role="group" aria-label="Protected time scope">
        {PROTECTED_TIME_SCOPES.map((scope) => (
          <button
            key={scope.value}
            type="button"
            aria-pressed={settings.protectedTimeScope === scope.value}
            onClick={() => onUpdate({ ...settings, protectedTimeScope: scope.value })}
            className={cn(
              'h-7 rounded-md border px-1 text-caption transition-colors',
              settings.protectedTimeScope === scope.value
                ? 'border-primary bg-primary text-primary-foreground'
                : 'border-border bg-card text-foreground hover:bg-hover',
            )}
          >
            {scope.label}
          </button>
        ))}
      </div>
      <p className="px-2 pt-2 pb-1.5 text-caption text-muted-foreground">
        Protected time is drawn behind other blocks. Choose whether it repeats across the full week, the rest of this
        week, or today only.
      </p>
    </Popover>
  );
}

export function RealityTrackingPopover({ settings, onUpdate }: CalendarPopoverProps) {
  const { bridge } = useAppEnvironment();
  const queryClient = useQueryClient();
  const prefs = useTrackingPrefs().data ?? null;
  const toggleTracking = async () => {
    if (!bridge?.tracking) return;
    try {
      const enabled = await bridge.tracking.toggleAutoTracking();
      await queryClient.invalidateQueries({ queryKey: ['trackingPrefs'] });
      await queryClient.invalidateQueries({ queryKey: ['toolkitSettings'] });
      toast(enabled ? 'Reality Tracking turned on' : 'Reality Tracking turned off');
    } catch {
      toast("Couldn't update Reality Tracking.");
    }
  };
  return (
    <Popover
      trigger={
        <IconButton label="Reality Tracking" variant="outline" className="relative">
          <Icon icon={Computer} size={16} />
          {settings.showRealityLane ? (
            <span className="absolute top-0.5 right-0.5 size-2 rounded-full bg-success ring-2 ring-card" />
          ) : null}
        </IconButton>
      }
      className="w-72 p-1.5"
    >
      <PopoverHeading>Reality Tracking</PopoverHeading>
      <ToggleRow
        label="Show reality lane in Day view"
        checked={settings.showRealityLane}
        onCheckedChange={(checked) => onUpdate({ ...settings, showRealityLane: checked })}
      />
      {bridge?.tracking ? (
        <ToggleRow
          label="Track what you work on during focus"
          checked={prefs?.autoTracking ?? false}
          onCheckedChange={() => void toggleTracking()}
        />
      ) : null}
      {prefs?.captureStartedMs ? (
        <p className="px-2 pt-1 text-caption font-medium text-foreground" data-testid="tracking-since">
          Tracking since {format(new Date(prefs.captureStartedMs), 'h:mm a')}
        </p>
      ) : (
        <p className="px-2 pt-1 text-caption text-muted-foreground">
          {bridge?.tracking ? 'Not tracking yet.' : 'Available in the desktop app.'}
        </p>
      )}
      <p className="px-2 pt-1 pb-1.5 text-caption text-muted-foreground">
        Records what was on screen during focus sessions. Stored on this Mac only.
      </p>
    </Popover>
  );
}

export function DisplaySettingsPopover({ settings, onUpdate }: CalendarPopoverProps) {
  return (
    <Popover
      trigger={
        <IconButton label="Display settings" variant="outline">
          <Icon icon={SlidersHorizontalIcon} size={16} />
        </IconButton>
      }
      className="w-80 p-3"
    >
      <p className="text-body font-medium text-foreground">Display settings</p>

      <p className="mt-3 text-caption font-medium text-muted-foreground">Tasks</p>
      <div className="mt-1 flex flex-col gap-0.5">
        <ToggleRow
          label="Show scheduled tasks"
          checked={settings.showScheduledTasks}
          onCheckedChange={(checked) => onUpdate({ ...settings, showScheduledTasks: checked })}
        />
        <ToggleRow
          label="Show tasks finished today"
          checked={settings.showTasksFinishedToday}
          onCheckedChange={(checked) => onUpdate({ ...settings, showTasksFinishedToday: checked })}
        />
        <ToggleRow
          label="Show all finished tasks"
          checked={settings.showAllFinishedTasks}
          onCheckedChange={(checked) => onUpdate({ ...settings, showAllFinishedTasks: checked })}
        />
      </div>

      <p className="mt-3 text-caption font-medium text-muted-foreground">Density</p>
      <div className="mt-1 grid grid-cols-4 gap-1">
        {HOUR_HEIGHT_PRESETS.map((preset) => (
          <button
            key={preset.id}
            type="button"
            aria-pressed={settings.hourHeight === preset.value}
            onClick={() => onUpdate({ ...settings, hourHeight: preset.value })}
            className={cn(
              'h-7 rounded-md border px-1 text-caption transition-colors',
              settings.hourHeight === preset.value
                ? 'border-primary bg-primary text-primary-foreground'
                : 'border-border bg-card text-foreground hover:bg-hover',
            )}
          >
            {preset.label}
          </button>
        ))}
      </div>

      <p className="mt-3 text-caption font-medium text-muted-foreground">Clock</p>
      <div className="mt-1 grid grid-cols-2 gap-1">
        {(['24h', '12h'] as const).map((format) => (
          <button
            key={format}
            type="button"
            aria-pressed={settings.timeFormat === format}
            onClick={() => onUpdate({ ...settings, timeFormat: format })}
            className={cn(
              'h-7 rounded-md border px-2 text-caption transition-colors',
              settings.timeFormat === format
                ? 'border-primary bg-primary text-primary-foreground'
                : 'border-border bg-card text-foreground hover:bg-hover',
            )}
          >
            {format === '24h' ? '24-hour' : '12-hour'}
          </button>
        ))}
      </div>

      <p className="mt-3 text-caption font-medium text-muted-foreground">Sleep</p>
      <div className="mt-1 grid grid-cols-2 gap-2">
        <label className="flex flex-col gap-1 text-caption text-muted-foreground">
          Wind down
          <input
            type="time"
            aria-label="Sleep wind down"
            value={minutesToTimeInput(settings.sleepWindDownMinutes)}
            onChange={(event) => {
              const minutes = timeInputToMinutes(event.target.value);
              if (minutes !== null) onUpdate({ ...settings, sleepWindDownMinutes: minutes });
            }}
            className="h-7 rounded-md border border-border bg-card px-2 text-body text-foreground outline-none focus-visible:border-focus"
          />
        </label>
        <label className="flex flex-col gap-1 text-caption text-muted-foreground">
          Wake up
          <input
            type="time"
            aria-label="Sleep wake up"
            value={minutesToTimeInput(settings.sleepWakeUpMinutes)}
            onChange={(event) => {
              const minutes = timeInputToMinutes(event.target.value);
              if (minutes !== null) onUpdate({ ...settings, sleepWakeUpMinutes: minutes });
            }}
            className="h-7 rounded-md border border-border bg-card px-2 text-body text-foreground outline-none focus-visible:border-focus"
          />
        </label>
      </div>
      <p className="mt-2 text-caption text-muted-foreground">
        Sleep shading is 3% in light mode and 25% in dark mode.
      </p>
    </Popover>
  );
}
