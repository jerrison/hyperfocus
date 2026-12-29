package me.superfocus.clone;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import java.util.List;
import java.util.Set;

public final class Notifications {

    public static final String CHANNEL_REMINDERS = "reminders";
    public static final String CHANNEL_FOCUS_TIMER = "focus_timer";
    public static final String CHANNEL_REPORTS = "reports";
    public static final String GROUP_REMINDERS = "me.superfocus.clone.REMINDERS";
    public static final String GROUP_REPORTS = "me.superfocus.clone.REPORTS";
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
        NotificationChannel reports = new NotificationChannel(
            CHANNEL_REPORTS,
            context.getString(R.string.notification_channel_reports),
            NotificationManager.IMPORTANCE_DEFAULT
        );
        reports.setDescription(context.getString(R.string.notification_channel_reports_description));
        manager.createNotificationChannel(reports);
    }

    public static final class ReportNotification {

        public final String id;
        public final String reportId;
        public final String title;
        public final String body;
        public final String url;

        public ReportNotification(String id, String reportId, String title, String body, String url) {
            this.id = id;
            this.reportId = reportId;
            this.title = title;
            this.body = body;
            this.url = url;
        }
    }

    public static int reportNotificationId(String id) {
        return 0x52000000 + ((id == null ? 0 : id.hashCode()) & 0x00FFFFFF);
    }

    public static void scheduleReportNotifications(Context context, List<ReportNotification> items) {
        ensureChannels(context);
        Set<String> delivered = BlockingStore.getReportNotificationIds(context);
        Set<String> current = new java.util.LinkedHashSet<>();
        for (ReportNotification item : items) {
            if (item != null && item.id != null && !item.id.isEmpty()) current.add(item.id);
        }
        for (String stale : ReportNotificationPlanner.staleIds(delivered, current)) {
            cancelReportNotification(context, stale);
        }
        Set<String> toPost = ReportNotificationPlanner.idsToPost(delivered, current);
        for (ReportNotification item : items) {
            if (item == null || item.id == null || !toPost.contains(item.id)) continue;
            postReportNotification(context, item);
        }
        BlockingStore.setReportNotificationIds(context, ReportNotificationPlanner.nextDelivered(delivered, current));
    }

    public static void postReportNotification(Context context, ReportNotification item) {
        NotificationManagerCompat manager = NotificationManagerCompat.from(context);
        String title = item.title != null && !item.title.isEmpty() ? item.title : context.getString(R.string.app_name);
        String body = item.body != null ? item.body : "";
        String url = item.url != null && !item.url.isEmpty()
            ? item.url
            : "superfocus://report/" + Uri.encode(item.reportId != null ? item.reportId : "");
        Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
        intent.setClass(context, MainActivity.class);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int requestCode = reportNotificationId(item.id);
        PendingIntent contentIntent = PendingIntent.getActivity(
            context,
            requestCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, CHANNEL_REPORTS)
            .setSmallIcon(R.drawable.ic_stat_focus)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .setGroup(GROUP_REPORTS)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setAutoCancel(true)
            .setContentIntent(contentIntent);
        try {
            manager.notify(requestCode, builder.build());
        } catch (SecurityException ignored) {
            // Notification permission may be denied; reports stay in the app.
        }
    }

    public static void cancelReportNotification(Context context, String id) {
        NotificationManagerCompat manager = NotificationManagerCompat.from(context);
        manager.cancel(reportNotificationId(id));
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
