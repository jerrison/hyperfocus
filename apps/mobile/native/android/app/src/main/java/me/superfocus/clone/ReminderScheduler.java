package me.superfocus.clone;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import java.util.HashSet;
import java.util.Set;
import java.util.TimeZone;
import org.json.JSONArray;
import org.json.JSONObject;

public final class ReminderScheduler {

    private static final int MAX_REMINDERS = 128;
    private static final int REFRESH_REQUEST_CODE = 0x5F0C;

    private ReminderScheduler() {}

    public static void reschedule(Context context, String remindersJson) {
        AlarmManager alarmManager = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (alarmManager == null) return;
        Set<String> previousIds = new HashSet<>(BlockingStore.getReminderIds(context));
        for (String id : previousIds) {
            cancel(context, alarmManager, id);
        }
        Set<String> scheduled = new HashSet<>();
        if (remindersJson != null && !remindersJson.isEmpty()) {
            try {
                JSONArray array = new JSONArray(remindersJson);
                long now = System.currentTimeMillis();
                TimeZone zone = TimeZone.getDefault();
                boolean hideDetails = BlockingStore.getHideDetails(context);
                int count = 0;
                for (int index = 0; index < array.length() && count < MAX_REMINDERS; index += 1) {
                    JSONObject reminder = array.optJSONObject(index);
                    if (reminder == null) continue;
                    String id = reminder.optString("id", "reminder-" + index);
                    String title = hideDetails ? "Superfocus" : reminder.optString("title", "Up next");
                    String blockId = reminder.optString("blockId", "");
                    String occurrenceDate = reminder.optString("occurrenceDate", "");
                    boolean hasStartMinutes = reminder.has("startMinutes");
                    int startMinutes = reminder.optInt("startMinutes", 0);
                    int leadSeconds = reminder.optInt("leadSeconds", 0);
                    boolean clock24 = reminder.optBoolean("clock24", true);
                    String recurrence = reminder.isNull("recurrence") ? "" : reminder.optString("recurrence", "");
                    String seriesStartDate = reminder.optString("seriesStartDate", occurrenceDate);
                    Set<String> exceptions = exceptions(reminder.optJSONArray("recurrenceExceptions"));
                    long atMs = reminder.optLong("atMs", 0L);
                    if (hasStartMinutes) {
                        long localAtMs = ReminderTime.atMs(occurrenceDate, startMinutes, leadSeconds, zone);
                        if (localAtMs > 0L) atMs = localAtMs;
                    }
                    if (atMs <= now && !recurrence.isEmpty()) {
                        String nextDate = ReminderTime.nextFutureOccurrenceDate(
                            recurrence,
                            seriesStartDate,
                            occurrenceDate,
                            exceptions,
                            startMinutes,
                            leadSeconds,
                            zone,
                            now
                        );
                        if (nextDate != null) {
                            occurrenceDate = nextDate;
                            atMs = ReminderTime.atMs(occurrenceDate, startMinutes, leadSeconds, zone);
                            if (!blockId.isEmpty()) id = blockId + ":" + nextDate;
                        }
                    }
                    if (atMs <= now) continue;
                    if (scheduled.contains(id)) continue;
                    String body = hideDetails
                        ? ReminderTime.hiddenBody(leadSeconds)
                        : hasStartMinutes
                            ? ReminderTime.body(leadSeconds, startMinutes, clock24)
                            : reminder.optString("body", "");
                    long startMs = reminder.optLong("startMs", 0L);
                    if (hasStartMinutes) {
                        startMs = ReminderTime.atMs(occurrenceDate, startMinutes, 0, zone);
                    }
                    scheduleReminder(
                        context,
                        alarmManager,
                        id,
                        title,
                        body,
                        blockId,
                        occurrenceDate,
                        startMinutes,
                        leadSeconds,
                        clock24,
                        startMs,
                        recurrence,
                        reminder.optJSONArray("recurrenceExceptions"),
                        seriesStartDate,
                        atMs
                    );
                    scheduled.add(id);
                    count += 1;
                }
            } catch (Exception ignored) {
                // Malformed reminder payloads are ignored; the next sync replaces them.
            }
        }
        Set<String> snoozedIds = BlockingStore.getSnoozedIds(context);
        if (remindersJson == null || remindersJson.isEmpty()) {
            Set<String> toCancel = new HashSet<>(snoozedIds);
            toCancel.addAll(snoozedIdsToCancel(previousIds, scheduled));
            for (String id : toCancel) cancelSnoozed(context, alarmManager, id);
            snoozedIds.clear();
        } else {
            Set<String> toCancel = new HashSet<>(
                snoozedIdsForDeletedBlocks(
                    snoozedIds,
                    BlockingStore.getActiveBlockIds(context),
                    BlockingStore.hasActiveBlockIds(context)
                )
            );
            toCancel.addAll(snoozedIdsToCancel(previousIds, scheduled));
            for (String id : toCancel) {
                cancelSnoozed(context, alarmManager, id);
                snoozedIds.remove(id);
            }
        }
        BlockingStore.setSnoozedIds(context, snoozedIds);
        BlockingStore.setReminderIds(context, scheduled);
        scheduleDailyRefresh(context, alarmManager);
    }

