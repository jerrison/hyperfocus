package me.superfocus.clone;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import java.util.HashSet;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONObject;

public final class ReminderScheduler {

    private static final int MAX_REMINDERS = 64;

    private ReminderScheduler() {}

    public static void reschedule(Context context, String remindersJson) {
        AlarmManager alarmManager = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (alarmManager == null) return;
        for (String id : BlockingStore.getReminderIds(context)) {
            cancel(context, alarmManager, id);
        }
        Set<String> scheduled = new HashSet<>();
        if (remindersJson != null && !remindersJson.isEmpty()) {
            try {
                JSONArray array = new JSONArray(remindersJson);
                long now = System.currentTimeMillis();
                int count = 0;
                for (int index = 0; index < array.length() && count < MAX_REMINDERS; index += 1) {
                    JSONObject reminder = array.optJSONObject(index);
                    if (reminder == null) continue;
                    long atMs = reminder.optLong("atMs", 0L);
                    if (atMs <= now) continue;
                    String id = reminder.optString("id", "reminder-" + index);
                    Intent intent = new Intent(context, ReminderReceiver.class);
                    intent.setAction(ReminderReceiver.ACTION_REMINDER);
                    intent.putExtra("id", id);
                    intent.putExtra("title", reminder.optString("title", "Up next"));
                    intent.putExtra("body", reminder.optString("body", ""));
                    intent.putExtra("blockId", reminder.optString("blockId", ""));
                    intent.putExtra("occurrenceDate", reminder.optString("occurrenceDate", ""));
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
                    scheduled.add(id);
                    count += 1;
                }
            } catch (Exception ignored) {
                // Malformed reminder payloads are ignored; the next sync replaces them.
            }
        }
        BlockingStore.setReminderIds(context, scheduled);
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

    private static int requestCode(String id) {
        return id == null ? 0 : id.hashCode();
    }
}
