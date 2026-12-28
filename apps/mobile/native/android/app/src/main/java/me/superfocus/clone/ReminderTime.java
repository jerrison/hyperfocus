package me.superfocus.clone;

import java.time.DayOfWeek;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.Calendar;
import java.util.GregorianCalendar;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import java.util.TimeZone;

public final class ReminderTime {

    private ReminderTime() {}

    private static final class Rule {
        final String frequency;
        final int interval;
        final Set<Integer> weekdays;

        Rule(String frequency, int interval, Set<Integer> weekdays) {
            this.frequency = frequency;
            this.interval = interval;
            this.weekdays = weekdays;
        }
    }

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

    public static String formatMinutes(int minutes, boolean clock24) {
        int total = ((Math.round(minutes) % 1440) + 1440) % 1440;
        int hours = total / 60;
        int mins = total % 60;
        if (clock24) return String.format(java.util.Locale.US, "%02d:%02d", hours, mins);
        String suffix = hours < 12 ? "AM" : "PM";
        int hour12 = hours % 12 == 0 ? 12 : hours % 12;
        return String.format(java.util.Locale.US, "%d:%02d %s", hour12, mins, suffix);
    }

    public static String leadCopy(int leadSeconds) {
        if (leadSeconds <= 0) return "Starts now";
        if (leadSeconds % 60 == 0) {
            int minutes = leadSeconds / 60;
            return "Starts in " + minutes + (minutes == 1 ? " minute" : " minutes");
        }
        return "Starts in " + leadSeconds + " seconds";
    }

    public static String body(int leadSeconds, int startMinutes, boolean clock24) {
        return leadCopy(leadSeconds) + " · " + formatMinutes(startMinutes, clock24);
    }

    public static String hiddenBody(int leadSeconds) {
        return leadCopy(leadSeconds) + ". Tap to focus.";
    }

    public static String hiddenSnoozeBody() {
        return "Snoozed 5 minutes. Tap to focus.";
    }

    public static String snoozeBody(int startMinutes, boolean clock24, long startMs, long nowMs) {
        String prefix = nowMs < startMs ? "starts " : "started ";
        return "Snoozed 5 minutes · " + prefix + formatMinutes(startMinutes, clock24);
    }

    private static Rule parseRecurrence(String rule) {
        if (rule == null) return null;
        String trimmed = rule.trim();
        if (trimmed.isEmpty()) return null;
        String shortcut = trimmed.toLowerCase(java.util.Locale.ROOT);
        if ("daily".equals(shortcut)) return new Rule("daily", 1, null);
        if ("weekly".equals(shortcut)) return new Rule("weekly", 1, null);
        if ("weekdays".equals(shortcut)) return new Rule("weekly", 1, weekdaySet(1, 2, 3, 4, 5));
        if ("weekends".equals(shortcut)) return new Rule("weekly", 1, weekdaySet(0, 6));

        Map<String, String> parts = new HashMap<>();
        for (String chunk : trimmed.split(";")) {
            String[] pair = chunk.split("=");
            if (pair.length == 2) parts.put(pair[0].trim().toUpperCase(java.util.Locale.ROOT), pair[1].trim().toUpperCase(java.util.Locale.ROOT));
        }
        String frequency = parts.get("FREQ");
        if (!"DAILY".equals(frequency) && !"WEEKLY".equals(frequency)) return null;
        int interval = 1;
        try {
            int parsed = Integer.parseInt(parts.getOrDefault("INTERVAL", "1"));
            if (parsed >= 1) interval = parsed;
        } catch (NumberFormatException ignored) {
            // Keep the default interval.
        }
        Set<Integer> weekdays = null;
        String byDay = parts.get("BYDAY");
        if (byDay != null) {
            Map<String, Integer> codes = new HashMap<>();
            codes.put("SU", 0);
            codes.put("MO", 1);
            codes.put("TU", 2);
            codes.put("WE", 3);
            codes.put("TH", 4);
            codes.put("FR", 5);
            codes.put("SA", 6);
            Set<Integer> parsed = new HashSet<>();
            for (String code : byDay.split(",")) {
                Integer day = codes.get(code.trim());
                if (day != null) parsed.add(day);
            }
            if (!parsed.isEmpty()) weekdays = parsed;
        }
        return new Rule("DAILY".equals(frequency) ? "daily" : "weekly", interval, weekdays);
    }

    private static Set<Integer> weekdaySet(int... days) {
        Set<Integer> set = new HashSet<>();
        for (int day : days) set.add(day);
        return set;
    }

    private static LocalDate parseDateKey(String key) {
        if (key == null || key.isEmpty()) return null;
        try {
            return LocalDate.parse(key);
        } catch (Exception exception) {
            return null;
        }
    }

    private static String dateKey(LocalDate date) {
        return date.toString();
    }

    private static int weekdayIndex(DayOfWeek day) {
        return day == DayOfWeek.SUNDAY ? 0 : day.getValue();
    }

    private static LocalDate startOfWeek(LocalDate date) {
        int offset = weekdayIndex(date.getDayOfWeek()) == 0 ? 6 : weekdayIndex(date.getDayOfWeek()) - 1;
        return date.minusDays(offset);
    }

    private static boolean matches(Rule rule, LocalDate date, LocalDate seriesStart) {
        if (date.isBefore(seriesStart)) return false;
        long diffDays = ChronoUnit.DAYS.between(seriesStart, date);
        if ("daily".equals(rule.frequency)) return diffDays % rule.interval == 0;
        int weekday = weekdayIndex(date.getDayOfWeek());
        if (rule.weekdays != null) {
            if (!rule.weekdays.contains(weekday)) return false;
        } else if (weekday != weekdayIndex(seriesStart.getDayOfWeek())) {
            return false;
        }
        if (rule.interval == 1) return true;
        long weeks = ChronoUnit.DAYS.between(startOfWeek(seriesStart), startOfWeek(date)) / 7;
        return weeks % rule.interval == 0;
    }

    public static String nextOccurrenceDate(String rule, String seriesStartKey, String afterDate, Set<String> exceptions) {
        Rule parsed = parseRecurrence(rule);
        LocalDate seriesStart = parseDateKey(seriesStartKey);
        if (parsed == null || seriesStart == null) return null;
        LocalDate after = parseDateKey(afterDate);
        LocalDate cursor = after == null ? seriesStart : after.plusDays(1);
        if (cursor.isBefore(seriesStart)) cursor = seriesStart;
        for (int index = 0; index < 732; index += 1) {
            String key = dateKey(cursor);
            if ((exceptions == null || !exceptions.contains(key)) && matches(parsed, cursor, seriesStart)) return key;
            cursor = cursor.plusDays(1);
        }
        return null;
    }

    public static String nextFutureOccurrenceDate(
        String rule,
        String seriesStartKey,
        String afterDate,
        Set<String> exceptions,
        int startMinutes,
        int leadSeconds,
        TimeZone timeZone,
        long nowMs
    ) {
        String cursor = afterDate;
        for (int index = 0; index < 400; index += 1) {
            String next = nextOccurrenceDate(rule, seriesStartKey, cursor, exceptions);
            if (next == null) return null;
            if (atMs(next, startMinutes, leadSeconds, timeZone) > nowMs) return next;
            cursor = next;
        }
        return null;
    }
}