    public static void scheduleNext(Context context, Intent fired) {
        if (fired == null) return;
        String recurrence = fired.getStringExtra("recurrence");
        String id = fired.getStringExtra("id");
        if (recurrence == null || recurrence.isEmpty()) {
            BlockingStore.setReminderIds(context, nextReminderIds(BlockingStore.getReminderIds(context), id, null));
            return;
        }
        AlarmManager alarmManager = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (alarmManager == null) return;
        String occurrenceDate = fired.getStringExtra("occurrenceDate");
        String seriesStartDate = fired.getStringExtra("seriesStartDate");
        String title = fired.getStringExtra("title");
        String blockId = fired.getStringExtra("blockId");
        int startMinutes = fired.getIntExtra("startMinutes", 0);
        int leadSeconds = fired.getIntExtra("leadSeconds", 0);
        boolean clock24 = fired.getBooleanExtra("clock24", true);
        Set<String> exceptions = exceptionsFromString(fired.getStringExtra("recurrenceExceptions"));
        TimeZone zone = TimeZone.getDefault();
        long now = System.currentTimeMillis();
        String nextDate = ReminderTime.nextFutureOccurrenceDate(
            recurrence,
            seriesStartDate != null ? seriesStartDate : occurrenceDate,
            occurrenceDate,
            exceptions,
            startMinutes,
            leadSeconds,
            zone,
            now
        );
        long atMs = nextDate == null ? 0L : ReminderTime.atMs(nextDate, startMinutes, leadSeconds, zone);
        String nextId = nextDate != null && blockId != null && !blockId.isEmpty() ? blockId + ":" + nextDate : id;
        if (nextDate == null || atMs <= now) {
            BlockingStore.setReminderIds(context, nextReminderIds(BlockingStore.getReminderIds(context), id, null));
            return;
        }
        long startMs = ReminderTime.atMs(nextDate, startMinutes, 0, zone);
        BlockingStore.setReminderIds(context, nextReminderIds(BlockingStore.getReminderIds(context), id, nextId));
        cancelSnoozed(context, alarmManager, id);
        if (!nextId.equals(id)) cancelSnoozed(context, alarmManager, nextId);
        boolean hideDetails = BlockingStore.getHideDetails(context);
        scheduleReminder(
            context,
            alarmManager,
            nextId,
            hideDetails ? "Superfocus" : (title != null ? title : "Up next"),
            hideDetails ? ReminderTime.hiddenBody(leadSeconds) : ReminderTime.body(leadSeconds, startMinutes, clock24),
            blockId != null ? blockId : "",
            nextDate,
            startMinutes,
            leadSeconds,
            clock24,
            startMs,
            recurrence,
            exceptionsJson(exceptions),
            seriesStartDate != null ? seriesStartDate : occurrenceDate,
            atMs
        );
    }

