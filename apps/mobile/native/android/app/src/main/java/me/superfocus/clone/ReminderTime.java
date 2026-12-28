package me.superfocus.clone;

import java.util.Calendar;
import java.util.GregorianCalendar;
import java.util.TimeZone;

public final class ReminderTime {

    private ReminderTime() {}

    public static long atMs(String occurrenceDate, int startMinutes, int leadSeconds, TimeZone timeZone) {
        if (occurrenceDate == null || occurrenceDate.isEmpty()) return 0L;
        String[] parts = occurrenceDate.split("-");
        if (parts.length != 3) return 0L;
        int year;
        int month;
        int day;
        try {
            year = Integer.parseInt(parts[0]);
            month = Integer.parseInt(parts[1]);
            day = Integer.parseInt(parts[2]);
        } catch (NumberFormatException exception) {
            return 0L;
        }
        int minutes = Math.max(0, startMinutes);
        Calendar calendar = new GregorianCalendar(timeZone);
        calendar.clear();
        calendar.set(year, month - 1, day, minutes / 60, minutes % 60, 0);
        return calendar.getTimeInMillis() - Math.max(0, leadSeconds) * 1000L;
    }

    public static long nextDailyRefreshMs(long nowMs, TimeZone timeZone) {
        Calendar calendar = new GregorianCalendar(timeZone);
        calendar.setTimeInMillis(nowMs);
        calendar.set(Calendar.HOUR_OF_DAY, 2);
        calendar.set(Calendar.MINUTE, 5);
        calendar.set(Calendar.SECOND, 0);
        calendar.set(Calendar.MILLISECOND, 0);
        if (calendar.getTimeInMillis() <= nowMs) {
            calendar.add(Calendar.DAY_OF_YEAR, 1);
        }
        return calendar.getTimeInMillis();
    }
}
