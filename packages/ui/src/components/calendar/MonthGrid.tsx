import type { DateKey, WeekStart } from '@superfocus/core';
import { isSameMonth } from '@superfocus/core';
import { cn } from '../../lib/cn';

const WEEKDAYS_MONDAY = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;
const WEEKDAYS_SUNDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

export interface MonthGridProps {
  dates: DateKey[];
  currentDate: DateKey;
  todayKey: DateKey;
  countsByDate: Map<DateKey, number>;
  weekStartsOn?: WeekStart;
  onSelectDate: (dateKey: DateKey) => void;
}

export function MonthGrid({
  dates,
  currentDate,
  todayKey,
  countsByDate,
  weekStartsOn = 'monday',
  onSelectDate,
}: MonthGridProps) {
  const weekdays = weekStartsOn === 'sunday' ? WEEKDAYS_SUNDAY : WEEKDAYS_MONDAY;
  const weeks: DateKey[][] = [];
  for (let index = 0; index < dates.length; index += 7) {
    weeks.push(dates.slice(index, index + 7));
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="grid shrink-0 grid-cols-7 border-b border-border" style={{ height: 38 }}>
        {weekdays.map((day) => (
          <div
            key={day}
            className="flex items-center justify-center border-r border-border-subtle text-body text-muted-foreground last:border-r-0"
          >
            {day}
          </div>
        ))}
      </div>
      <div
        className="grid min-h-0 flex-1"
        style={{ gridTemplateRows: `repeat(${weeks.length}, minmax(0, 1fr))` }}
      >
        {weeks.map((week, weekIndex) => (
          <div key={week[0] ?? weekIndex} className="grid min-h-0 grid-cols-7">
            {week.map((dateKey) => {
              const inMonth = isSameMonth(dateKey, currentDate);
              const isToday = dateKey === todayKey;
              const count = countsByDate.get(dateKey) ?? 0;
              const dayNumber = Number(dateKey.slice(8, 10));
              return (
                <button
                  key={dateKey}
                  type="button"
                  data-date={dateKey}
                  aria-label={`${dateKey}, ${count} ${count === 1 ? 'block' : 'blocks'}`}
                  onClick={() => onSelectDate(dateKey)}
                  className={cn(
                    'relative flex min-h-0 flex-col items-start border-r border-border-subtle p-2 text-left transition-colors last:border-r-0 hover:bg-calendar-cell-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                    weekIndex < weeks.length - 1 && 'border-b',
                    inMonth ? 'bg-card' : 'bg-background',
                    isToday && 'bg-calendar-grid-today',
                  )}
                >
                  <span
                    className={cn(
                      'flex size-6 items-center justify-center rounded-full text-body',
                      isToday
                        ? 'bg-destructive font-semibold text-destructive-foreground'
                        : inMonth
                          ? 'font-medium text-foreground'
                          : 'text-muted-foreground',
                    )}
                  >
                    {dayNumber}
                  </span>
                  <span className="mt-auto flex items-center gap-1 text-caption text-muted-foreground">
                    <span className="size-1.5 rounded-full bg-border-strong" aria-hidden="true" />
                    {count} {count === 1 ? 'block' : 'blocks'}
                  </span>
                </button>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
