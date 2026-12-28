package me.superfocus.clone;

import static org.junit.Assert.assertEquals;

import java.util.Calendar;
import java.util.Collections;
import java.util.HashSet;
import java.util.GregorianCalendar;
import java.util.TimeZone;
import org.junit.Test;

public class ReminderTimeTest {

    @Test
    public void computesLocalTimeInNewYork() {
        TimeZone zone = TimeZone.getTimeZone("America/New_York");
        long at = ReminderTime.atMs("2026-12-27", 11 * 60, 120, zone);
        Calendar calendar = new GregorianCalendar(zone);
        calendar.setTimeInMillis(at);
        assertEquals(2026, calendar.get(Calendar.YEAR));
        assertEquals(Calendar.DECEMBER, calendar.get(Calendar.MONTH));
        assertEquals(27, calendar.get(Calendar.DAY_OF_MONTH));
        assertEquals(10, calendar.get(Calendar.HOUR_OF_DAY));
        assertEquals(58, calendar.get(Calendar.MINUTE));
    }

    @Test
    public void followsTheLocalClockAcrossTimeZones() {
        long utc = ReminderTime.atMs("2026-12-27", 9 * 60, 0, TimeZone.getTimeZone("UTC"));
        long tokyo = ReminderTime.atMs("2026-12-27", 9 * 60, 0, TimeZone.getTimeZone("Asia/Tokyo"));
        assertEquals(9 * 60 * 60 * 1000L, utc - tokyo);
    }

    @Test
    public void handlesDaylightSavingTransitions() {
        TimeZone zone = TimeZone.getTimeZone("America/New_York");
        long before = ReminderTime.atMs("2026-03-07", 9 * 60, 0, zone);
        long springForward = ReminderTime.atMs("2026-03-08", 9 * 60, 0, zone);
        long after = ReminderTime.atMs("2026-03-09", 9 * 60, 0, zone);
        assertEquals(23 * 60 * 60 * 1000L, springForward - before);
        assertEquals(24 * 60 * 60 * 1000L, after - springForward);
    }

    @Test
    public void schedulesDailyRefreshAfterTwoAm() {
        TimeZone zone = TimeZone.getTimeZone("America/Los_Angeles");
        Calendar now = new GregorianCalendar(zone);
        now.set(2026, Calendar.DECEMBER, 27, 1, 0, 0);
        long refresh = ReminderTime.nextDailyRefreshMs(now.getTimeInMillis(), zone);
        Calendar result = new GregorianCalendar(zone);
        result.setTimeInMillis(refresh);
        assertEquals(27, result.get(Calendar.DAY_OF_MONTH));
        assertEquals(2, result.get(Calendar.HOUR_OF_DAY));
        assertEquals(5, result.get(Calendar.MINUTE));
    }

    @Test
    public void schedulesDailyRefreshNextDayAfterTwoAm() {
        TimeZone zone = TimeZone.getTimeZone("America/Los_Angeles");
        Calendar now = new GregorianCalendar(zone);
        now.set(2026, Calendar.DECEMBER, 27, 3, 0, 0);
        long refresh = ReminderTime.nextDailyRefreshMs(now.getTimeInMillis(), zone);
        Calendar result = new GregorianCalendar(zone);
        result.setTimeInMillis(refresh);
        assertEquals(28, result.get(Calendar.DAY_OF_MONTH));
        assertEquals(2, result.get(Calendar.HOUR_OF_DAY));
        assertEquals(5, result.get(Calendar.MINUTE));
    }

    @Test
    public void formatsReminderBodyAndSnoozeBody() {
        assertEquals("Starts in 2 minutes · 11:00", ReminderTime.body(120, 11 * 60, true));
        assertEquals("Starts in 1 minute · 9:05 AM", ReminderTime.body(60, 9 * 60 + 5, false));
        long start = 1_000_000L;
        assertEquals("Snoozed 5 minutes · starts 11:00", ReminderTime.snoozeBody(11 * 60, true, start, start - 60_000L));
        assertEquals("Snoozed 5 minutes · started 11:00", ReminderTime.snoozeBody(11 * 60, true, start, start + 60_000L));
    }

    @Test
    public void computesNextRecurringOccurrence() {
        assertEquals(
            "2026-12-28",
            ReminderTime.nextOccurrenceDate("FREQ=DAILY", "2026-12-27", "2026-12-27", Collections.emptySet())
        );
        assertEquals(
            "2026-12-28",
            ReminderTime.nextOccurrenceDate("weekdays", "2026-12-25", "2026-12-25", Collections.emptySet())
        );
        assertEquals(
            "2027-01-04",
            ReminderTime.nextOccurrenceDate("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO", "2026-12-21", "2026-12-21", Collections.emptySet())
        );
        HashSet<String> exceptions = new HashSet<>();
        exceptions.add("2026-12-28");
        assertEquals(
            "2026-12-29",
            ReminderTime.nextOccurrenceDate("FREQ=DAILY", "2026-12-27", "2026-12-27", exceptions)
        );
    }

    @Test
    public void skipsPastOccurrencesWhenFindingNextFutureDate() {
        TimeZone zone = TimeZone.getTimeZone("America/Los_Angeles");
        Calendar now = new GregorianCalendar(zone);
        now.set(2026, Calendar.DECEMBER, 27, 13, 0, 0);
        String next = ReminderTime.nextFutureOccurrenceDate(
            "FREQ=DAILY",
            "2026-12-20",
            "2026-12-27",
            Collections.emptySet(),
            11 * 60,
            0,
            zone,
            now.getTimeInMillis()
        );
        assertEquals("2026-12-28", next);
    }
}
