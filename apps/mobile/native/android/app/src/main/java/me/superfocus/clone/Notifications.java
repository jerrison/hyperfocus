package me.superfocus.clone;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;

public final class Notifications {

    public static final String CHANNEL_REMINDERS = "reminders";
    public static final String CHANNEL_FOCUS_TIMER = "focus_timer";
    public static final String GROUP_REMINDERS = "me.superfocus.clone.REMINDERS";
    private static final int FOCUS_NOTIFICATION_ID = 0x5F01;

    private Notifications() {}

    public static void ensureChannels(Context context) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager == null) return;
        NotificationChannel reminders = new NotificationChannel(
            CHANNEL_REMINDERS,
            context.getString(R.string.notification_channel_reminders),
            NotificationManager.IMPORTANCE_HIGH
        );
        reminders.setDescription(context.getString(R.string.notification_channel_reminders_description));
        manager.createNotificationChannel(reminders);
        NotificationChannel focus = new NotificationChannel(
            CHANNEL_FOCUS_TIMER,
            context.getString(R.string.notification_channel_focus_timer),
            NotificationManager.IMPORTANCE_LOW
        );
        focus.setDescription(context.getString(R.string.notification_channel_focus_timer_description));
        focus.setShowBadge(false);
        manager.createNotificationChannel(focus);
    }

    public static void updateFocusNotification(Context context, BlockingStore.BlockingConfig config) {
        ensureChannels(context);
        NotificationManagerCompat manager = NotificationManagerCompat.from(context);
        if (config == null || !config.focusActive) {
            manager.cancel(FOCUS_NOTIFICATION_ID);
            return;
        }
        String title = config.focusLabel != null && !config.focusLabel.isEmpty() ? config.focusLabel : "Focus session";
        String text = config.paused ? "Paused" : "Focus in progress";
        Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse("superfocus://focus"));
        intent.setClass(context, MainActivity.class);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent contentIntent = PendingIntent.getActivity(
            context,
            0x5F02,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, CHANNEL_FOCUS_TIMER)
            .setSmallIcon(R.drawable.ic_stat_focus)
            .setContentTitle(title)
            .setContentText(text)
            .setContentIntent(contentIntent)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setShowWhen(true)
            .setCategory(NotificationCompat.CATEGORY_STOPWATCH)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setPriority(NotificationCompat.PRIORITY_LOW);
        if (!config.paused && config.sessionStartedAt > 0L) {
            builder.setWhen(config.sessionStartedAt).setUsesChronometer(true);
        } else {
            builder.setShowWhen(false).setUsesChronometer(false);
        }
        try {
            manager.notify(FOCUS_NOTIFICATION_ID, builder.build());
        } catch (SecurityException ignored) {
            // Notification permission may be denied; the timer still works in the app.
        }
    }
}
