package me.superfocus.clone;

import android.app.AlarmManager;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import androidx.core.app.NotificationCompat;

public class ReminderReceiver extends BroadcastReceiver {

    public static final String ACTION_REMINDER = "me.superfocus.clone.action.REMINDER";
    public static final String ACTION_SNOOZE = "me.superfocus.clone.action.SNOOZE_REMINDER";
    public static final String ACTION_DISMISS = "me.superfocus.clone.action.DISMISS_REMINDER";
    private static final long SNOOZE_MS = 5 * 60 * 1000L;

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null) return;
        String action = intent.getAction();
        String id = intent.getStringExtra("id");
        if (ACTION_DISMISS.equals(action)) {
            cancel(context, id);
            return;
        }
        if (ACTION_SNOOZE.equals(action)) {
            cancel(context, id);
            scheduleSnooze(context, intent);
            return;
        }
        if (!ACTION_REMINDER.equals(action)) return;
        Notifications.ensureChannels(context);
        String title = intent.getStringExtra("title");
        String body = intent.getStringExtra("body");
        String blockId = intent.getStringExtra("blockId");
        String occurrenceDate = intent.getStringExtra("occurrenceDate");
        if (title == null || title.isEmpty()) title = context.getString(R.string.app_name);
        if (body == null) body = "";
        String encodedBlock = blockId == null ? "" : Uri.encode(blockId);
        String blockUri = "superfocus://block/" + encodedBlock;
        if (occurrenceDate != null && !occurrenceDate.isEmpty()) {
            blockUri += "?date=" + Uri.encode(occurrenceDate);
        }
        PendingIntent contentIntent = openIntent(context, blockUri, requestCode(id));
        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, Notifications.CHANNEL_REMINDERS)
            .setSmallIcon(R.drawable.ic_stat_focus)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setGroup(Notifications.GROUP_REMINDERS)
            .setAutoCancel(true)
            .setContentIntent(contentIntent);
        if (blockId != null && !blockId.isEmpty()) {
            PendingIntent focusIntent = openIntent(context, "superfocus://focus/" + encodedBlock, requestCode(id + ":focus"));
            builder.addAction(0, context.getString(R.string.notification_action_start_focus), focusIntent);
        }
        Intent snoozeIntent = new Intent(context, ReminderReceiver.class);
        snoozeIntent.setAction(ACTION_SNOOZE);
        copyExtras(intent, snoozeIntent);
        PendingIntent snoozePending = PendingIntent.getBroadcast(
            context,
            requestCode(id + ":snooze"),
            snoozeIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        builder.addAction(0, context.getString(R.string.notification_action_snooze), snoozePending);
        Intent dismissIntent = new Intent(context, ReminderReceiver.class);
        dismissIntent.setAction(ACTION_DISMISS);
        dismissIntent.putExtra("id", id);
        PendingIntent dismissPending = PendingIntent.getBroadcast(
            context,
            requestCode(id + ":dismiss"),
            dismissIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        builder.addAction(0, context.getString(R.string.notification_action_dismiss), dismissPending);
        NotificationManager manager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager != null) manager.notify(requestCode(id), builder.build());
    }

    private static void scheduleSnooze(Context context, Intent source) {
        AlarmManager alarmManager = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (alarmManager == null) return;
        String id = source.getStringExtra("id");
        Intent intent = new Intent(context, ReminderReceiver.class);
        intent.setAction(ACTION_REMINDER);
        copyExtras(source, intent);
        PendingIntent pendingIntent = PendingIntent.getBroadcast(
            context,
            requestCode(id + ":snoozed"),
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        long atMs = System.currentTimeMillis() + SNOOZE_MS;
        try {
            alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, atMs, pendingIntent);
        } catch (SecurityException exception) {
            alarmManager.set(AlarmManager.RTC_WAKEUP, atMs, pendingIntent);
        }
    }

    private static void copyExtras(Intent source, Intent target) {
        target.putExtra("id", source.getStringExtra("id"));
        target.putExtra("title", source.getStringExtra("title"));
        target.putExtra("body", source.getStringExtra("body"));
        target.putExtra("blockId", source.getStringExtra("blockId"));
        target.putExtra("occurrenceDate", source.getStringExtra("occurrenceDate"));
    }

    private static void cancel(Context context, String id) {
        NotificationManager manager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager != null) manager.cancel(requestCode(id));
    }

    private static PendingIntent openIntent(Context context, String uri, int requestCode) {
        Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(uri));
        intent.setClass(context, MainActivity.class);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        return PendingIntent.getActivity(context, requestCode, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static int requestCode(String id) {
        return id == null ? 0 : id.hashCode();
    }
}