    private static void scheduleReminder(
        Context context,
        AlarmManager alarmManager,
        String id,
        String title,
        String body,
        String blockId,
        String occurrenceDate,
        int startMinutes,
        int leadSeconds,
        boolean clock24,
        long startMs,
        String recurrence,
        JSONArray exceptions,
        String seriesStartDate,
        long atMs
    ) {
        Intent intent = new Intent(context, ReminderReceiver.class);
        intent.setAction(ReminderReceiver.ACTION_REMINDER);
        intent.putExtra("id", id);
        intent.putExtra("title", title);
        intent.putExtra("body", body);
        intent.putExtra("blockId", blockId);
        intent.putExtra("occurrenceDate", occurrenceDate);
        intent.putExtra("startMinutes", startMinutes);
        intent.putExtra("leadSeconds", leadSeconds);
        intent.putExtra("clock24", clock24);
        intent.putExtra("startMs", startMs);
        intent.putExtra("recurrence", recurrence);
        intent.putExtra("seriesStartDate", seriesStartDate);
        intent.putExtra("recurrenceExceptions", exceptions != null ? exceptions.toString() : "[]");
        PendingIntent pendingIntent = PendingIntent.getBroadcast(
            context,
            requestCode(id),
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && !alarmManager.canScheduleExactAlarms()) {
                alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, atMs, pendingIntent);
            } else {
                alarmManager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, atMs, pendingIntent);
            }
        } catch (SecurityException exception) {
            alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, atMs, pendingIntent);
        }
    }

    static String blockIdOfReminderId(String id) {
        if (id == null) return "";
        int index = id.lastIndexOf(':');
        return index > 0 ? id.substring(0, index) : id;
    }

    static Set<String> snoozedIdsForDeletedBlocks(
        Set<String> snoozedIds,
        Set<String> activeBlockIds,
        boolean activeBlockIdsKnown
    ) {
        Set<String> result = new HashSet<>();
        if (!activeBlockIdsKnown) return result;
        if (activeBlockIds == null || activeBlockIds.isEmpty()) {
            result.addAll(snoozedIds);
            return result;
        }
        for (String id : snoozedIds) {
            if (!activeBlockIds.contains(blockIdOfReminderId(id))) result.add(id);
        }
        return result;
    }

    static Set<String> snoozedIdsToCancel(Set<String> previousIds, Set<String> scheduled) {
        Set<String> ids = new HashSet<>(previousIds);
        ids.removeAll(scheduled);
        return ids;
    }

    static Set<String> nextReminderIds(Set<String> current, String firedId, String nextId) {
        Set<String> ids = new HashSet<>(current);
        if (firedId != null) ids.remove(firedId);
        if (nextId != null) ids.add(nextId);
        return ids;
    }

    private static Set<String> exceptions(JSONArray array) {
        Set<String> result = new HashSet<>();
        if (array == null) return result;
        for (int index = 0; index < array.length(); index += 1) {
            String value = array.optString(index, "");
            if (!value.isEmpty()) result.add(value);
        }
        return result;
    }

    private static Set<String> exceptionsFromString(String raw) {
        Set<String> result = new HashSet<>();
        if (raw == null || raw.isEmpty()) return result;
        try {
            return exceptions(new JSONArray(raw));
        } catch (Exception ignored) {
            return result;
        }
    }

    private static JSONArray exceptionsJson(Set<String> exceptions) {
        JSONArray array = new JSONArray();
        for (String value : exceptions) array.put(value);
        return array;
    }

    private static void scheduleDailyRefresh(Context context, AlarmManager alarmManager) {
        Intent intent = new Intent(context, ReminderRefreshReceiver.class);
        intent.setAction(ReminderRefreshReceiver.ACTION_REFRESH);
        PendingIntent pendingIntent = PendingIntent.getBroadcast(
            context,
            REFRESH_REQUEST_CODE,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        long next = ReminderTime.nextDailyRefreshMs(System.currentTimeMillis(), TimeZone.getDefault());
        try {
            alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, pendingIntent);
        } catch (SecurityException exception) {
            alarmManager.set(AlarmManager.RTC_WAKEUP, next, pendingIntent);
        }
    }

    private static void cancel(Context context, AlarmManager alarmManager, String id) {
        Intent intent = new Intent(context, ReminderReceiver.class);
        intent.setAction(ReminderReceiver.ACTION_REMINDER);
        PendingIntent pendingIntent = PendingIntent.getBroadcast(
            context,
            requestCode(id),
            intent,
            PendingIntent.FLAG_NO_CREATE | PendingIntent.FLAG_IMMUTABLE
        );
        if (pendingIntent != null) {
            alarmManager.cancel(pendingIntent);
            pendingIntent.cancel();
        }
    }

    private static void cancelSnoozed(Context context, AlarmManager alarmManager, String id) {
        Intent intent = new Intent(context, ReminderReceiver.class);
        intent.setAction(ReminderReceiver.ACTION_REMINDER);
        PendingIntent pendingIntent = PendingIntent.getBroadcast(
            context,
            requestCode(id + ":snoozed"),
            intent,
            PendingIntent.FLAG_NO_CREATE | PendingIntent.FLAG_IMMUTABLE
        );
        if (pendingIntent != null) {
            alarmManager.cancel(pendingIntent);
            pendingIntent.cancel();
        }
    }

    private static int requestCode(String id) {
        return id == null ? 0 : id.hashCode();
    }
}
